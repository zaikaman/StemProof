import { afterEach, describe, expect, it, vi } from 'vitest'
import { mixerKey, shortcuts } from './shortcuts'

class FakeElement {
  constructor(private readonly selectorMatch: string | null) {}
  closest(selector: string) {
    return this.selectorMatch && selector.includes(this.selectorMatch) ? {} : null
  }
}
const target = (match: string | null = null) => new FakeElement(match) as unknown as EventTarget

const key = (overrides: Partial<KeyboardEvent> = {}, eventTarget: EventTarget = target()) =>
  ({ defaultPrevented: false, altKey: false, isComposing: false, ctrlKey: false, metaKey: false, shiftKey: false, key: ' ', target: eventTarget, ...overrides }) as KeyboardEvent

let dialog: Element | null = null

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubDom() {
  vi.stubGlobal('HTMLElement', FakeElement)
  vi.stubGlobal('document', { querySelector: (selector: string) => (selector.includes('dialog') ? dialog : null) })
}

describe('mixer shortcuts', () => {
  it('lists the keyboard shortcuts', () => {
    expect(shortcuts.map((s) => s.key)).toEqual([' ', 'ArrowLeft', 'ArrowRight', 'z', 'Z', 'Tab'])
  })

  it('ignores blocked, composing and dialog contexts', () => {
    stubDom()
    expect(mixerKey(key({ defaultPrevented: true }))).toBeUndefined()
    expect(mixerKey(key({ altKey: true }))).toBeUndefined()
    expect(mixerKey(key({ isComposing: true }))).toBeUndefined()
    dialog = {} as Element
    expect(mixerKey(key())).toBeUndefined()
    dialog = null
    expect(mixerKey(key({}, target('input') as never))).toBeUndefined()
    expect(mixerKey(key({}, target('textarea') as never))).toBeUndefined()
    expect(mixerKey(key({}, { closest: () => null } as never))).toBe('Play or pause')
  })

  it('maps undo and redo combinations', () => {
    stubDom()
    expect(mixerKey(key({ ctrlKey: true, key: 'y' }))).toBe('Redo')
    expect(mixerKey(key({ metaKey: true, key: 'Y' }))).toBe('Redo')
    expect(mixerKey(key({ ctrlKey: true, key: 'z' }))).toBe('Undo')
    expect(mixerKey(key({ metaKey: true, key: 'z', shiftKey: true }))).toBe('Redo')
    expect(mixerKey(key({ ctrlKey: true, key: 'x' }))).toBeUndefined()
  })

  it('maps playback keys and ignores active buttons', () => {
    stubDom()
    expect(mixerKey(key({ key: ' ' }))).toBe('Play or pause')
    expect(mixerKey(key({ key: 'ArrowLeft' }))).toBe('Seek back')
    expect(mixerKey(key({ key: 'ArrowRight' }))).toBe('Seek forward')
    expect(mixerKey(key({ key: 'q' }))).toBeUndefined()
    expect(mixerKey(key({ key: ' ' }, target('button') as never))).toBeUndefined()
  })
})
