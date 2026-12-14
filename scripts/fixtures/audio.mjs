// Original 120 BPM cue. No samples or external recordings.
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
const index=existsSync('fixtures/index.json')?JSON.parse(readFileSync('fixtures/index.json','utf8')):{}
writeFileSync('fixtures/index.json',JSON.stringify({...index,files},null,2)+'\n')

