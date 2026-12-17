import 'fake-indexeddb/auto'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { CheckoutError, describeWalletNetwork, type WalletOption } from '@stemproof/stellar'
import {
  extractNetworkMismatch,
  NetworkSwitchGuide,
  WalletOptionRow,
} from './WalletContext'

const publicNetwork = describeWalletNetwork('PUBLIC', 'Public Global Stellar Network ; September 2015')
const testnetNetwork = describeWalletNetwork('TESTNET', 'Test SDF Network ; September 2015')

const sampleOptions: WalletOption[] = [
  {
    id: 'varial',
    name: 'Freighter / Varial',
    summary: 'Browser extension. Checks Testnet network automatically; supports checkout and payout proofs.',
    url: 'https://www.freighter.app/',
    available: true,
    supportsMessageSign: true,
    supportsNetworkCheck: true,
    recommended: true,
    network: publicNetwork,
  },
  {
    id: 'xbull',
    name: 'xBull',
    summary: 'Browser extension and web wallet. Supports checkout and payout proofs.',
    url: 'https://xbull.app/',
    available: true,
    supportsMessageSign: true,
    supportsNetworkCheck: false,
    network: null,
  },
  {
    id: 'lobstr',
    name: 'LOBSTR',
    summary: 'Signer extension for Stellar. Supports checkout and payout proofs.',
    url: 'https://lobstr.co/',
    available: false,
    supportsMessageSign: true,
    supportsNetworkCheck: false,
    network: null,
  },
]

test('extractNetworkMismatch extracts non-Testnet CheckoutError details and ignores others', () => {
  const wrongNetwork = new CheckoutError('WalletChanged', { network: publicNetwork })
  expect(extractNetworkMismatch(wrongNetwork, 'varial', sampleOptions)).toEqual({
    walletId: 'varial',
    walletName: 'Freighter / Varial',
    network: publicNetwork,
  })

  const alreadyTestnet = new CheckoutError('WalletChanged', { network: testnetNetwork })
  expect(extractNetworkMismatch(alreadyTestnet, 'varial', sampleOptions)).toBeNull()
  expect(extractNetworkMismatch(new CheckoutError('WalletChanged'), 'varial', sampleOptions)).toBeNull()
  expect(extractNetworkMismatch(new CheckoutError('WalletRefused'), 'varial', sampleOptions)).toBeNull()
  expect(extractNetworkMismatch('error', 'varial', sampleOptions)).toBeNull()
})

test('NetworkSwitchGuide renders current network, 3-step extension instructions, live check, and alternate wallet', () => {
  const html = renderToStaticMarkup(
    <NetworkSwitchGuide
      mismatch={{
        walletId: 'varial',
        walletName: 'Freighter / Varial',
        network: publicNetwork,
      }}
      busy={false}
      checking={false}
      alternateWallet={sampleOptions[1] ?? null}
      onCheckAndConnect={() => {}}
      onUseAlternate={() => {}}
    />,
  )

  expect(html).toContain('Current: Mainnet (Public)')
  expect(html).toContain('Required: Stellar Testnet')
  expect(html).toContain('Freighter / Varial')
  expect(html).toContain('Settings')
  expect(html).toContain('Network')
  expect(html).toContain('Test Net')
  expect(html).toContain('Waiting for Stellar Testnet in Freighter / Varial')
  expect(html).toContain('Check network &amp; connect')
  expect(html).toContain('Connect xBull instead')
})

test('WalletOptionRow surfaces wrong-network Switch to Testnet and Testnet-ready states', () => {
  const mainnetHtml = renderToStaticMarkup(
    <WalletOptionRow
      option={sampleOptions[0]!}
      busy={false}
      connecting={false}
      onConnect={() => {}}
      onSwitchToTestnet={() => {}}
    />,
  )
  expect(mainnetHtml).toContain('Freighter / Varial')
  expect(mainnetHtml).toContain('Switch to Testnet')
  expect(mainnetHtml).not.toContain('>Connect<')

  const testnetHtml = renderToStaticMarkup(
    <WalletOptionRow
      option={{
        ...sampleOptions[0]!,
        network: testnetNetwork,
      }}
      busy={false}
      connecting={false}
      onConnect={() => {}}
      onSwitchToTestnet={() => {}}
    />,
  )
  expect(testnetHtml).not.toContain('Switch to Testnet')
  expect(testnetHtml).toContain('Freighter / Varial')
  expect(testnetHtml).not.toContain('Install')

  const missingHtml = renderToStaticMarkup(
    <WalletOptionRow
      option={sampleOptions[2]!}
      busy={false}
      connecting={false}
      onConnect={() => {}}
      onSwitchToTestnet={() => {}}
    />,
  )
  expect(missingHtml).toContain('Install LOBSTR')
  expect(missingHtml).toContain('Install')
  expect(missingHtml).toContain('href="https://lobstr.co/"')
})
