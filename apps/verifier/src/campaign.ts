export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return (
      '{' +
      Object.keys(obj)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(obj[k]))
        .join(',') +
      '}'
    )
  }
  if (typeof value !== 'string' && !Number.isSafeInteger(value) && value !== null)
    throw Error('Invalid campaign')
  return JSON.stringify(value)
}
import index from '../../../fixtures/index.json'
import { sha256, type Inputs } from './files'

const schema = 'stemproof/check/1'
export const replayPolicies = new WeakSet<File>()

export function download(file: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}

export async function saveExample(
  files: Required<Pick<Inputs, 'brief' | 'policy' | 'validators'>>,
  campaign: string,
) {
  const data = {
    schema,
    kind: 'replay',
    campaign,
    brief: await files.brief.text(),
    policy: await files.policy.text(),
    validators: await files.validators.text(),
  }
  download(new Blob([canonical(data)]), 'Campaign ' + campaign + '.spcheck')
}

export async function pinned(path: string, bytes: Uint8Array<ArrayBuffer>) {
  const expected = index.artifacts.find((entry) => entry.path === path)
  return !!expected && expected.sha256 === (await sha256(bytes))
}

export async function openCampaign(files: File[]): Promise<Inputs> {
  const checks = files.filter((f) => /\.spcheck$/i.test(f.name))
  const wavs = files.filter((f) => /\.wav$/i.test(f.name)).sort((a, b) => a.name.localeCompare(b.name))
  const file = checks[0]
  if (
    checks.length !== 1 ||
    !file ||
    file.size > 1048576 ||
    wavs.length > 2 ||
    files.length !== 1 + wavs.length
  )
    throw Error('Choose one Campaign.spcheck and up to two WAVs.')
  const text = await file.text()
  const data = JSON.parse(text)
  if (data.schema !== schema || canonical(data) !== text) throw Error('Invalid campaign')
  const audio = { ...(wavs[0] && { 'wav-a': wavs[0] }), ...(wavs[1] && { 'wav-b': wavs[1] }) }
  if (data.kind !== 'replay' || Object.keys(data).length !== 6 || !['A', 'B'].includes(data.campaign))
    throw Error('Unknown campaign')
  const result: Inputs = { ...audio }
  for (const [key, path] of [
    ['brief', 'briefs/' + data.campaign.toLowerCase() + '.json'],
    ['policy', 'trust/policy.json'],
    ['validators', 'trust/validators.toml'],
  ] as const) {
    if (typeof data[key] !== 'string' || !(await pinned(path, new TextEncoder().encode(data[key]))))
      throw Error('Replay changed')
    result[key] = new File([data[key]], path.split('/')[1]!)
  }
  replayPolicies.add(result.policy!)
  return result
}
