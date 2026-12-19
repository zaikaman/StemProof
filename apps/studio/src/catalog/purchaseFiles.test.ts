import { expect, test } from 'vitest'
import { purchaseFileName, purchaseReference } from '@stemproof/ui'

const hash = 'dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761'

test('gives every purchase file the same identifiable transaction reference', () => {
  expect(purchaseReference(hash)).toBe('stemproof-dee93ffafadf')
  expect(purchaseFileName(hash, 'private')).toBe('stemproof-dee93ffafadf-licensed.wav')
  expect(purchaseFileName(hash, 'listening')).toBe('stemproof-dee93ffafadf-listening.wav')
  expect(purchaseFileName(hash, 'backup')).toBe('stemproof-dee93ffafadf-evidence.stpf')
  expect(purchaseFileName(hash, 'brief')).toBe('stemproof-dee93ffafadf-brief.json')
  expect(purchaseFileName(hash, 'review-kit')).toBe('stemproof-dee93ffafadf-review-kit.spteam')
  expect(purchaseFileName(hash, 'private', { recut: true, digest: 'abcdef0123456789' }))
    .toBe('stemproof-dee93ffafadf-recut-abcdef01-private.wav')
  expect(purchaseFileName(hash, 'listening', { recut: true, digest: 'abcdef0123456789' }))
    .toBe('stemproof-dee93ffafadf-recut-abcdef01-listening.wav')
  expect(purchaseFileName(hash, 'backup', { recut: true, digest: 'abcdef0123456789' }))
    .toBe('stemproof-dee93ffafadf-recut-abcdef01-evidence.stpf')
})
