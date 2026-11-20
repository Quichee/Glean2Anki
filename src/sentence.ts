import { translationOutput } from './translation-output'

export interface OriginalSentence {
  text: string
  start: number
  end: number
}

export const readingBoundary = '\u0000'
const nonReading = `script, style, template, noscript, textarea, select, input, iframe, [hidden], glean2anki-selection, ${translationOutput}`

function isBlock(display: string) {
  return /^(?:block|flow-root|list-item|table|flex|grid)(?:\b|$)/.test(display)
}

function readingBlock(range: Range) {
  const node = range.commonAncestorContainer
  let element = node instanceof Element ? node : node.parentElement
  while (element && element !== document.body) {
    if (isBlock(getComputedStyle(element).display)) return element
    element = element.parentElement
  }
  return element
}

function segmentSentences(text: string): Iterable<{ segment: string; index: number }> {
  if (typeof Intl.Segmenter === 'function') {
    return new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)
  }
  return Array.from(text.matchAll(/[^.!?…]+(?:[.!?…]+[”’"')\]]*(?=\s|$)|$)/g), (match) => ({
    segment: match[0], index: match.index,
  }))
}

const titleAbbreviation = /\b(?:Mr|Mrs|Ms|Mx|Dr|Prof|Rev|Hon|Capt|Col|Gen|Lt|Sgt|e\.g|i\.e)\.$/i

function* sentenceParts(text: string) {
  let current: { segment: string; index: number } | undefined
  for (const part of segmentSentences(text)) {
    if (current && titleAbbreviation.test(current.segment.trimEnd())) {
      current.segment = text.slice(current.index, part.index + part.segment.length)
    } else {
      if (current) yield current
      current = { segment: part.segment, index: part.index }
    }
  }
  if (current) yield current
}

export function walkReadingText(root: Element, readText: (node: Text) => void, breakText: () => void) {
  function read(node: Node) {
    if (node instanceof Text) {
      readText(node)
      return
    }
    if (!(node instanceof Element) || node.matches(nonReading)) return
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return
    if (node.tagName === 'BR') {
      breakText()
      return
    }
    const breaksText = node !== root && isBlock(style.display)
    if (breaksText) breakText()
    for (const child of node.childNodes) read(child)
    if (breaksText) breakText()
  }
  read(root)
}

export function extractSentence(range: Range): OriginalSentence | undefined {
  const root = readingBlock(range)
  if (!root) return
  let text = ''
  let start = -1
  let end = -1

  walkReadingText(root, (node) => {
    if (range.intersectsNode(node) && range.comparePoint(node, 0) <= 0 && range.comparePoint(node, node.length) >= 0) {
      const from = node === range.startContainer ? range.startOffset : 0
      const to = node === range.endContainer ? range.endOffset : node.length
      if (from < to) {
        if (start < 0) start = text.length + from
        end = text.length + to
      }
    }
    text += node.data
  }, () => { text += readingBoundary })
  if (start < 0) return
  while (start < end && /\s/.test(text[start])) start++
  while (end > start && /\s/.test(text[end - 1])) end--
  if (start === end) return
  const before = start > 0 ? text.lastIndexOf(readingBoundary, start - 1) + 1 : 0
  const separator = text.indexOf(readingBoundary, start)
  const after = separator === -1 ? text.length : separator
  if (end > after) return

  const collapse = (value: string) => value.replace(/\s+/g, ' ')
  const begin = collapse(text.slice(before, start)).length
  const finish = collapse(text.slice(before, end)).length
  for (const { segment, index } of sentenceParts(collapse(text.slice(before, after)))) {
    if (index > begin || finish > index + segment.length) continue
    const sentence = segment.trim()
    if (!/[.!?…][”’"')\]]*$/.test(sentence)) return
    const beginTrimmed = index + segment.length - segment.trimStart().length
    if (begin < beginTrimmed || finish > beginTrimmed + sentence.length) return
    return { text: sentence, start: begin - beginTrimmed, end: finish - beginTrimmed }
  }
}

export function splitOriginal(sentence: OriginalSentence) {
  const { text, start, end } = sentence
  return { before: text.slice(0, start), selection: text.slice(start, end), after: text.slice(end) }
}

export function appendSentence(element: HTMLElement, sentence: OriginalSentence) {
  const { before, selection, after } = splitOriginal(sentence)
  const highlight = document.createElement('mark')
  highlight.textContent = selection
  element.append(before, highlight, after)
}
