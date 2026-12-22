// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { pressRecord, pressRecordUrl } from './record'

afterEach(() => {
  vi.restoreAllMocks()
})

function canvasContext() {
  const arcs: number[] = []
  const putImageData = vi.fn()
  const toDataURL = vi.fn(() => 'data:image/webp;base64,AAAA')
  const ctx = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData,
    translate: vi.fn(),
    beginPath: vi.fn(),
    arc: (_x: number, _y: number, radius: number) => { arcs.push(radius) },
    stroke: vi.fn(),
    lineWidth: 0,
    strokeStyle: '',
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(toDataURL)
  return { arcs, putImageData, toDataURL }
}

describe('record face generator', () => {
  test('draws radial grooves, glare and border rings', () => {
    const { arcs, putImageData } = canvasContext()
    const surface = pressRecord(64, false)
    expect(surface.width).toBe(64)
    expect(surface.height).toBe(64)
    expect(putImageData).toHaveBeenCalledTimes(1)
    expect(arcs).toHaveLength(7)

    pressRecord(64, true)
    expect(putImageData).toHaveBeenCalledTimes(2)
  })

  test('caches data URLs and falls back to PNG when WebP is unavailable', () => {
    const { toDataURL } = canvasContext()
    const first = pressRecordUrl(32, true)
    const second = pressRecordUrl(32, true)
    expect(first).toBe('data:image/webp;base64,AAAA')
    expect(second).toBe(first)
    expect(toDataURL).toHaveBeenCalledTimes(1)

    toDataURL.mockReturnValue('data:image/png;base64,BBBB')
    expect(pressRecordUrl(32, false)).toBe('data:image/png;base64,BBBB')
    expect(toDataURL).toHaveBeenCalledWith('image/png')
    toDataURL.mockReturnValue('data:image/webp;base64,CCCC')
    expect(pressRecordUrl()).toMatch(/^data:image\/webp/)
  })
})
