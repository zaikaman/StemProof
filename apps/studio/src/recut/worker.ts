import { limits } from '../../../../packages/protocolLimits.ts'
import { initSync } from '@stemproof/generated/stemproof.js'
import { parts, reason } from '../export/wire'
import { openOriginal, type Original } from './open'
import { prepareRecut, type Recut } from './session'
import { saveRecut } from './save'

let initialized = false

export type Selection = Partial<Record<'wav' | 'backup' | 'brief' | 'policy' | 'validators', File>>
export type Request =
  | { action: 'open'; files: Selection }
  | { action: 'cut'; start: number }
  | { action: 'wallet'; digest: string; signature: string }

async function read(file: File | undefined, limit: number = limits.record) {
  if (!file?.size || file.size > limit) throw Error('Choose a nonempty file within the indicated size limit.')
  return new Uint8Array(await file.arrayBuffer())
}

async function load(files: Selection) {
  return openOriginal({
    wav: await read(files.wav, limits.wav),
    ...(files.backup && { backup: await read(files.backup, limits.evidence) }),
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
  const signature = request.signature
  const outputs = saveRecut(parent, current, signature)
  return { action: 'saved' as const, outputs }
}

export type Response = Awaited<ReturnType<typeof run>> | { action: 'error'; detail: string }
self.onmessage = async ({ data }: MessageEvent<{ id: number; request: Request; wasmModule?: WebAssembly.Module }>) => {
  const { id, request, wasmModule } = data
  try {
    if (!initialized) {
      if (!wasmModule) throw Error('Missing WASM module')
      initSync({ module: wasmModule })
      initialized = true
    }
    self.postMessage({ id, result: await run(request) })
  } catch (error) {
    self.postMessage({ id, result: { action: 'error', detail: reason(error) } })
  }
}
