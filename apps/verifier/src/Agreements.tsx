import { Fingerprint } from '@stemproof/ui'
import type { Review } from './types'
import { date } from './files'
import { isVerified } from './report/originals'
import { permissions } from './report/model'
import { amount, stems } from './Payments'

export function Agreements({ review }: { review: Review }) {
  const { manifest, report } = review
  if (!manifest) return null
  return <section>
    <h3>Agreements</h3>
    <p>Edition editor · <Fingerprint label="Editor key" value={manifest.edition.editor}/></p>
    {manifest.privateTerms.map((grant, i) => {
      const item = manifest.purchase.items[i]!
      const checks = report.findings.filter(f => f.target === 'slot:' + i && f.check === 'recognition')
      return <div className="agreement" key={i}>
        <div className="flex gap-3 flex-wrap items-baseline">
          <strong>{stems[i]}</strong>
          <Fingerprint label={stems[i] + ' key'} value={item.musician}/>
          <span>{checks.length > 0 && checks.every(f => f.status === 'pass') ? 'Recognized' : 'Identity unconfirmed'}</span>
        </div>
        <details>
          <summary>{isVerified(report, i) ? 'Verified original' : 'Unverified original'} · {amount(item.price)}</summary>
          <dl className="values">
            <dt>Campaign</dt><dd><Fingerprint label="Granted campaign" value={grant.campaignId}/></dd>
            <dt>Recipient</dt><dd><Fingerprint label="Granted recipient" value={grant.recipientId}/></dd>
            <dt>Editor</dt><dd><Fingerprint label="Granted editor" value={grant.editor}/></dd>
            <dt>Use code</dt><dd>{grant.useCode}</dd>
            <dt>From</dt><dd>{date(grant.validFrom)}</dd>
            <dt>Before</dt><dd>{date(grant.validUntil)}</dd>
            <dt>Permissions</dt><dd>{permissions(grant.flags)}</dd>
          </dl>
          <pre dir="auto">{grant.agreement}</pre>
        </details>
      </div>
    })}
  </section>
}
