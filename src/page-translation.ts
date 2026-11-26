import { extension, isOrionBuild, request } from './browser'
import { defaultPreferences, translationTextColors, type Preferences } from './preferences'
import { walkReadingText } from './sentence'
import { sourcePage } from './source'
import { isTranslationMutation, translationOutput } from './translation-output'
import { maxParagraphLength, translationBatchCount, translationBatchLength, type TranslationResult } from './translation-service'

const readingBlocks = 'p, li, blockquote, dt, dd, figcaption, h1, h2, h3, h4, h5, h6, div'
const nestedBlocks = `${readingBlocks}, dl, ol, ul, main, article, section, figure, table`
const excluded = `${translationOutput}, glean2anki-selection, nav, aside, footer, body > header, pre, code, form, button,
  [role="navigation"], [role="menu"], [role="button"], [contenteditable]:not([contenteditable="false"]), [hidden]`
const interactive = `${excluded}, a[href], input, textarea, select, label, summary,
  [role="link"], [role="tab"], [role^="menuitem"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"]`
const paragraphOutline = 'data-glean2anki-paragraph-outline'

interface Paragraph {
  source: string
  translation?: string
  output?: HTMLElement
  failed?: boolean
}

function isReadingBlock(block: Element): block is HTMLElement {
  return block instanceof HTMLElement && !block.closest(excluded) && !block.querySelector(nestedBlocks)
}

function readParagraph(block: HTMLElement) {
  if (!block.isConnected || !block.getClientRects().length || !isReadingBlock(block)) return ''
  const parts: string[] = []
  walkReadingText(block, (node) => {
    if (!node.parentElement?.closest('button, [role="button"]')) parts.push(node.data)
  }, () => parts.push(' '))
  const text = parts.join('').replace(/\s+/g, ' ').trim()
  if (text.length > maxParagraphLength || (block.tagName === 'DIV' && !/[a-z]\s+[a-z]/i.test(text))) return ''
  const latin = text.match(/[a-z]/gi)?.length ?? 0
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  return latin >= Math.max(2, letters / 2) ? text : ''
}

function paragraphAt(event: MouseEvent) {
  const target = event.composedPath().find((node): node is Element => node instanceof Element)
  if (!target || target.closest(interactive)) return
  const block = target.closest(readingBlocks)
  if (block instanceof HTMLElement && readParagraph(block)) return block
}

function addTranslation(block: HTMLElement, text: string, error: boolean) {
  const output = document.createElement('glean2anki-translation')
  output.lang = 'zh-CN'
  output.textContent = text
  if (error) output.setAttribute('role', 'status')
  const style = getComputedStyle(block)
  Object.assign(output.style, {
    display: 'block', marginBlock: '.35em .6em', overflowWrap: 'anywhere',
    fontSize: error ? '0.85em' : style.fontSize, lineHeight: style.lineHeight,
    color: error ? style.color : `var(--glean2anki-translation-color, ${style.color})`,
  })
  const parent = block.parentElement
  // Search results can flip both the link wrapper and its heading to reorder the title.
  const flippedHeading = /^H[1-6]$/.test(block.tagName) && style.transform !== 'none'
    && new DOMMatrixReadOnly(style.transform).m22 < 0
  if (flippedHeading || block.matches('li, figcaption, [slot]') || (parent && /flex|grid/.test(getComputedStyle(parent).display))) {
    block.append(output)
  } else block.after(output)
  return output
}

export function attachPageTranslation(activeChanged: (active: boolean) => void) {
  let preferences = defaultPreferences
  let page = sourcePage(location.href)
  let active = false
  let generation = 0
  let running = false
  let pageFailed = false
  let refreshTimer: number | undefined
  let outlined: HTMLElement | undefined
  const paragraphs = new Map<HTMLElement, Paragraph>()
  const observed = new Set<HTMLElement>()
  const hidden = new Set<HTMLElement>()
  const pending = new Set<HTMLElement>()
  const viewport = new IntersectionObserver((records) => {
    if (!checkPage() || !active || pageFailed) return
    for (const record of records) {
      if (record.isIntersecting && record.target instanceof HTMLElement) enqueue(record.target)
    }
  }, { rootMargin: '240px 0px' })

  function showOutline(block?: HTMLElement) {
    if (block === outlined) return
    outlined?.removeAttribute(paragraphOutline)
    outlined = block
    outlined?.setAttribute(paragraphOutline, '')
  }

  function stop() {
    const wasActive = active
    generation++
    running = active = pageFailed = false
    window.clearTimeout(refreshTimer)
    refreshTimer = undefined
    showOutline()
    viewport.disconnect()
    observed.clear()
    hidden.clear()
    pending.clear()
    for (const { output } of paragraphs.values()) output?.remove()
    paragraphs.clear()
    mutations.disconnect()
    if (wasActive) activeChanged(false)
  }

  function checkPage() {
    const current = sourcePage(location.href)
    if (current === page) return true
    stop()
    page = current
    return false
  }

  function refresh() {
    if (!checkPage()) return
    for (const block of hidden) if (!block.isConnected) hidden.delete(block)
    for (const [block, paragraph] of paragraphs) {
      if (readParagraph(block) === paragraph.source) continue
      paragraph.output?.remove()
      paragraphs.delete(block)
      viewport.unobserve(block)
      observed.delete(block)
    }
    if (!active) return
    const root = document.querySelector('main, [role="main"]') ?? document.body
    if (!root) return
    for (const block of observed) {
      if (root.contains(block) && isReadingBlock(block)) continue
      viewport.unobserve(block)
      observed.delete(block)
    }
    for (const block of root.querySelectorAll(readingBlocks)) {
      if (!isReadingBlock(block) || observed.has(block)) continue
      observed.add(block)
      viewport.observe(block)
    }
  }

  const mutations = new MutationObserver((records) => {
    if (refreshTimer !== undefined || records.every(isTranslationMutation)) return
    refreshTimer = window.setTimeout(() => {
      refreshTimer = undefined
      refresh()
    }, 120)
  })
  function watchContent() {
    mutations.observe(document.documentElement, { childList: true, characterData: true, subtree: true,
      attributes: true, attributeFilter: ['hidden', 'class', 'style'] })
  }

  function enqueue(block: HTMLElement) {
    if (hidden.has(block) || paragraphs.has(block)) return
    const source = readParagraph(block)
    if (!source) return
    paragraphs.set(block, { source })
    pending.add(block)
    if (!running) {
      running = true
      const version = generation
      queueMicrotask(() => { if (version === generation) void translateNext(version) })
    }
  }

  async function translateNext(version: number) {
    while (pending.size) {
      const batch: { block: HTMLElement; paragraph: Paragraph }[] = []
      let length = 0
      for (const block of pending) {
        const paragraph = paragraphs.get(block)
        if (paragraph) {
          if (batch.length && (length + paragraph.source.length > translationBatchLength || batch.length >= translationBatchCount)) break
          batch.push({ block, paragraph })
          length += paragraph.source.length
        }
        pending.delete(block)
      }
      if (!batch.length) continue
      const { translationProvider: provider } = preferences
      const result = await request<TranslationResult>({
        action: 'translate-paragraphs', provider, texts: batch.map(({ paragraph }) => paragraph.source),
      }).catch(() => ({ error: '翻译暂不可用，请重试。' }))
      if (version !== generation || !checkPage()) return
      let reported = false
      batch.forEach(({ block, paragraph }, index) => {
        if (paragraphs.get(block) !== paragraph || readParagraph(block) !== paragraph.source) return
        if ('translations' in result) {
          paragraph.translation = result.translations[index]
          if (!hidden.has(block)) paragraph.output = addTranslation(block, paragraph.translation, false)
        } else {
          paragraph.failed = true
          if (!reported && !hidden.has(block)) {
            paragraph.output = addTranslation(block, result.error, true)
            reported = true
          }
        }
      })
      if (active && 'error' in result) {
        pageFailed = true
        for (const block of pending) paragraphs.delete(block)
        pending.clear()
      }
    }
    running = false
  }

  function toggle() {
    checkPage()
    if (active) stop()
    else {
      active = true
      watchContent()
      refresh()
      activeChanged(true)
    }
    return active
  }

  extension.runtime.onMessage.addListener((message: { action?: string }, _sender, reply) => {
    if (message?.action === 'toggle-page-translation') reply(toggle())
    else if (message?.action === 'page-translation-status') { checkPage(); reply(active) }
  })

  document.addEventListener('pointerover', (event) => {
    if (!isOrionBuild && preferences.paragraphTranslation && event.pointerType === 'mouse') showOutline(paragraphAt(event))
  }, { capture: true, passive: true })
  document.addEventListener('pointerout', (event) => {
    if (event.pointerType === 'mouse' && !event.relatedTarget) showOutline()
  }, { capture: true, passive: true })

  document.addEventListener('click', (event) => {
    if (isOrionBuild || !preferences.paragraphTranslation || !event.isTrusted || !event.ctrlKey || event.button !== 0
        || event.shiftKey || event.altKey || event.metaKey || event.defaultPrevented) return
    const block = paragraphAt(event)
    if (!block) return
    event.preventDefault()
    event.stopImmediatePropagation()
    checkPage()
    const paragraph = paragraphs.get(block)
    const wasHidden = hidden.delete(block)
    if (paragraph && !paragraph.failed && !wasHidden) {
      paragraph.output?.remove()
      paragraph.output = undefined
      hidden.add(block)
    } else if (paragraph?.translation && !paragraph.failed) {
      paragraph.output = addTranslation(block, paragraph.translation, false)
    } else if (paragraph?.failed || !paragraph) {
      paragraph?.output?.remove()
      paragraphs.delete(block)
      watchContent()
      enqueue(block)
    }
  }, true)

  document.addEventListener('pointerup', (event) => {
    if (!preferences.learningMode || event.pointerType !== 'touch') return
    if (event.target instanceof Element && event.target.matches('glean2anki-translation:not([role="status"])')) {
      event.target.toggleAttribute('data-glean2anki-revealed')
    }
  })

  function setPreferences(saved: Preferences) {
    const resetLearning = preferences.learningMode && !saved.learningMode
    const root = document.documentElement
    if (preferences.translationColor !== saved.translationColor) {
      const color = saved.translationColor === 'default' ? '' : translationTextColors[saved.translationColor]
      root.style.setProperty('--glean2anki-translation-color', color)
    }
    preferences = saved
    if (isOrionBuild || !saved.paragraphTranslation) showOutline()
    root.toggleAttribute('data-glean2anki-learning-mode', saved.learningMode)
    if (resetLearning) for (const { output } of paragraphs.values()) output?.removeAttribute('data-glean2anki-revealed')
  }

  return { toggle, setPreferences }
}
