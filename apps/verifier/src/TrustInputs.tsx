import { Fingerprint } from '@stemproof/ui'
import { date, type External } from './files'
import type { Preview, Selection } from './session'

const labels = { brief: 'Campaign brief', policy: 'Trust policy', validators: 'Validator set' }
function Details({ kind, data }: { kind: External; data: Preview }) {
  const { values: v, digest } = data
  const field = (key: string) => {
    const value = v[key]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  }
  return <div className="meta">
    {kind === 'brief' && (field('campaignId') ? <>
      <bdi>{field('label')}</bdi> · <Fingerprint label="Campaign ID" value={field('campaignId')}/>
      <p>{field('useCode') === '1' ? 'Advertising' : 'Use code ' + field('useCode')} · {date(v.useAt)}</p>
      Recipient <Fingerprint label="Recipient ID" value={field('recipientId')}/>
    </> : 'Check brief format')}
    {kind === 'policy' && (field('policyId') ? <>
      <p>{date(v.issuedAt)}</p>
      <p>Ledgers {field('firstLedger')}–{field('lastLedger')}</p>
      <p>{field('networkPassphrase')}</p>
    </> : 'Check policy format')}
    <p>SHA-256 <Fingerprint label={labels[kind] + ' SHA-256'} value={digest}/></p>
  </div>
}

export function TrustInputs({ session }: { session: Selection }) {
  return <div className="trust">
    {(['brief','policy','validators'] as const).map(kind => {
      const preview = session.previews[kind]
      return <div key={kind}>
        <div className="flex items-center gap-2">
          <label className="picker grow">
            <input type="file" className="sr-only" data-testid={kind} aria-label={labels[kind]}
              onChange={event => {
                const file = event.target.files?.[0]
                if (file) session.select(kind, file)
                event.target.value = ''
              }}/>
            <span>{labels[kind]}</span>
            <span className="filename">{session.files[kind]?.name ?? (kind === 'validators' ? 'TOML' : 'JSON')}</span>
            <span aria-hidden="true">{session.files[kind] ? '↺' : '+'}</span>
          </label>
          {session.files[kind] && <button className="remove" data-testid={'remove-' + kind}
            aria-label={'Remove ' + labels[kind]} onClick={() => session.select(kind)}>×</button>}
        </div>
        {preview && <Details kind={kind} data={preview}/>}
      </div>
    })}
    {session.error && <p role="alert">{session.error}</p>}
  </div>
}
