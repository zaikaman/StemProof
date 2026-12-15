import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
function split(slot:string){
  const wav=readFileSync('fixtures/masters/'+slot+'.wav')
  assert.equal(wav.toString('ascii',36,40),'data')
  const end=44+wav.readUInt32LE(40)
  assert.equal(wav.toString('ascii',end,end+4),'stpf')
  assert.equal(wav.toString('ascii',end+8,end+12),'STPF')
  const size=wav.readUInt32LE(end+4)
  let offset=end+14
  for(let i=0;i<4;i++)offset+=4+wav.readUInt32LE(offset)
  const len=wav.readUInt32LE(offset)
  assert.equal(offset+4+len,end+8+size)
  return {wav,end,offset,proof:wav.subarray(offset+4,offset+4+len)}
}
const a=split('a'),b=split('b')
assert(a.wav.subarray(44,a.end).equals(b.wav.subarray(44,b.end)))
assert(!a.proof.equals(b.proof))
const sample=Buffer.from(a.wav)
let pos=44
while(pos<a.end&&(sample.readInt16LE(pos)===0||Math.abs(sample.readInt16LE(pos))>=32766))pos+=2
assert(pos<a.end)
sample.writeUInt8(sample.readUInt8(pos)^1,pos)
const size=a.offset-a.end-8+4+b.proof.length
const swap=Buffer.concat([a.wav.subarray(0,a.offset+4),b.proof,Buffer.alloc(size%2)])
swap.writeUInt32LE(b.proof.length,a.offset)
swap.writeUInt32LE(size,a.end+4)
swap.writeUInt32LE(swap.length-8,4)
const dir=process.argv[2] ? process.argv[2]+'/' : 'fixtures/tampered/'
mkdirSync(dir,{recursive:true})
writeFileSync(dir+'sample.wav',sample)
writeFileSync(dir+'receipt.wav',swap)
writeFileSync(dir+'index.json',JSON.stringify({
  original:sha(a.wav),donor:sha(b.wav),
  sample:{sha256:sha(sample),offset:pos,mask:1,check:'audio'},
  receipt:{sha256:sha(swap),offset:a.offset+4,length:b.proof.length,updatedLengths:[4,a.end+4,a.offset],check:'settlement'}
},null,2)+'\n')
