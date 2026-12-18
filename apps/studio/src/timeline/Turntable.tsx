import { memo, type Ref } from 'react'
import { Mark } from '@stemproof/ui/site'
import './turntable.css'

// The center label and arm are positioned by the audio transport, including while seeking.
export const Turntable = memo(function Turntable({ spindle }: { spindle?: Ref<HTMLDivElement> }) {
  return (
    <div className="cut-scene" aria-hidden="true">
      <svg className="cut-lines" viewBox="0 0 640 160" preserveAspectRatio="none">
        {Array.from({ length: 48 }, (_, i) => (
          <path key={i} d={`M-5 ${115 + i} C160 ${145 - i * 2.5} 165 ${30 + i * 4} 270 ${87 - i}
            S365 ${-30 + i * 6} 460 ${105 - i} S570 ${90 + i} 660 ${15 + i * 2}`} />
        ))}
      </svg>
      <div className="cut-platter" ref={spindle}>
        <div className="cut-vinyl">
          <div className="cut-label">
            <Mark />
            <span>StemProof</span>
          </div>
        </div>
        <div className="cut-arm">
          <i className="cut-shaft" />
          <i className="cut-cartridge"><b /></i>
        </div>
      </div>
    </div>
  )
})
