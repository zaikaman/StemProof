import { describe, expect, test } from 'vitest'
import { paginate, paginateItems, pageWindow } from './src/Pagination'

describe('Pagination helpers', () => {
  test('paginate handles empty, boundary, and out-of-range pages safely', () => {
    expect(paginate(0, 1, 12)).toEqual({
      page: 1,
      pageSize: 12,
      totalItems: 0,
      totalPages: 1,
      startIndex: 0,
      endIndex: 0,
      startDisplay: 0,
      endDisplay: 0,
      hasPrev: false,
      hasNext: false,
    })

    expect(paginate(36, 1, 12)).toMatchObject({
      page: 1,
      totalPages: 3,
      startIndex: 0,
      endIndex: 12,
      startDisplay: 1,
      endDisplay: 12,
      hasPrev: false,
      hasNext: true,
    })

    expect(paginate(36, 3, 12)).toMatchObject({
      page: 3,
      totalPages: 3,
      startIndex: 24,
      endIndex: 36,
      startDisplay: 25,
      endDisplay: 36,
      hasPrev: true,
      hasNext: false,
    })

    // Clamps overflow and underflow pages
    expect(paginate(25, 99, 10)).toMatchObject({
      page: 3,
      startIndex: 20,
      endIndex: 25,
      startDisplay: 21,
      endDisplay: 25,
      hasNext: false,
    })
    expect(paginate(25, -3, 10)).toMatchObject({
      page: 1,
      startIndex: 0,
      endIndex: 10,
      hasPrev: false,
    })
  })

  test('paginateItems slices accurately without mutating source array', () => {
    const source = Array.from({ length: 14 }, (_, i) => `item-${i + 1}`)
    const p2 = paginateItems(source, 2, 6)
    expect(p2.items).toEqual(['item-7', 'item-8', 'item-9', 'item-10', 'item-11', 'item-12'])
    expect(p2.startDisplay).toBe(7)
    expect(p2.endDisplay).toBe(12)
    expect(p2.totalPages).toBe(3)

    const p3 = paginateItems(source, 3, 6)
    expect(p3.items).toEqual(['item-13', 'item-14'])
    expect(p3.startDisplay).toBe(13)
    expect(p3.endDisplay).toBe(14)
    expect(source).toHaveLength(14)
  })

  test('pageWindow returns compact tokens with ellipses for large page counts', () => {
    expect(pageWindow(1, 1)).toEqual([1])
    expect(pageWindow(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(pageWindow(1, 12)).toEqual([1, 2, 3, 4, 'ellipsis', 12])
    expect(pageWindow(6, 12)).toEqual([1, 'ellipsis', 5, 6, 7, 'ellipsis', 12])
    expect(pageWindow(12, 12)).toEqual([1, 'ellipsis', 9, 10, 11, 12])
  })
})
