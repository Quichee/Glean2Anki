import initSqlJs from 'sql.js'
import { strToU8, zipSync } from 'fflate'
import { extension } from '../browser'
import { entryDisplayText, type Entry } from '../entries'
import { collectAudio } from './audio'
import { fieldNames, noteFields } from './note'
import { backTemplate, cardStyles, frontTemplate } from './template'

const noteTypeId = 1762000521931
const deckId = 1762000521932

const schema = `
  CREATE TABLE col (id INTEGER PRIMARY KEY, crt INTEGER NOT NULL, mod INTEGER NOT NULL,
    scm INTEGER NOT NULL, ver INTEGER NOT NULL, dty INTEGER NOT NULL, usn INTEGER NOT NULL,
    ls INTEGER NOT NULL, conf TEXT NOT NULL, models TEXT NOT NULL, decks TEXT NOT NULL,
    dconf TEXT NOT NULL, tags TEXT NOT NULL);
  CREATE TABLE notes (id INTEGER PRIMARY KEY, guid TEXT NOT NULL, mid INTEGER NOT NULL,
    mod INTEGER NOT NULL, usn INTEGER NOT NULL, tags TEXT NOT NULL, flds TEXT NOT NULL,
    sfld INTEGER NOT NULL, csum INTEGER NOT NULL, flags INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER NOT NULL, did INTEGER NOT NULL,
    ord INTEGER NOT NULL, mod INTEGER NOT NULL, usn INTEGER NOT NULL, type INTEGER NOT NULL,
    queue INTEGER NOT NULL, due INTEGER NOT NULL, ivl INTEGER NOT NULL, factor INTEGER NOT NULL,
    reps INTEGER NOT NULL, lapses INTEGER NOT NULL, left INTEGER NOT NULL, odue INTEGER NOT NULL,
    odid INTEGER NOT NULL, flags INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE TABLE revlog (id INTEGER PRIMARY KEY, cid INTEGER NOT NULL, usn INTEGER NOT NULL,
    ease INTEGER NOT NULL, ivl INTEGER NOT NULL, lastIvl INTEGER NOT NULL, factor INTEGER NOT NULL,
    time INTEGER NOT NULL, type INTEGER NOT NULL);
  CREATE TABLE graves (usn INTEGER NOT NULL, oid INTEGER NOT NULL, type INTEGER NOT NULL);
`

function regularDeck(id: number, name: string) {
  return {
    id, name, mod: 0, usn: -1, desc: '', dyn: 0, conf: 1, collapsed: false, browserCollapsed: false,
    lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0], extendNew: 0, extendRev: 0,
  }
}

const noteType = {
  id: noteTypeId, name: 'Glean2Anki', type: 0, mod: 1, usn: -1, sortf: 0, did: deckId,
  flds: fieldNames.map((name, ord) => ({ name, ord, id: ord + 1, sticky: false, rtl: false, font: 'Arial', size: 20 })),
  tmpls: [{ name: '词条', id: 1, ord: 0, qfmt: frontTemplate, afmt: backTemplate, bqfmt: '', bafmt: '', did: null }],
  css: cardStyles, latexPre: '', latexPost: '', req: [[0, 'any', [0]]],
}

const deckOptions = {
  id: 1, name: 'Default', mod: 0, usn: -1, autoplay: true, replayq: true, timer: 0, maxTaken: 60,
  new: { bury: false, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 },
  rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
  lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
}

let sqlite: ReturnType<typeof initSqlJs> | undefined

async function fieldChecksum(text: string) {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text))
  return new DataView(digest).getUint32(0)
}

export async function createPackage(entries: readonly Entry[]) {
  if (!entries.length) throw new Error('请选择要导出的条目。')
  sqlite ??= initSqlJs({ useOldExtensionFunctions: false, locateFile: (name) => extension.runtime.getURL(name) }).catch((error: unknown) => {
    sqlite = undefined
    throw error
  })
  const [{ Database }, audio] = await Promise.all([sqlite, collectAudio(entries)])
  const db = new Database()
  try {
    db.run(schema)
    db.run('BEGIN')
    const stamp = Date.now()
    const seconds = Math.floor(stamp / 1000)
    db.run('INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, ?)', [
      seconds, stamp, stamp,
      JSON.stringify({ curModel: noteTypeId, curDeck: deckId, activeDecks: [deckId], schedVer: 2, nextPos: entries.length + 1 }),
      JSON.stringify({ [noteTypeId]: noteType }),
      JSON.stringify({ 1: regularDeck(1, 'Default'), [deckId]: regularDeck(deckId, 'Glean2Anki') }),
      JSON.stringify({ 1: deckOptions }), '{}',
    ])

    for (const [index, entry] of entries.entries()) {
      const id = stamp + index
      const word = entryDisplayText(entry)
      const headword = entry.dictionary?.headword
      const pronunciations = headword ? audio.names.get(headword) : undefined
      const recordings = Object.values(pronunciations ?? {})
      // Anki compares whole-second note timestamps when reimporting an existing GUID.
      const modified = Math.floor(Math.max(entry.updatedAt ?? entry.createdAt, ...recordings.map((item) => item.acquiredAt)) / 1000) + recordings.length
      db.run('INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, ?)', [
        id, entry.id.replaceAll('-', ''), noteTypeId, modified, '', noteFields(entry, pronunciations).join('\x1f'),
        word, await fieldChecksum(word), '',
      ])
      db.run('INSERT INTO cards VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, ?)', [
        id, id, deckId, modified, index + 1, '{}',
      ])
    }
    db.run('COMMIT')
    const archive: Record<string, Uint8Array> = { 'collection.anki2': db.export() }
    const media: Record<string, string> = {}
    for (const [index, [name, bytes]] of [...audio.files].entries()) {
      archive[index] = bytes
      media[index] = name
    }
    archive.media = strToU8(JSON.stringify(media))
    return zipSync(archive)
  } finally {
    db.close()
  }
}
