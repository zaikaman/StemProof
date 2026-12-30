import { afterEach, describe, expect, it, vi } from 'vitest'
import { download, openVerifierFiles } from './campaign'
import { reviewKit } from '@stemproof/ui'

const file = (name: string, body = 'x') => new File([body], name)
const kitFile = async () => {
  const packed = reviewKit(new TextEncoder().encode('policy'), new TextEncoder().encode('validators'))
  return new File([packed], 'review-kit.spteam')
}

afterEach(() => vi.unstubAllGlobals())

describe('campaign file opening', () => {
  it('downloads a blob through a temporary link', () => {
    const click = vi.fn()
    const revoke = vi.fn()
    const createObjectURL = vi.fn(() => 'blob:1')
    vi.stubGlobal('document', { createElement: () => ({ click, href: '', download: '' }) })
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: revoke })
    vi.useFakeTimers()
    download(new Blob(['x']), 'file.bin')
    expect(click).toHaveBeenCalledOnce()
    expect(createObjectURL).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(10000)
    expect(revoke).toHaveBeenCalledWith('blob:1')
    vi.useRealTimers()
  })

  it('stores up to two WAVs and pairs backups by name or position', async () => {
    const wavA = file('a.wav')
    const wavB = file('b.WAV')
    const next = await openVerifierFiles([wavB, wavA], {})
    expect(next['wav-a']).toBe(wavA)
    expect(next['wav-b']).toBe(wavB)
    expect(next['backup-a']).toBeUndefined()

    const single = await openVerifierFiles([file('a.wav')], { 'wav-b': file('b.wav'), 'backup-a': file('x') })
    expect(single['wav-b']).toBeUndefined()
    expect(single['backup-a']).toBeUndefined()

    const pairedB = await openVerifierFiles([file('b.stpf'), file('a.stpf')], { 'wav-a': file('a.wav'), 'wav-b': file('b.wav') })
    expect(pairedB['backup-a']?.name).toBe('a.stpf')
    expect(pairedB['backup-b']?.name).toBe('b.stpf')

    const related = await openVerifierFiles([file('b.stpf')], { 'wav-a': file('a.wav'), 'wav-b': file('b.wav') })
    expect(related['backup-b']?.name).toBe('b.stpf')
    expect(related['backup-a']).toBeUndefined()

    const defaultA = await openVerifierFiles([file('a.stpf')], { 'wav-a': file('a.wav'), 'wav-b': file('b.wav') })
    expect(defaultA['backup-a']?.name).toBe('a.stpf')
  })

  it('classifies JSON by schema, filename and fallback', async () => {
    const brief = await openVerifierFiles([file('x.json', JSON.stringify({ schema: 'stemproof/brief/1' }))], {})
    expect(brief.brief?.name).toBe('x.json')
    const policy = await openVerifierFiles([file('x.json', JSON.stringify({ schema: 'stemproof/policy/1' }))], {})
    expect(policy.policy?.name).toBe('x.json')
    const byName = await openVerifierFiles([file('my-POLICY.json', '{}')], {})
    expect(byName.policy?.name).toBe('my-POLICY.json')
    const invalid = await openVerifierFiles([file('brief.json', '{not json')], {})
    expect(invalid.brief?.name).toBe('brief.json')
    const noSchema = await openVerifierFiles([file('brief.json', JSON.stringify({ schema: 1 }))], {})
    expect(noSchema.brief?.name).toBe('brief.json')
  })

  it('opens a review kit with policy and validators', async () => {
    const kit = await kitFile()
    const onlyKit = await openVerifierFiles([kit], {})
    expect(onlyKit.policy?.name).toBe('policy.json')
    expect(onlyKit.validators?.name).toBe('validators.toml')
    const separate = await openVerifierFiles([file('validators.toml'), file('policy.json', '{"schema":"stemproof/policy/1"}')], {})
    expect(separate.policy?.name).toBe('policy.json')
    expect(separate.validators?.name).toBe('validators.toml')
  })

  it('rejects unsupported, colliding and excessive inputs', async () => {
    await expect(openVerifierFiles([file('cover.png')], {})).rejects.toThrow(/Unsupported file type/)
    await expect(openVerifierFiles([file('a.wav'), file('b.wav'), file('c.wav')], {})).rejects.toThrow(/up to two WAV or FLAC masters/)
    await expect(openVerifierFiles([file('a.stpf'), file('b.stpf'), file('c.stpf')], {})).rejects.toThrow(/up to two .stpf/)
    const kit = await kitFile()
    await expect(openVerifierFiles([kit, await kitFile()], {})).rejects.toThrow(/one review kit/)
    await expect(openVerifierFiles([file('a.toml'), file('b.toml')], {})).rejects.toThrow(/one validators/)
    await expect(
      openVerifierFiles([file('a.json'), file('b.json'), file('c.json')], {}),
    ).rejects.toThrow(/at most brief.json/)
    await expect(openVerifierFiles([kit, file('validators.toml')], {})).rejects.toThrow(/either review-kit/)
    await expect(
      openVerifierFiles([kit, file('policy.json', '{"schema":"stemproof/policy/1"}')], {}),
    ).rejects.toThrow(/either review-kit/)
    await expect(readBrokenKit()).rejects.toThrow(/could not be opened/)
    await expect(
      openVerifierFiles([file('one.json', '{"schema":"stemproof/policy/1"}'), file('two.json', '{"schema":"stemproof/policy/1"}')], {}),
    ).rejects.toThrow(/only one policy/)
    await expect(
      openVerifierFiles([file('one.json', '{"schema":"stemproof/brief/1"}'), file('two.json', '{"schema":"stemproof/brief/1"}')], {}),
    ).rejects.toThrow(/only one brief/)
    await expect(openVerifierFiles([file('big.json', 'x'.repeat(131073))], {})).rejects.toThrow(/128 KiB/)
  })
})

async function readBrokenKit() {
  const bad = new File([new Uint8Array(20)], 'broken.spteam')
  return openVerifierFiles([bad], {})
}
