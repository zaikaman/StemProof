import { initSync, review, BindingError } from '../generated/stemproof.js'
import engine from '../generated/stemproof_bg.wasm?url&inline'

let ready = false

function check(name, value, limit) {
  if (!(value instanceof Uint8Array)) throw new TypeError(name + ' requires Uint8Array')
  if (value.byteLength > limit) throw new RangeError(name + ' exceeds ' + limit + ' bytes')
}

export function verify({ wav, backup, brief, policy, validators }) {
  check('wav', wav, 96 * 1024 ** 2)
  if (backup !== undefined) check('backup', backup, 149 * 1024 ** 2)
  check('brief', brief, 131072)
  check('policy', policy, 131072)
  check('validators', validators, 131072)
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
