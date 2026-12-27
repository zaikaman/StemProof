import { describe, expect, test } from 'vitest'
import { evidencePdf } from './evidencePdf'

const pdf = (bytes: Uint8Array) => new TextDecoder().decode(bytes.slice(0, 5))

describe('evidence PDF', () => {
  test('renders ASCII, Arabic, CJK, escaped symbols and wrapped lines', async () => {
    const lines = [
      'Plain ASCII line',
      '',
      'Name: علي حسن and علي A',
      'CJK: 山田あき张伟',
      'Emoji: \u{1f600} and control: \u0001',
      'Long ASCII without spaces ' + 'A'.repeat(180),
      'Long Arabic ' + 'علي حسن '.repeat(16),
      ...Array.from({ length: 34 }, (_, i) => 'Repeated line ' + i + ' with some text ' + 'x'.repeat(12)),
    ]
    const bytes = await evidencePdf('Review Report', 'Northstar', lines)
    expect(pdf(bytes)).toBe('%PDF-')
    expect(bytes.byteLength).toBeGreaterThan(2000)
  }, 120_000)

  test('handles a title with non-Latin characters and short input', async () => {
    const bytes = await evidencePdf('مراجعة 山田', 'عميل', ['one'])
    expect(pdf(bytes)).toBe('%PDF-')
  }, 30_000)
})
