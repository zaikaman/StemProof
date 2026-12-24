import { useState } from 'react'
import { useSession } from './session'
import { StatusWord } from './Findings'
import type { Result } from './worker'

type Examples = Record<'wav-a' | 'brief' | 'policy' | 'validators', File> & {
  recut?: File
  stripped?: File
  backup?: File
}
export function Scenarios({
  files,
  order,
  live,
  campaign = 'Campaign A',
  loadExtras,
}: {
  files: Examples
  order: string | null
  live?: Result
  campaign?: string
  loadExtras?: (() => Promise<{ recut: File; stripped: File }>) | undefined
}) {
  const session = useSession()
  const [scenario, set] = useState('')
  const [error, fail] = useState('')
  const state = session.reviews.a
  const report = state && 'result' in state ? state.result.report : undefined
  const same = order && report?.context.orderDigest === order
  const recipient = report?.findings.some((f) => f.reason === 'RECIPIENT_MISMATCH')
  async function tryCopy(kind: string) {
    fail('')
    try {
      let recutFile = files.recut
      let strippedFile = files.stripped
      if ((kind === 'recut' && !recutFile) || (kind === 'stripped' && !strippedFile)) {
        if (!loadExtras) throw Error('Missing example file')
        const extras = await loadExtras()
        recutFile = extras.recut
        strippedFile = extras.stripped
      }
      const brief = JSON.parse(await files.brief.text())
      const identifier = () =>
        crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
      if (kind === 'recipient') brief.recipientId = identifier()
      if (kind === 'campaign') brief.campaignId = identifier()
      let wav = files['wav-a']
      if (kind === 'sample' && live?.audio?.master.length) {
        const { master, masterOffset } = live.audio
        wav = new File(
          [wav.slice(0, masterOffset), new Uint8Array([master[0]! ^ 1]), wav.slice(masterOffset + 1)],
          'Changed sample.wav',
        )
      }
      set(kind)
      session.replace({
        'wav-a': kind === 'recut' ? recutFile! : kind === 'stripped' ? strippedFile! : wav,
        ...(files.backup ? { 'backup-a': files.backup } : {}),
        brief:
          kind === 'recipient' || kind === 'campaign'
            ? new File([JSON.stringify(brief)], 'Alternate recipient.json')
            : files.brief,
        policy: files.policy,
        validators: files.validators,
      })
    } catch {
      fail('Could not prepare the comparison. Reopen the example.')
    }
  }
  return (
    <section aria-label="Delivery scenarios">
      <h3>Try another scenario{!live && ' · ' + campaign}</h3>
      <div className="flex flex-wrap gap-2 my-3">
        {live && (
          <>
            <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => void tryCopy('campaign')}>
              Change campaign
            </button>
            {live.audio?.master.length && (
              <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => void tryCopy('sample')}>
                Change one sample
              </button>
            )}
          </>
        )}
        {(
          [
            ['recut', 'Check a six-second cut'],
            ['recipient', 'Change the source recipient'],
            ['stripped', 'Remove embedded evidence'],
          ] as const
        )
          .filter(([id]) => !live || id === 'recipient')
          .map(([id, label]) => (
            <button
              key={id}
              className="fc-btn fc-btn-secondary fc-btn-sm"
              aria-pressed={scenario === id}
              onClick={() => void tryCopy(id)}
            >
              {label}
            </button>
          ))}
        {scenario && (
          <button
            className="sp-link-btn"
            onClick={() => {
              set('')
              session.replace({})
            }}
          >
            Restore original
          </button>
        )}
      </div>
      <div role="status">
        {error || session.error || (state && 'error' in state && state.error)}
        {scenario && state && 'loading' in state && 'Checking the copy…'}
        {scenario && report && (
          <>
            <StatusWord status={report.overall} />{' '}
            {scenario === 'sample' &&
              report.findings.some((f) => f.reason === 'PCM_MISMATCH') &&
              'The altered copy fails audio verification.'}
            {scenario === 'campaign' &&
              report.findings.some((f) => f.reason === 'CAMPAIGN_MISMATCH') &&
              'The signed campaign differs from this test brief.'}
            {scenario === 'recut' &&
              same &&
              report.overall === 'pass' &&
              'The shorter edition uses the original purchase.'}
            {scenario === 'recipient' &&
              recipient &&
              'Keep the private licensed WAV and private evidence backup with the named recipient. The original mix has not changed.'}
            {scenario === 'stripped' &&
              report.findings.some((f) => f.reason === 'EVIDENCE_MISSING') &&
              'Recover the matching backup before relying on this WAV.'}
            {report.findings.some((f) => f.check === 'settlement' && f.status === 'pass') &&
              report.context.transfers?.length === 3 &&
              ' Three payment transfers verified.'}
          </>
        )}
      </div>
    </section>
  )
}
