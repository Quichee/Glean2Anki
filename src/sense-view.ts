import type { Sense } from './dictionary'

function sensePart(sense: Sense) {
  return [sense.partOfSpeech, sense.grammar].filter(Boolean).join(' ')
}

export function sensePartLabel(sense: Sense) {
  const part = sensePart(sense)
  if (!part) return
  const label = document.createElement('strong')
  label.className = 'sense-part'
  label.textContent = part
  return label
}

export function senseDefinition(sense: Sense) {
  const english = document.createElement('span')
  english.className = 'sense-english'
  const label = sensePartLabel(sense)
  if (label) english.append(label, ' ')
  english.append(sense.definition)
  return english
}

export function senseContents(sense: Sense) {
  const content = document.createDocumentFragment()
  if (sense.definition) content.append(senseDefinition(sense))
  else {
    const part = sensePartLabel(sense)
    if (part) content.append(part)
  }
  if (sense.translation) {
    const chinese = document.createElement('span')
    chinese.className = 'sense-translation'
    chinese.textContent = sense.translation
    content.append(chinese)
  }
  return content
}
