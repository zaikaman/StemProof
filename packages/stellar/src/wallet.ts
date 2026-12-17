import { Keypair, Networks, StrKey, xdr } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { TESTNET } from './deployment.ts'
import { checkNetwork, rpcServer } from './network.ts'
import { CheckoutError, type WalletNetworkInfo } from './errors.ts'

export type WalletId = 'varial' | 'xbull' | 'lobstr' | 'hana' | 'albedo'

export interface WalletOption {
  id: WalletId
  name: string
  summary: string
  url: string
  available: boolean
  supportsMessageSign: boolean
  supportsNetworkCheck: boolean
  recommended?: boolean
  network?: WalletNetworkInfo | null
}

export interface Wallet {
  account: string
  walletId: WalletId
  walletName: string
  sign(envelopeXdr: string): Promise<string>
  disconnect(): Promise<void>
}

export interface PayoutWallet extends Wallet {
  signApproval(action: 'sign quote' | 'approve license' | 'sign edition', digest: string): Promise<string>
  unlockTransfer(subject: string, nonce: string, salt: string): Promise<string>
  signLogin(nonce: string): Promise<string>
  proveEditor(message: string): Promise<string>
  provePayout(message: string): Promise<string>
  funded(): Promise<boolean>
  balance(): Promise<string | null>
}

const walletCatalog: readonly Omit<WalletOption, 'available'>[] = [
  {
    id: 'varial',
    name: 'Freighter / Varial',
    summary: 'Browser extension. Checks Testnet network automatically; supports checkout and payout proofs.',
    url: 'https://www.freighter.app/',
    supportsMessageSign: true,
    supportsNetworkCheck: true,
    recommended: true,
  },
  {
    id: 'xbull',
    name: 'xBull',
    summary: 'Browser extension and web wallet. Supports checkout and payout proofs.',
    url: 'https://xbull.app/',
    supportsMessageSign: true,
    supportsNetworkCheck: false,
  },
  {
    id: 'lobstr',
    name: 'LOBSTR',
    summary: 'Signer extension for Stellar. Supports checkout and payout proofs.',
    url: 'https://lobstr.co/',
    supportsMessageSign: true,
    supportsNetworkCheck: false,
  },
  {
    id: 'hana',
    name: 'Hana Wallet',
    summary: 'Multi-chain browser extension with Stellar support. Supports checkout and payout proofs.',
    url: 'https://hanawallet.io/',
    supportsMessageSign: true,
    supportsNetworkCheck: false,
  },
  {
    id: 'albedo',
    name: 'Albedo',
    summary: 'Web signer with no extension required. Supports checkout transactions.',
    url: 'https://albedo.link/',
    supportsMessageSign: false,
    supportsNetworkCheck: false,
  },
]

async function loadModule(walletId: WalletId) {
  switch (walletId) {
    case 'varial': {
      const { VarialModule, VARIAL_ID } = await import('@creit.tech/stellar-wallets-kit/modules/varial')
      return { module: new VarialModule(), selectedWalletId: VARIAL_ID }
    }
    case 'xbull': {
      const { xBullModule, XBULL_ID } = await import('@creit.tech/stellar-wallets-kit/modules/xbull')
      return { module: new xBullModule(), selectedWalletId: XBULL_ID }
    }
    case 'lobstr': {
      const { LobstrModule, LOBSTR_ID } = await import('@creit.tech/stellar-wallets-kit/modules/lobstr')
      return { module: new LobstrModule(), selectedWalletId: LOBSTR_ID }
    }
    case 'hana': {
      const { HanaModule, HANA_ID } = await import('@creit.tech/stellar-wallets-kit/modules/hana')
      return { module: new HanaModule(), selectedWalletId: HANA_ID }
    }
    case 'albedo': {
      const { AlbedoModule, ALBEDO_ID } = await import('@creit.tech/stellar-wallets-kit/modules/albedo')
      return { module: new AlbedoModule(), selectedWalletId: ALBEDO_ID }
    }
  }
}

export function describeWalletNetwork(
  network?: string | null,
  networkPassphrase?: string | null,
): WalletNetworkInfo {
  const raw = (network ?? '').trim()
  const passphrase = (networkPassphrase ?? '').trim()
  const upper = raw.toUpperCase()
  const isTestnet = passphrase === Networks.TESTNET || (!passphrase && upper === 'TESTNET')
  let label: string
  if (isTestnet) {
    label = 'Stellar Testnet'
  } else if (passphrase === Networks.PUBLIC || upper === 'PUBLIC' || upper === 'MAINNET') {
    label = 'Mainnet (Public)'
  } else if (passphrase === Networks.FUTURENET || upper === 'FUTURENET') {
    label = 'Futurenet'
  } else if (passphrase === Networks.STANDALONE || upper === 'STANDALONE') {
    label = 'Standalone'
  } else {
    label = raw || 'Custom network'
  }
  return {
    network: raw || (isTestnet ? 'TESTNET' : ''),
    networkPassphrase: passphrase,
    isTestnet,
    label,
  }
}

async function readModuleNetwork(module: unknown): Promise<WalletNetworkInfo | null> {
  if (!module || typeof (module as { getNetwork?: unknown }).getNetwork !== 'function') {
    return null
  }
  try {
    const info = await Promise.race([
      (module as { getNetwork: () => Promise<{ network?: string; networkPassphrase?: string }> }).getNetwork(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
    ])
    if (!info || (!info.network && !info.networkPassphrase)) return null
    return describeWalletNetwork(info.network, info.networkPassphrase)
  } catch {
    return null
  }
}

async function probeWallet(meta: Omit<WalletOption, 'available'>): Promise<WalletOption> {
  try {
    const { module } = await loadModule(meta.id)
    const available = await Promise.race([
      module.isAvailable().catch(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1000)),
    ])
    const network = available && meta.supportsNetworkCheck ? await readModuleNetwork(module) : null
    return { ...meta, available, network }
  } catch {
    return { ...meta, available: false, network: null }
  }
}

/** Read the active wallet network silently without requesting account access. */
export async function readWalletNetwork(walletId: WalletId = 'varial'): Promise<WalletNetworkInfo | null> {
  const meta = walletCatalog.find((entry) => entry.id === walletId)
  if (!meta?.supportsNetworkCheck) return null
  try {
    const { module } = await loadModule(walletId)
    const available = await Promise.race([
      module.isAvailable().catch(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1000)),
    ])
    if (!available) return null
    return await readModuleNetwork(module)
  } catch {
    return null
  }
}

/** Check which Stellar wallet modules are available without requesting account access. */
export async function detectWallets(): Promise<WalletOption[]> {
  return Promise.all(walletCatalog.map((meta) => probeWallet(meta)))
}

export async function fundTestnetAccount(account: string): Promise<boolean> {
  if (!StrKey.isValidEd25519PublicKey(account)) {
    throw new CheckoutError('WalletRefused')
  }
  const response = await fetch('https://friendbot.stellar.org/?addr=' + encodeURIComponent(account), {
    signal: AbortSignal.timeout(15000),
  })
  return response.ok
}

let generation = 0

/** Called from the user's Connect action only. Never ask the wallet to submit. */
export async function connectWallet(
  onChange: () => void,
  walletId: WalletId = 'varial',
): Promise<PayoutWallet> {
  const id = ++generation
  const [{ StellarWalletsKit: kit, Networks: kitNetworks }, { module, selectedWalletId }] =
    await Promise.all([
      import('@creit.tech/stellar-wallets-kit'),
      loadModule(walletId),
    ])
  if (id !== generation) throw new CheckoutError('WalletChanged')
  const meta = walletCatalog.find((entry) => entry.id === walletId) ?? walletCatalog[0]!
  kit.init({ modules: [module], network: kitNetworks.TESTNET, selectedWalletId })
  const { address: account } = await kit.fetchAddress().catch(() => {
    throw new CheckoutError('WalletRefused')
  })

  const isVarial = walletId === 'varial'
  const verifyActive = async (): Promise<CheckoutError | null> => {
    if (!isVarial) {
      return id === generation && StrKey.isValidEd25519PublicKey(account)
        ? null
        : new CheckoutError('WalletChanged')
    }
    const [{ address }, network] = await Promise.all([
      module.getAddress({ skipRequestAccess: true }),
      module.getNetwork(),
    ])
    if (id !== generation || !StrKey.isValidEd25519PublicKey(account) || address !== account) {
      return new CheckoutError('WalletChanged')
    }
    if (network.networkPassphrase !== Networks.TESTNET) {
      return new CheckoutError('WalletChanged', {
        network: describeWalletNetwork(network.network, network.networkPassphrase),
      })
    }
    return null
  }
  const initialFailure = await verifyActive()
  if (initialFailure) throw initialFailure

  // Kit state alone cannot see changes made directly in the extension.
  let timer: ReturnType<typeof setInterval> | undefined
  const invalidate = () => {
    if (timer !== undefined) clearInterval(timer)
    if (id !== generation) return
    generation++
    onChange()
  }
  const check = async () => {
    const failure = await verifyActive().catch(() => new CheckoutError('WalletChanged'))
    if (failure) {
      invalidate()
      throw failure
    }
  }
  if (isVarial) {
    timer = setInterval(() => {
      void check().catch(() => {})
    }, 3000)
  }

  async function balance(): Promise<string | null> {
    await check()
    const server = rpcServer(TESTNET)
    await checkNetwork(server, TESTNET)
    const key = xdr.LedgerKey.account(
      new xdr.LedgerKeyAccount({
        accountId: Keypair.fromPublicKey(account).xdrAccountId(),
      }),
    )
    const { entries } = await server.getLedgerEntries(key)
    await check()
    const entry = entries[0]?.val
    return entry?.type === 'account' ? entry.account.balance.toString() : null
  }

  async function signMessage(message: string) {
    if (!meta.supportsMessageSign) throw new CheckoutError('WalletRefused')
    await check()
    const signed = await module
      .signMessage(message, { address: account, networkPassphrase: Networks.TESTNET })
      .catch(() => {
        throw new CheckoutError('WalletRefused')
      })
    await check()
    const signature = Buffer.from(signed.signedMessage, 'base64')
    if (
      (signed.signerAddress && signed.signerAddress !== account) ||
      !Keypair.fromPublicKey(account).verifyMessage(Buffer.from(message), signature)
    )
      throw new CheckoutError('WalletChanged')
    return signature.toString('hex')
  }

  return {
    account,
    async signApproval(action, digest) {
      if (!/^[a-f0-9]{64}$/.test(digest)) throw new CheckoutError('WalletRefused')
      return signMessage('StemProof: ' + action + '\n' + digest)
    },
    async unlockTransfer(subject, nonce, salt) {
      const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
      if (!uuid.test(subject) || !uuid.test(nonce) || !/^[a-f0-9]{64}$/.test(salt))
        throw new CheckoutError('WalletRefused')
      const message = [
        'StemProof: unlock private team files',
        'Only sign on ' + location.origin + '. Never share this signature.',
        'Workspace account ' + subject, 'Wallet ' + account, 'Transfer ID ' + nonce,
      ].join('\n')
      // This signature is private key material. Never reuse an enrollment or license proof.
      const material = Buffer.from(await signMessage(message), 'hex')
      try {
        const key = await crypto.subtle.importKey('raw', new Uint8Array(material), 'HKDF', false, ['deriveBits'])
        const bits = await crypto.subtle.deriveBits({
          name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(Buffer.from(salt, 'hex')),
          info: new TextEncoder().encode('stemproof/transfer-vault/1'),
        }, key, 256)
        await check()
        return Buffer.from(bits).toString('hex')
      } finally {
        material.fill(0)
      }
    },
    async signLogin(nonce) {
      if (!/^[a-f0-9]{64}$/.test(nonce)) throw new CheckoutError('WalletRefused')
      return signMessage(['StemProof: sign in', location.origin, 'Stellar Testnet', account, nonce].join('\n'))
    },
    async proveEditor(message) {
      if (!message.startsWith('stemproof/enrollment/1/key\n')) throw new CheckoutError('WalletRefused')
      return signMessage(message)
    },
    walletId,
    walletName: meta.name,
    balance,
    async funded() {
      const value = await balance()
      return value !== null && BigInt(value) > 0n
    },
    async provePayout(message) {
      if (!message.startsWith('stemproof/enrollment/1/payout\n')) throw new CheckoutError('WalletRefused')
      return signMessage(message)
    },
    async sign(envelopeXdr) {
      await check()
      const signed = await kit
        .signTransaction(envelopeXdr, {
          address: account,
          networkPassphrase: Networks.TESTNET,
        })
        .catch(() => {
          throw new CheckoutError('WalletRefused')
        })
      await check()
      if (signed.signerAddress && signed.signerAddress !== account) throw new CheckoutError('WalletChanged')
      return signed.signedTxXdr
    },
    async disconnect() {
      if (timer !== undefined) clearInterval(timer)
      if (id !== generation) return
      generation++
      await kit.disconnect()
    },
  }
}
