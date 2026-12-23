import { limits, withinLimit } from '../packages/protocolLimits.ts'
import { initSync, review, BindingError } from '../generated/stemproof.js'
import engine from '../generated/stemproof_bg.wasm?url&inline'

let ready = false

function check(name, value, kind) {
  if (!(value instanceof Uint8Array)) throw new TypeError(name + ' requires Uint8Array')
  if (!withinLimit(kind,value.byteLength)) throw new RangeError(name + ' exceeds ' + limits[kind] + ' bytes')
}

export function verify({ wav, backup, brief, policy, validators }) {
  check('wav', wav, 'wav')
  if (backup !== undefined) check('backup', backup, 'backup')
  check('brief', brief, 'record')
  check('policy', policy, 'record')
  check('validators', validators, 'record')
  if (!ready) {
    const bytes = Uint8Array.from(atob(engine.slice(engine.indexOf(',') + 1)), c => c.charCodeAt(0))
    initSync({ module: bytes })
    ready = true
  }
  try {
    return JSON.parse(review(wav, backup, brief, policy, validators)).report
  } catch (error) {
    if (!(error instanceof BindingError)) throw error
    const code = error.code
    error.free()
    throw new Error('Verification stopped: ' + code)
  }
}

export { limits, withinLimit }
