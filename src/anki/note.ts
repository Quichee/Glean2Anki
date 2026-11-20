import type { Sense } from '../dictionary'
import { entryDisplayText, type Entry } from '../entries'
import { splitOriginal } from '../sentence'
import { sourceUrl } from '../source'
import type { AudioFiles } from './audio'

export const fieldNames = ['单词', '音标', '释义与例句', '词形', '原句', '来源', '美音音频', '英音音频', '发音点播'] as const

const entities: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '[': '&#91;', ']': '&#93;', '\x1f': ' ',
}

export function escapeHtml(text: string) {
  return text.replace(/[&<>"'\[\]\x1f]/g, (char) => entities[char])
}

function renderSense(sense: Sense) {
  const part = [sense.partOfSpeech, sense.grammar].filter(Boolean).join(' ')
  const label = part ? `<strong>${escapeHtml(part)}</strong>` : ''
  const definition = sense.definition
    ? `<div class="label">DEFINITION</div><p>${label ? `${label} · ` : ''}${escapeHtml(sense.definition)}</p>`
    : label ? `<p>${label}</p>` : ''
  const translation = sense.translation ? `<div class="label">中文</div><p>${escapeHtml(sense.translation)}</p>` : ''
  const examples = sense.examples.map((example) => {
    const gloss = example.translation ? `<div class="translation">${escapeHtml(example.translation)}</div>` : ''
    return `<blockquote>${escapeHtml(example.text)}${gloss}</blockquote>`
  }).join('')
  return `<section class="sense">${definition}${translation}${examples ? `<div class="label">例句</div>${examples}` : ''}</section>`
}

function renderPhonetics(phonetics: NonNullable<Entry['dictionary']>['phonetics']) {
  const { us, uk } = phonetics
  if (!us && !uk && phonetics.default) return `<span>/${escapeHtml(phonetics.default)}/</span>`
  return [us && `<span>美 /${escapeHtml(us)}/</span>`, uk && `<span>英 /${escapeHtml(uk)}/</span>`].filter(Boolean).join('')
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
  const senses = dictionary?.senses.map(renderSense).join('') ?? ''
  const translation = entry.translation ? `<section class="sense"><div class="label">中文</div><p>${escapeHtml(entry.translation)}</p></section>` : ''
  const fields: Record<(typeof fieldNames)[number], string> = {
    单词: escapeHtml(entryDisplayText(entry)),
    音标: dictionary ? renderPhonetics(dictionary.phonetics) : '',
    释义与例句: senses + translation,
    词形: dictionary?.forms.map((form) => `${escapeHtml(form.label)} · ${escapeHtml(form.text)}`).join('<br>') || '',
    原句: renderOriginal(entry),
    来源: renderSource(entry),
    美音音频: audio.us ? `[sound:${audio.us.filename}]` : '',
    英音音频: audio.uk ? `[sound:${audio.uk.filename}]` : '',
    发音点播: audioControl(audio.us?.filename, '美') + audioControl(audio.uk?.filename, '英'),
  }
  return fieldNames.map((name) => fields[name])
}
