// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const walletState = vi.hoisted(() => ({
  value: {
    wallet: { account: 'GBUYER1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ123456789012' },
    activeSmartAccount: null as null | { contractId: string; campaignLabel: string; spent: string; budgetCap: string; assetSymbol: 'XLM' | 'USDC' },
  },
}))

vi.mock('../wallet/WalletContext', () => ({
  useWallet: () => walletState.value,
}))

import { LicenseScreen } from './LicenseScreen'

afterEach(cleanup)

describe('LicenseScreen payer clarity', () => {
  it('shows the connected paying wallet and clarifies pinned campaign budgets are Supervisor-only', () => {
    walletState.value.activeSmartAccount = {
      contractId: 'CACCOUNT1234567890',
      campaignLabel: 'Autumn Launch',
      spent: '0',
      budgetCap: '100000000',
      assetSymbol: 'XLM',
    }
    render(
      <LicenseScreen stage="review" busy={false} back={vi.fn()}>
        <div>Review body</div>
      </LicenseScreen>,
    )
    expect(screen.getByRole('button', { name: 'Paying wallet' })).toBeTruthy()
    expect(screen.getByText('Campaign accounts fund delegated Supervisor purchases only.')).toBeTruthy()
  })

  it('shows only the paying wallet when no campaign budget is pinned', () => {
    walletState.value.activeSmartAccount = null
    render(
      <LicenseScreen stage="review" busy={false} back={vi.fn()}>
        <div>Review body</div>
      </LicenseScreen>,
    )
    expect(screen.getByRole('button', { name: 'Paying wallet' })).toBeTruthy()
    expect(screen.queryByText('Campaign accounts fund delegated Supervisor purchases only.')).toBeNull()
  })
})
