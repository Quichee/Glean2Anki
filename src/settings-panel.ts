import { isOrionBuild } from './browser'
import { highlightColors, isTranslationProvider, observePreferences, savePreference, type Preferences } from './preferences'

export function initSettingsPanel() {
  const library = document.querySelector<HTMLElement>('#library-view')!
  const libraryContent = library.querySelector<HTMLElement>('.library-content')!
  const open = document.querySelector<HTMLButtonElement>('#open-settings')!
  const settings = document.querySelector<HTMLElement>('#settings-view')!
  const settingsContent = settings.querySelector<HTMLElement>('.settings-content')!
  const back = settings.querySelector<HTMLButtonElement>('#settings-back')!
  const highlight = settings.querySelector<HTMLInputElement>('#highlight-words')!
  const english = settings.querySelector<HTMLInputElement>('#show-english')!
  const ball = settings.querySelector<HTMLInputElement>('#floating-ball')!
  const colors = settings.querySelector<HTMLFieldSetElement>('#highlight-colors')!
  const provider = settings.querySelector<HTMLSelectElement>('#translation-provider')!
  const paragraph = settings.querySelector<HTMLInputElement>('#paragraph-translation')!
  const learning = settings.querySelector<HTMLInputElement>('#learning-mode')!
  const feedback = settings.querySelector<HTMLParagraphElement>('.settings-feedback')!
  const swatches = new Map<Preferences['highlightColor'], HTMLInputElement>()
  let scrollTop = 0

  function showFeedback(message: string) {
    feedback.textContent = message
    feedback.hidden = !message
  }

  const refresh = observePreferences((preferences) => {
    highlight.checked = preferences.highlightWords
    english.checked = preferences.showEnglish
    ball.checked = preferences.floatingBall
    provider.value = preferences.translationProvider
    paragraph.checked = !isOrionBuild && preferences.paragraphTranslation
    learning.checked = preferences.learningMode
    for (const [name, swatch] of swatches) swatch.checked = name === preferences.highlightColor
    highlight.disabled = english.disabled = ball.disabled = colors.disabled = provider.disabled = learning.disabled = false
    paragraph.disabled = isOrionBuild
    showFeedback('')
  }, () => showFeedback('无法读取设置，请重试。'))

  async function save<K extends keyof Preferences>(name: K, value: Preferences[K]) {
    showFeedback('')
    try {
      await savePreference(name, value)
    } catch {
      await refresh()
      showFeedback('设置未能保存，请重试。')
    }
  }

  const options = document.createElement('div')
  options.className = 'color-options'
  for (const name of Object.keys(highlightColors) as Preferences['highlightColor'][]) {
    const { label, color } = highlightColors[name]
    const swatch = document.createElement('input')
    swatch.type = 'radio'
    swatch.name = 'highlight-color'
    swatch.className = 'color-swatch'
    swatch.setAttribute('aria-label', label)
    swatch.title = label
    swatch.style.setProperty('--swatch-color', color)
    swatch.addEventListener('change', () => void save('highlightColor', name))
    options.append(swatch)
    swatches.set(name, swatch)
  }
  colors.append(options)
  highlight.addEventListener('change', () => void save('highlightWords', highlight.checked))
  english.addEventListener('change', () => void save('showEnglish', english.checked))
  ball.addEventListener('change', () => void save('floatingBall', ball.checked))

  provider.addEventListener('change', () => {
    if (isTranslationProvider(provider.value)) void save('translationProvider', provider.value)
  })
  paragraph.addEventListener('change', () => void save('paragraphTranslation', paragraph.checked))
  learning.addEventListener('change', () => void save('learningMode', learning.checked))

  open.addEventListener('click', () => {
    scrollTop = libraryContent.scrollTop
    library.hidden = true
    settings.hidden = false
    settingsContent.scrollTop = 0
    back.focus({ preventScroll: true })
    void refresh()
  })
  back.addEventListener('click', () => {
    settings.hidden = true
    library.hidden = false
    libraryContent.scrollTop = scrollTop
    open.focus({ preventScroll: true })
  })
  window.addEventListener('focus', () => { if (!settings.hidden) void refresh() })
}
