import { memo, useId } from 'react'

// A small open-reel recorder for the empty timeline. All parts share one tape path.
export const ReelDeck = memo(function ReelDeck() {
  const id = useId()
  const paint = (part: string) => 'url(#' + id + part + ')'
  return (
    <svg className="ar-deck" viewBox="0 0 404 322" aria-hidden="true">
      <defs>
        <linearGradient id={id+'metal'} x2="0.8" y2="1">
          <stop stopColor="#f6f6e9"/><stop offset=".25" stopColor="#a7afac"/>
          <stop offset=".48" stopColor="#f8fbf7"/><stop offset=".8" stopColor="#909c9c"/>
          <stop offset="1" stopColor="#dce0dd"/>
        </linearGradient>
        <linearGradient id={id+'body'} x2="0.3" y2="1">
          <stop stopColor="#3e504e"/><stop offset=".5" stopColor="#243230"/><stop offset="1" stopColor="#152121"/>
        </linearGradient>
        <radialGradient id={id+'hub'}>
          <stop stopColor="#effbf6"/><stop offset=".5" stopColor="#657170"/><stop offset=".85" stopColor="#1b2828"/><stop offset="1" stopColor="#a8b1ae"/>
        </radialGradient>
        <pattern id={id+'vents'} width="6" height="12" patternUnits="userSpaceOnUse">
          <rect width="3" height="10" rx="1.5" fill="#0c1314"/>
        </pattern>
        <mask id={id+'holes'}>
          <circle r="79" fill="white"/>
          {[0,120,240].map(a=><path key={a} transform={'rotate('+a+')'} d="M-48 -38 Q0 -83 48 -38 Q54 -31 45 -26 L24 -15 Q20 -13 15 -17 Q0 -28 -15 -17 Q-20 -13 -24 -15 L-45 -26 Q-54 -31 -48 -38Z"/>)}
        </mask>
      </defs>
      <g transform="rotate(-7 202 161)">
        <rect x="38" y="57" width="328" height="233" rx="15" fill="#0c1717"/>
        <rect x="38" y="48" width="328" height="234" rx="14" fill={paint('body')} stroke="#758480" strokeWidth="2"/>
        <rect x="47" y="57" width="310" height="216" rx="8" fill="none" stroke="#0e1817" strokeWidth="2"/>
        <path d="M44 172H360" stroke="#1acb98" strokeWidth="4"/>
        <path d="M69 133L107 192Q112 200 121 200H283Q292 200 297 192L352 115" fill="none" stroke="#0e0b09" strokeWidth="3"/>
        {[112,292].map((x,i)=><g transform={'translate('+x+' 106)'} key={x}>
          <circle cy="6" r="81" fill="#090f0f" opacity=".7"/>
          <circle r="80" fill="#667171" stroke="#161e1e" strokeWidth="2"/>
          <circle r={i?64:74} fill="#221d19" />
          {Array.from({length:18},(_,n)=><circle key={n} r={27+n*2} fill="none" stroke="#43332e" strokeWidth=".7"/>)}
          <g transform={'rotate('+(i?22:-12)+')'} mask={paint('holes')}>
            <circle r="79" fill={paint('metal')}/>
            {Array.from({length:32},(_,n)=><circle key={n} r={14+n*2} fill="none" stroke="#495f5a" opacity=".35" strokeWidth=".5"/>)}
          </g>
          <circle r="77" fill="none" stroke="#f4faf4"/>
          <circle r="18" fill="#162725"/><circle r="15" fill="#35d7aa"/><circle r="8" fill={paint('hub')}/>
          {[0,120,240].map(a=><circle key={a} transform={'rotate('+a+')'} cy="-11" r="1.8" fill="#102321"/>)}
        </g>)}
        {[117,287].map(x=><g key={x}><circle cx={x} cy="190" r="11" fill="#0f1516"/><circle cx={x} cy="190" r="7" fill={paint('hub')}/></g>)}
        <rect x="150" y="177" rx="6" width="104" height="31" fill="#111919" stroke="#596360"/>
        <rect x="175" y="184" width="54" height="11" fill={paint('vents')}/>
        {[60,130].map(x=><g key={x} transform={'translate('+x+' 222)'}>
          <rect width="64" height="38" rx="5" fill="#0b1414"/>
          <rect x="4" y="4" width="56" height="28" rx="2" fill="#ffe3a6"/>
          {Array.from({length:17},(_,n)=><path key={n} d="M32 7v4" stroke={n>12?'#b74120':'#473826'} transform={'rotate('+(n*5-40)+' 32 40)'}/>)}
          <path d="M32 32L16 13" stroke="#27261b" strokeWidth="1.4"/>
        </g>)}
        {Array.from({length:5},(_,i)=><g key={i} transform={'translate('+(211+i*17)+' 230)'}>
          <rect width="15" height="26" rx="2" fill="#060e0e"/>
          <rect width="15" height="22" rx="2" fill={i===1?'#33dba7':paint('metal')}/>
        </g>)}
        <circle cx="325" cy="241" r="20" fill="#0c1616"/><circle cx="325" cy="241" r="16" fill={paint('hub')}/>
        <path d="M325 241l-7 -11" stroke="#f6f7f2" strokeWidth="2"/>
      </g>
    </svg>
  )
})
