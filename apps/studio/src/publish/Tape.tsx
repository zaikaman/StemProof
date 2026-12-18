import { memo, useId } from 'react'
import { Mark } from '@stemproof/ui/site'

// The label and shell are physical materials. The surrounding light comes from the active theme.
export const Tape = memo(function Tape() {
  const id = useId()
  return (
    <span className="tape-art" aria-hidden="true">
      <svg className="tape-lines" viewBox="0 -49 1000 326" preserveAspectRatio="none" fill="none" stroke="currentColor">
        {Array.from({ length: 42 }, (_, i) => (
          <path key={i} d={`M-10 ${116 + i * .5} C115 ${-36 + i * 5} 155 ${236 - i * 6} 275 ${134 - i * 2}
            S432 ${-40 + i * 7} 508 114 S669 ${270 - i * 8} 752 ${93 + i * 1.5}
            S895 ${-24 + i * 6} 1010 ${100 + i * .3}`} />
        ))}
      </svg>
      <span className="tape-shell">
        <svg viewBox="0 0 400 254">
          <defs>
            <linearGradient id={id + 'case'} x2=".8" y2="1">
              <stop stopColor="#4a5753" /><stop offset=".32" stopColor="#18211f" />
              <stop offset=".76" stopColor="#080e0d" /><stop offset="1" stopColor="#38413f" />
            </linearGradient>
            <linearGradient id={id + 'foil'} x2=".45" y2="1">
              <stop stopColor="#c0ffe0" /><stop offset="1" stopColor="#35cb9e" />
            </linearGradient>
            <pattern id={id + 'ribs'} width="4" height="4" patternUnits="userSpaceOnUse">
              <path d="M0 0H4" stroke="#fff" opacity=".32" />
            </pattern>
          </defs>
          <rect x="1" y="1" width="398" height="252" rx="17" fill={`url(#${id}case)`} stroke="#0a1210" strokeWidth="2" />
          <rect x="5" y="5" width="390" height="244" rx="13" fill={`url(#${id}ribs)`} stroke="#798680" />
          <rect x="21" y="17" width="358" height="169" rx="12" fill="#eff4e7" stroke="#101e1a" strokeWidth="4" />
          <path d="M22 66H378V152H22Z" fill={`url(#${id}foil)`} />
          <path d="M22 151H378M22 158H378" stroke="#14856c" strokeWidth="4" />
          <path d="M84 35H352M84 51H352M38 170H175M274 170H358" stroke="#263c35" opacity=".7" />
          <path d="M210 185L233 153H250L227 185Z" fill="#11211f" />
          <path d="M229 185L252 153H266L243 185Z" fill="#16b588" />
          <rect x="64" y="73" width="272" height="72" rx="36" fill="#101716" stroke="#45534e" strokeWidth="3" />
          <rect x="148" y="91" width="104" height="36" rx="5" fill="#899892" stroke="#040606" strokeWidth="4" />
          <path d="M150 93h24q5 15 0 32h-24ZM250 93h-9q-5 15 0 32h9Z" fill="#34271f" />
          <path d="M185 94v8m8-8v5m8-5v8m8-8v5m8-5v8m8-8v5" stroke="#fff" strokeWidth="2" />
          {[102, 298].map(x => <g key={x} transform={`translate(${x} 109)`}>
            <circle r="29" fill="#35403d" stroke="#070b0a" strokeWidth="5" />
            <circle r="20" stroke="#eff1e6" strokeWidth="7" fill="#0c1613" />
            <circle r="14" stroke="#eff1e6" fill="none" strokeWidth="6" strokeDasharray="7 7.66" />
          </g>)}
          <path d="M55 250L68 202Q69 197 75 197H325Q331 197 332 202L345 250Z" fill="#222b28" stroke="#58615e" strokeWidth="2" />
          {[90,145,255,310].map(x => <circle key={x} cx={x} cy="229" r="9" fill="#050808" stroke="#47504d" strokeWidth="2" />)}
          {[[16,16],[384,16],[16,238],[384,238],[200,210]].map(([x,y]) =>
            <g transform={`translate(${x} ${y}) rotate(32)`} key={x + '-' + y}>
              <circle r="6" fill="#b3bcb8" stroke="#080b09" strokeWidth="2" />
              <path d="M-4 0H4M0 -4V4" stroke="#101918" strokeWidth="2" />
            </g>
          )}
        </svg>
        <Mark />
      </span>
    </span>
  )
})
