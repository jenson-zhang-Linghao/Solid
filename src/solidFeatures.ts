import type { FaceRef, Feature } from './project'
import type { Vec3 } from 'manifold-3d'

export type Extrusion =
  | { kind: 'twoSides'; back: number }
  | { kind: 'next' }
  | { kind: 'face'; face: FaceRef; plane: number }
  | { kind: 'datum'; id: number }
export type Pattern = {
  sources: number[]
  guide?: { sketch: number; line: number }
  second?: { axis: number; step: number; count: number }
  plane?: number
  skip?: number[]
}
export type Thread = { standard: 'ISO261-coarse-v1'; size: string; depth: number }
export type Clearance = { standard: 'ISO273-medium-v1'; size: string }
export const clearanceSizes: Record<string, number> = { M3: 3.4, M4: 4.5, M5: 5.5, M6: 6.6, M8: 9, M10: 11 }
export const threadSizes: Record<string, { nominal: number; pitch: number; bore: number }> = {
  M3: { nominal: 3, pitch: 0.5, bore: 2.5 },
  M4: { nominal: 4, pitch: 0.7, bore: 3.3 },
  M5: { nominal: 5, pitch: 0.8, bore: 4.2 },
  M6: { nominal: 6, pitch: 1, bore: 5 },
  M8: { nominal: 8, pitch: 1.25, bore: 6.8 },
  M10: { nominal: 10, pitch: 1.5, bore: 8.5 },
  M12: { nominal: 12, pitch: 1.75, bore: 10.2 },
}
export function threadSpec(f: Feature) {
  if (f.thread === undefined) return
  const t = f.thread
  if (
    f.kind !== 'drill' ||
    !t ||
    t.standard !== 'ISO261-coarse-v1' ||
    typeof t.size !== 'string' ||
    !Object.hasOwn(threadSizes, t.size) ||
    !Number.isFinite(t.depth) ||
    t.depth <= 0 ||
    f.p.form !== 1 ||
    (!f.through && t.depth > f.p.h)
  )
    throw Error(f.name + ' · 螺纹规格或有效深度无效')
  return threadSizes[t.size]
}
export function clearanceDiameter(f: Feature) {
  const c = f.clearance
  if (c === undefined) return
  if (
    f.kind !== 'drill' ||
    f.thread ||
    !c ||
    c.standard !== 'ISO273-medium-v1' ||
    typeof c.size !== 'string' ||
    f.p.form !== 1 ||
    !Object.hasOwn(clearanceSizes, c.size)
  )
    throw Error(f.name + ' · 公制间隙孔规格无效')
  return clearanceSizes[c.size]
}
export const holeDiameter = (f: Feature) => threadSpec(f)?.bore ?? clearanceDiameter(f) ?? f.p.diameter

export const separateKinds = new Set([
  'spaceSweep',
  'guidedLoft',
  'box',
  'circle',
  'profileBoss',
  'revolveBoss',
  'sweep',
  'loft',
  'spin',
  'stepBase',
])
export type BodyOption = { name: string; hidden?: boolean }
export type BodyRange = {
  id: number
  name: string
  solids: number
  volume: number
  hidden: boolean
  vertexStart: number
  vertexCount: number
  triangleStart: number
  triangleCount: number
}
export const axisDirection = (i: number): Vec3 => (i === 0 ? [1, 0, 0] : i === 1 ? [0, 0, 1] : [0, -1, 0])
export const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const scale = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k]
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export type PatternPose =
  | { kind: 'translation'; delta: Vec3 }
  | { kind: 'mirror' | 'rotation'; axis: Vec3; origin: Vec3; degrees: number }
export function patternPoses(
  f: Feature,
  axis = axisDirection(f.p.axis),
  origin: Vec3 = [0, 0, 0],
): PatternPose[] {
  const { step, count, angle, offset } = f.p
  if (f.kind === 'mirror')
    return [{ kind: 'mirror', axis, origin: f.pattern?.plane ? origin : scale(axis, offset), degrees: 0 }]
  const second = f.pattern?.second
  if (second && Math.abs(dot(axis, axisDirection(second.axis))) > 0.999)
    throw Error('第二阵列方向不能平行于第一方向')
  const rows: PatternPose[] = []
  const skip = new Set(f.pattern?.skip)
  for (let j = 0; j < (second?.count ?? 1); j++)
    for (let i = 0; i < count; i++) {
      const position = j * count + i + 1
      if (position === 1 || skip.has(position)) continue
      rows.push(
        f.kind === 'linear'
          ? {
              kind: 'translation',
              delta: plus(
                scale(axis, step * i),
                second ? scale(axisDirection(second.axis), second.step * j) : [0, 0, 0],
              ),
            }
          : {
              kind: 'rotation',
              axis,
              origin,
              degrees: (angle / (Math.abs(angle - 360) < 1e-8 || !f.pattern ? count : count - 1)) * i,
            },
      )
    }
  if (!rows.length) throw Error('请至少保留一个阵列副本')
  return rows
}

export function targetOf(
  f: Feature,
  bodies: Map<number, unknown>,
  owners: Map<number, number>,
  primary?: number,
) {
  if (f.newBody) return f.id
  if (f.targetBody !== undefined) return f.targetBody
  const reference =
    f.face?.owner ?? f.sketchId ?? f.baseId ?? f.sourceId ?? f.pattern?.sources[0] ?? f.edges?.[0]?.owner
  const inherited = reference === undefined ? undefined : owners.get(reference)
  if (inherited !== undefined) return inherited
  return primary ?? bodies.keys().next().value ?? f.id
}
