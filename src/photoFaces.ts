import type { Engine } from './engine'
import { surfaceKey, type Face, type topology } from './topology'
import type { Shape } from './model'
import type { FaceAppearance, StudioCamera } from './studioSpec'

type Topology = ReturnType<typeof topology>

// Prefer the same feature-owned references as sketches. Other connected faces use
// geometry, so reordering triangles cannot silently swap two appearances.
export function photoFaces(shape: Shape, topo: Topology) {
  const candidates = new Map<string, Face[]>()
  for (const face of topo.faces) {
    if (face.owner < 1) continue // Generated section caps have no part-surface identity.
    let key: string
    if (face.support) {
      const local = surfaceKey(face.support, face.plane ?? 1)
        .split('/')
        .slice(1)
        .join('/')
      key = face.owner + '/surface/' + local
    } else {
      const lo = [Infinity, Infinity, Infinity],
        hi = [-Infinity, -Infinity, -Infinity]
      for (const tri of face.triangles) {
        for (let i = tri * 3; i < tri * 3 + 3; i++) {
          const v = shape.index[i] * 3
          for (let k = 0; k < 3; k++) {
            lo[k] = Math.min(lo[k], shape.pos[v + k])
            hi[k] = Math.max(hi[k], shape.pos[v + k])
          }
        }
      }
      key = face.owner + '/geometry/' + [...lo, ...hi, face.area].map((n) => Math.round(n * 1000)).join(',')
    }
    const group = candidates.get(key) ?? []
    group.push(face)
    candidates.set(key, group)
  }
  const byKey = new Map<string, Face>()
  const byFace = new Map<Face, string>()
  for (const [key, matches] of candidates) {
    if (matches.length !== 1) continue
    byKey.set(key, matches[0])
    byFace.set(matches[0], key)
  }
  const resolve = (key: string) => {
    const direct = byKey.get(key)
    if (direct) return direct
    const match = /^(\d+)\/surface\/(.+@.+)$/.exec(key)
    return match ? topo.resolveSurface(match[1] + '/' + match[2]) : undefined
  }
  function assignments(items: FaceAppearance[]) {
    const result = new Map<string, Face>()
    const counts = new Map<Face, number>()
    for (const item of items) {
      const face = resolve(item.face)
      if (!face) continue
      result.set(item.face, face)
      counts.set(face, (counts.get(face) ?? 0) + 1)
    }
    for (const [key, face] of result) if (counts.get(face)! > 1) result.delete(key)
    return result
  }
  return { byKey, byFace, resolve, assignments }
}

export function cameraOf(e: Engine): StudioCamera {
  const turn = 2 * Math.PI
  return {
    angle: [e.angle[0] % turn, e.angle[1], (e.angle[2] ?? 0) % turn],
    target: e.target.toArray(),
    span: e.h / e.ppu,
    zoom: e.zoom,
  }
}
export function restoreCamera(e: Engine, saved?: StudioCamera) {
  if (!saved) return
  e.angle = [...saved.angle]
  e.target.fromArray(saved.target)
  e.zoom = saved.zoom
  e.scale = e.h / (saved.span * saved.zoom)
  e.draw()
}
