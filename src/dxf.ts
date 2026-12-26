import {
  arcData,
  blankSketch,
  dist,
  ellipseAxes,
  validateSketch,
  type Curve,
  type Pt,
  type Sketch,
} from './sketch'
import type { FlatPattern } from './sheetMetal'

type Group = [number, string | number]
const turn = 2 * Math.PI
const mmPerUnit: Record<number, number> = {
  0: 1,
  1: 25.4,
  2: 304.8,
  3: 1609344,
  4: 1,
  5: 10,
  6: 1000,
  7: 1e6,
  8: 0.0000254,
  9: 0.0254,
  10: 914.4,
  11: 1e-7,
  12: 1e-6,
  13: 0.001,
  14: 100,
  15: 10000,
  16: 100000,
  17: 1e12,
  18: 1.495978707e14,
  19: 9.4607304725808e18,
  20: 3.085677581491367e19,
  21: 1200000 / 3937,
  22: 100000 / 3937,
  23: 3600000 / 3937,
  24: 6336000000 / 3937,
}
const number = (value: Group[1] | undefined) => {
  if (value === undefined || value === '' || !Number.isFinite(+value)) throw Error('DXF 数值缺失或无效')
  return +value
}
export function importDxf(content: string) {
  const lines = content
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)
  if (lines.length % 2) throw Error('DXF 组码与数据未成对')
  const groups: Group[] = []
  for (let i = 0; i < lines.length; i += 2) groups.push([number(lines[i].trim()), lines[i + 1].trim()])
  const unitIndex = groups.findIndex(([code, value]) => code === 9 && value === '$INSUNITS')
  const unit = unitIndex < 0 ? 0 : number(groups[unitIndex + 1]?.[1])
  const scale = mmPerUnit[unit]
  if (scale === undefined) throw Error('DXF 文件单位不受支持')
  const sketch = blankSketch()
  const skipped = new Set<string>()
  let construction = false
  const point = (p: Pt) => {
    for (const [key, q] of Object.entries(sketch.points)) if (dist(p, q) < 1e-6) return +key
    sketch.points[sketch.next] = p
    return sketch.next++
  }
  const add = (type: Curve['type'], a: Pt, b?: Pt, m?: Pt, q?: Pt, r?: number) => {
    if (sketch.curves.length >= 128) throw Error('一个草图最多支持 128 个 DXF 图元')
    sketch.curves.push({
      id: sketch.next++,
      type,
      a: point(a),
      b: b && point(b),
      via: m && point(m),
      control: q && point(q),
      r,
      construction: construction || undefined,
    })
  }
  const vertices = (data: Group[], xCode: number, yCode: number) => {
    const list: { x: number; y?: number; bulge: number }[] = []
    for (const [code, value] of data) {
      if (code === xCode) list.push({ x: number(value) * scale, bulge: 0 })
      else if (code === yCode && list.length) list.at(-1)!.y = number(value) * scale
      else if (code === 42 && xCode === 10 && list.length) list.at(-1)!.bulge = number(value)
    }
    return list.map(({ x, y, bulge }) => ({ pt: [x, number(y)] as Pt, bulge }))
  }
  function read(type: string, data: Group[]) {
    const get = (code: number, fallback?: number) => number(data.find((p) => p[0] === code)?.[1] ?? fallback)
    construction = data.some(([c, v]) => c === 8 && (v === 'CONSTRUCTION' || v === 'BEND_UP' || v === 'BEND_DOWN'))
    if (get(67, 0) !== 0 || data.some(([c, v]) => c === 410 && v !== 'Model')) return
    if (
      [30, 31, 38, 39, 210, 220].some((code) =>
        data.some(([c, v]) => c === code && Math.abs(number(v)) > 1e-9),
      ) ||
      Math.abs(get(230, 1) - 1) > 1e-9
    ) {
      skipped.add(type + '（非 XY 平面）')
      return
    }
    const xy = (offset = 0): Pt => [get(10 + offset) * scale, get(20 + offset) * scale]
    if (type === 'LINE') add('line', xy(), xy(1))
    else if (type === 'CIRCLE') add('circle', xy(), undefined, undefined, undefined, get(40) * scale)
    else if (type === 'ARC') {
      const o = xy(),
        r = get(40) * scale,
        start = (get(50) * Math.PI) / 180
      const sweep = (((((get(51) - get(50)) % 360) + 360) % 360) * Math.PI) / 180
      if (r <= 0 || sweep <= 0) throw Error('DXF 圆弧半径或扫角无效')
      const at = (t: number): Pt => [o[0] + r * Math.cos(t), o[1] + r * Math.sin(t)]
      add('arc', at(start), at(start + sweep), at(start + sweep / 2))
    } else if (type === 'LWPOLYLINE') {
      const list = vertices(data, 10, 20)
      if (list.length < 2 || list.length !== get(90)) throw Error('DXF 多段线顶点数量无效')
      const closed = (get(70, 0) & 1) !== 0
      for (let i = 0; i < list.length - (closed ? 0 : 1); i++) {
        const { pt: a, bulge } = list[i],
          { pt: b } = list[(i + 1) % list.length]
        if (dist(a, b) <= 1e-7) continue
        if (Math.abs(bulge) < 1e-9) add('line', a, b)
        else
          add('arc', a, b, [
            (a[0] + b[0] + (b[1] - a[1]) * bulge) / 2,
            (a[1] + b[1] - (b[0] - a[0]) * bulge) / 2,
          ])
      }
    } else if (type === 'ELLIPSE' && Math.abs(get(42) - get(41) - turn) < 1e-8) {
      const o = xy(),
        [u, v] = xy(1),
        ratio = get(40)
      if (ratio <= 0 || ratio > 1) throw Error('DXF 椭圆轴比无效')
      add('ellipse', o, [o[0] + u, o[1] + v], [o[0] - v * ratio, o[1] + u * ratio])
    } else if (type === 'SPLINE' && get(71) === 3 && (get(70, 0) & 7) === 0) {
      const knots = data.filter(([c]) => c === 40).map(([, v]) => number(v))
      const pts = vertices(data, 10, 20).map((v) => v.pt)
      if (
        knots.length === 8 &&
        pts.length === 4 &&
        knots.slice(0, 4).every((k) => k === knots[0]) &&
        knots.slice(4).every((k) => k === knots[7]) &&
        knots[7] > knots[0]
      )
        add('spline', pts[0], pts[3], pts[1], pts[2])
      else skipped.add(type)
    } else skipped.add(type)
  }
  const start = groups.findIndex(
    ([c, v], i) =>
      c === 0 && v === 'SECTION' && groups[i + 1]?.[0] === 2 && groups[i + 1]?.[1] === 'ENTITIES',
  )
  if (start < 0) throw Error('DXF 缺少 ENTITIES 段')
  let i = start + 2
  while (i < groups.length && groups[i][1] !== 'ENDSEC') {
    if (groups[i][0] !== 0 || groups[i][1] === 'EOF') throw Error('DXF 实体段格式无效')
    let end = i + 1
    while (end < groups.length && groups[end][0] !== 0) end++
    read(String(groups[i][1]), groups.slice(i + 1, end))
    i = end
  }
  if (i === groups.length || !sketch.curves.length) throw Error('DXF 中没有可导入的二维草图图元')
  validateSketch(sketch)
  return { sketch, assumedMillimeters: unit === 0, skipped: [...skipped] }
}

function dxfHeader(layers: [string,number][] = []) {
  const groups: Group[] = [
    [0, 'SECTION'],
    [2, 'HEADER'],
    [9, '$ACADVER'],
    [1, 'AC1015'],
    [9, '$INSUNITS'],
    [70, 4],
    [9, '$MEASUREMENT'],
    [70, 1],
    [0, 'ENDSEC'],
  ]
  if (layers.length) {
    const table = '1'
    groups.push(
      [0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LAYER'],
      [5, table], [330, '0'], [100, 'AcDbSymbolTable'], [70, layers.length],
    )
    for (const [i,[layer,color]] of layers.entries()) groups.push(
      [0,'LAYER'],[5,(32+i).toString(16).toUpperCase()],[330, table],[100,'AcDbSymbolTableRecord'],
      [100,'AcDbLayerTableRecord'],[2,layer],[70,0],[62,color],[6,'CONTINUOUS'],
    )
    groups.push([0,'ENDTAB'],[0,'ENDSEC'])
  }
  groups.push([0,'SECTION'],[2,'ENTITIES'])
  return groups
}
function finishDxf(groups: Group[]) {
  groups.push([0,'ENDSEC'],[0,'EOF'])
  return groups.map(([key,value])=>key+'\r\n'+value).join('\r\n')+'\r\n'
}
export function exportFlatDxf(flat:FlatPattern, withBends = true) {
  const groups=dxfHeader([['0',7],['CUT',7],['BEND_UP',5],['BEND_DOWN',1]])
  groups.push([0,'LWPOLYLINE'],[5,'100'],[100,'AcDbEntity'],[8,'CUT'],[100,'AcDbPolyline'],[90,4],[70,1])
  for (const [x,y] of [[0,0],[flat.length,0],[flat.length,flat.width],[0,flat.width]])
    groups.push([10,x],[20,y])
  for (const [i,hole] of flat.holes.entries())
    groups.push([0,'CIRCLE'],[5,(320+i).toString(16).toUpperCase()],[100,'AcDbEntity'],
      [8,'CUT'],[100,'AcDbCircle'],[10,hole.x],[20,hole.y],[30,0],[40,hole.radius])
  for (const [i, cut] of flat.cuts.entries()) {
    groups.push([0,'LWPOLYLINE'],[5,(384+i).toString(16).toUpperCase()],
      [100,'AcDbEntity'],[8,'CUT'],[100,'AcDbPolyline'],[90,cut.vertices.length],[70,1])
    for (const { point: [x,y], bulge } of cut.vertices) {
      groups.push([10,x],[20,y])
      if (bulge) groups.push([42,bulge])
    }
  }
  if (withBends) for (const [i,bend] of flat.bends.entries())
    groups.push([0,'LINE'],[5,(257+i).toString(16).toUpperCase()],[100,'AcDbEntity'],
      [8,bend.angle>0?'BEND_UP':'BEND_DOWN'],[100,'AcDbLine'],
      [10,bend.at],[20,0],[30,0],[11,bend.at],[21,flat.width],[31,0])
  return finishDxf(groups)
}
export function exportDxf(sketch: Sketch) {
  validateSketch(sketch)
  const layers: [string, number][] = [['0', 7]]
  if (sketch.curves.some((curve) => curve.construction)) layers.push(['CONSTRUCTION', 8])
  const groups = dxfHeader(layers)
  const pt = ([x, y]: Pt, i = 0): Group[] => [
    [10 + i, x],
    [20 + i, y],
    [30 + i, 0],
  ]
  const start = (type: string, layer: string, handle: number, subclass: string) =>
    groups.push(
      [0, type],
      [5, handle.toString(16).toUpperCase()],
      [100, 'AcDbEntity'],
      [8, layer],
      [100, subclass],
    )
  const degrees = (a: number) => ((((a * 180) / Math.PI) % 360) + 360) % 360
  for (const curve of sketch.curves) {
    const { type, id, r } = curve
    const a = sketch.points[curve.a],
      b = sketch.points[curve.b!],
      m = sketch.points[curve.via!]
    const layer = curve.construction ? 'CONSTRUCTION' : '0'
    if (type === 'line') {
      start('LINE', layer, id + 256, 'AcDbLine')
      groups.push(...pt(a), ...pt(b, 1))
    } else if (type === 'circle') {
      start('CIRCLE', layer, id + 256, 'AcDbCircle')
      groups.push(...pt(a), [40, r!])
    } else if (type === 'arc') {
      const arc = arcData(a, b, m)
      const angles = [degrees(arc.start), degrees(arc.start + arc.sweep)]
      if (arc.sweep < 0) angles.reverse()
      start('ARC', layer, id + 256, 'AcDbCircle')
      groups.push(...pt(arc.o), [40, arc.r], [100, 'AcDbArc'], [50, angles[0]], [51, angles[1]])
    } else if (type === 'ellipse') {
      const { major, minor, direction } = ellipseAxes(a, b, m)
      start('ELLIPSE', layer, id + 256, 'AcDbEllipse')
      groups.push(
        ...pt(a),
        ...pt([direction[0] * major, direction[1] * major], 1),
        [40, minor / major],
        [41, 0],
        [42, turn],
      )
    } else {
      start('SPLINE', layer, id + 256, 'AcDbSpline')
      groups.push([210, 0], [220, 0], [230, 1], [70, 8], [71, 3], [72, 8], [73, 4], [74, 0])
      for (const knot of [0, 0, 0, 0, 1, 1, 1, 1]) groups.push([40, knot])
      groups.push(...[a, m, sketch.points[curve.control!], b].flatMap((p) => pt(p)))
    }
  }
  return finishDxf(groups)
}
