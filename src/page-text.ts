import { extractSentence, readingBoundary, walkReadingText, type OriginalSentence } from './sentence'

export interface SelectionAnchor {
  before: string
  after: string
  occurrence: number
  count: number
}

interface Location {
  start: number
  end: number
}

interface Candidate extends Location {
  quoteStart: number
  quoteEnd: number
}

interface PageSelection {
  selection: string
  sentence?: OriginalSentence
  anchor?: SelectionAnchor
}

const contextLength = 64
const wordCharacter = /[\p{L}\p{N}_]/u
const readingSpace = /[\s\u0000]+/g

function firstMatch<T>(items: readonly T[], matches: (item: T) => boolean) {
  let low = 0
  let high = items.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (matches(items[middle])) high = middle
    else low = middle + 1
  }
  return low
}

export class PageText {
  private readonly nodes: (Location & { node: Text })[] = []
  private readonly gaps: { raw: number; normalized: number; removed: number }[] = []
  private readonly raw: string
  private readonly text: string
  private readonly textWithoutBoundaries: string

  constructor(root: Element) {
    const chunks: string[] = []
    let offset = 0
    walkReadingText(root, (node) => {
      if (!node.length) return
      this.nodes.push({ node, start: offset, end: offset + node.length })
      chunks.push(node.data)
      offset += node.length
    }, () => {
      chunks.push(readingBoundary)
      offset++
    })
    this.raw = chunks.join('')
    this.text = this.raw.replace(readingSpace, (space) => space.includes(readingBoundary) ? readingBoundary : ' ')
    this.textWithoutBoundaries = this.text.replaceAll(readingBoundary, ' ')
    let removed = 0
    for (const match of this.raw.matchAll(readingSpace)) {
      if (match[0].length === 1) continue
      const raw = match.index + match[0].length
      removed += match[0].length - 1
      this.gaps.push({ raw, normalized: raw - removed, removed })
    }
  }

  private context({ quoteStart, quoteEnd }: Candidate) {
    return {
      before: this.text.slice(Math.max(0, quoteStart - contextLength), quoteStart),
      after: this.text.slice(quoteEnd, quoteEnd + contextLength),
    }
  }

  private candidates({ sentence, selection }: PageSelection, wholeWords: boolean) {
    const quote = sentence?.text ?? selection
    const text = sentence ? this.text : this.textWithoutBoundaries
    const locations: Candidate[] = []
    if (!quote) return locations
    for (let index = text.indexOf(quote); index !== -1; index = text.indexOf(quote, index + 1)) {
      if (!sentence && wholeWords && (
        (wordCharacter.test(quote[0]) && wordCharacter.test(text[index - 1] ?? '')) ||
        (wordCharacter.test(quote[quote.length - 1]) && wordCharacter.test(text[index + quote.length] ?? ''))
      )) continue
      const location = {
        start: index + (sentence?.start ?? 0), end: index + (sentence?.end ?? quote.length),
        quoteStart: index, quoteEnd: index + quote.length,
      }
      if (sentence) {
        const range = this.rangeAt(location)
        const found = range && extractSentence(range)
        if (found?.text !== sentence.text || found.start !== sentence.start || found.end !== sentence.end) continue
      }
      locations.push(location)
    }
    return locations
  }

  private rangeAt({ start, end }: Location) {
    if (start < 0 || end <= start || end > this.text.length) return
    const rawStart = start + this.removedBefore(start, 'normalized')
    const rawEnd = end + this.removedBefore(end, 'normalized')
    const first = this.nodes[firstMatch(this.nodes, (chunk) => chunk.end > rawStart)]
    const last = this.nodes[firstMatch(this.nodes, (chunk) => chunk.end >= rawEnd)]
    if (!first || !last || first.start > rawStart || last.start >= rawEnd) return
    const range = document.createRange()
    range.setStart(first.node, rawStart - first.start)
    range.setEnd(last.node, rawEnd - last.start)
    return range
  }

  private removedBefore(offset: number, axis: 'raw' | 'normalized') {
    const next = firstMatch(this.gaps, (gap) => gap[axis] > offset)
    return this.gaps[next - 1]?.removed ?? 0
  }

  anchorFor(range: Range, selected: PageSelection): SelectionAnchor | undefined {
    let start = -1
    let end = -1
    for (const { node, start: offset, end: next } of this.nodes) {
      if (!range.intersectsNode(node)) continue
      const from = node === range.startContainer ? offset + range.startOffset : offset
      const to = node === range.endContainer ? offset + range.endOffset : next
      if (from >= to) continue
      if (start === -1) start = from
      end = to
    }
    if (start === -1) return
    while (start < end && /\s/.test(this.raw[start])) start++
    while (end > start && /\s/.test(this.raw[end - 1])) end--
    const normalizedStart = start - this.removedBefore(start, 'raw')
    const normalizedEnd = end - this.removedBefore(end, 'raw')
    const candidates = this.candidates(selected, false)
    const occurrence = candidates.findIndex((position) => position.start === normalizedStart && position.end === normalizedEnd)
    if (occurrence === -1) return
    return { ...this.context(candidates[occurrence]), occurrence, count: candidates.length }
  }

  locate(selected: PageSelection) {
    const { anchor } = selected
    const candidates = this.candidates(selected, !anchor)
    if (!candidates.length) return
    if (!anchor) return candidates.length === 1 ? this.rangeAt(candidates[0]) : undefined
    if (anchor.count === 1 && candidates.length === 1) {
      if (selected.sentence) return this.rangeAt(candidates[0])
      const { before, after } = this.context(candidates[0])
      return before === anchor.before || after === anchor.after ? this.rangeAt(candidates[0]) : undefined
    }
    const matching = candidates.filter((position) => {
      const { before, after } = this.context(position)
      return before === anchor.before && after === anchor.after
    })
    if (matching.length === 1) return this.rangeAt(matching[0])
    const ordinal = candidates[anchor.occurrence]
    if (candidates.length === anchor.count && matching.includes(ordinal)) return this.rangeAt(ordinal)
  }
}
