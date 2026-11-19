import type { Sense } from '../dictionary'
import { entryDisplayText, type Entry } from '../entries'
import { splitOriginal } from '../sentence'
import { sourceUrl } from '../source'
import type { AudioFiles } from './audio'

export const fieldNames = ['单词', '音标', '释义与例句', '词形', '原句', '来源', '美音音频', '英音音频', '发音点播'] as const

export const frontTemplate = '<div class="headword">{{单词}}</div>\n{{美音音频}}'
export const backTemplate = [
  '{{#音标}}<div class="phonetics">{{音标}}</div>{{/音标}}',
  '{{#发音点播}}<div class="pronunciations">{{发音点播}}</div>{{/发音点播}}',
  '{{释义与例句}}',
  '{{#词形}}<section class="forms"><div class="label">相关</div>{{词形}}</section>{{/词形}}',
  '{{#原句}}<div class="original">{{原句}}</div>{{/原句}}',
  '{{#来源}}<div class="source">{{来源}}</div>{{/来源}}',
].join('\n')
export const cardStyles = `
.card { font: 16px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; text-align: left; overflow-wrap: anywhere; }
.headword { padding: 8px 4px; text-align: center; font-size: 28px; line-height: 1.25; letter-spacing: -.02em; font-weight: 600; }
.phonetics { display: flex; flex-wrap: wrap; gap: 8px 16px; margin-bottom: 12px; font-size: 14px; opacity: .7; }
.pronunciations { display: flex; flex-wrap: wrap; gap: 8px 16px; margin-bottom: 14px; }
.pronunciations label { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; }
.pronunciations audio { width: 155px; height: 30px; }
.label { margin: 0 0 4px; font-size: 11px; letter-spacing: .08em; opacity: .65; }
.sense { margin: 0 0 14px; padding-bottom: 12px; border-bottom: 1px solid rgba(128, 128, 128, .28); }
.sense p { margin: 0 0 10px; }
.sense p:last-child { margin-bottom: 0; }
.sense blockquote { margin: 0 0 6px; padding-left: 10px; border-left: 2px solid rgba(128, 128, 128, .42); }
.translation { font-size: .9em; opacity: .76; }
.forms { margin-bottom: 14px; }
.original { margin: 10px 0 6px; font-size: 14px; font-style: italic; }
.original mark { color: inherit; background: rgba(162, 200, 107, .35); }
.source { font-size: 13px; }
.source a { color: inherit; text-decoration: none; border-bottom: 1px solid currentColor; opacity: .72; }
`

const entities: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '[': '&#91;', ']': '&#93;', '\x1f': ' ',
}

export function escapeHtml(text: string) {
  return text.replace(/[&<>"'\[\]\x1f]/g, (char) => entities[char])
}

function renderSense(sense: Sense) {
  const part = [sense.partOfSpeech, sense.grammar].filter(Boolean).join(' ')
  const definition = (part ? `<strong>${escapeHtml(part)}</strong> · ` : '') + escapeHtml(sense.definition)
  const translation = sense.translation ? `<div class="label">中文</div><p>${escapeHtml(sense.translation)}</p>` : ''
  const examples = sense.examples.map((example) => {
    const gloss = example.translation ? `<div class="translation">${escapeHtml(example.translation)}</div>` : ''
    return `<blockquote>${escapeHtml(example.text)}${gloss}</blockquote>`
  }).join('')
  return `<section class="sense"><div class="label">DEFINITION</div><p>${definition}</p>${translation}${examples ? `<div class="label">例句</div>${examples}` : ''}</section>`
}

function renderPhonetics(phonetics: NonNullable<Entry['dictionary']>['phonetics']) {
  const { us, uk } = phonetics
  if (us && us === uk) return `/${escapeHtml(us)}/`
  return [us && `<span>美音 /${escapeHtml(us)}/</span>`, uk && `<span>英音 /${escapeHtml(uk)}/</span>`].filter(Boolean).join('')
}

function renderOriginal(entry: Entry) {
  if (!entry.sentence) return ''
  const { before, selection, after } = splitOriginal(entry.sentence)
  return `${escapeHtml(before)}<mark>${escapeHtml(selection)}</mark>${escapeHtml(after)}`
}

function renderSource(entry: Entry) {
  if (!entry.source) return ''
  const url = sourceUrl(entry.source.url)
  return url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${escapeHtml(entry.source.title || url)}</a>` : ''
}

function audioControl(name: string | undefined, label: string) {
  return name ? `<label>${label}<audio controls preload="none" src="${escapeHtml(name)}"></audio></label>` : ''
}

export function noteFields(entry: Entry, audio: AudioFiles = {}) {
  const dictionary = entry.dictionary
  const fields: Record<(typeof fieldNames)[number], string> = {
    单词: escapeHtml(entryDisplayText(entry)),
    音标: dictionary ? renderPhonetics(dictionary.phonetics) : '',
    释义与例句: dictionary?.senses.map(renderSense).join('') || '',
    词形: dictionary?.forms.map((form) => `${escapeHtml(form.label)} · ${escapeHtml(form.text)}`).join('<br>') || '',
    原句: renderOriginal(entry),
    来源: renderSource(entry),
    美音音频: audio.us ? `[sound:${audio.us.filename}]` : '',
    英音音频: audio.uk ? `[sound:${audio.uk.filename}]` : '',
    发音点播: audioControl(audio.us?.filename, '美音') + audioControl(audio.uk?.filename, '英音'),
  }
  return fieldNames.map((name) => fields[name])
}
