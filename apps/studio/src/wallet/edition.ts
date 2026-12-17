import { StrKey, type PayoutWallet } from '@stemproof/stellar'
import { hex } from '../offers/wire'

export async function signWalletEdition(wallet: PayoutWallet, editor: string, digest: string) {
  if (hex(StrKey.decodeEd25519PublicKey(wallet.account)) !== editor)
    throw Error('Connect the editor wallet registered for this purchase.')
  return wallet.signApproval('sign edition', digest)
}
