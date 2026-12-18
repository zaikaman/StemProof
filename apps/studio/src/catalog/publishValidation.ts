import { parseXlm } from '../orders/money'

export type PublishBlockerId =
  | 'recording'
  | 'title'
  | 'artist'
  | 'bpm'
  | 'tags'
  | 'price'
  | 'window'
  | 'agreement'
  | 'wallet'

export interface PublishBlocker {
  id: PublishBlockerId
  label: string
  message: string
  panel: 'recording' | 'terms'
  kind: 'missing' | 'invalid'
}

export interface PublishDraftInput {
  hasAudio: boolean
  hasWallet: boolean
  offlineFile: boolean
  title: string
  artistName: string
  bpm: string
  tagsInput: string
  price: string
  start: string
  end: string
  agreement: string
  nowMs?: number
}

export interface PublishValidationResult {
  blockers: PublishBlocker[]
  recordingBlockers: PublishBlocker[]
  fieldErrors: Partial<Record<PublishBlockerId, string>>
  parsedBpm: number | null
  parsedTags: string[]
  minPriceStroops: string | null
  grantTermsValid: boolean
  canSign: boolean
}

export function evaluatePublishDraft(input: PublishDraftInput): PublishValidationResult {
  const blockers: PublishBlocker[] = []
  const fieldErrors: Partial<Record<PublishBlockerId, string>> = {}
  const nowMs = input.nowMs ?? Date.now()

  const add = (blocker: PublishBlocker) => {
    blockers.push(blocker)
    if (blocker.kind === 'invalid') {
      fieldErrors[blocker.id] = blocker.message
    }
  }

  if (!input.hasAudio) {
    add({
      id: 'recording',
      label: 'WAV recording',
      message: 'Drop or choose a WAV recording.',
      panel: 'recording',
      kind: 'missing',
    })
  }

  if (!input.title.trim()) {
    add({
      id: 'title',
      label: 'Title',
      message: 'Enter a title for this stem.',
      panel: 'recording',
      kind: 'missing',
    })
  }

  if (!input.artistName.trim()) {
    add({
      id: 'artist',
      label: 'Artist',
      message: 'Enter the artist or credit name.',
      panel: 'recording',
      kind: 'missing',
    })
  }

  let parsedBpm: number | null = null
  if (input.bpm.trim()) {
    const n = Number(input.bpm.trim())
    if (!Number.isInteger(n) || n < 40 || n > 240) {
      add({
        id: 'bpm',
        label: 'BPM',
        message: 'Enter a whole BPM between 40 and 240, or leave BPM blank.',
        panel: 'recording',
        kind: 'invalid',
      })
    } else {
      parsedBpm = n
    }
  }

  const parsedTags: string[] = []
  const seenTags = new Set<string>()
  let tagError = ''
  for (const part of input.tagsInput.split(',')) {
    const tag = part.trim()
    if (!tag) continue
    if (tag.length > 24 || /\p{Cc}/u.test(tag)) {
      tagError = 'Each tag must be 1 to 24 characters without control characters.'
      break
    }
    const key = tag.toLowerCase()
    if (!seenTags.has(key)) {
      seenTags.add(key)
      parsedTags.push(tag)
    }
  }
  if (!tagError && parsedTags.length > 8) {
    tagError = 'Enter at most 8 tags.'
  }
  if (tagError) {
    add({
      id: 'tags',
      label: 'Tags',
      message: tagError,
      panel: 'recording',
      kind: 'invalid',
    })
  }

  let minPriceStroops: string | null = null
  const trimmedPrice = input.price.trim()
  if (!trimmedPrice) {
    add({
      id: 'price',
      label: 'Minimum XLM',
      message: 'Enter a positive price in XLM.',
      panel: 'terms',
      kind: 'missing',
    })
  } else {
    try {
      const stroops = parseXlm(trimmedPrice)
      if (stroops === 0n) {
        add({
          id: 'price',
          label: 'Minimum XLM',
          message: 'Enter a price above 0 XLM (up to 7 decimal places).',
          panel: 'terms',
          kind: 'invalid',
        })
      } else {
        minPriceStroops = stroops.toString()
      }
    } catch {
      add({
        id: 'price',
        label: 'Minimum XLM',
        message: 'Enter a valid XLM price with up to 7 decimal places.',
        panel: 'terms',
        kind: 'invalid',
      })
    }
  }

  const startMs = input.start ? Date.parse(input.start + 'Z') : NaN
  const endMs = input.end ? Date.parse(input.end + 'Z') : NaN
  let windowValid = true
  if (!input.start || !input.end) {
    windowValid = false
    add({
      id: 'window',
      label: 'License dates',
      message: 'Set both start and end dates in UTC.',
      panel: 'terms',
      kind: 'missing',
    })
  } else if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !(endMs > Math.max(nowMs, startMs))) {
    windowValid = false
    add({
      id: 'window',
      label: 'License dates',
      message: 'End date must be in the future and after the start date.',
      panel: 'terms',
      kind: 'invalid',
    })
  }

  let agreementValid = true
  if (!input.agreement.trim()) {
    agreementValid = false
    add({
      id: 'agreement',
      label: 'License agreement',
      message: 'Enter license agreement terms.',
      panel: 'terms',
      kind: 'missing',
    })
  } else if (
    new TextEncoder().encode(input.agreement).length > 16384 ||
    /\p{Cc}/u.test(input.agreement.replace(/[\t\n\r]/g, ''))
  ) {
    agreementValid = false
    add({
      id: 'agreement',
      label: 'License agreement',
      message: 'Enter up to 16,384 bytes of agreement text.',
      panel: 'terms',
      kind: 'invalid',
    })
  }

  if (!input.hasWallet) {
    add({
      id: 'wallet',
      label: 'Wallet',
      message: input.offlineFile
        ? 'Open the hosted Studio to connect a wallet.'
        : 'Connect a wallet to sign.',
      panel: 'terms',
      kind: 'missing',
    })
  }

  const recordingBlockers = blockers.filter((b) => b.panel === 'recording')
  const grantTermsValid = Boolean(minPriceStroops && windowValid && agreementValid)

  return {
    blockers,
    recordingBlockers,
    fieldErrors,
    parsedBpm,
    parsedTags,
    minPriceStroops,
    grantTermsValid,
    canSign: blockers.length === 0,
  }
}
