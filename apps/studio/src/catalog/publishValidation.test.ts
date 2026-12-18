import { describe, expect, it } from 'vitest'
import { evaluatePublishDraft } from './publishValidation'

const baseDraft = {
  hasAudio: true,
  hasWallet: true,
  offlineFile: false,
  title: 'Master A (1)',
  artistName: 'Studio Ensemble',
  bpm: '120',
  tagsInput: 'analog, club',
  price: '2',
  start: '2026-12-18T07:00',
  end: '2027-12-18T07:00',
  agreement: 'The licensed recipient may use this recording.',
  nowMs: Date.parse('2026-12-18T07:01:00Z'),
}

describe('evaluatePublishDraft', () => {
  it('marks a complete draft ready to sign', () => {
    const result = evaluatePublishDraft(baseDraft)
    expect(result.canSign).toBe(true)
    expect(result.blockers).toEqual([])
    expect(result.parsedBpm).toBe(120)
    expect(result.parsedTags).toEqual(['analog', 'club'])
    expect(result.minPriceStroops).toBe('20000000')
  })

  it('reports missing artist when recording, title, terms, and wallet are complete', () => {
    const result = evaluatePublishDraft({ ...baseDraft, artistName: '   ' })
    expect(result.canSign).toBe(false)
    expect(result.grantTermsValid).toBe(true)
    expect(result.blockers.map((b) => b.id)).toEqual(['artist'])
    expect(result.blockers[0]?.message).toBe('Enter the artist or credit name.')
  })

  it('reports all missing prerequisites in workflow order', () => {
    const result = evaluatePublishDraft({
      ...baseDraft,
      hasAudio: false,
      hasWallet: false,
      title: '',
      artistName: '',
    })
    expect(result.canSign).toBe(false)
    expect(result.blockers.map((b) => b.id)).toEqual(['recording', 'title', 'artist', 'wallet'])
    expect(result.recordingBlockers.map((b) => b.id)).toEqual(['recording', 'title', 'artist'])
  })

  it('flags invalid BPM, tags, XLM price, license window, and agreement text', () => {
    const result = evaluatePublishDraft({
      ...baseDraft,
      bpm: '300',
      tagsInput: '1,2,3,4,5,6,7,8,9',
      price: '0',
      end: '2026-12-18T06:00',
      agreement: '   ',
    })
    expect(result.canSign).toBe(false)
    expect(result.grantTermsValid).toBe(false)
    expect(result.fieldErrors.bpm).toBeDefined()
    expect(result.fieldErrors.tags).toBeDefined()
    expect(result.fieldErrors.price).toBeDefined()
    expect(result.fieldErrors.window).toBeDefined()
    expect(result.blockers.find((b) => b.id === 'agreement')?.kind).toBe('missing')
  })

  it('gives an offline wallet hint when running from file:', () => {
    const result = evaluatePublishDraft({ ...baseDraft, hasWallet: false, offlineFile: true })
    expect(result.blockers.find((b) => b.id === 'wallet')?.message).toBe(
      'Open the hosted Studio to connect a wallet.',
    )
  })
})
