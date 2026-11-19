import { request } from './browser'
import type { LookupResult, DictionaryEntry } from './dictionary'
import type { Capture } from './entries'
import { appendSentence, extractSentence } from './sentence'
import { sourceUrl } from './source'
import styles from './selection.css'

const host = document.createElement('glean2anki-selection')
const shadow = host.attachShadow({ mode: 'open' })
const style = document.createElement('style')
style.textContent = styles
const lookup = document.createElement('button')
lookup.className = 'lookup'
lookup.type = 'button'
lookup.textContent = '查词'
lookup.hidden = true
const panel = document.createElement('section')
panel.className = 'panel'
panel.ariaLabel = '查词结果'
panel.hidden = true
const title = document.createElement('h2')
const original = document.createElement('p')
original.className = 'original'
const definitions = document.createElement('div')
const actions = document.createElement('div')
actions.className = 'actions'
const save = document.createElement('button')
save.type = 'button'
save.textContent = '收录'
const status = document.createElement('p')
status.className = 'status'
status.setAttribute('role', 'status')
const retry = document.createElement('button')
retry.type = 'button'
retry.className = 'secondary'
retry.textContent = '重试查词'
retry.hidden = true
actions.append(save, retry)
panel.append(title, definitions, original, actions, status)
shadow.append(style, lookup, panel)
document.documentElement.append(host)

let range: Range | undefined
let selection = ''
let capture: Capture | undefined
let updateTimer: ReturnType<typeof setTimeout>

function clear() {
  range = undefined
  capture = undefined
  lookup.hidden = true
  panel.hidden = true
}

function position() {
  if (!range) return
  const rect = range.getBoundingClientRect()
  const visible = panel.hidden ? lookup : panel
  if (visible.hidden) return
  const viewport = window.visualViewport
  const x = viewport?.offsetLeft ?? 0
  const y = viewport?.offsetTop ?? 0
  const width = viewport?.width ?? window.innerWidth
  const height = viewport?.height ?? window.innerHeight
  const space = window.matchMedia('(pointer: coarse)').matches ? 20 : 8
  panel.style.maxWidth = `${Math.max(1, width - 16)}px`
  panel.style.maxHeight = `${Math.min(470, height * .7)}px`
  const left = Math.max(x + 8, Math.min(rect.left, x + width - visible.offsetWidth - 8))
  const below = rect.bottom + space
  const above = rect.top - visible.offsetHeight - space
  const top = below + visible.offsetHeight <= y + height - 8 ? below : above
  visible.style.left = `${left}px`
  visible.style.top = `${Math.max(y + 8, Math.min(top, y + height - visible.offsetHeight - 8))}px`
}

function readSelection() {
  const active = window.getSelection()
  const current = active?.rangeCount && !active.isCollapsed ? active.getRangeAt(0) : undefined
  const target = current?.commonAncestorContainer
  const element = target instanceof Element ? target : target?.parentElement
  if (element?.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) {
    clear()
    return
  }
  const text = active?.toString().replace(/\s+/g, ' ').trim()
  if (!current || !text || !current.getClientRects().length) {
    if (panel.hidden) clear()
    return
  }
  if (range && current.compareBoundaryPoints(Range.START_TO_START, range) === 0
      && current.compareBoundaryPoints(Range.END_TO_END, range) === 0 && text === selection) {
    position()
    return
  }
  range = current.cloneRange()
  selection = text
  capture = undefined
  panel.hidden = true
  lookup.hidden = false
  position()
}

function queueSelection() {
  clearTimeout(updateTimer)
  updateTimer = setTimeout(readSelection, 100)
}

document.addEventListener('selectionchange', queueSelection)
document.addEventListener('pointerup', queueSelection)
document.addEventListener('touchend', queueSelection, { passive: true })
document.addEventListener('pointerdown', (event) => {
  if (!event.composedPath().includes(host)) clear()
}, { capture: true })
window.addEventListener('scroll', position, { capture: true, passive: true })
window.addEventListener('resize', position)
window.visualViewport?.addEventListener('resize', position)
window.visualViewport?.addEventListener('scroll', position)
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') clear()
})
lookup.addEventListener('pointerdown', (event) => event.preventDefault())

function renderDefinitions(entry: DictionaryEntry) {
  title.textContent = entry.headword
  for (const sense of entry.senses) {
    const section = document.createElement('div')
    section.className = 'definition'
    const english = document.createElement('p')
    const label = [sense.partOfSpeech, sense.grammar].filter(Boolean).join(' ')
    if (label) {
      const part = document.createElement('strong')
      part.textContent = label
      english.append(part, ' · ')
    }
    english.append(sense.definition)
    section.append(english)
    if (sense.translation) {
      const chinese = document.createElement('p')
      chinese.textContent = sense.translation
      section.append(chinese)
    }
    definitions.append(section)
  }
}

async function fetchDefinition(selected: Capture) {
  retry.hidden = true
  save.disabled = true
  status.textContent = '正在查词…'
  try {
    const result = await request<LookupResult>({ action: 'lookup', selection: selected.selection })
    if (capture !== selected) return
    if ('entry' in result) {
      selected.dictionary = result.entry
      renderDefinitions(result.entry)
      status.textContent = ''
    } else {
      status.textContent = result.error
      retry.hidden = !result.retry
    }
  } catch {
    if (capture !== selected) return
    status.textContent = '查词失败，可先收录。'
    retry.hidden = false
  }
  save.disabled = false
  position()
}

lookup.addEventListener('click', (event) => {
  if (!event.isTrusted || !range) return
  const url = sourceUrl(window.location.href)
  const sentence = extractSentence(range)
  capture = { selection, sentence, source: url ? { url, title: document.title } : undefined }
  lookup.hidden = true
  title.textContent = selection
  definitions.replaceChildren()
  original.replaceChildren()
  original.hidden = !sentence
  if (sentence) appendSentence(original, sentence)
  panel.hidden = false
  void fetchDefinition(capture)
  position()
})

retry.addEventListener('click', (event) => {
  if (event.isTrusted && capture) void fetchDefinition(capture)
})

save.addEventListener('click', async (event) => {
  if (!event.isTrusted || !capture) return
  const selected = capture
  save.disabled = true
  retry.hidden = true
  status.textContent = '正在收录…'
  try {
    const result = await request<{ ok: boolean }>({ action: 'save', capture: selected })
    if (!result.ok) throw new Error('收录失败')
    if (capture === selected) status.textContent = '已收录'
  } catch {
    if (capture !== selected) return
    save.disabled = false
    status.textContent = '收录失败，请重试。'
  }
  position()
})
