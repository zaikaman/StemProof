import { describe, expect, it, vi } from 'vitest'

vi.mock('@stemproof/generated/stemproof.js', () => ({
  termsDigest: vi.fn(() => new Uint8Array([1, 2])),
}))

import { Keypair, TESTNET_USDC } from '@stemproof/stellar'
import { assetSymbolFor, blocked, buildCheckoutItems, musicianAddress } from './rules'

const stem = (flags: number, index = 0) =>
  ({
    id: 'stem-' + index,
    title: 'Title',
    artistName: 'Artist',
    frames: 100,
    grant: {
      networkId: 'net',
      checkout: 'checkout',
      nativeSac: 'sac',
      slot: index,
      musician: 'musician-' + index,
      payee: 'payee-' + index,
      source: 'source-' + index,
      minPrice: '100',
      allowedFlags: flags,
      useCode: 1,
      validFrom: '1',
      validUntil: '9999999999',
      agreementDigest: 'digest',
      grantSignature: 'sig',
    },
  }) as never

const mix = {
  masterFrames: 100,
  tracks: [
    { inFrame: 0, outFrame: 100, startFrame: 0, gainQ16: 65536, mute: false },
    { inFrame: 5, outFrame: 90, startFrame: 3, gainQ16: 0, mute: true },
  ],
} as never

describe('catalog rules', () => {
  it('reports blocked edit rights and manual review grants', () => {
    expect(blocked([stem(128)], mix)).toEqual(['Artist · Title requires manual review.'])
    expect(blocked([stem(63)], mix)).toEqual([])
    expect(blocked([stem(0)], mix)).toEqual([
      'Artist · Title does not allow distribution.',
      'Artist · Title does not allow private source handoff.',
    ])
    expect(blocked([stem(0, 0), stem(0, 1)], mix)).toEqual(
      expect.arrayContaining([
        'Artist · Title does not allow trim.',
        'Artist · Title does not allow offset.',
        'Artist · Title does not allow gain.',
        'Artist · Title does not allow mute.',
      ]),
    )
  })

  it('builds checkout items and rejects invalid selections', () => {
    const items = buildCheckoutItems([stem(63)], [63], [{ agreement: 'Terms' }], 'payer')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      grantedFlags: 63,
      price: '100',
      terms: '0102',
    })
    expect(() =>
      buildCheckoutItems([stem(0), stem(0), stem(0)], [63, 63, 63], [{ agreement: 'Terms' }, { agreement: 'Terms' }, { agreement: 'Terms' }], 'payer'),
    ).toThrow('Choose three different recordings.')
  })

  it('resolves signing musician key for W-routed payouts and detects USDC asset symbols', () => {
    const signer = Keypair.random()
    const musicianHex = Buffer.from(signer.rawPublicKey()).toString('hex')
    expect(musicianAddress({ musician: musicianHex, payee: signer.publicKey() })).toBe(signer.publicKey())
    expect(musicianAddress({ musician: musicianHex, payee: 'WAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' })).toBe(signer.publicKey())
    expect(assetSymbolFor({ asset: TESTNET_USDC.contractId, nativeSac: 'native' })).toBe('USDC')
    expect(assetSymbolFor({ asset: 'native', nativeSac: 'native' })).toBe('XLM')
    expect(assetSymbolFor({ nativeSac: 'native' })).toBe('XLM')
  })
})
