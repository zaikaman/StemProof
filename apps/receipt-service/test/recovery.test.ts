import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { reconstruct } from '@stemproof/stellar/reconstruct'
import { capture } from '../src/capture.ts'
import { archive, successorCheckpoint } from '../src/archive.ts'
import { exnodeArgs } from '../src/exnode.ts'
import { recover } from '../src/recover.ts'

const fixture = (path: string) => JSON.parse(readFileSync(new URL('../../../fixtures/' + path, import.meta.url), 'utf8'))
const policy = fixture('trust/policy.json')
const profile = {
  profile: policy.epoch, network: 'testnet' as const, rpc: 'https://rpc.invalid',
  checkout: policy.checkout, nativeSac: policy.nativeSac, passphrase: policy.networkPassphrase,
  archive: 'https://archive.invalid', exnode: '/unavailable',
}
const signal = new AbortController().signal
const response = (body: unknown) => new Response(JSON.stringify(body))
const rpc = (result: unknown) => response({ jsonrpc: '2.0', id: 1, result })

describe.each(['a','b'])('historical capture %s', slot => {
  const saved = fixture('receipts/' + slot + '/capture.json')
  const proof = fixture('receipts/' + slot + '/proof.json')
  const { hash: txHash, ledger, fee: feeStroops, resultXdr, resultMetaXdr, envelopeXdr } = saved
  const record = { txHash, ledger, feeStroops, resultXdr, resultMetaXdr, envelopeXdr }
  const claim = { kind: 'transaction', tx_hash: txHash }
  const archived = { ...proof, claims: [claim] }
  const raw = JSON.stringify(archived)
  it('rebuilds the exact single invocation from committed v4 events after RPC expiration', () => {
    expect(JSON.parse(reconstruct(raw, record, profile.passphrase))).toEqual(proof)
    expect(JSON.parse(recover(raw, record, profile.passphrase))).toEqual(proof)
  })
  it('rejects changed ledger, network, operation, omitted events, and unsupported metadata', () => {
    for (const change of [
      { network: 'other' }, { transactions: null }, { next_transactions: null },
      { claims: [{ ...claim, op_index: 1 }] }, { claims: [claim, claim] },
      { claims: [{ ...claim, tx_hash: '0'.repeat(64) }] },
    ]) expect(() => reconstruct(JSON.stringify({ ...archived, ...change }), record, profile.passphrase)).toThrow()
    const meta = Buffer.from(resultMetaXdr, 'base64')
    const start = meta.indexOf(Buffer.from(proof.claims[0].events[0], 'base64'))
    expect(start).toBeGreaterThan(4)
    const missing = Buffer.from(meta)
    missing.writeUInt32BE(0, start - 4)
    meta.writeUInt32BE(3)
    for (const change of [
      { ledger: ledger + 1 }, { resultMetaXdr: null }, { resultMetaXdr: meta.toString('base64') },
      { resultMetaXdr: missing.toString('base64') }, { resultXdr: null },
    ]) expect(() => reconstruct(raw, { ...record, ...change }, profile.passphrase)).toThrow()
  })
  it('retains no unrelated transactions and distinguishes failed RPC results from absent hashes', async () => {
    const lookup = (result: unknown, checkout = profile.checkout) =>
      capture({ ...profile, checkout }, txHash, signal, async () => rpc(result))
    expect(await lookup(saved)).toEqual(record)
    expect(await lookup({ status: 'NOT_FOUND' })).toBeNull()
    await expect(lookup({ status: 'FAILED' })).rejects.toMatchObject({ reason: 'failed' })
    await expect(lookup(saved, profile.nativeSac)).rejects.toMatchObject({ reason: 'unrelated' })
    await expect(lookup({ ...saved, resultXdr: null })).rejects.toThrow()
    await expect(capture({ ...profile, passphrase: 'wrong' }, txHash, signal, async () => rpc(saved))).rejects.toThrow()
    await expect(capture(profile, '0'.repeat(64), signal, async () => rpc(saved))).rejects.toThrow()
  })
  it('waits for the successor checkpoint, respects throttling and handles archive-only fallback', async () => {
    expect(successorCheckpoint(62)).toBe(63)
    expect(successorCheckpoint(63)).toBe(127)
    const tip = successorCheckpoint(ledger)
    const run = vi.fn(async (): Promise<string | null> => raw)
    await expect(archive(profile, txHash, record, signal, async () => response({ currentLedger: tip - 64 }), run))
      .rejects.toMatchObject({ reason: 'checkpoint' })
    await expect(archive(profile, txHash, record, signal, async () => new Response(null,
      { status: 429, headers: { 'Retry-After': '180' } }), run))
      .rejects.toMatchObject({ reason: 'throttled', retryAfterSeconds: 180 })
    expect(run).not.toHaveBeenCalled()
    run.mockResolvedValueOnce(null)
    expect(JSON.parse(await archive(profile, txHash, record, signal, async () => response({ currentLedger: tip }), run))).toEqual(proof)
    expect(run).toHaveBeenCalledTimes(2)
    run.mockResolvedValueOnce(JSON.stringify(proof))
    expect(JSON.parse(await archive(profile, txHash, record, signal, async () => response({ currentLedger: tip }), run))).toEqual(proof)
    run.mockResolvedValueOnce(JSON.stringify({ ...proof, claims: [{ ...proof.claims[0], op_index: 1 }] }))
    await expect(archive(profile, txHash, record, signal, async () => response({ currentLedger: tip }), run)).rejects.toThrow()
  })
  it('uses fixed exnode arguments and refuses noncanonical references', () => {
    const prefix = ['bundle', '--network', 'testnet', '--rpc', profile.rpc, '--archive', profile.archive]
    expect(exnodeArgs(profile, txHash)).toEqual([...prefix, '--invocation', txHash + ':0', '--txset'])
    expect(exnodeArgs(profile, txHash, ledger)).toEqual([...prefix, '--ledger', String(ledger), '--tx', txHash, '--txset'])
    expect(() => exnodeArgs(profile, '--out=elsewhere')).toThrow()
    expect(() => exnodeArgs(profile, txHash, 0)).toThrow()
  })
})
