import { review } from '@stemproof/generated/stemproof.js'
import { eligibility, withEvidence, type Inputs, type Mode } from './eligibility'
import type { Prepared } from './prepare'

export function write(input: Inputs, mode: Mode) {
  if (!eligibility(input)[mode]) throw Error('Delivery is outside the approved permissions.')
  return withEvidence(input, (ctx, ...args) => ctx.write(mode, ...args))
}

export function validate(prepared: Prepared) {
  const { input, pcm, decision, digest } = prepared
  const { brief, policy, validators } = input
  if (!decision.listening) throw Error('No delivery is authorized for this edition.')
  const clean = write(input, 'listening')
  if (clean.length !== 44 + pcm.length || pcm.some((b, i) => clean[i + 44] !== b))
    throw Error('Listening copy differs from the master.')
  if (!decision.private) return { listening: clean.length, private: 0, backup: 0 }
  const wav = write(input, 'private')
  const backup = write(input, 'backup')
  function check(audio: Uint8Array, sidecar?: Uint8Array) {
    const { report } = JSON.parse(review(audio, sidecar, brief, policy, validators))
    if (report.overall !== 'pass' || report.context.editionDigest !== digest)
      throw Error('Independent review failed. Check the edition and the client brief.')
  }
  check(wav)
  check(clean, backup)
  check(wav, backup)
  return { listening: clean.length, private: wav.length, backup: backup.length }
}

export async function reopen(file: File, prepared: Prepared) {
  if (file.size > 40 * 1024 * 1024) throw Error('Choose a private WAV up to 40 MiB.')
  const { brief, policy, validators } = prepared.input
  const { report, manifest } = JSON.parse(
    review(new Uint8Array(await file.arrayBuffer()), undefined, brief, policy, validators),
  )
  if (
    report.context.editionDigest !== prepared.digest ||
    report.findings.some((f: { check: string; status: string }) => f.check !== 'scope' && f.status !== 'pass')
  )
    throw Error('Choose a verified WAV for this exact purchase and arrangement.')
  // Recheck scope under the active brief before enabling either kind of output.
  return manifest.edition.signature as string
}
