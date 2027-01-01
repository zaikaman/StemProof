import { reviewConfidential } from '../../../../packages/privateReview.ts'
// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import { Keypair, type PayoutWallet } from '@stemproof/stellar'
import * as confidential from '../../../../packages/stellar/src/confidential'
import * as marker from '../../../../packages/stellar/src/marker'
const { collectConfidential, payConfidential, receiptSlot } = confidential
import { findSettlementTxHash } from '../../../../packages/stellar/src/confidentialFixture.test-support'
import { complianceProfile, HISTORICAL_CONFIDENTIAL } from '../../../../packages/stellar/src/deployment'
import { privateLicense, type Permission } from '../../../../packages/stellar/src/permission'
import { ARRANGEMENT } from '../../../../packages/stellar/src/deployment'
import { ConfidentialCheckout } from './ConfidentialCheckout'
import { ConfidentialPayout } from '../dashboard/ConfidentialPayout'
import type { Listing } from './arrangement'
import { db as mixDb } from './mixRecovery'
import * as api from './api'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
const fixture = (name: string) => readFileSync('fixtures/confidential/' + name)
const receipt = fixture('zk-studio.conf')
const opening = fixture('zk-studio.spview')
const start = 20 + receipt.readUInt32BE(8)
const end = start + receipt.readUInt32BE(12)
const purchase = JSON.parse(receipt.subarray(20, start).toString())
const transfer = receipt.subarray(start, end)
const bundle = receipt.subarray(end)
const orderId: string = purchase.orderId
const payer: string = purchase.payer
const payee: string = purchase.items[0].payee
const tx = findSettlementTxHash(bundle, orderId, HISTORICAL_CONFIDENTIAL.networkPassphrase)
const slot = receiptSlot(orderId)
const historicalSlot = receiptSlot(orderId, HISTORICAL_CONFIDENTIAL)
const record = JSON.stringify({ hash: tx, transfer: transfer.toString('base64') })
const wallet = { account: payer, signContractTx: async () => { throw Error('Signing disabled in offline review') } } as unknown as PayoutWallet
const hash = () => randomBytes(32).toString('hex')
const file = (bytes: Uint8Array, name: string) => new File([new Uint8Array(bytes)], name)
function select(label: RegExp, data: File | undefined) {
  const input = screen.getByLabelText<HTMLInputElement>(label)
  const selection = new DataTransfer()
  if (data) selection.items.add(data)
  input.files = selection.files
  fireEvent.change(input)
}

afterEach(() => {
  cleanup()
  localStorage.removeItem(slot)
  localStorage.removeItem(historicalSlot)
  vi.restoreAllMocks()
})

it('recovers the exact certified receipt and refuses a different transaction or missing evidence', async () => {
  expect(JSON.parse(reviewConfidential(receipt))).toMatchObject({ tx, orderId, payer, payee })
  const recover = () => collectConfidential(purchase)
  await expect(recover()).rejects.toThrow('No saved')
  localStorage.setItem(historicalSlot, '{}')
  await expect(recover()).rejects.toThrow('Invalid saved')
  localStorage.setItem(historicalSlot, record)
  const network = vi.spyOn(globalThis, 'fetch')
  network.mockResolvedValueOnce(new Response(null, { status: 503 }))
  await expect(recover()).rejects.toThrow('register')
  network.mockResolvedValueOnce(Response.json({ state: 'waiting_archive' }))
  expect(await recover()).toBeUndefined()
  const available = () => network.mockResolvedValueOnce(Response.json({ state: 'available' }))
  available().mockResolvedValueOnce(new Response(null, { status: 404 }))
  await expect(recover()).rejects.toThrow('certificate')
  available().mockResolvedValueOnce(new Response(new Uint8Array(bundle)))
  expect(Buffer.from((await recover())!)).toEqual(receipt)
  localStorage.setItem(historicalSlot, record.replace(tx, hash()))
  available().mockResolvedValueOnce(new Response(new Uint8Array(bundle)))
  await expect(recover()).rejects.toThrow('does not match')
  expect(localStorage.getItem(historicalSlot)).not.toContain(opening.toString('base64'))
})

it('stops before signing on wallet, price, duplicate submission or collector errors', async () => {
  const pay = (w = wallet, price = '70000000') =>
    payConfidential(purchase, transfer, opening, price, w, () => undefined)
  await expect(pay({ ...wallet, account: payee })).rejects.toThrow('buyer')
  await expect(pay({ account: payer } as PayoutWallet)).rejects.toThrow('buyer')
  await expect(pay(wallet, '1')).rejects.toThrow('opening')
  localStorage.setItem(historicalSlot, record)
  await expect(pay()).rejects.toThrow('saved transaction')
  localStorage.removeItem(historicalSlot)
  const network = vi.spyOn(globalThis, 'fetch')
  for (const response of [new Response(null, { status: 500 }), Response.json({ ready: false })]) {
    network.mockResolvedValueOnce(response)
    await expect(pay()).rejects.toThrow('unavailable')
  }
  expect(localStorage.getItem(historicalSlot)).toBeNull()
})

function signedOffer(extra?: { floor?: string; useTime?: string }) {
  const signer = Keypair.random()
  const now = Math.floor(Date.now() / 1000)
  const proposal = {
    confidentialMode: true, transferId: orderId, flags: 3, price: '70000000',
    validFrom: String(now - 60), validUntil: String(now + 600), agreement: 'Campaign use only',
    ...extra,
  }
  const base = {
    ...ARRANGEMENT, payee: signer.publicKey(), musician: Buffer.from(signer.rawPublicKey()).toString('hex'),
    source: hash(), minPrice: proposal.price, allowedFlags: 3, useCode: 1, agreementDigest: hash(),
    validFrom: proposal.validFrom, validUntil: proposal.validUntil,
  }
  const row: Permission = {
    id: crypto.randomUUID(), buyer: payer, stemId: crypto.randomUUID(), campaignId: hash(), recipientId: hash(),
    salt: hash(), commitment: hash(), label: 'Campaign', proposal, response: proposal, status: 'accepted', signature: null,
  }
  const { digest } = privateLicense(base, row, payer, proposal)
  row.signature = Buffer.from(signer.signMessage(Buffer.from('StemProof: sign permission\n' + digest))).toString('hex')
  return { row, stem: { grant: base, id: row.stemId, title: row.label, artistName: base.payee,
      agreement: proposal.agreement, grantSignature: row.signature, channels: 2, frames: 48000 } satisfies Listing }
}

it('reopens checkout only after the signed payment expires with no order on chain', async () => {
  const { row, stem } = signedOffer()
  const maxTime = Math.floor(Date.now() / 1000) - 5
  localStorage.setItem(slot, JSON.stringify({ ...JSON.parse(record), payer, maxTime }))
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 409 })))
  vi.spyOn(marker, 'markerById').mockResolvedValueOnce({ state: 'unknown' })
    .mockResolvedValueOnce({ state: 'absent', closeTime: maxTime + 1 })
  render(<ConfidentialCheckout row={row} wallet={wallet} stem={stem} validateScope={() => undefined} />)
  fireEvent.click(screen.getByRole('button', { name: 'Check settlement' }))
  await screen.findByText(/Receipt blocked/)
  expect(localStorage.getItem(slot)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Check settlement' }))
  await screen.findByText(/expired without payment/)
  expect(localStorage.getItem(slot)).toBeNull()
  expect(screen.getByLabelText(/OpenZeppelin transfer/)).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /Accept and pay/ }).disabled).toBe(true)
})

it('clears stale transfer inputs, exports only the matching opening and checks scope before payment', async () => {
  const { row, stem } = signedOffer()
  const view = (check?: () => void) =>
    <ConfidentialCheckout row={row} wallet={wallet} stem={stem} validateScope={check} />
  const { rerender, container } = render(view())
  const submit = () => fireEvent.submit(container.querySelector('form')!)
  submit()
  await screen.findByText('Missing signed terms.')
  rerender(view(() => undefined))
  submit()
  await screen.findByText(/Select the transfer and opening/)
  select(/OpenZeppelin transfer/, file(transfer, 'transfer.xdr'))
  select(/Auditor view key/, file(opening.subarray(1), 'short.spview'))
  await screen.findByText(/proof and view key do not match/)
  select(/Auditor view key/, file(fixture('studio.spview'), 'wrong.spview'))
  await screen.findByText(/proof and view key do not match/)
  select(/Auditor view key/, file(opening, 'opening.spview'))
  await screen.findByText('Commitment matches 7 XLM')
  fireEvent.click(screen.getByRole('button', { name: 'Export auditor view key' }))
  fireEvent.click(await screen.findByText('Copy key'))
  await screen.findByText(/Copied\./)
  expect(await navigator.clipboard.readText()).toBe(opening.toString('base64'))
  fireEvent.click(screen.getByText('Clear copied key'))
  await screen.findByText(/no longer on the clipboard/)
  expect(await navigator.clipboard.readText()).toBe('')
  const download = vi.spyOn(api, 'download').mockImplementation(() => undefined)
  fireEvent.click(screen.getByText('Download .spview'))
  expect(Buffer.from(download.mock.calls[0]![1] as Uint8Array)).toEqual(opening)
  await waitFor(async () => {
    expect((await mixDb.orderRefs.get(orderId))?.viewKeyRef).toBe(`${orderId}.spview`)
  })
  rerender(view(() => { throw Error('Wrong brief') }))
  submit()
  await screen.findByText('Wrong brief')
  select(/Auditor view key/, undefined)
  expect(screen.queryByText(/Commitment matches/)).toBeNull()
})

it('resumes from a saved transaction without asking the wallet to sign twice', async () => {
  const { row, stem } = signedOffer()
  localStorage.setItem(slot, record)
  render(<ConfidentialCheckout row={row} wallet={wallet} stem={stem} validateScope={() => undefined} />)
  expect(screen.queryByLabelText(/OpenZeppelin transfer/)).toBeNull()
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ state: 'waiting_archive' }))
  fireEvent.click(screen.getByText('Check settlement'))
  await screen.findByText(/next archive checkpoint/)
  expect(localStorage.getItem(slot)).toBe(record)

  // Once a non-brief receipt settles, downloading it saves a .conf file.
  const dlSpy = vi.spyOn(api, 'download').mockImplementation(() => undefined)
  vi.spyOn(confidential, 'collectConfidential').mockResolvedValueOnce(receipt)
  fireEvent.click(screen.getByText('Check settlement'))
  fireEvent.click(await screen.findByRole('button', { name: 'Download settlement receipt' }))
  expect(dlSpy).toHaveBeenCalledWith(orderId + '.conf', receipt)
})

it('surfaces HTTP status and error details when private proof upload fails', async () => {
  const now = Math.floor(Date.now() / 1000)
  const { row: complianceRow, stem } = signedOffer({
    floor: '70000000',
    useTime: String(now),
  })
  const complianceSlot = receiptSlot(orderId, complianceProfile)
  localStorage.setItem(complianceSlot, record)
  const authorize = vi.spyOn(api, 'authorize').mockResolvedValue({ nonceId: crypto.randomUUID(), signature: hash() })
  const complianceReceipt = readFileSync('fixtures/compliance/checkout.stpf')
  vi.spyOn(confidential, 'collectConfidential').mockResolvedValueOnce(complianceReceipt)
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Unverified order' }), {
        status: 422,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Rate limited.' }), {
        status: 429,
        headers: { 'Content-Type': 'APPLICATION/JSON' },
      }),
    )
    .mockResolvedValueOnce(
      new Response('Payload Too Large', {
        status: 413,
        headers: { 'Content-Type': 'text/plain' },
      }),
    )
    .mockResolvedValueOnce(
      new Response('<html><body>Bad Gateway</body></html>', {
        status: 502,
        statusText: 'Bad Gateway',
        headers: { 'Content-Type': 'text/html' },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      new Response('{not-json', {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    .mockResolvedValueOnce(Response.json({ orderId, vkHash: '0'.repeat(64) }))

  try {
    render(<ConfidentialCheckout row={complianceRow} wallet={wallet} stem={stem} validateScope={() => undefined} />)
    fireEvent.click(screen.getByText('Check settlement'))
    const trigger = await screen.findByRole('button', { name: 'Redacted compliance export' })
    fireEvent.click(trigger)

    const saveBtn = await screen.findByRole('button', { name: 'Save proof privately' })
    fireEvent.click(saveBtn)
    await screen.findByText('Proof upload failed (HTTP 422): Unverified order. Download the redacted file or retry.')

    fireEvent.click(saveBtn)
    await screen.findByText('Proof upload failed (HTTP 429): Rate limited. Download the redacted file or retry.')

    fireEvent.click(saveBtn)
    await screen.findByText('Proof upload failed (HTTP 413): Payload Too Large. Download the redacted file or retry.')

    fireEvent.click(saveBtn)
    await screen.findByText('Proof upload failed (HTTP 502 Bad Gateway). Download the redacted file or retry.')

    fireEvent.click(saveBtn)
    await screen.findByText('Proof upload failed (HTTP 503). Download the redacted file or retry.')

    fireEvent.click(saveBtn)
    await screen.findByText('Proof upload failed (HTTP 500). Download the redacted file or retry.')

    fireEvent.click(saveBtn)
    await screen.findByText('Proof saved privately for this order.')
    await waitFor(async () => {
      expect((await mixDb.orderRefs.get(orderId))?.zkProofRef).toBe(`/api/v4/orders/${orderId}/zk-proof`)
    })

    expect(authorize).toHaveBeenCalledTimes(7)
    expect(fetchSpy).toHaveBeenCalledTimes(7)
  } finally {
    localStorage.removeItem(complianceSlot)
  }
})

it('wraps one certified opening, rejects incorrect passphrases and redacts a closed payout', async () => {
  // Isolate the UI at the transport boundary. The signing service has separate nonce and ownership tests.
  const authorize = vi.spyOn(api, 'authorize').mockRejectedValue(new Error('Wallet declined'))
  const request = vi.spyOn(api, 'request')
  const downloaded: Uint8Array[] = []
  vi.spyOn(api, 'download').mockImplementation((_name, data) => downloaded.push(new Uint8Array(data as Uint8Array)))
  const mount = async (account: string) => {
    const { container } = render(<ConfidentialPayout wallet={{ ...wallet, account }} />)
    fireEvent.click(screen.getByText('Confidential payments'))
    select(/Settlement receipt/, file(receipt, 'receipt.conf'))
    await screen.findByText(/Amount redacted/)
    return container
  }
  const password = hash()
  function submit(container: HTMLElement, passphrase: string, key?: Uint8Array) {
    const form = container.querySelector('form')!
    fireEvent.change(screen.getByLabelText(/Delivery passphrase/), { target: { value: passphrase } })
    if (key) select(/Auditor view key/, file(key, 'payment.spview'))
    fireEvent.submit(form)
  }
  const buyer = await mount(payer)
  submit(buyer, password)
  await screen.findByText(/76-byte/)
  submit(buyer, password, fixture('studio.spview'))
  await screen.findByText(/does not match the settlement/)
  submit(buyer, password, opening)
  await screen.findByText('Wallet declined')
  expect(request).not.toHaveBeenCalled()
  authorize.mockResolvedValue({ nonceId: crypto.randomUUID(), signature: hash() })
  request.mockResolvedValueOnce({})
  submit(buyer, password, opening)
  await screen.findByText(/Encrypted key saved/)
  await waitFor(async () => {
    expect((await mixDb.orderRefs.get(orderId))?.viewKeyRef).toBe(`/api/v4/deliveries/${orderId}/view-key`)
  })
  const delivery = JSON.parse(new TextDecoder().decode(request.mock.calls[0]![1] as Uint8Array))
  expect(delivery.ciphertext).toHaveLength(160)
  expect(delivery.ciphertext).not.toContain(opening.toString('base64'))
  fireEvent.click(screen.getByText('Hide amount'))
  expect(screen.getByText(/Amount redacted/)).toBeTruthy()
  cleanup()
  const musician = await mount(payee)
  request.mockResolvedValue({ ...delivery, orderId })
  submit(musician, hash())
  await screen.findByText(/Check the passphrase/)
  expect(downloaded).toHaveLength(0)
  submit(musician, password)
  await screen.findByText(/verified and downloaded/)
  expect(Buffer.from(downloaded[0]!)).toEqual(opening)
  fireEvent.click(screen.getByText('Confidential payments'))
  await waitFor(() => expect(screen.getByText(/Amount redacted/)).toBeTruthy())
  select(/Settlement receipt/, file(opening, 'invalid.conf'))
  await screen.findByText(/Choose a verified/)
  select(/Settlement receipt/, undefined)
  expect(screen.queryByText('Hide amount')).toBeNull()
}, 15000)
