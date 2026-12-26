import { beforeAll, expect, it } from 'vitest'
import { build, ready, canCopy, canHost, defaults, encode, newPart, removeBranch, type Part } from './model'
import { fromBase64, packStep, toBase64 } from './imported'
import { openProject } from './storage'
import { topology } from './topology'

beforeAll(async () => {
  await ready
})
const source = new TextEncoder().encode('ISO-10303-21;\nEND-ISO-10303-21;')
function base(broken = false): Part {
  const p = newPart()
  p.features.push({ id: 1, name: '原始块', kind: 'box', p: { ...defaults.box, x: 16, y: -13, offset: 27 } })
  const { pos, index, volume } = build(p)
  for (let i = 0; i < pos.length; i += 3) {
    const z = pos[i + 1]
    pos[i + 1] = -pos[i + 2]
    pos[i + 2] = z
  }
  const imported = packStep(source.buffer, pos, broken ? index.subarray(3) : index, volume, 6)
  p.features = [{ id: 1, name: '导入基体1', kind: 'stepBase', p: {}, imported }]
  return p
}
it('round-trips STEP bytes across chunk boundaries', () => {
  const bytes = Uint8Array.from({ length: 100001 }, (_, i) => i % 256)
  expect(equalBytes(fromBase64(toBase64(bytes)), bytes)).toBe(true)
})
function equalBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}
it('keeps the original axes and offset of an imported box and its six references', () => {
  const p = openProject(encode(base())).part
  const m = build(p)
  expect(m.bounds?.[1]).toEqual([
    [-5, 27, -1],
    [37, 57, 27],
  ])
  expect(topology(m).surfaces.size).toBe(6)
  expect(m.volume).toBeCloseTo(42 * 28 * 30)
  expect(canCopy(p.features[0])).toBe(false)
  expect(canHost(p.features[0])).toBe(true)
})
it('rebuilds a through hole on an imported face and tracks suppression and deletion', () => {
  const p = base()
  p.features.push({
    id: 2,
    name: '孔',
    kind: 'drill',
    through: true,
    face: { owner: 1, sign: 1 },
    p: { ...defaults.drill, x: 16, y: -13, diameter: 4 },
  })
  const m = build(p)
  expect(m.sketchOffsets?.[2]).toBe(57)
  expect(Math.abs(m.volume - (42 * 28 - 4 * Math.PI) * 30)).toBeLessThan(0.2)
  p.features[0].off = true
  expect(build(p).solids).toBe(0)
  expect(removeBranch(p, 1).features).toHaveLength(0)
})
it('refuses an open mesh, duplicate bases and corrupted embedded data', () => {
  expect(() => build(base(true))).toThrow(/封闭实体/)
  const p = base()
  p.features.push({ ...p.features[0], id: 2 })
  expect(() => encode(p)).toThrow(/第一个/)
  p.features.pop()
  for (const key of ['vertices', 'source', 'triangles'] as const) {
    const broken = structuredClone(p)
    const body = broken.features[0].imported!
    body[key] = '!' + body[key].slice(1)
    expect(() => openProject(JSON.stringify(broken))).toThrow(/损坏/)
  }
})
