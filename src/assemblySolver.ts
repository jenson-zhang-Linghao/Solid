import type { Assembly, Instance, Mate, Pose, Vec } from './assembly'
import {
  add,
  axes,
  cross,
  dot,
  mul,
  pointAt,
  qMultiply,
  qRotation,
  rotate,
  sub,
  unit,
  vectorAngle,
} from './assemblyMath'

export type Reference = { id: string; kind: 'axis' | 'plane'; label: string; point: Vec; direction: Vec }
export type References = Map<number, Map<string, Reference>>
type Resolved = { mate: Mate; a: Reference; b: Reference }
export type MateSide = 'a' | 'b'
export type MateIssue = { id: number; text: string; sides?: MateSide[] }
const angularScale = 16
const linearTolerance = 1e-5
const mateTolerance = 3 * linearTolerance
const radians = Math.PI / 180

export function allowsMateReference(kind: Mate['kind'], reference: Reference) {
  return kind === 'angle' || reference.kind === (kind === 'concentric' ? 'axis' : 'plane')
}

function resolveMate(mate: Mate, references: References): Resolved | MateIssue {
  const lookup = ({ instance, ref }: Mate['a']) => references.get(instance)?.get(ref)
  const a = lookup(mate.a),
    b = lookup(mate.b)
  if (a && b && allowsMateReference(mate.kind, a) && allowsMateReference(mate.kind, b)) {
    if (mate.kind === 'angle' && a.kind !== b.kind)
      return { id: mate.id, text: '角度配合需要两平面或两根轴', sides: ['a', 'b'] }
    return { mate, a, b }
  }
  const sides: MateSide[] = []
  if (!a || !allowsMateReference(mate.kind, a)) sides.push('a')
  if (!b || !allowsMateReference(mate.kind, b)) sides.push('b')
  return { id: mate.id, text: '引用 ' + sides.join('、').toUpperCase() + ' 已失联，请重选面或轴', sides }
}

export function mateResolved(mate: Mate, references: References) {
  return 'mate' in resolveMate(mate, references)
}

function mateResidual({ mate, a, b }: Resolved, one: Pose, two: Pose) {
  const normal = rotate(one.rotation, a.direction)
  const facing = mul(rotate(two.rotation, b.direction), mate.opposite ? -1 : 1)
  if (mate.kind === 'angle') {
    if (mate.value === 0 || mate.value === 180)
      return mul(vectorAngle(normal, mul(facing, mate.value === 180 ? -1 : 1)), angularScale)
    const measured = Math.atan2(Math.hypot(...cross(normal, facing)), dot(normal, facing))
    return [(measured - mate.value * radians) * angularScale]
  }
  const delta = sub(pointAt(two, b.point), pointAt(one, a.point))
  const parallel = mul(vectorAngle(normal, facing), angularScale)
  const distance = dot(delta, normal)
  const translation =
    mate.kind === 'concentric'
      ? sub(delta, mul(normal, distance))
      : [distance - (mate.kind === 'distance' ? mate.value : 0)]
  return [...translation, ...parallel]
}

function exceedsTolerance(residual: number[], tolerance = mateTolerance) {
  return residual.some((x) => !Number.isFinite(x) || Math.abs(x) > tolerance)
}

export function mateDiagnostics(doc: Assembly, references: References) {
  const instances = new Map(doc.instances.map((item) => [item.id, item]))
  const issues = new Map<number, MateIssue>()
  for (const mate of doc.mates) {
    const match = resolveMate(mate, references)
    if (!('mate' in match)) issues.set(mate.id, match)
    else if (
      exceedsTolerance(mateResidual(match, instances.get(mate.a.instance)!, instances.get(mate.b.instance)!))
    )
      issues.set(mate.id, { id: mate.id, text: '当前位姿未满足配合' })
  }
  return issues
}

function prepare(doc: Assembly, references: References) {
  const slots = new Map(doc.instances.map((item, i) => [item.id, i]))
  const matched: Resolved[] = []
  const issues: MateIssue[] = []
  for (const mate of doc.mates) {
    const match = resolveMate(mate, references)
    if ('mate' in match) matched.push(match)
    else issues.push(match)
  }
  const free = doc.instances.flatMap((item, i) => (item.fixed ? [] : [i]))
  const pose = doc.instances.slice()
  function residual(poses: Pose[]) {
    return matched.flatMap((match) =>
      mateResidual(match, poses[slots.get(match.mate.a.instance)!], poses[slots.get(match.mate.b.instance)!]),
    )
  }
  return { slots, matched, issues, free, pose, residual }
}

function adjust(item: Instance, delta: number[], at: number): Instance {
  return {
    ...item,
    position: add(item.position, [delta[at], delta[at + 1], delta[at + 2]]),
    rotation: qMultiply(qRotation([delta[at + 3], delta[at + 4], delta[at + 5]]), item.rotation),
  }
}

function jacobian(pose: Instance[], free: number[], residual: (p: Pose[]) => number[], rows: number) {
  const n = free.length * 6
  const jac = Array.from({ length: rows }, () => new Float64Array(n))
  for (let i = 0; i < n; i++) {
    const index = free[Math.floor(i / 6)],
      axis = i % 6,
      base = pose[index]
    const d = [0, 0, 0, 0, 0, 0],
      h = axis < 3 ? 1e-4 : 1e-6
    d[axis] = h
    pose[index] = adjust(base, d, 0)
    const upper = residual(pose)
    d[axis] = -h
    pose[index] = adjust(base, d, 0)
    const lower = residual(pose)
    pose[index] = base
    for (let j = 0; j < rows; j++) jac[j][i] = (upper[j] - lower[j]) / (2 * h)
  }
  return jac
}

// Damped least squares keeps redundant constraints solvable and selects a small
// correction to the proposed pose, preserving the free motion of the mechanism.
function correction(jac: Float64Array[], residual: number[], damping: number) {
  const n = jac[0].length
  const matrix = Array.from({ length: n }, () => new Float64Array(n))
  const rhs = new Float64Array(n)
  for (let r = 0; r < jac.length; r++) {
    const row = jac[r]
    for (let i = 0; i < n; i++)
      if (row[i]) {
        rhs[i] -= row[i] * residual[r]
        for (let k = 0; k <= i; k++) matrix[i][k] += row[i] * row[k]
      }
  }
  // Cholesky factorization of JᵀJ + λI.
  for (let i = 0; i < n; i++) {
    matrix[i][i] += damping
    for (let k = 0; k <= i; k++) {
      let value = matrix[i][k]
      for (let j = 0; j < k; j++) value -= matrix[i][j] * matrix[k][j]
      matrix[i][k] = i === k ? Math.sqrt(value) : value / matrix[k][k]
    }
  }
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) rhs[i] -= matrix[i][k] * rhs[k]
    rhs[i] /= matrix[i][i]
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) rhs[i] -= matrix[k][i] * rhs[k]
    rhs[i] /= matrix[i][i]
  }
  return Array.from(rhs)
}

function seedPoses(placement: Instance[], match: Resolved, slots: Map<number, number>) {
  const { mate, a, b } = match
  const x = slots.get(mate.a.instance)!,
    y = slots.get(mate.b.instance)!
  if (placement[x].fixed && placement[y].fixed) return []
  const u = rotate(placement[x].rotation, a.direction)
  const v = mul(rotate(placement[y].rotation, b.direction), mate.opposite ? -1 : 1)
  const cosine = dot(u, v)
  if (Math.abs(cosine) < 0.999999) return []
  const current = Math.atan2(Math.hypot(...cross(u, v)), cosine)
  const desired = mate.kind === 'angle' ? mate.value * radians : 0
  if (Math.abs(desired - current) * angularScale <= mateTolerance) return []
  const first = unit(cross(u, Math.abs(u[0]) < 0.8 ? axes[0] : axes[1]))
  const moving = placement[y].fixed ? x : y
  const end = moving === x ? a : b
  const item = placement[moving]
  return [first, cross(u, first)].map((axis) => {
    const rotation = qMultiply(qRotation(mul(axis, desired - current)), item.rotation)
    const pose = placement.slice()
    pose[moving] = { ...item, rotation, position: sub(pointAt(item, end.point), rotate(rotation, end.point)) }
    return pose
  })
}

export function solveAssembly(doc: Assembly, references: References, newMate?: number) {
  const { matched, issues, free, residual, slots, pose: placement } = prepare(doc, references)
  const cost = (v: number[]) => v.reduce((sum, n) => sum + n * n, 0)
  function converge(start: Instance[]) {
    let pose = start
    let error = residual(pose)
    for (let step = 0; step < 28 && free.length && exceedsTolerance(error, linearTolerance); step++) {
      const jac = jacobian(pose, free, residual, error.length)
      const update = correction(jac, error, 0.00001)
      const previous = cost(error)
      let improved = false
      for (let fraction = 1; fraction >= 1 / 128; fraction /= 2) {
        const delta = update.map((x) => x * fraction)
        const test = pose.slice()
        free.forEach((index, i) => {
          test[index] = adjust(pose[index], delta, i * 6)
        })
        const next = residual(test)
        if (cost(next) < previous) {
          pose = test
          error = next
          improved = true
          break
        }
      }
      if (!improved) break
    }
    return { pose, error }
  }
  const seeded = matched.find(({ mate }) => mate.id === newMate)
  let seeds = seeded ? seedPoses(placement, seeded, slots) : []
  if (!seeds.length)
    for (const match of matched) {
      if (match.mate.kind !== 'angle') continue
      seeds = seedPoses(placement, match, slots)
      if (seeds.length) break
    }
  let best = converge(seeds[0] ?? placement)
  if (seeds.length && exceedsTolerance(best.error)) {
    // Different tangent directions are needed if existing mates already
    // constrain the first direction at a parallel or antiparallel pose.
    for (const seed of [seeds[1], placement]) {
      const candidate = converge(seed)
      if (!exceedsTolerance(candidate.error) || cost(candidate.error) < cost(best.error)) best = candidate
      if (!exceedsTolerance(best.error)) break
    }
  }
  const conflicts = matched.filter((match) =>
    exceedsTolerance(
      mateResidual(
        match,
        best.pose[slots.get(match.mate.a.instance)!],
        best.pose[slots.get(match.mate.b.instance)!],
      ),
    ),
  )
  for (const { mate } of conflicts) issues.push({ id: mate.id, text: '配合冲突或无法收敛' })
  return { doc: conflicts.length ? doc : { ...doc, instances: best.pose }, issues }
}

function inner(a: Float64Array, b: Float64Array) {
  let value = 0
  for (let i = 0; i < a.length; i++) value += a[i] * b[i]
  return value
}
function subtractProjection(v: Float64Array, basis: Float64Array[]) {
  for (const b of basis) {
    const proj = inner(v, b)
    for (let i = 0; i < v.length; i++) v[i] -= proj * b[i]
  }
  return v
}
function orthonormal(rows: Float64Array[]) {
  const basis: Float64Array[] = []
  for (const row of rows) {
    const scale = Math.sqrt(inner(row, row))
    if (scale < 1e-10) continue
    const v = subtractProjection(
      row.map((x) => x / scale),
      basis,
    )
    const length = Math.sqrt(inner(v, v))
    if (length > 1e-6) basis.push(v.map((x) => x / length))
  }
  return basis
}
export function movement(doc: Assembly, references: References) {
  const { free, pose, residual } = prepare(doc, references)
  const rows = residual(pose).length,
    n = free.length * 6
  const local = new Map<number, number>(),
    linear = new Map<number, number>(),
    angular = new Map<number, number>()
  for (const item of doc.instances) {
    const freeAxes = !rows && !item.fixed ? 3 : 0
    local.set(item.id, freeAxes * 2)
    linear.set(item.id, freeAxes)
    angular.set(item.id, freeAxes)
  }
  if (!rows) return { total: n, local, linear, angular }
  const basis = orthonormal(jacobian(pose, free, residual, rows))
  free.forEach((index, i) => {
    const projections = Array.from({ length: 6 }, (_, axis) => {
      const v = new Float64Array(n)
      v[i * 6 + axis] = 1
      return subtractProjection(v, basis)
    })
    // Keep near-zero numerical noise from appearing as a movable axis.
    for (const v of projections) for (let j = 0; j < n; j++) if (Math.abs(v[j]) < 5e-6) v[j] = 0
    const id = pose[index].id
    local.set(id, orthonormal(projections).length)
    linear.set(id, orthonormal(projections.slice(0, 3)).length)
    angular.set(id, orthonormal(projections.slice(3)).length)
  })
  return { total: n - basis.length, local, linear, angular }
}
