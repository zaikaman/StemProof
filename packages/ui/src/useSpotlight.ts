import { useLayoutEffect, useRef, type RefObject } from 'react'
import { driver, type Driver } from 'driver.js'
import 'driver.js/dist/driver.css'

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high))

// Keep the highlighted control usable, including when the tips expand or a phone rotates.
function place(target: HTMLElement, card: HTMLElement) {
  const r = target.getBoundingClientRect()
  const gap = 20
  const edge = 10
  const width = card.offsetWidth
  const right = innerWidth - r.right
  const below = innerHeight - r.bottom
  const horizontal = Math.max(right, r.left) >= width + gap + edge && r.width < innerWidth * .6
  const side = horizontal ? right > r.left ? 'right' : 'left' : below > r.top ? 'bottom' : 'top'
  const space = horizontal ? innerHeight - edge * 2 : Math.max(below, r.top) - gap - edge
  card.style.maxHeight = Math.min(innerHeight - edge * 2, Math.max(164, space)) + 'px'
  const height = card.offsetHeight
  const cx = r.left + r.width / 2
  const cy = r.top + r.height / 2
  const left = clamp(horizontal ? side === 'left' ? r.left - gap - width : r.right + gap : cx - width / 2,
    edge, innerWidth - width - edge)
  const top = clamp(horizontal ? cy - height / 2 : side === 'top' ? r.top - gap - height : r.bottom + gap,
    edge, innerHeight - height - edge)
  card.style.left = left + 'px'
  card.style.top = top + 'px'
  card.dataset.side = side
  card.style.setProperty('--pointer', (horizontal ? clamp(cy - top, 22, height - 22) : clamp(cx - left, 22, width - 22)) + 'px')
}

export function useSpotlight(target: HTMLElement | undefined, popover: RefObject<HTMLDivElement | null>, close: () => void) {
  const tour = useRef<Driver | undefined>(undefined)
  const pause = useRef(close)
  pause.current = close

  // A single Driver instance interpolates the cutout between stops. Yield the
  // entire layer to application dialogs until their own focus trap is released.
  useLayoutEffect(() => {
    if (!target || !popover.current) {
      tour.current?.destroy()
      tour.current = undefined
      return
    }
    const card = popover.current
    const first = !tour.current
    const spotlight = tour.current ??= driver({
      animate: !document.documentElement.classList.contains('still') && !matchMedia('(prefers-reduced-motion: reduce)').matches,
      duration: 220, overlayColor: '#060e10', overlayOpacity: .72, stageRadius: 11, stagePadding: 6,
      scrollIntoView: false, allowScroll: true, focus: 'none', allowKeyboardControl: false,
      allowedElements: '.tu-pop, .demo-track:has(.demo-cue[data-guided])', overlayClickBehavior: () => pause.current(),
    })
    target.setAttribute('data-guided', '')
    const rect = target.getBoundingClientRect()
    const header = document.querySelector('.fc-topbar')?.getBoundingClientRect().bottom ?? 0
    const compact = innerHeight < 560
    const fits = rect.top >= header + 10 && rect.bottom <= innerHeight - 12 && rect.left >= 0 && rect.right <= innerWidth
    if (!fits || (compact && Math.max(rect.top, innerHeight - rect.bottom) < 250)) {
      target.scrollIntoView({ block: compact || rect.height + 360 > innerHeight ? 'end' : 'center',
        inline: 'nearest', behavior: 'instant' })
    }
    spotlight.highlight({ element: target })
    if (first) card.focus({ preventScroll: true })
    const position = () => place(target, card)
    position()
    let initial = true
    const resize = new ResizeObserver(() => {
      position()
      if (!initial) spotlight.refresh()
      initial = false
    })
    resize.observe(card)
    resize.observe(target)
    const frame = requestAnimationFrame(position)
    function keyboard(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        pause.current()
      }
    }
    window.addEventListener('keydown', keyboard, true)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      window.removeEventListener('keydown', keyboard, true)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      target.removeAttribute('data-guided')
    }
  }, [target, popover])

  useLayoutEffect(() => () => {
    tour.current?.destroy()
    tour.current = undefined
  }, [])
}
