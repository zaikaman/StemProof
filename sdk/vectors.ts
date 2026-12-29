import { reviewConfidential, reviewCompliance } from '../packages/privateReview.ts'
import { verifyLicenseGrant, verifyInlineLicenseGrant, verifyPublicSettlement } from '../generated/stemproof.js'
import hybrid from '../fixtures/vectors/hybrid.json'
import delegated from '../fixtures/vectors/delegate.json'
import agent from '../fixtures/receipts/x402-testnet.json'
import treasury from '../fixtures/receipts/usdc/order.json'
import policy from '../fixtures/receipts/usdc/policy.json'
import proof from '../fixtures/receipts/usdc/proof.json?raw'
import validators from '../fixtures/trust/validators.toml?raw'
import receipt from '../fixtures/confidential/zk-studio.conf?url&inline'
import sampleKey from '../fixtures/confidential/zk-studio.spview?url&inline'
import compliance from '../fixtures/orbit/compliance/spring.stpf?url&inline'
import brief from '../fixtures/orbit/compliance/spring.txt?raw'
import otherBrief from '../fixtures/orbit/compliance/winter.txt?raw'
import type { VectorResult, VectorName } from './index'

const encode = (value: string) => new TextEncoder().encode(value)
const json = (value: unknown) => encode(JSON.stringify(value))
const bytes = (url: string) => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), c => c.charCodeAt(0))
const hex = (value: string) => Uint8Array.from(value.match(/../g)!, pair => parseInt(pair, 16))

// The caller initializes the same WASM engine as a normal review. Never return
// openings, amounts or an assertion about a WAV from these individual checks.
export function checkVector(name: VectorName): VectorResult {
  switch (name) {
    case 'grant': {
      const grant = json(hybrid.grant)
      const valid = verifyLicenseGrant(grant, hex(hybrid.approval)) &&
        verifyInlineLicenseGrant(grant, hex(hybrid.publicKey), hex(hybrid.binding), hex(hybrid.signature))
      return valid ? { overall: 'pass', reasons: ['PQ_MATCH'] } : { overall: 'fail', reasons: ['PQ_MISMATCH'] }
    }
    case 'treasury': {
      const result = JSON.parse(verifyPublicSettlement(json(treasury.purchase), policy.epoch,
        treasury.txHash, encode(proof), json(policy), encode(validators), true))
      if (result.orderDigest !== treasury.digest || result.ledger !== treasury.ledger ||
          treasury.purchase.asset === policy.nativeSac || !treasury.purchase.items.some(i => i.payeeMuxId))
        throw Error('Unexpected treasury evidence')
      return { overall: 'pass', reasons: ['ASSET_MATCH', 'MUXED_PAYEE_MATCH'] }
    }
    case 'delegate': {
      const result = JSON.parse(verifyPublicSettlement(json(delegated.purchase), delegated.policy.epoch,
        agent.capture.txHash, json(agent.bundle), json(delegated.policy), encode(validators), true))
      if (result.orderDigest !== agent.challenge.orderDigest || result.ledger !== agent.capture.ledger ||
          result.smartAccount !== delegated.accountHex || result.delegateId !== agent.delegate)
        throw Error('Unexpected delegation evidence')
      return { overall: 'pass', reasons: ['DELEGATION_VALID'] }
    }
    case 'sealed':
    case 'opened':
    case 'wrong-key': {
      const key = bytes(sampleKey)
      if (name === 'wrong-key') key[key.length - 1] = key[key.length - 1]! ^ 1
      const report = JSON.parse(reviewConfidential(bytes(receipt), name === 'sealed' ? undefined : key))
      return { overall: report.status, reasons: [report.reason] }
    }
    case 'compliance':
    case 'wrong-brief': {
      const report = JSON.parse(reviewCompliance(bytes(compliance), (name === 'compliance' ? brief : otherBrief).trim()))
      return { overall: report.status, reasons: [report.reason] }
    }
    default: throw RangeError('Unknown test vector')
  }
}
