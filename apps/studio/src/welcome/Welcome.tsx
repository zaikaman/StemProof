import { useEffect, useRef, useState } from 'react'
import { IconPlay, IconPause, SymbolIcon } from '@stemproof/ui'
import { Mark } from '@stemproof/ui/site'
import { usePreview } from '@stemproof/ui/preview'
import './welcome.css'
import './turntable.css'

function Turntable({ music }: { music: ReturnType<typeof usePreview> }) {
  const { playing, analyser } = music
  const label = useRef<HTMLDivElement>(null)
  const scene = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting))
    observer.observe(scene.current!)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!playing || !visible || document.documentElement.classList.contains('still')) return
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    let frame: number
    function spin() {
      if (still.matches) return
      // At 33 1/3 rpm the label travels 200 degrees per second of audio.
      const time = analyser.current?.context.currentTime
      if (time !== undefined && label.current)
        label.current.style.transform = 'rotate(' + ((time * 200) % 360) + 'deg)'
      frame = requestAnimationFrame(spin)
    }
    spin()
    still.addEventListener('change', spin)
    return () => {
      cancelAnimationFrame(frame)
      still.removeEventListener('change', spin)
    }
  }, [playing, visible, analyser])

  return (
    <div className="deck-scene" ref={scene} aria-hidden="true" data-playing={playing}>
      <div className="deck">
        <div className="deck-base" />
        <div className="deck-front" />
        <div className="deck-right" />
        <div className="deck-top">
          <span className="deck-brand">StemProof</span>
          <i className="deck-lamp" />
          <i className="deck-start" />
          <i className="deck-knob" />
          <i className="deck-slider" />
          <div className="deck-rim" />
          <div className="deck-vinyl">
            <div className="deck-label" ref={label}>
              <Mark />
              <b>STEREO</b>
            </div>
            <i className="deck-pin" />
          </div>
          <div className="deck-hinge" />
          <div className="deck-arm">
            <i className="deck-weight" />
            <i className="deck-pivot" />
            <i className="deck-head" />
          </div>
        </div>
      </div>
    </div>
  )
}

export function Welcome({
  advance,
  dismiss,
  preview,
  tasks,
}: {
  advance: (index: number) => void
  dismiss: () => void
  preview: boolean
  tasks: { title: string; icon: React.ReactNode }[]
}) {
  const music = usePreview()
  useEffect(() => {
    if (!preview && music.playing) void music.toggle(false)
  }, [preview, music.playing, music.toggle])
  return (
    <article
      className="welcome"
      aria-labelledby="welcome-title"
      role="dialog"
      aria-modal="true"
      aria-hidden={!preview}
      inert={!preview}
    >
      <div className="welcome-copy">
        <h1 id="welcome-title">What brings you to StemProof?</h1>
        <p>Choose a task to see what you’ll need.</p>
        <div className="intent-list">
          {tasks.map(({ title, icon }, i) => (
            <button key={title} onClick={() => advance(i)}>
              {icon}
              <span>{title}</span>
              <SymbolIcon name="arrow" />
            </button>
          ))}
        </div>
        <button className="skip-intro" onClick={dismiss}>
          Skip tour
        </button>
      </div>
      <div className="welcome-player">
        <Turntable music={music} />
        <div className="welcome-transport" role="group" aria-label="Preview the example recordings">
          <button
            aria-label={music.playing ? 'Pause preview' : 'Play preview'}
            onClick={() => void music.toggle()}
          >
            {music.playing ? <IconPause size={16} /> : <IconPlay size={16} />}
          </button>
          {['Mix', 'Drums', 'Bass', 'Keys'].map((name, i) => (
            <button
              key={name}
              aria-pressed={music.solo === i - 1}
              onClick={() => {
                music.mix(i - 1)
                if (!music.playing) void music.toggle(true)
              }}
            >
              {name}
            </button>
          ))}
        </div>
        {music.error && <p role="status">Audio unavailable. You can still take the tour.</p>}
      </div>
    </article>
  )
}
