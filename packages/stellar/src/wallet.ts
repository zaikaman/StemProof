import { Networks, StrKey } from '@stellar/stellar-sdk'
import { CheckoutError } from './errors.ts'

export interface Wallet {
  account: string
  sign(envelopeXdr: string): Promise<string>
  disconnect(): Promise<void>
}

let generation = 0

/** Called from the user's Connect action only. Never ask the wallet to submit. */
export async function connectWallet(onChange: () => void): Promise<Wallet> {
  const id = ++generation
  const [{ StellarWalletsKit: kit, Networks: kitNetworks }, { VarialModule, VARIAL_ID }] =
    await Promise.all([
      import('@creit.tech/stellar-wallets-kit'),
      import('@creit.tech/stellar-wallets-kit/modules/varial'),
    ])
  if (id !== generation) throw new CheckoutError('WalletChanged')
  const module = new VarialModule()
  kit.init({ modules: [module], network: kitNetworks.TESTNET, selectedWalletId: VARIAL_ID })
  const { address: account } = await kit.fetchAddress().catch(() => {throw new CheckoutError('WalletRefused')})
  const current = async () => {
    const [{address}, network] = await Promise.all([
      module.getAddress({skipRequestAccess:true}), module.getNetwork(),
    ])
    return id === generation && StrKey.isValidEd25519PublicKey(account) && address === account &&
      network.networkPassphrase === Networks.TESTNET
  }
  if (!await current()) throw new CheckoutError('WalletChanged')
  // Kit state alone cannot see changes made directly in the extension.
  const invalidate = () => {
    clearInterval(timer)
    if (id !== generation) return
    generation++
    onChange()
  }
  const check = async () => {
    if (!(await current().catch(()=>false))) {
      invalidate()
      throw new CheckoutError('WalletChanged')
    }
  }
  const timer = setInterval(() => {void check().catch(()=>{})}, 3000)
  return {
    account,
    async sign(envelopeXdr) {
      await check()
      const signed = await kit.signTransaction(envelopeXdr, {
        address: account, networkPassphrase: Networks.TESTNET,
      }).catch(()=>{throw new CheckoutError('WalletRefused')})
      await check()
      if (signed.signerAddress && signed.signerAddress !== account) throw new CheckoutError('WalletChanged')
      return signed.signedTxXdr
    },
    async disconnect() {
      clearInterval(timer)
      if (id !== generation) return
      generation++
      await kit.disconnect()
    },
  }
}
