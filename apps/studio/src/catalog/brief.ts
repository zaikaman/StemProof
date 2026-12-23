import { limits } from '../../../../packages/protocolLimits.ts'
const MAX_BRIEF_BYTES = limits.record
const MAX_UTC_SECOND = 253402300799n
const HEX_HASH = /^[a-f0-9]{64}$/
const DECIMAL = /^(0|[1-9]\d{0,19})$/
const BRIEF_FIELDS = ['schema', 'campaignId', 'recipientId', 'label', 'useCode', 'useAt'] as const

export type Brief = {
  schema: 'stemproof/brief/1'
  campaignId: string
  recipientId: string
  label: string
  useCode: 1
  useAt: string
}

function hexId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Validate the same fields and canonical values accepted by the Rust verifier. */
export function validateBrief(data: unknown): Brief {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw Error('This file is not a campaign brief.')
  }
  const record = data as Record<string, unknown>
  const keys = Object.keys(record)
  if (
    keys.length !== BRIEF_FIELDS.length ||
    BRIEF_FIELDS.some((field) => !(field in record))
  ) {
    throw Error('This file is not a campaign brief. Import a brief.json file from your client.')
  }
  if (record.schema !== 'stemproof/brief/1') {
    throw Error('Choose a brief with schema stemproof/brief/1.')
  }
  if (typeof record.campaignId !== 'string' || !HEX_HASH.test(record.campaignId)) {
    throw Error('The brief campaign ID must be 64 lowercase hex characters.')
  }
  if (typeof record.recipientId !== 'string' || !HEX_HASH.test(record.recipientId)) {
    throw Error('The brief recipient ID must be 64 lowercase hex characters.')
  }
  if (typeof record.label !== 'string' || !record.label.trim() || [...record.label].length > 120 || /\p{Cc}/u.test(record.label)) {
    throw Error('The brief label must be 1 to 120 characters without control characters.')
  }
  if (record.useCode !== 1 || !Number.isInteger(record.useCode)) {
    throw Error('This brief uses an unsupported use code. Choose a licensing brief.')
  }
  if (typeof record.useAt !== 'string' || !DECIMAL.test(record.useAt) || BigInt(record.useAt) > MAX_UTC_SECOND) {
    throw Error('The brief needs a valid UTC use date in Unix seconds.')
  }
  return {
    schema: 'stemproof/brief/1',
    campaignId: record.campaignId,
    recipientId: record.recipientId,
    label: record.label,
    useCode: 1,
    useAt: record.useAt,
  }
}

export async function readBriefFile(file: File): Promise<Brief> {
  if (!file.size) throw Error('This brief file is empty.')
  if (file.size > MAX_BRIEF_BYTES) throw Error('Choose a brief file no larger than 128 KiB.')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  } catch {
    throw Error('This brief file must be UTF-8 JSON.')
  }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw Error('This brief file is not valid JSON.')
  }
  return validateBrief(data)
}

/** Recover display names from the verifier brief label format "Campaign · Client". */
export function briefLabelParts(label: string): { campaign: string; client: string } {
  const index = label.indexOf(' · ')
  if (index <= 0 || index + 3 >= label.length) return { campaign: label, client: '' }
  return { campaign: label.slice(0, index), client: label.slice(index + 3) }
}

export type BriefIds = Pick<Brief, 'campaignId' | 'recipientId'>

export function newBriefIds(): BriefIds {
  return { campaignId: hexId(), recipientId: hexId() }
}

export function resolveCheckoutBrief(input: {
  ids?: BriefIds | undefined
  useAt?: string | undefined
  imported?: Brief | null | undefined
  client: string
  campaign: string
  validFrom: string
  validUntil: string
}): Brief {
  if (!DECIMAL.test(input.validFrom) || !DECIMAL.test(input.validUntil)) {
    throw Error('Check the license dates.')
  }
  if (BigInt(input.validFrom) >= BigInt(input.validUntil)) {
    throw Error('The license end must be after its start.')
  }
  if (input.imported) {
    const brief = validateBrief(input.imported)
    if (BigInt(brief.useAt) < BigInt(input.validFrom) || BigInt(brief.useAt) >= BigInt(input.validUntil)) {
      throw Error("The client brief's intended use date must fall inside the license dates.")
    }
    return brief
  }
  if (/[\p{Cc}\p{Cf}]/u.test(input.client + input.campaign)) {
    throw Error('Check the campaign brief text.')
  }
  if (!input.client.trim() || !input.campaign.trim()) {
    throw Error('Enter a client and campaign.')
  }
  const useAt = input.useAt ?? input.validFrom
  if (!DECIMAL.test(useAt) || BigInt(useAt) < BigInt(input.validFrom) || BigInt(useAt) >= BigInt(input.validUntil)) {
    throw Error('Choose an intended use date inside the license window.')
  }
  return validateBrief({
    schema: 'stemproof/brief/1',
    campaignId: input.ids?.campaignId ?? hexId(),
    recipientId: input.ids?.recipientId ?? hexId(),
    label: input.client.trim() + ' / ' + input.campaign.trim(),
    useCode: 1,
    useAt,
  })
}
