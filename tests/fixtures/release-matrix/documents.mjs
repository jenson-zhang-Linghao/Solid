const block = {
  schemaVersion: 2,
  unit: 'mm',
  name: '矩阵定位块',
  material: 0,
  features: [
    { id: 1, kind: 'box', name: '矩阵基体', p: { plane: 1, x: 0, y: 0, offset: 0, w: 40, d: 32, h: 12 } },
  ],
}

export const legacyPart = { ...block, schemaVersion: 1 }
export const legacyAssembly = {
  kind: 'solid-assembly',
  schemaVersion: 1,
  unit: 'mm',
  name: '矩阵旧装配',
  next: 4,
  revisions: [{ id: 'matrix-a', family: 'matrix-block', number: 'MX-001', revision: 'A', part: block }],
  instances: [
    {
      id: 1,
      revisionId: 'matrix-a',
      configuration: '默认',
      name: '固定定位块',
      fixed: true,
      hidden: false,
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
    },
    {
      id: 2,
      revisionId: 'matrix-a',
      configuration: '默认',
      name: '可移定位块',
      fixed: false,
      hidden: false,
      position: [62, 0, 0],
      rotation: [0, 0, 0, 1],
    },
  ],
  mates: [
    {
      id: 3,
      kind: 'coincident',
      a: { instance: 1, ref: 'plane:XY' },
      b: { instance: 2, ref: 'plane:XY' },
      opposite: false,
    },
  ],
}

const sheet = {
  paper: 'A4',
  scale: '1:2',
  sectionY: 0,
  hidden: true,
  title: '矩阵总装图',
  number: 'MX-00',
  revision: 'A',
  author: '',
  annotations: [],
}

export const drawingAssembly = {
  ...legacyAssembly,
  schemaVersion: 2,
  name: '矩阵多页工程图',
  next: 6,
  groups: [],
  pages: [
    { id: 4, sheet },
    { id: 5, instance: 2, sheet: { ...sheet, paper: 'A3', title: '矩阵零件详图', number: 'MX-001' } },
  ],
}
