import type { Pt } from './sketch.ts'
import { parseArcKey } from './rotary.ts'

export const drawingScales = {
  '1:10': 0.1,
  '1:5': 0.2,
  '1:4': 0.25,
  '1:2': 0.5,
  '1:1': 1,
  '2:1': 2,
  '5:1': 5,
}
export const paperSizes = { A4: [297, 210], A3: [420, 297] } as const
export const viewNames = { front: '主视图', top: '俯视图', right: '右视图', section: '剖视 A–A' }
export type View = keyof typeof viewNames
export type Orthographic = Exclude<View, 'section'>
export type CircularAnnotation = {
  kind: 'diameter' | 'center'
  view: Orthographic
  edge: string
  plus: number
  minus: number
  offset: Pt
}
export type DrawingEdgeRef = { edge: string; instance?: number }
export type DimensionKind = 'linear' | 'angle' | 'radius'
type DimensionBase = { view: Orthographic; offset: Pt; a: DrawingEdgeRef }
export type DrawingDimension = DimensionBase &
  (
    | { kind: 'linear'; b: DrawingEdgeRef; ends: [0 | 1, 0 | 1] }
    | { kind: 'angle'; b: DrawingEdgeRef; supplementary: boolean }
    | { kind: 'radius' }
  )
export type DrawingAnnotation = CircularAnnotation | DrawingDimension
export type DrawingSheet = {
  paper: keyof typeof paperSizes
  scale: keyof typeof drawingScales
  sectionY: number
  hidden: boolean
  title: string
  number: string
  revision: string
  author: string
  annotations: DrawingAnnotation[]
}
export type DrawingGeometry = {
  min: number[]
  max: number[]
  sectionY: number
  views: Record<View, { visible: Pt[][]; hidden: Pt[][] }>
}
export type DrawingHole = {
  edge: string
  label: string
  view: Orthographic
  center: Pt
  radius: number
  tip?: Pt
}
export type DrawingTargets = DrawingHole[] & { resolve?: (key: string) => DrawingHole | undefined }
export function drawingTarget(targets: DrawingTargets, a: Pick<CircularAnnotation, 'edge' | 'view'>) {
  const target =
    targets.find((hole) => hole.edge === a.edge && hole.view === a.view) ?? targets.resolve?.(a.edge)
  return target?.view === a.view ? target : undefined
}
export function isCircular(a: DrawingAnnotation): a is CircularAnnotation {
  return a.kind === 'diameter' || a.kind === 'center'
}

const bounded = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max
const faceKey = String.raw`\d+\/(?:[0-2]\/-?1|p\d+|n-?\d+,-?\d+,-?\d+)`
const segmentKey = new RegExp(`^segment:${faceKey}\\|${faceKey}(?:@[0-2],-?\\d+)?$`)
function validDimensionRef(ref: DrawingEdgeRef, circle: boolean) {
  if (
    !ref ||
    typeof ref.edge !== 'string' ||
    ref.edge.length > 240 ||
    (ref.instance !== undefined && (!Number.isSafeInteger(ref.instance) || ref.instance < 1))
  )
    return false
  return circle
    ? /^\d+\/-?[1-3]\/(?:0|\d+\/(?:entry|shoulder))$/.test(ref.edge) || !!parseArcKey(ref.edge)
    : /^\d+\/-?[1-3]\/-?[1-3]$/.test(ref.edge) || segmentKey.test(ref.edge)
}
function validAnnotation(a: DrawingAnnotation) {
  if (
    !a ||
    !['front', 'top', 'right'].includes(a.view) ||
    !Array.isArray(a.offset) ||
    a.offset.length !== 2 ||
    !a.offset.every((n) => bounded(n, -350, 350))
  )
    return false
  if (isCircular(a))
    return (
      typeof a.edge === 'string' &&
      (/^\d+\/-?[1-3]\/\d+\/(entry|shoulder)$/.test(a.edge) || !!parseArcKey(a.edge)) &&
      bounded(a.plus, 0, 100) &&
      bounded(a.minus, 0, 100)
    )
  if (a.kind === 'radius') return validDimensionRef(a.a, true)
  if (a.kind !== 'linear' && a.kind !== 'angle') return false
  if (!validDimensionRef(a.a, false) || !validDimensionRef(a.b, false)) return false
  if (a.kind === 'angle') return typeof a.supplementary === 'boolean'
  return Array.isArray(a.ends) && a.ends.length === 2 && a.ends.every((end) => end === 0 || end === 1)
}

export function validateDrawing(sheet?: DrawingSheet) {
  if (sheet === undefined) return
  if (
    !sheet ||
    !Object.hasOwn(paperSizes, sheet.paper) ||
    !Object.hasOwn(drawingScales, sheet.scale) ||
    typeof sheet.hidden !== 'boolean' ||
    !bounded(sheet.sectionY, -100000, 100000) ||
    ![sheet.title, sheet.number, sheet.revision, sheet.author].every(
      (s) => typeof s === 'string' && s.length <= 48 && !/[\u0000-\u001f]/.test(s),
    ) ||
    !Array.isArray(sheet.annotations) ||
    sheet.annotations.length > 32 ||
    !sheet.annotations.every(validAnnotation)
  )
    throw Error('工程图纸或标注数据无效')
}
