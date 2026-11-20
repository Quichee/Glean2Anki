import { readResponse } from './network'
import type { TranslationProvider } from './preferences'

export const pageTranslationMenu = 'translate-page'
export const translationBatchLength = 4_000
export const translationBatchCount = 16
export const maxParagraphLength = 32_000

export type TranslationResult = { translations: string[] } | { error: string }

const edgeEndpoint = 'https://edge.microsoft.com/translate/translatetext?from=en&to=zh-Hans&isEnterpriseClient=false'
const googleEndpoint = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=zh-CN'

function splitText(text: string, limit: number) {
  const pieces: string[] = []
  while (text.length > limit) {
    const space = text.lastIndexOf(' ', limit)
    let end = space > limit / 2 ? space : limit
    const last = text.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff) end--
    pieces.push(text.slice(0, end))
    text = text.slice(end).trimStart()
  }
  if (text) pieces.push(text)
  return pieces
}

async function translateRequest(url: string | URL, init: RequestInit, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { ...init, signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
  if (!response.ok) throw new Error(`翻译服务返回 HTTP ${response.status}。`)
  return JSON.parse(new TextDecoder().decode(await readResponse(response, 256_000)))
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decodeEntities(text: string) {
  return text.replace(/&(#(?:x[\da-f]+|\d+)|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity: string) => {
    const normalized = entity.toLowerCase()
    if (!normalized.startsWith('#')) return entities[normalized] ?? match
    const hex = normalized.startsWith('#x')
    const value = Number.parseInt(normalized.slice(hex ? 2 : 1), hex ? 16 : 10)
    return value <= 0x10ffff ? String.fromCodePoint(value) : match
  })
}

function validate(results: unknown[], count: number): string[] {
  if (results.length !== count || !results.every((value) => typeof value === 'string' && value.trim())) {
    throw new Error('翻译服务未返回完整译文。')
  }
  return results as string[]
}

async function translateEdge(texts: string[], signal: AbortSignal) {
  // Edge's webpage service parses literal angle brackets as markup.
  const body = texts.map((text) => text.replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]!))
  const payload = await translateRequest(edgeEndpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, signal)
  const rows = Array.isArray(payload) ? payload.map((row) => row?.translations?.[0]?.text) : []
  return validate(rows, texts.length).map(decodeEntities)
}

async function translateGoogle(texts: string[], signal: AbortSignal) {
  const url = new URL(googleEndpoint)
  for (const text of texts) url.searchParams.append('q', text)
  const payload = await translateRequest(url, {}, signal)
  const rows = Array.isArray(payload) ? payload.map((row) => Array.isArray(row) ? row[0] : row) : []
  return validate(rows, texts.length)
}

export async function translateParagraphs(provider: TranslationProvider, texts: string[]): Promise<TranslationResult> {
  const output: string[][] = texts.map(() => [])
  const limit = provider === 'google' ? 500 : translationBatchLength
  const pieces = texts.flatMap((text, index) => splitText(text, limit).map((piece) => ({ index, piece })))
  const translate = provider === 'google' ? translateGoogle : translateEdge
  const budget = provider === 'google' ? 7_200 : translationBatchLength
  const signal = AbortSignal.timeout(25_000)
  try {
    for (let first = 0; first < pieces.length;) {
      let size = 0
      let end = first
      while (end < pieces.length && end - first < translationBatchCount) {
        const text = pieces[end].piece
        const length = provider === 'google' ? new URLSearchParams({ q: text }).toString().length + 1 : text.length
        if (size + length > budget) break
        size += length
        end++
      }
      const batch = pieces.slice(first, end)
      const translations = await translate(batch.map(({ piece }) => piece), signal)
      batch.forEach(({ index }, offset) => output[index].push(translations[offset]))
      first = end
    }
    return { translations: output.map((parts) => parts.join(' ')) }
  } catch {
    const name = provider === 'edge' ? 'Edge' : 'Google'
    return { error: `${name} 翻译暂不可用，请重试或在设置中切换服务。` }
  }
}
