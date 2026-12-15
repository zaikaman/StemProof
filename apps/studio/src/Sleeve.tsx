import { useEffect, useRef } from 'react'
import { Mark } from '@stemproof/ui/site'
import { pressRecord } from '@stemproof/ui/record'
import license from '@stemproof/ui/inter-tight-LICENSE?raw'

// The same line engraving is printed at sleeve size and on each campaign insert.
export function Engraving({ cut }: { cut: number }) {
  return <svg className="engraving" viewBox="0 0 400 400" fill="none" stroke="currentColor" aria-hidden="true">
    {Array.from({ length: 87 }, (_, i) => {
      const t = i / 86
      const start = 165 + 258 * t
      const end = 84 + 350 * t
      const paths = [
        `M-5 ${start} C160 ${535 - 380*t} 205 ${455 - 500*t} 405 ${end}`,
        `M-5 ${start} C190 ${140+125*t} 245 ${580-450*t} 405 ${end}`,
        `M-5 ${start} C135 ${620-590*t} 315 ${120+390*t} 405 ${end}`,
      ]
      return <path key={i} d={paths[cut]} strokeWidth="1.05" />
    })}
  </svg>
}

export function Sleeve({ cut }: { cut: number }) {
  const vinyl = useRef<HTMLDivElement>(null)
  useEffect(() => {
    vinyl.current?.replaceChildren(pressRecord())
  }, [])
  return <div className="art" data-cut={cut} onPointerMove={event => {
    if (event.pointerType !== 'mouse') return
    const el = event.currentTarget
    const box = el.getBoundingClientRect()
    el.style.setProperty('--yaw', ((event.clientX-box.left)/box.width-.5)*14+'deg')
    el.style.setProperty('--pitch', (.5-(event.clientY-box.top)/box.height)*12+'deg')
  }} onPointerLeave={({currentTarget}) => {
    currentTarget.style.removeProperty('--yaw')
    currentTarget.style.removeProperty('--pitch')
  }}>
    <div className="album">
      <div className="disc" aria-hidden="true">
        <div ref={vinyl} />
        <div className="label"><Mark /></div>
      </div>
      <div className="jacket">
        <h1>Licensing<br/> studio</h1>
        <Mark />
        <Engraving key={cut} cut={cut} />
      </div>
    </div>
    <template>{license}</template>
  </div>
}
