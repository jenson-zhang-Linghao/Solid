import { describe, expect, it } from 'vitest'
import { mergeCloud } from './cloudMerge'
import { validatePart, type Part } from './project'
import { applyParameter, parameterConflict } from './parameterOperation'

const base: Part = {
  schemaVersion: 2,
  unit: 'mm',
  name: '测试件',
  material: 0,
  features: [
    { id: 1, kind: 'box', name: '基体', p: { plane: 1, x: 0, y: 0, offset: 0, w: 42, d: 28, h: 30 } },
    {
      id: 2,
      kind: 'drill',
      name: '安装孔',
      face: { owner: 1, sign: 1 },
      through: true,
      p: { plane: 1, x: 0, y: 0, form: 1, diameter: 6, head: 11, depth: 4, h: 8 },
    },
  ],
}
const edit = (part: Part, key: string, value: number, feature = 1) =>
  applyParameter(part, { kind: 'dimension', key, value, feature })

describe('cloud three-way revision merge', () => {
  it('combines independent dimensions and asks which concurrent value of the same dimension to keep', () => {
    const local = edit(edit(base, 'w', 46), 'd', 32)
    const remote = edit(edit(base, 'w', 47), 'h', 37)
    const review = mergeCloud(base, local, remote)
    expect(review.issues).toHaveLength(1)
    const selected = mergeCloud(base, local, remote, { [review.issues[0].id]: 'remote' })
    expect(selected.issues).toEqual([])
    const doc = selected.document as Part
    expect(doc.features[0].p).toMatchObject({ w: 47, d: 32, h: 37 })
    expect(() => validatePart(doc)).not.toThrow()
  })

  it('exposes both the dependency deletion and the dependent feature change as explicit choices', () => {
    const changed = edit(base, 'diameter', 8, 2)
    const deleted = { ...base, features: [] }
    const review = mergeCloud(base, changed, deleted)
    expect(review.issues).toHaveLength(2)
    const choices = Object.fromEntries(review.issues.map((issue) => [issue.id, 'local' as const]))
    const merged = mergeCloud(base, changed, deleted, choices).document as Part
    expect(merged.features.map((f) => f.id)).toEqual([1, 2])
    expect(merged.features[1].p.diameter).toBe(8)
    expect(() => validatePart(merged)).not.toThrow()
  })
})

describe('controlled parameter operations', () => {
  it('detects exact parameter and placement changes and preserves independent dimensions', () => {
    const op = { kind: 'dimension', key: 'w', feature: 1, value: 50 } as const
    expect(parameterConflict(base, edit(base, 'h', 32), op)).toBe(false)
    expect(parameterConflict(base, edit(base, 'w', 46), op)).toBe(true)
    const removed = { ...base, features: [] }
    expect(parameterConflict(base, removed, op)).toBe(true)
    expect(() => applyParameter(removed, op)).toThrow()
  })
  it('updates existing numeric global variables and rejects any computed variable as a numeric target', () => {
    const defined = {
      ...base,
      parameters: {
        variables: [
          { name: '宽', expression: '42' },
          { name: '倍宽', expression: '宽 * 2' },
        ],
        bindings: [{ feature: 1, parameter: 'w', expression: '宽' }],
      },
    }
    const result = applyParameter(defined, { kind: 'variable', name: '宽', value: 46 })
    expect(result.features[0].p.w).toBe(46)
    expect(() => applyParameter(defined, { kind: 'variable', name: '倍宽', value: 3 })).toThrow()
    expect(() => edit(defined, 'w', 3)).toThrow()
  })
})
