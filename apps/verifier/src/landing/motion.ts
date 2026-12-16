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
        behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth',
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
      darkLayer = find('.stage-dark'),
      waveform = find('.mix-grid svg'),
      art = find('.chapter-art'),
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
    const gate = find('.gatefold')
    const prints = Array.from(gate.querySelectorAll<HTMLElement>('.print'), (el) => ({
      el,
      photo: el.querySelector<HTMLElement>('.photo')!,
      price: el.querySelector<HTMLElement>('.price')!,
    }))
    const deck = find('.recorder'),
      cases = find('.releases'),
      papers = find('.papers')
    const counter = find('.counter')
    const playhead = find('.cut-wave i')
    const wheels = deck.querySelectorAll<HTMLElement>('.wheel')
    const needles = deck.querySelectorAll<HTMLElement>('.vu i')
    const bars = Array.from(scene.querySelectorAll<HTMLElement>('.equalizer i'))
    const levels = new Uint8Array(128)
    const promise = find('.promise')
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
      compactLayout = false,
      wasCompact: boolean | null = null,
      lastTrace = -1
    let gateW = 1,
      gateH = 1,
      gateCoverScale = 1,
      hero = 1,
      base = 1,
      area = 1,
      discPerspective = 1000,
      prevStageWidth = -1,
      prevStageHeight = -1
    let prevDark = -1,
      prevDarkClass = false,
      prevScrollY = -1
    let lastStaticState = '',
      lastMobileState = ''

    function clearInlineStyles() {
      for (const el of [mast, promise, waveform, art, traces, gate, deck, cases, papers, shadow]) {
        el.style.transform = ''
        el.style.opacity = ''
        el.style.visibility = ''
        el.style.display = ''
      }
      darkLayer.style.opacity = ''
      for (let i = 0; i < verses.length; i++) {
        const v = verses[i]!
        v.style.opacity = ''
        v.style.visibility = ''
        v.style.transform = ''
        v.style.removeProperty('--reveal')
        verseHidden[i] = false
      }
      for (const { el, photo, price } of prints) {
        el.style.transform = ''
        photo.style.transform = ''
        price.style.opacity = ''
      }
      for (const { el, label, light, shade } of discs) {
        el.style.transform = ''
        el.style.opacity = ''
        el.style.visibility = ''
        el.style.display = ''
        el.style.zIndex = ''
        label.style.transform = ''
        light.style.transform = ''
        shade.style.opacity = ''
      }
      visibilityState.delete(gate)
      visibilityState.delete(deck)
      visibilityState.delete(cases)
      visibilityState.delete(papers)
      visibilityState.delete(shadow)
      for (const { el } of discs) visibilityState.delete(el)
    }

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
      compactLayout = width < 760 || coarse.matches
      if (wasCompact !== null && wasCompact !== compactLayout) {
        clearInlineStyles()
        prevDark = -1
      }
      wasCompact = compactLayout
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

      gateW = Math.min(width * (mobile ? 0.86 : 0.5), height * (mobile ? 0.46 : 0.87))
      gateH = gateW / 1.6
      gateCoverScale = Math.max((width * 1.025) / Math.max(1, gateW), (height * 1.04) / Math.max(1, gateH))
      gate.style.width = gateW + 'px'
      gate.style.height = gateH + 'px'
      gate.style.fontSize = gateW * 0.062 + 'px'

      hero = Math.min(width * (mobile ? 0.84 : 0.45), height * (height < 550 ? 0.6 : 0.697))
      base = mobile
        ? Math.min(width * 0.7, height * 0.42)
        : Math.min(width * 0.48, height * (height < 550 ? 0.56 : 0.66))
      area = Math.min(width * (mobile ? 0.74 : 0.41), height * (mobile ? 0.34 : 0.66))
      discPerspective = Math.round(hero * 3.8)
      shadow.style.width = hero * 0.85 + 'px'

      if (compactLayout) {
        stage.style.setProperty('--disc-hero', String(Math.min(width * 0.58, height * 0.34) / 400))
        stage.style.setProperty('--disc-stem', String(Math.min(width * 0.44, height * 0.24) / 400))
        stage.style.setProperty('--disc-cmp', String(Math.min(width * 0.42, height * 0.23) / 400))
        stage.style.setProperty('--disc-outro', String(Math.max(width * 1.08, height * 0.68) / 400))
        stage.style.setProperty('--obj-scale', String(area / 583))
        stage.style.setProperty('--rel-scale', String(area / 520))
        stage.style.setProperty('--pap-scale', String(area / 525))
      }

      lastStaticState = ''
      lastMobileState = ''
      if (mast.offsetWidth > 0) {
        mast.style.setProperty('--fit', String(Math.min(width * 0.925, height * 1.65) / mast.offsetWidth))
      }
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

      if (compactLayout) {
        const chapter = Math.round(scroll)
        if (chapter === 4) {
          const position = live.current.position()
          playhead.style.transform = 'translateX(' + (still ? 0 : (position / 15) * 100) + '%)'
          const elapsed = String(Math.floor(position)).padStart(2, '0')
          if (counter.textContent !== elapsed) counter.textContent = elapsed
        }
        const mobileState = [chapter, solo, scene.dataset.brief, still ? 1 : 0].join('/')
        if (mobileState !== lastMobileState) {
          lastMobileState = mobileState
          if (index !== chapter) {
            index = chapter
            stage.dataset.chapter = String(chapter)
            select(chapter)
            const darkClass = chapter === 2 || chapter === 5 || chapter === 9
            if (darkClass !== prevDarkClass) {
              prevDarkClass = darkClass
              stage.classList.toggle('dark', darkClass)
            }
            if (chapter === 5 && lastTrace <= 0) {
              levels.fill(0)
              traceSound(traces, 2.8, 1, levels, true)
              lastTrace = now
            } else if (chapter !== 5) {
              lastTrace = 0
            }
          }
          discs.forEach(({ el }, i) => {
            const choice = scene.dataset.brief === (i === 0 ? 'A' : 'B')
            const active = chapter === 7 ? choice : solo === -1 || solo === i
            el.classList.toggle('dimmed', !active)
            el.classList.toggle('forward', solo === i || (chapter === 7 && choice))
          })
        }
        if (!still && playing && chapter === 4) {
          last = now
          frame = requestAnimationFrame(draw)
        } else {
          last = 0
        }
        return
      }

      const dt = last > 0 ? Math.min(50, now - last) : 16
      last = now
      // Leave a short hold on each chapter without intercepting wheel or touch events.
      const section = Math.floor(scroll)
      const target = section + ease(scroll - section, 0, 1)
      if (index === 4 || Math.round(target) === 4) {
        const position = live.current.position()
        playhead.style.transform = 'translateX(' + (still ? 0 : (position / 15) * 100) + '%)'
        const elapsed = String(Math.floor(position)).padStart(2, '0')
        if (counter.textContent !== elapsed) counter.textContent = elapsed
      }
      const staticState = still ? [Math.round(target), solo, scene.dataset.brief].join('/') : ''
      if (still && staticState === lastStaticState) {
        last = 0
        return
      }
      lastStaticState = staticState
      const smoothing = 1 - Math.exp(-dt / 70)
      const isTouch = coarse.matches
      p = still ? Math.round(target) : isTouch ? target : lerp(p, target, smoothing)
      if (Math.abs(p - target) < 0.0005) p = target
      const pointerActive = !mobile && !isTouch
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
          angle += dt * (playing ? 0.062 : 0.004)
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
      if (playing && analyser.current) analyser.current.getByteFrequencyData(levels)
      else levels.fill(0)
      const beat = still || mobile ? 0 : levels[1]! / 255
      if (!mobile) {
        for (let i = 0; i < bars.length; i++) {
          const idle = 0.18 + 0.74 * Math.sin(0.4 + i * 0.81) ** 4 * (0.55 + 0.45 * Math.cos(i * 1.4) ** 2)
          bars[i]!.style.transform = 'scaleY(' + (playing && !still ? 0.11 + levels[i * 3]! / 285 : idle) + ')'
        }
      }

      const pull = ease(p, 0, 1)
      const unwind = ease(p, 1.04, 1.94)
      const finish = ease(p, 7.04, 7.9)
      const fold = ease(p, 2.05, 2.96)
      const photoIn = ease(p, 1.3, 1.86)
      const photoOut = ease(p, 3.1, 3.85)
      const wave = ease(p, 4.23, 4.8) * (1 - ease(p, 5.25, 5.8))
      const dark = Math.max(
        ease(p, 1.35, 1.56) * (1 - ease(p, 2.32, 2.56)),
        ease(p, 4.37, 4.6) * (1 - ease(p, 5.36, 5.59)),
        ease(p, 8.34, 8.62),
      )
      if (Math.abs(dark - prevDark) > 0.002 || dark === 0 || dark === 1) {
        prevDark = dark
        darkLayer.style.opacity = String(dark)
      }
      const darkClass = dark > 0.5
      if (darkClass !== prevDarkClass) {
        prevDarkClass = darkClass
        stage.classList.toggle('dark', darkClass)
      }

      mast.style.transform =
        'translate(-50%,-50%) translateY(' + -pull * height * 0.55 + 'px) scale(var(--fit))'
      mast.style.opacity = String(1 - ease(p, 0.04, 0.62))
      waveform.style.opacity = String(0.42 * (1 - pull + ease(p, 8.55, 9)))
      art.style.opacity = String(1 - ease(Math.abs(p - chapter), 0.12, 0.49))
      promise.style.opacity = String(1 - ease(p, 0, 0.55))

      for (let i = 0; i < verses.length; i++) {
        const v = verses[i]!
        const delta = p - i - 1
        const visible = 1 - ease(Math.abs(delta), 0.14, 0.42)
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

      traces.style.opacity = String(wave)
      const traceInterval = mobile ? 45 : 32
      if (wave > 0.01 && ((!still && now - lastTrace > traceInterval) || lastTrace <= 0)) {
        traceSound(traces, clock * 0.65 + p * 2.8, wave, levels, mobile)
        lastTrace = now
      } else if (wave === 0) {
        lastTrace = 0
      }

      // Full-bleed photographs contract into the three faces of a paper insert.
      const insert = photoIn * (1 - photoOut)
      setLayerVisible(gate, insert > 0)
      if (insert > 0) {
        gate.style.setProperty('--edge-opacity', String(0.55 * photoIn * (1 - fold)))
        const gx = lerp(width * 0.5, width * (mobile ? 0.5 : 0.304), fold)
        const gy = lerp(height * 0.5, height * (mobile ? 0.313 : 0.49), fold)
        const gs = lerp(gateCoverScale, 1, fold)
        gate.style.opacity = String(1 - ease(photoOut, 0.26, 0.86))
        if (compactLayout) {
          gate.style.transform = `translate3d(${gx}px,${gy - photoOut * height * 0.66}px,0) rotate(${fold * -5 - photoOut * 12}deg) scale3d(${gs},${gs},1) translate(-50%,-50%)`
          prints.forEach(({ el, photo, price }, i) => {
            const reveal = ease(p, 1.19 + i * 0.1, 1.72 + i * 0.1)
            el.style.transform = `translate3d(0,${(1 - reveal) * 115}%,0)`
            photo.style.transform = `scale(${1 + (1 - fold) * 0.09}) translate3d(0,${(1 - reveal) * 18}%,0)`
            price.style.opacity = String(ease(fold, 0.45, 0.96))
          })
        } else {
          gate.style.transform = `translate3d(${gx}px,${gy - photoOut * height * 0.66}px,0) perspective(${gateW * 2}px) rotateZ(${fold * (-5 + px * 5) - photoOut * 20}deg) rotateX(${fold * (9 + py * 9) + photoOut * 52}deg) rotateY(${fold * (-8 + px * 12)}deg) scale3d(${gs},${gs},1) translate(-50%,-50%)`
          prints.forEach(({ el, photo, price }, i) => {
            const reveal = ease(p, 1.19 + i * 0.1, 1.72 + i * 0.1)
            el.style.transform = `translate3d(0,${(1 - reveal) * 115}%,0) rotateY(${i === 1 ? 0 : fold * (31 + px * 8)}deg)`
            photo.style.transform = `scale(${1 + (1 - fold) * 0.09}) translate3d(${px * 5}%,${py * 5 + (1 - reveal) * 18}%,0)`
            price.style.opacity = String(ease(fold, 0.45, 0.96))
          })
        }
      }

      // Each object travels on a separate arc through the camera's focal plane.
      function object(el: HTMLElement, at: number, right: boolean, scale: number, turn: number) {
        const d = p - at
        const opacity = 1 - ease(Math.abs(d), 0.28, 0.8)
        setLayerVisible(el, opacity > 0)
        if (!opacity) return false
        const ox = width * (mobile ? 0.5 : right ? 0.711 : 0.28)
        const oy = height * (mobile ? 0.307 : 0.49)
        const travel = d * Math.abs(d)
        // Keep the transport still under the pointer while the reels move.
        const drift = el === deck || mobile ? 0 : Math.sin(clock + at) * 3
        el.style.opacity = String(opacity)
        el.style.transform = compactLayout
          ? `translate3d(${ox + width * 0.12 * travel}px,${oy - height * 0.95 * travel}px,0) rotate(${turn + 18 * travel}deg) scale3d(${scale},${scale},1) translate(-50%,-50%)`
          : `translate3d(${ox + width * 0.12 * travel}px,${oy - height * 0.95 * travel + drift}px,0) perspective(${Math.round(scale * 1750)}px) rotateZ(${turn + px * 6 + 25 * travel}deg) rotateY(${(right ? -15 : 12) + px * 13 - d * 54}deg) rotateX(${9 + py * 11 + d * 40}deg) scale3d(${scale},${scale},${scale}) translate(-50%,-50%)`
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

      const cx = width * lerp(0.5, mobile ? 0.5 : 0.702, pull)
      const cy = height * lerp(mobile ? 0.506 : height < 550 ? 0.583 : 0.565, mobile ? 0.307 : 0.484, pull)
      const lift = mobile ? 0 : Math.sin(clock * 1.1) * height * 0.006
      const shadowOpacity = (1 - unwind) * (1 - finish) * 0.64
      setLayerVisible(shadow, shadowOpacity > 0.005)
      if (shadowOpacity > 0.005) {
        shadow.style.opacity = String(shadowOpacity)
        shadow.style.transform = `translate3d(${cx - hero * 0.42}px,${cy + hero * (mobile ? 0.41 : 0.37) + lift * 0.3}px,0) scaleY(${1 - lift * 0.012})`
      }

      discs.forEach(({ el, label, light, shade }, i) => {
        if ((p >= 2 && p <= 6.15) || (p > 8 && i !== 0)) {
          setLayerVisible(el, false)
          return
        }
        const order = i - 1
        const soloed = solo === i
        const layer = ease(p, 0.035 * i, 0.9 + 0.04 * i)
        const open = ease(p, 1.05 + i * 0.08, 1.74 + i * 0.08)
        const enter = ease(p, 6.15 + i * 0.09, 6.86 + i * 0.05)
        const opacity = 1 - ease(open, 0.66, 1) + (i === 2 ? 0 : enter * (1 - finish)) + (i === 0 ? outroOrZero(p) : 0)
        setLayerVisible(el, opacity > 0)
        if (opacity <= 0) return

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
        let tilt =
          lerp(68, 65, layer) + py * 8 + (mobile ? 0 : 1.5 * Math.sin(clock * 0.62 + i * 0.47)) + fan * order * 18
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
        const outro = outroOrZero(p)
        left -= finish * width * 0.45
        top -= finish * height * 0.42
        roll -= finish * 50
        tilt += finish * 60
        if (p > 8) {
          left = width * 0.5
          top = height * (1.22 - 0.6 * outro) + Math.max(width * 1.16, height * 1.35) * 0.445
          tilt = 26 + py * 12 + 28 * (1 - outro)
          roll = px * 14
        }
        const diameter =
          p > 8 ? Math.max(width * 1.16, height * 1.35) : lerp(size * (1 + open * 0.35), finalSize, enter)
        const lpScale = diameter / 800
        el.style.zIndex = String(enter > 0.3 ? (choice ? 5 : 2) : 4 - i)
        el.style.opacity = String(opacity)
        el.style.transform = `translate3d(${left}px,${top}px,0) perspective(${discPerspective}px) rotateZ(${roll}deg) rotateX(${tilt}deg) scale3d(${lpScale},${lpScale},${lpScale})`
        const active = chapter === 7 ? choice : solo === -1 || soloed
        el.classList.toggle('dimmed', !active)
        el.classList.toggle('forward', soloed || (chapter === 7 && choice))
        label.style.transform = `rotate(${angle * (i % 2 ? -1 : 1) + p * 360 + i * 24 - enter * (i * 24 + side * 16)}deg)`
        light.style.transform = `rotate(${14 + (mobile ? 0 : Math.sin(clock * 0.45 + i * 0.6) * 6) + px * 34 + py * 18 + layer * 60 + open * 85 + enter * 100 + outro * 90}deg)`
        shade.style.opacity = String(i === 0 ? 0 : (1 - open) * (0.88 - layer * 0.42))
      })

      const scrollMoved = prevScrollY !== currentScrollY
      prevScrollY = currentScrollY
      const keepRunning =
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

    let readyTimer = 0
    const revealMast = () => {
      if (!scene.isConnected || mast.dataset.ready === 'true') return
      clearTimeout(readyTimer)
      resize()
      mast.dataset.ready = 'true'
    }
    resize()
    if (!document.fonts || document.fonts.check('640 16px Tight')) {
      mast.dataset.ready = 'true'
    } else {
      readyTimer = window.setTimeout(revealMast, 500)
      void document.fonts.ready.then(revealMast)
    }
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
      clearTimeout(readyTimer)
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
