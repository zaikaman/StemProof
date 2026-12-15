// Refresh only after reviewing all input changes. Exclude private journals.
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
const file='fixtures/index.json'
const {files}=JSON.parse(readFileSync(file,'utf8'))
const hash=path=>createHash('sha256').update(readFileSync('fixtures/'+path)).digest('hex')
for(const source of files){
  if(hash(source.path)!==source.sha256)throw Error('Changed source '+source.path)
}
const paths=['masters/a.stpf','masters/stripped.wav','vectors/signing.json','trust/policy.json','trust/deployment.json','trust/validators.toml','trust/testnet.toml',
 'receipts/upstream/public.toml','receipts/upstream/bundle-65802222.json',
 'tampered/sample.wav','tampered/receipt.wav','tampered/index.json']
for(const name of ['a','b']){
  paths.push('briefs/'+name+'.json','masters/'+name+'.wav')
  for(const file of ['order.json','capture.json','proof.json'])paths.push('receipts/'+name+'/'+file)
}
writeFileSync(file,JSON.stringify({files,artifacts:paths.map(path=>({path,sha256:hash(path)}))},null,2)+'\n')
