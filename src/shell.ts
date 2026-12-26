import type { Vec3 } from 'manifold-3d'
import { framePoint, toView } from './frame'
import { draftPlan } from './draft'
import { extend, loftVolume, type Loft, type Section } from './loft'
import { prismFrame } from './prism'
import type { Feature } from './project'
import type { Pt } from './sketch'

export type ShellReport = {
  width: number
  length: number
  depth: number
  bottom: number
  circular: boolean
  radii: number[]
  removed: number
  taper?: {
    draftId: number
    angle: number
    inset: number
    limit: number
    far: Pt
    outerFarWidth: number
  }
}

const corners = [
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
]
export function shellArea(w: number, d: number, radii: number[]) {
  return w * d - (1 - Math.PI / 4) * radii.reduce((sum, r) => sum + r * r, 0)
}

// Each inner corner has the same centre as its outside fillet. Once the
// offset reaches its radius, the two offset side planes meet directly.
export function shellCorners(width: number, length: number, radii: number[]) {
  return corners.map(([x, y], i) => {
    const r = radii[i] ?? 0
    return (t: number): Pt => [
      x * (width / 2 - r) + r * Math.cos(((i + t) * Math.PI) / 2),
      y * (length / 2 - r) + r * Math.sin(((i + t) * Math.PI) / 2),
    ]
  })
}

// Offset the actual drafted walls, then intersect them with the two
// cavity end planes. The floor can lie anywhere along the taper.
function draftedShell(f: Feature, draft: Feature, fs: Feature[], bounds: number[][]) {
  const { wall, plane } = f.p
  const { sign, owner } = f.face!
  const fail = (msg: string) => Error(f.name + ' · ' + msg)
  if (draft.p.plane !== plane || draft.face!.owner !== owner) throw fail('开口面必须垂直于拔模方向')
  const { plan: outer, axis, center, report: stockReport } = draftPlan(draft, fs, bounds)
  const { a, b, height, basis } = outer
  const bottom = f.through ? 0 : (f.p.bottom ?? wall)
  if (!f.through && !(bottom > 0 && bottom < height - 1e-7))
    throw fail((f.p.bottom === undefined ? '壁厚' : '底厚') + '须大于 0 且小于 ' + +height.toFixed(6) + ' mm')
  const depth = height - bottom
  const slope = (b.half[0] - a.half[0]) / height
  // The normal distance between parallel lines r(z) = r0 + slope*z
  // is their radial separation divided by sqrt(1 + slope^2).
  const factor = Math.hypot(1, slope)
  const inset = wall * factor
  const change = (s: Section, dz: number, offset = 0): Section => ({
    ...extend(s, basis, dz),
    half: [s.half[0] + slope * dz - offset, s.half[1] + slope * dz - offset],
  })
  const low = change(a, sign > 0 ? bottom : 0, inset)
  const high = change(b, sign < 0 ? -bottom : 0, inset)
  const [mouth, far] = sign > 0 ? [high, low] : [low, high]
  // A linked floor moves toward the mouth as the wall gets thicker.
  // Solve for the first disappearing section, including that movement.
  const linked = !f.through && f.p.bottom === undefined
  const openingRadius = Math.min(...(sign > 0 ? b : a).half)
  const oppositeRadius = Math.min(...(sign > 0 ? a : b).half)
  const floorRate = sign * slope
  const limit = Math.min(
    openingRadius / factor,
    linked ? oppositeRadius / (factor - floorRate) : (oppositeRadius + bottom * floorRate) / factor,
    linked ? height : Infinity,
  )
  if (Math.min(...mouth.half, ...far.half) < 1e-5) {
    const location = Math.min(...mouth.half) < 1e-5 ? '开口处' : f.through ? '另一端' : '内底面'
    throw fail(
      location + '的内腔将消失，法向壁厚极限约为 ' + +limit.toFixed(4) + ' mm，请减小壁厚或调整拔模角度',
    )
  }

  const between = (a: Section, b: Section, height: number): Loft => ({
    ...outer,
    a,
    b,
    sections: [a, b],
    distances: [0, height],
    height,
  })
  const cavity = between(low, high, depth)
  // Extend only at open ends. A fixed extension could cross the apex of
  // a nearly closed cone, or fold the narrow end of a rectangular tool.
  const overrun = (s: Section) => Math.min(1, Math.min(...s.half) / (2 * Math.abs(slope)))
  const before = f.through || sign < 0 ? overrun(low) : 0
  const after = f.through || sign > 0 ? overrun(high) : 0
  const toolDepth = depth + before + after
  const taperTool = between(change(low, -before), change(high, after), toolDepth)
  const [lo, hi] = bounds
  const start = lo[axis] + (sign > 0 ? bottom : 0) - before
  const floor = f.through ? undefined : sign > 0 ? lo[axis] + bottom : hi[axis] - bottom
  // Both transverse half-extents change by the same signed distance
  // from the original (neutral) stock, including a flared floor.
  const offset = stockReport.neutral[0] / 2 - far.half[0]
  const floorBounds: [number[], number[]] | undefined =
    floor === undefined
      ? undefined
      : [
          lo.map((x, i) => (i === axis ? floor : x + offset)),
          hi.map((x, i) => (i === axis ? floor : x - offset)),
        ]
  const report: ShellReport = {
    width: 2 * mouth.half[0],
    length: 2 * mouth.half[1],
    circular: a.round,
    depth,
    bottom,
    radii: [],
    removed: loftVolume(cavity),
    taper: {
      draftId: draft.id,
      angle: draft.p.angle,
      inset,
      limit,
      far: [2 * far.half[0], 2 * far.half[1]],
      outerFarWidth: 2 * (sign > 0 ? a : b).half[0],
    },
  }
  return { basis, center, start, toolDepth, floor, floorBounds, stock: loftVolume(outer), report, taperTool }
}

export function shellPlan(f: Feature, fs: Feature[], bounds: number[][]) {
  const { plane, wall } = f.p
  const { owner, sign } = f.face!
  const base = fs.find((v) => v.id === owner)!
  const history = fs.slice(
    0,
    fs.findIndex((v) => v.id === f.id),
  )
  const fail = (msg: string) => Error(f.name + ' · ' + msg)
  if (
    !['box', 'circle', 'profileBoss'].includes(base.kind) ||
    history.some(
      (v) => v.id !== owner && !['plane', 'sketch', 'edgeRound', 'round', 'draft'].includes(v.kind),
    )
  )
    throw fail('请在单个矩形或圆形拉伸体上抽壳，孔和其他加工请放在抽壳之后')
  const draft = history.find((s) => s.kind === 'draft')
  if (f.sideShell || draft?.sideDraft) {
    const frame = prismFrame(base, fs, plane, bounds, fail)
    if (frame.circular || (draft && draft.p.plane !== plane))
      throw fail('逐面壁厚与相邻开口需要矩形，并沿拔模端面开口')
    const { basis, axis, center, span, w, d } = frame
    const outer = draft ? draftPlan(draft, fs, bounds).plan : undefined
    const dot = (u: Vec3,v: Vec3) => u.reduce((s,x,i) => s+x*v[i],0)
    const edges = (s: Section | undefined) => {
      const [u,v] = s ? [dot(basis.u,s.center),dot(basis.v,s.center)] : center
      const [a,b] = s?.half ?? [w/2,d/2]
      return [u-a,u+a,v-b,v+b]
    }
    const heights = outer?.distances ?? [0,span]
    const wallsAt = outer?.sections.map(edges) ?? [edges(undefined),edges(undefined)]
    const legs = heights.slice(1).map((height,i) =>
      wallsAt[i].map((x,j) => (wallsAt[i+1][j]-x)/(height-heights[i])))
    const bottom = f.through ? 0 : (f.p.bottom ?? wall)
    if (bottom < 0 || bottom >= span-1e-6) throw fail('底厚必须小于实体高度')
    const walls = f.sideShell?.walls ?? [wall,wall,wall,wall]
    const openings = f.sideShell?.openings ?? []
    const low = sign > 0 ? bottom : 0, high = sign < 0 ? span-bottom : span
    const loZ = bounds[0][axis]
    const section = (height: number, open: boolean): Section => {
      let station = 0
      while (station + 1 < legs.length && heights[station+1] <= height) station++
      const slopes = legs[station]
      const box = wallsAt[station].map((x,i) => x + slopes[i]*(height-heights[station]) +
        (i%2 ? -1 : 1) * (openings.includes(i) ? (open ? -1 : 0) : walls[i]*Math.hypot(1,slopes[i])))
      const [a,b,c,d] = box
      if (Math.min(b-a,d-c) <= 1e-6) throw fail('逐面壁厚使内腔消失')
      return { name: f.name, round: false, center: framePoint(basis,[(a+b)/2,(c+d)/2],loZ+height), half:[(b-a)/2,(d-c)/2] }
    }
    const plan = (start:number,end:number,open:boolean): Loft => {
      const stations = [start,...heights.slice(1,-1).filter((z)=>z>start && z<end),end]
      const sections = stations.map((z)=>section(z,open))
      return { a:sections[0],b:sections.at(-1)!,sections,distances:stations.map((z)=>z-start),height:end-start,basis,inlet:0,outlet:0,eccentricity:0,
        mixed:false,drawnBore:false }
    }
    const cavity = plan(low, high, false), tool = plan(low - (f.through || sign<0 ? 0.1 : 0), high + (f.through || sign>0 ? 0.1 : 0), true)
    const mouth = sign > 0 ? cavity.b : cavity.a, bottomSection = sign > 0 ? cavity.a : cavity.b
    const report: ShellReport = { width:mouth.half[0]*2, length:mouth.half[1]*2, depth:high-low,
      bottom, circular:false, radii:[], removed:loftVolume(cavity) }
    const floor = f.through ? undefined : loZ+(sign>0 ? low : high)
    const corners = [-1,1].flatMap((a) => [-1,1].map((b) => toView(framePoint(basis,
      [dot(basis.u,bottomSection.center)+a*bottomSection.half[0], dot(basis.v,bottomSection.center)+b*bottomSection.half[1]], floor ?? loZ))))
    const floorBounds = floor === undefined ? undefined : [
      [0,1,2].map((i) => Math.min(...corners.map((p) => p[i]))),
      [0,1,2].map((i) => Math.max(...corners.map((p) => p[i]))),
    ] as [number[],number[]]
    return { basis,center,start:loZ+low,toolDepth:tool.height,floor,floorBounds,
      stock:outer ? loftVolume(outer) : w*d*span,report,taperTool:tool, advanced: true }
  }
  if (draft) {
    if (
      history.some((s) => s.kind === 'edgeRound' || s.kind === 'round' || (s.kind === 'draft' && s !== draft))
    )
      throw fail('当前仅支持一次拔模后直接抽壳，请检查圆角或其他加工')
    return draftedShell(f, draft, fs, bounds)
  }
  const [lo, hi] = bounds
  const { basis, center, axis, axialOpening, span, w, d, circular } = prismFrame(
    base,
    fs,
    plane,
    bounds,
    fail,
  )
  const uv = [toView(basis.u), toView(basis.v)]
  const bottom = f.through ? 0 : (f.p.bottom ?? wall)
  const limit = Math.min(w / 2, d / 2, f.through || f.p.bottom !== undefined ? Infinity : span)
  if (!Number.isFinite(wall) || wall <= 0 || wall >= limit - 1e-7)
    throw fail('壁厚须大于 0 且小于 ' + +limit.toFixed(6) + ' mm')
  if (!f.through && (!Number.isFinite(bottom) || bottom <= 0 || bottom >= span - 1e-7))
    throw fail('底厚须大于 0 且小于 ' + +span.toFixed(6) + ' mm')
  const outer = [0, 0, 0, 0]
  for (const round of history) {
    if (round.kind === 'round' && base.kind === 'box') {
      if (!axialOpening) throw fail('四角圆角需要从拉伸端面开口')
      outer.fill(Math.min(round.p.r, w / 2, d / 2))
    }
    if (round.kind !== 'edgeRound') continue
    for (const ref of round.edges!) {
      if (circular || ref.owner !== owner || !ref.b || [ref.a, ref.b].some((k) => Math.abs(k) === axis + 1))
        throw fail('仅支持与开口方向平行的外直边圆角，请更换开口面或调整圆角顺序')
      const sides = uv.map(
        (dir) => dir[Math.abs(ref.a) - 1] * Math.sign(ref.a) + dir[Math.abs(ref.b) - 1] * Math.sign(ref.b),
      )
      const i = corners.findIndex(([x, y]) => sides[0] === x && sides[1] === y)
      if (i < 0 || outer[i]) throw fail('无法确定外圆角位置')
      outer[i] = round.p.r
    }
  }
  const width = w - 2 * wall,
    length = d - 2 * wall,
    depth = span - bottom
  const radii = outer.map((r) => Math.max(0, r - wall))
  for (let i = 0; i < 4; i++)
    if (radii[i] + radii[(i + 1) % 4] > (i % 2 ? length : width) + 1e-7)
      throw fail('内圆角与对侧壁相交，请减小壁厚或外圆角')
  // Extend the Boolean tool beyond each open end, never into the floor.
  const floor = f.through ? undefined : sign > 0 ? lo[axis] + bottom : hi[axis] - bottom
  const start = !f.through && sign > 0 ? lo[axis] + bottom : lo[axis] - 1
  const toolDepth = depth + (f.through ? 2 : 1)
  const removed = (circular ? Math.PI * (width / 2) ** 2 : shellArea(width, length, radii)) * depth
  const stock = (circular ? Math.PI * (w / 2) ** 2 : shellArea(w, d, outer)) * span
  const report: ShellReport = { width, length, depth, bottom, circular, radii, removed }
  const floorBounds =
    floor === undefined
      ? undefined
      : ([
          lo.map((x, i) => (i === axis ? floor : x + wall)),
          hi.map((x, i) => (i === axis ? floor : x - wall)),
        ] as [number[], number[]])
  return { basis, center, start, toolDepth, floor, floorBounds, stock, report, taperTool: undefined }
}

export function shellPlane(plan: ReturnType<typeof shellPlan>) {
  // Remove the front half of a top-opening box and the right half
  // of a front-opening box. The plane always contains the cavity axis.
  const { basis, center } = plan
  const alongU = Math.abs(basis.v[2]) > 0.5 && Math.abs(basis.u[0]) > 0.5
  const dir = alongU ? basis.u : basis.v
  const side = dir[0] > 0 || dir[2] > 0 ? -1 : 1
  return { n: dir.map((v) => v * side) as Vec3, offset: center[alongU ? 0 : 1] * side }
}
