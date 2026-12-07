import { extension, request } from './browser'
import { chosenSense, entriesChanged, entryDisplayText, readEntries, type Entry } from './entries'
import { cardVisibility, dragCard, viewportBounds } from './floating-card'
import { PageText } from './page-text'
import { highlightColors, type Preferences } from './preferences'
import { senseContents } from './sense-view'
import { sourcePage } from './source'
import { isTranslationMutation } from './translation-output'

interface Highlight {
  entry: Entry
  range: Range
  group: HTMLElement
  rects: DOMRect[]
}

function visibleRects(range: Range, viewport: ReturnType<typeof viewportBounds>) {
  let left = viewport.x
  let right = left + viewport.width
  let top = viewport.y
  let bottom = top + viewport.height
  const root = range.commonAncestorContainer
  for (let element = root instanceof Element ? root : root.parentElement;
    element && element !== document.body; element = element.parentElement) {
    const { display, overflowX, overflowY } = getComputedStyle(element)
    if (display === 'inline' || display === 'contents' || (overflowX === 'visible' && overflowY === 'visible')) continue
    const box = element.getBoundingClientRect()
    if (overflowX !== 'visible') {
      const start = box.left + element.clientLeft
      left = Math.max(left, start)
      right = Math.min(right, start + element.clientWidth)
    }
    if (overflowY !== 'visible') {
      const start = box.top + element.clientTop
      top = Math.max(top, start)
      bottom = Math.min(bottom, start + element.clientHeight)
    }
  }
  return Array.from(range.getClientRects(), (rect) => {
    const x = Math.max(rect.left, left)
    const y = Math.max(rect.top, top)
    return new DOMRect(x, y, Math.min(rect.right, right) - x, Math.min(rect.bottom, bottom) - y)
  }).filter((rect) => rect.width > 0 && rect.height > 0)
}

export function attachHighlights(shadow: ShadowRoot) {
  const layer = document.createElement('div')
  const preview = document.createElement('section')
  preview.className = 'panel sense-preview'
  preview.setAttribute('aria-label', '释义预览')
  preview.hidden = true
  preview.tabIndex = -1
  const previewCard = cardVisibility(preview)
  const heading = document.createElement('h2')
  const header = document.createElement('header')
  header.className = 'panel-header'
  const remove = document.createElement('button')
  remove.type = 'button'
  remove.className = 'preview-delete'
  remove.textContent = '×'
  header.append(heading, remove)
  const body = document.createElement('div')
  body.className = 'panel-body'
  const status = document.createElement('p')
  status.className = 'preview-status status'
  status.setAttribute('role', 'status')
  preview.append(header, body, status)
  shadow.prepend(layer)
  shadow.append(preview)

  let entriesByPage = new Map<string, Entry[]>()
  let highlights = new Map<string, Highlight>()
  let active: Entry | undefined
  let autoClose: number | undefined
  let pageChanged: number | undefined
  let repaint: number | undefined
  let readVersion = 0
  let enabled = false

  function positionPreview(left: number, top: number) {
    const { x, y, width, height } = viewportBounds()
    preview.style.maxWidth = `${Math.max(1, width - 16)}px`
    preview.style.maxHeight = `${Math.max(1, height - 16)}px`
    preview.style.left = `${Math.max(x + 8, Math.min(left, x + width - preview.offsetWidth - 8))}px`
    preview.style.top = `${Math.max(y + 8, Math.min(top, y + height - preview.offsetHeight - 8))}px`
  }

  function setPreviewContents(entry: Entry) {
    active = entry
    heading.textContent = entryDisplayText(entry)
    remove.title = `删除 ${heading.textContent}`
    remove.setAttribute('aria-label', remove.title)
    status.textContent = ''
    const sense = chosenSense(entry)
    body.replaceChildren(sense ? senseContents(sense) : entry.translation || '暂无释义')
  }

  function closePreview() {
    window.clearTimeout(autoClose)
    if (!active) return
    active = undefined
    previewCard.hide()
  }

  function scheduleClose() {
    window.clearTimeout(autoClose)
    if (!active || preview.matches(':hover') || preview.hasAttribute('data-dragging')) return
    autoClose = window.setTimeout(closePreview, 5000)
  }

  function openPreview(entry: Entry, rect: DOMRect, focus: boolean) {
    setPreviewContents(entry)
    previewCard.show()
    const { y, height } = viewportBounds()
    const below = rect.bottom + 8
    positionPreview(rect.left, below + preview.offsetHeight <= y + height - 8 ? below : rect.top - preview.offsetHeight - 8)
    body.scrollTop = 0
    if (focus) preview.focus({ preventScroll: true })
    scheduleClose()
  }

  dragCard(header, preview, ({ left, top }) => positionPreview(left, top))
  preview.addEventListener('pointerenter', () => window.clearTimeout(autoClose))
  preview.addEventListener('pointerleave', scheduleClose)
  header.addEventListener('lostpointercapture', scheduleClose)
  remove.addEventListener('click', async (event) => {
    if (!event.isTrusted || !active || remove.disabled) return
    const { id } = active
    remove.disabled = true
    status.textContent = ''
    try {
      const { ok } = await request<{ ok: boolean }>({ action: 'delete-entries', ids: [id] })
      if (!ok) throw new Error('删除失败')
      if (active?.id === id) closePreview()
      void refreshEntries()
    } catch {
      if (active?.id === id) status.textContent = '删除失败，请重试。'
    } finally {
      remove.disabled = false
    }
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closePreview()
  })

  function paint() {
    const viewport = viewportBounds()
    for (const item of highlights.values()) item.rects = visibleRects(item.range, viewport)
    for (const item of highlights.values()) {
      item.group.hidden = item.rects.length === 0
      if (!item.rects.length) continue
      while (item.group.childElementCount < item.rects.length) {
        const strip = document.createElement('span')
        strip.className = 'page-highlight'
        item.group.append(strip)
      }
      while (item.group.childElementCount > item.rects.length) item.group.lastElementChild?.remove()
      item.rects.forEach((rect, index) => {
        const strip = item.group.children[index] as HTMLElement
        strip.style.left = `${rect.left}px`
        strip.style.top = `${rect.top}px`
        strip.style.width = `${rect.width}px`
        strip.style.height = `${rect.height}px`
      })
    }
  }

  function syncHighlights() {
    const url = sourcePage(window.location.href)
    const local = enabled ? entriesByPage.get(url ?? '') ?? [] : []
    const text = local.length && document.body ? new PageText(document.body) : undefined
    const next = new Map<string, Highlight>()
    for (const entry of local) {
      const range = text?.locate(entry)
      if (!range) continue
      let item = highlights.get(entry.id)
      if (!item) {
        const group = document.createElement('div')
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'page-highlight'
        button.setAttribute('aria-label', `查看释义 ${entryDisplayText(entry)}`)
        button.addEventListener('click', (event) => {
          if (!event.isTrusted) return
          const selected = highlights.get(entry.id)
          if (selected?.rects[0]) openPreview(selected.entry, selected.rects[0], true)
        })
        group.append(button)
        layer.append(group)
        item = { entry, range, group, rects: [] }
      }
      item.entry = entry
      item.range = range
      next.set(entry.id, item)
    }
    for (const [id, item] of highlights) if (!next.has(id)) item.group.remove()
    highlights = next
    paint()
    if (active) {
      const updated = highlights.get(active.id)?.entry
      if (!updated) closePreview()
      else if (updated !== active) {
        setPreviewContents(updated)
        positionPreview(preview.offsetLeft, preview.offsetTop)
      }
    }
  }

  async function refreshEntries() {
    if (!enabled) return
    const version = ++readVersion
    try {
      const saved = await readEntries()
      if (version !== readVersion) return
      const groups = new Map<string, Entry[]>()
      for (const entry of saved) {
        const page = sourcePage(entry.source?.url ?? '')
        if (!page) continue
        const group = groups.get(page) ?? []
        group.push(entry)
        groups.set(page, group)
      }
      entriesByPage = groups
      syncHighlights()
    } catch {
      // The extension can be reloaded while a page still has its previous content script.
    }
  }

  document.addEventListener('click', (event) => {
    if (!event.isTrusted || event.composedPath().includes(preview)) return
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    if (event.button === 0 && event.detail > 0 && window.getSelection()?.isCollapsed !== false) {
      for (const item of highlights.values()) {
        if (!(event.target instanceof Node) || !item.range.intersectsNode(event.target)) continue
        const rect = item.rects.find(({ left, right, top, bottom }) =>
          event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom)
        if (rect) {
          event.preventDefault()
          event.stopPropagation()
          openPreview(item.entry, rect, false)
          return
        }
      }
    }
    if (!event.composedPath().includes(layer)) closePreview()
  }, true)

  function queuePaint() {
    if (repaint !== undefined || !highlights.size) return
    repaint = requestAnimationFrame(() => {
      repaint = undefined
      paint()
    })
  }

  const observer = new MutationObserver((records) => {
    if (records.every(isTranslationMutation)) {
      queuePaint()
      return
    }
    if (!enabled || pageChanged !== undefined || (!highlights.size && !entriesByPage.has(sourcePage(window.location.href) ?? ''))) return
    pageChanged = window.setTimeout(() => {
      pageChanged = undefined
      syncHighlights()
    }, 150)
  })
  observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true, attributes: true,
    attributeFilter: ['hidden', 'class', 'style'] })
  window.addEventListener('scroll', queuePaint, { capture: true, passive: true })
  window.addEventListener('resize', () => {
    queuePaint()
    if (active) positionPreview(preview.offsetLeft, preview.offsetTop)
  })
  window.visualViewport?.addEventListener('scroll', queuePaint)
  window.visualViewport?.addEventListener('resize', queuePaint)
  window.addEventListener('hashchange', syncHighlights)
  window.addEventListener('popstate', syncHighlights)
  window.addEventListener('focus', () => void refreshEntries())
  extension.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && entriesChanged(changes)) void refreshEntries()
  })
  function setPreferences({ highlightWords, highlightColor }: Preferences) {
    layer.style.setProperty('--page-highlight-color', `${highlightColors[highlightColor].color}80`)
    if (enabled === highlightWords) return
    enabled = highlightWords
    if (enabled) void refreshEntries()
    else {
      readVersion++
      syncHighlights()
    }
  }

  return { refreshEntries, setPreferences }
}
