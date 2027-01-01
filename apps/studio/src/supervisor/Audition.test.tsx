// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../timeline/ArrangementLane', () => ({
  Waveform: ({ source }: { source: { name: string } }) => <span data-testid="wave">{source.name}</span>,
}))

import { TESTNET_USDC } from '@stemproof/stellar'
import { Constraints, Lanes } from './Audition'
import { editRights } from '../catalog/arrangement'
import { RATE } from '../timeline/units'
import type { Session } from '../audio/arrange'
import type { Specs } from './selection'
import type { Listing } from '../catalog/arrangement'

afterEach(cleanup)

const emptySpecs: Specs = {
  seconds: null,
  reveal: null,
  cueInstrument: null,
  instruments: [],
  preferences: [],
  minBpm: null,
  maxBpm: null,
  key: null,
  maxXlm: null,
  edits: [],
}

function Harness({ retry, busy = false }: { retry: () => void; busy?: boolean }) {
  const [specs, setSpecs] = useState<Specs>(emptySpecs)
  const [date, setDate] = useState('2027-01-01T00:00')
  return (
    <Constraints
      specs={specs}
      date={date}
      set={setSpecs}
      setDate={setDate}
      retry={retry}
      busy={busy}
    />
  )
}

describe('Supervisor constraints and lanes', () => {
  it('edits every constraint field, date, checkboxes and retries', () => {
    const retry = vi.fn()
    let specs: Specs = { ...emptySpecs }
    let date = '2027-01-01T00:00'
    render(<Harness retry={retry} />)
    expect(screen.getByText(/30 s preview · Any tempo · No maximum/)).toBeTruthy()
    fireEvent.click(document.querySelector('summary')!)
    const fields: Array<[string, string | number]> = [
      ['Duration (s)', 42],
      ['Reveal (s)', 5],
      ['Reveal instrument', 'Drums'],
      ['Min BPM', 90],
      ['Max BPM', 130],
      ['Required key', 'C major'],
      ['Max price', '12.5'],
    ]
    for (const [label, value] of fields) fireEvent.change(screen.getByLabelText(label), { target: { value } })
    expect(screen.getByText(/42 s · 90–130 BPM · 12.5 max · Drums at 5 s/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'XLM' } })
    expect(screen.getByLabelText('Max test XLM')).toBeTruthy()
    expect(screen.getByText(/42 s · 90–130 BPM · 12.5 XLM max · Drums at 5 s/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'USDC' } })
    fireEvent.change(screen.getByLabelText('Max test USDC'), { target: { value: '0.5' } })
    expect(screen.getByText(/42 s · 90–130 BPM · 0.5 USDC max · Drums at 5 s/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: '' } })
    expect(screen.getByLabelText('Intended use (UTC)')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Required instruments'), { target: { value: 'drums,bass' } })
    fireEvent.change(screen.getByLabelText('Required instruments'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Preferences'), { target: { value: 'warm,cinematic' } })
    fireEvent.change(screen.getByLabelText('Preferences'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Duration (s)'), { target: { value: '' } })
    expect(screen.getByText(/30 s preview · 90–130 BPM/)).toBeTruthy()

    for (const [i, op] of ['trim', 'offset', 'gain', 'mute', 'recut', 'repeat', 'pan'].entries()) {
      const checkbox = screen.getByLabelText(editRights[i]![1]) as HTMLInputElement
      fireEvent.click(checkbox)
      expect(checkbox.checked).toBe(true)
      fireEvent.click(checkbox)
      expect(checkbox.checked).toBe(false)
      expect(op).toBeTruthy()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Check catalog again' }))
    expect(retry).toHaveBeenCalledOnce()
    expect(specs).toBeDefined()
    expect(date).toBeDefined()
  })

  it('shows partial, unbounded and busymeta copy', () => {
    render(
      <Constraints
        specs={{ ...emptySpecs, seconds: 15, minBpm: 100, reveal: 2 }}
        date=""
        set={() => {}}
        setDate={() => {}}
        retry={() => {}}
        busy
      />,
    )
    expect(screen.getByText(/15 s · 100–any BPM · No maximum · Reveal at 2 s/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Check catalog again' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

function listing(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    title: id === 'a' ? 'Drums' : 'Bass',
    artistName: 'Mira',
    tags: id === 'a' ? ['Pack: First'] : [],
    frames: 4 * RATE,
    channels: 1,
    bpm: 100,
    musicalKey: 'C major',
    active: true,
    grant: {
      networkId: 'n',
      checkout: 'c',
      nativeSac: 's',
      source: 's' + id,
      musician: 'm',
      payee: id === 'b' ? 'me' : 'other',
      minPrice: '20000000',
      validFrom: '1700000000',
      validUntil: '2100000000',
      allowedFlags: id === 'a' ? 1023 : 3,
      agreementDigest: 'd',
      slot: 0,
    },
    grantSignature: 'sig',
    agreement: 'terms',
    ...overrides,
  } as unknown as Listing
}

const session = {
  sources: [
    { id: 'a', name: 'Drums', channels: 1, frames: 4 * RATE, pcm: new Uint8Array(8), listing: listing('a') },
    { id: 'b', name: 'Bass', channels: 1, frames: 4 * RATE, pcm: new Uint8Array(8), listing: listing('b') },
  ],
  tracks: [
    { gain: 32767, pan: 0, mute: false },
    { gain: 32767, pan: 0, mute: false },
  ],
  clips: [
    { source: 0, track: 0, start: 0, from: 0, to: 2 * RATE },
    { source: 1, track: 1, start: 0, from: 0, to: 4 * RATE },
  ],
} as unknown as Session

describe('Supervisor Lanes', () => {
  it('renders tracks, scores, cost, restrictions and replace actions', () => {
    const replace = vi.fn()
    render(<Lanes session={session} account="me" replace={replace} busy={false} />)
    expect(screen.getByText(/Drums · Mira/)).toBeTruthy()
    expect(screen.getByText(/Bass · Mira/)).toBeTruthy()
    expect(screen.getAllByText(/0–4 s/).length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('100 BPM')).toHaveLength(2)
    expect(screen.getAllByText('C major')).toHaveLength(2)
    expect(screen.getByText('0 XLM')).toBeTruthy()
    expect(screen.getByText('2 XLM')).toBeTruthy()
    expect(screen.getAllByTestId('wave')).toHaveLength(2)
    expect(screen.getByText(/All listed edits allowed/)).toBeTruthy()
    expect(screen.getByText(/Restricted:/)).toBeTruthy()
    expect(screen.getByText(/Catalog metadata/)).toBeTruthy()
    expect(screen.getByText(/Common window ·/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Replace recording Bass/ }))
    expect(replace).toHaveBeenCalledWith(1)
  })

  it('handles missing metadata and invalid windows', () => {
    const weird = {
      ...session,
      sources: [
        {
          ...session.sources[0],
          listing: listing('a', {
            bpm: null,
            musicalKey: null,
            grant: { ...listing('a').grant, validFrom: 'bad', validUntil: 'bad' },
          }),
        },
      ],
      tracks: [session.tracks[0]],
      clips: [{ source: 0, track: 0, start: 0, from: 0, to: RATE }],
    } as unknown as Session
    render(<Lanes session={weird} account={undefined} replace={() => {}} busy />)
    expect(screen.getByText('Unknown BPM')).toBeTruthy()
    expect(screen.getByText('Unknown key')).toBeTruthy()
    expect(screen.getByText(/Unknown until Unknown/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /Replace recording Drums/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('displays USDC prices with USDC units instead of XLM', () => {
    const usdcSession = {
      ...session,
      sources: [
        {
          ...session.sources[0],
          listing: listing('a', {
            title: 'Quartz Pulse',
            artistName: 'Tessa',
            grant: {
              ...listing('a').grant,
              asset: TESTNET_USDC.contractId,
              minPrice: '1000000',
            },
          }),
        },
      ],
      tracks: [session.tracks[0]],
      clips: [{ source: 0, track: 0, start: 0, from: 0, to: 4 * RATE }],
    } as unknown as Session
    render(<Lanes session={usdcSession} account={undefined} replace={() => {}} busy={false} />)
    expect(screen.getByText('0.1 USDC')).toBeTruthy()
    expect(screen.queryByText(/XLM/)).toBeNull()
  })
})
