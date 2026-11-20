export const translationOutput = 'glean2anki-translation, .wupage-translation, .wupage-translation-pending'

export function isTranslationOutput(node: Node) {
  const element = node instanceof Element ? node : node.parentElement
  return Boolean(element?.closest(translationOutput))
}

export function isTranslationMutation(record: MutationRecord) {
  if (isTranslationOutput(record.target)) return true
  const changed = [...record.addedNodes, ...record.removedNodes]
  return changed.length > 0 && changed.every(isTranslationOutput)
}
