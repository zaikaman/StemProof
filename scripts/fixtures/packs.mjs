import { styles } from './styles.mjs'
import { playStyle } from './style-voices.mjs'
import { writeFileSync } from 'node:fs'

// Each bar carries a root offset and a chord quality. Patterns use sixteenth notes.
const scores = [
  ['Iron Pass', 'Cinematic', 80, 'D minor', 38, [[0,3],[-4,4],[-2,4],[0,3]], [
    ['Gate Drums','Maya','taiko','x.....x...x...x.',4,127],
    ['Chain March','Nia','snare','....x..x....x.xx',2.5,95],
    ['Under Siege','Mateo','timpani','x.........x.....',3,119]]],
  ['Tape Room', 'Lo-Fi', 84, 'F major', 41, [[0,4],[-3,3],[-5,4],[-7,4]], [
    ['Felt Dust','Nia','brush','x..x....x..x..x.',2,127],
    ['Pocket Change','Mateo','pluck','x.....x..x...x..',3,123],
    ['Bent Corners','Imani','rhodes','x.....x....x....',3.5,127]]],
  ['Night Ferry', 'House', 124, 'A minor', 33, [[0,3],[3,4],[5,3],[-2,4]], [
    ['Pier Four','Nia','kick','x...x...x...x...',2,127],
    ['Slipstream','Mateo','synth','..x...x...x...xx',3.5,127],
    ['Cabin Lights','Sofia','stab','...x..x.....x.x.',4,111]]],
  ['Salt Flats', 'Ambient', 64, 'C minor', 36, [[0,3],[-4,4],[3,4],[5,3]], [
    ['Distant Buoy','Imani','bell','..x......x....x.',4,127],
    ['Blue Horizon','Sofia','pad','x...............',6,63],
    ['Deep Current','Mateo','bow','x.......x.......',3,127]]],
  ['Paper Theatre', 'Orchestral', 90, 'G major', 43, [[0,4],[-5,4],[-3,3],[-7,4]], [
    ['Folded Wings','Imani','piano','x.x.x.x.x.x.x.x.',5,127],
    ['Velvet Curtain','Sofia','strings','x.......x.......',6,119],
    ['Stage Left','Mateo','pizzicato','x.....x.....x...',3,127]]],
  ['Side Street', 'Funk', 108, 'E minor', 40, [[0,3],[5,3],[0,3],[-2,4]], [
    ['Heel Click','Nia','kit','x..x..x.x..x..x.',2.5,127],
    ['Rubber Sole','Mateo','slap','x..x.xx..x.x..xx',4,127],
    ['Hot Mustard','Sofia','organ','..x....x..x..x..',3,95]]],
  ['Daybreak', 'Advertising', 96, 'C major', 36, [[0,4],[5,4],[7,4],[0,4]], [
    ['Fresh Start','Maya','clap','....x.......x...',2,127],
    ['Open Road','Mateo','pulse','x...x.x.x...x.x.',3,127],
    ['Sunroof','Imani','marimba','x..x..x.x.x...x.',4,123]]],
  ['Signal', 'Sonic branding', 100, 'D major', 38, [[0,4]], [
    ['Switch On','Maya','pop','x..x..x.........',1,127],
    ['Lock In','Mateo','sub','......x.........',1.5,127],
    ['Three Sparks','Sofia','chime','x..x..x.........',2,63]]],
]
const artists = {Maya:'standing-0', Nia:'catalog-nia', Mateo:'catalog-mateo', Sofia:'standing-2', Imani:'catalog-imani'}
const rate = 48000
const sin = cycles => Math.sin(2*Math.PI*cycles)

function render(bpm, root, bars, voice, pattern, slot, style, melody) {
  const step = 15/bpm
  const samples = new Float64Array(Math.round(rate*step*16*bars.length))
  let seed = bpm
  function play(at, duration, sound, attack=.003) {
    const start = Math.round(at*step*rate)
    for(let i=0; i<duration*rate && start+i<samples.length; i++) {
      const t=i/rate
      samples[start+i] += sound(t)*Math.min(1,t/attack,(duration-t)/.04,(samples.length-start-i-1)/(.05*rate))
    }
  }
  const noise = () => (seed=Math.imul(seed,1664525)+1013904223>>>0)/2147483648-1
  if (style) playStyle({play,noise,step,root,bars,voice,pattern,melody})
  else bars.forEach(([offset, third], bar) => {
    let n=0
    const intervals=[0,third,7,12,7,third,12,7]
    for(let i=0;i<16;i++) {
      const at=bar*16+i+(bpm===84 && i%2 ? .15 : 0)
      if(['kit','kick','brush','clap'].includes(voice) && i%2===0)
        play(at,.13,t=>.14*noise()*Math.exp(-32*t))
      if(pattern[i]!== 'x') continue
      const chord = root+offset
      const tone = (midi) => 440*2**((midi-69)/12)
      const f=tone(chord+intervals[n++%8])
      if(['snare','clap'].includes(voice) || (voice==='kit' && i%8===6)) {
        for(const delay of voice==='clap'?[0,.07,.14]:[0])
          play(at+delay,.3,t=>(noise()+.32*sin(190*t))*Math.exp(-16*t))
      } else if(slot===0 && voice!=='bell' && voice!=='piano') {
        const pitch=({taiko:88,pop:450,brush:75})[voice] ?? 52
        play(at,.65,t=>(sin(pitch*t+3*(1-Math.exp(-48*t)))+.2*noise()*Math.exp(-50*t))*Math.exp(-(voice==='taiko'?7:13)*t))
      } else if(['bow','strings','pad'].includes(voice)) {
        for(const interval of voice==='bow'?[0]:[12,12+third,19,24]) {
          const p=tone(chord+interval)
          play(at,step*(voice==='pad'?19:10),t=>(sin(p*t)+.55*sin(p*1.004*t)+.2*sin(2*p*t))*Math.exp(-.6*t),.32)
        }
      } else if(['rhodes','organ','stab'].includes(voice)) {
        for(const interval of [24,24+third,31,voice==='rhodes'?38:36]) {
          const p=tone(chord+interval)
          play(at,voice==='rhodes'?1.45:.25,t=>(sin(p*t+.18*sin(2*p*t))+.35*sin(3*p*t))*Math.exp(-(voice==='organ'?3:6)*t))
        }
      } else if(['bell','chime','piano','marimba'].includes(voice)) {
        const p=f*(voice==='piano'?4:8)
        const partial=({bell:2.71,chime:3.01,piano:2.002,marimba:4})[voice]
        play(at,2,t=>(sin(p*t)+.44*sin(p*partial*t)*Math.exp(-6*t))*Math.exp(-(voice==='bell'?1.7:4)*t))
      } else {
        const p=voice==='sub'?tone(root):f
        const decay=({slap:11,sub:3,timpani:5,pizzicato:9,synth:7,pulse:6,pluck:5})[voice]
        play(at,.85,t=>(sin(p*t)+.3*sin(2*p*t)+.18*sin(3*p*t)+
          (voice==='slap'?.6*noise()*Math.exp(-90*t):voice==='timpani'?.55*sin(p*1.51*t):0))*Math.exp(-decay*t))
      }
    }
  })
  const wav=Buffer.alloc(44+2*samples.length)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(rate,24); wav.writeUInt32LE(rate*2,28); wav.writeUInt16LE(2,32)
  wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(wav.length-44,40)
  const peak=samples.reduce((v,x)=>Math.max(v,Math.abs(x)),0)
  if(!peak) throw Error('Silent or invalid voice '+voice)
  samples.forEach((x,i)=>wav.writeInt16LE(Math.round(10400*x/peak),44+i*2))
  return wav
}

export function renderPacks() {
  const extra = styles.map(([name,genre,bpm,key,root,bars,tags,...parts]) => [
    name,genre,bpm,key,root,bars,parts.map(([title,voice,pattern,melody],i) =>
      [title,['Maya','Mateo','Sofia'][i],voice,pattern,[2.5,3,3.5][i],127,melody]),tags
  ])
  return [...scores,...extra].flatMap(([pack,genre,bpm,musicalKey,root,bars,parts,tags]) =>
    parts.map(([title,artistName,voice,pattern,xlm,flags,melody],slot)=>{
      const file=title.toLowerCase().replaceAll(' ','-')
      const audio=render(bpm,root,bars,voice,pattern,slot,tags,melody)
      writeFileSync('fixtures/audio/'+file+'.wav',audio)
      return {title,artistName,keyName:artists[artistName],file,genre,bpm,musicalKey,
        tags:['Pack: '+pack,voice,...(tags ? tags.split(' ') : [])],price:String(xlm*1e7),allowedFlags:flags|256|512}
    }))
}
