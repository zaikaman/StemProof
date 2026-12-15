import { useEffect, useState } from 'react'
import { canonical, provisionedRoots, type Scope } from '@stemproof/ui'
import { TESTNET_IDENTITY } from '../../../../packages/stellar/src/identity'
import { principal } from '../orders/db'
import { KeyManager } from '../keys/KeyManager'
import { hex } from '../keys/keyfile'
import type { KeySession } from '../keys/session'

export function EditorEnrollment({ scope, refresh }: { scope: Scope; refresh: () => void }) {
  const [session, setSession] = useState<KeySession | null>(null)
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
    if (!session?.enroll || !principal || session.role !== 'editor') return
    wait(true)
    fail('')
    try {
      const { revision } = await request('trust')
      const fields = {
        expectedRevision: revision,
        network: 'testnet',
        purpose: 'enroll',
        role: 'editor',
        part: 'Editor',
        payout: null,
        publicKey: session.publicKey,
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
        keyProof: hex(await session.enroll(statement)),
        payoutProof: null,
      })
      session.lock()
      show(false)
      refresh()
    } catch {
      fail('Could not verify the editor key. Check your project and account, then try again.')
    } finally {
      wait(false)
    }
  }
  return (
    <section className="my-4">
      <h3>Who signs the final mix?</h3>
      <p className="room-note">
        Use your editor key to register for this project. Your key stays on this device.
      </p>
      <KeyManager editor onSession={setSession} />
      <button
        className="fc-btn fc-btn-primary mt-3"
        disabled={!session || busy}
        onClick={() => void register()}
      >
        Verify my editor key
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
