import index from '../../../fixtures/index.json'
import {
  authenticate,
  canonical,
  projectScope,
  provisionedRoots,
  type Managed,
  type Root,
} from '@stemproof/ui'
import { provenance, sha256, type Inputs } from './files'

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

export function saveCampaign(managed: Managed) {
  if (!managed.packet.payload.brief) throw Error('Missing client confirmation')
  download(new Blob([canonical({ schema, kind: 'managed', packet: managed.packet })]), 'Campaign.spcheck')
}

export function managedInputs(m: Managed) {
  provenance.set(m.files.policy, m)
  return {
    ...m.files,
    ...(m.packet.payload.brief && { brief: new File([m.packet.payload.brief], 'Client campaign.json') }),
  }
}

export async function pinned(path: string, bytes: Uint8Array<ArrayBuffer>) {
  const expected = index.artifacts.find((entry) => entry.path === path)
  return !!expected && expected.sha256 === (await sha256(bytes))
}

export async function openCampaign(files: File[], roots: Root[] = provisionedRoots()): Promise<Inputs> {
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
  if (data.kind === 'managed' && Object.keys(data).length === 3) {
    const managed = await authenticate(data.packet, roots, projectScope(), true)
    if (!managed.packet.payload.brief) throw Error('Unconfirmed campaign')
    return { ...managedInputs(managed), ...audio }
  }
  if (
    data.kind !== 'replay' ||
    projectScope() ||
    Object.keys(data).length !== 6 ||
    !['A', 'B'].includes(data.campaign)
  )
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
