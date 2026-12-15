import { confirmAssignment, confirmed, musicianAccount, type Musician } from './assignments'
import { destination, portableSite } from '../offers/links'
import type { Policy } from '@stemproof/stellar'
import { lazy, Suspense, useState } from 'react'
import { projectScope, provisionedRoots, Dialog, Fingerprint, IconEdit, IconInfo, IconX, MessageCopy, Instrument } from '@stemproof/ui'
import type { People } from './project'
import { parts } from '../offers/wire'

const HostedInvite = lazy(() => import('../Team').then((m) => ({ default: m.HostedInvite })))
export function PeopleFields({
  people,
  change,
  title,
  setup = false,
  automatic = false,
  onContinue,
  assignmentsOnly = false,
  busy,
  policy,
}: {
  people: People | undefined
  change: (value: People) => void
  title: string
  setup?: boolean
  automatic?: boolean
  assignmentsOnly?: boolean
  busy?: boolean
  onContinue?: () => void
  policy?: Policy
}) {
  const connected = provisionedRoots().length>0 && location.protocol==='https:'
  const team: People = people ?? {
    producer: '',
    client: '',
    musicians: parts.map(() => ({ name: '', email: '' })),
  }
  const [reviewerOpen, setReviewerOpen] = useState(false)
  const [reviewerInfoOpen, setReviewerInfoOpen] = useState(false)
  const reviewer = team.reviewer ?? { name: '', email: '' }
  const validEmail = (email: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)
  const contact = [reviewer.name.trim(), validEmail(reviewer.email) ? reviewer.email : '']
    .filter(Boolean)
    .join(' · ')
  const message =
    'Hi ' +
    (reviewer.name.trim() || 'there') +
    ', ' +
    (team.producer.trim() || 'the producer') +
    ' is asking you to independently review ' +
    title +
    '. Please check each musician and the editor directly.\n' +
    parts.map((part, i) => part + ' · ' + (team.musicians[i]?.name || 'name to confirm')).join('\n') +
    '\nOpen ' +
    destination('reviewer') +
    '\nConfirm the public keys, test payouts and deployment independently. Please send the reviewed team file directly to me and the client. I’ll arrange introductions separately.'
  const names = (['producer', 'client'] as const).map((role) => (
    <label key={role} className="sp-field">
      {role === 'producer' ? 'Producer name' : 'Client name'}
      <input
        className="sp-input"
        maxLength={120}
        value={team[role]}
        onChange={(e) => change({ ...team, [role]: e.target.value })}
      />
    </label>
  ))
  return (
    <div className="people-fields">
      {setup && connected ? (
        <div className="mb-4">
          <h3>Verify your team</h3>
          <p className="room-note">Each musician verifies a signing key and testnet payout. You sign the final mix with your editor key.</p>
          <a className="sp-link-btn" href="#team">{projectScope()?'Manage invitations':'Choose a shared project in Inbox'}</a>
        </div>
      ) : setup && (
        <>
          <h3>Who will confirm your team?</h3>
          <p className="room-note">
            Choose someone both you and your client trust to check identities, signing keys and payouts.
            StemProof doesn’t assign a reviewer.
          </p>
          <div className="flex gap-3 flex-wrap items-center mb-3">
            <button type="button" className="fc-btn fc-btn-secondary" onClick={onContinue} disabled={busy}>
              I already have a setup file
            </button>
            <button
              type="button"
              className="fc-btn fc-btn-secondary"
              onClick={() => setReviewerOpen(true)}
            >
              <IconEdit size={13} />
              <span>{contact ? `Reviewer · ${contact}` : 'Invite a reviewer'}</span>
            </button>
            <button
              type="button"
              className="fc-btn fc-btn-ghost fc-btn-sm"
              onClick={() => setReviewerInfoOpen(true)}
            >
              <IconInfo size={14} />
              <span>Who can be a reviewer?</span>
            </button>
          </div>
          {!portableSite() && (
            <p className="sp-field-hint">
              This copy runs locally. Invitations include menu directions. Share a public StemProof address or
              an offline copy separately.
            </p>
          )}
          <Dialog.Root open={reviewerInfoOpen} onOpenChange={setReviewerInfoOpen}>
            <Dialog.Portal>
              <Dialog.Overlay className="scrim" />
              <Dialog.Content className="inspector" aria-label="Who can be a reviewer?">
                <div className="sp-modal-head">
                  <div>
                    <Dialog.Title>Who can be a reviewer?</Dialog.Title>
                    <Dialog.Description>
                      Independent verification protects both producer and client.
                    </Dialog.Description>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                      aria-label="Close"
                    >
                      <IconX size={15} />
                    </button>
                  </Dialog.Close>
                </div>
                <p className="room-note mt-3">
                  A studio administrator or client representative can help if they’re independent of the
                  transaction and can check the testnet deployment. Working solo? Keep your local draft and
                  ask the client to nominate someone. Never confirm your own entries.
                </p>
                <div className="sp-modal-footer">
                  <a className="fc-btn fc-btn-secondary fc-btn-sm" target="_blank" rel="noopener" href="#reviewer">
                    See the reviewer’s steps
                  </a>
                  <Dialog.Close asChild>
                    <button type="button" className="fc-btn fc-btn-primary fc-btn-sm">
                      Close
                    </button>
                  </Dialog.Close>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </>
      )}
      {!assignmentsOnly && <div className="grid-2">{names}</div>}
      {setup && (
        <Dialog.Root open={reviewerOpen} onOpenChange={setReviewerOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="scrim" />
            <Dialog.Content className="inspector" aria-label="Reviewer contact">
              <div className="sp-modal-head">
                <div>
                  <Dialog.Title>Reviewer contact</Dialog.Title>
                  <Dialog.Description>
                    Musicians will see these contact details in their setup invitation.
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <button
                    type="button"
                    className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                    aria-label="Close"
                  >
                    <IconX size={15} />
                  </button>
                </Dialog.Close>
              </div>
              <div className="grid-2 mt-4 mb-3">
                <label className="sp-field">
                  Reviewer name
                  <input
                    className="sp-input"
                    value={reviewer.name}
                    maxLength={120}
                    onChange={(e) => change({ ...team, reviewer: { ...reviewer, name: e.target.value } })}
                  />
                </label>
                <label className="sp-field">
                  Reviewer email
                  <input
                    className="sp-input"
                    type="email"
                    value={reviewer.email}
                    maxLength={254}
                    onChange={(e) => change({ ...team, reviewer: { ...reviewer, email: e.target.value } })}
                  />
                </label>
              </div>
              <div className="sp-modal-footer">
                <div className="flex flex-wrap items-center gap-2">
                  <MessageCopy label="Copy request for reviewer" text={message} />
                  {validEmail(reviewer.email) && (
                    <a
                      className="fc-btn fc-btn-secondary fc-btn-sm"
                      href={
                        'mailto:' +
                        encodeURIComponent(reviewer.email) +
                        '?subject=' +
                        encodeURIComponent('Independent review for ' + title.replace(/[\r\n]/g, ' ')) +
                        '&body=' +
                        encodeURIComponent(message)
                      }
                    >
                      Draft reviewer email
                    </a>
                  )}
                </div>
                <Dialog.Close asChild>
                  <button type="button" className="fc-btn fc-btn-primary fc-btn-sm">
                    Done
                  </button>
                </Dialog.Close>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
      {setup ? <h3>Invite your musicians</h3> : <h3>Match musicians to the reviewed roster</h3>}
      {automatic && policy ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="sp-field-hint">Use the verified accounts assigned to drums, bass and keys. Check each payout before preparing requests.</p>
          <button className="fc-btn fc-btn-secondary fc-btn-sm" type="button" onClick={()=>{
            const musicians=team.musicians.map((m,i)=>{
              const account=policy.signers.find(s=>s.role==='musician' && s.displayLabel.toLowerCase()===parts[i])
              if(!account)return m
              const selected={...m,signer:account.publicKey}
              return {...selected,confirmation:confirmAssignment(policy,i,selected)}
            })
            change({...team,musicians})
          }}>Use verified musicians</button>
        </div>
      ) : setup ? (
        <p className="sp-field-hint">
          Invite each musician to their part. Skip anyone already enrolled.
        </p>
      ) : (
        <p className="sp-field-hint">
          Choose who can sign each part. Compare the musician’s name, signing key and payout with your
          reviewer before confirming. Choose open access only if any reviewed musician may reply.
        </p>
      )}
      <p className="sp-field-hint">
        Each request includes the project, producer, client, musician and any selected signer’s label and
        public key. Email addresses stay in this draft unless you choose to use them.
      </p>
      <div className="people-musicians-grid">
      {parts.map((part, i) => {
        const person = team.musicians[i]!
        const edit = (patch: Partial<typeof person>) =>
          change({ ...team, musicians: team.musicians.map((v, j) => (i === j ? { ...v, ...patch } : v)) })
        const signer = policy && musicianAccount(policy, person.signer)
        const approved = policy && confirmed(policy, i, person)
        const text = connected ?
          'You’re invited to play ' + part + ' on ' + title + '. Open your private StemProof invitation, sign in with the invited email and verify your signing key and testnet wallet. You’ll approve the final agreement separately.' :
          'Hi ' +
          (person.name.trim() || 'there') +
          ', ' +
          (team.producer.trim() || 'the producer') +
          ' would like to use your ' +
          part +
          ' on ' +
          title +
          (team.client.trim() ? ' for ' + team.client.trim() : '') +
          '. This is a team setup invitation. You’ll receive a separate request for your price and permissions.\nOpen ' +
          destination('invited') +
          '\nSet up your musician key and test payment account. ' +
          (contact
            ? 'Your independent reviewer is ' +
              contact +
              '. Confirm their contact details with me separately.'
            : 'Ask me for the reviewer’s contact details before sharing anything.') +
          ' Send only your public details to the reviewer. Keep your private file and passphrase secret.'
        return (
          <div key={part} className="person-row">
            <div className="flex gap-2 items-center capitalize">
              <Instrument index={i} />
              <strong>{part}</strong>
              <span className="sp-field-hint">
                {setup
                  ? 'Awaiting roster'
                  : approved
                    ? signer
                      ? 'Confirmed by you'
                      : 'Open to roster'
                    : signer
                      ? 'Account selected'
                      : 'Choose access'}
              </span>
            </div>
            {!assignmentsOnly && (
              <div className="grid-2">
                <label className="sp-field">
                  Who played {part}?
                  <input
                    className="sp-input"
                    maxLength={120}
                    value={person.name}
                    onChange={(e) => edit({ name: e.target.value, confirmation: null })}
                  />
                </label>
                <label className="sp-field">
                  Email for {part} (optional)
                  <input
                    className="sp-input"
                    type="email"
                    maxLength={254}
                    value={person.email}
                    onChange={(e) => edit({ email: e.target.value, confirmation: null })}
                  />
                </label>
              </div>
            )}
            {policy && <PartAssignment automatic={automatic} slot={i} team={team} policy={policy} edit={edit} />}
            {setup && (
              <div className="flex flex-wrap gap-2 items-center">
                <MessageCopy label="Copy invitation" text={text} />
                {validEmail(person.email) && (
                  <>
                    <a
                      className="fc-btn fc-btn-secondary fc-btn-sm"
                      href={
                        'mailto:' +
                        encodeURIComponent(person.email) +
                        '?subject=' +
                        encodeURIComponent('Recording invitation for ' + title.replace(/[\r\n]/g, ' ')) +
                        '&body=' +
                        encodeURIComponent(text)
                      }
                    >
                      Draft email
                    </a>
                    {portableSite() && globalThis.location?.protocol === 'https:' && (
                      <Suspense fallback="Opening team…">
                        <HostedInvite part={part} key={person.email} email={person.email} />
                      </Suspense>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )
      })}
      </div>
    </div>
  )
}

function PartAssignment({
  automatic,
  slot,
  team,
  policy,
  edit,
}: {
  automatic: boolean
  slot: number
  team: People
  policy: Policy
  edit: (update: Partial<Musician>) => void
}) {
  const part = parts[slot]!
  const person = team.musicians[slot]!
  const account = musicianAccount(policy, person.signer)
  const approved = confirmed(policy, slot, person)
  const open = approved && !account
  const name = person.name.trim()
  const normalize = (s: string) => s.trim().normalize('NFC').replace(/\s+/g, ' ').toLowerCase()
  const mismatch = !automatic && !!(name && account && normalize(name) !== normalize(account.displayLabel))
  return (
    <>
      <label className="sp-field">
        Reviewed {part} musician
        <select
          id={'assignment-' + part}
          className="sp-select"
          value={account?.publicKey ?? (open ? 'open' : '')}
          onChange={(e) => {
            const choice = e.target.value
            if (choice === 'open') {
              const selected = { ...person, signer: '' }
              edit({ signer: '', confirmation: confirmAssignment(policy, slot, selected) })
            } else edit({ signer: choice, confirmation: null })
          }}
        >
          <option value="">Choose an account</option>
          {policy.signers
            .filter((s) => s.role === 'musician' && (!automatic || s.displayLabel.toLowerCase()===part))
            .map((s) => (
              <option
                key={s.publicKey}
                value={s.publicKey}
                disabled={team.musicians.some((m, j) => slot !== j && m.signer === s.publicKey)}
              >
                {s.displayLabel} · {s.publicKey.slice(0, 10)}
              </option>
            ))}
          {!automatic && <option value="open">Open to any reviewed musician</option>}
        </select>
      </label>
      {open && (
        <p className="sp-field-hint" role="status">
          Any eligible musician on this roster can sign for {part}.{' '}
          {name && (
            <>
              The name <bdi>{name}</bdi> is a greeting only.
            </>
          )}
        </p>
      )}
      {account && (
        <div className="account-check">
          <dl className="grid-2">
            <div>
              <dt>Musician on the project</dt>
              <dd>
                <bdi>{name || 'No name entered'}</bdi>
              </dd>
            </div>
            <div>
              <dt>Account on the roster</dt>
              <dd>
                <bdi>{account.displayLabel}</bdi>
              </dd>
            </div>
          </dl>
          {mismatch && (
            <p className="account-warning" role="alert">
              The names differ. Check with your reviewer that both names belong to the same person, or select
              a different account.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Fingerprint label={part + ' signing key'} value={account.publicKey} />
            {account.payout && <Fingerprint label={part + ' payout'} value={account.payout} />}
          </div>
          <label className="consent-check">
            <input
              type="checkbox"
              checked={approved}
              onChange={(e) =>
                edit({ confirmation: e.target.checked ? confirmAssignment(policy, slot, person) : null })
              }
            />
            <span>
              {mismatch ? (
                <>
                  I confirmed that <bdi>{name}</bdi> uses <bdi>{account.displayLabel}</bdi> for {part}.
                </>
              ) : (
                <>I checked the account and payout{automatic ? '' : ' with the reviewer'} for {part}.</>
              )}
            </span>
          </label>
        </div>
      )}
    </>
  )
}
