import type { Feature } from './project'
import type { Pt } from './sketch'
import type { XYZ } from './advancedSpec'
import { prismMesh, simplePolygon } from './manufacturingMesh'
import type { Frame } from './frame'
import { isSheetCut } from './manufacturingSpec'
import {
  flatCut,
  opening,
  openingBounds,
  openingsTouch,
  translateOpening,
  type FlatCut,
  type SheetOpening,
} from './sheetCut'

export type BendLine = { id: number; at: number; allowance: number; angle: number; radius: number }
export type FlatPattern = {
  width: number
  length: number
  thickness: number
  bends: BendLine[]
  holes: { id: number; x: number; y: number; radius: number }[]
  cuts: FlatCut[]
  featureIds: number[]
}
export type SheetPlan = {
  base: Feature
  end: Feature
  history: Feature[]
  flat: FlatPattern
  openings: { shape: SheetOpening; center: XYZ; basis: Frame; radius?: number }[]
}

export function sheetPlan(end: Feature, features: Feature[]): SheetPlan {
  const byId = new Map(features.map((f) => [f.id, f]))
  const history: Feature[] = []
  let current = end
  const featuresInOrder: Feature[] = []
  while (current.kind !== 'sheetBase') {
    if (current.kind === 'sheetBend') history.unshift(current)
    else if (!isSheetCut(current.kind)) throw Error('钣金须沿同一基体法兰加工')
    featuresInOrder.unshift(current)
    const previous = byId.get(current.sheetParent!)
    if (!previous || history.length > 12 || featuresInOrder.length > 76)
      throw Error('钣金须有基体法兰，最多支持 12 道折弯和 64 个切口')
    current = previous
  }
  const { w, d, thickness, kFactor } = current.p
  let length = d,
    direction = 0,
    point: Pt = [d, 0]
  const flanges = new Map([[current.id, { at: 0, length: d, direction: 0, point: [0, 0] as Pt }]])
  const bends = history.map((f): BendLine => {
    const { bendRadius, bendAngle, length: leg } = f.p
    const allowance = ((Math.abs(bendAngle) * Math.PI) / 180) * (bendRadius + kFactor * thickness)
    const at = length + allowance / 2
    const angle = (bendAngle * Math.PI) / 180
    const signedRadius = (bendRadius + thickness / 2) * Math.sign(angle)
    const before = direction
    direction += angle
    point = [
      point[0] + signedRadius * (Math.sin(direction) - Math.sin(before)),
      point[1] + signedRadius * (Math.cos(before) - Math.cos(direction)),
    ]
    flanges.set(f.id, { at: length + allowance, length: leg, direction, point })
    point = [point[0] + leg * Math.cos(direction), point[1] + leg * Math.sin(direction)]
    length += allowance + leg
    return { id: f.id, at, allowance, angle: bendAngle, radius: bendRadius }
  })
  const flatHoles: FlatPattern['holes'] = []
  const cuts: FlatCut[] = []
  const placed: SheetOpening[] = []
  const openings = featuresInOrder
    .filter((feature) => isSheetCut(feature.kind))
    .map((feature) => {
      const flange = flanges.get(feature.sheetFlange!)
      const { x, y, diameter } = feature.p
      const fail = (reason: string) => Error(feature.name + ' · ' + reason)
      if (!flange) throw fail('切口所在法兰不属于当前钣金')
      const shape = opening(feature)
      const [left, bottom, right, top] = openingBounds(translateOpening(shape, [x, y]))
      if (left <= 1e-5 || right >= flange.length - 1e-5 || bottom <= -w / 2 + 1e-5 || top >= w / 2 - 1e-5)
        throw fail('轮廓必须完整位于直法兰内，请避开折弯区与板边')
      const center2: Pt = [flange.at + x, w / 2 + y]
      const flatShape = translateOpening(shape, center2)
      const prior = placed.find((cut) => openingsTouch(flatShape, cut))
      const radius = feature.kind === 'sheetHole' ? diameter / 2 : undefined
      if (prior)
        throw fail(
          (radius && flatHoles.some((hole) => hole.id === prior.id) ? '钣金孔重叠' : '切口轮廓相交或贴边') +
            ' · ' +
            prior.name,
        )
      placed.push(flatShape)
      if (radius) flatHoles.push({ id: feature.id, x: center2[0], y: center2[1], radius })
      else cuts.push(flatCut(flatShape))
      const c = Math.cos(flange.direction),
        s = Math.sin(flange.direction)
      const center: XYZ = [flange.point[0] + x * c, y, flange.point[1] + x * s]
      const basis: Frame = { u: [c, 0, s], v: [0, 1, 0], n: [-s, 0, c] }
      return { shape, center, basis, radius }
    })
  if (openings.length > 64) throw Error('单件钣金最多支持 64 个切口')
  return {
    base: current,
    end,
    history,
    openings,
    flat: {
      width: w,
      length,
      thickness,
      bends,
      holes: flatHoles,
      cuts,
      featureIds: [current.id, ...featuresInOrder.map((f) => f.id)],
    },
  }
}

function crossSection({ base, history }: SheetPlan) {
  const { thickness, d } = base.p
  const bottom: Pt[] = [],
    top: Pt[] = []
  let point: Pt = [0, 0],
    direction = 0
  const station = () => {
    const [x, z] = point,
      dx = (Math.sin(direction) * thickness) / 2,
      dz = (Math.cos(direction) * thickness) / 2
    bottom.push([x + dx, z - dz])
    top.push([x - dx, z + dz])
  }
  const flange = (length: number) => {
    point = [point[0] + length * Math.cos(direction), point[1] + length * Math.sin(direction)]
    station()
  }
  station()
  flange(d)
  for (const f of history) {
    const { bendRadius, bendAngle, length } = f.p,
      theta = (bendAngle * Math.PI) / 180
    const radius = (bendRadius + thickness / 2) * Math.sign(theta)
    const [x, z] = point,
      start = direction
    const steps = Math.max(2, Math.ceil(Math.abs(bendAngle) / 2))
    for (let j = 1; j <= steps; j++) {
      direction = start + (theta * j) / steps
      point = [
        x + radius * (Math.sin(direction) - Math.sin(start)),
        z + radius * (Math.cos(start) - Math.cos(direction)),
      ]
      station()
    }
    flange(length)
  }
  return [...bottom, ...top.reverse()]
}
export function sheetMesh(plan: SheetPlan) {
  const polygon = crossSection(plan)
  simplePolygon(polygon, plan.end.name)
  const height = plan.flat.width / 2
  // X and Z define the cross section. Extrusion along negative Y preserves winding.
  const at = (y: number) => polygon.map(([x, z]): XYZ => [x, y, z])
  return prismMesh(polygon, at(height), at(-height))
}
