import { framePoint } from './frame'
import { type Loft, type Section } from './loft'
import { prismFrame } from './prism'
import type { Feature } from './project'
import type { Pt } from './sketch'

export type DraftReport = {
  circular: boolean
  height: number
  neutral: Pt
  end: Pt
  shift: number
  limit: number
}

export function draftPlan(f: Feature, fs: Feature[], bounds: number[][]) {
  const { plane, angle } = f.p
  const { owner, sign } = f.face!
  const base = fs.find((s) => s.id === owner)!
  const fail = (msg: string) => Error(f.name + ' · ' + msg)
  const prior = fs.slice(
    0,
    fs.findIndex((s) => s.id === f.id),
  )
  if (prior.some((s) => s !== base && s.kind !== 'plane' && s.kind !== 'sketch'))
    throw fail('请在单个实心拉伸体上拔模，请回退到其他加工之前')
  const { basis, center, axis, span: height, w, d, circular } = prismFrame(base, fs, plane, bounds, fail)
  const limit = (Math.atan2(Math.min(w, d) / 2, height) * 180) / Math.PI
  const shift = (f.reverse ? 1 : -1) * height * Math.tan((angle * Math.PI) / 180)
  if (!f.sideDraft && Math.min(w, d) / 2 + shift < 1e-5)
    throw fail('末端截面将消失，请减小拔模角度（极限约 ' + +limit.toFixed(4) + '°）或改为向外扩张')
  if (!f.sideDraft && Math.abs(shift) < 1e-6) throw fail('单侧偏移过小，请增大拔模角度')
  const neutral: Pt = [w, d]
  const end: Pt = [w + 2 * shift, d + 2 * shift]
  const lo = bounds[0][axis]
  const section = (z: number): Section => {
    const side = z === 0 ? -1 : 1
    if (f.sideDraft) {
      if (circular) throw fail('逐面与分型面拔模仅支持矩形拉伸体')
      const t = sign > 0 ? (height - z) / height : z / height
      const fromParting = (t - f.sideDraft.neutral) * height
      const rise = f.sideDraft.split ? Math.abs(fromParting) : fromParting
      const [l, r, f0, b] = f.sideDraft.angles.map((angle) => rise * Math.tan((angle * Math.PI) / 180))
      const width = w - l - r,
        depth = d - f0 - b
      if (Math.min(width, depth) <= 1e-5) throw fail('截面将消失，请减小逐面角度')
      return {
        name: z > 0 && z < height ? '分型面' : side === sign ? '参考端面' : '另一端面',
        round: false,
        half: [width / 2, depth / 2],
        center: framePoint(basis, [center[0] + (l - r) / 2, center[1] + (f0 - b) / 2], lo + z),
      }
    }
    const [width, depth] = side === sign ? neutral : end
    return {
      name: side === sign ? '中性面' : '末端面',
      round: circular,
      center: framePoint(basis, center, bounds[side > 0 ? 1 : 0][axis]),
      half: [width / 2, depth / 2],
    }
  }
  const split = f.sideDraft?.split
    ? height * (sign > 0 ? 1 - f.sideDraft.neutral : f.sideDraft.neutral)
    : undefined
  const distances = split === undefined ? [0, height] : [0, split, height]
  const sections = distances.map(section)
  const a = sections[0],
    b = sections.at(-1)!
  const plan: Loft = {
    sections,
    distances,
    a,
    b,
    basis,
    height,
    inlet: 0,
    outlet: 0,
    mixed: false,
    drawnBore: false,
    eccentricity: 0,
  }
  const stock = height * (circular ? Math.PI * (w / 2) ** 2 : w * d)
  const report: DraftReport = {
    circular,
    height,
    neutral,
    end: f.sideDraft ? ((sign > 0 ? a : b).half.map((v) => 2 * v) as Pt) : end,
    shift,
    limit,
  }
  return { plan, stock, report, center, axis }
}
