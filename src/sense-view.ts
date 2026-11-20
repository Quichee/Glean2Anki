import type { Sense } from './dictionary'

export function sensePart(sense: Sense) {
  return [sense.partOfSpeech, sense.grammar].filter(Boolean).join(' ')
}

export function senseContents(sense: Sense) {
  const english = document.createElement('span')
  english.className = 'sense-english'
  const part = sensePart(sense)
  if (part) {
    const label = document.createElement('strong')
    label.className = 'sense-part'
    label.textContent = part
    english.append(label, ' ')
  }
  english.append(sense.definition)
  const content = document.createDocumentFragment()
  content.append(english)
  if (sense.translation) {
    const chinese = document.createElement('span')
    chinese.className = 'sense-translation'
    chinese.textContent = sense.translation
    content.append(chinese)
  }
  return content
}
