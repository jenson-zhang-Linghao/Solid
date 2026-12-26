import { drawingAssembly } from './documents.mjs'

const stock = drawingAssembly.revisions[0].part
const round = (r, h) => ({ plane: 1, x: 0, y: 0, r, h, offset: 0 })
const bushing = {
  ...stock,
  name: '定位轴套',
  features: [
    { id: 1, name: '轴套毛坯', kind: 'circle', p: round(14, 16) },
    {
      id: 2,
      name: '内孔',
      kind: 'drill',
      through: true,
      face: { owner: 1, sign: 1 },
      p: { plane: 1, x: 0, y: 0, form: 1, diameter: 12, head: 16, depth: 2, h: 5 },
    },
  ],
}
const pin = { ...stock, name: '定位销', features: [{ id: 1, name: '销柱', kind: 'circle', p: round(5, 26) }] }
const rotation = [0, 0, 0, 1]
const position = [0, 0, 0]
const revisions = [stock, bushing, pin].map((part, i) => ({
  id: 'capacity-' + i,
  family: 'capacity-' + i,
  number: 'CAP-' + i,
  revision: 'A',
  part,
}))

export function capacityAssembly(count, sheets) {
  const instances = Array.from({ length: count }, (_, i) => ({
    id: i + 3,
    revisionId: revisions[i % revisions.length].id,
    configuration: '默认',
    parent: i < count / 2 ? 1 : 2,
    name: '定位组件 ' + (i + 1),
    fixed: i < count / 2,
    hidden: false,
    position: [(i % 8) * 55, Math.floor(i / 8) * 48 - 10, 0],
    rotation,
  }))
  const groups = ['固定总成', '滑动子装配'].map((name, i) => ({
    id: i + 1,
    ...(i ? { parent: 1 } : {}),
    name,
    hidden: false,
    position,
    rotation,
  }))
  const pages = Array.from({ length: sheets }, (_, i) => ({
    id: count + 3 + i,
    ...(i ? { instance: instances[i % instances.length].id } : {}),
    sheet: {
      paper: i ? 'A4' : 'A3',
      scale: i ? '1:1' : '1:5',
      sectionY: i ? 0 : -10,
      hidden: false,
      title: i ? 'DETAIL-' + i : 'CAPACITY-' + count,
      number: 'CAP-' + i,
      revision: 'A',
      author: '',
      annotations: [],
    },
  }))
  return {
    kind: 'solid-assembly',
    schemaVersion: 2,
    unit: 'mm',
    name: '容量样件 ' + count + ' / ' + sheets,
    next: count + 3 + sheets,
    groups,
    instances,
    revisions: structuredClone(revisions),
    pages,
    mates: [],
  }
}
