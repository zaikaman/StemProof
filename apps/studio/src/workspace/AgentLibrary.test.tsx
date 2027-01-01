// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { db } from '../orders/db'
import * as agentClient from '../supervisor/agentClient'
import * as arrange from '../audio/arrange'
import * as projects from '../timeline/projects'
import AgentLibrary from './AgentLibrary'

describe('AgentLibrary', () => {
  beforeEach(async () => {
    await db.agentMixes.clear()
    await db.projects.clear()
    await db.pendingPayments.clear()
    location.hash = ''
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows error banner on failure and allows refreshing', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(
      new Response(JSON.stringify({ stems: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    const onCount = vi.fn()
    render(<AgentLibrary wallet="GABC" fetcher={fetcher} onCount={onCount} />)
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(onCount).toHaveBeenCalledWith(0))
  })

  it('groups approved stems into a mix, opens in Studio, and downloads a WAV', async () => {
    const plan = {
      id: 'mix-1',
      wallet: 'GABC',
      smartAccount: 'CSMART',
      sources: ['src-1', 'src-2'],
      tracks: [{ name: 'Drums', gain: 1, mute: false, solo: false }, { name: 'Bass', gain: 1, mute: false, solo: false }],
      clips: [{ source: 0, track: 0, from: 0, start: 0, to: 48_000 }],
      created: Date.now(),
    }
    await db.agentMixes.put(plan as never)
    const stems = [
      {
        id: 'proc-1',
        smartAccount: 'CSMART',
        source: 'src-1',
        title: 'Drums',
        artist: 'Ada',
        frames: 48_000,
        price: '20000000',
        txHash: 'aa'.repeat(32),
        flags: 127,
        until: '9999999',
        state: 'approved',
      },
      {
        id: 'proc-1',
        smartAccount: 'CSMART',
        source: 'src-2',
        title: 'Bass',
        artist: 'Ben',
        frames: 48_000,
        price: '20000000',
        txHash: 'aa'.repeat(32),
        flags: 127,
        until: '9999999',
        state: 'approved',
      },
    ]
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith('/library')) {
        return new Response(JSON.stringify({ stems }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(new Blob(['RIFF']), { status: 200, headers: { 'Content-Type': 'audio/wav' } })
    })
    vi.spyOn(arrange, 'importRecording').mockImplementation(async (file) => ({
      id: file.name.startsWith('Drums') ? 'src-1' : 'src-2',
      name: file.name,
      frames: 48_000,
      channels: 2,
      rate: 48_000,
      bytes: new Uint8Array([1, 2, 3, 4]),
    }) as never)
    const writeSpy = vi.fn(async () => {})
    vi.spyOn(projects, 'projectWriter').mockReturnValue(writeSpy as never)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    render(<AgentLibrary wallet="GABC" fetcher={fetcher as never} onCount={vi.fn()} />)
    expect(await screen.findByText(/Supervisor mix/)).toBeTruthy()
    expect(screen.getByText('Verified')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Download Drums WAV' }))
    await waitFor(() => expect(clickSpy).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: 'Open in Studio' }))
    await waitFor(() => expect(writeSpy).toHaveBeenCalled())
    expect(location.hash).toMatch(/^#studio\?project=/)
  })

  it('renders blocked purchases and polls verifying receipts', async () => {
    let release!: () => void
    const verifySpy = vi.spyOn(agentClient, 'verifyProcurementReceipt').mockImplementation(
      () => new Promise((resolve) => { release = () => resolve({ state: 'approved' } as never) }),
    )
    const fetcher = vi.fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            stems: [
              {
                id: 'proc-v',
                smartAccount: 'CSMART',
                source: 'src-v',
                title: 'Keys',
                artist: 'Cy',
                frames: 48_000,
                price: '10000000',
                txHash: 'bb'.repeat(32),
                flags: 1,
                until: '9999999',
                state: 'verifying',
              },
              {
                id: 'proc-q',
                smartAccount: 'CSMART',
                source: 'src-q',
                title: 'Lead',
                artist: 'Di',
                frames: 48_000,
                price: '10000000',
                txHash: 'cc'.repeat(32),
                flags: 1,
                until: '9999999',
                state: 'quarantined',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValue(
        new Response(JSON.stringify({ stems: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      )

    render(<AgentLibrary wallet="GABC" fetcher={fetcher as never} onCount={vi.fn()} />)
    expect(await screen.findByText('Verifying receipt')).toBeTruthy()
    expect(screen.getByText('Needs review')).toBeTruthy()
    await waitFor(() => expect(verifySpy).toHaveBeenCalledWith('proc-v', expect.anything(), fetcher))
    release()
  })

  it('surfaces active unpaid checkouts with Cancel checkout and guards local recovery', async () => {
    const future = new Date(Date.now() + 500_000).toISOString()
    const checkout = {
      procurementId: '10094197-d9fd-4bd4-a8ef-8fa48600189d',
      smartAccount: 'CSMART',
      delegateId: 'del-1',
      stemId: 'Dew Point / Still Pool',
      asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
      assetSymbol: 'XLM',
      amountUnits: '55000000',
      sources: ['src-a', 'src-b'],
      expiresAt: future,
      createdAt: new Date().toISOString(),
    }
    const onCount = vi.fn()
    let canceled = false
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith('/decision')) {
        canceled = true
        return new Response(JSON.stringify({ state: 'refused', resolutionNote: 'Canceled unpaid checkout in Library' }), { status: 200 })
      }
      return new Response(
        JSON.stringify({ stems: [], pendingCheckouts: canceled ? [] : [checkout] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    // With local pendingPayments, cancel button is disabled and shows Recovery pending
    await db.pendingPayments.put({
      smartAccount: 'CSMART',
      wallet: 'GABC',
      orderId: 'ord-1',
      body: '{}',
      proof: { txHash: 'aa'.repeat(32), profile: 'v4', orderId: 'bb'.repeat(32) },
    })
    render(<AgentLibrary wallet="GABC" fetcher={fetcher as never} onCount={onCount} />)
    expect(await screen.findByText('Unpaid checkouts')).toBeTruthy()
    expect(screen.getByText('Recovery pending')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Cancel checkout' }) as HTMLButtonElement).disabled).toBe(true)
    expect(onCount).toHaveBeenCalledWith(1)

    // Without local recovery, canceling calls /decision and clears the section
    cleanup()
    await db.pendingPayments.clear()
    render(<AgentLibrary wallet="GABC" fetcher={fetcher as never} onCount={onCount} />)
    const cancelBtn = await screen.findByRole('button', { name: 'Cancel checkout' })
    expect((cancelBtn as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(cancelBtn)
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith(
      '/api/v4/agent-pay/procurements/10094197-d9fd-4bd4-a8ef-8fa48600189d/decision',
      expect.objectContaining({ method: 'POST' }),
    ))
    expect(await screen.findByText(/Recordings are unlocked for retry/i)).toBeTruthy()
  })
})
