import { extension, isOrionBuild, request } from './browser'
import type { Accent, LookupResult, DictionaryEntry } from './dictionary'
import { entriesChanged, entryDisplayText, type Capture } from './entries'
import { cardVisibility, dragCard, viewportBounds, type CardPosition } from './floating-card'
import { attachHighlights } from './highlights'
import { attachPageTranslation } from './page-translation'
import { PageText } from './page-text'
import { defaultPreferences, observePreferences } from './preferences'
import { appendSentence, extractSentence } from './sentence'
import { senseContents, sensePartLabel } from './sense-view'
import { sourcePage, sourceUrl } from './source'
import { isTranslationOutput, translationOutput } from './translation-output'
import { attachTranslationBall } from './translation-ball'
import { maxParagraphLength, type TranslationResult } from './translation-service'
import styles from './selection.css'

const host = document.createElement('glean2anki-selection')
const shadow = host.attachShadow({ mode: 'open' })
const style = document.createElement('style')
style.textContent = styles
const lookup = document.createElement('button')
lookup.className = 'lookup'
lookup.type = 'button'
lookup.setAttribute('aria-label', '查词')
lookup.title = '查词'
lookup.hidden = true
const svgNamespace = 'http://www.w3.org/2000/svg'
const magnifier = document.createElementNS(svgNamespace, 'svg')
magnifier.setAttribute('viewBox', '0 0 16 16')
magnifier.setAttribute('aria-hidden', 'true')
const lens = document.createElementNS(svgNamespace, 'circle')
lens.setAttribute('cx', '6.4')
lens.setAttribute('cy', '6.4')
lens.setAttribute('r', '4.1')
const handle = document.createElementNS(svgNamespace, 'path')
handle.setAttribute('d', 'M9.3 9.3l4.4 4.4')
magnifier.append(lens, handle)
lookup.append(magnifier)
const panel = document.createElement('section')
panel.className = 'panel'
panel.ariaLabel = '查词结果'
panel.hidden = true
const lookupCard = cardVisibility(panel)
const title = document.createElement('h2')
const header = document.createElement('header')
header.className = 'panel-header'
const close = document.createElement('button')
close.type = 'button'
close.className = 'close'
close.textContent = '×'
close.setAttribute('aria-label', '关闭查词卡片')
close.title = '关闭'
header.append(title, close)
const body = document.createElement('div')
body.className = 'panel-body'
const phonetics = document.createElement('div')
phonetics.className = 'phonetics'
const audioStatus = document.createElement('p')
audioStatus.className = 'status'
audioStatus.setAttribute('aria-live', 'polite')
const footer = document.createElement('footer')
footer.className = 'panel-footer'
const original = document.createElement('p')
original.className = 'original'
const definitions = document.createElement('div')
definitions.id = 'lookup-definitions'
const actions = document.createElement('div')
actions.className = 'actions'
const save = document.createElement('button')
save.type = 'button'
save.textContent = '收录'
const detail = document.createElement('button')
detail.type = 'button'
detail.textContent = '详情'
detail.className = 'detail-toggle'
detail.setAttribute('aria-controls', definitions.id)
detail.setAttribute('aria-expanded', 'false')
detail.hidden = true
const status = document.createElement('p')
status.className = 'status'
status.setAttribute('role', 'status')
const retry = document.createElement('button')
retry.type = 'button'
retry.className = 'secondary'
retry.textContent = '重试查词'
retry.hidden = true
actions.append(detail, save, retry)
body.append(phonetics, audioStatus, definitions, original)
footer.append(status, actions)
panel.append(header, body, footer)
shadow.append(style, lookup, panel)
document.documentElement.append(host)
const pageTranslation = attachPageTranslation((active) => {
  translationBall.setActive(active)
  if (!isOrionBuild) void request({ action: 'page-translation-changed' }).catch(() => {})
})
const translationBall = attachTranslationBall(shadow, pageTranslation.toggle)
const highlights = attachHighlights(shadow)
let preferences = defaultPreferences

let range: Range | undefined
let selection = ''
let selectionNeedsTranslation = false
let capture: Capture | undefined
let captureRange: Range | undefined
let updateTimer: ReturnType<typeof setTimeout>
let cardPosition: CardPosition | undefined
let audioContext: AudioContext | undefined
let audioDecoder: OfflineAudioContext | undefined
let playing: AudioBufferSourceNode | undefined
let audioVersion = 0
let checking = 0
let querying = false
let translatingSelection = false
let saving = false
let resizeMotion: Animation | undefined

const refreshPreferences = observePreferences((saved) => {
  const englishChanged = preferences.showEnglish !== saved.showEnglish
  preferences = saved
  pageTranslation.setPreferences(saved)
  translationBall.setPreferences(saved)
  highlights.setPreferences(saved)
  if (englishChanged && capture?.dictionary && !translatingSelection && !panel.hasAttribute('data-expanded')) {
    renderSenses(capture)
    positionCard()
  }
}, () => highlights.setPreferences(preferences))
window.addEventListener('focus', () => void refreshPreferences())

function hideLookup() {
  range = undefined
  lookup.hidden = true
}

function stopAudio() {
  audioVersion++
  playing?.stop()
  playing = undefined
  audioStatus.textContent = ''
}

function closeCard() {
  clearTimeout(updateTimer)
  hideLookup()
  stopAudio()
  capture = undefined
  captureRange = undefined
  cardPosition = undefined
  resizeMotion?.cancel()
  lookupCard.hide()
}

function positionLookup() {
  if (!range || lookup.hidden) return
  const rect = range.getBoundingClientRect()
  const { x, y, width, height } = viewportBounds()
  const space = window.matchMedia('(pointer: coarse)').matches ? 20 : 8
  const left = Math.max(x + 8, Math.min(rect.right + 4, x + width - lookup.offsetWidth - 8))
  const above = rect.top - lookup.offsetHeight - space
  const top = above >= y + 8 ? above : rect.bottom + space
  lookup.style.left = `${left}px`
  lookup.style.top = `${Math.max(y + 8, Math.min(top, y + height - lookup.offsetHeight - 8))}px`
}

function positionCard() {
  if (!cardPosition || panel.hidden) return
  const { x, y, width, height } = viewportBounds()
  const left = Math.max(x + 8, Math.min(cardPosition.left, x + width - 368))
  const top = Math.max(y + 8, Math.min(cardPosition.top, y + height - 160))
  panel.style.maxWidth = `${Math.max(1, x + width - left - 8)}px`
  panel.style.maxHeight = `${Math.max(1, Math.min(520, height * .85, y + height - top - 8))}px`
  panel.style.left = `${left}px`
  panel.style.top = `${top}px`
  cardPosition = { left, top }
}

function reposition() {
  positionLookup()
  positionCard()
}

function readSelection() {
  const active = window.getSelection()
  const current = active?.rangeCount && !active.isCollapsed ? active.getRangeAt(0) : undefined
  const target = current?.commonAncestorContainer
  const element = target instanceof Element ? target : target?.parentElement
  if (target?.getRootNode() === shadow || element === host) return
  if (current && (isTranslationOutput(current.startContainer) || isTranslationOutput(current.endContainer)
      || Array.from(element?.querySelectorAll(translationOutput) ?? []).some((output) => current.intersectsNode(output)))) {
    hideLookup()
    return
  }
  if (element?.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) {
    hideLookup()
    return
  }
  const text = active?.toString().replace(/\s+/g, ' ').trim()
  if (!current || !text || !current.getClientRects().length) {
    hideLookup()
    return
  }
  if (range && current.compareBoundaryPoints(Range.START_TO_START, range) === 0
      && current.compareBoundaryPoints(Range.END_TO_END, range) === 0 && text === selection) {
    positionLookup()
    return
  }
  range = current.cloneRange()
  selection = text
  selectionNeedsTranslation = !/^[\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*$/u.test(text)
  const label = selectionNeedsTranslation ? '翻译选区' : '查词'
  lookup.setAttribute('aria-label', label)
  lookup.title = label
  lookup.hidden = false
  positionLookup()
}

function queueSelection() {
  clearTimeout(updateTimer)
  updateTimer = setTimeout(readSelection, 100)
}

document.addEventListener('selectionchange', queueSelection)
function finishSelection(event: Event) {
  if (!event.composedPath().includes(host)) queueSelection()
}
document.addEventListener('pointerup', finishSelection)
document.addEventListener('touchend', finishSelection, { passive: true })
document.addEventListener('pointerdown', (event) => {
  if (!event.composedPath().includes(host)) hideLookup()
}, { capture: true })
window.addEventListener('scroll', positionLookup, { capture: true, passive: true })
window.addEventListener('resize', reposition)
window.visualViewport?.addEventListener('resize', reposition)
window.visualViewport?.addEventListener('scroll', reposition)
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeCard()
})
lookup.addEventListener('pointerdown', (event) => event.preventDefault())
close.addEventListener('click', (event) => { if (event.isTrusted) closeCard() })

dragCard(header, panel, (position) => {
  cardPosition = position
  positionCard()
})

async function playPronunciation(audio: AudioBuffer, button: HTMLButtonElement) {
  stopAudio()
  const version = audioVersion
  try {
    audioContext ??= new AudioContext()
    const player = audioContext
    await player.resume()
    if (version !== audioVersion) return
    const source = player.createBufferSource()
    source.buffer = audio
    source.connect(player.destination)
    source.onended = () => { if (playing === source) playing = undefined }
    source.start()
    playing = source
  } catch {
    if (version !== audioVersion) return
    button.disabled = true
    button.title = '发音暂不可用'
    audioStatus.textContent = '暂时无法播放发音。'
  }
}

async function preparePronunciation(word: string, accent: Accent, button: HTMLButtonElement) {
  button.disabled = true
  button.title = '正在准备发音…'
  try {
    const result = await request<{ audio: string | null }>({ action: 'pronounce', headword: word, accent })
    if (!button.isConnected) return
    if (!result.audio) throw new Error('No recording')
    audioDecoder ??= new OfflineAudioContext(1, 1, 44_100)
    const bytes = Uint8Array.from(atob(result.audio), (char) => char.charCodeAt(0))
    const audio = await audioDecoder.decodeAudioData(bytes.buffer)
    if (!button.isConnected) return
    button.disabled = false
    button.title = button.ariaLabel || ''
    button.addEventListener('click', (event) => { if (event.isTrusted) void playPronunciation(audio, button) })
  } catch {
    button.title = '发音暂不可用'
  }
}

function renderSenses(selected: Capture) {
  definitions.replaceChildren()
  const senses = selected.dictionary?.senses ?? []
  detail.hidden = senses.length === 0
  if (!senses.length) return
  const showEnglish = preferences.showEnglish || panel.hasAttribute('data-expanded')
  const group = document.createElement('div')
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-label', '所选义项')
  for (const [index, sense] of senses.entries()) {
    if (!showEnglish && !sense.translation) continue
    const row = document.createElement('label')
    row.className = showEnglish ? 'sense-option' : 'sense-option compact-sense'
    const choice = document.createElement('input')
    choice.type = 'radio'
    choice.name = 'lookup-sense'
    choice.checked = index === selected.senseIndex
    choice.addEventListener('change', () => {
      if (choice.checked) selected.senseIndex = index
    })
    row.append(choice)
    if (showEnglish) row.append(senseContents(sense))
    else {
      const part = sensePartLabel(sense)
      const translation = document.createElement('span')
      translation.textContent = sense.translation
      if (part) row.append(part, ' ')
      row.append(translation)
    }
    group.append(row)
  }
  definitions.append(group.childElementCount ? group : '暂无中文释义')
}

function setDetailsExpanded(expanded: boolean) {
  panel.toggleAttribute('data-expanded', expanded)
  detail.textContent = expanded ? '关闭' : '详情'
  detail.setAttribute('aria-expanded', String(expanded))
}

detail.addEventListener('click', () => {
  if (!capture?.dictionary) return
  const before = panel.getBoundingClientRect()
  resizeMotion?.cancel()
  setDetailsExpanded(!panel.hasAttribute('data-expanded'))
  renderSenses(capture)
  body.scrollTop = 0
  positionCard()
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const after = panel.getBoundingClientRect()
  resizeMotion = panel.animate([
    { width: `${before.width}px`, height: `${before.height}px` },
    { width: `${after.width}px`, height: `${after.height}px` },
  ], { duration: 180, easing: 'ease-in-out' })
})

function speakerIcon() {
  const icon = document.createElementNS(svgNamespace, 'svg')
  icon.setAttribute('viewBox', '0 0 16 16')
  icon.setAttribute('aria-hidden', 'true')
  const speaker = document.createElementNS(svgNamespace, 'path')
  speaker.setAttribute('d', 'M3 5.5h2l3.2-2.6a.9.9 0 0 1 1.5.7v8.8a.9.9 0 0 1-1.5.7L5 10.5H3a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1Z')
  const wave = document.createElementNS(svgNamespace, 'path')
  wave.setAttribute('d', 'M12.2 4.8a5.4 5.4 0 0 1 0 6.4')
  wave.setAttribute('fill', 'none')
  wave.setAttribute('stroke', 'currentColor')
  wave.setAttribute('stroke-width', '1.7')
  wave.setAttribute('stroke-linecap', 'round')
  icon.append(speaker, wave)
  return icon
}

function renderPronunciation(entry: DictionaryEntry) {
  if (entry.phonetics.default) {
    const text = document.createElement('span')
    text.className = 'phonetic-accent'
    text.textContent = `/${entry.phonetics.default}/`
    phonetics.append(text)
  }
  for (const [accent, label] of [['us', '美'], ['uk', '英']] as const) {
    const ipa = entry.phonetics[accent]
    const item = document.createElement('span')
    item.className = 'phonetic-accent'
    const text = document.createElement('span')
    text.textContent = ipa ? `${label} /${ipa}/` : label
    const play = document.createElement('button')
    play.type = 'button'
    play.className = 'pronunciation-play'
    play.setAttribute('aria-label', `播放${label}`)
    play.append(speakerIcon())
    item.append(text, play)
    phonetics.append(item)
    void preparePronunciation(entry.headword, accent, play)
  }
}

function showCollected(collected: boolean) {
  save.textContent = collected ? '已收录' : '收录'
  save.disabled = collected
  save.classList.toggle('collected', collected)
}

async function updateCollectionStatus(selected: Capture) {
  if (querying || saving || capture !== selected) return
  const version = ++checking
  save.disabled = true
  try {
    const { collected } = await request<{ collected: boolean | null }>({ action: 'collection-status', capture: selected })
    if (checking === version && capture === selected && !querying && !saving) showCollected(collected === true)
  } catch {
    if (checking === version && capture === selected && !querying && !saving) showCollected(false)
  }
}

async function fetchDefinition(selected: Capture) {
  querying = true
  retry.hidden = true
  retry.textContent = '重试查词'
  save.disabled = true
  status.textContent = '正在查词…'
  try {
    const result = await request<LookupResult>({ action: 'lookup', selection: selected.selection })
    if (capture !== selected) return
    if ('entry' in result) {
      selected.dictionary = result.entry
      selected.senseIndex = 0
      title.textContent = entryDisplayText(selected)
      renderPronunciation(result.entry)
      renderSenses(selected)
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
  querying = false
  await updateCollectionStatus(selected)
}

async function fetchSelectionTranslation(selected: Capture) {
  querying = true
  retry.hidden = true
  retry.textContent = '重试翻译'
  save.disabled = true
  definitions.replaceChildren()
  status.textContent = '正在翻译选区…'
  try {
    if (selected.selection.length > maxParagraphLength) throw new Error('选区太长，请分段翻译。')
    const result = await request<TranslationResult>({
      action: 'translate-paragraphs', provider: preferences.translationProvider, texts: [selected.selection],
    })
    if (capture !== selected) return
    if ('error' in result) {
      status.textContent = result.error
      retry.hidden = false
    } else {
      selected.translation = result.translations[0]
      const output = document.createElement('p')
      output.className = 'selection-translation-text'
      output.lang = 'zh-CN'
      output.textContent = selected.translation
      definitions.append(output)
      status.textContent = ''
    }
  } catch {
    if (capture !== selected) return
    status.textContent = selected.selection.length > maxParagraphLength ? '选区太长，请分段翻译。' : '翻译暂不可用，请重试。'
    retry.hidden = selected.selection.length > maxParagraphLength
  }
  querying = false
  await updateCollectionStatus(selected)
}

function setTranslationPresentation(enabled: boolean) {
  panel.ariaLabel = enabled ? '选区翻译结果' : '查词结果'
  panel.toggleAttribute('data-selection-translation', enabled)
  title.hidden = phonetics.hidden = audioStatus.hidden = enabled
}

lookup.addEventListener('click', (event) => {
  if (!event.isTrusted || !range) return
  const url = sourceUrl(window.location.href)
  const sentence = extractSentence(range)
  stopAudio()
  capture = { selection, sentence, source: url ? { url, title: document.title } : undefined }
  captureRange = range.cloneRange()
  saving = false
  translatingSelection = selectionNeedsTranslation
  setTranslationPresentation(translatingSelection)
  showCollected(false)
  if (!cardPosition) {
    const rect = range.getBoundingClientRect()
    const { y, height } = viewportBounds()
    const reserve = Math.min(310, height * .65)
    const below = rect.bottom + 8
    const above = rect.top - reserve - 8
    cardPosition = { left: rect.left, top: below + reserve <= y + height || above < y ? below : above }
  }
  lookup.hidden = true
  title.textContent = selection
  phonetics.replaceChildren()
  definitions.replaceChildren()
  resizeMotion?.cancel()
  const opening = panel.hidden || panel.hasAttribute('data-closing')
  if (opening || translatingSelection) setDetailsExpanded(false)
  detail.hidden = true
  original.replaceChildren()
  original.hidden = !sentence && !translatingSelection
  if (translatingSelection) {
    const highlight = document.createElement('mark')
    highlight.textContent = selection
    original.append(highlight)
  } else if (sentence) appendSentence(original, sentence)
  body.scrollTop = 0
  lookupCard.show()
  if (translatingSelection) void fetchSelectionTranslation(capture)
  else void fetchDefinition(capture)
  positionCard()
})

retry.addEventListener('click', (event) => {
  if (!event.isTrusted || !capture) return
  if (translatingSelection) void fetchSelectionTranslation(capture)
  else void fetchDefinition(capture)
})

save.addEventListener('click', async (event) => {
  if (!event.isTrusted || !capture) return
  const selected = capture
  saving = true
  save.disabled = true
  retry.hidden = true
  status.textContent = '正在收录…'
  try {
    if (captureRange && selected.source && document.body
        && sourcePage(selected.source.url) === sourcePage(window.location.href)) {
      selected.anchor = new PageText(document.body).anchorFor(captureRange, selected)
    }
    const result = await request<{ outcome: 'saved' | 'duplicate' | 'error' }>({ action: 'save', capture: selected })
    if (result.outcome === 'error') throw new Error('收录失败')
    if (result.outcome === 'saved') void highlights.refreshEntries()
    if (capture !== selected) return
    saving = false
    showCollected(true)
    status.textContent = ''
    void updateCollectionStatus(selected)
  } catch {
    if (capture !== selected) return
    saving = false
    save.disabled = false
    status.textContent = '收录失败，请重试。'
  }
})

extension.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && capture && entriesChanged(changes)) void updateCollectionStatus(capture)
})
