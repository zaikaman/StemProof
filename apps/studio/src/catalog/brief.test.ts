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

  it('rejects non-object, missing-field and extra-field briefs with exact messages', () => {
    for (const bad of [null, undefined, 'brief', 7, [], true]) {
      expect(() => validateBrief(bad), String(bad)).toThrow(/^This file is not a campaign brief\.$/)
    }
    for (const field of ['schema', 'campaignId', 'recipientId', 'label', 'useCode', 'useAt'] as const) {
      const swapped: Record<string, unknown> = { ...fixture, extra: true }
      delete swapped[field]
      expect(() => validateBrief(swapped), field).toThrow(
        'This file is not a campaign brief. Import a brief.json file from your client.',
      )
    }
    for (const field of ['schema', 'campaignId', 'recipientId', 'label', 'useCode', 'useAt'] as const) {
      const missing: Record<string, unknown> = { ...fixture }
      delete missing[field]
      expect(() => validateBrief(missing), field).toThrow(
        'This file is not a campaign brief. Import a brief.json file from your client.',
      )
    }
    expect(() => validateBrief({ ...fixture, extra: true })).toThrow(
      'This file is not a campaign brief. Import a brief.json file from your client.',
    )
  })

  it('validates each field with exact messages and boundary values', () => {
    expect(() => validateBrief({ ...fixture, schema: 'stemproof/brief/0' })).toThrow(
      'Choose a brief with schema stemproof/brief/1.',
    )
    expect(() => validateBrief({ ...fixture, campaignId: 1 })).toThrow(
      'The brief campaign ID must be 64 lowercase hex characters.',
    )
    expect(() =>
      validateBrief({ ...fixture, campaignId: { toString: () => fixture.campaignId } }),
    ).toThrow('The brief campaign ID must be 64 lowercase hex characters.')
    expect(() =>
      validateBrief({ ...fixture, recipientId: { toString: () => fixture.recipientId } }),
    ).toThrow('The brief recipient ID must be 64 lowercase hex characters.')
    expect(() => validateBrief({ ...fixture, campaignId: fixture.campaignId + 'a' })).toThrow(
      'The brief campaign ID must be 64 lowercase hex characters.',
    )
    expect(() => validateBrief({ ...fixture, campaignId: 'A' + fixture.campaignId.slice(1) })).toThrow(
      'The brief campaign ID must be 64 lowercase hex characters.',
    )
    expect(() => validateBrief({ ...fixture, campaignId: 'A' + fixture.campaignId })).toThrow(
      'The brief campaign ID must be 64 lowercase hex characters.',
    )
    expect(() => validateBrief({ ...fixture, campaignId: fixture.campaignId.slice(0, 63) })).toThrow(
      'The brief campaign ID must be 64 lowercase hex characters.',
    )
    expect(() => validateBrief({ ...fixture, recipientId: 1 })).toThrow(
      'The brief recipient ID must be 64 lowercase hex characters.',
    )
    expect(() => validateBrief({ ...fixture, recipientId: 'A' + fixture.recipientId.slice(1) })).toThrow(
      'The brief recipient ID must be 64 lowercase hex characters.',
    )
    expect(() => validateBrief({ ...fixture, recipientId: fixture.recipientId + 'a' })).toThrow(
      'The brief recipient ID must be 64 lowercase hex characters.',
    )
    expect(() => validateBrief({ ...fixture, recipientId: 'A' + fixture.recipientId })).toThrow(
      'The brief recipient ID must be 64 lowercase hex characters.',
    )
    expect(() => validateBrief({ ...fixture, recipientId: fixture.recipientId.slice(0, 63) })).toThrow(
      'The brief recipient ID must be 64 lowercase hex characters.',
    )

    const labelMessage = 'The brief label must be 1 to 120 characters without control characters.'
    expect(() => validateBrief({ ...fixture, label: 1 })).toThrow(labelMessage)
    expect(() => validateBrief({ ...fixture, label: '' })).toThrow(labelMessage)
    expect(() => validateBrief({ ...fixture, label: '   ' })).toThrow(labelMessage)
    expect(() => validateBrief({ ...fixture, label: 'x'.repeat(121) })).toThrow(labelMessage)
    expect(validateBrief({ ...fixture, label: 'x'.repeat(120) }).label).toBe('x'.repeat(120))
    expect(() => validateBrief({ ...fixture, label: 'a\u0001b' })).toThrow(labelMessage)

    expect(() => validateBrief({ ...fixture, useCode: 2 })).toThrow(
      'This brief uses an unsupported use code. Choose a licensing brief.',
    )
    expect(() => validateBrief({ ...fixture, useCode: '1' })).toThrow(
      'This brief uses an unsupported use code. Choose a licensing brief.',
    )
    expect(() => validateBrief({ ...fixture, useCode: 1.5 })).toThrow(
      'This brief uses an unsupported use code. Choose a licensing brief.',
    )

    const useAtMessage = 'The brief needs a valid UTC use date in Unix seconds.'
    expect(() => validateBrief({ ...fixture, useAt: 1 })).toThrow(useAtMessage)
    expect(() => validateBrief({ ...fixture, useAt: '0x10' })).toThrow(useAtMessage)
    expect(() => validateBrief({ ...fixture, useAt: '253402300800' })).toThrow(useAtMessage)
    expect(validateBrief({ ...fixture, useAt: '253402300799' }).useAt).toBe('253402300799')
  })

  it('enforces brief file size and UTF-8 decoding with exact errors', async () => {
    const bytes = readFileSync('fixtures/briefs/a.json')
    expect(() => validateBrief(JSON.parse(bytes.toString()))).not.toThrow()
    const oversized = new File([new Uint8Array(128 * 1024 + 1)], 'big.json')
    await expect(readBriefFile(oversized)).rejects.toThrow('Choose a brief file no larger than 128 KiB.')
    const limit = new File([Buffer.concat([bytes, Buffer.alloc(128 * 1024 - bytes.length, 0x20)])], 'limit.json')
    expect(await readBriefFile(limit)).toEqual(fixture)
    const invalidUtf8 = new File([new Uint8Array([0xff, 0xfe, 0xfd])], 'bad-utf8.json')
    await expect(readBriefFile(invalidUtf8)).rejects.toThrow('This brief file must be UTF-8 JSON.')
  })

  it('splits brief labels only when both campaign and client are non-empty', () => {
    expect(briefLabelParts('Campaign · Client')).toEqual({ campaign: 'Campaign', client: 'Client' })
    expect(briefLabelParts(' · Client')).toEqual({ campaign: ' · Client', client: '' })
    expect(briefLabelParts('Campaign · ')).toEqual({ campaign: 'Campaign · ', client: '' })
    expect(briefLabelParts('Campaign · ')).toEqual({ campaign: 'Campaign · ', client: '' })
    expect(briefLabelParts('a · b')).toEqual({ campaign: 'a', client: 'b' })
    expect(briefLabelParts('Campaign · Client · Extra')).toEqual({ campaign: 'Campaign', client: 'Client · Extra' })
    expect(briefLabelParts('')).toEqual({ campaign: '', client: '' })
    expect(briefLabelParts(' · ')).toEqual({ campaign: ' · ', client: '' })
  })

  it('checks license date formats and ordering with exact messages', () => {
    const base = { client: 'Northstar', campaign: 'Spring' }
    for (const bad of [
      { validFrom: '', validUntil: '200' },
      { validFrom: '100', validUntil: '' },
      { validFrom: '0100', validUntil: '200' },
      { validFrom: '100', validUntil: '0200' },
      { validFrom: '100', validUntil: '2e2' },
    ]) {
      expect(() => resolveCheckoutBrief({ ...base, ...bad })).toThrow('Check the license dates.')
    }
    expect(() => resolveCheckoutBrief({ ...base, validFrom: '200', validUntil: '200' })).toThrow(
      'The license end must be after its start.',
    )
    expect(() => resolveCheckoutBrief({ ...base, validFrom: '201', validUntil: '200' })).toThrow(
      'The license end must be after its start.',
    )
  })

  it('accepts imported brief use dates only inside the half-open license window', () => {
    const imported = { ...validateBrief(fixture), useAt: '100' }
    expect(
      resolveCheckoutBrief({ imported, client: '', campaign: '', validFrom: '100', validUntil: '200' }).useAt,
    ).toBe('100')
    expect(
      resolveCheckoutBrief({ imported: { ...imported, useAt: '199' }, client: '', campaign: '', validFrom: '100', validUntil: '200' }).useAt,
    ).toBe('199')
    for (const useAt of ['99', '200']) {
      expect(() =>
        resolveCheckoutBrief({ imported: { ...imported, useAt }, client: '', campaign: '', validFrom: '100', validUntil: '200' }),
      ).toThrow("The client brief's intended use date must fall inside the license dates.")
    }
  })

  it('rejects control characters and trims campaign text for generated briefs', () => {
    const scope = { validFrom: '100', validUntil: '200' }
    expect(() => resolveCheckoutBrief({ ...scope, client: 'North\u0001star', campaign: 'Spring' })).toThrow(
      'Check the campaign brief text.',
    )
    expect(() => resolveCheckoutBrief({ ...scope, client: 'Northstar', campaign: 'Spr\u200Bing' })).toThrow(
      'Check the campaign brief text.',
    )
    expect(() => resolveCheckoutBrief({ ...scope, client: '   ', campaign: 'Spring' })).toThrow(
      'Enter a client and campaign.',
    )
    expect(() => resolveCheckoutBrief({ ...scope, client: 'Northstar', campaign: '   ' })).toThrow(
      'Enter a client and campaign.',
    )
    const padded = resolveCheckoutBrief({
      ...scope,
      client: '  Northstar  ',
      campaign: '  Spring  ',
      useAt: '150',
    })
    expect(padded.label).toBe('Northstar / Spring')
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
