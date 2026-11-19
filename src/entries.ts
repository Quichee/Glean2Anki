import { readLocal, saveLocal } from './browser'
import type { DictionaryEntry } from './dictionary'
import type { OriginalSentence } from './sentence'
import type { Source } from './source'

export interface Capture {
  selection: string
  sentence?: OriginalSentence
  source?: Source
  dictionary?: DictionaryEntry
}

export interface Entry extends Capture {
  id: string
  createdAt: number
  date: string
}

export function entryDisplayText(capture: Capture) {
  return capture.dictionary?.headword || capture.selection
}

const prefix = 'entry:'

function localDate(timestamp: number) {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export async function saveEntry(capture: Capture) {
  const createdAt = Date.now()
  const entry: Entry = { ...capture, id: crypto.randomUUID(), createdAt, date: localDate(createdAt) }
  await saveLocal({ [prefix + entry.id]: entry })
}

export async function readEntries(): Promise<Entry[]> {
  const values = await readLocal()
  return Object.keys(values)
    .filter((key) => key.startsWith(prefix))
    .map((key) => values[key] as Entry)
    .sort((left, right) => right.date.localeCompare(left.date) || right.createdAt - left.createdAt)
}
