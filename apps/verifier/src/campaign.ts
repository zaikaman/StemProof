import { limits } from '../../../packages/protocolLimits.ts'
import { readReviewKit } from '@stemproof/ui'
import type { Inputs } from './files'

export function download(file: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}

async function classifyJson(file: File): Promise<'brief' | 'policy'> {
  if (file.size > limits.record) throw Error('Choose a file no larger than 128 KiB.')
  try {
    const data = JSON.parse(await file.text()) as { schema?: unknown }
    if (typeof data?.schema === 'string') {
      if (data.schema.startsWith('stemproof/policy/')) return 'policy'
      if (data.schema.startsWith('stemproof/brief/')) return 'brief'
    }
  } catch {
    /* Let the Rust verifier report malformed JSON unless filenames collide. */
  }
  return /policy/i.test(file.name) ? 'policy' : 'brief'
}

export async function openVerifierFiles(files: File[], previous: Inputs): Promise<Inputs> {
  const wavs: File[] = []
  const backups: File[] = []
  const kits: File[] = []
  const tomls: File[] = []
  const jsons: File[] = []

  for (const file of files) {
    if (/\.(wav|flac)$/i.test(file.name)) wavs.push(file)
    else if (/\.stpf$/i.test(file.name)) backups.push(file)
    else if (/\.spteam$/i.test(file.name)) kits.push(file)
    else if (/\.toml$/i.test(file.name)) tomls.push(file)
    else if (/\.json$/i.test(file.name)) jsons.push(file)
    else {
      throw Error(
        'Unsupported file type. Choose WAV or FLAC masters, .stpf backups, brief.json, review-kit.spteam, policy.json, or validators.toml.',
      )
    }
  }

  if (wavs.length > 2) throw Error('Choose up to two WAV or FLAC masters.')
  if (backups.length > 2) throw Error('Choose up to two .stpf backups.')
  if (kits.length > 1) throw Error('Choose one review kit (.spteam).')
  if (tomls.length > 1) throw Error('Choose one validators.toml file.')
  if (jsons.length > 2) throw Error('Choose at most brief.json and policy.json.')

  let kit: { policy: File; validators: File } | undefined
  if (kits[0]) {
    if (tomls.length) {
      throw Error('Choose either review-kit.spteam or separate policy.json and validators.toml.')
    }
    try {
      kit = await readReviewKit(kits[0])
    } catch {
      throw Error('This kit could not be opened. Get a fresh copy from a trusted source.')
    }
  }

  let brief: File | undefined
  let policy: File | undefined
  for (const file of jsons) {
    const kind = await classifyJson(file)
    if (kind === 'policy') {
      if (kit) {
        throw Error('Choose either review-kit.spteam or separate policy.json and validators.toml.')
      }
      if (policy) throw Error('Choose only one policy.json file.')
      policy = file
    } else {
      if (brief) throw Error('Choose only one brief.json file.')
      brief = file
    }
  }

  const validators = tomls[0]
  const next: Inputs = { ...previous }

  wavs.sort((a, b) => a.name.localeCompare(b.name))
  backups.sort((a, b) => a.name.localeCompare(b.name))

  if (wavs.length) {
    const [first, second] = wavs
    if (first) next['wav-a'] = first
    if (second) next['wav-b'] = second
    else delete next['wav-b']
    delete next['backup-a']
    delete next['backup-b']
  }

  if (backups.length === 2) {
    const [first, second] = backups
    if (first) next['backup-a'] = first
    if (second) next['backup-b'] = second
  } else if (backups.length === 1) {
    const backup = backups[0]!
    const stem = (f?: File) => f?.name.replace(/\.[^.]+$/, '').toLowerCase()
    const bStem = stem(backup)
    if (next['wav-b'] && bStem && bStem === stem(next['wav-b']) && bStem !== stem(next['wav-a'])) {
      next['backup-b'] = backup
    } else {
      next['backup-a'] = backup
    }
  }

  if (kit) {
    next.policy = kit.policy
    next.validators = kit.validators
  } else {
    if (policy) next.policy = policy
    if (validators) next.validators = validators
  }
  if (brief) next.brief = brief

  return next
}
