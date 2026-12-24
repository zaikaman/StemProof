import { useId, useState } from 'react'
import { IconClock, IconFile, IconRefresh, IconShieldCheck, IconSliders, IconUser } from '@stemproof/ui'
import { useSession } from './session'
import { StatusWord } from './Findings'
import type { Result } from './worker'

type Examples = Record<'wav-a' | 'brief' | 'policy' | 'validators', File> & {
  recut?: File
  stripped?: File
  backup?: File
}

const scenarioMeta = {
  campaign: {
    label: 'Change campaign',
    hint: 'Tests a brief with a different campaign ID.',
    Icon: IconShieldCheck,
  },
  sample: {
    label: 'Change one sample',
    hint: 'Flips one audio bit to test PCM checking.',
    Icon: IconSliders,
  },
  recut: {
    label: 'Check a six-second cut',
    hint: 'Reuses the original purchase when recuts are allowed.',
    Icon: IconClock,
  },
  recipient: {
    label: 'Change the source recipient',
    hint: 'Tests a brief addressed to another client.',
    Icon: IconUser,
  },
  stripped: {
    label: 'Remove embedded evidence',
    hint: 'Shows what happens without the matching backup.',
    Icon: IconFile,
  },
} as const

type ScenarioId = keyof typeof scenarioMeta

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
  const baseId = useId()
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
  const items: ScenarioId[] = live
    ? [
        'campaign',
        ...(live.audio?.master.length ? (['sample'] as const) : []),
        'recipient',
      ]
    : ['recut', 'recipient', 'stripped']
  return (
    <section className="demo-scenarios" aria-label="Delivery scenarios">
      <div className="demo-scenarios-head">
        <h3>Try another scenario{!live && ' · ' + campaign}</h3>
        {scenario && (
          <button
            type="button"
            className="demo-scenarios-reset"
            onClick={() => {
              set('')
              session.replace({})
            }}
          >
            <IconRefresh size={13} />
            Restore original
          </button>
        )}
      </div>
      <div className="demo-scenarios-grid">
        {items.map((id) => {
          const { label, hint, Icon } = scenarioMeta[id]
          const titleId = `${baseId}-${id}-title`
          const hintId = `${baseId}-${id}-hint`
          return (
            <button
              key={id}
              type="button"
              className="demo-scenario-btn"
              aria-pressed={scenario === id}
              aria-labelledby={titleId}
              aria-describedby={hintId}
              onClick={() => void tryCopy(id)}
            >
              <span className="demo-scenario-icon">
                <Icon size={15} />
              </span>
              <span className="demo-scenario-copy">
                <span id={titleId} className="demo-scenario-title">
                  {label}
                </span>
                <span id={hintId} className="demo-scenario-hint">
                  {hint}
                </span>
              </span>
            </button>
          )
        })}
      </div>
      <div role="status" className="demo-scenarios-status">
        {error || session.error || (state && 'error' in state && state.error)}
        {scenario && state && 'loading' in state && 'Checking the copy…'}
        {scenario && report && (
          <>
            <StatusWord status={report.overall} />{' '}
            <span>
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
            </span>
          </>
        )}
      </div>
    </section>
  )
}
