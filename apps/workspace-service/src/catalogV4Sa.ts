import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Keypair } from '@stellar/stellar-sdk'
import * as wasm from '../../../generated/stemproof.js'
import { ARRANGEMENT_V4_SA } from '../../../packages/stellar/src/deployment.ts'
import { assetGrantDigest, verifyAssetGrant } from '../../../packages/stellar/src/assetDigest.ts'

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
  title: string
  artistName: string
  audio: string
  grant: { source: string; minPrice: string; allowedFlags: number }
}

/**
 * Generates fresh ephemeral Testnet demo musician keys in memory (zero hardcoded
 * secrets) and signs real `StemProof/v4/standing_grant` SEP-53 grants bound to
 * the live `v4-sa` checkout contract (`CDEJU4UD...`).
 */
export function createV4SaCatalog(): V4SaCatalog {
  ensureWasm()
  const nowSec = Math.floor(Date.now() / 1000)
  const validFrom = String(nowSec - 600)
  const validUntil = String(nowSec + 86_400 * 365)
  const wavPaths = new Map<string, URL>()
  const items: V4SaOffering[] = []

  for (const spec of arrangementSeeds() as Seed[]) {
    if (!/^audio\/[a-z0-9-]+\.wav$/.test(spec.audio)) throw Error('Invalid catalog audio path')
    const path = new URL('../../../fixtures/' + spec.audio, import.meta.url)
    const wav = readFileSync(path)
    const { frames, digest, channels } = JSON.parse(wasm.importRecording(wav)) as {
      frames: number
      digest: string
      channels: number
    }
    if (digest !== spec.grant.source) throw Error('Catalog WAV does not match signed recording')
    const musicianKp = Keypair.random()
    const musicianHex = Buffer.from(musicianKp.rawPublicKey()).toString('hex')
    const payee = musicianKp.publicKey()
    const agreement =
      `Controlled Testnet demonstration license for "${spec.title}" by ${spec.artistName}. ` +
      `Authorizes delegated campaign smart-account settlement and offline verification.`
    const agreementDigest = Buffer.from(wasm.agreementDigest(agreement)).toString('hex')
    const grant = {
      networkId: ARRANGEMENT_V4_SA.networkId,
      checkout: ARRANGEMENT_V4_SA.checkout,
      nativeSac: ARRANGEMENT_V4_SA.nativeSac,
      asset: ARRANGEMENT_V4_SA.nativeSac,
      slot: 0,
      musician: musicianHex,
      payee,
      source: digest,
      minPrice: spec.grant.minPrice,
      allowedFlags: spec.grant.allowedFlags & 1023,
      useCode: 1 as const,
      validFrom,
      validUntil,
      agreementDigest,
    }
    const rawDigest = assetGrantDigest(grant)
    const msgHash = createHash('sha256')
      .update('Stellar Signed Message:\nStemProof: publish stem\n' + rawDigest.toString('hex'))
      .digest()
    const sig = Buffer.from(musicianKp.sign(msgHash)).toString('hex')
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
