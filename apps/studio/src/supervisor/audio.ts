import MixWorker from '../audio/arrangeWorker?worker&inline'
import { loadWasmModule } from '@stemproof/wasm-source'
import { type Session } from '../audio/arrange'

import { validate } from './selection'

export async function render(session: Session, signal: AbortSignal) {
  const { recipe, packed } = validate(session)
  const module = await loadWasmModule()
  signal.throwIfAborted()
  return new Promise<Blob>((resolve, reject) => {
    const worker = new MixWorker()
    function finish() {
      worker.terminate()
      signal.removeEventListener('abort', cancel)
    }
    function cancel() {
      finish()
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
    worker.onerror = () => {
      finish()
      reject(Error('Could not render this preview.'))
    }
    worker.onmessage = ({ data }) => {
      finish()
      if (data.error) reject(Error(data.error))
      else resolve(new Blob([data.wav], { type: 'audio/wav' }))
    }
    worker.postMessage({ module, recipe, packed }, [recipe.buffer, packed.buffer])
  })
}
