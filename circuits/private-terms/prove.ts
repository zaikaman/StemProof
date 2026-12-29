/// <reference path="./snarkjs.d.ts" />
import { groth16, plonk } from 'snarkjs'
import { commitments, hex32, type Deal } from './terms.ts'
import manifest from './vk-manifest.json' with { type: 'json' }

export type Input = Deal & {
  network: string
  contract: string
  order: string
  grant: string
  cx: string
  cy: string
  blind: string
  terms: string
  brief: string
}
const bytes = (hex: string) => {
  if (!/^[a-f0-9]{64}$/.test(hex)) throw Error('Expected 32 bytes.')
  return Uint8Array.from(hex.match(/../g)!, (x) => parseInt(x, 16))
}
const identifiers = (d: Input) =>
  [d.network, d.contract, d.order, d.grant].flatMap((h) => Array.from(bytes(h)))
export function witness(d: Input, recompute = false) {
  const { terms, brief } = recompute ? commitments(d) : d
  const {
    campaign,
    recipient,
    salt,
    agreement,
    price,
    floor,
    allowed,
    granted,
    start,
    end,
    useTime,
    blind,
    cx,
    cy,
  } = d
  return {
    terms: BigInt('0x' + terms),
    brief: BigInt('0x' + brief),
    campaign,
    recipient,
    salt,
    agreement,
    price,
    floor,
    allowed,
    granted,
    start,
    end,
    useTime,
    blind,
    cx,
    cy,
  }
}
export async function inputs(d: Input) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(identifiers(d))))
  const limb = (b: Uint8Array) => b.reduce((v, n) => (v << 8n) + BigInt(n), 0n)
  return { ...witness(d), context: [limb(digest.slice(0, 16)), limb(digest.slice(16))] }
}
export async function prove(d: Input, wasm: Uint8Array, zkey: Uint8Array, vkHash = manifest.vkHash) {
  const { proof: p, publicSignals } = await groth16.fullProve(
    await inputs(d),
    wasm,
    zkey,
    undefined,
    {},
    { singleThread: true },
  )
  const numbers = [
    ...publicSignals,
    ...p.pi_a.slice(0, 2),
    ...p.pi_b.slice(0, 2).flatMap(([a, b]: [string, string]) => [b, a]),
    ...p.pi_c.slice(0, 2),
  ]
  return new Uint8Array([
    90,
    75,
    80,
    70,
    ...bytes(vkHash),
    ...identifiers(d),
    ...numbers.flatMap((n) => Array.from(bytes(hex32(BigInt(n))))),
  ])
}

const points = ['A', 'B', 'C', 'Z', 'T1', 'T2', 'T3', 'Wxi', 'Wxiw'] as const
const evaluations = ['eval_a', 'eval_b', 'eval_c', 'eval_s1', 'eval_s2', 'eval_zw'] as const
export async function provePlonk(d: Input, wasm: Uint8Array, zkey: Uint8Array, vkHash: string) {
  const { proof, publicSignals } = await plonk.fullProve(
    await inputs(d), wasm, zkey, undefined, {}, { singleThread: true },
  )
  const words = [
    ...publicSignals,
    ...points.flatMap((k) => proof[k].slice(0, 2)),
    ...evaluations.map((k) => proof[k]),
  ]
  if (words.length !== 33) throw Error('Unexpected PLONK proof shape.')
  const wire = new Uint8Array([
    ...new TextEncoder().encode('ZKPL'),
    ...bytes(vkHash),
    ...identifiers(d),
    ...words.flatMap((n) => Array.from(bytes(hex32(BigInt(n))))),
  ])
  return { wire, proof, publicSignals }
}
