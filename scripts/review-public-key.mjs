import { createPrivateKey, createPublicKey } from 'node:crypto'

const seed = process.env.REVIEW_SIGNING_SEED
if (!/^[0-9a-f]{64}$/.test(seed ?? ''))
  throw Error('Provide the 32-byte review signing seed as lowercase hex in the environment.')
const key = createPrivateKey({
  format: 'der',
  type: 'pkcs8',
  key: Buffer.from('302e020100300506032b657004220420' + seed, 'hex'),
})
console.log(
  JSON.stringify([createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex')]),
)
