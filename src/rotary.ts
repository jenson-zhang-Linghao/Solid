// Rotary references use feature provenance and parametric coordinates, not mesh indices.
import type { Vec3 } from 'manifold-3d'
import { add, cross, dot, mul, sub } from './assemblyMath.ts'

export type RotaryKind = 'cylinder' | 'cone'
type GridPoint = [number, number, number]
export type RotaryRef = { owner: number; role: string; kind: RotaryKind; copy?: GridPoint }
export type ArcRef = {
  surface: RotaryRef
  cap: number
  side: -1 | 1
  open: boolean
  angle?: number
  station?: number
}
export type RotarySurface = RotaryRef & {
  start: Vec3
  axis: Vec3
  u: Vec3
  v: Vec3
  length: number
  radius: number
  slope: number
  segments: number
}
export type RotaryArc = {
  surface: RotarySurface
  center: Vec3
  radius: number
  normal: Vec3
  sweep: number
  start: number
  inward: boolean
  side: -1 | 1
}
const grid = 1000
const angularGrid = 1000000
export const tau = 2 * Math.PI
export const turnAngle = (a: number) => ((a % tau) + tau) % tau
export const gridPoint = (p: Vec3) => p.map((x) => Math.round(x * grid)) as GridPoint
export const angleKey = (a: number) => Math.round(turnAngle(a) * angularGrid)
const copyText = (s: RotaryRef) => (s.copy ? '~' + s.copy.join(',') : '')
export const rotaryKey = (s: RotaryRef) => [s.owner, s.kind, s.role].join('/') + copyText(s)
export const arcKey = (r: ArcRef) =>
  'arc:' +
  rotaryKey(r.surface) +
  '#' +
  [r.cap, r.side, r.open ? 1 : 0].join(',') +
  (r.angle === undefined && r.station === undefined
    ? ''
    : '@' + (r.angle ?? '-') + (r.station === undefined ? '' : ',' + r.station))
const id = (n: number) => Number.isInteger(n) && n >= 1 && n <= 2147483647
const rolePattern = /^[a-z][a-z0-9-]{0,47}$/
export function validRotary(r: RotaryRef) {
  return (
    !!r &&
    id(r.owner) &&
    (r.kind === 'cylinder' || r.kind === 'cone') &&
    typeof r.role === 'string' &&
    rolePattern.test(r.role) &&
    (r.copy === undefined ||
      (Array.isArray(r.copy) &&
        r.copy.length === 3 &&
        r.copy.every((n) => Number.isSafeInteger(n) && Math.abs(n) <= 1e10)))
  )
}

export function validArc(r: ArcRef) {
  return (
    !!r &&
    validRotary(r.surface) &&
    id(r.cap) &&
    (r.side === -1 || r.side === 1) &&
    (r.station === undefined || (Number.isInteger(r.station) && r.station >= 0 && r.station <= 1e6)) &&
    typeof r.open === 'boolean' &&
    (r.angle === undefined
      ? !r.open
      : r.open && Number.isInteger(r.angle) && r.angle >= 0 && r.angle <= Math.round(tau * angularGrid))
  )
}

export function parseArcKey(key: string): ArcRef | undefined {
  const match =
    /^arc:(\d+)\/(cylinder|cone)\/([a-z][a-z0-9-]{0,47})(?:~(-?\d+),(-?\d+),(-?\d+))?#(\d+),(-?1),([01])(?:@(\d+|-)(?:,(\d+))?)?$/.exec(
      key,
    )
  if (!match) return
  const [, owner, kind, role, x, y, z, cap, side, open, angle, station] = match
  const ref: ArcRef = {
    surface: {
      owner: +owner,
      role,
      kind: kind as RotaryKind,
      copy: x === undefined ? undefined : [+x, +y, +z],
    },
    cap: +cap,
    side: +side as -1 | 1,
    open: open === '1',
    angle: angle === undefined || angle === '-' ? undefined : +angle,
    station: station === undefined ? undefined : +station,
  }
  if (validArc(ref) && arcKey(ref) === key) return ref
}

export const rotaryRef = ({ owner, kind, role, copy }: RotarySurface): RotaryRef => ({
  owner,
  kind,
  role,
  copy,
})
export const radial = (s: RotarySurface, angle: number) =>
  add(mul(s.u, Math.cos(angle)), mul(s.v, Math.sin(angle)))
export const rotaryAngle = (s: RotarySurface, p: Vec3) => {
  const d = sub(p, s.start)
  return turnAngle(Math.atan2(dot(d, s.v), dot(d, s.u)))
}
export const circlePoint = (arc: RotaryArc, turn: number) =>
  add(arc.center, mul(radial(arc.surface, arc.start + arc.sweep * turn), arc.radius))
export const coversAngle = (arc: RotaryArc, witness: number) => {
  const delta = turnAngle(witness / angularGrid - arc.start)
  return delta <= arc.sweep + 2e-6 || tau - delta <= 2e-6
}
export const arcStation = ({ center, surface }: RotaryArc) =>
  Math.round((angularGrid * dot(sub(center, surface.start), surface.axis)) / surface.length)
export function rotarySurface(
  owner: number,
  role: string,
  start: Vec3,
  end: Vec3,
  u: Vec3,
  radii: [number, number],
  segments: number,
): RotarySurface | undefined {
  const direction = sub(end, start)
  const length = Math.hypot(...direction)
  if (length < 1e-6 || Math.max(...radii) <= 0 || Math.min(...radii) < 0) return
  const axis = mul(direction, 1 / length)
  const slope = (radii[1] - radii[0]) / length
  return {
    owner,
    role,
    start,
    axis,
    u,
    v: cross(axis, u),
    length,
    slope,
    radius: radii[0],
    segments,
    kind: Math.abs(slope) > 1e-7 ? 'cone' : 'cylinder',
  }
}

export function matchesRotary(s: RotarySurface, p: Vec3) {
  const d = sub(p, s.start)
  const h = dot(d, s.axis)
  const radius = s.radius + s.slope * h
  const tolerance = Math.max(1e-5, ...p.map((x) => Math.abs(x) * 4e-7))
  if (h < -tolerance || h > s.length + tolerance || radius < -tolerance) return false
  // A Boolean may place boundary vertices along a chord instead of on the ideal circle.
  const r = Math.hypot(dot(d, s.u), dot(d, s.v))
  return r <= radius + tolerance && r >= radius * Math.cos(Math.PI / s.segments) - tolerance
}
