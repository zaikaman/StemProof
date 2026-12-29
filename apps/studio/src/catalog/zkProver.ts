import { provePlonk, type Input } from '../../../../circuits/private-terms/prove'
import pins from '../../../../circuits/private-terms/plonk/manifest.json'

type Update = { progress: number; proof?: Uint8Array } | { error: string }

async function checked(response: Promise<Response>, pin: string) {
  const file = await response
  if (!file.ok) throw Error()
  const data = await file.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  if (Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('') !== pin) throw Error()
  return new Uint8Array(data)
}

export async function generateProof(
  input: Input,
  circuit: Promise<Response>,
  parameters: Promise<Response>,
  notify: (update: Update) => void,
) {
  let loaded = false
  try {
    notify({ progress: 10 })
    const [wasm, key] = await Promise.all([
      checked(circuit, pins.wasm),
      checked(parameters, pins.provingParametersSha256),
    ])
    loaded = true
    notify({ progress: 40 })
    const { wire: proof } = await provePlonk(input, wasm, key, pins.vkHash)
    notify({ progress: 100, proof })
  } catch {
    notify({
      error: loaded
        ? 'The fee, edit rights, use time or brief failed the signed terms. Check the opening and request a corrected offer.'
        : 'Could not load the pinned proof files. Reconnect and retry.',
    })
  }
}
