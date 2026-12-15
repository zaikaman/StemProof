import { unixSecondsToUtcInput, utcInputToUnixSeconds } from '@stemproof/ui'
import { fields, read, readFile } from './wire'
import type { CommonTerms } from './quote'

export type CampaignBrief = {
  schema: 'stemproof/brief/1'
  label: string
  campaignId: string
  recipientId: string
  useCode: 1
  useAt: string
}

export function validateBrief(value: unknown): CampaignBrief {
  fields(value, ['schema', 'label', 'campaignId', 'recipientId', 'useCode', 'useAt'])
  const b = value as CampaignBrief
  if (
    b.schema !== 'stemproof/brief/1' ||
    b.useCode !== 1 ||
    typeof b.label !== 'string' ||
    !b.label.trim() ||
    b.label.length > 120 ||
    /[\p{Cc}\p{Cf}]/u.test(b.label) ||
    ![b.campaignId, b.recipientId].every((id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)) ||
    typeof b.useAt !== 'string' ||
    !/^(0|[1-9]\d{0,11})$/.test(b.useAt) ||
    utcInputToUnixSeconds(unixSecondsToUtcInput(b.useAt)) !== b.useAt
  )
    throw Error('Choose the original advertising brief from your client.')
  return b
}
export async function readBrief(file: File) {
  return validateBrief(read(await readFile(file)))
}

// Version 1 carries one display label. Keep legacy and ambiguous labels intact.
export function briefNames(b: CampaignBrief) {
  const names = b.label.split(' · ').map((s) => s.trim())
  return names.length === 2 && names.every(Boolean)
    ? { project: names[0]!, client: names[1]! }
    : { project: b.label.trim(), client: '' }
}
export function sameProject(
  b: CampaignBrief,
  ids: Pick<CommonTerms, 'campaignId' | 'recipientId'>,
  title: string,
  client: string,
) {
  const names = briefNames(b)
  return (
    ids.campaignId === b.campaignId &&
    ids.recipientId === b.recipientId &&
    title.trim() === names.project &&
    client.trim() === names.client
  )
}
export function checkBrief(b: CampaignBrief, terms: CommonTerms, title: string, client: string) {
  if (
    !sameProject(b, terms, title, client) ||
    terms.useCode !== b.useCode ||
    BigInt(b.useAt) < BigInt(terms.validFrom) ||
    BigInt(b.useAt) >= BigInt(terms.validUntil)
  )
    throw Error(
      'The invitation and brief disagree. Ask the producer to check the campaign, client and use period before signing.',
    )
}
