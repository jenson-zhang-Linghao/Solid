import type { Pt } from './sketch'
export const tau = 2 * Math.PI
export const eps = 1e-5
export const shift = (a: Pt, v: Pt, d: number): Pt => [a[0] + v[0] * d, a[1] + v[1] * d]
export const left = ([x, y]: Pt): Pt => [-y, x]
export const delta = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]]
export const unit = ([x, y]: Pt): Pt => [x / Math.hypot(x, y), y / Math.hypot(x, y)]
export const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1]
export type Bend = { o: Pt; r: number; start: number; sweep: number }
export type Segment = { a: Pt; b: Pt; arc?: Bend }
export function at(seg: Segment, t: number): Pt {
  if (t === 0) return seg.a
  if (t === 1) return seg.b
  if (!seg.arc) return shift(seg.a, delta(seg.b, seg.a), t)
  const { o, r, start, sweep } = seg.arc
  const a = start + sweep * t
  return shift(o, [Math.cos(a), Math.sin(a)], r)
}
export function tangent(seg: Segment, t: number): Pt {
  if (!seg.arc) return unit(delta(seg.b, seg.a))
  const { start, sweep } = seg.arc
  const a = start + sweep * t
  const k = Math.sign(sweep)
  return [-k * Math.sin(a), k * Math.cos(a)]
}
