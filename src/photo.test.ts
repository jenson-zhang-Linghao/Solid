import { it, expect } from 'vitest'
import { dimensions, initialPhoto, ratios, sizes } from './studioSpec'
import { materials } from './project'

it('keeps the selected long edge in landscape, square, and portrait exports', () => {
  for (const size of sizes)
    for (const [i, [a, b]] of ratios.entries()) {
      const [w, h] = dimensions(i, size)
      expect(Math.max(w, h)).toBe(size)
      expect(Math.abs(w - (h * a) / b)).toBeLessThan(1)
      expect(Number.isInteger(w) && Number.isInteger(h)).toBe(true)
    }
  expect(dimensions(2, 4096)).toEqual([4096, 2304])
  expect(dimensions(3, 2048)).toEqual([1536, 2048])
})
it('starts with the matching finish and isolates the photo session from engineering materials', () => {
  const before = structuredClone(materials)
  for (const [i, name] of ['银铝', '钛灰', '黄铜', '海蓝'].entries()) {
    const params = initialPhoto(i)
    expect(params.name).toBe(name)
    params.color = '#000000'
    params.light = 180
    expect(initialPhoto(i).color).not.toBe(params.color)
    expect(initialPhoto(i).light).toBe(-35)
  }
  expect(materials).toEqual(before)
})
