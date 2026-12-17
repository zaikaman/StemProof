import { expect, test, vi } from 'vitest'
import { Networks, Keypair } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import {
  connectWallet,
  describeWalletNetwork,
  detectWallets,
  fundTestnetAccount,
  readWalletNetwork,
} from './wallet.ts'
import { CheckoutError } from './errors.ts'
import { purchase } from '../../../fixtures/receipts/a/order.json'

const controls = vi.hoisted(()=>({
  init:vi.fn(), fetchAddress:vi.fn(), getAddress:vi.fn(), getNetwork:vi.fn(),
  signTransaction:vi.fn(), signMessage:vi.fn(), disconnect:vi.fn(),
  isAvailable:vi.fn(),
}))
vi.mock('@creit.tech/stellar-wallets-kit',()=>({
  StellarWalletsKit:controls, Networks:{TESTNET:'Test SDF Network ; September 2015'},
}))
vi.mock('@creit.tech/stellar-wallets-kit/modules/varial',()=>({
  VARIAL_ID:'varial',VarialModule:class {
    isAvailable = controls.isAvailable
    signMessage = controls.signMessage
    getNetwork = controls.getNetwork
    getAddress = controls.getAddress
  },
}))
vi.mock('@creit.tech/stellar-wallets-kit/modules/xbull',()=>({
  XBULL_ID:'xbull',xBullModule:class {
    isAvailable = async () => false
    signMessage = controls.signMessage
  },
}))
vi.mock('@creit.tech/stellar-wallets-kit/modules/lobstr',()=>({
  LOBSTR_ID:'lobstr',LobstrModule:class {
    isAvailable = async () => false
    signMessage = controls.signMessage
  },
}))
vi.mock('@creit.tech/stellar-wallets-kit/modules/hana',()=>({
  HANA_ID:'hana',HanaModule:class {
    isAvailable = async () => false
    signMessage = controls.signMessage
  },
}))
vi.mock('@creit.tech/stellar-wallets-kit/modules/albedo',()=>({
  ALBEDO_ID:'albedo',AlbedoModule:class {
    isAvailable = async () => true
  },
}))

test('only explicit connect requests wallet access, account and network changes discard late signatures',async()=>{
  const changed=vi.fn()
  const address = purchase.payer
  expect(controls.fetchAddress).not.toHaveBeenCalled()
  controls.fetchAddress.mockResolvedValue({address})
  controls.getAddress.mockResolvedValue({address})
  controls.getNetwork.mockResolvedValue({networkPassphrase:Networks.TESTNET})
  const wallet=await connectWallet(changed)
  expect(wallet.walletId).toBe('varial')
  expect(wallet.walletName).toBe('Freighter / Varial')
  expect(controls.fetchAddress).toHaveBeenCalledOnce()
  expect(controls.getAddress).toHaveBeenCalledWith({skipRequestAccess:true})
  controls.signMessage.mockRejectedValueOnce(Error('declined'))
  await expect(wallet.signApproval('publish stem','00'.repeat(32))).rejects.toThrow(/WalletRefused/)
  controls.getNetwork.mockResolvedValueOnce({networkPassphrase:Networks.PUBLIC})
  await expect(connectWallet(changed)).rejects.toThrow(/WalletChanged/)
  const restored = await connectWallet(changed)
  controls.signTransaction.mockRejectedValueOnce(Error('denied'))
  await expect(restored.sign('unsigned')).rejects.toThrow(/WalletRefused/)
  controls.signTransaction.mockImplementationOnce(()=>{
    controls.getNetwork.mockResolvedValue({networkPassphrase:Networks.PUBLIC})
    return Promise.resolve({signedTxXdr:'stale'})
  })
  await expect(restored.sign('unsigned')).rejects.toThrow(/WalletChanged/)
  expect(changed).toHaveBeenCalledOnce()
  controls.getNetwork.mockResolvedValue({networkPassphrase:Networks.TESTNET})
  const second=await connectWallet(changed)
  controls.getAddress.mockResolvedValueOnce({address:purchase.items[0]!.payee})
  await expect(second.sign('unsigned')).rejects.toThrow(/WalletChanged/)
  expect(changed).toHaveBeenCalledTimes(2)
  const third=await connectWallet(changed)
  await third.disconnect()
  await expect(third.sign('unsigned')).rejects.toThrow(/WalletChanged/)
  expect(controls.signTransaction).toHaveBeenCalledTimes(2)
  expect(controls.disconnect).toHaveBeenCalledOnce()
  const pair = Keypair.random()
  const message = 'StemProof: publish stem\n' + 'ab'.repeat(32)
  const signature = Buffer.from(pair.signMessage(Buffer.from(message)))
  controls.fetchAddress.mockResolvedValue({ address: pair.publicKey() })
  controls.getAddress.mockResolvedValue({ address: pair.publicKey() })
  controls.signMessage.mockResolvedValue({ signedMessage: signature.toString('base64'), signerAddress: pair.publicKey() })
  const payout = await connectWallet(changed)
  try {
    await expect(payout.signApproval('publish stem','ab'.repeat(32))).resolves.toBe(signature.toString('hex'))
    await expect(payout.signApproval('sign edition','ab'.repeat(32))).rejects.toThrow(/WalletChanged/)
  } finally { await payout.disconnect() }
})

test('detectWallets probes availability without requesting account access and fundTestnetAccount validates address', async () => {
  controls.fetchAddress.mockClear()
  controls.isAvailable.mockResolvedValueOnce(true)
  controls.getNetwork.mockResolvedValueOnce({
    network: 'PUBLIC',
    networkPassphrase: Networks.PUBLIC,
  })
  const wallets = await detectWallets()
  expect(wallets.map((w) => w.id)).toEqual(['session', 'varial', 'xbull', 'lobstr', 'hana', 'albedo'])
  expect(wallets.find((w) => w.id === 'varial')?.available).toBe(true)
  expect(wallets.find((w) => w.id === 'varial')?.network).toEqual({
    network: 'PUBLIC',
    networkPassphrase: Networks.PUBLIC,
    isTestnet: false,
    label: 'Mainnet (Public)',
  })
  expect(wallets.find((w) => w.id === 'albedo')?.available).toBe(true)
  expect(controls.fetchAddress).not.toHaveBeenCalled()

  const spy = vi.spyOn(globalThis, 'fetch')
  await expect(fundTestnetAccount('invalid')).rejects.toThrow(/WalletRefused/)
  expect(spy).not.toHaveBeenCalled()
  spy.mockRestore()
})

test('describeWalletNetwork and readWalletNetwork classify networks silently', async () => {
  expect(describeWalletNetwork('TESTNET', Networks.TESTNET)).toEqual({
    network: 'TESTNET',
    networkPassphrase: Networks.TESTNET,
    isTestnet: true,
    label: 'Stellar Testnet',
  })
  expect(describeWalletNetwork('PUBLIC', Networks.PUBLIC)).toEqual({
    network: 'PUBLIC',
    networkPassphrase: Networks.PUBLIC,
    isTestnet: false,
    label: 'Mainnet (Public)',
  })
  expect(describeWalletNetwork('FUTURENET', Networks.FUTURENET).label).toBe('Futurenet')
  expect(describeWalletNetwork('STANDALONE', Networks.STANDALONE).label).toBe('Standalone')
  expect(describeWalletNetwork('LOCAL_DEV', '').label).toBe('LOCAL_DEV')
  expect(describeWalletNetwork('', '').label).toBe('Custom network')

  controls.fetchAddress.mockClear()
  controls.isAvailable.mockResolvedValueOnce(true)
  controls.getNetwork.mockResolvedValueOnce({
    network: 'TESTNET',
    networkPassphrase: Networks.TESTNET,
  })
  await expect(readWalletNetwork('varial')).resolves.toMatchObject({
    isTestnet: true,
    label: 'Stellar Testnet',
  })
  expect(controls.fetchAddress).not.toHaveBeenCalled()

  controls.isAvailable.mockResolvedValueOnce(false)
  await expect(readWalletNetwork('varial')).resolves.toBeNull()
  await expect(readWalletNetwork('xbull')).resolves.toBeNull()

  controls.isAvailable.mockResolvedValueOnce(true)
  controls.getNetwork.mockRejectedValueOnce(new Error('not ready'))
  await expect(readWalletNetwork('varial')).resolves.toBeNull()
})

test('connectWallet attaches detected wrong-network details to CheckoutError on initial and mid-session checks', async () => {
  const pair = Keypair.random()
  controls.fetchAddress.mockResolvedValue({ address: pair.publicKey() })
  controls.getAddress.mockResolvedValue({ address: pair.publicKey() })
  controls.getNetwork.mockResolvedValueOnce({
    network: 'PUBLIC',
    networkPassphrase: Networks.PUBLIC,
  })

  try {
    await connectWallet(vi.fn())
    expect.unreachable('expected connectWallet to reject on Mainnet')
  } catch (err) {
    expect(err).toBeInstanceOf(CheckoutError)
    expect((err as CheckoutError).code).toBe('WalletChanged')
    expect((err as CheckoutError).details?.network).toMatchObject({
      isTestnet: false,
      label: 'Mainnet (Public)',
      networkPassphrase: Networks.PUBLIC,
    })
  }

  controls.getNetwork.mockResolvedValueOnce({
    network: 'TESTNET',
    networkPassphrase: Networks.TESTNET,
  })
  const wallet = await connectWallet(vi.fn())
  try {
    controls.signTransaction.mockImplementationOnce(async () => {
      controls.getNetwork.mockResolvedValueOnce({
        network: 'PUBLIC',
        networkPassphrase: Networks.PUBLIC,
      })
      return { signedTxXdr: 'stale' }
    })
    await expect(wallet.sign('unsigned')).rejects.toMatchObject({
      code: 'WalletChanged',
      details: {
        network: {
          isTestnet: false,
          label: 'Mainnet (Public)',
        },
      },
    })
  } finally {
    await wallet.disconnect()
  }
})
