import { Keypair, xdr } from '@stellar/stellar-sdk'
import capture from '../../../fixtures/receipts/a/capture.json'
import order from '../../../fixtures/receipts/a/order.json'
import { checkoutOperation } from './build.ts'
import { TESTNET } from './deployment.ts'
import { inspect } from './inspect.ts'
import type { SigningContext } from './wallet.ts'

export function signingFixture(payer: string): [string, SigningContext] {
  const purchase = { ...order.purchase, payer }
  const envelope = xdr.TransactionEnvelope.fromXDR(capture.envelopeXdr, 'base64')
  if (envelope.type !== 'envelopeTypeTx') throw Error('Invalid checkout fixture')
  const tx = new xdr.Transaction({
    ...envelope.value.tx, sourceAccount: Keypair.fromPublicKey(payer).xdrMuxedAccount(),
    operations: [checkoutOperation(purchase, TESTNET)],
  })
  const unsigned = xdr.TransactionEnvelope.envelopeTypeTx(
    new xdr.TransactionV1Envelope({ tx, signatures: [] }),
  ).toXDR('base64')
  const candidate = { ...inspect(purchase, unsigned, TESTNET, false), profile: TESTNET.epoch, fresh: [], digest: '' }
  return [unsigned, { purchase, candidate }]
}
