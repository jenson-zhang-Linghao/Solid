import { identity, newAssembly, type Assembly, type AssemblyRevision, type Instance } from './assembly'
import type { Feature, Part } from './project'

const part = (name: string, material: number, features: Feature[]): Part => ({
  schemaVersion: 2,
  unit: 'mm',
  name,
  material,
  features,
})
const round = (r: number, h: number, name: string): Feature => ({
  id: 1,
  name,
  kind: 'circle',
  p: { plane: 1, x: 0, y: 0, offset: 0, r, h },
})
const hole = (diameter: number, name: string): Feature => ({
  id: 2,
  name,
  kind: 'drill',
  face: { owner: 1, sign: 1 },
  through: true,
  p: { plane: 1, x: 0, y: 0, form: 1, diameter, head: diameter + 2, depth: 2, h: 5 },
})
const support = part('定位支座', 0, [
  { id: 1, name: '支座坯料', kind: 'box', p: { plane: 1, x: 0, y: 0, offset: 0, w: 76, d: 56, h: 14 } },
  hole(30.4, '安装孔'),
])
const bush = part('轴套', 2, [round(14.8, 21, '轴套外圆'), hole(16.2, '导向孔')])
function shaft(height: number): Part {
  return {
    ...part('导向轴', 1, [round(7.9, height, '轴外圆')]),
    designTable: {
      active: '标准',
      options: [
        { name: '标准', values: { 1: { p: { r: 7.9 } } } },
        { name: '加粗', values: { 1: { p: { r: 9 } } } },
      ],
    },
  }
}
export function assemblyExample(partName = (name: string) => name): Assembly {
  const revisions: AssemblyRevision[] = [
    { id: 'fixture-a', family: 'fixture', number: 'ASM-101', revision: 'A', part: support },
    { id: 'bushing-a', family: 'bushing', number: 'ASM-102', revision: 'A', part: bush },
    { id: 'shaft-a', family: 'shaft', number: 'ASM-103', revision: 'A', part: shaft(41) },
    { id: 'shaft-b', family: 'shaft', number: 'ASM-103', revision: 'B', part: shaft(49) },
  ]
  const localized = revisions.map((revision) => ({
    ...revision,
    part: {
      ...revision.part,
      name: partName(revision.part.name),
      features: revision.part.features.map((feature) => ({ ...feature, name: partName(feature.name) })),
    },
  }))
  const instances: Instance[] = localized.slice(0, 3).map((r, i) => ({
    id: i + 1,
    revisionId: r.id,
    name: r.part.name,
    configuration: r.part.designTable?.active ?? '默认',
    fixed: i === 0,
    hidden: false,
    position: [0, 0, 0],
    rotation: identity,
  }))
  const end = (instance: number, ref: string) => ({ instance, ref })
  return {
    ...newAssembly(),
    name: partName('支座、轴套与导向轴'),
    next: 7,
    revisions: localized,
    instances,
    mates: [
      { id: 4, kind: 'concentric', a: end(1, 'edge:2/2/0/entry'), b: end(2, 'edge:1/2/0'), opposite: false },
      { id: 5, kind: 'coincident', a: end(1, 'face:1/1/-1'), b: end(2, 'face:1/1/-1'), opposite: false },
      { id: 6, kind: 'concentric', a: end(2, 'edge:2/2/0/entry'), b: end(3, 'edge:1/2/0'), opposite: false },
    ],
  }
}
