import { beforeAll, describe, expect, it } from 'vitest'
import { bom, bomCsv, configuredPart, insertInstance, validateAssembly, type Mate } from './assembly'
import { assemblyExample } from './assemblyExample'
import { assemblyGeometry, posedPositions } from './assemblyGeometry'
import { mateDiagnostics, movement, solveAssembly } from './assemblySolver'
import { pointAt, qRotation, rotate } from './assemblyMath'
import { build, interferenceVolumes, ready } from './model'

beforeAll(() => ready)

describe('装配实例与配合', () => {
  it('恢复示例修订和引用，轴套只转动，导向轴可滑动和转动', () => {
    const doc = validateAssembly(JSON.parse(JSON.stringify(assemblyExample())))
    const { references } = assemblyGeometry(doc)
    for (const mate of doc.mates) {
      for (const end of [mate.a, mate.b])
        expect(
          references.get(end.instance)?.has(end.ref),
          JSON.stringify([...references.get(end.instance)!.keys()]),
        ).toBe(true)
    }
    const result = solveAssembly(doc, references)
    expect(result.issues).toEqual([])
    expect(result.doc.instances).toEqual(doc.instances)
    const free = movement(result.doc, references)
    expect(free.total).toBe(3)
    expect([...free.local.values()]).toEqual([0, 1, 2])
    expect([...free.linear.values()]).toEqual([0, 0, 1])
    expect([...free.angular.values()]).toEqual([0, 1, 1])
  })

  it('将侧向拖动投影到同心轴线，保持沿轴位移并保持固定件原位', () => {
    const doc = assemblyExample()
    const { references } = assemblyGeometry(doc)
    doc.instances[2].position = [12, -6, 18]
    doc.instances[2].rotation = qRotation([0, 0, 0.6])
    const result = solveAssembly(doc, references)
    expect(result.issues).toEqual([])
    const [base, , shaft] = result.doc.instances
    expect(base).toEqual(doc.instances[0])
    expect(shaft.position[0]).toBeCloseTo(0, 4)
    expect(shaft.position[1]).toBeCloseTo(0, 4)
    expect(shaft.position[2]).toBeCloseTo(18, 4)
    expect(shaft.rotation[2]).toBeCloseTo(Math.sin(0.3), 4)
  })

  it('支持反向重合和同心组合，报告相互冲突的固定参考', () => {
    const doc = assemblyExample()
    const { references } = assemblyGeometry(doc)
    doc.instances[2].position = [6, -10, 30]
    const mate = {
      id: doc.next++,
      kind: 'coincident' as const,
      opposite: true,
      a: { instance: 1, ref: 'face:1/1/1' },
      b: { instance: 3, ref: 'face:1/1/-1' },
    }
    doc.mates.push(mate)
    const result = solveAssembly(doc, references, mate.id)
    expect(result.issues).toEqual([])
    const shaft = result.doc.instances[2]
    const anchor = references.get(shaft.id)!.get(mate.b.ref)!
    expect(pointAt(shaft, anchor.point)[2]).toBeCloseTo(14, 4)
    expect(movement(result.doc, references).local.get(shaft.id)).toBe(1)
    expect(
      solveAssembly({ ...doc, instances: doc.instances.map((i) => ({ ...i, fixed: true })) }, references)
        .issues.length,
    ).toBeGreaterThan(0)
  })

  it('同心与有符号距离可组合，且矛盾指令不会返回折中的位姿', () => {
    const doc = assemblyExample()
    const { references } = assemblyGeometry(doc)
    const distance: Mate = { id: doc.next++, kind: 'distance', value: -3, opposite: true,
      a: { instance: 1, ref: 'face:1/1/1' }, b: { instance: 3, ref: 'face:1/1/-1' } }
    doc.mates.push(distance)
    const solved = solveAssembly(doc, references, distance.id)
    expect(solved.issues).toEqual([])
    expect(solved.doc.instances[2].position[2]).toBeCloseTo(11, 4)
    expect(movement(solved.doc, references).local.get(3)).toBe(1)
    const candidate = { ...solved.doc, next: solved.doc.next + 1,
      mates: [...solved.doc.mates, { ...distance, id: solved.doc.next, value: 12 }] }
    const failure = solveAssembly(candidate, references)
    expect(failure.issues.map((issue) => issue.id)).toEqual([distance.id, solved.doc.next])
    expect(failure.doc.instances).toEqual(solved.doc.instances)
  })

  it('从平行轴起求非零夹角，并区分一般角度和零度或反向的角度约束秩', () => {
    const doc = assemblyExample()
    const { references } = assemblyGeometry(doc)
    const base = { ...doc, instances: [doc.instances[0], doc.instances[2]], mates: [] as Mate[] }
    for (const angle of [0, 37, 180]) {
      const mate: Mate = { id: doc.next, kind: 'angle', value: angle, opposite: false,
        a: { instance: 1, ref: 'axis:X' }, b: { instance: 3, ref: 'axis:X' } }
      const result = solveAssembly({ ...base, mates: [mate] }, references, mate.id)
      expect(result.issues).toEqual([])
      expect(rotate(result.doc.instances[1].rotation, [1, 0, 0])[0]).toBeCloseTo(Math.cos(angle * Math.PI / 180), 6)
      const free = movement(result.doc, references)
      expect(free.linear.get(3)).toBe(3)
      expect(free.angular.get(3)).toBe(angle === 37 ? 2 : 1)
    }
  })

  it('存档校验限制配合数值，诊断保留失联一侧', () => {
    const doc = assemblyExample()
    const { references } = assemblyGeometry(doc)
    const angular: Mate = { id: doc.next, kind: 'angle', value: 71, opposite: true,
      a: { instance: 1, ref: 'plane:XY' }, b: { instance: 3, ref: 'face:missing' } }
    const saved = { ...doc, next: doc.next + 1, mates: [...doc.mates, angular] }
    expect(validateAssembly(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
    expect(mateDiagnostics(saved, references).get(angular.id)?.sides).toEqual(['b'])
    for (const value of [-1, 181, NaN])
      expect(() => validateAssembly({ ...saved, mates: [{ ...angular, value }] })).toThrow('角度配合')
    expect(() => validateAssembly({ ...saved, mates: [{ ...angular, kind: 'distance', value: Infinity }] }))
      .toThrow('距离配合')
  })
})

describe('干涉和物料清单', () => {
  it('仅定位增粗轴与轴套的体积干涉，恢复标称轴径后清除', () => {
    const doc = assemblyExample()
    const measure = () =>
      interferenceVolumes(
        doc.instances.map((item) => {
          const part = doc.revisions.find((r) => r.id === item.revisionId)!.part
          const shape = build(configuredPart(part, item.configuration), false, undefined, 256)
          return { id: item.id, shape, positions: posedPositions(shape.pos, item, false) }
        }),
      )
    expect(measure()).toEqual([])
    doc.instances[2].configuration = '加粗'
    const result = measure()
    expect(result.map(({ a, b }) => [a, b])).toEqual([[2, 3]])
    expect(result[0].volume).toBeCloseTo(Math.PI * (9 ** 2 - 8.1 ** 2) * 21, 0)
    doc.instances[2].configuration = '标准'
    expect(measure()).toEqual([])
  })

  it('按零件、修订和配置分别计数，隐藏实例依然计入', () => {
    const branch = insertInstance(
      insertInstance(insertInstance(assemblyExample(), 'shaft-a', '标准'), 'shaft-a', '加粗'),
      'shaft-b',
      '标准',
    )
    branch.instances.at(-1)!.hidden = true
    const rows = bom(branch)
    expect(
      rows
        .filter((r) => r.number === 'ASM-103')
        .map(({ revision, configuration, quantity }) => [revision, configuration, quantity]),
    ).toEqual([
      ['A', '标准', 2],
      ['A', '加粗', 1],
      ['B', '标准', 1],
    ])
    branch.revisions[0] = { ...branch.revisions[0], number: '=2+2' }
    expect(bomCsv(branch)).toContain(`"'=2+2"`)
    expect(bomCsv(branch)).toContain('"ASM-103","导向轴","A","标准",2')
  })
})
