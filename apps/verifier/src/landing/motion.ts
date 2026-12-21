import { lastChapter } from './chapters'
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { usePreview } from '@stemproof/ui/preview'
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
  const wakeRef = useRef<() => void>(null)
  const jump = (i: number) => {
    if (root.current)
      window.scrollTo({
        top: ((root.current.offsetHeight - innerHeight) * i) / lastChapter,
        behavior: matchMedia('(prefers-reduced-motion:reduce)').matches || document.documentElement.classList.contains('still') ? 'instant' : 'smooth',
      })
  }

  useEffect(() => {
    wakeRef.current?.()
  }, [music.playing, music.solo, music.duration])

  useLayoutEffect(() => {
    const scene = root.current!
    const find = <T extends HTMLElement = HTMLElement>(s: string) => scene.querySelector<T>(s)!
    const reduced = matchMedia('(prefers-reduced-motion:reduce)')
    const coarse = matchMedia('(pointer: coarse)')
    const stage = find('.stage'),
      vista = find('.vista'),
      room = find('.control-room'),
      desk = find('.mixing-desk'),
      dawn = find('.sunrise'),
      shade = find('.shade'),
      art = find('.chapter-art'),
      opening = find('.opening'),
      title = find('.opening h1'),
      shadow = find('.cast-shadow')
    const traces = find<HTMLCanvasElement>('.traces')
    const verses = Array.from(scene.querySelectorAll<HTMLElement>('.verse'))
    const discs = Array.from(scene.querySelectorAll<HTMLElement>('.pressing')).map((el) => ({
      el,
      label: el.querySelector<HTMLElement>('.lp-label')!,
      light: el.querySelector<HTMLElement>('.shine')!,
      shade: el.querySelector<HTMLElement>('.occlusion')!,
    }))
    const jackets = Array.from(scene.querySelectorAll<HTMLElement>('.press-jacket'))
    const hub = find('.payout-hub')
    const deck = find('.recorder'),
      cases = find('.releases'),
      papers = find('.papers')
    const counter = find('.counter')
    const playhead = find('.cut-wave i')
    const wheels = deck.querySelectorAll<HTMLElement>('.wheel')
    const needles = deck.querySelectorAll<HTMLElement>('.vu i')
    const bars = Array.from(scene.querySelectorAll<HTMLElement>('.equalizer i'))
    const levels = new Uint8Array(128)
    const visibilityState = new WeakMap<HTMLElement, boolean>()
    const verseHidden = new Array<boolean>(verses.length).fill(false)

    function setLayerVisible(el: HTMLElement, visible: boolean) {
      if (visibilityState.get(el) === visible) return
      visibilityState.set(el, visible)
      el.style.display = visible ? '' : 'none'
      el.style.visibility = visible ? 'visible' : 'hidden'
    }

    let x = 0,
      y = 0,
      px = 0,
      py = 0,
      index = -1,
      frame = 0,
      last = 0,
      clock = 0,
      angle = 0,
      spoolAngle = 0,
      p = 0
    let width = 0,
      height = 0,
      span = 0,
      mobile = false,
      lastTrace = -1
    let hero = 1,
      base = 1,
      area = 1,
      discPerspective = 1000,
      prevStageWidth = -1,
      prevStageHeight = -1
    let prevScrollY = -1
    let lastStaticState = ''

    function wake() {
      if (!frame && !document.hidden) {
        frame = requestAnimationFrame(draw)
      }
    }
    wakeRef.current = wake

    function resize() {
      width = stage.clientWidth
      height = stage.clientHeight
      mobile = (width < 760 || width / height < 0.97) && !(height <= 550 && width > height)
      span = Math.max(1, scene.offsetHeight - innerHeight)
      if (width !== prevStageWidth || height !== prevStageHeight) {
        prevStageWidth = width
        prevStageHeight = height
        const traceDpr = mobile ? 1 : Math.min(1.5, devicePixelRatio || 1)
        const traceMaxWidth = mobile ? 720 : 1400
        traces.width = Math.max(1, Math.min(traceMaxWidth, Math.round(width * traceDpr)))
        traces.height = Math.max(1, Math.round((traces.width * height) / Math.max(1, width)))
        lastTrace = -1
      }

      hero = Math.min(width * (mobile ? 0.61 : 0.39), height * (mobile ? 0.39 : 0.64))
      base = mobile
        ? Math.min(width * 0.61, height * 0.35)
        : Math.min(width * 0.48, height * (height < 550 ? 0.56 : 0.66))
      area = Math.min(width * (mobile ? 0.74 : 0.41), height * (mobile ? 0.34 : 0.66))
      discPerspective = Math.round(hero * 3.8)
      shadow.style.width = hero * 0.85 + 'px'

      lastStaticState = ''

      wake()
    }

    function point(event: PointerEvent) {
      if (
        !coarse.matches &&
        event.pointerType === 'mouse' &&
        !(event.target instanceof Element && event.target.closest('.transport-keys'))
      ) {
        x = event.clientX / width - 0.5
        y = event.clientY / height - 0.5
        wake()
      }
    }

    function draw(now: number) {
      frame = 0
      if (document.hidden) return
      if (last > 0 && now - last < 15) {
        frame = requestAnimationFrame(draw)
        return
      }
      const still = reduced.matches || document.documentElement.classList.contains('still')
      const currentScrollY = scrollY
      const scroll = clamp(currentScrollY / span) * lastChapter
      const { playing, analyser, solo } = live.current

      const dt = last > 0 ? Math.min(50, now - last) : 16
      last = now
      // Leave a short hold on each chapter without intercepting wheel or touch events.
      const section = Math.floor(scroll)
      const target = section + ease(scroll - section, 0.07, 0.93)
      if (index === 4 || Math.round(target) === 4) {
        const position = live.current.position()
        playhead.style.transform = 'translateX(' + (still ? 0 : (position / 15) * 100) + '%)'
        const elapsed = String(Math.floor(position)).padStart(2, '0')
        if (counter.textContent !== elapsed) counter.textContent = elapsed
      }
      const staticState = still ? [Math.round(target), solo, scene.dataset.brief].join('/') : ''
      if (still && staticState === lastStaticState) {
        if (playing && index === 4) wake()
        last = 0
        return
      }
      lastStaticState = staticState
      const smoothing = 1 - Math.exp(-dt / 70)
      const isTouch = coarse.matches
      p = still ? Math.round(target) : isTouch ? target : lerp(p, target, smoothing)
      if (Math.abs(p - target) < 0.0005) p = target
      const pointerActive = !still && !mobile && !isTouch
      if (!still) {
        if (pointerActive) {
          px = lerp(px, x, smoothing)
          py = lerp(py, y, smoothing)
          if (Math.abs(px - x) < 0.001) px = x
          if (Math.abs(py - y) < 0.001) py = y
        } else {
          px = py = 0
        }
        const moving = p !== target || (pointerActive && (px !== x || py !== y))
        if (playing || moving) {
          clock += dt * 0.001
          if (playing) spoolAngle += dt * 0.168
          // Freeze a bounded phase before aligning each label to the payout dial.
          if (p < 2.14) angle = (angle + dt * (playing ? 0.062 : 0.004)) % 360
        }
      } else {
        px = py = clock = angle = 0
      }

      const chapter = Math.round(p)
      if (index !== chapter) {
        index = chapter
        stage.dataset.chapter = String(chapter)
        select(chapter)
      }
      if (!still && playing && analyser.current) analyser.current.getByteFrequencyData(levels)
      else levels.fill(0)
      const beat = still || mobile ? 0 : levels[1]! / 255
      if (!mobile) {
        for (let i = 0; i < bars.length; i++) {
          const idle = 0.18 + 0.74 * Math.sin(0.4 + i * 0.81) ** 4 * (0.55 + 0.45 * Math.cos(i * 1.4) ** 2)
          bars[i]!.style.transform = 'scaleY(' + (playing && !still ? 0.11 + levels[i * 3]! / 285 : idle) + ')'
        }
      }

      // Pull through the control-room window. The nearer desk crosses the
      // frame faster than the walls, while the valley stays on the horizon.
      const pull = ease(p, 0, 1)
      const unpack = ease(p, 1.04, 1.92)
      const payout = ease(p, 2.14, 2.97)
      const rewind = ease(p, 3.1, 3.9)
      const showSleeves = ease(p, 1.27, 1.91) * (1 - ease(p, 2.08, 2.65))
      const finish = ease(p, 7.12, 7.95)
      const wave = ease(p, 4.08, 4.94) * (1 - ease(p, 5.14, 5.98))
      const inside = ease(p, 0, 1.03) * (1 - ease(p, 4.12, 5.05))
      const focus = ease(p, 0.25, 0.98) * (1 - ease(p, 4, 4.74))
      const reverse = ease(p, 2.4, 3) - ease(p, 3.45, 4) + ease(p, 5.36, 6) - ease(p, 6.35, 7) + ease(p, 7.4, 8) - ease(p, 8.3, 9)
      const horizon = ease(p, 5, 8.8)
      const emergence = ease(p, 5.65, 6.98)
      const skyScale = 1.04 + 0.16 * Math.sin(Math.PI * horizon) + 0.08 * inside
      vista.style.transform = `translate3d(${px * -1.6}%,${py * -1.2 - focus * 18 - wave * 11 - 7 * Math.sin(horizon * Math.PI)}%,0) scale(${skyScale})`
      setLayerVisible(room, inside > 0)
      if (inside > 0) {
        const distance = 1 - inside
        const depth = 1.07 + 2.86 * distance ** 2 + 0.27 * showSleeves + 0.13 * payout * (1 - rewind)
        room.style.transform = `translate(-50%,-50%) translate3d(${px * -2.8 - 3 * Math.sin(p * 2)}%,${py * -2.4 + 12 * distance}%,0) scale(${depth})`
        desk.style.transform = `translateY(${distance * 6 - py * 0.85}%)`
      }
      shade.style.setProperty('--direction', (90 + reverse * 180) + 'deg')
      shade.style.opacity = String(0.34 + 0.55 * focus + 0.48 * emergence + 0.38 * wave + 0.42 * ease(p, 5.3, 5.95))
      shade.style.setProperty('--ceiling', String(showSleeves * 0.93))
      dawn.style.opacity = scene.dataset.brief === 'A' ? String(emergence) : '0'
      stage.style.setProperty('--master', String(1 - ease(p, 0.32, 0.71)))
      const reveal = ease(p, 0.06, 0.49)
      setLayerVisible(opening, reveal < 1)
      if (reveal < 1) {
        opening.style.opacity = String(1 - reveal)
        opening.style.transform = `translateY(${-reveal * 22}vh)`
        title.style.transform = `translateY(${-reveal * 9}vh)`
      }
      art.style.opacity = String(1 - ease(Math.abs(p - chapter), 0.1, 0.48))

      for (let i = 0; i < verses.length; i++) {
        const v = verses[i]!
        const delta = p - i - 1
        const visible = 1 - ease(Math.abs(delta), 0.12, 0.53)
        if (visible === 0) {
          if (!verseHidden[i]) {
            verseHidden[i] = true
            v.style.opacity = '0'
            v.style.visibility = 'hidden'
          }
          continue
        }
        verseHidden[i] = false
        v.style.visibility = 'visible'
        v.style.opacity = String(visible)
        v.style.setProperty('--reveal', (1 - visible) * Math.sign(delta) * -1 + 'em')
        v.style.transform = 'translate3d(0,' + -Math.min(0.6, Math.max(-0.6, delta)) * height * 0.36 + 'px,0)'
      }

      traces.style.opacity = String(0.62 + wave * 0.38)
      const traceInterval = mobile ? 45 : 32
      if (still || !playing || now - lastTrace > traceInterval || lastTrace <= 0) {
        traceSound(traces, clock * 0.65 + p * 2.8, wave, levels, mobile, p, px, py)
        lastTrace = now
      }

      // Spread the original pressings across the desk. Each sleeve passes
      // in front of its record, then slides down as the three amounts orbit.
      const jacketWidth = Math.min(width * 0.247, height * 0.359)
      const spacing = Math.min(width * 0.303, height * 0.448)
      const hubSize = Math.min(width * (mobile ? 0.66 : 0.5), height * (mobile ? 0.42 : 0.75))
      const hubX = width * (mobile ? 0.5 : 0.287) - px * 12
      const hubY = height * (mobile ? 0.29 : 0.507) - py * 9
      const orbit = 1 - ease(Math.abs(p - 3), 0.14, 0.62)
      setLayerVisible(hub, orbit > 0)
      if (orbit > 0) {
        hub.style.transform = `translate3d(${hubX}px,${hubY}px,0) translate(-50%,-50%) scale(${hubSize / 600 * orbit})`
        hub.style.opacity = String(orbit)
        hub.style.strokeDashoffset = String((3 - p) * 180)
      }
      jackets.forEach((jacket, i) => {
        const rise = ease(p, 1.28 + i * 0.085, 1.82 + i * 0.075)
        const exit = ease(p, 2.07 + i * 0.075, 2.55 + i * 0.075)
        setLayerVisible(jacket, rise > 0 && exit < 1)
        if (!rise || exit === 1) return
        const order = i - 1
        const x = width * 0.5 + order * spacing - px * 20
        const y = height * (mobile ? 0.6 : 0.663) + Math.abs(order) * jacketWidth * 0.04 - py * 16
        const offset = (1 - rise + exit) * height * 0.73
        const roll = order * 6 + px * 3 + (exit - 1 + rise) * 22
        jacket.style.transform = `translate3d(${x}px,${y + offset}px,0) perspective(1200px) rotateZ(${roll}deg) rotateX(${8 + py * 6 + exit * 45}deg) scale(${jacketWidth / 300}) translate(-50%,-50%)`
      })

      // Each object travels on a separate arc through the camera's focal plane.
      function object(el: HTMLElement, at: number, right: boolean, scale: number, turn: number) {
        const d = p - at
        const opacity = 1 - ease(Math.abs(d), 0.53, 0.83)
        setLayerVisible(el, opacity > 0)
        if (!opacity) return false
        const ox = width * (mobile ? 0.5 : right ? 0.711 : 0.28)
        const oy = height * (mobile ? 0.307 : 0.49)
        const travel = d * Math.abs(d)
        const approach = scale * (1 + (el === deck && d > 0 ? 2.6 : 0.45) * travel)
        // Keep the transport still under the pointer while the reels move.
        const drift = el === deck || mobile ? 0 : Math.sin(clock + at) * 3
        el.style.opacity = String(opacity)
        el.style.transform = `translate3d(${ox + width * 0.12 * travel}px,${oy - height * 0.95 * travel + drift}px,0) perspective(${Math.round(scale * 1750)}px) rotateZ(${turn + px * 6 + 25 * travel}deg) rotateY(${(right ? -15 : 12) + px * 13 - d * 54}deg) rotateX(${9 + py * 11 + d * 40}deg) scale3d(${approach},${approach},${approach}) translate(-50%,-50%)`
        return true
      }

      if (object(deck, 4, true, area / 583, 6)) {
        wheels.forEach((wheel, i) => {
          wheel.style.transform = `rotate(${p * 190 + (still ? 0 : spoolAngle) * (i ? 1.13 : 1.42)}deg)`
        })
        needles.forEach((needle, i) => {
          needle.style.transform = `rotate(${-40 + (still ? 0 : levels[i * 10 + 2]! * 0.31)}deg)`
        })
      }
      object(cases, 6, false, area / 520, -3)
      object(papers, 8, false, area / 525, -1)

      const cx = width * (mobile ? 0.5 : 0.702)
      const cy = height * (mobile ? 0.307 : 0.484)
      const lift = mobile ? 0 : Math.sin(clock * 1.1) * height * 0.006
      const shadowOpacity = pull * (1 - unpack) * 0.64
      setLayerVisible(shadow, shadowOpacity > 0.005)
      if (shadowOpacity > 0.005) {
        shadow.style.opacity = String(shadowOpacity)
        shadow.style.transform = `translate3d(${cx - hero * 0.42}px,${cy + hero * (mobile ? 0.41 : 0.37) + lift * 0.3}px,0) scaleY(${1 - lift * 0.012})`
      }

      discs.forEach(({ el, label, light, shade }, i) => {
        if ((p >= 3.91 && p <= 6.15) || (p > 8 && i !== 0)) {
          setLayerVisible(el, false)
          return
        }
        const order = i - 1
        const soloed = solo === i
        const layer = ease(p, 0.07 + 0.032 * i, 0.92 + 0.04 * i)
        const enter = ease(p, 6.25 + i * 0.06, 6.91 + i * 0.04)
        const stem = (i === 0 ? 1 : ease(p, 0.13, 0.32)) * (1 - ease(rewind, 0.54, 0.95))
        const master = i === 2 ? 0 : ease(enter, 0, 0.27) * (1 - ease(finish, 0.53, 0.94))
        const opacity = stem + master + (i === 0 ? outroOrZero(p) : 0)
        setLayerVisible(el, opacity > 0)
        if (opacity <= 0) return

        const fan = Math.sin(layer * Math.PI)
        const size = lerp(hero, base, layer)
        const originX = width * (mobile ? 0.5 : 0.723)
        const originY = height * (mobile ? 0.294 : 0.446)
        let left = lerp(originX, cx - order * size * 0.025, layer)
          + fan * order * size * 0.17 + px * size * 0.058
        let top = lerp(originY, cy + order * size * 0.296, layer)
          + lift + py * size * 0.04 + beat * size * 0.014 * order
        let tilt = lerp(39, 65, layer) + py * 10 + fan * order * 18
        let roll = lerp(-36, 7 + order * 2, layer) + px * 10 + fan * order * 19
        const lane = ease(p, 1.04 + 0.06 * i, 1.86 + 0.06 * i)
        const arc = Math.sin(Math.PI * lane)
        const jacketX = width * 0.5 + order * spacing - px * 14
        const jacketY = height * (mobile ? 0.53 : 0.55) + Math.abs(order) * jacketWidth * 0.04 - py * 10
        left = lerp(left, jacketX, lane) + order * arc * size * 0.14
        top = lerp(top, jacketY, lane) - arc * (1 - i) * size * 0.085
        tilt = lerp(tilt, 9 + py * 6, lane)
        roll = lerp(roll, order * 6 + px * 3, lane)
        // Route the middle pressing to the top hub, the outer two to its sides.
        const theta = (1 - i) * -2 * Math.PI / 3
        const radius = hubSize / 3
        const orbitX = hubX + Math.sin(theta) * radius
        const orbitY = hubY - Math.cos(theta) * radius
        left = lerp(left, orbitX, payout)
        top = lerp(top, orbitY, payout) - Math.sin(payout * Math.PI) * jacketWidth * (i === 1 ? 0.41 : 0.14)
        tilt = lerp(tilt, py * 5, payout)
        roll *= 1 - payout
        const reelX = width * (mobile ? 0.5 : 0.711) + order * area * 0.187
        left = lerp(left, reelX, rewind)
        top = lerp(top, height * (mobile ? 0.307 : 0.49) - area * 0.22, rewind)
          - Math.sin(rewind * Math.PI) * height * (i === 1 ? 0.16 : 0.08)
        tilt += rewind * 69
        const choice = scene.dataset.brief === (i === 0 ? 'A' : 'B')
        const side = i === 0 ? -1 : 1
        const finalSize = mobile
          ? Math.min(width * 0.46, height * 0.26)
          : Math.min(width * 0.316, height * 0.55)
        if (p > 6) {
          left = width * (0.32 + i * 0.11)
          top = height * 0.52
          tilt = 58
        }
        left = lerp(left, width * (mobile ? 0.5 : 0.702) + side * finalSize * 0.32, enter)
        top = lerp(top, height * (mobile ? 0.288 : 0.49) + side * finalSize * 0.12, enter)
        roll = lerp(roll, side * 16 + px * 6, enter)
        tilt = lerp(tilt, 20 + py * 6, enter)
        const outro = outroOrZero(p)
        left -= finish * width * 0.32
        top -= finish * height * 0.75
        roll -= finish * 50
        tilt += finish * 60
        if (p > 8) {
          left = width * 0.5
          top = height * (1.22 - 0.6 * outro) + Math.max(width * 1.16, height * 1.35) * 0.445
          tilt = 26 + py * 12 + 28 * (1 - outro)
          roll = px * 14
        }
        const sleeved = lerp(size * (1 + 0.1 * fan), jacketWidth * 0.97, lane)
        const paid = lerp(sleeved, hubSize * 0.349, payout)
        const diameter = p > 8 ? Math.max(width * 1.16, height * 1.35)
          : p > 6 ? lerp(area * 0.51, finalSize, enter) : lerp(paid, area * 0.29, rewind)
        const lpScale = diameter / 800
        el.style.zIndex = String(enter > 0.3 ? (choice ? 5 : 2) : 4 - i)
        el.style.opacity = String(opacity)
        el.style.transform = `translate3d(${left}px,${top}px,0) perspective(${discPerspective}px) rotateZ(${roll}deg) rotateX(${tilt}deg) scale3d(${lpScale},${lpScale},${lpScale})`
        const active = chapter === 7 ? choice : solo === -1 || soloed
        el.classList.toggle('dimmed', !active)
        el.classList.toggle('forward', soloed || (chapter === 7 && choice))
        const spin = (angle > 180 ? angle - 360 : angle) * (i % 2 ? -1 : 1) + (1 - layer) * 22 + i * 24
        const bearing = p < 6 ? spin * (1 - payout) + 360 * (Math.min(p, 2) + payout + rewind)
          : p * 360 - enter * side * 16
        label.style.transform = `rotate(${bearing}deg) scale(${1 + 0.79 * payout * (1 - rewind)})`
        light.style.transform = `rotate(${14 + (mobile ? 0 : Math.sin(clock * 0.45 + i * 0.6) * 6) + px * 34 + py * 18 + layer * 60 + unpack * 85 + enter * 100 + outro * 90}deg)`
        shade.style.opacity = String(i === 0 ? 0 : (1 - unpack) * (0.88 - layer * 0.42))
      })

      const scrollMoved = prevScrollY !== currentScrollY
      prevScrollY = currentScrollY
      const keepRunning =
        (still && playing && index === 4) ||
        !still && (playing || scrollMoved || p !== target || (pointerActive && (px !== x || py !== y)))
      if (keepRunning) {
        frame = requestAnimationFrame(draw)
      } else {
        last = 0
      }
    }

    function outroOrZero(val: number) {
      return val > 8 ? ease(val, 8.18, 9) : 0
    }

    resize()
    cancelAnimationFrame(frame)
    draw(performance.now())

    const observer = new MutationObserver(wake)
    observer.observe(scene, { attributes: true, attributeFilter: ['data-brief'] })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })

    const onVisibility = () => {
      if (!document.hidden) wake()
    }
    addEventListener('scroll', wake, { passive: true })
    addEventListener('resize', resize, { passive: true })
    addEventListener('pointermove', point, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)
    reduced.addEventListener('change', wake)
    coarse.addEventListener('change', wake)
    return () => {
      wakeRef.current = null
      cancelAnimationFrame(frame)
      observer.disconnect()
      removeEventListener('scroll', wake)
      removeEventListener('resize', resize)
      removeEventListener('pointermove', point)
      document.removeEventListener('visibilitychange', onVisibility)
      reduced.removeEventListener('change', wake)
      coarse.removeEventListener('change', wake)
    }
  }, [root, select])
  return { jump }
}
