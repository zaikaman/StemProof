import { describe, expect, it } from 'vitest'
import { decision } from './reviewDecision'

const manifest = { privateTerms: [{}, {}, {}] }
const review = (overrides: Record<string, unknown> = {}) =>
  ({ report: { overall: 'pass', findings: [] }, manifest, ...overrides }) as never

describe('delivery decision', () => {
  it('blocks a failed edition check', () => {
    expect(decision(review({ report: { overall: 'fail', findings: [{ check: 'edition', status: 'fail' }] } }))).toBe('Blocked')
  })

  it('needs review when the manifest is missing or incomplete', () => {
    expect(decision(review({ manifest: undefined }))).toBe('Needs review')
    expect(decision(review({ manifest: { privateTerms: [{}] } }))).toBe('Needs review')
  })

  it('allows a clean pass and blocks restricted scope failures', () => {
    expect(decision(review())).toBe('Allowed')
    expect(
      decision(review({
        report: { overall: 'fail', findings: [{ check: 'scope', status: 'fail', reason: 'CAMPAIGN_MISMATCH' }] },
      })),
    ).toBe('Blocked')
    for (const reason of ['RECIPIENT_MISMATCH', 'OUT_OF_SCOPE', 'PERMISSION_DENIED']) {
      expect(
        decision(review({
          report: { overall: 'fail', findings: [{ check: 'scope', status: 'fail', reason }] },
        })),
      ).toBe('Blocked')
    }
  })

  it('needs review for other failures or mixed findings', () => {
    expect(
      decision(review({
        report: { overall: 'fail', findings: [{ check: 'scope', status: 'fail', reason: 'OTHER' }] },
      })),
    ).toBe('Needs review')
    expect(
      decision(review({
        report: { overall: 'fail', findings: [{ check: 'audio', status: 'fail', reason: 'PCM_MISMATCH' }] },
      })),
    ).toBe('Needs review')
    expect(
      decision(review({
        report: {
          overall: 'fail',
          findings: [
            { check: 'scope', status: 'fail', reason: 'CAMPAIGN_MISMATCH' },
            { check: 'audio', status: 'pass' },
          ],
        },
      })),
    ).toBe('Blocked')
    expect(
      decision(review({
        report: { overall: 'pass', findings: [{ check: 'audio', status: 'fail' }] },
      })),
    ).toBe('Needs review')
  })
})
