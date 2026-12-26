import type { XYZ } from './advancedSpec'
import { add, axes, cross, dot, mul, qRotation, rotate, sub, unit } from './assemblyMath'
import { length3 } from './manufacturingMesh'
import { frameMatrix, framePoint, type Frame } from './frame'
import type { Feature } from './project'
import type { Pt } from './sketch'
import { csvRows } from './csv'

type End = 'start' | 'end'
type Plane = { normal: XYZ; offset: number }
type Ends = Partial<Record<End, Plane>>
export type CutItem = {
  id: number
  name: string
  profile: string
  centerLength: number
  length: number
  startAngle: number
  endAngle: number
  startClock: number
  endClock: number
}
export function memberPath(
  f: Feature,
  resolved: (sketch: number) => { feature: Feature; basis: Frame; offset: number } | undefined,
): [XYZ, XYZ] {
  const path = f.memberPath!
  if (!path.line) return path.points
  const ref = resolved(path.line.sketch)
  const line = ref?.feature.sketch?.curves.find((c) => c.id === path.line!.curve && c.type === 'line')
  if (!ref || !line) throw Error(f.name + ' · 骨架直线已失联，请重新选择')
  const points = ref.feature.sketch!.points
  return [
    framePoint(ref.basis, points[line.a], ref.offset),
    framePoint(ref.basis, points[line.b!], ref.offset),
  ]
}
function profile(f: Feature) {
  const { profile, w, d, wall } = f.p
  const rectangle = (x: number, y: number): Pt[] => [
    [-x / 2, -y / 2],
    [x / 2, -y / 2],
    [x / 2, y / 2],
    [-x / 2, y / 2],
  ]
  const circle = (r: number): Pt[] =>
    Array.from({ length: 96 }, (_, i) => {
      const a = (i * Math.PI) / 48
      return [r * Math.cos(a), r * Math.sin(a)]
    })
  if (profile === 2)
    return { loops: [circle(w / 2), circle(w / 2 - wall)], label: '圆管 Ø' + w + ' × ' + wall }
  if (profile === 3) return { loops: [rectangle(w, d)], label: '矩形实心 ' + w + ' × ' + d }
  return {
    loops: [rectangle(w, d), rectangle(w - 2 * wall, d - 2 * wall)],
    label: '矩形管 ' + w + ' × ' + d + ' × ' + wall,
  }
}
export function newMember(f: Feature, points: [XYZ, XYZ]) {
  const [a, b] = points,
    length = length3(sub(b, a))
  if (length < 0.001) throw Error(f.name + ' · 骨架线长度须大于 0.001 mm')
  const n = unit(sub(b, a))
  const up = Math.abs(n[2]) < 0.99 ? axes[2] : axes[1]
  const rotation = qRotation(mul(n, (f.p.clock * Math.PI) / 180))
  const u = rotate(rotation, unit(cross(up, n))),
    v = cross(n, u)
  return { f, points, frame: { u, v, n }, length, cuts: {} as Ends }
}
export type Member = ReturnType<typeof newMember>
const atEnd = (member: Member, end: End) => member.points[end === 'start' ? 0 : 1]

export function trimMembers(f: Feature, a: Member, b?: Member): Member[] {
  const change = (member: Member, end: End, normal: XYZ, point: XYZ): Member => {
    if (member.cuts[end]) throw Error(member.f.name + ' · 该端已有裁切，请编辑原裁切特征')
    return { ...member, cuts: { ...member.cuts, [end]: { normal, offset: dot(normal, point) } } }
  }
  if (!b) {
    const end = f.endTrim!.end!,
      n = mul(a.frame.n, end === 'start' ? 1 : -1)
    return [change(a, end, n, add(atEnd(a, end), mul(n, f.p.length)))]
  }
  const ends = ['start', 'end'] as const
  const matches = ends.flatMap((u) =>
    ends.filter((v) => length3(sub(atEnd(a, u), atEnd(b, v))) < 0.001).map((v) => [u, v] as const),
  )
  if (matches.length !== 1) throw Error('斜接需要两根型材共用一个端点，请检查骨架')
  const [u, v] = matches[0],
    point = atEnd(a, u)
  const da = mul(a.frame.n, u === 'start' ? 1 : -1),
    db = mul(b.frame.n, v === 'start' ? 1 : -1)
  if (dot(da, db) > 0.95) throw Error('斜接节点的夹角过小，型材将重叠')
  const plane = unit(sub(da, db))
  return [change(a, u, plane, point), change(b, v, mul(plane, -1), point)]
}
export function memberPlan(member: Member) {
  const {
    f,
    points: [origin, end],
    frame,
    length,
    cuts,
  } = member
  const { loops, label } = profile(f)
  const t = (plane: Plane | undefined, [u, v]: Pt, nominal: number) => {
    if (!plane) return nominal
    const { normal, offset } = plane,
      axis = dot(normal, frame.n)
    const originAt = add(origin, add(mul(frame.u, u), mul(frame.v, v)))
    return (offset - dot(normal, originAt)) / axis
  }
  const start = loops[0].map((p) => t(cuts.start, p, 0)),
    finish = loops[0].map((p) => t(cuts.end, p, length))
  if (start.some((s, i) => finish[i] - s < 0.001)) throw Error(f.name + ' · 两端裁切相交或移除了全部型材')
  const min = Math.min(...start),
    max = Math.max(...finish),
    centerLength = t(cuts.end, [0, 0], length) - t(cuts.start, [0, 0], 0)
  const angles = (cut?: Plane) => {
    if (!cut) return [0, 0]
    const n = dot(cut.normal, frame.n) > 0 ? cut.normal : mul(cut.normal, -1)
    const angle = (Math.acos(Math.min(1, Math.max(-1, dot(n, frame.n)))) * 180) / Math.PI
    return [
      angle,
      angle < 1e-6 ? 0 : ((Math.atan2(dot(n, frame.v), dot(n, frame.u)) * 180) / Math.PI + 360) % 360,
    ]
  }
  const [startAngle, startClock] = angles(cuts.start),
    [endAngle, endClock] = angles(cuts.end)
  const pad = 0.05
  return {
    contours: loops,
    length: max - min + 2 * pad,
    transform: frameMatrix(frame, [0, 0], 0),
    origin: add(origin, mul(frame.n, min - pad)),
    planes: [
      cuts.start ?? { normal: frame.n, offset: dot(frame.n, origin) },
      cuts.end ?? { normal: mul(frame.n, -1), offset: dot(mul(frame.n, -1), end) },
    ],
    item: {
      id: f.id,
      name: f.name,
      profile: label,
      centerLength,
      length: max - min,
      startAngle,
      endAngle,
      startClock,
      endClock,
    } as CutItem,
  }
}

export function weldCutList(items: CutItem[]) {
  const round = (v: number) => +v.toFixed(2)
  const groups = new Map<string, CutItem & { quantity: number; members: string[] }>()
  for (const item of items) {
    const dimension = {
      centerLength: round(item.centerLength),
      length: round(item.length),
      startAngle: round(item.startAngle),
      endAngle: round(item.endAngle),
      startClock: round(item.startClock),
      endClock: round(item.endClock),
    }
    const key = JSON.stringify([item.profile, ...Object.values(dimension)])
    const known = groups.get(key)
    if (known) {
      known.quantity++
      known.members.push(item.name)
    } else groups.set(key, { ...item, ...dimension, quantity: 1, members: [item.name] })
  }
  return [...groups.values()].sort(
    (a, b) => a.profile.localeCompare(b.profile, 'zh-CN') || b.length - a.length,
  )
}
export function weldCutCsv(items: CutItem[]) {
  return csvRows([
    [
      '型材',
      '数量',
      '最大下料长（mm）',
      '轴向中心长（mm）',
      '起端斜角（°）',
      '起端方位（°）',
      '末端斜角（°）',
      '末端方位（°）',
      '实例',
    ],
    ...weldCutList(items).map((i) => [
      i.profile,
      i.quantity,
      i.length,
      i.centerLength,
      i.startAngle,
      i.startClock,
      i.endAngle,
      i.endClock,
      i.members.join(' / '),
    ]),
  ])
}
