import { useEffect, useMemo, useRef, useState } from 'react'
import { canonical, proofBytes, projectScope, provisionedRoots, StudioHeading } from '@stemproof/ui'
import { StrKey } from '@stemproof/stellar'
import { TESTNET_IDENTITY } from '../../../../packages/stellar/src/identity'
import { principal } from '../orders/db'
import type { KeySession } from '../keys/session'
import { hex, unhex, savePrivate } from './wire'
import { useWallet } from '../wallet/WalletContext'
import { MusicianReview } from './MusicianReview'

async function read(path: string, body?: object) {
  const response = await fetch(path, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  const value = await response.json()
  if (!response.ok) throw Error(value.error || 'Open Team and check your project access.')
  return value
}

export function PayoutConnection({ invited, instrument, invitation }: {
  invited?: boolean
  instrument?: string | null
  invitation?: File | undefined
}) {
  const scope = projectScope()
  const { wallet: activeWallet, openModal, disconnect } = useWallet()
  const payout = activeWallet?.account ?? ''
  const session = useMemo<KeySession | null>(() => activeWallet && ({
    publicKey: hex(StrKey.decodeEd25519PublicKey(activeWallet.account)),
    payout: activeWallet.account,
    role: 'musician',
    async sign(bytes, action) {
      if (!action) throw Error('Choose a quote or license to sign.')
      return unhex(await activeWallet.signApproval(action, hex(bytes)), 64)
    },
    lock() { void disconnect() },
  }), [activeWallet, disconnect])
  const generation = useRef(0)
  const [assignment, assign] = useState('')
  const part = assignment || instrument || ''
  const [status, report] = useState('')
  const [busy, setBusy] = useState(false)
  const [verified, setVerified] = useState(false)
  useEffect(() => {
    const id = ++generation.current
    report('')
    setBusy(false)
    assign('')
    setVerified(false)
    if (invited && scope && principal) {
      void read('/api/v2/spaces/' + scope.space + '/projects/' + scope.project + '/trust').then(info => {
        if (id !== generation.current) return
        if (info.assignment) assign(info.assignment)
        if (info.automatic && info.bindings?.some((b: { payout: string; publicKey: string }) =>
          b.payout === payout && b.publicKey === session?.publicKey)) {
          setVerified(true)
          report('Wallet verified. Look for the producer’s request in Inbox.')
        }
      }).catch(() => { if (id === generation.current) report('Open the project from Inbox to verify your wallet.') })
    }
    return () => { generation.current++ }
  }, [scope?.space, scope?.project, session, invited, payout])

  async function enroll(form: FormData) {
    const current = activeWallet
    if (!scope || !principal || !session || current?.account !== payout) return
    const id = generation.current
    setBusy(true)
    report('Checking enrollment with your workspace…')
    try {
      report('Approve private transfers in your wallet. Initial setup requires two matching signatures.')
      const {prepareTransfers} = await import('../Team')
      await prepareTransfers(current)
      if (id !== generation.current) return
      const base = '/api/v2/spaces/' + scope.space + '/projects/' + scope.project + '/'
      const { revision } = await read(base + 'trust')
      const fields = {
        expectedRevision: revision,
        network: 'testnet',
        role: 'musician',
        publicKey: session.publicKey,
        payout,
        part: String(form.get('part')).trim(),
        purpose: String(form.get('purpose')),
      }
      const challenge = await read(base + 'challenges', { ...fields, operationId: crypto.randomUUID() })
      const { statement, nonce, expires, issuer = statement.issuer } = challenge
      const expected = {
        ...fields,
        ...scope,
        id: challenge.id,
        subject: principal,
        nonce,
        expires,
        issuer,
        epoch: TESTNET_IDENTITY.epoch,
      }
      const end = Date.parse(expires)
      if (
        !Number.isSafeInteger(revision) ||
        !/^[a-f0-9]{64}$/.test(nonce) ||
        !/^[a-f0-9-]{36}$/.test(challenge.id) ||
        !Number.isFinite(end) ||
        end > Date.now() + 300000 ||
        !provisionedRoots().some((root) => root.issuer === issuer) ||
        canonical(statement) !== canonical(expected)
      )
        throw Error('Enrollment details differ. Check your project and verification authority.')
      function check() {
        if (id !== generation.current || end <= Date.now())
          throw Error('Challenge expired or wallet changed. Start again.')
      }
      check()
      report('Confirm your wallet in the extension. This sends no payment.')
      const payoutProof = await current.provePayout(new TextDecoder().decode(proofBytes('payout', statement)))
      check()
      const keyProof = payoutProof
      const result = await read(base + 'bindings', {
        expectedRevision: revision,
        operationId: crypto.randomUUID(),
        challengeId: challenge.id,
        subjectProof: challenge.subjectProof,
        keyProof,
        payoutProof,
        payoutFormat: 'sep53',
      })
      if (id !== generation.current) return
      if (result.status === 'verified') {
        setVerified(true)
        if (id === generation.current) report('Wallet verified. Look for the producer’s request in Inbox.')
        return
      }
      if (result.status !== 'pending') throw Error('Check enrollment status with your reviewer.')
      if (id === generation.current)
        report('Ownership proven. Waiting for independent review.')
    } catch (error) {
      if (id === generation.current)
        report(
          error instanceof Error && error.message.includes('Wallet')
            ? 'Wallet approval declined or changed. Reconnect and start again.'
            : error instanceof Error
              ? error.message
              : 'Check your account and project access before retrying.',
        )
    } finally {
      if (id === generation.current) setBusy(false)
    }
  }

  const connect = () => openModal({ autoClose: true })
  return <>
    {invited && <StudioHeading title={instrument ? 'You’ve been invited to play ' + instrument : 'You’ve been invited to play'}>
      <p>Join the roster with your Stellar wallet. You’ll review the recording, price and rights before approving any use of your music.</p>
    </StudioHeading>}
    <section className="fc-band fc-band-tight" id="signing-setup">
      <h2>{session ? 'Your Stellar wallet' : 'Connect your Stellar wallet'}</h2>
      <p className="room-note">Use this wallet to sign offers and receive test XLM. Test XLM has no cash value.</p>
      {session && <p className="sp-mono break-all my-3">{payout}</p>}
      {!session && <button type="button" className="fc-btn fc-btn-primary" onClick={connect}>
        Connect wallet
      </button>}
      {invited && scope && session && !verified && <form onSubmit={event => {
        event.preventDefault()
        void enroll(new FormData(event.currentTarget))
      }}>
        <fieldset className="fieldset-reset flex flex-col items-start gap-3" disabled={busy}>
          {part ? <input type="hidden" name="part" value={part} /> : (
            <label className="sp-field">Part on roster
              <input className="sp-input" name="part" required maxLength={100} />
            </label>
          )}
          <details>
            <summary className="sp-field-hint">Previously revoked access?</summary>
            <select aria-label="Enrollment" className="sp-select" name="purpose">
              <option value="enroll">First enrollment</option>
              <option value="replace">Replace a revoked wallet</option>
              <option value="renew">Renew a revoked wallet</option>
            </select>
          </details>
          <p className="sp-field-hint">First setup uses two wallet signatures for private files, then one to join the roster. Keep this wallet to reopen your files.</p>
          <button className="fc-btn fc-btn-primary" disabled={!principal}>Sign to join the roster</button>
        </fieldset>
      </form>}
      {invited && !scope && session && <button className="fc-btn fc-btn-secondary" onClick={() =>
        savePrivate('musician-public', {schema:'stemproof/musician-public/1',publicKey:session.publicKey,payout})}>
        Download public details for reviewer
      </button>}
      {status && <p role="status" className="room-note">{status}</p>}
      {invited && <nav className="project-shortcuts"><a href="#team">Open Inbox</a><a href="#contributor">Review a request or offer</a></nav>}
    </section>
    {!invited && <MusicianReview walletMode session={session} invitation={invitation} onOpenKey={connect} />}
  </>
}
