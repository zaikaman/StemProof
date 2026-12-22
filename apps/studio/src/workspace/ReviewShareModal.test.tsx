// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  versions: vi.fn(),
  audio: vi.fn(),
  createReviewLink: vi.fn(),
  listProducerReviews: vi.fn(),
  revokeReviewLink: vi.fn(),
  fetchReview: vi.fn(),
  clipboard: vi.fn(),
  close: vi.fn(),
  openProjects: vi.fn(),
  renderMix: vi.fn(),
  review: vi.fn(),
}))

vi.mock('./store', () => ({ versions: mocks.versions }))
vi.mock('./WorkspaceFile', () => ({
  WorkspaceFile: ({ onChange }: { onChange: (file?: File) => void }) => (
    <input
      type="file"
      aria-label="Private licensed WAV upload"
      onChange={(event) => onChange(event.target.files?.[0])}
    />
  ),
}))
vi.mock('./Activity', () => ({ Activity: () => <div>Review activity</div> }))
vi.mock('../catalog/api', () => ({
  audio: mocks.audio,
  createReviewLink: mocks.createReviewLink,
  enc: (value: unknown) => new TextEncoder().encode(JSON.stringify(value)),
  hex: (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''),
  listProducerReviews: mocks.listProducerReviews,
  revokeReviewLink: mocks.revokeReviewLink,
}))
vi.mock('../timeline/recipe', () => ({ encodeArrangement: () => new Uint8Array([1, 2]) }))
vi.mock('@stemproof/generated/stemproof.js', () => ({
  renderMix: mocks.renderMix,
  review: mocks.review,
}))
vi.mock('@stemproof/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stemproof/ui')>()
  return {
    ...actual,
    DeliveryStatus: () => <div>Delivery status</div>,
    SleevePrint: () => <div>Cover</div>,
    fetchReview: mocks.fetchReview,
  }
})

import { ReviewShareModal } from './ReviewShareModal'

const arrangement = { masterFrames: 480_000 } as never
const version = (id: string, versionNumber: number, label: string) => ({
  id,
  projectId: 'project-1',
  versionNumber,
  label,
  notes: '',
  createdAt: 1,
  clientName: '',
  campaignName: 'Campaign Name',
  validFrom: '',
  validUntil: '',
  recutsAllowed: false,
  brief: null,
  stemIds: ['stem-1', 'stem-2', 'stem-3'],
  arrangement,
})
const history = [version('v1', 1, 'Rough'), version('v2', 2, 'Final')]
const project = { id: 'project-1', title: 'Campaign Mix' } as never
const catalog = [0, 1, 2].map((slot) => ({
  id: 'stem-' + (slot + 1),
  grant: { slot },
  grantSignature: 'signature-' + slot,
  active: true,
})) as never
const wallet = { account: 'GPAYER' } as never
const orderBrief = { label: 'Campaign', campaignId: 'campaign', recipientId: 'recipient', useAt: '1800000000' }
const order = {
  account: 'GPAYER',
  campaignName: 'Campaign Name',
  proof: new Uint8Array([1]),
  attempt: { stage: 'confirmed' },
  stems: catalog,
  mix: arrangement,
  brief: orderBrief,
  digest: 'digest',
  txHash: 'abcdef1234567890',
  created: 1,
  expires: 1_900_000_000,
  setup: { policy: new TextEncoder().encode('policy'), validators: new TextEncoder().encode('validators') },
  order: { purchase: { orderId: 'order-1' } },
} as never
const remoteReview = {
  id: 'link-1',
  projectTitle: 'Campaign Mix',
  campaignLabel: 'Campaign',
  status: 'approved',
  expiresAt: '2030-01-01T00:00:00.000Z',
  revoked: false,
  versions: [
    { id: 'v1', versionNumber: 1, label: 'Rough', notes: '', durationSeconds: 10, previewHash: '00' },
    { id: 'v2', versionNumber: 2, label: 'Final', notes: '', durationSeconds: 10, previewHash: '00' },
  ],
  comments: [
    {
      id: 'comment-1',
      versionId: 'v1',
      timestampMs: 1500,
      authorName: 'Client',
      body: 'Trim the intro',
      createdAt: '2030-01-01T00:00:00.000Z',
      resolved: false,
    },
  ],
  commentCount: 1,
  decisions: [],
  decisionVersionId: 'v1',
  deliveryVersionId: 'v2',
  decisionAuthor: 'Client',
  decisionNote: 'Looks good',
  txHash: 'tx-1',
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    value: function (this: HTMLDialogElement) { this.open = true },
    configurable: true,
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    value: function (this: HTMLDialogElement) { this.open = false },
    configurable: true,
  })
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: mocks.clipboard }, configurable: true })
  mocks.versions.mockResolvedValue(history)
  mocks.audio.mockResolvedValue({ pcm: new Int16Array([1, 2]) })
  mocks.renderMix.mockReturnValue({ takePcm: () => new Int16Array([1, 2]) })
  mocks.review.mockReturnValue(JSON.stringify({
    report: { overall: 'pass', context: { orderDigest: 'digest' } },
    manifest: { edition: { recipe: '0102' } },
  }))
  mocks.createReviewLink.mockResolvedValue({
    id: 'link-1',
    token: 'token-1',
    expiresAt: '2030-01-01T00:00:00.000Z',
    previewAllowed: false,
  })
  mocks.fetchReview.mockResolvedValue(remoteReview)
  mocks.listProducerReviews.mockResolvedValue([remoteReview])
  mocks.revokeReviewLink.mockResolvedValue({ revoked: true })
  mocks.clipboard.mockResolvedValue(undefined)
})
afterEach(() => cleanup())

function renderModal() {
  return render(
    <ReviewShareModal
      project={project}
      catalog={catalog}
      wallet={wallet}
      orders={[order]}
      openProjects={mocks.openProjects}
      close={mocks.close}
    />,
  )
}

describe('ReviewShareModal', () => {
  it('reports a failed version history load', async () => {
    mocks.versions.mockRejectedValueOnce(new Error('storage failed'))
    renderModal()
    await screen.findByText('Could not read saved versions. Check browser storage.')
  })

  it('shares selected previews, copies the link, refreshes feedback and revokes', async () => {
    renderModal()
    await screen.findByText('V1 · Rough')
    fireEvent.change(screen.getByLabelText('Expires after'), { target: { value: '24' } })
    const create = screen.getByRole('button', { name: 'Create link' }) as HTMLButtonElement
    expect(create.disabled).toBe(false)
    fireEvent.click(create)
    await waitFor(() => expect(mocks.createReviewLink).toHaveBeenCalled())
    const shareInput = mocks.createReviewLink.mock.calls[0]![1]
    expect(shareInput).toMatchObject({
      projectTitle: 'Campaign Mix',
      campaignLabel: 'Campaign Name',
      expiresInHours: 24,
      previewAllowed: false,
    })
    expect(shareInput.versions).toHaveLength(2)
    expect(shareInput.delivery).toBeUndefined()

    const linkInput = await screen.findByLabelText('Private link') as HTMLInputElement
    expect(linkInput.value).toContain('#review/token-1')
    fireEvent.focus(linkInput)
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }))
    await screen.findByRole('button', { name: 'Copied' })
    expect(mocks.clipboard).toHaveBeenCalledWith(linkInput.value)

    fireEvent.click(screen.getByRole('button', { name: 'Refresh all links with wallet' }))
    await waitFor(() => expect(document.querySelector('.pw-feedback [role="alert"]')?.textContent).toContain('Approval mismatch'))
    expect(document.querySelector('.pw-feedback [role="alert"]')?.textContent).toContain('V2 · Final')
    expect(screen.getByText('Trim the intro')).toBeTruthy()
    expect(screen.getByText('Review activity')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Revoke link' }))
    await waitFor(() => expect(mocks.revokeReviewLink).toHaveBeenCalledWith(wallet, 'link-1'))
    await screen.findByText('V1 · Rough')

    const dialog = document.querySelector('dialog')!
    fireEvent(dialog, new Event('cancel', { bubbles: true, cancelable: true }))
    expect(mocks.close).toHaveBeenCalled()
  })

  it('shares a verified licensed delivery with the selected version', async () => {
    renderModal()
    await screen.findByText('V1 · Rough')
    const deliverySelect = screen.getByLabelText('Licensed delivery') as HTMLSelectElement
    const option = Array.from(deliverySelect.options).find((item) => item.textContent?.includes('V2'))!
    fireEvent.change(deliverySelect, { target: { value: option.value } })
    fireEvent.change(screen.getByLabelText('Private licensed WAV upload'), {
      target: { files: [new File([new Uint8Array([3, 4])], 'licensed.wav')] },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }))
    await waitFor(() => expect(mocks.createReviewLink).toHaveBeenCalled())
    const input = mocks.createReviewLink.mock.calls[0]![1]
    expect(input.delivery).toMatchObject({
      deliveryIndex: 0,
      orderId: 'order-1',
      orderDigest: 'digest',
      txHash: 'abcdef1234567890',
      briefJson: JSON.stringify(orderBrief),
    })
    expect(input.delivery.file).toBeInstanceOf(File)
    expect(input.versions[0]).toMatchObject({ versionNumber: 2, label: 'Final', recipeHex: '0102' })
  })
})
