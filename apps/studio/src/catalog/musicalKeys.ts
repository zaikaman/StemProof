export const MUSICAL_KEYS: ReadonlyArray<{ canonical: string; camelot: string; aliases: readonly string[] }> = [
  { canonical: 'Ab minor', camelot: '1A', aliases: ['ab minor', 'ab min', 'abm', 'g# minor', 'g# min', 'g#m'] },
  { canonical: 'Eb minor', camelot: '2A', aliases: ['eb minor', 'eb min', 'ebm', 'd# minor', 'd# min', 'd#m'] },
  { canonical: 'Bb minor', camelot: '3A', aliases: ['bb minor', 'bb min', 'bbm', 'a# minor', 'a# min', 'a#m'] },
  { canonical: 'F minor', camelot: '4A', aliases: ['f minor', 'f min', 'fm'] },
  { canonical: 'C minor', camelot: '5A', aliases: ['c minor', 'c min', 'cm'] },
  { canonical: 'G minor', camelot: '6A', aliases: ['g minor', 'g min', 'gm'] },
  { canonical: 'D minor', camelot: '7A', aliases: ['d minor', 'd min', 'dm'] },
  { canonical: 'A minor', camelot: '8A', aliases: ['a minor', 'a min', 'am'] },
  { canonical: 'E minor', camelot: '9A', aliases: ['e minor', 'e min', 'em'] },
  { canonical: 'B minor', camelot: '10A', aliases: ['b minor', 'b min', 'bm'] },
  { canonical: 'F# minor', camelot: '11A', aliases: ['f# minor', 'f# min', 'f#m', 'gb minor', 'gb min', 'gbm'] },
  { canonical: 'C# minor', camelot: '12A', aliases: ['c# minor', 'c# min', 'c#m', 'db minor', 'db min', 'dbm'] },
  { canonical: 'B major', camelot: '1B', aliases: ['b major', 'b maj', 'b'] },
  { canonical: 'F# major', camelot: '2B', aliases: ['f# major', 'f# maj', 'f#', 'gb major', 'gb maj', 'gb'] },
  { canonical: 'Db major', camelot: '3B', aliases: ['db major', 'db maj', 'db', 'c# major', 'c# maj', 'c#'] },
  { canonical: 'Ab major', camelot: '4B', aliases: ['ab major', 'ab maj', 'ab', 'g# major', 'g# maj', 'g#'] },
  { canonical: 'Eb major', camelot: '5B', aliases: ['eb major', 'eb maj', 'eb', 'd# major', 'd# maj', 'd#'] },
  { canonical: 'Bb major', camelot: '6B', aliases: ['bb major', 'bb maj', 'bb', 'a# major', 'a# maj', 'a#'] },
  { canonical: 'F major', camelot: '7B', aliases: ['f major', 'f maj', 'f'] },
  { canonical: 'C major', camelot: '8B', aliases: ['c major', 'c maj', 'c'] },
  { canonical: 'G major', camelot: '9B', aliases: ['g major', 'g maj', 'g'] },
  { canonical: 'D major', camelot: '10B', aliases: ['d major', 'd maj', 'd'] },
  { canonical: 'A major', camelot: '11B', aliases: ['a major', 'a maj', 'a'] },
  { canonical: 'E major', camelot: '12B', aliases: ['e major', 'e maj', 'e'] },
]

const KEY_BY_ALIAS = new Map<string, { canonical: string; camelot: string }>()
for (const entry of MUSICAL_KEYS) {
  const pair = { canonical: entry.canonical, camelot: entry.camelot }
  KEY_BY_ALIAS.set(entry.camelot.toLowerCase(), pair)
  KEY_BY_ALIAS.set(entry.canonical.toLowerCase(), pair)
  for (const alias of entry.aliases) KEY_BY_ALIAS.set(alias, pair)
}

export function normalizeMusicalKey(input: string): string | null {
  return KEY_BY_ALIAS.get(input.trim().replace(/\s+/g, ' ').toLowerCase())?.canonical ?? null
}

export function camelotForKey(input?: string | null): string | null {
  if (!input) return null
  return KEY_BY_ALIAS.get(input.trim().replace(/\s+/g, ' ').toLowerCase())?.camelot ?? null
}
