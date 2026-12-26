export type XYZ = [number, number, number]
export type UV = [number, number]
export type EndCondition = 0 | 1 | 2
export type SpaceSweep = { path: XYZ[]; sketch?: number; curve?: 'spline'; wall?: number; cut?: boolean }
export type GuidedLoft = {
  sections: number[]
  guide?: XYZ[]
  secondGuide?: XYZ[]
  start: EndCondition
  end: EndCondition
}
export type SideDraft = { angles: [number, number, number, number]; neutral: number; split?: boolean }
export type SideShell = { walls: [number, number, number, number]; openings: number[] }
export type RibPath = { path: UV[]; member?: number; root: number; curve?: 'spline' }

export const advancedNames: Record<string, string> = {
  spaceSweep: '空间扫描',
  guidedLoft: '引导线放样',
  pathRib: '路径加强筋',
}
export const validPoint = (p: unknown, n: number) =>
  Array.isArray(p) &&
  p.length === n &&
  p.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 10000)
export function validatePoints(list: unknown, n: number, min: number, max = 24) {
  if (!Array.isArray(list) || list.length < min || list.length > max || !list.every((p) => validPoint(p, n)))
    throw Error('坐标列表须有 ' + min + ' 至 ' + max + ' 个有效点')
}
