import type { StepBody } from './imported'
import { resolvedFeature, type Shape } from './model'
import { dependencies, type Part } from './project'
import type { DrawingGeometry } from './drawing'
import type { Pose } from './assembly'
export type Vector = [number, number, number]
export type FaceMeasurement = { distance: number; angle?: number; axisDistance?: number }
export type StepRequest =
  | {
      inspect?: boolean
      drawing?: { section: number }
      part: Part
      volume: number
      solids: number
      sketchOffsets: Shape['sketchOffsets']
      sketchFrames?: Shape['sketchFrames']
      extrusions?: Shape['extrusions']
      bodyVolumes?: { id: number; volume: number; solids: number }[]
      sweepCuts?: Shape['sweepCuts']
      loftCuts?: Shape['loftCuts']
      importedCuts?: Shape['importedCuts']
      finishEdges?: Shape['finishEdges']
    }
  | { file: ArrayBuffer; previewOnly?: boolean; allowOpen?: boolean }
export type AssemblyDrawingRequest = {
  assemblyDrawing: {
    parts: { name: string; job: Extract<StepRequest, { part: Part }> }[]
    placements: (Pose & { part: number })[]
    section: number
  }
}
export type StepResult = {
  drawing?: DrawingGeometry
  mass?: { grams: number; center: Vector; inertia: number[][] }
  imported?: StepBody
  importedBodies?: StepBody[]
  importIssue?: string
  size: number[]
  mesh: Shape
  faces: { kind: string; area: number; radius?: number }[]
  file?: Uint8Array<ArrayBuffer>
  machining?: { feature: string; body: string; removed: number }[]
}
export function reconstruction(part: Part, shape: Shape) {
  return {
    part: { ...part, features: part.features.map((f) => resolvedFeature(f, shape)) },
    volume: shape.volume,
    solids: shape.solids,
    sketchOffsets: shape.sketchOffsets,
    sketchFrames: shape.sketchFrames,
    extrusions: shape.extrusions,
    bodyVolumes: shape.bodies?.map(({ id, volume, solids }) => ({ id, volume, solids })),
    sweepCuts: shape.sweepCuts,
    loftCuts: shape.loftCuts,
    importedCuts: shape.importedCuts,
    finishEdges: shape.finishEdges,
  }
}
export const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export function axisSeparation(a: Vector, u: Vector, b: Vector, v: Vector) {
  const offset: Vector = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const normal = cross(u, v)
  const length = Math.hypot(...normal)
  return length < 1e-10 ? Math.hypot(...cross(offset, u)) : Math.abs(dot(offset, normal)) / length
}
export function unsupportedStep(part: Part) {
  const { disabled } = dependencies(part.features)
  return part.features.find(
    (f) =>
      !disabled.has(f.id) &&
      ![
        'stepBase',
        'spaceSweep',
        'guidedLoft',
        'pathRib',
        'bodyBoolean',
        'edgeRound',
        'shell',
        'mountPost',
        'shellRib',
        'radialRib',
        'draft',
        'round',
        'edgeBevel',
        'drill',
        'revolveBoss',
        'revolveCut',
        'sketch',
        'plane',
        'loft',
        'loftCut',
        'sweep',
        'sweepCut',
        'profileBoss',
        'profileCut',
        'box',
        'circle',
        'cut',
        'mirror',
        'linear',
        'polar',
      ].includes(f.kind),
  )
}
