import { planeFrame, toView } from './frame'
import { loftSection } from './loft'
import { placement, type Feature } from './project'
import type { Pt } from './sketch'
import { planeAxis } from './topology'

// Dimensions in the selected face's local frame, independent of extrusion sign.
export function prismFrame(
  base: Feature,
  fs: Feature[],
  plane: number,
  bounds: number[][],
  fail: (msg: string) => Error,
) {
  const source = base.kind === 'profileBoss' ? fs.find((v) => v.id === base.sketchId)! : base
  const frame = placement(source, fs).basis
  const axial = frame.n.some((n) => Math.abs(n) > 1 - 1e-10)
  if (!axial) throw fail('暂不支持倾斜拉伸体')
  if (base.kind === 'box' && !frame.u.some((v) => Math.abs(v) > 1 - 1e-10))
    throw fail('矩形外边须与基准轴对齐')
  let circular = base.kind === 'circle'
  if (source.sketch) {
    const { section, axis } = loftSection(source, fs)
    if (section.inner || (axis && !axis.some((v) => Math.abs(v) > 1 - 1e-10)))
      throw fail('请使用单个实心圆或与基准轴对齐的矩形')
    circular = section.round
  }
  const basis = planeFrame(plane)
  const axialOpening = frame.n.some((v, i) => Math.abs(v * basis.n[i]) > 1 - 1e-10)
  if (circular && !axialOpening) throw fail('圆柱只能选择端面')
  const [lo, hi] = bounds
  const axis = planeAxis[plane]
  const span = hi[axis] - lo[axis]
  const uv = [toView(basis.u), toView(basis.v)]
  const [w, d] = uv.map((dir) => dir.reduce((sum, v, k) => sum + Math.abs(v) * (hi[k] - lo[k]), 0))
  const center = uv.map((dir) => dir.reduce((sum, v, k) => sum + (v * (hi[k] + lo[k])) / 2, 0)) as Pt
  return { basis, center, axis, axialOpening, span, w, d, circular }
}
