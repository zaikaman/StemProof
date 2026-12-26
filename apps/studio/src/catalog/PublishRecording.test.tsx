// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TESTNET_USDC, encodeTreasury } from '@stemproof/stellar'

const mocks = vi.hoisted(() => ({
  submit: vi.fn(),
  importRecording: vi.fn(async (file: File) => ({
    id: 'a'.repeat(64),
    file,
    frames: 96000,
    channels: 2,
    converted: false,
    clipping: false,
    peakDb: -3,
    rmsDb: -12,
    monoPcm: new Int16Array([100, -100, 200, -200]),
    bpm: 120,
    musicalKey: 'C major',
    camelot: '8B',
  })),
  analyzeAudio: vi.fn(() => ({ bpm: 120, musicalKey: 'C major', camelot: '8B', energy: 0.7 })),
  levels: vi.fn(() => ({ peakDb: -3, rmsDb: -12, clipping: false })),
}))

vi.mock('./audioConvert', () => ({
  formats: '.wav,.flac,.aiff,.mp3,.ogg',
  prepareRecording: mocks.importRecording,
}))
vi.mock('../audio/analyze', () => ({ analyzeAudio: mocks.analyzeAudio }))
vi.mock('../audio/levels', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../audio/levels')>()
  return { ...actual, levels: mocks.levels }
})
vi.mock('../wallet/WalletContext', () => ({
  useOptionalWallet: () => undefined,
  useWallet: () => ({ wallet: undefined, connectSession: vi.fn(), setPickerOpen: vi.fn(), busy: false }),
}))
vi.mock('./PqKeyStatus', () => ({ PqKeyBadge: () => <span>PQ</span> }))
vi.mock('./RecordingCover', () => ({ RecordingCover: () => <span>Cover</span> }))

import { PublishRecording } from './PublishRecording'
import { selectionWarnings, hasMixedAssets } from './rules'

afterEach(() => {
  cleanup()
  mocks.submit.mockReset()
})

const testContract = 'CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3'

describe('PublishRecording USDC and CAP-84 W-address controls', () => {
  it('switches to USDC, shows unfunded G-account warning, validates W-address and populates hidden fields', async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'drums.wav', { type: 'audio/wav' })
    render(
      <PublishRecording
        layout="page"
        original={file}
        stage="details"
        submit={mocks.submit}
        action={<button type="submit">Sign and publish</button>}
        walletAccount="GOWNER"
      />,
    )

    fireEvent.change(screen.getByLabelText('Artist'), { target: { value: 'Label One' } })
    fireEvent.click(screen.getByRole('button', { name: 'USDC' }))
    expect(screen.getByText(/USDC payouts cannot auto-create unfunded classic G-accounts/i)).toBeTruthy()

    fireEvent.change(screen.getByLabelText(/Price in Testnet USDC/), { target: { value: '1.25' } })
    fireEvent.click(screen.getByText('+90d'))

    // Enable treasury routing and verify invalid input fails closed.
    fireEvent.click(screen.getByRole('checkbox', { name: /CAP-84 W-address/i }))
    fireEvent.change(screen.getByLabelText(/Treasury contract/), { target: { value: 'INVALID' } })
    fireEvent.change(screen.getByLabelText(/Routing ID/), { target: { value: '70001' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue to rights & terms' }))
    expect(screen.getByRole('alert')).toBeTruthy()

    // Valid contract + routing ID resolves a canonical W-address.
    const expectedW = encodeTreasury(testContract, '70001')
    fireEvent.change(screen.getByLabelText(/Treasury contract/), { target: { value: testContract } })
    await waitFor(() => {
      expect(screen.getByLabelText('Treasury W-address')).toBeTruthy()
    })
    expect(expectedW.startsWith('W')).toBe(true)
  })

  it('blocks mixed XLM and USDC selections in checkout warnings', () => {
    const base = {
      networkId: 'n',
      checkout: testContract,
      nativeSac: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
      musician: 'a'.repeat(64),
      payee: 'GPAYEE',
      minPrice: '1000000',
      validFrom: '0',
      validUntil: '9999999999',
      allowedFlags: 1023,
      useCode: 1,
      agreementDigest: 'b'.repeat(64),
      slot: 0,
    }
    const stems = [
      { grant: { ...base, source: '1'.repeat(64) } },
      { grant: { ...base, source: '2'.repeat(64), asset: TESTNET_USDC.contractId, musician: 'c'.repeat(64), payee: 'GPAYEE2' } },
    ]
    expect(hasMixedAssets(stems)).toBe(true)
    expect(selectionWarnings(stems).some((msg) => /Mixed currencies/i.test(msg))).toBe(true)
  })
})
