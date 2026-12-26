import { Buffer } from 'buffer'
import { describe, expect, it } from 'vitest'
import { Address, StrKey, hash, xdr } from '@stellar/stellar-sdk'
import { ARRANGEMENT_V4_PQ } from './deployment.ts'
import { computeSorobanAuthPayload } from './smartAccountTx.ts'

describe('smartAccountTx Protocol 30 AddressV2 auth payload', () => {
  it('computes distinct hashes for Address (v1) vs AddressV2 (CAP-0071)', () => {
    const contractId = StrKey.encodeContract(Buffer.alloc(32, 0x33))
    const addr = new Address(contractId).toScAddress()
    const creds = new xdr.SorobanAddressCredentials({
      address: addr,
      nonce: 7n,
      signatureExpirationLedger: 6450000,
      signature: xdr.ScVal.scvVoid(),
    })
    const invocation = new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: addr,
          functionName: 'revoke_delegate',
          args: [xdr.ScVal.scvBytes(Buffer.alloc(32, 0x11))],
        }),
      ),
      subInvocations: [],
    })

    const v1 = computeSorobanAuthPayload(ARRANGEMENT_V4_PQ.networkId, creds, invocation, false)
    const v2 = computeSorobanAuthPayload(ARRANGEMENT_V4_PQ.networkId, creds, invocation, true)
    expect(v1.length).toBe(32)
    expect(v2.length).toBe(32)
    expect(Buffer.from(v1).toString('hex')).not.toBe(Buffer.from(v2).toString('hex'))

    const expectedV2 = hash(
      Buffer.from(
        xdr.HashIdPreimage.envelopeTypeSorobanAuthorizationWithAddress(
          new xdr.HashIdPreimageSorobanAuthorizationWithAddress({
            networkId: Buffer.from(ARRANGEMENT_V4_PQ.networkId, 'hex'),
            address: addr,
            nonce: 7n,
            signatureExpirationLedger: 6450000,
            invocation,
          }),
        ).toXDR(),
      ),
    )
    expect(Buffer.from(v2).toString('hex')).toBe(Buffer.from(expectedV2).toString('hex'))
  })
})
