import { extension, isOrionBuild } from './browser'
import { viewportBounds } from './floating-card'
import { defaultPreferences, savePreference, type Preferences } from './preferences'

const switches = {
  highlightWords: '高亮词汇', paragraphTranslation: '段落翻译', learningMode: '学习模式',
} as const
type Setting = keyof typeof switches

const size = 36
const margin = 6

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max))
}

export function attachTranslationBall(shadow: ShadowRoot, toggleTranslation: () => void) {
  const root = document.createElement('div')
  root.className = 'translation-ball'
  root.dataset.side = 'right'
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'translation-ball-button'
  button.setAttribute('aria-expanded', 'false')
  button.setAttribute('aria-controls', 'translation-ball-menu')
  const icon = document.createElement('img')
  icon.src = extension.runtime.getURL('icon.png')
  icon.alt = ''
  icon.draggable = false
  button.append(icon)
  const menu = document.createElement('section')
  menu.className = 'translation-ball-menu'
  menu.id = 'translation-ball-menu'
  menu.ariaLabel = '快捷设置'
  menu.hidden = true
  root.append(button, menu)
  shadow.append(root)

  let preferences = defaultPreferences
  let position = preferences.floatingBallPosition
  let press: { pointer: number; x: number; y: number; left: number; top: number; moved: boolean } | undefined
  let hold: ReturnType<typeof setTimeout> | undefined
  let leave: ReturnType<typeof setTimeout> | undefined
  let skipClick = false
  let waitForPointerExit = false
  const inputs = new Map<Setting, HTMLInputElement>()

  for (const setting of Object.keys(switches) as Setting[]) {
    if (setting === 'paragraphTranslation' && isOrionBuild) continue
    const label = document.createElement('label')
    label.textContent = switches[setting]
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.setAttribute('role', 'switch')
    input.addEventListener('change', () => {
      void savePreference(setting, input.checked).catch(() => { input.checked = preferences[setting] })
    })
    label.append(input)
    menu.append(label)
    inputs.set(setting, input)
  }

  function place() {
    const { x, y, width, height } = viewportBounds()
    const available = Math.max(0, height - size - 2 * margin)
    if (!press?.moved) {
      root.dataset.side = position.side
      root.style.left = `${position.side === 'left' ? x : Math.max(x, x + width - size)}px`
      root.style.top = `${y + margin + position.height * available}px`
    }
    if (!menu.hidden) {
      menu.style.maxWidth = `${Math.max(1, width - size - 3 * margin)}px`
      const top = Number.parseFloat(root.style.top)
      menu.style.top = `${clamp(top + (size - menu.offsetHeight) / 2, y + margin,
        y + height - menu.offsetHeight - margin) - top}px`
    }
  }

  function showMenu(open: boolean) {
    clearTimeout(leave)
    menu.hidden = !open
    root.toggleAttribute('data-open', open)
    button.setAttribute('aria-expanded', String(open))
    if (open) place()
  }

  function setActive(active: boolean) {
    const label = active ? '关闭本页翻译' : '翻译本页'
    button.setAttribute('aria-label', label)
    button.setAttribute('aria-pressed', String(active))
    button.title = label
  }

  function setPreferences(saved: Preferences) {
    preferences = saved
    if (!press?.moved) position = saved.floatingBallPosition
    root.hidden = !saved.floatingBall
    if (root.hidden) showMenu(false)
    for (const [setting, input] of inputs) input.checked = saved[setting]
    place()
  }

  root.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'mouse' && !press && !waitForPointerExit) showMenu(true)
    else clearTimeout(leave)
  })
  root.addEventListener('pointerleave', (event) => {
    if (event.pointerType !== 'mouse' || press) return
    waitForPointerExit = false
    leave = setTimeout(() => showMenu(false), 90)
  })
  button.addEventListener('focus', () => { if (button.matches(':focus-visible')) showMenu(true) })
  root.addEventListener('focusout', (event) => {
    if (event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) return
    if (!root.matches(':hover')) showMenu(false)
  })
  document.addEventListener('pointerdown', (event) => {
    if (!event.composedPath().includes(root)) showMenu(false)
  }, true)
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) {
      event.stopPropagation()
      button.focus()
      showMenu(false)
    }
  })

  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary) return
    skipClick = false
    const { left, top } = button.getBoundingClientRect()
    press = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left, top, moved: false }
    button.setPointerCapture(event.pointerId)
    if (event.pointerType === 'touch') {
      hold = setTimeout(() => {
        skipClick = true
        showMenu(true)
      }, 500)
    }
  })
  button.addEventListener('pointermove', (event) => {
    if (press?.pointer !== event.pointerId) return
    const dx = event.clientX - press.x
    const dy = event.clientY - press.y
    if (!press.moved) {
      if (Math.hypot(dx, dy) < (event.pointerType === 'touch' ? 8 : 5)) return
      press.moved = skipClick = true
      clearTimeout(hold)
      showMenu(false)
      root.dataset.dragging = ''
    }
    const { x, y, width, height } = viewportBounds()
    root.style.left = `${clamp(press.left + dx, x, x + width - size)}px`
    root.style.top = `${clamp(press.top + dy, y, y + height - size)}px`
  })

  function finishPress(event: PointerEvent) {
    if (press?.pointer !== event.pointerId) return
    clearTimeout(hold)
    const moved = press.moved
    press = undefined
    if (!moved) return
    const { x, y, width, height } = viewportBounds()
    const left = Number.parseFloat(root.style.left)
    const top = Number.parseFloat(root.style.top)
    position = {
      side: left + size / 2 < x + width / 2 ? 'left' : 'right',
      height: clamp((top - y - margin) / Math.max(1, height - size - 2 * margin), 0, 1),
    }
    waitForPointerExit = event.pointerType === 'mouse' && root.matches(':hover')
    delete root.dataset.dragging
    place()
    void savePreference('floatingBallPosition', position).catch(() => {})
  }

  button.addEventListener('pointerup', finishPress)
  button.addEventListener('pointercancel', finishPress)
  button.addEventListener('lostpointercapture', finishPress)
  button.addEventListener('contextmenu', (event) => event.preventDefault())
  button.addEventListener('click', (event) => {
    if (event.isTrusted && (!skipClick || event.detail === 0)) toggleTranslation()
    skipClick = false
  })
  window.addEventListener('resize', place)
  window.visualViewport?.addEventListener('resize', place)
  window.visualViewport?.addEventListener('scroll', place)
  setActive(false)
  setPreferences(preferences)
  return { setActive, setPreferences }
}
