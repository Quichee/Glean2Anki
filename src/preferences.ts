import { extension, readLocal, saveLocal } from './browser'

export const highlightColors = {
  teal: { label: '青绿', color: '#14b8a6' },
  yellow: { label: '亮黄', color: '#f8db22' },
  amber: { label: '琥珀', color: '#f7ca45' },
  blue: { label: '蓝', color: '#3299ed' },
  red: { label: '红', color: '#ec5756' },
} as const

type HighlightColor = keyof typeof highlightColors
export type TranslationProvider = 'edge' | 'google'

export function isTranslationProvider(value: unknown): value is TranslationProvider {
  return value === 'edge' || value === 'google'
}

export interface Preferences {
  highlightWords: boolean
  highlightColor: HighlightColor
  defaultDetails: boolean
  translationProvider: TranslationProvider
  paragraphTranslation: boolean
  learningMode: boolean
}

export const defaultPreferences: Preferences = {
  highlightWords: true,
  highlightColor: 'amber',
  defaultDetails: false,
  translationProvider: 'edge',
  paragraphTranslation: false,
  learningMode: false,
}

const keys = {
  highlightWords: 'setting:highlight-words',
  highlightColor: 'setting:highlight-color',
  defaultDetails: 'setting:default-details',
  translationProvider: 'setting:translation-provider',
  paragraphTranslation: 'setting:paragraph-translation',
  learningMode: 'setting:learning-mode',
} satisfies Record<keyof Preferences, string>
const storageKeys = Object.values(keys)

function isHighlightColor(value: unknown): value is HighlightColor {
  return typeof value === 'string' && Object.hasOwn(highlightColors, value)
}

export function savePreference<K extends keyof Preferences>(name: K, value: Preferences[K]) {
  return saveLocal({ [keys[name]]: value })
}

export function observePreferences(change: (preferences: Preferences) => void, readFailed?: () => void) {
  let revision = 0
  async function refresh() {
    const version = ++revision
    try {
      const values = await readLocal(storageKeys)
      if (version !== revision) return
      const highlightWords = values[keys.highlightWords]
      const highlightColor = values[keys.highlightColor]
      const defaultDetails = values[keys.defaultDetails]
      const translationProvider = values[keys.translationProvider]
      change({
        highlightWords: typeof highlightWords === 'boolean' ? highlightWords : defaultPreferences.highlightWords,
        highlightColor: isHighlightColor(highlightColor) ? highlightColor : defaultPreferences.highlightColor,
        defaultDetails: typeof defaultDetails === 'boolean' ? defaultDetails : defaultPreferences.defaultDetails,
        translationProvider: isTranslationProvider(translationProvider) ? translationProvider : defaultPreferences.translationProvider,
        paragraphTranslation: values[keys.paragraphTranslation] === true,
        learningMode: values[keys.learningMode] === true,
      })
    } catch {
      if (version === revision) readFailed?.()
    }
  }
  extension.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && storageKeys.some((key) => Object.hasOwn(changes, key))) void refresh()
  })
  void refresh()
  return refresh
}
