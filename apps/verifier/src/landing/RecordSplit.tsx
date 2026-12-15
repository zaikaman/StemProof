import { Mark } from '@stemproof/ui/site'
import { useLayoutEffect, useRef } from 'react'
import './record-split.css'

export function RecordSplit({ phase, onFinish }: { phase: 'close' | 'open'; onFinish: () => void }) {
  const overlay = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // A cancelled animation (including a change to reduced motion) must still release navigation.
    let active = true
    const animations = overlay.current!.getAnimations({ subtree: true })
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (active) onFinish()
    })
    return () => {
      active = false
    }
  }, [phase, onFinish])

  return (
    <div className="record-split" data-phase={phase} ref={overlay} aria-hidden="true">
      <div className="split-plane">
        {['left', 'right'].map(side => (
          <div className="split-half" key={side}>
            <div className="split-face">
              <div className="split-label">
                <Mark />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
