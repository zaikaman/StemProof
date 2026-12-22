import { readFileSync } from 'node:fs'
import fontkit from '@pdf-lib/fontkit'
import { expect, test } from 'vitest'

test.each([
  ['notosans', 'StemProof Анна'],
  ['notosansarabic', 'علي حسن'],
  ['notosanssc', '山田あき张伟'],
] as const)('%s preserves glyphs when embedded as a PDF subset', (name, sample) => {
  const font = fontkit.create(readFileSync(new URL('./src/fonts/' + name + '.woff', import.meta.url)))
  expect(font.layout(sample).glyphs.every(glyph => glyph.id !== 0)).toBe(true)
  // Fontkit stores small subsets with offsets in two-byte units. Odd source
  // offsets can leave searchable Unicode text with invisible glyph outlines.
  const { loca } = font as typeof font & { loca: { offsets: number[] } }
  expect(loca.offsets.every(offset => offset % 2 === 0)).toBe(true)
}, 30_000) // Parsing the full CJK font under V8 coverage can exceed the default five seconds.
