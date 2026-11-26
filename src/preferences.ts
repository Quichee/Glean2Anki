import { extension, readLocal, saveLocal } from './browser'

export const highlightColors = {
  teal: { label: '青绿', color: '#14b8a6' },
  yellow: { label: '亮黄', color: '#f8db22' },
  amber: { label: '琥珀', color: '#f7ca45' },
  blue: { label: '蓝', color: '#3299ed' },
  red: { label: '红', color: '#ec5756' },
} as const

type HighlightColor = keyof typeof highlightColors
export const translationTextColors = {
  teal: '#397a72',
  yellow: '#857735',
  amber: '#896835',
  blue: '#426c93',
  red: '#995e60',
} satisfies Record<HighlightColor, string>

export type TranslationProvider = 'edge' | 'google'
export interface FloatingBallPosition {
  side: 'left' | 'right'
  height: number
}

export function isTranslationProvider(value: unknown): value is TranslationProvider {
  return value === 'edge' || value === 'google'
}

export interface Preferences {
  highlightWords: boolean
  highlightColor: HighlightColor
  showEnglish: boolean
  translationProvider: TranslationProvider
  translationColor: 'default' | HighlightColor
  paragraphTranslation: boolean
  learningMode: boolean
  floatingBall: boolean
  floatingBallPosition: FloatingBallPosition
}

export const defaultPreferences: Preferences = {
  highlightWords: true,
  highlightColor: 'amber',
  showEnglish: false,
  translationProvider: 'edge',
  translationColor: 'default',
  paragraphTranslation: false,
  learningMode: false,
  floatingBall: true,
  floatingBallPosition: { side: 'right', height: 0.86 },
}

const keys = {
  highlightWords: 'setting:highlight-words',
  highlightColor: 'setting:highlight-color',
  showEnglish: 'setting:show-english',
  translationProvider: 'setting:translation-provider',
  translationColor: 'setting:translation-color',
  paragraphTranslation: 'setting:paragraph-translation',
  learningMode: 'setting:learning-mode',
  floatingBall: 'setting:floating-ball',
  floatingBallPosition: 'setting:floating-ball-position',
} satisfies Record<keyof Preferences, string>
const previousEnglishKey = 'setting:default-details'
const storageKeys = [...Object.values(keys), previousEnglishKey]

function isHighlightColor(value: unknown): value is HighlightColor {
  return typeof value === 'string' && Object.hasOwn(highlightColors, value)
}

function ballPosition(value: unknown): FloatingBallPosition {
  if (value && typeof value === 'object' && 'side' in value && 'height' in value
      && (value.side === 'left' || value.side === 'right') && typeof value.height === 'number'
      && value.height >= 0 && value.height <= 1) return { side: value.side, height: value.height }
  return defaultPreferences.floatingBallPosition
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
      const showEnglish = values[keys.showEnglish] ?? values[previousEnglishKey]
      const translationProvider = values[keys.translationProvider]
      const translationColor = values[keys.translationColor]
      change({
        highlightWords: typeof highlightWords === 'boolean' ? highlightWords : defaultPreferences.highlightWords,
        highlightColor: isHighlightColor(highlightColor) ? highlightColor : defaultPreferences.highlightColor,
        showEnglish: typeof showEnglish === 'boolean' ? showEnglish : defaultPreferences.showEnglish,
        translationProvider: isTranslationProvider(translationProvider) ? translationProvider : defaultPreferences.translationProvider,
        translationColor: isHighlightColor(translationColor) ? translationColor : defaultPreferences.translationColor,
        paragraphTranslation: values[keys.paragraphTranslation] === true,
        learningMode: values[keys.learningMode] === true,
        floatingBall: values[keys.floatingBall] !== false,
        floatingBallPosition: ballPosition(values[keys.floatingBallPosition]),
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
