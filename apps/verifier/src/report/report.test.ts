/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { beforeAll, describe, expect, test } from 'vitest'
import * as core from '@stemproof/generated/stemproof.js'
import { fonts, lines, needsEscaping } from './fonts'
import { permissions, snapshot } from './model'
import { agreementHash, isVerified, original } from './originals'
import { createPdf } from './pdf'
import type { Review } from '../types'

const read = (path: string) => readFileSync('fixtures/' + path)
let clean: Review

beforeAll(async () => {
  core.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  clean = JSON.parse(core.review(
    read('masters/a.wav'), undefined, read('briefs/a.json'), read('trust/policy.json'), read('trust/validators.toml'),
  )) as Review
})

describe('report originals', () => {
  test('checks agreement signature evidence per slot', () => {
    expect(isVerified(clean.report, 0)).toBe(true)
    expect(isVerified(clean.report, 1)).toBe(true)
    expect(isVerified(clean.report, 2)).toBe(true)
    const missingTerms = structuredClone(clean.report)
    missingTerms.findings = missingTerms.findings.filter(
      f => !(f.check === 'signatures' && f.target === 'slot:1' && f.reason === 'TERMS_MATCH'),
    )
    expect(isVerified(missingTerms, 1)).toBe(false)
    const failed = structuredClone(clean.report)
    failed.findings.push({
      check: 'signatures', target: 'slot:2', status: 'fail', reason: 'GRANT_INVALID', detail: '', expected: null, actual: null,
    })
    expect(isVerified(failed, 2)).toBe(false)
  })

  test('builds agreement files and hashes their text', async () => {
    const verified = original(0, 'terms', true)
    expect(verified.name).toBe('agreement-0-verified.txt')
    expect(verified.verified).toBe(true)
    expect(new TextDecoder().decode(verified.bytes)).toBe('terms')
    expect(original(2, 'terms', false).name).toBe('agreement-2-unverified.txt')
    expect(() => original(-1, 'x', true)).toThrow(RangeError)
    expect(() => original(3, 'x', true)).toThrow(RangeError)
    expect(() => original(1.5, 'x', true)).toThrow(RangeError)
    expect(await agreementHash('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})

describe('report model', () => {
  test('describes permission bits, extras and invalid reserved bits', () => {
    expect(permissions(0)).toBe('None')
    expect(permissions(1)).toBe('listening distribution')
    expect(permissions(2)).toBe('source handoff')
    expect(permissions(127)).toBe(
      'listening distribution, source handoff, trim, offset, gain, mute, recut',
    )
    expect(permissions(128)).toBe('None (human review required)')
    expect(permissions(255)).toBe(
      'listening distribution, source handoff, trim, offset, gain, mute, recut (human review required)',
    )
    expect(permissions(511)).toBe(
      'listening distribution, source handoff, trim, offset, gain, mute, recut (human review required) (invalid reserved flags)',
    )
  })

  test('snapshots a complete certified review with manifest details', async () => {
    const model = await snapshot(clean, 'Example files.')
    expect(model.overall).toBe('pass')
    expect(model.failed).toBe(0)
    expect(model.unknown).toBe(0)
    expect(Object.isFrozen(model)).toBe(true)
    expect(model.sections.map(s => s.title)).toEqual([
      'Verification inputs',
      'Requested use',
      'Review evidence',
      'Matched payments',
      'All findings',
      'Slot 0 / Drums',
      'Slot 1 / Bass',
      'Slot 2 / Keys',
    ])
    const inputFields = model.sections[0]!.fields
    expect(inputFields[1]!.text).toBe('Example files.')
    expect(model.sections[1]!.fields).toEqual([
      { label: 'Campaign', text: clean.report.context.campaignId },
      { label: 'Recipient', text: clean.report.context.recipientId },
      { label: 'Use', text: 'Advertising campaign (1)' },
      { label: 'Use at', text: new Date(Number(clean.report.context.useAt) * 1000).toISOString() },
    ])
    expect(model.sections[2]!.fields).toContainEqual({ label: 'Backup used', text: 'No' })
    expect(model.sections[3]!.fields.some(f => f.label === 'Slot 0 amount')).toBe(true)
    expect(model.sections[5]!.fields.some(f => f.label === 'Agreement status' && f.text === 'Verified signature and commitment')).toBe(true)
    expect(model.sections[4]!.fields.some(f => f.label === 'Detail')).toBe(true)
    expect(await snapshot(clean)).toEqual(expect.objectContaining({
      sections: expect.any(Array),
    }))
  })

  test('snapshots uncertified and manifest-free reviews with unavailable values', async () => {
    const noManifest: Review = { report: structuredClone(clean.report), manifest: null }
    const context = noManifest.report.context
    context.campaignId = null
    context.recipientId = null
    context.useCode = 2
    context.useAt = '999999999999999999'
    context.editionDigest = null
    context.masterDigest = null
    context.orderDigest = null
    context.policyId = null
    context.policyHash = null
    context.policyDate = null
    context.networkId = null
    context.txHash = null
    context.ledger = null
    context.purchasedAt = null
    context.transfers = null
    noManifest.report.overall = 'unknown'
    noManifest.report.findings = [
      { check: 'scope', target: 'package', status: 'unknown', reason: 'NO_BRIEF', detail: '', expected: null, actual: null },
      { check: 'audio', target: 'package', status: 'fail', reason: 'BAD', detail: 'broken', expected: 'a', actual: 'b' },
    ]
    const model = await snapshot(noManifest)
    expect(model.overall).toBe('unknown')
    expect(model.failed).toBe(1)
    expect(model.unknown).toBe(1)
    expect(model.sections.map(s => s.title)).toEqual([
      'Verification inputs',
      'Requested use',
      'Review evidence',
      'Payment claims / not certified',
      'All findings',
    ])
    expect(model.sections[1]!.fields[0]!.text).toBe('Unavailable')
    expect(model.sections[1]!.fields[2]!.text).toBe('2')
    expect(model.sections[1]!.fields[3]!.text).toBe('999999999999999999 UTC seconds')
    expect(model.sections[2]!.fields[0]!.text).toBe('Unavailable')
    expect(model.sections[3]!.fields[0]!.text).toBe('Unavailable')
    expect(model.sections[4]!.fields).toContainEqual({ label: 'scope / package', text: 'UNKNOWN  NO_BRIEF' })
    expect(model.sections[4]!.fields).toContainEqual({ label: 'Detail', text: 'broken' })
  })

  test('snapshots an uncertified manifest with fallback payment fields', async () => {
    const review: Review = structuredClone(clean)
    review.report.overall = 'fail'
    review.report.context.networkId = null
    review.report.context.txHash = null
    review.report.context.transfers = []
    for (const finding of review.report.findings) {
      if (finding.check === 'settlement') finding.status = 'fail'
    }
    const model = await snapshot(review)
    const payments = model.sections[3]!.fields
    expect(payments[0]!.text).toBe(clean.manifest!.purchase.networkId)
    expect(payments[1]!.text).toBe(clean.manifest!.edition.transactionHash)
    expect(payments.filter(f => f.label.endsWith('amount')).map(f => f.text))
      .toEqual(clean.manifest!.purchase.items.map(item => item.price + ' stroops'))
    expect(payments.filter(f => f.label === 'Payee').map(f => f.text))
      .toEqual(clean.manifest!.purchase.items.map(item => item.payee))
  })

  test('snapshots certified manifest-free USDC transfers with CAP-84 routing IDs', async () => {
    const usdcAsset = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'
    const review: Review = { report: structuredClone(clean.report), manifest: null }
    review.report.context.asset = usdcAsset
    review.report.context.assetSymbol = 'USDC'
    review.report.context.payeeMuxIds = ['70001']
    review.report.context.transfers = [{ payee: 'WTEST', stroops: '10000', payeeMuxId: '70001' }]
    review.report.findings = [
      { check: 'settlement', target: 'order', status: 'pass', reason: 'TRANSFERS_MATCH', detail: '', expected: null, actual: null },
    ]
    const model = await snapshot(review)
    const payments = model.sections[3]!
    expect(payments.title).toBe('Matched payments')
    expect(payments.fields).toContainEqual({ label: 'Settlement asset', text: `USDC (${usdcAsset})` })
    expect(payments.fields).toContainEqual({ label: 'Transfer 1 amount', text: '10000 USDC base units' })
    expect(payments.fields).toContainEqual({ label: 'Treasury routing ID', text: '70001' })
  })
})

describe('PDF report', () => {
  test('validates printable ASCII coverage and constructs fonts', async () => {
    const doc = await PDFDocument.create()
    const { body, fixed, glyphs } = await fonts(doc)
    expect(body.widthOfTextAtSize('A', 10)).toBeGreaterThan(0)
    expect(fixed.widthOfTextAtSize('A', 10)).toBeGreaterThan(0)
    expect(glyphs.has(65)).toBe(true)

    const missingGlyphDoc = {
      registerFontkit() {},
      embedFont: async () => ({ getCharacterSet: () => [] }),
    }
    await expect(fonts(missingGlyphDoc as unknown as PDFDocument)).rejects.toThrow('Incomplete printable ASCII fallback')
  })

  test('decides escaping and wraps escaped and multiline text', () => {
    expect(needsEscaping('Plain ASCII 123', new Set(Array(128).keys()))).toBe(false)
    expect(needsEscaping('line\nfeed', new Set(Array(128).keys()))).toBe(true)
    expect(needsEscaping('é', new Set([233]))).toBe(false)
    expect(needsEscaping('e\u0301', new Set([101, 769]))).toBe(true)
    expect(needsEscaping('\u200b', new Set([8203]))).toBe(true)
    expect(needsEscaping('ع', new Set([1593]))).toBe(true)
    expect(needsEscaping('A', new Set())).toBe(true)

    expect([...lines('abcdef', false, 2)]).toEqual(['ab', 'cd', 'ef'])
    expect([...lines('Private licensed WAV or listening WAV with private evidence backup, embedded claims', false, 75)]).toEqual([
      'Private licensed WAV or listening WAV with private evidence backup,',
      'embedded claims',
    ])
    expect([...lines('ab cd', false, 2)]).toEqual(['ab', 'cd'])
    expect([...lines(' leading', false, 4)]).toEqual([' lea', 'ding'])
    expect([...lines('', false, 2)]).toEqual([])
    expect([...lines('A\n', true, 12)]).toEqual(['U+0041', 'U+000A'])
    const wrapped = [...lines('A\u{1f600}B', true, 10)]
    expect(wrapped).toEqual(['U+0041', 'U+1F600', 'U+0042'])
    expect([...lines('AB', true, 12)]).toEqual(['U+0041', 'U+0042'])
    expect([...lines('AB', true, 13)]).toEqual(['U+0041 U+0042'])
    expect([...lines('', true, 12)]).toEqual([])
  })

  test('creates PDFs with page breaks and escaped Unicode', async () => {
    const simple = await createPdf(clean, 'Example input summary.')
    expect(new TextDecoder().decode(simple.slice(0, 5))).toBe('%PDF-')
    expect(simple.byteLength).toBeGreaterThan(1000)

    const long: Review = structuredClone(clean)
    long.manifest!.privateTerms[0]!.agreement = '山田あき张伟 '.repeat(120) + 'علي حسن'
    long.manifest!.privateTerms[1]!.agreement = 'Plain ASCII agreement '.repeat(220)
    long.report.context.campaignId = 'C'.repeat(500) + ' and more'
    long.report.findings = Array.from({ length: 45 }, (_, i) => ({
      check: 'scope',
      target: 'slot:' + (i % 3),
      status: i % 3 === 0 ? 'fail' : 'pass',
      reason: 'LONG_REASON_' + 'X'.repeat(80),
      detail: i % 2 ? '长详细说明'.repeat(60) : 'ASCII detail '.repeat(140),
      expected: i % 2 ? '期待值'.repeat(30) : null,
      actual: 'actual'.repeat(40),
    }))
    const paged = await createPdf(long, 'Long summary\nwith newline')
    expect(new TextDecoder().decode(paged.slice(0, 5))).toBe('%PDF-')
    expect(paged.byteLength).toBeGreaterThan(simple.byteLength)
  }, 30_000) // Subsetting embedded fonts for multi-page PDFs under V8 coverage can exceed 5s.

  test('renders PQ, CAP-0071, and Asset badges together on page 1', async () => {
    const combined: Review = structuredClone(clean)
    combined.report.context.pqAlgorithm = 'ML-DSA-44'
    combined.report.context.smartAccount = 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S'
    combined.report.context.assetSymbol = 'USDC'
    const pdfBytes = await createPdf(combined, 'Combined badges test.')
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const task = getDocument({ data: pdfBytes, useSystemFonts: true })
    const doc = await task.promise
    try {
      const page1 = await doc.getPage(1)
      const content = await page1.getTextContent()
      const text = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
      expect(text).toContain('PQ: ML-DSA-44')
      expect(text).toContain('CAP-0071: CD7YFPRV4Q')
      expect(text).toContain('Asset: USDC')
    } finally {
      await task.destroy()
    }
  }, 30_000)
})
