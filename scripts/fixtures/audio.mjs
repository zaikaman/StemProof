// Original catalog cues. No samples or external recordings.
import { createHash } from 'node:crypto'
import { writeFileSync, existsSync, readFileSync } from 'node:fs'
const rate = 48000, frames = rate * 15
const tracks = Array.from({length:3},()=>new Float64Array(frames))
const sin = cycles => Math.sin(2*Math.PI*cycles)
const hz = midi => 440*2**((midi-69)/12)
let seed = 89
function note(track, start, length, voice) {
  for(let i=0;i<length*rate && start*rate+i<frames;i++){
    const t=i/rate
    const envelope = Math.min(1,t/.003,(length-t)/.025,(15-start-t)/.06)
    tracks[track][start*rate+i]+=voice(t)*envelope
  }
}
for(let beat=0;beat<30;beat++){
  const bar = Math.floor(beat/4), pos=beat%4, start=beat/2
  const root=[38,34,41,36,38,34,36,38][bar]
  const minor=root===38
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2147483648)-1
  if(pos%2===0 || beat===29)
    note(0,start,.32,t=>.34*sin(51*t+3*(1-Math.exp(-40*t)))*Math.exp(-11*t))
  else note(0,start,.22,t=>(.21*noise()+.08*sin(184*t))*Math.exp(-17*t))
  if(beat<29)note(0,start+.25,.09,t=>.09*noise()*Math.exp(-35*t))
  const bass=hz(root+(pos===2?7:pos===3?12:0))
  note(1,start,pos===1?.23:.46,t=>.22*(sin(bass*t)+.24*sin(2*bass*t))*Math.exp(-2*t))
  const chord=[12,minor?15:16,19,minor?22:23]
  for(const interval of chord){
    const f=hz(root+12+interval)
    note(2,start+(pos===1?.25:0),pos===1?.21:.48,t=>.052*(sin(f*t)+.23*sin(2*f*t))*Math.exp(-5*t))
  }
}
const sources=tracks.map(a=>Int16Array.from(a,x=>Math.round(x*32767)))
const mix=Array.from({length:frames},(_,i)=>sources.reduce((s,a)=>s+a[i],0))
const files=[...sources,mix].map((samples,slot)=>{
  const channels=slot===3?2:1, name=['drums','bass','keys','mix'][slot]
  const wav=Buffer.alloc(44+frames*2*channels)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(channels,22)
  wav.writeUInt32LE(rate,24); wav.writeUInt32LE(rate*2*channels,28)
  wav.writeUInt16LE(2*channels,32); wav.writeUInt16LE(16,34)
  wav.write('data',36); wav.writeUInt32LE(wav.length-44,40)
  let peak=0
  for(let i=0;i<samples.length*channels;i++){
    const value=samples[Math.floor(i/channels)]
    wav.writeInt16LE(value,44+i*2)
    peak=Math.max(peak,Math.abs(value))
  }
  const path='audio/'+name+'.wav'
  writeFileSync('fixtures/'+path,wav)
  return {slot:slot===3?null:slot,path,peak,sha256:createHash('sha256').update(wav).digest('hex')}
})

// Expanded catalog cues. Every cue is original deterministic synthesis created
// for these fixtures. No samples, external performers or third-party material.
const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] }
const KEYS = {
  'F minor': { bass: 41, minor: true },
  'A minor': { bass: 45, minor: true },
  'D minor': { bass: 38, minor: true },
  'F major': { bass: 41, minor: false },
  'G major': { bass: 43, minor: false },
  'C minor': { bass: 36, minor: true },
}
const midiHz = m => 440 * 2 ** ((m - 69) / 12)

function rng(start) {
  let s = start >>> 0
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2147483648) - 1
}
const scaleNote = (scale, base, degree) => base + 12 * Math.floor(degree / 7) + scale[((degree % 7) + 7) % 7]
function triad(scale, base, degree, seventh) {
  return [0, 2, 4, ...(seventh ? [6] : [])].map(offset => scaleNote(scale, base, degree + offset))
}

function addVoice(buffer, start, length, voice) {
  const begin = Math.max(0, Math.round(start * rate))
  const count = Math.round(length * rate)
  const end = Math.min(buffer.length, begin + count)
  for (let i = begin; i < end; i++) {
    const t = (i - begin) / rate
    const remaining = (end - i) / rate
    const envelope = Math.min(1, t / 0.003, remaining / 0.02)
    buffer[i] += voice(t) * envelope
  }
}

function drumTrack(spec) {
  const total = Math.round(spec.seconds * rate)
  const out = new Float64Array(total)
  const rnd = rng(spec.seed)
  const beat = 60 / spec.bpm
  const step = beat / 4
  const bar = beat * 4
  const bars = Math.ceil(spec.seconds / bar)
  const noise = () => rnd()
  const kick = (velocity, decay, low = 46, sweep = 110) => (t) =>
    velocity * Math.exp(-decay * t) * Math.sin(2 * Math.PI * (low * t + (sweep / 30) * (1 - Math.exp(-30 * t))))
  const snare = (velocity, decay = 24) => (t) =>
    velocity * (0.62 * noise() * Math.exp(-decay * t) + 0.38 * Math.sin(2 * Math.PI * 182 * t) * Math.exp(-decay * 1.15 * t))
  const hat = (velocity, decay) => (t) => {
    const a = noise(), b = noise()
    return velocity * (a - b) * Math.exp(-decay * t)
  }
  const tom = (velocity, frequency) => (t) =>
    velocity * Math.exp(-4.5 * t) * Math.sin(2 * Math.PI * (frequency * t + (30 / 12) * (1 - Math.exp(-12 * t))))
  for (let b = 0; b < bars; b++) {
    const base = b * bar
    const put = (sampleStep, length, voice) =>
      addVoice(out, base + sampleStep * step, length, voice)
    if (spec.style === 'boombap') {
      const swingFor = (sampleStep) => (sampleStep % 2) * step * 0.18
      const kickSteps = b % 2 === 0 ? [0, 7, 10] : [0, 3, 10, 14]
      for (const s of kickSteps) addVoice(out, base + s * step + swingFor(s), 0.34, kick(0.82, 16))
      for (const s of [4, 12]) addVoice(out, base + s * step + swingFor(s), 0.22, snare(0.62, 26))
      for (let s = 0; s < 16; s += 1) {
        const velocity = s % 4 === 0 ? 0.16 : s % 2 === 0 ? 0.11 : 0.055
        addVoice(out, base + s * step + swingFor(s), 0.055, hat(velocity, 75))
      }
      addVoice(out, base + 14 * step + swingFor(14), 0.16, hat(0.2, 16))
    } else if (spec.style === 'house') {
      for (const s of [0, 4, 8, 12]) addVoice(out, base + s * step, 0.3, kick(0.9, 19, 48, 120))
      for (const s of [4, 12]) addVoice(out, base + s * step, 0.18, snare(0.48, 30))
      for (const s of [2, 6, 10, 14]) addVoice(out, base + s * step, 0.2, hat(0.18, 15))
      for (let s = 1; s < 16; s += 2) addVoice(out, base + s * step, 0.05, hat(0.08, 80))
      put(15, 0.04, hat(0.07, 90))
    } else {
      // Half-time cinematic bed: long kick, low tom, deep snare and sparse tick.
      addVoice(out, base, 0.85, kick(0.86, 6, 40, 90))
      addVoice(out, base + 8 * step, 0.55, snare(0.5, 13))
      addVoice(out, base + 10 * step, 0.45, tom(0.55, 72))
      addVoice(out, base + 14 * step, 0.12, hat(0.2, 42))
      if (b % 2 === 1) addVoice(out, base + 6 * step, 0.3, tom(0.32, 96))
    }
  }
  return out
}

function bassTrack(spec) {
  const total = Math.round(spec.seconds * rate)
  const out = new Float64Array(total)
  const { bass, minor } = KEYS[spec.key]
  const scale = SCALE[minor ? 'minor' : 'major']
  const beat = 60 / spec.bpm
  const bar = beat * 4
  const bars = Math.ceil(spec.seconds / bar)
  const progression = minor ? [0, 5, 2, 6] : [0, 5, 3, 4]
  const rnd = rng(spec.seed)
  const pluck = (midi, velocity, decay) => {
    const f = midiHz(midi)
    return (t) =>
      velocity * Math.exp(-decay * t) *
      (Math.sin(2 * Math.PI * f * t) + 0.24 * Math.sin(2 * Math.PI * 2 * f * t) + 0.09 * Math.sin(2 * Math.PI * 3 * f * t))
  }
  for (let b = 0; b < bars; b++) {
    const degree = progression[b % progression.length]
    const root = scaleNote(scale, bass, degree)
    const base = b * bar
    if (spec.style === 'funk') {
      const step = beat / 4
      const pattern = [
        [0, 0, 1.4, 0.82], [2, 0, 0.9, 0.55], [3, 4, 1.1, 0.7], [6, 0, 1.4, 0.78],
        [8, 0, 0.95, 0.58], [10, 0, 1.3, 0.75], [11, 4, 1.0, 0.66], [14, 7, 1.1, 0.72],
      ]
      for (const [at, interval, lengthSteps, velocity] of pattern) {
        const jitter = rnd() * 0.06
        const midi = root + (interval === 0 ? 0 : scaleNote(scale, 0, interval))
        addVoice(out, base + at * step + jitter * step, lengthSteps * step, pluck(midi, velocity, 5.5))
      }
    } else {
      const step = beat / 2
      const events = [[0, 0, 2.2, 0.78], [3, 4, 1.4, 0.58], [5, 0, 1.2, 0.62], [7, 4, 0.8, 0.5]]
      for (const [at, interval, lengthSteps, velocity] of events) {
        const intervalMidi = interval === 0 ? 0 : scaleNote(scale, 0, interval)
        addVoice(out, base + at * step, lengthSteps * step, pluck(root + intervalMidi, velocity, 1.5))
      }
    }
  }
  return out
}

function keysTrack(spec) {
  const total = Math.round(spec.seconds * rate)
  const out = new Float64Array(total)
  const { bass, minor } = KEYS[spec.key]
  const scale = SCALE[minor ? 'minor' : 'major']
  const beat = 60 / spec.bpm
  const bar = beat * 4
  const bars = Math.ceil(spec.seconds / bar)
  const progression = minor ? [0, 5, 2, 6] : [0, 5, 3, 4]
  const chordBase = bass + 24
  const rnd = rng(spec.seed)
  if (spec.style === 'soul') {
    for (let b = 0; b < bars; b++) {
      const degree = progression[b % progression.length]
      const notes = triad(scale, chordBase, degree, b % 2 === 1)
      for (const midi of notes) {
        const f = midiHz(midi)
        const voice = (t) => {
          const tremolo = 1 - 0.11 * Math.cos(2 * Math.PI * 5.1 * t)
          return 0.21 * tremolo * Math.exp(-0.75 * t) *
            (Math.sin(2 * Math.PI * f * t) + 0.34 * Math.sin(2 * Math.PI * 2 * f * t) + 0.11 * Math.sin(2 * Math.PI * 3 * f * t))
        }
        addVoice(out, b * bar, beat * 3.8, voice)
        addVoice(out, b * bar + beat * 2.5, beat * 1.1, (t) => voice(t + beat * 2.5) * 0.72)
      }
    }
  } else if (spec.style === 'ambient') {
    const holdBars = 2
    for (let b = 0; b < bars; b += holdBars) {
      const degree = progression[(b / holdBars) % progression.length]
      const notes = triad(scale, chordBase - 12, degree, true)
      const start = b * bar
      const length = Math.min(spec.seconds - start, holdBars * bar + 0.9)
      if (length <= 0) continue
      for (const midi of notes) {
        const f = midiHz(midi)
        for (const detune of [-0.35, 0.35]) {
          const shimmerRate = 0.08 + 0.013 * (rnd() + 1)
          const voice = (t) => {
            const swell = Math.min(1, t / 1.1)
            const release = Math.min(1, Math.max(0, (length - t) / 1.3))
            const shimmer = 0.85 + 0.15 * Math.sin(2 * Math.PI * shimmerRate * t)
            return 0.14 * swell * release * shimmer *
              (Math.sin(2 * Math.PI * (f + detune) * t) + 0.2 * Math.sin(2 * Math.PI * 2 * (f + detune) * t))
          }
          addVoice(out, start, length, voice)
        }
      }
    }
  } else {
    // Lo-fi electric piano: rolled chords with a quiet filtered-rain bed.
    let rain = 0
    const noise = rng(spec.seed + 7)
    for (let b = 0; b < bars; b++) {
      const degree = progression[b % progression.length]
      const notes = triad(scale, chordBase, degree, b % 3 === 2)
      for (const hit of [0, 2.5]) {
        notes.forEach((midi, index) => {
          const f = midiHz(midi)
          const offset = hit * beat + index * 0.028 + (rnd() * 0.012 + 0.006)
          const voice = (t) =>
            0.19 * Math.exp(-3.1 * t) *
            (Math.sin(2 * Math.PI * f * t) + 0.38 * Math.sin(2 * Math.PI * 2 * f * t) + 0.13 * Math.sin(2 * Math.PI * 3 * f * t))
          addVoice(out, b * bar + offset, Math.min(beat * 1.5, 1.5), voice)
        })
      }
    }
    for (let i = 0; i < out.length; i++) {
      rain += 0.045 * (noise() - rain)
      out[i] += rain * 0.11
    }
  }
  return out
}

function writeExpanded(name, slot, samples, targetPeak, fadeIn = 0.02, fadeOut = 0.025) {
  const total = samples.length
  let sourcePeak = 0
  const inFrames = Math.min(total / 2, Math.max(1, Math.round(fadeIn * rate)))
  const outFrames = Math.min(total / 2, Math.max(1, Math.round(fadeOut * rate)))
  for (let i = 0; i < total; i++) sourcePeak = Math.max(sourcePeak, Math.abs(samples[i]))
  const gain = sourcePeak > 0 ? targetPeak / sourcePeak : 0
  const pcm = Buffer.alloc(44 + total * 2)
  pcm.write('RIFF', 0); pcm.writeUInt32LE(pcm.length - 8, 4); pcm.write('WAVEfmt ', 8)
  pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22)
  pcm.writeUInt32LE(rate, 24); pcm.writeUInt32LE(rate * 2, 28)
  pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34)
  pcm.write('data', 36); pcm.writeUInt32LE(pcm.length - 44, 40)
  let peak = 0
  for (let i = 0; i < total; i++) {
    const fade = Math.min(1, i / inFrames, (total - 1 - i) / outFrames)
    const value = Math.max(-32768, Math.min(32767, Math.round(samples[i] * gain * fade)))
    pcm.writeInt16LE(value, 44 + i * 2)
    peak = Math.max(peak, Math.abs(value))
  }
  const path = 'audio/' + name + '.wav'
  writeFileSync('fixtures/' + path, pcm)
  return { slot, path, peak, sha256: createHash('sha256').update(pcm).digest('hex'), catalog: true }
}

const expandedSpecs = [
  { name: 'dusty-break', slot: 0, kind: 'drums', seconds: 24, bpm: 88, key: 'F minor', genre: 'Hip-Hop', style: 'boombap', seed: 101, peak: 13500 },
  { name: 'peak-hour', slot: 0, kind: 'drums', seconds: 16, bpm: 126, key: 'A minor', genre: 'House', style: 'house', seed: 102, peak: 14000 },
  { name: 'half-time-halls', slot: 0, kind: 'drums', seconds: 30, bpm: 72, key: 'D minor', genre: 'Cinematic', style: 'cinematic', seed: 103, peak: 12500 },
  { name: 'roundhouse', slot: 1, kind: 'bass', seconds: 18, bpm: 110, key: 'D minor', genre: 'Funk', style: 'funk', seed: 104, peak: 10500 },
  { name: 'slow-tide', slot: 1, kind: 'bass', seconds: 28, bpm: 84, key: 'F major', genre: 'Lo-Fi', style: 'lofi', seed: 105, peak: 10000 },
  { name: 'golden-chords', slot: 2, kind: 'keys', seconds: 20, bpm: 96, key: 'G major', genre: 'Soul', style: 'soul', seed: 106, peak: 9000 },
  { name: 'glass-pad', slot: 2, kind: 'keys', seconds: 45, bpm: 70, key: 'C minor', genre: 'Ambient', style: 'ambient', seed: 107, peak: 7500, fadeOut: 1.2 },
  { name: 'rainy-window', slot: 2, kind: 'keys', seconds: 26, bpm: 92, key: 'F major', genre: 'Lo-Fi', style: 'lofi', seed: 108, peak: 8500 },
]
for (const spec of expandedSpecs) {
  const samples = spec.kind === 'drums' ? drumTrack(spec) : spec.kind === 'bass' ? bassTrack(spec) : keysTrack(spec)
  files.push(writeExpanded(spec.name, spec.slot, samples, spec.peak, 0.02, spec.fadeOut ?? 0.025))
}
const index=existsSync('fixtures/index.json')?JSON.parse(readFileSync('fixtures/index.json','utf8')):{}
writeFileSync('fixtures/index.json',JSON.stringify({...index,files},null,2)+'\n')
