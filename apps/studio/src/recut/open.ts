import { limits } from '../../../../packages/protocolLimits.ts'
import { packageRanges, review } from '@stemproof/generated/stemproof.js'
import type { Inputs, Manifest, Decision } from '../export/eligibility'
import { parts, unhex } from '../export/wire'
import { decodeArrangement } from '../timeline/recipe'

type Files = Pick<Inputs, 'brief' | 'policy' | 'validators'> & { wav: Uint8Array; backup?: Uint8Array }
type Context = {
  purchasedAt: string
  editionDigest: string
  txHash: string
  ledger: number
  useAt: string
  recipientId: string
  campaignId: string
  policyDate: string
  asset?: string | null
  assetSymbol?: string | null
  payeeMuxIds?: (string | null)[] | null
  pqKeyIds?: string[] | null
}
type Range = [number, number]
type Ranges = { pcm: Range; sidecar: boolean; sources: Range[]; proof: Range }

export function describe(blockers: Decision['blockers']) {
  return blockers.map(row => {
    const target = row.target.startsWith('slot:') ? parts[Number(row.target.slice(5))] : row.target
    return [target, row.reason, row.detail].join(' · ')
  }).join('\n')
}

export function inspect(files: Files) {
  const { wav, backup, brief, policy, validators } = files
  if (wav.length > limits.wav || (backup?.length ?? 0) > limits.evidence ||
      [brief, policy, validators].some(x => x.length > limits.record)) throw Error('File exceeds review limits.')
  const { report, manifest } = JSON.parse(review(wav, backup, brief, policy, validators))
  if (report.overall !== 'pass' || !manifest) {
    const errors = report.findings.filter((f: { status: string }) => f.status !== 'pass')
    throw Error(errors.map((f: Decision['blockers'][number] & { check: string }) =>
      f.check + ' · ' + describe([f])).join('\n'))
  }
  const ranges: Ranges = JSON.parse(packageRanges(wav, backup ?? new Uint8Array()))
  const raw = ranges.sidecar ? backup! : wav
  const input: Inputs = {
    brief, policy, validators, manifest: manifest as Manifest,
    sources: ranges.sources.map(r => raw.slice(...r)),
    proof: raw.slice(...ranges.proof),
  }
  return { context: report.context as Context, input, pcm: wav.slice(...ranges.pcm) }
}

export function openOriginal(raw: Files) {
  const files = structuredClone(raw)
  const result = inspect(files)
  const data = unhex(result.input.manifest.edition.recipe, 57)
  if (data[1] !== 0) throw Error('Choose the signed original WAV to make a recut.')
  const recipe = decodeArrangement(data)
  // Keep the source files apart from mutable working buffers, including unrelated RIFF metadata.
  const snapshot = structuredClone(files)
  function unchanged() {
    for (const key of ['wav', 'backup', 'brief', 'policy', 'validators'] as const) {
      const before = snapshot[key], after = files[key]
      if (before?.length !== after?.length || (before && !equalBytes(before, after!)))
        throw Error('Original files changed. Reopen the purchase.')
    }
  }
  return { ...result, recipe, files, unchanged }
}
export type Original = ReturnType<typeof openOriginal>

export function equalBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && !a.some((v, i) => v !== b[i])
}
