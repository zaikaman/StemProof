import { useEffect, useState } from 'react'
import { canonical, provisionedRoots, type Scope } from '@stemproof/ui'
import { TESTNET_IDENTITY } from '../../../../packages/stellar/src/identity'
import { principal } from '../orders/db'
import { useWallet } from '../wallet/WalletContext'
import { StrKey } from '@stemproof/stellar'
import { proofBytes } from '@stemproof/ui'
import { hex } from '../keys/keyfile'


export function EditorEnrollment({ scope, refresh }: { scope: Scope; refresh: () => void }) {
  const { wallet, openModal } = useWallet()
  const [needed, show] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const base = '/api/v2/spaces/' + scope.space + '/projects/' + scope.project + '/'
  async function request(action: string, body?: object) {
    const r = await fetch(base + action, {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
      ...(body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, operationId: crypto.randomUUID() }),
      }),
    })
    if (!r.ok) throw Error()
    return r.json()
  }
  useEffect(() => {
    let active = true
    void request('trust')
      .then((info) => {
        if (active)
          show(
            info.automatic &&
              info.available &&
              info.producer &&
              !info.bindings.length &&
              !info.history.length,
          )
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [base])
  if (!needed) return null
  async function register() {
    if (!wallet) return openModal({ autoClose: true })
    if (!principal) return
    wait(true)
    fail('')
    try {
      const {prepareTransfers} = await import('../Team')
      await prepareTransfers(wallet)
      const { revision } = await request('trust')
      const fields = {
        expectedRevision: revision,
        network: 'testnet',
        purpose: 'enroll',
        role: 'editor',
        part: 'Editor',
        payout: null,
        publicKey: hex(StrKey.decodeEd25519PublicKey(wallet.account)),
      }
      const { statement, id, expires, nonce, subjectProof } = await request('challenges', fields)
      const end = Date.parse(expires)
      if (
        !Number.isSafeInteger(revision) ||
        !Number.isFinite(end) ||
        end <= Date.now() ||
        end > Date.now() + 300000 ||
        !/^[a-f0-9]{64}$/.test(nonce) ||
        !/^[a-f0-9-]{36}$/.test(id) ||
        !provisionedRoots().some((root) => root.issuer === statement.issuer) ||
        canonical(statement) !==
          canonical({
            ...fields,
            ...scope,
            id,
            subject: principal,
            nonce,
            expires,
            issuer: statement.issuer,
            epoch: TESTNET_IDENTITY.epoch,
          })
      )
        throw Error()
      await request('bindings', {
        expectedRevision: revision,
        challengeId: id,
        subjectProof,
        keyProof: await wallet.proveEditor(new TextDecoder().decode(proofBytes('key', statement))),
        payoutFormat: 'sep53',
        payoutProof: null,
      })
      show(false)
      refresh()
    } catch {
      fail('Could not verify the editor wallet. Check your project and account, then try again.')
    } finally {
      wait(false)
    }
  }
  return (
    <section className="my-4">
      <h3>Who signs the final mix?</h3>
      <p className="room-note">
        Use the same Stellar wallet to register and sign the finished WAV. First setup asks for two signatures to protect private files.
      </p>
      <button
        className="fc-btn fc-btn-primary mt-3"
        disabled={busy}
        onClick={() => void register()}
      >
        {wallet ? 'Sign as editor' : 'Connect wallet'}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
