import { describe, expect, it } from 'vitest'
import { readReviewKit, reviewKit } from './reviewKit'

const max = 131072
const magic = 'STEMPROOF-REVIEW-1\n'
const offset = magic.length + 4
const raw = (parts: { magic?: string; policy: Uint8Array; validators: Uint8Array }) => {
  const prefix = new TextEncoder().encode(parts.magic ?? magic)
  const data = new Uint8Array(prefix.length + 4 + parts.policy.length + parts.validators.length)
  data.set(prefix)
  new DataView(data.buffer).setUint32(prefix.length, parts.policy.length)
  data.set(parts.policy, prefix.length + 4)
  data.set(parts.validators, prefix.length + 4 + parts.policy.length)
  return new Uint8Array(data)
}

describe('review kit', () => {
  it('packs and unpacks separate policy and validator files', async () => {
    const policy = new TextEncoder().encode('{"schema":"stemproof/policy/1"}')
    const validators = new TextEncoder().encode('[validators]')
    const packed = reviewKit(policy, validators)
    const files = await readReviewKit(new File([packed], 'review-kit.spteam'))
    expect(files.policy.name).toBe('policy.json')
    expect(files.validators.name).toBe('validators.toml')
    expect(await files.policy.text()).toBe('{"schema":"stemproof/policy/1"}')
    expect(await files.validators.text()).toBe('[validators]')
  })

  it('rejects malformed, oversized and empty kits', async () => {
    const policy = new Uint8Array([1])
    const validators = new Uint8Array([2])
    const error = 'Choose an independently verified setup file or use the two separate review files.'
    await expect(readReviewKit(new File([], 'tiny'))).rejects.toThrow(error)
    await expect(readReviewKit(new File([new Uint8Array(offset)], 'small'))).rejects.toThrow(error)
    await expect(readReviewKit(new File([new Uint8Array(offset + 2 * max + 1)], 'huge'))).rejects.toThrow(error)
    await expect(
      readReviewKit(new File([raw({ magic: 'WRONG-MAGIC-123\n', policy, validators })], 'magic')),
    ).rejects.toThrow(error)
    await expect(
      readReviewKit(new File([raw({ policy: new Uint8Array(0), validators })], 'zero')),
    ).rejects.toThrow(error)
    await expect(
      readReviewKit(new File([raw({ policy: new Uint8Array(max + 1), validators })], 'big-policy')),
    ).rejects.toThrow(error)
    await expect(
      readReviewKit(new File([raw({ policy, validators: new Uint8Array(max + 1) })], 'big-validators')),
    ).rejects.toThrow(error)
    // An empty validators section leaves no trailing bytes.
    const noRest = new Uint8Array(offset + 1)
    noRest.set(new TextEncoder().encode(magic))
    new DataView(noRest.buffer).setUint32(magic.length, 1)
    await expect(readReviewKit(new File([noRest], 'rest'))).rejects.toThrow(error)
  })
})
