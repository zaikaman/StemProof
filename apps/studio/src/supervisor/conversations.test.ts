// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { recent, useConversations } from './conversations'

describe('conversations store', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('truncates history window to budget and ignores malformed storage', () => {
    const msgs = Array.from({ length: 15 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text: `msg-${i}-${'x'.repeat(1800)}`,
    }))
    const trimmed = recent(msgs, 'hello')
    expect(trimmed.length).toBeGreaterThan(0)
    expect(trimmed.length).toBeLessThan(12)

    localStorage.setItem('stemproof.supervisor.chat.v1.bad', '{not-json')
    const { result } = renderHook(() => useConversations('bad'))
    expect(result.current.threads).toEqual([])
    expect(result.current.active).toBe('')
  })

  it('appends, selects, removes threads, and reports storage failure', () => {
    const { result } = renderHook(() => useConversations('s1'))
    act(() => result.current.append({ role: 'user', text: 'first' }, { role: 'assistant', text: 'reply' }))
    const id1 = result.current.active
    expect(result.current.messages).toHaveLength(2)

    act(() => result.current.select(''))
    expect(result.current.messages).toEqual([])
    act(() => result.current.append({ role: 'user', text: 'second' }))
    const id2 = result.current.active
    expect(id2).not.toBe(id1)

    act(() => result.current.remove(id1))
    expect(result.current.active).toBe(id2)
    act(() => result.current.remove(id2))
    expect(result.current.active).toBe('')
    expect(result.current.threads).toEqual([])

    const realStorage = globalThis.localStorage
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => { throw new Error('quota') },
      removeItem: () => {},
      clear: () => {},
    })
    try {
      const { result: r2 } = renderHook(() => useConversations('quota-test'))
      expect(r2.current.unsaved).toBe(true)
    } finally {
      vi.stubGlobal('localStorage', realStorage)
    }
  })
})
