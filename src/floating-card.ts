export interface CardPosition {
  left: number
  top: number
}

export function viewportBounds() {
  const viewport = window.visualViewport
  return {
    x: viewport?.offsetLeft ?? 0,
    y: viewport?.offsetTop ?? 0,
    width: viewport?.width ?? window.innerWidth,
    height: viewport?.height ?? window.innerHeight,
  }
}

export function cardVisibility(card: HTMLElement) {
  let motion: Animation | undefined
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  return {
    show() {
      if (!card.hidden && !card.hasAttribute('data-closing')) return
      motion?.cancel()
      delete card.dataset.closing
      card.hidden = false
      if (!reducedMotion.matches) {
        motion = card.animate([{ opacity: 0, translate: '0 3px' }, { opacity: 1 }], { duration: 160, easing: 'ease-out' })
      }
    },
    hide() {
      if (card.hidden || card.hasAttribute('data-closing')) return
      motion?.cancel()
      if (reducedMotion.matches) {
        card.hidden = true
        return
      }
      card.dataset.closing = ''
      const closing = card.animate([{ opacity: 1 }, { opacity: 0, translate: '0 3px' }], { duration: 120, easing: 'ease-in' })
      motion = closing
      void closing.finished.then(() => {
        if (motion !== closing) return
        card.hidden = true
        delete card.dataset.closing
        motion = undefined
      }, () => undefined)
    },
  }
}

export function dragCard(header: HTMLElement, card: HTMLElement, move: (position: CardPosition) => void) {
  let drag: (CardPosition & { pointer: number; x: number; y: number }) | undefined
  header.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) return
    event.preventDefault()
    header.setPointerCapture(event.pointerId)
    drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: card.offsetLeft, top: card.offsetTop }
    card.dataset.dragging = ''
  })
  header.addEventListener('pointermove', (event) => {
    if (drag?.pointer !== event.pointerId) return
    move({ left: drag.left + event.clientX - drag.x, top: drag.top + event.clientY - drag.y })
  })
  header.addEventListener('lostpointercapture', () => {
    drag = undefined
    delete card.dataset.dragging
  })
}
