import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll } from 'vitest'

// Observe calls across the JS/WASM boundary, including methods on bound classes.
// The original exports object is frozen, so wrap a copy for the binding loader.
const directory = process.env.STEMPROOF_WASM_COVERAGE
if (directory) {
  const prototype = WebAssembly.Instance.prototype
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'exports')!
  const calls = new Set<string>()
  Object.defineProperty(prototype, 'exports', {
    ...descriptor,
    get() {
      const original: WebAssembly.Exports = descriptor.get!.call(this)
      if (!original.review || !original.renderMix) return original
      const wrapped = { ...original }
      for (const [name, fn] of Object.entries(original)) {
        if (typeof fn !== 'function' || name.startsWith('__')) continue
        wrapped[name] = (...args: unknown[]) => {
          calls.add(name)
          return fn(...args)
        }
      }
      return wrapped
    },
  })
  afterAll(() => {
    Object.defineProperty(prototype, 'exports', descriptor)
    if (calls.size) writeFileSync(join(directory, randomUUID() + '.json'), JSON.stringify([...calls]))
  })
}
