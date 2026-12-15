import { useEffect, useRef, useState } from 'react'
import { canonical, proofBytes, projectScope, provisionedRoots } from '@stemproof/ui'
import { connectWallet, type PayoutWallet } from '@stemproof/stellar'
import { TESTNET_IDENTITY } from '../../../../packages/stellar/src/identity'
import { principal } from '../orders/db'
import type { KeySession } from '../keys/session'
import { hex } from '../keys/keyfile'
import { useWallet } from '../wallet/WalletContext'
import { isLiveSite } from '../webOrigin'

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

export function PayoutConnection({
  session,
  payout,
  select,
  onAutomatic,
}: {
  onAutomatic?: (enabled:boolean)=>void
  session: KeySession | null
  payout: string
  select: (address: string) => void
}) {
  const scope = projectScope()
  const globalWallet = useWallet()
  const [part,assign]=useState('')
  useEffect(()=>{
    if(!scope || !principal)return
    let active=true
    void read('/api/v2/spaces/'+scope.space+'/projects/'+scope.project+'/trust').then(info=>{
      if(active) {
        onAutomatic?.(!!info.automatic)
        if(info.automatic && info.assignment)assign(info.assignment)
      }
    }).catch(()=>{})
    return ()=>{active=false}
  },[scope?.space,scope?.project,onAutomatic])
  const wallet = useRef<PayoutWallet | null>(null)
  const generation = useRef(0)
  const [funded, setFunded] = useState(false)
  const [status, report] = useState('')
  const [busy, setBusy] = useState(false)
  const activeWallet = wallet.current ?? globalWallet.wallet

  useEffect(() => {
    if (wallet.current || !globalWallet.wallet) return
    const next = globalWallet.wallet
    select(next.account)
    let alive = true
    void next.funded().then(
      (active) => {
        if (!alive) return
        setFunded(active)
        report(
          active
            ? next.walletName + ' · Funded Stellar testnet account'
            : next.walletName + ' · Fund the account on testnet, then reconnect.',
        )
      },
      () => {
        if (alive) report('Funding unknown. Check testnet availability and reconnect.')
      },
    )
    return () => {
      alive = false
    }
  }, [globalWallet.wallet, select])

  function disconnect() {
    generation.current++
    void wallet.current?.disconnect().catch(() => {})
    wallet.current = null
    setFunded(false)
    setBusy(false)
  }
  useEffect(() => disconnect, [])
  async function connect() {
    disconnect()
    const id = generation.current
    setBusy(true)
    report('Check the connection in Varial.')
    try {
      const next = await connectWallet(() => {
        if (id !== generation.current) return
        disconnect()
        report('Wallet changed. Select Stellar testnet and reconnect.')
      })
      if (id !== generation.current) return void next.disconnect().catch(() => {})
      wallet.current = next
      select(next.account)
      report('Stellar testnet connected. Checking account funding…')
      const active = await next.funded()
      if (id !== generation.current) return
      setFunded(active)
      report(
        active ? 'Stellar testnet · Funded account' : 'Stellar testnet · Fund the account, then reconnect.',
      )
    } catch {
      if (id === generation.current)
        report(
          wallet.current
            ? 'Funding unknown. Check testnet availability and reconnect.'
            : 'Connection declined or unavailable. Open Varial, select Stellar testnet and reconnect.',
        )
    } finally {
      if (id === generation.current) setBusy(false)
    }
  }
  async function enroll(form: FormData) {
    const current = activeWallet
    if (!scope || !principal || !session?.enroll || !funded || current?.account !== payout) return
    const id = generation.current
    setBusy(true)
    report('Checking enrollment with your workspace…')
    try {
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
      report('Approve the payout ownership message in Varial. No payment will be sent.')
      const payoutProof = await current.provePayout(new TextDecoder().decode(proofBytes('payout', statement)))
      check()
      const keyProof = hex(await session.enroll(statement))
      check()
      const result = await read(base + 'bindings', {
        expectedRevision: revision,
        operationId: crypto.randomUUID(),
        challengeId: challenge.id,
        subjectProof: challenge.subjectProof,
        keyProof,
        payoutProof,
        payoutFormat: 'sep53',
      })
      if (result.status === 'verified') {
        if (id === generation.current) report('Signing key and payout verified. Unlock again to approve a quote.')
        return
      }
      if (result.status !== 'pending') throw Error('Check enrollment status with your reviewer.')
      if (id === generation.current)
        report('Ownership proven. Waiting for independent review. Unlock again to sign a quote.')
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
  return (
    <div className="my-4 flex flex-col gap-3">
      <p className="sp-field-hint">
        Connect a Stellar wallet (Freighter / Varial, xBull, LOBSTR, or Hana) to check your testnet address.
        Connecting gives no permission to use your music.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="fc-btn fc-btn-secondary" disabled={busy} onClick={connect}>
          {wallet.current ? 'Reconnect Varial' : 'Connect Varial'}
        </button>
        {isLiveSite() && (
          <button
            type="button"
            className="fc-btn fc-btn-secondary"
            disabled={busy}
            onClick={() => globalWallet.openModal({ autoClose: true })}
          >
            {globalWallet.wallet ? 'Switch Stellar wallet' : 'Other Stellar wallets'}
          </button>
        )}
        {activeWallet && (
          <button
            type="button"
            className="sp-link-btn"
            onClick={() => {
              disconnect()
              if (globalWallet.wallet) void globalWallet.disconnect()
              report('Disconnected. Check the address before sharing it.')
            }}
          >
            Disconnect
          </button>
        )}
      </div>
      {funded && activeWallet?.account !== payout && (
        <p role="alert" className="sp-alert sp-alert-fail">
          Address differs from the wallet. Reconnect to enroll.
        </p>
      )}
      {scope && funded && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void enroll(new FormData(event.currentTarget))
          }}
        >
          <fieldset className="fieldset-reset flex flex-col items-start gap-3" disabled={busy}>
            <p className="room-note break-all">
              Confirm project {scope.project} and your public key before enrolling.
            </p>
            <label className="sp-field">
              Part on roster
              <input className="sp-input" key={part} defaultValue={part} readOnly={!!part} name="part" required maxLength={100} />
            </label>
            <label className="sp-field">
              Enrollment
              <select className="sp-select" name="purpose">
                <option value="enroll">First enrollment</option>
                <option value="replace">Replace a revoked key or payout</option>
                <option value="renew">Renew after revocation</option>
              </select>
            </label>
            <button
              className="fc-btn fc-btn-primary"
              disabled={!principal || !session || activeWallet?.account !== payout}
            >
              Sign enrollment and confirm wallet
            </button>
          </fieldset>
        </form>
      )}
      {!scope && (
        <p className="sp-field-hint">
          For managed enrollment, open your project from{' '}
          <a className="sp-link-btn" href="#team">
            Team
          </a>
          .
        </p>
      )}
      {status && (
        <p role="status" className="room-note m-0">
          {status}
        </p>
      )}
    </div>
  )
}
