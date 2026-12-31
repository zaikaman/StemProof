import { limits, withinLimit } from '../packages/protocolLimits.ts'
import { initSync, peekEvidenceMasterDigest, review, reviewCompliance, reviewConfidential, BindingError } from '../generated/stemproof.js'
import engine from '../generated/stemproof_bg.wasm?url&inline'
import { checkVector } from './vectors.ts'

export function runVector(name) {
  initialize()
  return checkVector(name)
}

let ready = false

function check(name, value, kind) {
  if (!(value instanceof Uint8Array)) throw new TypeError(name + ' requires Uint8Array')
  if (!withinLimit(kind,value.byteLength)) throw new RangeError(name + ' exceeds ' + limits[kind] + ' bytes')
}

export function peekMasterDigest(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('bytes requires Uint8Array')
  initialize()
  try {
    return peekEvidenceMasterDigest(bytes)
  } catch (error) {
    if (!(error instanceof BindingError)) throw error
    const code = error.code
    error.free()
    throw new Error('Invalid evidence header: ' + code)
  }
}

export function verify({ wav, backup, brief, policy, validators }) {
  check('wav', wav, 'wav')
  if (backup !== undefined) check('backup', backup, 'backup')
  check('brief', brief, 'record')
  check('policy', policy, 'record')
  check('validators', validators, 'record')
  initialize()
  try {
    return JSON.parse(review(wav, backup, brief, policy, validators)).report
  } catch (error) {
    if (!(error instanceof BindingError)) throw error
    const code = error.code
    error.free()
    throw new Error('Verification stopped: ' + code)
  }
}

function initialize() {
  if (!ready) {
    const bytes = Uint8Array.from(atob(engine.slice(engine.indexOf(',') + 1)), c => c.charCodeAt(0))
    initSync({ module: bytes })
    ready = true
  }
}

export function verifyConfidential(receipt, viewKey, { policy, validators }) {
  check('policy', policy, 'record')
  check('validators', validators, 'record')
  if (!(receipt instanceof Uint8Array) || receipt.length > limits.conf + limits.proof)
    throw new TypeError('Invalid settlement receipt')
  if (viewKey !== undefined) check('viewKey', viewKey, 'record')
  initialize()
  return JSON.parse(reviewConfidential(receipt, viewKey, policy, validators))
}

export { limits, withinLimit }

export function verifyCompliance(receipt, briefCommitment, { policy, validators }) {
  check('policy', policy, 'record')
  check('validators', validators, 'record')
  if (!(receipt instanceof Uint8Array) || receipt.length > limits.conf + limits.proof + limits.zkpf ||
      typeof briefCommitment !== 'string' || briefCommitment.length>128)
    throw new TypeError('Invalid compliance inputs')
  initialize()
  return JSON.parse(reviewCompliance(receipt, briefCommitment, policy, validators))
}
