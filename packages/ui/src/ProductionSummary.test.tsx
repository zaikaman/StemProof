// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ProductionSummary, summaryModel, type Production } from './ProductionSummary'

afterEach(() => cleanup())

const data: Production = {
  edition: 'edition/1',
  campaign: 'Campaign',
  network: 'testnet',
  master: 'Master',
  backup: 'backup.stpf',
  credits: [{ credit: 'Credit G' + 'A'.repeat(55), validFrom: 'not-a-date-invalid', validUntil: '1900000000', useCode: 1, edits: 0 }],
  checks: ['Check one'],
  transaction: 'tx-hash',
  source: 'source',
  producer: {
    ledger: null,
    payments: [
      { wallet: 'GAAA', stroops: '100' },
      { wallet: 'GBBB', stroops: '200' },
    ],
    agreements: [],
  },
}

describe('ProductionSummary', () => {
  it('models public and producer copies with fallback values', () => {
    const publicModel = summaryModel(data, false, false)
    expect(publicModel.audience).toBe('Client')
    expect(publicModel.transaction).toBeUndefined()
    expect(publicModel.credits).toEqual([
      expect.objectContaining({
        credit: 'Credit [wallet omitted]',
        fromUTC: 'Unknown',
        permittedEdits: 'None listed',
      }),
    ])
    const producerModel = summaryModel(data, true, false)
    expect(producerModel).toMatchObject({
      audience: 'Producer',
      transaction: 'tx-hash',
      ledger: 'Unknown',
      agreements: 'Unavailable or withheld',
      payments: data.producer?.payments,
    })
    const { producer: _producer, ...withoutProducer } = data
    expect(summaryModel(withoutProducer, false, true).transaction).toBe('tx-hash')
    expect(summaryModel({ ...withoutProducer, transaction: null }, false, true).transaction).toBe(
      'Unavailable',
    )
    expect(summaryModel({ ...data, credits: [] }, false, false).credits).toBe('Unavailable')
  })

  it('switches audience, toggles transaction and resets when collapsed', () => {
    render(<ProductionSummary data={data} />)
    const checkbox = screen.getByRole('checkbox')
    fireEvent.click(checkbox)
    expect((checkbox as HTMLInputElement).checked).toBe(true)
    expect(screen.getByText('transaction')).toBeTruthy()
    const select = screen.getByRole('combobox') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'Producer' } })
    expect(select.value).toBe('Producer')
    const details = document.querySelector('details')!
    details.open = false
    act(() => {
      fireEvent(details, new Event('toggle'))
    })
    expect(screen.getByRole('combobox')).toBeTruthy()

    // With no producer only the transaction checkbox exists.
    cleanup()
    const { producer: _producer, ...clientOnly } = data
    render(<ProductionSummary data={clientOnly} />)
    expect(screen.queryByRole('combobox')).toBeNull()
    fireEvent.click(screen.getByRole('checkbox'))
    expect(screen.getByText('transaction')).toBeTruthy()
  })
})
