import { readLocal, removeLocal, saveLocal } from './browser'
import type { DictionaryEntry } from './dictionary'
import type { SelectionAnchor } from './page-text'
import type { OriginalSentence } from './sentence'
import { sourcePage, type Source } from './source'

export interface Capture {
  selection: string
  sentence?: OriginalSentence
  source?: Source
  dictionary?: DictionaryEntry
  senseIndex?: number
  anchor?: SelectionAnchor
}

export interface Entry extends Capture {
  id: string
  createdAt: number
  date: string
}

export function entryDisplayText(capture: Capture) {
  return capture.dictionary?.headword || capture.selection
}

export function chosenSense(capture: Capture) {
  const senses = capture.dictionary?.senses
  return senses?.[capture.senseIndex ?? 0] ?? senses?.[0]
}

const prefix = 'entry:'
let pendingWrite: Promise<void> = Promise.resolve()

function isEntryKey(key: string) {
  return key.startsWith(prefix)
}

export function entriesChanged(changes: Record<string, unknown>) {
  return Object.keys(changes).some(isEntryKey)
}

function localDate(timestamp: number) {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function normalizedWord(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

function sameWord(first: Capture, second: Capture) {
  const firstHeadword = first.dictionary?.headword
  const secondHeadword = second.dictionary?.headword
  if (firstHeadword && secondHeadword) return normalizedWord(firstHeadword) === normalizedWord(secondHeadword)
  return normalizedWord(first.selection) === normalizedWord(second.selection)
}

function sameContext(first: Capture, second: Capture) {
  if (first.sentence || second.sentence) return first.sentence?.text === second.sentence?.text
  const firstPage = sourcePage(first.source?.url ?? '')
  return Boolean(firstPage && firstPage === sourcePage(second.source?.url ?? ''))
}

export async function isCollected(capture: Capture) {
  return (await readEntries()).some((entry) => sameWord(entry, capture) && sameContext(entry, capture))
}

function writeEntryChange<T>(change: () => Promise<T>) {
  const operation = pendingWrite.then(change)
  pendingWrite = operation.then(() => undefined, () => undefined)
  return operation
}

export function saveEntry(capture: Capture) {
  return writeEntryChange(async () => {
    if (await isCollected(capture)) return 'duplicate' as const
    const createdAt = Date.now()
    const entry: Entry = { ...capture, id: crypto.randomUUID(), createdAt, date: localDate(createdAt) }
    await saveLocal({ [prefix + entry.id]: entry })
    return 'saved' as const
  })
}

export async function readEntries(): Promise<Entry[]> {
  const values = await readLocal()
  return Object.keys(values)
    .filter(isEntryKey)
    .map((key) => {
      const entry = values[key] as Entry
      const dictionary = entry.dictionary as (DictionaryEntry & { word?: string }) | undefined
      return dictionary?.word && !dictionary.headword
        ? { ...entry, dictionary: { ...dictionary, headword: dictionary.word } }
        : entry
    })
    .sort((left, right) => right.date.localeCompare(left.date) || right.createdAt - left.createdAt)
}

export function changeSense(id: string, senseIndex: number) {
  return writeEntryChange(async () => {
    const entry = (await readEntries()).find((item) => item.id === id)
    if (!Number.isInteger(senseIndex) || !entry?.dictionary?.senses[senseIndex]) return false
    await saveLocal({ [prefix + id]: { ...entry, senseIndex } })
    return true
  })
}

export function removeEntries(ids: readonly string[]) {
  return writeEntryChange(() => removeLocal(ids.map((id) => prefix + id)))
}
