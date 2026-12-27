// Browser and offline demo enrollment. The WASM exports always require an
// independent policy and validator file. Never take either from a receipt.
import * as wasm from '../generated/stemproof.js'
import legacy from '../fixtures/confidential/policy.json?raw'
import sealed from '../fixtures/confidential/zk-policy.json?raw'
import compliance from '../fixtures/compliance/policy.json?raw'
import current from '../fixtures/trust/v4-policy.json?raw'
import nodes from '../fixtures/trust/validators.toml?raw'

const encode = (text: string) => new TextEncoder().encode(text)
const validators = encode(nodes)
const active = encode(current)
const historical = [encode(sealed), encode(legacy)]
const pilot = encode(compliance)

export function reviewConfidential(data: Uint8Array, key?: Uint8Array) {
  let report = wasm.reviewConfidential(data, key, active, validators)
  for (const policy of historical) {
    if (JSON.parse(report).reason !== 'CONFIDENTIAL_MISMATCH') break
    report = wasm.reviewConfidential(data, key, policy, validators)
  }
  return report
}

export function reviewCompliance(data: Uint8Array, brief: string) {
  const report = wasm.reviewCompliance(data, brief, active, validators)
  return JSON.parse(report).reason === 'ZK_INPUT_MISMATCH'
    ? wasm.reviewCompliance(data, brief, pilot, validators)
    : report
}