import { decodeHtmlEntities, readResponse } from './network'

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
  phonetics: Partial<Record<Accent | 'default', string>>
  forms: { label: string; text: string }[]
}

export type LookupResult = { entry: DictionaryEntry } | { error: string; retry?: boolean }

const cambridgeUrl = 'https://dictionary-api.eliaschen.dev/api/dictionary/en-cn/'
const youdaoUrl = 'https://dict.youdao.com/jsonapi'
const interval = 3000
const missing = { error: '未找到词条，可直接收录。' }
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

function parseCambridge(value: unknown): DictionaryEntry | undefined {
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

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value ? [value] : []
}

function youdaoText(value: unknown) {
  return decodeHtmlEntities(string(value).replace(/<\/?[a-z][^<>]*>/gi, '')).replace(/\s+/g, ' ').trim()
}

function collinsSense(value: unknown): Sense | undefined {
  const item = object(value)
  const gloss = youdaoText(item.tran)
  if (!gloss) return
  const han = gloss.search(/\p{Script=Han}/u)
  // Collins joins the English definition and Chinese gloss in the same field.
  const opening = han < 0 ? -1 : gloss.slice(0, han).search(/[\[(（]\s*$/u)
  const split = opening < 0 ? han : opening
  const examples = list(object(item.exam_sents).sent).map((example) => ({
    text: youdaoText(object(example).eng_sent), translation: youdaoText(object(example).chn_sent),
  })).filter((example) => example.text)
  examples.sort((left, right) => Number(Boolean(right.translation)) - Number(Boolean(left.translation)))
  return {
    partOfSpeech: youdaoText(object(item.pos_entry).pos), grammar: '',
    definition: split < 0 ? gloss : gloss.slice(0, split).trim(),
    translation: split < 0 ? '' : gloss.slice(split).trim(),
    examples: examples.slice(0, 3),
  }
}

function simpleSenses(value: unknown): Sense[] {
  return list(value).flatMap((group) => {
    const item = object(group)
    const explicit = youdaoText(item.tran)
    if (explicit) return [{ partOfSpeech: youdaoText(item.pos), grammar: '', definition: '', translation: explicit, examples: [] }]
    return list(item.tr).flatMap((translation) => {
      const combined = list(object(object(translation).l).i).map(youdaoText).filter(Boolean).join(' ')
      const label = combined.match(/^([a-z]+\.(?:\s*&\s*[a-z]+\.)*)\s*/i)
      const gloss = combined.slice(label?.[0].length ?? 0).trim()
      return gloss ? [{ partOfSpeech: label?.[1] ?? '', grammar: '', definition: '', translation: gloss, examples: [] }] : []
    })
  })
}

function parseYoudao(value: unknown, query: string): DictionaryEntry | undefined {
  const data = object(value)
  const concise = object(list(object(data.ec).word)[0])
  const simple = object(list(object(data.simple).word)[0])
  const collins = list(object(data.collins).collins_entries).map(object)
  const senses = collins.flatMap((group) => list(object(group.entries).entry))
    .flatMap((entry) => list(object(entry).tran_entry)).map(collinsSense).filter((sense) => sense !== undefined)
  if (!senses.length) senses.push(...simpleSenses(concise.trs ?? simple.trs))
  if (!senses.length) return

  const phonetics: DictionaryEntry['phonetics'] = {}
  for (const accent of ['uk', 'us'] as const) {
    const ipa = youdaoText(concise[`${accent}phone`]) || youdaoText(simple[`${accent}phone`])
    if (ipa) phonetics[accent] = ipa.replace(/^\/+|\/+$/g, '')
  }
  if (!phonetics.uk && !phonetics.us) {
    const ipa = youdaoText(concise.phone) || youdaoText(simple.phone) || youdaoText(collins[0]?.phonetic)
    if (ipa) phonetics.default = ipa.replace(/^\/+|\/+$/g, '')
  }
  const forms = list(concise.wfs).map((item) => {
    const form = object(object(item).wf)
    return { label: youdaoText(form.name), text: youdaoText(form.value) }
  }).filter((form) => form.label && form.text)
  const headword = youdaoText(concise['return-phrase']) || youdaoText(simple['return-phrase']) || youdaoText(collins[0]?.headword) || query
  return { headword, senses, phonetics, forms }
}

async function fetchCambridge(query: string): Promise<LookupResult | undefined> {
  try {
    const path = encodeURIComponent(query).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    const response = await fetch(cambridgeUrl + path, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    })
    if (response.status === 404) return
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) {
      return { error: '词典服务暂不可用，可先收录。', retry: true }
    }
    const bytes = await readResponse(response, 3_000_000)
    const data = object(JSON.parse(new TextDecoder().decode(bytes)))
    const entry = parseCambridge(data)
    if (entry) return { entry }
    if (!data.error && Array.isArray(data.definition)) return
    return { error: '词典服务暂不可用，可先收录。', retry: true }
  } catch {
    return { error: '查词失败，可先收录。', retry: true }
  }
}

async function fetchYoudao(query: string): Promise<LookupResult> {
  const url = new URL(youdaoUrl)
  url.searchParams.set('q', query)
  url.searchParams.set('jsonversion', '2')
  url.searchParams.set('dicts', JSON.stringify({ count: 3, dicts: [['ec', 'simple', 'collins']] }))
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' }, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(10_000),
    })
    if (response.status === 404) return missing
    if (!response.ok) throw new Error('Youdao dictionary request failed')
    const bytes = await readResponse(response, 3_000_000)
    const data = object(JSON.parse(new TextDecoder().decode(bytes)))
    if (!data.input && !data.ec && !data.simple && !data.collins) throw new Error('Unexpected Youdao dictionary response')
    const entry = parseYoudao(data, query)
    return entry ? { entry } : missing
  } catch {
    return { error: '有道词典暂不可用，可先收录。', retry: true }
  }
}

async function fetchEntry(query: string): Promise<LookupResult> {
  const result = await fetchCambridge(query) ?? await fetchYoudao(query)
  if ('entry' in result) {
    if (cache.size >= 128) cache.delete(cache.keys().next().value!)
    cache.set(query, result.entry)
  }
  return result
}

export async function lookupEntry(selection: string): Promise<LookupResult> {
  const query = selection.toLowerCase().trim()
  if (!query || !/[a-z]/.test(query)) return missing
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
