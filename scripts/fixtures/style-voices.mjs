const sin = cycles => Math.sin(2 * Math.PI * cycles)
const hz = note => 440 * 2 ** ((note - 69) / 12)

// Use the same sample clock, seeded noise, note envelope and peak limit as the original packs.
export function playStyle({ play, noise, step, root, bars, voice, pattern, melody }) {
  let cursor = 0
  bars.forEach(([offset, third], bar) => {
    let beat = 0
    for (const [i, hit] of [...pattern].entries()) {
      const at = bar * 16 + i + (voice === 'brush drums' && i % 4 === 2 ? .6 : 0)
      if (voice.endsWith(' drums') || voice === 'taiko') {
        const trap = voice === 'trap drums'
        if ((trap || voice === 'disco drums' || voice === 'brush drums') && (i % 2 === 0 || trap && i >= 13))
          play(at, .13, t => .22 * noise() * Math.exp(-37*t))
        if (hit === '.') continue
        if (hit === 's') {
          const gated = voice === 'gated drums'
          play(at, gated ? .19 : .33, t => (noise() + .5*sin(186*t))*Math.exp(-(gated ? 5 : 17)*t))
        } else {
          const pitch = ({taiko:82,'war drums':55,'hand drums':138,'chip drums':95,'stomp drums':70})[voice] ?? 49
          const f = pitch * (i % 4 ? 1.48 : 1)
          const decay = voice === 'chip drums' ? 30 : voice === 'hand drums' ? 14 : 7
          play(at, .85, t => (i % 4 ? .65 : 1) * Math.exp(-decay*t) *
            (sin(f*t+2*(1-Math.exp(-42*t)))+.34*sin(1.52*f*t)+.45*noise()*Math.exp(-60*t)))
        }
        continue
      }
      if (hit === '.') continue
      const chord = root + offset
      if (melody) {
        const f = hz(root + 24 + melody[cursor++])
        if (['flute','shakuhachi flute','brass','muted trumpet'].includes(voice)) {
          const brass = voice === 'brass' || voice === 'muted trumpet'
          const next = pattern.indexOf('x', i+1)
          const duration = step*((next < 0 ? 16 : next)-i)*.96
          for (const ratio of voice === 'brass' ? [.5,1,1.003] : [1])
            play(at, duration, t => {
              const p = f*ratio*t + .055*sin(5*t)*Math.min(t*4,1)
              return brass ? (sin(p)+.63*sin(2*p)+.44*sin(3*p)+.25*sin(4*p))*(.65+.35*Math.exp(-8*t))
                : sin(p)+.2*sin(2*p)+.08*noise()*(.4+Math.exp(-15*t))
            }, Math.min(.075,duration/3))
        } else if (voice === 'square' || voice === 'analog synth') {
          play(at, step*(voice === 'square' ? .9 : 3), t => voice === 'square'
            ? sin(f*t)+sin(3*f*t)/3+sin(5*f*t)/5
            : sin(f*t)+sin(1.007*f*t)+.4*sin(2*f*t), .008)
        } else {
          const [partial, decay, edge] = {
            koto:[2.01,4,.72], harp:[2,2.5,.3], 'felt piano':[2.002,2,.24],
            metal:[3.73,1.7,.85], glass:[2.63,1,.36], kalimba:[5.21,6,.6],
            guitar:[3,4.5,.48], bells:[2.72,2.8,.64], 'wind chimes':[2.41,1.35,.5],
          }[voice]
          play(at, 3, t => Math.exp(-decay*t)*(sin(f*t)+.25*sin(f*1.003*t)+
            edge*(sin(f*partial*t)+.56*sin(4*f*t))*Math.exp(-5*t)+edge*noise()*Math.exp(-120*t)),
            voice === 'felt piano' ? .018 : .002)
        }
      } else if (voice.endsWith(' bass')) {
        const walking = voice === 'upright bass'
        const note = walking ? [0,third,7,bars[(bar+1)%4][0]-offset-1][beat] : [0,12,7,0,7,12,0,7][beat]
        const f = hz(chord + (voice === '808 bass' ? 0 : note))
        const [upper, decay] = {'808 bass':[.15,2],'funk bass':[.6,9],'pulse bass':[.45,12],
          'round bass':[.25,5],'upright bass':[.32,4],'saw bass':[.75,6],'acoustic bass':[.43,5]}[voice]
        play(at, .85, t => Math.exp(-decay*t)*(sin(f*t)+upper*sin(2*f*t)+upper**2*sin(3*f*t)))
      } else {
        const keys = voice === 'electric piano'
        const short = voice === 'strings'
        const notes = keys ? [12,12+third,19,22] : voice === 'drone' ? [0,1,12]
          : voice === 'cello' ? [beat*7] : [0,7,12,12+third]
        for (const note of notes) {
          const f = hz(chord+note)
          play(at, step*(keys ? 3 : short ? 1.35 : voice === 'cello' ? 8 : 18),
            t => keys ? sin(f*t+.28*sin(2*f*t))*Math.exp(-4*t)
              : sin(f*t)+.65*sin(f*1.005*t)+.3*sin(2*f*t)+.15*sin(3*f*t), keys ? .005 : short ? .03 : .25)
        }
      }
      beat++
    }
  })
  if (melody && cursor !== melody.length) throw Error('Invalid score for '+voice)
}
