import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { newBriefIds, briefLabelParts, readBriefFile, resolveCheckoutBrief, validateBrief } from './brief'

const fixture = JSON.parse(readFileSync('fixtures/briefs/a.json', 'utf8')) as {
  schema: string
  campaignId: string
  recipientId: string
  label: string
  useCode: number
  useAt: string
}

describe('client brief import', () => {
  it('accepts the verifier brief and keeps its exact IDs, label and use date for checkout', () => {
    const brief = validateBrief(fixture)
    expect(brief).toEqual(fixture)
    expect(
      resolveCheckoutBrief({
        imported: brief,
        client: 'ignored',
        campaign: 'ignored',
        validFrom: '1700000000',
        validUntil: '1800000000',
      }),
    ).toEqual(fixture)
    expect(briefLabelParts('Autumn Launch · Northstar')).toEqual({
      campaign: 'Autumn Launch',
      client: 'Northstar',
    })
    expect(briefLabelParts('Single label')).toEqual({ campaign: 'Single label', client: '' })
  })

  it('reads an uploaded brief file and rejects malformed or out-of-scope briefs', async () => {
    const bytes = readFileSync('fixtures/briefs/a.json')
    const file = new File([bytes], 'brief.json', { type: 'application/json' })
    expect(await readBriefFile(file)).toEqual(fixture)
    await expect(readBriefFile(new File([], 'empty.json'))).rejects.toThrow(/empty/i)
    await expect(readBriefFile(new File(['{'], 'broken.json'))).rejects.toThrow(/JSON/i)

    for (const patch of [
      { schema: 'stemproof/brief/2' },
      { campaignId: fixture.campaignId.toUpperCase() },
      { recipientId: fixture.recipientId.slice(1) },
      { label: '   ' },
      { label: 'Line\nbreak' },
      { label: 'a'.repeat(121) },
      { useCode: 2 },
      { useAt: '01797617837' },
      { useAt: 1797617837 },
      { useAt: '253402300800' },
      { extra: true },
    ]) {
      expect(() => validateBrief({ ...fixture, ...patch }), JSON.stringify(patch)).toThrow()
    }
    expect(() =>
      resolveCheckoutBrief({
        imported: validateBrief(fixture),
        client: '',
        campaign: '',
        validFrom: '1800000000',
        validUntil: '1900000000',
      }),
    ).toThrow(/use date/i)
  })

  it('keeps explicit UTC use seconds and rejects dates outside the half-open window', () => {
    const scope = { client: 'Northstar', campaign: 'Spring', validFrom: '100', validUntil: '200' }
    for (const useAt of ['100','150','199']) expect(resolveCheckoutBrief({ ...scope, useAt }).useAt).toBe(useAt)
    for (const useAt of ['99','200','', 'invalid']) expect(() => resolveCheckoutBrief({ ...scope, useAt })).toThrow(/use date/)
  })

  it('binds manual checkout to the IDs saved with its project version', () => {
    const ids = newBriefIds()
    const scope = { client: 'Northstar', campaign: 'Spring', validFrom: '100', validUntil: '200', useAt: '120' }
    expect(resolveCheckoutBrief({ ...scope, ids })).toMatchObject({ ...ids, useAt: '120' })
    expect(resolveCheckoutBrief({ ...scope, ids: newBriefIds() }).campaignId).not.toBe(ids.campaignId)
  })

  it('creates a fresh brief when no client brief is imported', () => {
    const brief = resolveCheckoutBrief({
      client: 'Northstar',
      campaign: 'Autumn Launch',
      validFrom: '1700000000',
      validUntil: '1800000000',
    })
    expect(brief.schema).toBe('stemproof/brief/1')
    expect(brief.campaignId).toMatch(/^[a-f0-9]{64}$/)
    expect(brief.recipientId).toMatch(/^[a-f0-9]{64}$/)
    expect(brief.campaignId).not.toBe(brief.recipientId)
    expect(brief.label).toBe('Northstar / Autumn Launch')
    expect(brief.useCode).toBe(1)
    expect(brief.useAt).toBe('1700000000')
    expect(() =>
      resolveCheckoutBrief({
        client: '',
        campaign: 'Autumn Launch',
        validFrom: '1700000000',
        validUntil: '1800000000',
      }),
    ).toThrow(/client/i)
  })
})
