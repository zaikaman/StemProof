import { initSync } from '@stemproof/generated/stemproof.js'
import wasm from '@stemproof/generated/stemproof_bg.wasm?url&inline'
import { parts, reason } from '../offers/wire'
import { openOriginal, type Original } from './open'
import { prepareRecut, type Recut } from './session'
import { signRecut } from './sign'
import { saveRecut } from './save'

initSync({ module: Uint8Array.from(atob(wasm.slice(wasm.indexOf(',') + 1)), c => c.charCodeAt(0)) })

export type Selection = Partial<Record<'wav' | 'backup' | 'brief' | 'policy' | 'validators', File>>
export type Request =
  | { action: 'open'; files: Selection }
  | { action: 'cut'; start: number }
  | { action: 'wallet'; digest: string; signature: string }
  | { action: 'sign'; digest: string; key: File; password: string }

async function read(file: File | undefined, limit = 131072) {
  if (!file?.size || file.size > limit) throw Error('Choose a nonempty file within the indicated size limit.')
  return new Uint8Array(await file.arrayBuffer())
}

async function load(files: Selection) {
  return openOriginal({
    wav: await read(files.wav, 40 << 20),
    ...(files.backup && { backup: await read(files.backup, 32 << 20) }),
    brief: await read(files.brief), policy: await read(files.policy), validators: await read(files.validators),
  })
}

let parent: Original | undefined
let draft: Recut | undefined
async function run(request: Request) {
  if (request.action === 'open') {
    parent = draft = undefined
    parent = await load(request.files)
    const { context, pcm, recipe, input } = parent
    const epoch: string = JSON.parse(new TextDecoder().decode(input.policy)).epoch
    const blocked = input.manifest.privateTerms.flatMap((term, i) =>
      term.flags & 64 ? [] : [parts[i] + ' · PERMISSION_DENIED · The grant allows only the fixed original.']
    ).join('\n')
    return { action: 'opened' as const, blocked, context, pcm, recipe, epoch, editor: input.manifest.edition.editor }
  }
  if (!parent) throw Error('Verify the original again.')
  if (request.action === 'cut') {
    draft = undefined
    draft = prepareRecut(parent, request.start)
    const { digest, recipe, pcm, clipped, signals } = draft
    return { action: 'preview' as const, digest, recipe, pcm, clipped, signals }
  }
  const current = draft
  if (!current || request.digest !== current.digest) throw Error('Review the current selection again.')
  const signature = request.action === 'wallet' ? request.signature : await signRecut(parent, current, request.key, request.password, () => draft === current)
  const outputs = saveRecut(parent, current, signature)
  return { action: 'saved' as const, outputs }
}

export type Response = Awaited<ReturnType<typeof run>> | { action: 'error'; detail: string }
self.onmessage = async ({ data }: MessageEvent<{ id: number; request: Request }>) => {
  const { id, request } = data
  try {
    self.postMessage({ id, result: await run(request) })
  } catch (error) {
    self.postMessage({ id, result: { action: 'error', detail: reason(error) } })
  }
}
