import { expect, test } from 'vitest'
import { productionPackage } from './productionPackage'

test('builds a stored ZIP with WAV, backup and README entries', async () => {
  const wav = new Uint8Array([1, 2, 3, 4])
  const backup = new Uint8Array([5, 6])
  const file = productionPackage('My/Campaign name with spaces and a very long tail ' + 'x'.repeat(120), wav, backup)
  expect(file.name.endsWith('-private.zip')).toBe(true)
  expect(file.type).toBe('application/zip')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const view = new DataView(bytes.buffer)
  expect(view.getUint32(0, true)).toBe(0x04034b50)
  expect(view.getUint32(bytes.length - 22, true)).toBe(0x06054b50)
  expect(view.getUint16(bytes.length - 22 + 8, true)).toBe(3)
  const text = new TextDecoder().decode(bytes)
  expect(text).toContain('-master.wav')
  expect(text).toContain('-master.stpf')
  expect(text).toContain('README.txt')
  expect(text).toContain('StemProof private delivery ZIP')
  expect(text).toContain('Keep the listening WAV and private evidence backup')
})
