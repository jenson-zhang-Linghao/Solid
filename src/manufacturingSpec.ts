import { validatePoints, type UV, type XYZ } from './advancedSpec.ts'

export type BoundaryPatch = { corners: XYZ[]; mids?: XYZ[] }
export type MemberPath = { points: [XYZ, XYZ]; line?: { sketch: number; curve: number } }
export type EndTrim = { member: number; other?: number; end?: 'start' | 'end' }
export type ManufacturingParameters = {
  boundary?: BoundaryPatch
  surfaces?: number[]
  surfacePlane?: number
  sheetParent?: number
  sheetFlange?: number
  sheetContour?: UV[]
  memberPath?: MemberPath
  endTrim?: EndTrim
}
export const manufacturingNames: Record<string, string> = {
  surfacePatch: '边界曲面',
  surfaceTrim: '修剪曲面',
  surfaceSew: '缝合曲面',
  surfaceThicken: '加厚曲面',
  sheetBase: '基体法兰',
  sheetBend: '折弯边',
  sheetHole: '钣金圆孔',
  sheetSlot: '钣金长圆孔',
  sheetCut: '钣金闭合切口',
  weldMember: '结构型材',
  weldTrim: '型材裁切',
  sheetFlat: '展开钣金',
  cutList: '焊件切割清单',
}
export const manufacturingDefaults: Record<string, Record<string, number>> = {
  surfacePatch: {},
  surfaceTrim: { axis: 0, offset: 0, keepSide: 1 },
  surfaceSew: { tolerance: 0.01 },
  surfaceThicken: { thickness: 2, side: 1 },
  sheetBase: { w: 60, d: 45, thickness: 2, kFactor: 0.42 },
  sheetBend: { length: 24, bendRadius: 4, bendAngle: 90 },
  sheetHole: { x: 12, y: 0, diameter: 6 },
  sheetSlot: { x: 12, y: 0, length: 12, diameter: 5, clock: 0 },
  sheetCut: { x: 12, y: 0 },
  weldMember: { profile: 1, w: 20, d: 20, wall: 2, clock: 0 },
  weldTrim: { length: 0 },
}
export const isSurface = (k?: string) => k === 'surfacePatch' || k === 'surfaceTrim' || k === 'surfaceSew'
export const isFlange = (k?: string) => k === 'sheetBase' || k === 'sheetBend'
export const isSheetCut = (k?: string) => k === 'sheetHole' || k === 'sheetSlot' || k === 'sheetCut'
export const isSheet = (k?: string) => isFlange(k) || isSheetCut(k)
export const isManufacturing = (k: string) => Object.hasOwn(manufacturingDefaults, k)

export function manufacturingLinks(
  f: ManufacturingParameters & { kind: string; p: Record<string, number> },
  link: (id: number | undefined, role: string, type: (feature: { kind: string }) => boolean) => void,
) {
  const { kind, p, boundary, surfaces, surfacePlane, sheetParent, memberPath, endTrim } = f
  if (kind === 'surfacePatch') {
    if (!boundary) throw Error('请输入边界曲面的四个角点')
    validatePoints(boundary.corners, 3, 4, 4)
    if (boundary.mids !== undefined) validatePoints(boundary.mids, 3, 4, 4)
  } else if (boundary !== undefined) throw Error('该特征不支持边界点')
  if (['surfaceTrim', 'surfaceSew', 'surfaceThicken'].includes(kind)) {
    const min = kind === 'surfaceSew' ? 2 : 1
    const max = kind === 'surfaceSew' ? 12 : 1
    if (
      !Array.isArray(surfaces) ||
      surfaces.length < min ||
      surfaces.length > max ||
      new Set(surfaces).size !== surfaces.length
    )
      throw Error('请选择不同的曲面，共 ' + min + ' 至 ' + max + ' 张')
    surfaces.forEach((id) => link(id, '输入曲面', (s) => isSurface(s.kind)))
  } else if (surfaces !== undefined) throw Error('该特征不支持曲面引用')
  if (kind === 'surfaceTrim' && (![0, 1, 2].includes(p.axis) || ![1, 2].includes(p.keepSide)))
    throw Error('修剪轴或保留方向无效')
  if (surfacePlane !== undefined) {
    if (kind !== 'surfaceTrim') throw Error('修剪基准面仅用于曲面修剪')
    link(surfacePlane, '修剪基准面', (s) => s.kind === 'plane')
  }
  if (kind === 'surfaceSew' && !(p.tolerance >= 0.00001 && p.tolerance <= 0.5))
    throw Error('缝合公差须在 0.00001 至 0.5 mm 之间')
  if (kind === 'surfaceThicken' && ![1, 2, 3].includes(p.side)) throw Error('加厚方向无效')

  if (kind === 'sheetBend') {
    link(sheetParent, '前一钣金法兰', (s) => isSheet(s.kind))
    if (!(Math.abs(p.bendAngle) >= 1 && Math.abs(p.bendAngle) <= 175))
      throw Error('折弯角度幅值须在 1° 至 175° 之间')
  } else if (isSheetCut(kind)) {
    link(sheetParent, '钣金加工末端', (s) => isSheet(s.kind))
    link(f.sheetFlange, '切口所在直法兰', (s) => isFlange(s.kind))
    if (!(p.x > 0) || (kind !== 'sheetCut' && !(p.diameter > 0)))
      throw Error('孔宽、圆孔直径与距直段起点须大于零')
    if (kind === 'sheetSlot' && (!(p.length > p.diameter + 0.001) || !(Math.abs(p.clock) <= 360)))
      throw Error('长圆孔总长须大于宽度，转角须在 ±360° 内')
  } else if (sheetParent !== undefined) throw Error('该特征不支持钣金引用')
  if (!isSheetCut(kind) && f.sheetFlange !== undefined) throw Error('直法兰引用仅用于钣金切口')
  if (kind === 'sheetCut') validatePoints(f.sheetContour, 2, 3, 48)
  else if (f.sheetContour !== undefined) throw Error('闭合轮廓仅用于钣金闭合切口')
  if (kind === 'sheetBase' && !(p.kFactor >= 0 && p.kFactor <= 1)) throw Error('K 因子须在 0 至 1 之间')

  if (kind === 'weldMember') {
    if (!memberPath || ![1, 2, 3].includes(p.profile)) throw Error('请选择型材与骨架线')
    validatePoints(memberPath.points, 3, 2, 2)
    if (memberPath.line !== undefined) {
      if (!memberPath.line || !Number.isSafeInteger(memberPath.line.curve) || memberPath.line.curve < 1)
        throw Error('无效的骨架草图直线')
      link(memberPath.line.sketch, '骨架草图', (s) => s.kind === 'sketch')
    }
    if (Math.abs(p.clock) > 360) throw Error('截面转角须在 −360° 至 360° 之间')
    if (p.profile !== 3 && !(p.wall > 0 && 2 * p.wall < (p.profile === 2 ? p.w : Math.min(p.w, p.d))))
      throw Error('管壁厚度必须小于外径或短边的一半')
  } else if (memberPath !== undefined) throw Error('该特征不支持骨架引用')
  if (kind === 'weldTrim') {
    if (!endTrim || endTrim.member === endTrim.other) throw Error('请选择待裁切型材')
    link(endTrim.member, '目标型材', (s) => s.kind === 'weldMember')
    if (endTrim.other !== undefined) {
      link(endTrim.other, '配对型材', (s) => s.kind === 'weldMember')
      if (endTrim.end !== undefined || p.length !== 0) throw Error('对称斜接自动确定公共节点')
    } else if (!['start', 'end'].includes(endTrim.end!) || !(p.length > 0)) {
      throw Error('请指定裁切端和大于零的修短尺寸')
    }
  } else if (endTrim !== undefined) throw Error('该特征不支持型材裁切')
}
