export interface OriginalSentence {
  text: string
  start: number
  end: number
}

const boundary = '\u0000'
const nonReading = 'script, style, template, noscript, textarea, select, input, iframe, [hidden], glean2anki-selection'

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

function sentenceParts(text: string): Iterable<{ segment: string; index: number }> {
  if (typeof Intl.Segmenter === 'function') {
    return new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)
  }
  return Array.from(text.matchAll(/[^.!?…]+(?:[.!?…]+[”’"')\]]*(?=\s|$)|$)/g), (match) => ({
    segment: match[0], index: match.index,
  }))
}

export function extractSentence(range: Range): OriginalSentence | undefined {
  const root = readingBlock(range)
  if (!root) return
  let text = ''
  let start = -1
  let end = -1

  function read(node: Node) {
    if (node instanceof Text) {
      if (range.intersectsNode(node) && range.comparePoint(node, 0) <= 0 && range.comparePoint(node, node.length) >= 0) {
        const from = node === range.startContainer ? range.startOffset : 0
        const to = node === range.endContainer ? range.endOffset : node.length
        if (from < to) {
          if (start < 0) start = text.length + from
          end = text.length + to
        }
      }
      text += node.data
      return
    }
    if (!(node instanceof Element) || node.matches(nonReading)) return
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return
    if (node.tagName === 'BR') {
      text += boundary
      return
    }
    const breaksText = node !== root && isBlock(style.display)
    if (breaksText) text += boundary
    for (const child of node.childNodes) read(child)
    if (breaksText) text += boundary
  }

  read(root)
  if (start < 0) return
  while (start < end && /\s/.test(text[start])) start++
  while (end > start && /\s/.test(text[end - 1])) end--
  if (start === end) return
  const before = start > 0 ? text.lastIndexOf(boundary, start - 1) + 1 : 0
  const separator = text.indexOf(boundary, start)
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

export function appendSentence(element: HTMLElement, sentence: OriginalSentence) {
  const { text, start, end } = sentence
  const highlight = document.createElement('mark')
  highlight.textContent = text.slice(start, end)
  element.append(text.slice(0, start), highlight, text.slice(end))
}
