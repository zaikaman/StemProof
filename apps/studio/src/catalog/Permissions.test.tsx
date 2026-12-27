// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { WalletProvider } from '../wallet/WalletContext'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RequestPermission, MusicianRequests } from './Permissions'

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(async (..._args: unknown[]) => ({ action: 'x', wallet: 'w', resource: 'r', signature: 's' })),
  requestWithMeta: vi.fn(),
  privateLicense: vi.fn(() => ({ digest: 'abc' })),
  pack: vi.fn(() => ({ recipe: new Uint8Array([1]), packed: new Uint8Array([2]) })),
  resolveCheckoutBrief: vi.fn((input: { campaignId?: string; recipientId?: string; label?: string }) => ({
    schema: 'stemproof/brief/1',
    campaignId: input.campaignId ?? 'c',
    recipientId: input.recipientId ?? 'r',
    label: input.label ?? 'Label',
    useCode: 1,
    useAt: '2000000000',
  })),
  applyPermission: vi.fn(),
}))

vi.mock('./api', () => ({
  authorize: mocks.authorize,
  requestWithMeta: mocks.requestWithMeta,
  enc: (v: unknown) => new TextEncoder().encode(JSON.stringify(v)),
  hex: (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''),
}))
vi.mock('../../../../packages/stellar/src/permission', () => ({
  privateLicense: mocks.privateLicense,
}))
vi.mock('./arrangement', () => ({
  editRights: [
    [4, 'Offset'],
    [8, 'Gain'],
    [16, 'Mute'],
    [32, 'Recut'],
    [64, 'Recut shorter editions'],
  ],
  requiredEdits: () => 3,
  applyPermission: (...args: unknown[]) => mocks.applyPermission(...args),
}))
vi.mock('../audio/arrange', () => ({ pack: mocks.pack }))
vi.mock('./brief', () => ({ resolveCheckoutBrief: mocks.resolveCheckoutBrief }))
vi.mock('@stemproof/generated/stemproof.js', () => ({
  arrangementInputs: () => JSON.stringify({ commitment: 'commitment' }),
}))

import { Keypair, type PayoutWallet } from '@stemproof/stellar'
import { channel, newDevice } from '../../../../packages/stellar/src/negotiation'
import { deviceKey, recipientKey } from './inboxKeys'

vi.mock('./inboxKeys', () => ({ deviceKey: vi.fn(), recipientKey: vi.fn() }))
const artist = Keypair.random()
const buyer = Keypair.random()
const enroll = (pair: Keypair) =>
  newDevice(pair.publicKey(), async (text) => Buffer.from(pair.signMessage(Buffer.from(text))).toString('hex'))
let chat: Awaited<ReturnType<typeof channel>>

const wallet = {
  account: buyer.publicKey(),
  signApproval: vi.fn(async () => 'signature'),
} as unknown as PayoutWallet & { signApproval: ReturnType<typeof vi.fn> }

const listing = {
  id: 'stem-1',
  title: 'Warm Drums',
  artistName: 'Mira',
  channels: 2,
  frames: 48000,
  active: true,
  grant: {
    minPrice: '10000000',
    allowedFlags: 3,
    validFrom: '1700000000',
    validUntil: '2100000000',
    networkId: 'test',
    checkout: 'checkout',
    nativeSac: 'native',
    musician: 'musician',
    source: 'source',
    payee: artist.publicKey(),
  },
  grantSignature: 'grant',
  agreement: 'Original agreement',
}

const proposal = {
  price: '10000000',
  flags: 3,
  validFrom: '1700000000',
  validUntil: '2000000000',
  agreement: 'License terms for the campaign.',
}

async function permission(id: string, status: 'pending' | 'accepted' | 'declined' | 'countered' | 'expired', response: typeof proposal | null = null) {
  const request = await chat.request({
    stemId: 'stem-1',
    campaignId: 'a'.repeat(64),
    recipientId: 'b'.repeat(64),
    label: 'Client / Campaign',
    salt: 'salt',
    commitment: 'commitment',
    proposal,
  })
  return {
    ...request,
    id,
    buyer: wallet.account,
    status,
    response: response && await chat.reply(id, request, response, 'abc', status === 'countered'),
    signature: response ? 'signature' : null,
  }
}

function bodyKind(call: unknown[]) {
  const bytes = call[1] as Uint8Array
  const wrapper = JSON.parse(new TextDecoder().decode(bytes)) as { payload: string }
  return JSON.parse(wrapper.payload) as { kind: string; offset?: number; stemId?: string; id?: string }
}

beforeEach(async () => {
  const [sender, receiver] = await Promise.all([enroll(buyer), enroll(artist)])
  vi.mocked(deviceKey).mockImplementation(async (w) =>
    w.account === buyer.publicKey() ? sender : receiver,
  )
  vi.mocked(recipientKey).mockResolvedValue(receiver.binding)
  chat = await channel(sender, buyer.publicKey(), artist.publicKey(), {
    buyerKey: sender.binding,
    artistKey: receiver.binding,
  })
  mocks.authorize.mockClear()
  mocks.requestWithMeta.mockReset()
  mocks.privateLicense.mockClear()
  mocks.pack.mockClear()
  mocks.resolveCheckoutBrief.mockClear()
  mocks.applyPermission.mockReset()
  wallet.signApproval.mockClear()
})

afterEach(cleanup)

describe('Permissions', () => {
  it('loads and paginates private requests, opens every status and replies or declines offers', async () => {
    const rows = [
      await permission('p1', 'pending'),
      await permission('p2', 'pending'),
      await permission('p3', 'declined'),
      await permission('p4', 'countered', { ...proposal, price: '9000000' }),
      await permission('p5', 'accepted', proposal),
    ]
    mocks.requestWithMeta.mockImplementation(async (_path: string, body: Uint8Array) => {
      const payload = bodyKind([null, body])
      if (payload.kind === 'license_inbox') {
        if (payload.offset === 20) return { data: [await permission('p6', 'expired')], totalCount: 21, hasMore: false }
        return { data: rows, totalCount: 21, hasMore: true }
      }
      if (payload.kind === 'license_reply') {
        const detail = payload as unknown as { id: string }
        return { data: { status: detail.id === 'p2' ? 'declined' : 'accepted' }, totalCount: null, hasMore: null }
      }
      return { data: {}, totalCount: null, hasMore: null }
    })
    render(<MusicianRequests wallet={{ ...wallet, account: artist.publicKey() }} rows={[listing as never]} />, { wrapper: WalletProvider })
    fireEvent.click(screen.getByRole('button', { name: 'Open private requests' }))
    await screen.findByText('21 requests')
    expect(screen.getByText(/Enable end-to-end encryption on this browser/)).toBeTruthy()
    expect(screen.getAllByText('Warm Drums')).toHaveLength(5)

    const details = [...document.querySelectorAll<HTMLDetailsElement>('details.perm-req')]
    expect(details).toHaveLength(5)
    for (const item of details) fireEvent.click(item.querySelector('summary')!)
    expect(screen.getAllByText('Requested terms').length).toBeGreaterThanOrEqual(5)
    expect(screen.getAllByText('Signed terms')).toHaveLength(2)
    expect(screen.getByText('Request declined.')).toBeTruthy()

    const pending = details[0]!
    const price = pending.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!
    fireEvent.change(price, { target: { value: '0' } })
    fireEvent.submit(pending.querySelector('form')!)
    await screen.findByRole('alert')
    expect(screen.getByRole('alert').textContent).toContain('Enter a positive Stellar payment amount.')

    fireEvent.change(price, { target: { value: '12.5' } })
    const ends = pending.querySelector<HTMLInputElement>('input[type="datetime-local"]:nth-of-type(1)')
    const inputs = pending.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')
    fireEvent.change(inputs[1]!, { target: { value: '2000-01-01T00:00:00' } })
    fireEvent.submit(pending.querySelector('form')!)
    await screen.findByText('Choose a future end time after the start.')
    expect(ends).toBeTruthy()

    fireEvent.change(inputs[1]!, { target: { value: '2030-01-01T00:00:00' } })
    fireEvent.click(pending.querySelector<HTMLInputElement>('input[type="checkbox"]')!)
    fireEvent.change(pending.querySelector('textarea')!, { target: { value: 'Updated license terms.' } })
    expect(screen.getByRole('button', { name: 'Sign counteroffer' })).toBeTruthy()
    fireEvent.submit(pending.querySelector('form')!)
    await waitFor(() => expect(mocks.requestWithMeta).toHaveBeenCalledWith('permissions', expect.any(Uint8Array), 'POST', '/api/v3/'))
    await waitFor(() => expect(screen.getAllByText('Signed terms').length).toBeGreaterThanOrEqual(3))
    expect(wallet.signApproval).toHaveBeenCalled()

    const declined = details[1]!
    fireEvent.click(declined.querySelector<HTMLButtonElement>('button.perm-decline')!)
    await waitFor(() =>
      expect(mocks.requestWithMeta.mock.calls.some((call) => bodyKind(call).kind === 'license_reply' && bodyKind(call).id === 'p2')).toBe(true),
    )

    fireEvent.click(screen.getByRole('button', { name: /Next/ }))
    await screen.findByText('expired')
    expect(mocks.requestWithMeta.mock.calls.some((call) => bodyKind(call).offset === 20)).toBe(true)
    expect(screen.getByText('21 requests')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Previous/ }))
    await waitFor(() => expect(document.querySelectorAll('details.perm-req')).toHaveLength(5))
  })

  it('shows empty and error states for requests', async () => {
    mocks.requestWithMeta
      .mockRejectedValueOnce(new Error('Service unavailable'))
      .mockResolvedValueOnce({ data: [], totalCount: 0, hasMore: false })
    render(<MusicianRequests wallet={{ ...wallet, account: artist.publicKey() }} rows={[]} />, { wrapper: WalletProvider })
    fireEvent.click(screen.getByRole('button', { name: 'Open private requests' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('alert').textContent).toContain('Service unavailable')
    fireEvent.click(screen.getByRole('button', { name: 'Open private requests' }))
    await screen.findByText('No requests on this page.')
    expect(screen.getByText('0 requests')).toBeTruthy()
  })

  it('requests private terms, applies signed replies and restores public terms', async () => {
    const apply = vi.fn()
    mocks.requestWithMeta.mockImplementation(async (_path: string, body: Uint8Array) => {
      const payload = bodyKind([null, body])
      if (payload.kind === 'license_inbox') {
        return { data: [await permission('r1', 'accepted', proposal)], totalCount: 1, hasMore: false }
      }
      if (payload.kind === 'license_request') return { data: {}, totalCount: null, hasMore: null }
      return { data: {}, totalCount: null, hasMore: null }
    })
    mocks.applyPermission.mockImplementation((_stem: unknown, row: unknown, _account: string, licensing: { brief?: { label: string } }) => ({
      signedTerms: { validUntil: '2100000000', initialRecipe: null, agreement: proposalsAgreement(row) },
      license: { ...licensing.brief, agreement: proposalsAgreement(row) },
    }))
    const session = { sources: [], tracks: [], clips: [] }
    const licensing = { brief: { schema: 'stemproof/brief/1', campaignId: 'a'.repeat(64), recipientId: 'b'.repeat(64), label: 'Client / Campaign', useCode: 1, useAt: '2000000000' } }
    const { rerender } = render(
      <RequestPermission
        wallet={wallet}
        stem={listing as never}
        session={session as never}
        index={0}
        licensing={licensing as never}
        apply={apply}
        applied={false}
        expanded={false}
      />,
      { wrapper: WalletProvider },
    )
    const details = document.querySelector('details.perm-inline-disclosure')!
    fireEvent.click(details.querySelector('summary')!)
    fireEvent.click(screen.getByRole('button', { name: 'Check replies' }))
    await screen.findByRole('button', { name: 'Apply signed permission' })
    fireEvent.click(screen.getByRole('button', { name: 'Apply signed permission' }))
    await waitFor(() => expect(apply).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' })))
    expect(mocks.applyPermission).toHaveBeenCalled()

    const form = screen.getByRole('button', { name: 'Send request' }).closest('form')!
    fireEvent.change(form.querySelector('textarea')!, { target: { value: 'Requested agreement.' } })
    fireEvent.submit(form)
    await screen.findByText('Request sent. Check replies here with the same wallet.')
    expect(mocks.resolveCheckoutBrief).toHaveBeenCalled()
    expect(mocks.privateLicense).toHaveBeenCalled()
    expect(mocks.requestWithMeta.mock.calls.some((call) => bodyKind(call).kind === 'license_request')).toBe(true)

    rerender(
      <RequestPermission
        wallet={wallet}
        stem={listing as never}
        session={session as never}
        index={0}
        licensing={licensing as never}
        apply={apply}
        applied
        expanded
      />,
    )
    expect(screen.getByText('Signed permission applied')).toBeTruthy()
    expect(screen.getByText('Active')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Restore public terms' }))
    expect(apply).toHaveBeenCalledWith()
  })

  it('blocks expired offers, locked arrangements and incomplete briefs', async () => {
    const apply = vi.fn()
    mocks.requestWithMeta.mockImplementation(async (_path: string, body: Uint8Array) => {
      const payload = bodyKind([null, body])
      if (payload.kind === 'license_inbox') return { data: [await permission('r1', 'accepted', proposal)], totalCount: 1, hasMore: false }
      return { data: {}, totalCount: null, hasMore: null }
    })
    const session = { sources: [], tracks: [], clips: [] }
    mocks.applyPermission.mockImplementationOnce(() => ({
      signedTerms: { validUntil: '1000000000', initialRecipe: null, agreement: 'terms' },
      license: { agreement: 'terms' },
    }))
    const { rerender } = render(
      <RequestPermission
        wallet={wallet}
        stem={listing as never}
        session={session as never}
        index={0}
        licensing={{ client: 'Client', campaign: 'Campaign', ids: { campaignId: 'a'.repeat(64), recipientId: 'b'.repeat(64) } } as never}
        apply={apply}
        applied={false}
        expanded
      />,
      { wrapper: WalletProvider },
    )
    fireEvent.click(screen.getByRole('button', { name: 'Check replies' }))
    await screen.findByRole('button', { name: 'Apply signed permission' })
    fireEvent.click(screen.getByRole('button', { name: 'Apply signed permission' }))
    await screen.findByText('This offer has expired.')
    expect(apply).not.toHaveBeenCalled()

    mocks.applyPermission.mockImplementationOnce(() => ({
      signedTerms: { validUntil: '2100000000', initialRecipe: 'other-commitment', agreement: 'terms' },
      license: { agreement: 'terms' },
    }))
    fireEvent.click(screen.getByRole('button', { name: 'Apply signed permission' }))
    await screen.findByText('This offer is locked to a different arrangement.')
    expect(apply).not.toHaveBeenCalled()

    rerender(
      <RequestPermission
        wallet={wallet}
        stem={listing as never}
        session={session as never}
        index={0}
        licensing={{ client: '', campaign: '', ids: { campaignId: 'a'.repeat(64), recipientId: 'b'.repeat(64) } } as never}
        apply={apply}
        applied={false}
        expanded
      />,
    )
    expect(screen.getByText('Enter the client and campaign or import a brief above.')).toBeTruthy()
    rerender(
      <RequestPermission
        wallet={wallet}
        stem={listing as never}
        session={session as never}
        index={0}
        licensing={{ client: 'Client', campaign: 'Campaign', ids: { campaignId: 'a'.repeat(64), recipientId: 'b'.repeat(64) } } as never}
        apply={apply}
        applied={false}
        expanded
      />,
    )
    const form = screen.getByRole('button', { name: 'Send request' }).closest('form')!
    fireEvent.change(form.querySelector('textarea')!, { target: { value: 'Fresh agreement.' } })
    mocks.requestWithMeta.mockRejectedValueOnce(new Error('Wallet refused'))
    fireEvent.submit(form)
    await screen.findByText('Wallet refused')
  })

  it('allows plaintext private offers for USDC listings and disables W-routed listings', () => {
    const usdcListing = {
      ...listing,
      grant: {
        ...listing.grant,
        minPrice: '25000000',
        asset: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
      },
    }
    const { rerender } = render(
      <RequestPermission
        wallet={wallet}
        stem={usdcListing as never}
        session={{ sources: [], tracks: [], clips: [] } as never}
        index={0}
        licensing={{ client: 'Client', campaign: 'Campaign', ids: { campaignId: 'a'.repeat(64), recipientId: 'b'.repeat(64) } } as never}
        apply={vi.fn()}
        applied={false}
        expanded
      />,
    )
    expect(screen.getByText(/2\.5 USDC/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Send request' })).toBeTruthy()
    expect(screen.getByLabelText<HTMLInputElement>('Encrypted ERC-7984').disabled).toBe(true)
    expect(screen.getByText(/Encrypted ERC-7984 requires an XLM listing/)).toBeTruthy()

    rerender(
      <RequestPermission
        wallet={wallet}
        stem={{ ...listing, grant: { ...listing.grant, minPrice: '25000000', payeeMuxId: '70001' } } as never}
        session={{ sources: [], tracks: [], clips: [] } as never}
        index={0}
        licensing={{ client: 'Client', campaign: 'Campaign', ids: { campaignId: 'a'.repeat(64), recipientId: 'b'.repeat(64) } } as never}
        apply={vi.fn()}
        applied={false}
        expanded
      />,
    )
    expect(screen.getByText(/2\.5 XLM/)).toBeTruthy()
    expect(screen.getByText(/Private offers require a direct musician G-address payout/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull()
  })
})

function proposalsAgreement(row: unknown) {
  return (row as { proposal: { agreement: string } }).proposal.agreement
}
