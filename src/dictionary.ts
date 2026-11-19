import { readResponse } from './network'

export type Accent = 'uk' | 'us'

interface Example {
  text: string
  translation: string
}

export interface Sense {
  partOfSpeech: string
  grammar: string
  definition: string
  translation: string
  examples: Example[]
}

export interface DictionaryEntry {
  headword: string
  senses: Sense[]
  phonetics: Partial<Record<Accent, string>>
  forms: { label: string; text: string }[]
}

export type LookupResult = { entry: DictionaryEntry } | { error: string; retry?: boolean }

const baseUrl = 'https://dictionary-api.eliaschen.dev/api/dictionary/en-cn/'
const interval = 3000
const missing = '未找到词条，可直接收录。'
const cache = new Map<string, DictionaryEntry>()
const pending = new Map<string, Promise<LookupResult>>()
let lastStart = -Infinity

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function string(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function partOfSpeech(value: string) {
  return value.replace(/\[[^\]]*\]/g, '').trim()
}

function grammar(value: string) {
  return Array.from(value.matchAll(/\[([^\]]+)\]/g), ([, text]) => `[${text.trim().replace(/\s+/g, ' ')}]`).join(' ')
}

function parseEntry(value: unknown): DictionaryEntry | undefined {
  const data = object(value)
  const headword = string(data.word)
  if (!headword || data.error || !Array.isArray(data.definition)) return

  const phonetics: DictionaryEntry['phonetics'] = {}
  const marks = new Map<string, string>()
  if (Array.isArray(data.pronunciation)) {
    for (const value of data.pronunciation) {
      const item = object(value)
      const pos = string(item.pos)
      const label = partOfSpeech(pos)
      const mark = grammar(pos)
      marks.set(label, marks.has(label) && marks.get(label) !== mark ? '' : mark)
      const accent = string(item.lang).toLowerCase()
      const phonetic = string(item.pron).replace(/^\/+|\/+$/g, '')
      if ((accent === 'uk' || accent === 'us') && phonetic) phonetics[accent] ??= phonetic
    }
  }

  const senses: Sense[] = []
  const seen = new Set<string>()
  for (const value of data.definition) {
    const item = object(value)
    const definition = string(item.text)
    const pos = string(item.pos)
    const translation = string(item.translation)
    const key = JSON.stringify([pos, definition, translation])
    if (!definition || seen.has(key)) continue
    seen.add(key)
    const examples = Array.isArray(item.example) ? item.example.map((value: unknown) => {
      const example = object(value)
      return { text: string(example.text), translation: string(example.translation) }
    }).filter((example) => example.text) : []
    examples.sort((left, right) => Number(Boolean(right.translation)) - Number(Boolean(left.translation)))
    senses.push({
      partOfSpeech: partOfSpeech(pos),
      grammar: string(item.grammar) || grammar(pos) || marks.get(pos) || '',
      definition,
      translation,
      examples: examples.slice(0, 3),
    })
  }
  if (!senses.length) return

  const forms = Array.isArray(data.verbs) ? data.verbs.map((value: unknown) => {
    const form = object(value)
    return { label: string(form.type), text: string(form.text) }
  }).filter((form) => form.label && form.text) : []
  return { headword, senses, phonetics, forms }
}

async function fetchEntry(query: string): Promise<LookupResult> {
  try {
    const path = encodeURIComponent(query).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    const response = await fetch(baseUrl + path, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    })
    if (response.status === 404) return { error: missing }
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) {
      return { error: '词典服务暂不可用，可先收录。', retry: true }
    }
    const bytes = await readResponse(response, 3_000_000)
    const entry = parseEntry(JSON.parse(new TextDecoder().decode(bytes)))
    if (!entry) return { error: missing }
    if (cache.size >= 128) cache.delete(cache.keys().next().value!)
    cache.set(query, entry)
    return { entry }
  } catch {
    return { error: '查词失败，可先收录。', retry: true }
  }
}

export async function lookupEntry(selection: string): Promise<LookupResult> {
  const query = selection.toLowerCase().trim()
  if (!query || !/[a-z]/.test(query)) return { error: missing }
  const cached = cache.get(query)
  if (cached) return { entry: cached }
  const inflight = pending.get(query)
  if (inflight) return inflight
  if (Date.now() - lastStart < interval) return { error: '查询间隔至少 3 秒，可先收录或稍后重试。', retry: true }

  lastStart = Date.now()
  const operation = fetchEntry(query)
  pending.set(query, operation)
  try {
    return await operation
  } finally {
    pending.delete(query)
  }
}
