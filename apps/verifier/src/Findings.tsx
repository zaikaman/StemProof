import { useState } from 'react'
import { complianceRows, permissions, type ComplianceReport } from './report/model'
import { ActionDialog, StatusBadge } from '@stemproof/ui'
import type { Check, Finding, Report, Status } from './types'

const names: Record<Check, string> = {
  structure: 'Structure',
  audio: 'Audio reproduction',
  recognition: 'Signer recognition',
  signatures: 'Signatures',
  scope: 'Campaign & rights',
  settlement: 'Stellar settlement',
  edition: 'Approved edition',
}

const actions: Record<Check, string> = {
  structure: 'Ask for the original WAV and matching evidence.',
  audio: 'Request an unaltered copy from the editor.',
  recognition: 'Confirm the key, role and payout with the signer using a separate channel.',
  signatures: 'Obtain the original signed agreement and edition.',
  scope: 'Compare the brief with the signed grants. Request permission for any missing rights.',
  edition: 'Confirm the requested version and approval with the client.',
  settlement: 'Check the dated policy and validators independently. Ask for a complete receipt.',
}

const recovery = new Map([
  ['EDITION_MISMATCH', 'Request the exact edition selected by the client.'],
  ['EDITION_DURATION', 'Check the frame count against the delivery brief.'],
  ['EDITION_PENDING', 'Ask the client for approval of this edition.'],
  ['EDITION_CURRENT_REQUIRED', 'Check the latest decision online before delivery.'],
  ['EDITION_REJECTED', 'Ask for a revised edition and an updated delivery brief.'],
  ['EDITION_UNAVAILABLE', 'Restore the original signed edition and evidence.'],
  [
    'TERMS_CHANGED',
    'The agreement differs from the signed terms. Ask the musician for the signed agreement and request a corrected WAV.',
  ],
  [
    'WRONG_ORDER',
    'This receipt belongs to a different purchase. Request the receipt for this order from the producer.',
  ],
  [
    'INVALID_PROOF',
    'The payment proof could not be verified. Ask the producer for the complete settlement bundle.',
  ],
  ['PCM_MISMATCH', 'Audio differs from the signed mix. Request the original file.'],
  [
    'SOURCE_MISMATCH',
    'A source differs from the approved recording. Ask the editor to restore the approved source.',
  ],
  [
    'UNSUPPORTED_VERSION',
    'This verifier cannot read the evidence version. Obtain a compatible verifier from a trusted source.',
  ],
  ['CAMPAIGN_MISMATCH','Ask the producer for the edition licensed for the supplied campaign brief.'],
  ['RECIPIENT_MISMATCH','Ask the producer for the edition licensed to this recipient.'],
  ['EVIDENCE_MISSING','Ask the producer for the matching private evidence backup (.stpf) or private licensed WAV.'],
  ['MULTIPLE_BACKUPS_MATCH','Multiple .stpf backups match this stripped audio digest. Attach the backup for this campaign explicitly.'],
  ['RENDITION_MATCH','Signed derived rendition verified against its parent edition and exact delivered file digest.'],
  ['RENDITION_MISMATCH','Delivered file bytes or container do not match the signed rendition. Request the original delivery.'],
  ['BAD_RENDITION','The rendition manifest is malformed or uses an unsupported schema.'],
  ['BAD_RENDITION_SIGNATURE','The rendition signature did not verify against the parent edition editor key.'],
  ['RENDITION_PARENT_MISMATCH','The rendition does not reference this parent edition, master digest, or editor key.'],
  ['RENDITION_TRANSFORM_MISMATCH','Decoded lossless rendition audio does not match the declared transform.'],
  ['OUT_OF_SCOPE','Ask the producer for terms covering the intended date in brief.json.'],
  ['BAD_EDITION_SIGNATURE','Ask the editor for the original signed edition and matching WAV.'],
  ['NO_COVERAGE','Ask the trust administrator for a policy covering the purchase ledger.'],
  ['PROOF_INCOMPLETE','Ask the producer to collect the full Stellar settlement receipt.'],
  ['NO_BRIEF','Ask the client for an independent brief.json.'],
  ['NO_POLICY', 'Add an independently verified review kit.'],
  ['NO_VALIDATORS', 'Add the independently verified validator snapshot that matches the policy.'],
  ['PQ_MISMATCH', 'The ML-DSA-44 post-quantum signature or context did not verify. Request the original signed edition and PQ tables.'],
  ['PQ_KEY_UNBOUND', 'The ML-DSA-44 key is not validly bound to the signer wallet. Confirm the wallet binding certificate.'],
  ['PQ_KEY_MISSING', 'Hybrid post-quantum evidence (PQKG/PQSG tables) is missing. Request the complete v4 evidence package.'],
  ['PQ_KEY_MISMATCH', 'The ML-DSA-44 public key does not match its declared SHA-256 key ID.'],
  ['ASSET_MISMATCH', 'The settlement asset does not match the signed order or transfer events.'],
  ['ASSET_NOT_ALLOWED', 'The settlement asset is not allowlisted by the supplied trust policy.'],
  ['MUXED_PAYEE_MISMATCH', 'The CAP-84 W-address routing ID does not match the signed grant or transfer event.'],
  ['DELEGATION_VALID', 'The CAP-0071 campaign smart-account authorization verified against the ledger payload.'],
  ['DELEGATION_EXPIRED', 'The smart-account delegate grant or signature expiration ledger has passed.'],
  ['DELEGATION_REVOKED', 'The smart-account delegate key was revoked before this settlement.'],
  ['DELEGATION_CAP_EXCEEDED', 'The order amount exceeded the smart-account per-order limit or cumulative campaign spend cap.'],
])

export function recoveryFor(reasons: string[]) {
  for (const reason of reasons) {
    const message = recovery.get(reason)
    if (message) return message
  }
}

export function StatusWord({ status }: { status: Status }) {
  const label = { pass: 'Pass', fail: 'Fail', unknown: 'Unknown' }[status]
  return (
    <StatusBadge tone={status} className={'verdict ' + status}>
      {label}
    </StatusBadge>
  )
}

function value(item: unknown) {
  if (item == null) return 'Unavailable'
  return typeof item === 'string' ? item : JSON.stringify(item)
}

function Row({ finding: f }: { finding: Finding }) {
  return (
    <li className="finding-row">
      <div className="finding-row-head">
        <b>{f.target}</b>
        <StatusWord status={f.status} />
        <code className="numeric">{f.reason}</code>
      </div>
      <p className="finding-detail">{f.detail}</p>
      {(f.expected != null || f.actual != null) && (
        <dl className="values">
          <dt>Expected</dt>
          <dd className="numeric">{value(f.expected)}</dd>
          <dt>Actual</dt>
          <dd className="numeric">{value(f.actual)}</dd>
        </dl>
      )}
    </li>
  )
}

export function Findings({ report }: { report: Report }) {
  return (
    <section className="checks" aria-label="Verification findings">
      <h3>Verification checks</h3>
      <p className="sp-field-hint">Checks compare the delivery with the supplied brief, policy and validators.</p>
      <div className="checks-list">
        {(Object.keys(names) as Check[]).map((check) => {
          const rows = report.findings.filter((f) => f.check === check)
          if (!rows.length && check === 'edition') return null
          const status: Status = rows.some((f) => f.status === 'fail')
            ? 'fail'
            : rows.length && rows.every((f) => f.status === 'pass')
              ? 'pass'
              : 'unknown'
          const reasons = [...new Set(rows.filter((f) => f.status !== 'pass').map((f) => f.reason))]
          const repeated =
            rows.length > 1 && rows.every((f) => f.status === 'unknown' && f.reason === rows[0]!.reason)
          return (
            <div key={check} className="check-group">
              <div className="check-group-row">
                <div className="min-w-0">
                  {names[check]}
                  {reasons.length > 0 && (
                    <code className="block break-all text-xs text-[var(--muted)]">{reasons.join(' · ')}</code>
                  )}
                </div>
                <div className="check-summary-right">
                  <StatusWord status={status} />
                  <ActionDialog
                    label="Details"
                    title={names[check]}
                    description={rows.length + (rows.length === 1 ? ' check · ' : ' checks · ') + status}
                  >
                    <div className="viewer">
                      {status !== 'pass' && (
                        <p
                          className={status === 'fail' ? 'sp-alert sp-alert-fail' : 'sp-alert sp-alert-warn'}
                        >
                          {recoveryFor(reasons) ?? actions[check]}
                        </p>
                      )}
                      {repeated && (
                        <p className="sp-field-hint">{rows.length} checks need the same missing evidence.</p>
                      )}
                      <ul>
                        {rows.map((f, i) => (
                          <Row key={i} finding={f} />
                        ))}
                      </ul>
                    </div>
                  </ActionDialog>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function ComplianceFindings({ report }: { report: ComplianceReport }) {
  const [error, fail] = useState(false)
  const explanation: Partial<Record<ComplianceReport['reason'], string>> = {
    ZK_PROOF_MATCH: 'The encrypted fee meets the minimum. The signed edits and use time match this brief.',
    ZK_PROOF_INVALID: 'The proof is invalid. Request a new export from the producer.',
    ZK_INPUT_MISMATCH: 'Check that the commitment and settlement belong to the same campaign and order.',
    ZK_VK_UNTRUSTED: 'The verification key is outside the trusted Testnet policy.',
  }
  return (
    <div className="conf-payment">
      <div role="status">
        <StatusWord status={report.status} />
        <strong>{report.reason}</strong>
      </div>
      <p>{explanation[report.reason] ?? 'Check the trusted policy and validator list.'}</p>
      {report.reason === 'ZK_PROOF_MATCH' && report.grantedFlags !== null && (
        <p>
          <strong>Permitted uses and edits</strong> {permissions(report.grantedFlags & 255)}
          {report.grantedFlags & 256 ? ', repeat or layer' : ''}
          {report.grantedFlags & 512 ? ', pan' : ''}
        </p>
      )}
      <dl>
        {complianceRows(report)
          .slice(1)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      <button
        type="button"
        className="fc-btn fc-btn-secondary fc-btn-sm"
        onClick={async () => {
          try {
            const { confidentialPdf } = await import('./report/pdf')
            const url = URL.createObjectURL(
              new Blob([await confidentialPdf(report)], { type: 'application/pdf' }),
            )
            const a = document.createElement('a')
            a.href = url
            a.download = 'compliance-' + report.status + '.pdf'
            a.click()
            setTimeout(() => URL.revokeObjectURL(url), 30000)
          } catch {
            fail(true)
          }
        }}
      >
        Download compliance PDF
      </button>
      {error && <p role="alert">Could not create the compliance PDF.</p>}
    </div>
  )
}
