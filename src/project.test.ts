import { beforeAll, expect, it } from 'vitest'
import {
  dependencies,
  removeBranch,
  nextFeatureId,
  defaults,
  decode,
  encode,
  limit,
  newPart,
  sample,
  type Part,
  type Feature,
} from './project'
import { ready, build } from './model'
import { startup, openProject, persist, legacyKey, backupKey, currentKey } from './storage'

beforeAll(async () => {
  await ready
})
function feature(
  id: number,
  kind: string,
  values: Record<string, number> = {},
  refs: Partial<Feature> = {},
): Feature {
  return { id, kind, name: kind + id, p: { ...defaults[kind], ...values }, ...refs }
}
function part(...features: Feature[]): Part {
  return { ...newPart(), features }
}
function store() {
  const records = new Map<string, string>()
  return {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => {
      records.set(key, value)
    },
  }
}

it('uses an explicitly chosen earlier subtractive operand in linear, polar and mirror features', () => {
  for (const f of [
    feature(4, 'linear', { count: 2, step: 40 }),
    feature(4, 'polar', { count: 2 }),
    feature(4, 'mirror'),
  ]) {
    const p = part(
      feature(1, 'box', { w: 80, d: 40, h: 10 }),
      feature(2, 'cut', { x: -20, r: 4 }),
      feature(3, 'box', { h: 10, w: 2, d: 2 }),
      { ...f, sourceId: 2 },
    )
    expect(build(p).volume).toBeCloseTo(30995.094, 2)
  }
})
it('preserves a nested manual suppression and removes only descendants, without ID reuse', () => {
  const p = part(
    feature(1, 'plane'),
    feature(2, 'box', {}, { planeId: 1 }),
    feature(3, 'circle'),
    feature(4, 'linear', {}, { sourceId: 2, off: true }),
    feature(5, 'mirror', {}, { sourceId: 4 }),
  )
  p.features[0].off = true
  expect([...dependencies(p.features).disabled]).toEqual([1, 2, 4, 5])
  p.features[0].off = false
  expect([...dependencies(p.features).disabled]).toEqual([4, 5])
  const updated = removeBranch(p, 1)
  expect(updated.features.map((f) => f.id)).toEqual([3])
  expect(nextFeatureId(updated)).toBe(6)
  expect(p.features).toHaveLength(5)
})
it('rejects cycles, invalid plane targets and duplicate IDs', () => {
  const a = feature(1, 'mirror', {}, { sourceId: 2 })
  const b = feature(2, 'mirror', {}, { sourceId: 1 })
  expect(() => build(part(a, b))).toThrow(/mirror1/)
  expect(() => build(part(feature(1, 'box'), feature(2, 'box', {}, { planeId: 1 })))).toThrow(/基准面/)
  expect(() => encode(part(feature(1, 'circle'), feature(1, 'box')))).toThrow()
})
it('migrates only unambiguous v1 pattern sources and keeps absolute offsets fixed', () => {
  const legacy = {
    name: '旧工程',
    material: 0,
    features: [feature(1, 'plane'), feature(2, 'box', { offset: 20 }), feature(3, 'linear')],
  }
  const normal = decode(JSON.stringify(legacy)).part
  expect(normal.features[2].sourceId).toBe(2)
  expect(normal.features[1].planeId).toBeUndefined()
  expect(decode(encode(normal)).part).toEqual(normal)
  legacy.features[1].off = true
  const pending = openProject(JSON.stringify(legacy))
  expect(pending.part.features[2].needsSource).toBe(true)
  expect(pending.notice).toContain('待指定')
  expect(dependencies(pending.part.features).disabled.has(3)).toBe(true)
})
it('rejects malformed v2 documents, unknown versions, invalid units and excessive feature counts', () => {
  const p = part(feature(1, 'box'))
  for (const invalid of [
    { ...p, schemaVersion: 3 },
    { ...p, unit: 'inch' },
    { ...p, features: [feature(1, 'unknown')] },
    { ...p, features: [feature(1, 'plane', { plane: 9 })] },
  ]) {
    expect(() => openProject(JSON.stringify(invalid))).toThrow()
  }
  const full = part(...Array.from({ length: limit }, (_, i) => feature(i + 1, 'plane')))
  expect(openProject(encode(full)).part).toEqual(full)
  full.features.push(feature(limit + 1, 'plane'))
  expect(() => encode(full)).toThrow()
  expect(() => build(full)).toThrow()
  expect(() => openProject(JSON.stringify(full))).toThrow()
})
it('retains v1 and the last readable backup after a damaged or invalid main document', () => {
  const storage = store()
  const raw = JSON.stringify({ ...sample, schemaVersion: undefined, unit: undefined })
  storage.setItem(legacyKey, raw)
  const initial = startup(storage)
  persist(storage, initial.part)
  expect(storage.getItem(legacyKey)).toBe(raw)
  persist(storage, newPart())
  expect(storage.getItem(backupKey)).toBe(encode(initial.part))
  const invalid = structuredClone(sample)
  invalid.features[1].p.r = 100
  storage.setItem(currentKey, JSON.stringify(invalid))
  const recovered = startup(storage)
  expect(recovered.protect).toBe(true)
  expect(recovered.part.name).toBe(sample.name)
  persist(storage, newPart())
  expect(storage.getItem(backupKey)).toBe(encode(initial.part))
})
it('does not overwrite a healthy project if backup storage fails', () => {
  const storage = store()
  persist(storage, newPart())
  const fail = {
    ...storage,
    setItem() {
      throw Error('空间不足')
    },
  }
  expect(() => persist(fail, sample)).toThrow('空间不足')
  expect(storage.getItem(currentKey)).toBe(encode(newPart()))
})
it('flags a gap in legacy IDs instead of rebinding a deleted source to the base', () => {
  const p = part(feature(1, 'box'), feature(3, 'mirror'))
  const migrated = decode(JSON.stringify({ ...p, schemaVersion: 1 })).part
  expect(migrated.features[1].needsSource).toBe(true)
  expect(build(migrated).volume).toBe(42 * 28 * 30)
})
it('rejects geometry failure before updating either stored document', () => {
  const storage = store()
  persist(storage, newPart())
  const invalid = structuredClone(sample)
  invalid.features[1].p.r = 100
  expect(() => persist(storage, invalid)).toThrow()
  expect(storage.getItem(currentKey)).toBe(encode(newPart()))
  expect(storage.getItem(backupKey)).toBe(null)
})
