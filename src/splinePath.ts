import { add, mul, sub, unit } from './assemblyMath'
import type { XYZ } from './advancedSpec'

export function splineStations(path: XYZ[], divisions = 6) {
  const distances = path.slice(1).map((point, i) => Math.hypot(...sub(point, path[i])))
  if (distances.some((distance) => distance < 0.001)) throw Error('样条路径含重复点或间距小于 0.001 mm')
  const directions = path.slice(1).map((point, i) => unit(sub(point, path[i])))
  const tangents = path.map((_, i) => {
    if (i === 0) return directions[0]
    if (i === path.length - 1) return directions.at(-1)!
    const d = distances[i - 1] + distances[i]
    const averaged = add(mul(directions[i - 1], distances[i] / d), mul(directions[i], distances[i - 1] / d))
    if (Math.hypot(...averaged) < 0.1) throw Error('样条路径在节点 ' + (i + 1) + ' 折返')
    return averaged
  })
  const result = [{ center: path[0], tangent: unit(tangents[0]) }]
  for (const [i, distance] of distances.entries()) {
    const a = path[i],
      b = path[i + 1]
    const u = mul(tangents[i], distance),
      v = mul(tangents[i + 1], distance)
    for (let j = 1; j <= divisions; j++) {
      const t = j / divisions,
        t2 = t * t,
        t3 = t2 * t
      const center = add(
        add(mul(a, 2 * t3 - 3 * t2 + 1), mul(b, -2 * t3 + 3 * t2)),
        add(mul(u, t3 - 2 * t2 + t), mul(v, t3 - t2)),
      )
      const derivative = add(
        mul(sub(b, a), 6 * t - 6 * t2),
        add(mul(u, 3 * t2 - 4 * t + 1), mul(v, 3 * t2 - 2 * t)),
      )
      if (Math.hypot(...derivative) < 1e-7) throw Error('样条路径含尖点')
      result.push({ center, tangent: unit(derivative) })
    }
  }
  return result
}
