// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushWorkspace, registerDraft, registerUpload } from './flush'

const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { value, configurable: true })
}

afterEach(() => {
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  vi.useRealTimers()
})

describe('workspace flush', () => {
  test('runs registered drafts and upload when online', async () => {
    setOnline(true)
    const order: string[] = []
    const removeDraft = registerDraft(async () => { order.push('draft') })
    const removeUpload = registerUpload(async () => { order.push('upload') })
    try {
      await flushWorkspace()
      expect(order).toEqual(['draft', 'upload'])
    } finally {
      removeDraft()
      removeUpload()
    }
    await flushWorkspace()
    expect(order).toEqual(['draft', 'upload'])
  })

  test('skips upload when offline or replaced during drafts', async () => {
    setOnline(false)
    let uploads = 0
    const removeUpload = registerUpload(async () => { uploads++ })
    const removeDraft = registerDraft(async () => {})
    try {
      await flushWorkspace()
      expect(uploads).toBe(0)
    } finally {
      removeDraft()
      removeUpload()
    }

    setOnline(true)
    let stale = 0
    let fresh = 0
    const removeStale = registerUpload(async () => { stale++ })
    const removeFreshBox = { fn: () => {} }
    const removeDraft2 = registerDraft(async () => {
      removeFreshBox.fn = registerUpload(async () => { fresh++ })
    })
    try {
      await flushWorkspace()
      expect(stale).toBe(0)
      expect(fresh).toBe(0)
    } finally {
      removeDraft2()
      removeStale()
      removeFreshBox.fn()
    }

    let later = 0
    const removeFirst = registerUpload(async () => { later++ })
    removeFirst()
    const removeSecond = registerUpload(async () => { later += 10 })
    try {
      await flushWorkspace()
      expect(later).toBe(10)
    } finally {
      removeSecond()
    }
  })

  test('stops waiting for a stalled upload after five seconds', async () => {
    setOnline(true)
    vi.useFakeTimers()
    let finished = false
    const removeUpload = registerUpload(() => new Promise<void>(() => {}))
    try {
      const pending = flushWorkspace().then(() => { finished = true })
      await vi.advanceTimersByTimeAsync(4999)
      expect(finished).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await pending
      expect(finished).toBe(true)
    } finally {
      removeUpload()
    }
  })
})
