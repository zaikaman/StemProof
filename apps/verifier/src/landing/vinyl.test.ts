// @vitest-environment happy-dom
import { expect, test, vi } from 'vitest'
import { traceSound } from './vinyl'

test('draws projected vinyl traces in compact and wide forms', () => {
  const calls: string[] = []
  const ctx = {
    clearRect: () => calls.push('clearRect'),
    stroke: () => calls.push('stroke'),
    beginPath: () => calls.push('beginPath'),
    arc: () => calls.push('arc'),
    fill: () => calls.push('fill'),
    lineWidth: 0,
    globalAlpha: 1,
    strokeStyle: '',
    fillStyle: '',
  }
  vi.stubGlobal('Path2D', class {
    moveTo() { calls.push('moveTo') }
    lineTo() { calls.push('lineTo') }
  })
  const canvas = { width: 800, height: 600, getContext: () => ctx } as unknown as HTMLCanvasElement
  const frequency = new Uint8Array(256).fill(128)
  traceSound(canvas, 0.4, 0.5, frequency, false, 0.25, 0.2, -0.1)
  expect(calls).toContain('clearRect')
  expect(calls.filter(c => c === 'stroke')).toHaveLength(6)
  expect(calls.filter(c => c === 'arc')).toHaveLength(156)

  calls.length = 0
  traceSound(canvas, 1.2, 0, new Uint8Array(), true, 0.5, 0, 0)
  expect(calls.filter(c => c === 'lineTo').length).toBeGreaterThan(0)
  expect(calls.filter(c => c === 'arc')).toHaveLength(156)
  vi.unstubAllGlobals()
})
