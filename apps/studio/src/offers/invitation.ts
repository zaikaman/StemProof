import { checkBrief, validateBrief, type CampaignBrief } from './brief'
import { parseOffer, type Offer } from './exchange'
import { parseRequest, type RequestFile } from './quote'
import { encode, fields, read } from './wire'
import type { People } from '../orders/project'

// Keep display information out of the signed protocol. A forwarded file cannot prove identity.
export type Introduction = { project: string; producer: string; client: string; musician: string }
export type SelectedAccount = { displayLabel: string; publicKey: string }
function validateAccount(value: SelectedAccount | null, file: RequestFile | Offer) {
  if (value === null) return
  fields(value, ['displayLabel', 'publicKey'])
  if (
    typeof value.displayLabel !== 'string' ||
    !value.displayLabel.trim() ||
    [...value.displayLabel].length > 120 ||
    /[\p{Cc}\p{Cf}]/u.test(value.displayLabel) ||
    typeof value.publicKey !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.publicKey)
  )
    throw Error('Invalid account details. Ask the producer to check the roster.')
  if (file.schema === 'stemproof/offer/1' && file.purchase.items[file.slot]!.musician !== value.publicKey)
    throw Error('The selected account differs from the quote signer. Ask the producer for a corrected offer.')
}

export function introduce(
  file: RequestFile | Offer,
  title: string | undefined,
  people: People | undefined,
  brief: CampaignBrief | undefined,
  selected: SelectedAccount | null,
) {
  const introduction: Introduction = {
    project: title?.trim() ?? '',
    producer: people?.producer.trim() ?? '',
    client: people?.client.trim() ?? '',
    musician: people?.musicians[file.slot]?.name.trim() ?? '',
  }
  if (brief)
    checkBrief(
      brief,
      file.schema === 'stemproof/request/1' ? file.terms : file.privateTerms,
      introduction.project,
      introduction.client,
    )
  // Preserve anonymous open requests for standalone editors.
  if (!selected && !brief && !Object.values(introduction).some(Boolean)) return file
  validate(introduction)
  const account = selected && { displayLabel: selected.displayLabel, publicKey: selected.publicKey }
  validateAccount(account, file)
  return { schema: 'stemproof/invitation/3', introduction, brief: brief ?? null, account, file }
}

function validate(info: Introduction) {
  fields(info, ['project', 'producer', 'client', 'musician'])
  for (const name of Object.values(info)) {
    if (typeof name !== 'string' || name.length > 120 || /[\p{Cc}\p{Cf}]/u.test(name))
      throw Error('Use a name under 121 characters without hidden characters.')
  }
}

export function openInvitation(raw: string) {
  const input = read(raw) as {
    schema?: string
    introduction: Introduction
    file: unknown
    brief?: unknown
    account: SelectedAccount | null
  }
  let introduction: Introduction | undefined
  let brief: CampaignBrief | undefined
  let account: SelectedAccount | null | undefined
  if (
    input?.schema === 'stemproof/invitation/1' ||
    input?.schema === 'stemproof/invitation/2' ||
    input?.schema === 'stemproof/invitation/3'
  ) {
    const selected = input.schema === 'stemproof/invitation/3'
    const paired = input.schema === 'stemproof/invitation/2'
    fields(input, [
      'schema',
      'introduction',
      'file',
      ...(selected ? ['account', 'brief'] : paired ? ['brief'] : []),
    ])
    if (paired || (selected && input.brief !== null)) brief = validateBrief(input.brief)
    if (selected) account = input.account
    validate(input.introduction)
    introduction = input.introduction
    raw = encode(input.file)
  }
  const header = read(raw) as { schema?: string }
  const file =
    header?.schema === 'stemproof/request/1'
      ? parseRequest(raw)
      : header?.schema === 'stemproof/offer/1'
        ? parseOffer(raw)
        : null
  if (!file)
    throw Error(
      'Choose the request or final offer from your producer. Keep your private signing key separate.',
    )
  if (brief && introduction)
    checkBrief(
      brief,
      file.schema === 'stemproof/request/1' ? file.terms : file.privateTerms,
      introduction.project,
      introduction.client,
    )
  if (account !== undefined) validateAccount(account, file)
  return { introduction, brief, file, account }
}
