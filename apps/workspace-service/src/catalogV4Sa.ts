import { readFileSync } from 'node:fs'
import * as wasm from '../../../generated/stemproof.js'
import { verifyAssetGrant } from '../../../packages/stellar/src/assetDigest.ts'

import { arrangementSeeds } from './catalogSeeds.ts'

let wasmReady = false
function ensureWasm() {
  if (wasmReady) return
  wasm.initSync({ module: readFileSync(new URL('../../../generated/stemproof_bg.wasm', import.meta.url)) })
  wasmReady = true
}

export interface V4SaOffering {
  id: string
  title: string
  artistName: string
  slot: number
  frames: number
  channels: number
  agreement: string
  grant: {
    networkId: string
    checkout: string
    nativeSac: string
    asset: string
    slot: number
    musician: string
    payee: string
    source: string
    minPrice: string
    allowedFlags: number
    useCode: 1
    validFrom: string
    validUntil: string
    agreementDigest: string
  }
  grantSignature: string
}

export interface V4SaCatalog {
  offerings(): V4SaOffering[]
  findById(id: string): V4SaOffering | undefined
  readWav(id: string): Buffer | undefined
}

type Seed = {
  seeded?: boolean
  title: string
  artistName: string
  audio: string
  grant: Omit<V4SaOffering['grant'], 'slot'> & { payeeMuxId?: string; pqKeyId?: string }
  agreement: string
  grantSignature: string
}

// Before catalog consolidation, Supervisor issued these precise demo terms.
// Accept them for certified historical purchases only, never for new quotes.
export function matchesCatalogAgreement(item: V4SaOffering, digest: string) {
  if (item.grant.agreementDigest === digest) return true
  const previous = `Controlled Testnet demonstration license for "${item.title}" by ${item.artistName}. ` +
    'Authorizes delegated campaign smart-account settlement and offline verification.'
  return Buffer.from(wasm.agreementDigest(previous)).toString('hex') === digest
}

/** Supervisor and Studio must quote the same signed license across restarts. */
export function createV4SaCatalog(): V4SaCatalog {
  ensureWasm()
  const wavPaths = new Map<string, URL>()
  const items: V4SaOffering[] = []

  for (const spec of arrangementSeeds() as Seed[]) {
    // Supervisor x402 quotes cover classic XLM seeded buyable offerings without inline PQ proofs.
    if (
      spec.seeded === false ||
      spec.grant.asset !== spec.grant.nativeSac ||
      spec.grant.payeeMuxId != null ||
      spec.grant.pqKeyId != null ||
      (spec.grant.allowedFlags & 3) !== 3 ||
      Boolean(spec.grant.allowedFlags & 128)
    ) continue
    if (!/^audio\/[a-z0-9-]+\.wav$/.test(spec.audio)) throw Error('Invalid catalog audio path')
    const path = new URL('../../../fixtures/' + spec.audio, import.meta.url)
    const wav = readFileSync(path)
    const { frames, digest, channels } = JSON.parse(wasm.importRecording(wav)) as {
      frames: number
      digest: string
      channels: number
    }
    if (digest !== spec.grant.source) throw Error('Catalog WAV does not match signed recording')
    const { agreement, grantSignature: sig } = spec
    const grant = { ...spec.grant, slot: 0 }
    if (Buffer.from(wasm.agreementDigest(agreement)).toString('hex') !== grant.agreementDigest)
      throw Error('Catalog terms do not match the license')
    if (!verifyAssetGrant(grant, sig)) {
      throw new Error(`Generated v4-sa grant failed self-verification for ${spec.title}.`)
    }
    wavPaths.set(digest, path)
    items.push({
      id: digest,
      title: spec.title,
      artistName: spec.artistName,
      slot: 0,
      frames,
      channels,
      agreement,
      grant,
      grantSignature: sig,
    })
  }

  return {
    offerings: () => items,
    findById: (id) => items.find((item) => item.id === id),
    readWav: (id) => {
      const path = wavPaths.get(id)
      return path && readFileSync(path)
    },
  }
}
