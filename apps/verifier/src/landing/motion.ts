import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { usePreview } from './audio'
import { traceSound } from './vinyl'

const clamp = (x: number) => Math.min(1, Math.max(0, x))
function ease(x: number, a: number, b: number) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export function useMotion(
  root: RefObject<HTMLElement | null>,
  select: (n: number) => void,
  music: ReturnType<typeof usePreview>,
) {
  const live = useRef(music)
  live.current = music
  const jump = (i: number) => {
    if (root.current)
      window.scrollTo({
        top: ((root.current.offsetHeight - innerHeight) * i) / 3,
        behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth',
      })
  }

  useLayoutEffect(() => {
    const scene = root.current!
    const find = <T extends HTMLElement = HTMLElement>(s: string) => scene.querySelector<T>(s)!
    const reduced = matchMedia('(prefers-reduced-motion:reduce)')
    const stage = find('.stage'),
      mast = find('.mast'),
      shadow = find('.cast-shadow')
    const traces = find<HTMLCanvasElement>('.traces')
    const verses = Array.from(scene.querySelectorAll<HTMLElement>('.verse'))
    const discs = Array.from(scene.querySelectorAll<HTMLElement>('.pressing')).map((el) => ({
      el,
      label: el.querySelector<HTMLElement>('.lp-label')!,
      light: el.querySelector<HTMLElement>('.shine')!,
      shade: el.querySelector<HTMLElement>('.occlusion')!,
    }))
    const bars = Array.from(scene.querySelectorAll<HTMLElement>('.equalizer i'))
    const levels = new Uint8Array(128)
    const promise = find('.promise')
    let x = 0,
      y = 0,
      px = 0,
      py = 0,
      index = -1,
      frame = 0,
      last = 0,
      clock = 0,
      angle = 0,
      p = 0
    let width = 0,
      height = 0,
      span = 0,
      mobile = false,
      lastTrace = -1
    let lastStaticState = ''
    function resize() {
      width = stage.clientWidth
      height = stage.clientHeight
      mobile = (width < 760 || width / height < 0.97) && !(height <= 550 && width > height)
      span = Math.max(1, scene.offsetHeight - innerHeight)
      traces.width = Math.min(2200, width * devicePixelRatio)
      traces.height = Math.round((traces.width * height) / width)
      lastStaticState = ''
      lastTrace = -1
      mast.style.transform = 'none'
      mast.style.setProperty('--fit', String(Math.min(width * 0.925, height * 1.65) / mast.offsetWidth))
    }
    function point(event: PointerEvent) {
      if (event.pointerType === 'mouse') {
        x = event.clientX / width - 0.5
        y = event.clientY / height - 0.5
      }
    }
    function draw(now: number) {
      frame = requestAnimationFrame(draw)
      if (document.hidden || (now - last < 15 && last > 0)) return
      const still = reduced.matches
      const dt = Math.min(50, now - last)
      last = now
      const scroll = clamp(scrollY / span) * 3
      // Leave a short hold on each chapter without intercepting wheel or touch events.
      const section = Math.floor(scroll)
      const target = section + ease(scroll - section, 0, 1)
      const { playing, analyser, solo } = live.current
      const staticState = still ? [Math.round(target), solo, scene.dataset.brief].join('/') : ''
      if (still && staticState === lastStaticState) return
      lastStaticState = staticState
      const smoothing = 1 - Math.exp(-dt / 70)
      p = still ? Math.round(target) : lerp(p, target, smoothing)
      if (Math.abs(p - target) < 0.0005) p = target
      if (!still) {
        px = lerp(px, x, smoothing)
        py = lerp(py, y, smoothing)
        clock += dt * 0.001
        angle += dt * (playing ? 0.062 : 0.004)
      } else {
        px = py = clock = angle = 0
      }
      const chapter = Math.round(p)
      if (index !== chapter) {
        index = chapter
        stage.dataset.chapter = String(chapter)
        select(chapter)
      }
      if (playing && analyser.current) analyser.current.getByteFrequencyData(levels)
      else levels.fill(0)
      const beat = still ? 0 : levels[1]! / 255
      bars.forEach((bar, i) => {
        const idle = 0.18 + 0.74 * Math.sin(0.4 + i * 0.81) ** 4 * (0.55 + 0.45 * Math.cos(i * 1.4) ** 2)
        bar.style.transform = 'scaleY(' + (playing && !still ? 0.11 + levels[i * 3]! / 285 : idle) + ')'
      })
      const pull = ease(p, 0, 1),
        unwind = ease(p, 1.04, 1.94),
        finish = ease(p, 2.12, 2.94)
      const dark = ease(p, 1.47, 1.64) * (1 - ease(p, 2.32, 2.49))
      stage.style.setProperty('--dark', String(dark))
      stage.classList.toggle('dark', dark > 0.56)
      mast.style.transform =
        'translate(-50%,-50%) translateY(' + -pull * height * 0.55 + 'px) scale(var(--fit))'
      mast.style.opacity = String(1 - ease(p, 0.04, 0.62))
      promise.style.opacity = String(1 - ease(p, 0, 0.55))
      verses.forEach((v, i) => {
        const delta = p - i - 1
        const visible = 1 - ease(Math.abs(delta), 0.13, 0.49)
        v.style.opacity = String(visible)
        v.style.transform = 'translateY(' + -Math.min(0.6, Math.max(-0.6, delta)) * height * 0.4 + 'px)'
        v.style.visibility = visible === 0 ? 'hidden' : 'visible'
      })
      traces.style.opacity = String(dark)
      if (dark > 0.01 && ((!still && now - lastTrace > 32) || lastTrace <= 0)) {
        traceSound(traces, clock * 0.65 + p * 2.8, dark, levels)
        lastTrace = now
      } else if (dark === 0) lastTrace = 0

      const hero = Math.min(width * (mobile ? 0.84 : 0.45), height * (height < 550 ? 0.6 : 0.697))
      const base = mobile
        ? Math.min(width * 0.7, height * 0.42)
        : Math.min(width * 0.48, height * (height < 550 ? 0.56 : 0.66))
      const cx = width * lerp(0.5, mobile ? 0.5 : 0.702, pull)
      const cy = height * lerp(mobile ? 0.506 : height < 550 ? 0.583 : 0.565, mobile ? 0.307 : 0.484, pull)
      const lift = Math.sin(clock * 1.1) * height * 0.006
      shadow.style.opacity = String((1 - unwind) * (1 - finish) * 0.64)
      shadow.style.width = hero * 0.85 + 'px'
      shadow.style.transform = `translate(${cx - hero * 0.42}px,${cy + hero * (mobile ? 0.41 : 0.37) + lift * 0.3}px) scaleY(${1 - lift * 0.012})`
      discs.forEach(({ el, label, light, shade }, i) => {
        const order = i - 1
        const soloed = solo === i
        const layer = ease(p, 0.035 * i, 0.9 + 0.04 * i)
        const open = ease(p, 1.05 + i * 0.08, 1.74 + i * 0.08)
        const enter = ease(p, 2.2 + i * 0.09, 2.86 + i * 0.05)
        const fan = Math.sin(layer * Math.PI)
        const size = lerp(hero, base, layer)
        let left =
          cx +
          order * size * lerp(0.04, -0.025, layer) +
          fan * order * size * 0.26 +
          px * size * 0.055 * (1 - order)
        let top =
          cy +
          order * size * lerp(mobile ? 0.206 : 0.174, 0.296, layer) +
          lift +
          py * size * 0.04 +
          beat * size * 0.014 * order
        let tilt = lerp(68, 65, layer) + py * 8 + 1.5 * Math.sin(clock * 0.62 + i * 0.47) + fan * order * 18
        let roll = lerp(-11, 7, layer) + px * 9 + order * 2 + fan * order * 19
        left = lerp(left, width * 0.5, unwind)
        top = lerp(top, height * 0.5, unwind)
        tilt = lerp(tilt, 89, open)
        roll = lerp(roll, order * 27, open)
        const choice = scene.dataset.brief === (i === 0 ? 'A' : 'B')
        const side = i === 0 ? -1 : 1
        const finalSize = mobile
          ? Math.min(width * 0.46, height * 0.26)
          : Math.min(width * 0.316, height * 0.55)
        left = lerp(left, width * (mobile ? 0.5 : 0.702) + side * finalSize * 0.32, enter)
        top = lerp(top, height * (mobile ? 0.288 : 0.49) + side * finalSize * 0.12, enter)
        roll = lerp(roll, side * 16 + px * 6, enter)
        tilt = lerp(tilt, 20 + py * 6, enter)
        const diameter = lerp(size * (1 + open * 0.35), finalSize, enter)
        el.style.zIndex = String(enter > 0.3 ? (choice ? 5 : 2) : 4 - i)
        const opacity = 1 - ease(open, 0.66, 1) + (i === 2 ? 0 : enter)
        el.style.opacity = String(opacity)
        el.style.visibility = opacity === 0 ? 'hidden' : 'visible'
        el.style.transform = `translate3d(${left}px,${top}px,0) perspective(${diameter * 3.8}px) rotateZ(${roll}deg) rotateX(${tilt}deg) scale3d(${diameter / 800},${diameter / 800},${diameter / 800})`
        const active = chapter === 3 ? choice : solo === -1 || soloed
        el.classList.toggle('dimmed', !active)
        el.classList.toggle('forward', soloed || (chapter === 3 && choice))
        label.style.transform = `rotate(${angle * (i % 2 ? -1 : 1) + p * 360 + i * 24 - enter * (i * 24 + side * 16)}deg)`
        light.style.transform = `rotate(${14 + Math.sin(clock * 0.45 + i * 0.6) * 6 + px * 34 + py * 18 + layer * 60 + open * 85 + enter * 100}deg)`
        shade.style.opacity = String(i === 0 ? 0 : (1 - open) * (0.88 - layer * 0.42))
      })
    }
    resize()
    void document.fonts.ready.then(() => {
      if (scene.isConnected) resize()
    })
    draw(performance.now())
    addEventListener('resize', resize)
    addEventListener('pointermove', point)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('resize', resize)
      removeEventListener('pointermove', point)
    }
  }, [root, select])
  return { jump }
}
