import { centeredPost, radialHit, radialPlan, radialSlots } from './radial'
import type { Vec3 } from 'manifold-3d'
import type { Feature } from './project'
import type { Pt } from './sketch'
import type { shellPlan, ShellReport } from './shell'
import { framePoint, projectPoint } from './frame'
import { topology } from './topology'

export type ShellPlan = ReturnType<typeof shellPlan>
export type RibReport = {
  base: number
  top: number
  clearance: number
  added: number
  minOffset: number
  maxOffset: number
}
export type FloorEdge = { closed?: boolean; owner: number; segments: [number, number, number, number][] }

// A shell floor may consist of multiple islands. Preserve the adjacent
// feature owner so an interference points to the actual hole or boss.
export function floorEdges(mesh: Parameters<typeof topology>[0], host: Feature, plan: ShellPlan) {
  const { faces } = topology(mesh)
  const floorEdges = new Set(
    faces
      .filter(
        (face) => face.owner === host.id && face.plane === host.p.plane && face.sign === host.face!.sign,
      )
      .flatMap((face) => face.edges),
  )
  const local = (id: number): Pt => {
    const i = id * 3
    const [x, y] = projectPoint(plan.basis, [mesh.pos[i], mesh.pos[i + 1], mesh.pos[i + 2]])
    return [x - plan.center[0], y - plan.center[1]]
  }
  const result: FloorEdge[] = []
  for (const face of faces) {
    if (face.owner === host.id) continue
    for (const edge of face.edges)
      if (floorEdges.has(edge)) {
        result.push({
          owner: face.owner,
          closed: edge.corners.length === 0,
          segments: edge.segments.map(([a, b]) => [...local(a), ...local(b)]),
        })
      }
  }
  return result
}

export function crossesEdge(edge: FloorEdge, f: Feature) {
  if (f.kind === 'radialRib') return radialHit(edge, f)
  const { axis, offset, thickness } = f.p
  const k = 1 - axis
  const tolerance = thickness / 2 + 1e-5
  return edge.segments.some(
    (s) => Math.min(s[k], s[k + 2]) <= offset + tolerance && Math.max(s[k], s[k + 2]) >= offset - tolerance,
  )
}

export function patternRib(f: Feature, shell: ShellReport): Feature {
  if (f.ribPattern) return f
  const { axis, offset, thickness } = f.p
  const size = (shell.taper?.far ?? [shell.width, shell.length])[1 - axis]
  const { minOffset, maxOffset } = ribRange(f, shell)
  const room = Math.min(maxOffset - offset, offset - minOffset)
  const step = Math.max(thickness + 0.1, Math.floor(Math.min(size / 5, room * 0.85) * 10) / 10)
  return {
    ...f,
    ribPattern: { count: 3, step, mode: 'center', skip: [] },
  }
}

export function ribPitch(f: Feature, shell: ShellReport) {
  const a = f.ribPattern!
  const span = (shell.taper?.far ?? [shell.width, shell.length])[1 - f.p.axis]
  // Equal clear widths include the two spaces between ribs and walls.
  return a.mode === 'equal' ? (span + f.p.thickness) / (a.count + 1) : a.step!
}

export function ribSlots(
  f: Feature,
  shell: ShellReport,
): { index: number; skipped: boolean; member: Feature }[] {
  const a = f.ribPattern
  if (!a) return [{ index: 1, skipped: false, member: f }]
  if (!Number.isInteger(a.count) || a.count < 2 || a.count > 32) return []
  const pitch = ribPitch(f, shell)
  const first = f.p.offset - (a.mode === 'start' ? 0 : ((a.count - 1) * pitch) / 2)
  return Array.from({ length: a.count }, (_, i) => ({
    index: i + 1,
    skipped: a.skip.includes(i + 1),
    member: {
      ...f,
      ribPattern: undefined,
      name: f.name + ' · 第 ' + (i + 1) + ' 位',
      p: { ...f.p, offset: first + i * pitch },
    },
  }))
}
export function ribMembers(f: Feature, shell: ShellReport, post?: Feature) {
  if (f.postId !== undefined) {
    if (!post || post.id !== f.postId || !centeredPost(post))
      throw Error(f.name + ' · 关联的安装柱必须居中，请将柱心偏移设为 0 或解除关联')
    if (f.p.h > post.p.h)
      throw Error(f.name + ' · 筋高不能超过「' + post.name + '」的柱高 ' + post.p.h + ' mm')
  }
  if (f.kind === 'radialRib')
    return radialSlots(f, post)
      .filter((s) => !s.skipped)
      .map((s) => s.member)
  return ribSlots(f, shell)
    .filter((s) => !s.skipped)
    .map((s) => s.member)
}
export function parallelContact(f: Feature, other: Feature) {
  return (
    f.p.axis === other.p.axis &&
    Math.abs(f.p.offset - other.p.offset) <= (f.p.thickness + other.p.thickness) / 2 + 1e-6
  )
}
export function ribRange(f: Feature, report: ShellReport) {
  const { axis, thickness, h } = f.p
  const { depth, width, length, taper, radii } = report
  const floorSize: Pt = taper?.far ?? [width, length]
  const rim = [width, length]
  const atTop = (i: number) => floorSize[i] + ((rim[i] - floorSize[i]) * h) / depth
  const side = 1 - axis
  const half = (Math.min(floorSize[side], atTop(side)) - thickness) / 2
  const [ne = 0, nw = 0, sw = 0, se = 0] = radii
  const minOffset = -half + Math.max(sw, axis ? nw : se)
  const maxOffset = half - Math.max(ne, axis ? se : nw)
  return { minOffset, maxOffset, base: floorSize[axis], top: atTop(axis) }
}

export function ribPlan(f: Feature, shell: Feature, plan: ShellPlan, previous: Feature[]) {
  if (f.kind === 'radialRib') return radialPlan(f, shell, plan, previous)
  const { axis, thickness, offset, h } = f.p
  const { basis, center, report, floor } = plan
  const fail = (msg: string) => Error(f.name + ' · ' + msg)
  if (floor === undefined || report.circular) throw fail('请选择单端开口的矩形壳体')
  const sign = shell.face!.sign
  const { depth } = report
  if (h > depth) throw fail('筋高不能超过内腔深度 ' + +depth.toFixed(4) + ' mm')
  const side = 1 - axis
  const { minOffset, maxOffset, base, top } = ribRange(f, report)
  if (maxOffset - minOffset <= 2e-6) throw fail('筋厚过大，请减小筋厚或调整方向')
  if (offset <= minOffset + 1e-6 || offset >= maxOffset - 1e-6)
    throw fail(
      `偏移量须在 ${+minOffset.toFixed(3)} 与 ${+maxOffset.toFixed(3)} mm 之间，避免碰到侧壁或内圆角`,
    )
  let added = ((base + top) * h * thickness) / 2
  for (const other of previous) {
    const p = other.p
    if (p.axis === axis) {
      if (parallelContact(f, other)) throw fail('与「' + other.name + '」重叠或相切，请调整偏移')
    } else {
      // Parallel ribs cannot overlap, so each crossing is counted exactly once.
      added -= Math.min(h, p.h) * thickness * p.thickness
    }
  }
  const centerline: Pt = [...center]
  centerline[side] += offset
  const size = (span: number, t: number): Pt => (axis === 0 ? [span, t] : [t, span])
  const dimensions = size(Math.max(base, top) + 2, thickness)
  const start = sign > 0 ? floor : floor - h
  const origin = framePoint(
    basis,
    [centerline[0] - dimensions[0] / 2, centerline[1] - dimensions[1] / 2],
    start,
  )
  const normal = side === 0 ? basis.u : basis.v
  const keepSide = normal[0] > 0 || normal[2] > 0 ? -1 : 1
  const section = { n: normal.map((x) => x * keepSide) as Vec3, offset: centerline[side] * keepSide }
  const info: RibReport = { base, top, added, clearance: depth - h, minOffset, maxOffset }
  return {
    basis,
    centerline,
    start,
    origin,
    dimensions,
    info,
    section,
    sign,
    floor,
    footprint: size(base, thickness),
    probeCenter: centerline,
  }
}
