import { postHits, postPlan, rootSection, type PostReport } from './post'
import {
  ribMembers,
  ribPlan,
  floorEdges,
  crossesEdge,
  type FloorEdge,
  type RibReport,
  type ShellPlan,
} from './rib'
import { draftPlan, type DraftReport } from './draft'
import { shellCorners, shellPlan, shellPlane, type ShellReport } from './shell'
import { loftPlan, loftVolume, loftMesh, throughLoft, cutPlane } from './loft'
import { sweepMesh, sweepPath, sweepArea, sweepOffset, sweepPlane } from './sweep'
import { spatialMesh } from './spatialFeatures'
import { arcFinish, boreFinish, circularRound, straightFinish, type FinishResult } from './finishing'
import { fromView } from './assemblyMath'
import { gridPoint, rotarySurface, type RotarySurface } from './rotary'
import { pathRibPlan } from './pathRib'
import { isManufacturing } from './manufacturingSpec'
import { boundarySurface, sewSurfaces, surfaceMetrics, thickenSurface, trimSurface } from './surfaces'
import { sheetMesh, sheetPlan, type FlatPattern } from './sheetMetal'
import { openingPolygon } from './sheetCut'
import { memberPath, memberPlan, newMember, trimMembers, type CutItem, type Member } from './weldments'
import type { ClosedMesh, OpenMesh } from './manufacturingMesh'
import { planeFrame, frameMatrix, framePoint, toView, throughRange, type Frame } from './frame'
import { unmesh, type StepBody } from './imported'
import { axisLine, revolveFrame, drillDimensions, checkMouth } from './operations'
import { ProjectionFailure, isRevolve, isShellRib } from './project'
import { edgeKey, finishTool, edgeName } from './finishing'
import { topology, surfaceKey, faceName, faceBasis, planeAxis, type HoleRim } from './topology'
import init, { type Manifold, type ManifoldToplevel, type Mesh, type Vec2, type Vec3 } from 'manifold-3d'
import { resolveProjection } from './projection'
import { resolveParameters } from './parameters'
import { guideDirection, resolveExtrusion, type ExtrusionRange } from './extrusion'
import {
  targetOf,
  patternPoses,
  holeDiameter,
  scale,
  dot,
  cross,
  plus,
  type PatternPose,
  type BodyRange,
} from './solidFeatures'
import type { EdgeRef, Feature } from './project'
import { arcData, contours, polyline, type Sketch } from './sketch'
import { validatePart, canHost, isBase, isPattern, placement, type Part } from './project'
import wasmURL from 'manifold-3d/manifold.wasm?url'

const baseMeshes = new WeakMap<StepBody, Mesh>()
let kernel: ManifoldToplevel
export const ready = init(import.meta.env.SSR ? undefined : { locateFile: () => wasmURL }).then((m) => {
  kernel = m
  m.setup()
})

export * from './project'

export type Shape = {
  surfaces?: { id: number; pos: Float32Array; index: Uint32Array }[]
  surfaceReports?: Record<number, ReturnType<typeof surfaceMetrics>>
  sheetPatterns?: Record<number, FlatPattern>
  cutItems?: CutItem[]
  finishEdges?: Record<number, (FinishResult | undefined)[]>
  bodies?: BodyRange[]
  extrusions?: Record<number, ExtrusionRange>
  drafts?: Record<number, DraftReport>
  posts?: Record<number, PostReport>
  postEdges?: FloorEdge[]
  ribEdges?: FloorEdge[]
  ribs?: Record<number, RibReport>
  shells?: Record<number, ShellReport>
  sweepCuts?: Record<number, { removed: number }>
  loftCuts?: Record<number, { removed: number; inlet: number; outlet: number }>
  importedCuts?: Record<number, { body: number; removed: number }>
  patches?: Uint32Array
  holeRims?: HoleRim[]
  rotary?: RotarySurface[]
  bounds?: Record<number, [number[], number[]]>
  resolvedSketches?: Record<number, Sketch>
  sketchOffsets?: Record<number, number>
  sketchFrames?: Record<number, Frame>
  pos: Float32Array
  index: Uint32Array
  ids: Int32Array
  volume: number
  area: number
  solids: number
}
export function resolvedFeature(f: Feature, shape: Shape): Feature {
  const sketch = shape.resolvedSketches?.[f.id]
  return sketch && f.sketch ? { ...f, sketch } : f
}

// The kernel uses Z up. The viewport maps (x, y, z) to (x, z, -y).
export type SectionCut = number | { parallelTo: number }
export type InterferenceInput = { id: number; shape: Shape; positions: Float32Array }
export function interferenceVolumes(inputs: InterferenceInput[]) {
  const M = kernel.Manifold
  const owned = new Set<Manifold>()
  const keep = (solid: Manifold) => (owned.add(solid), solid)
  try {
    const parts = inputs.map(({ id, shape, positions }) => {
      const bodies = shape.bodies?.map((body) => {
        const mesh = new kernel.Mesh({
          numProp: 3,
          vertProperties: positions.slice(body.vertexStart * 3, (body.vertexStart + body.vertexCount) * 3),
          triVerts: shape.index.slice(body.triangleStart * 3, (body.triangleStart + body.triangleCount) * 3)
            .map((i) => i - body.vertexStart),
        })
        mesh.merge()
        const solid = keep(new M(mesh))
        if (solid.status() !== 'NoError') throw Error('实例 ' + id + ' 的实体网格无效')
        return solid
      }) ?? []
      if (!bodies.length) throw Error('实例 ' + id + ' 没有实体')
      const solid = bodies.length === 1 ? bodies[0] : keep(M.union(bodies))
      return { id, solid, bounds: solid.boundingBox(), volume: solid.volume() }
    })
    const results: { a: number; b: number; volume: number }[] = []
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i], b = parts[j]
      if (a.bounds.min.some((lo, k) => Math.max(lo, b.bounds.min[k]) >= Math.min(a.bounds.max[k], b.bounds.max[k]))) continue
      const overlap = a.solid.intersect(b.solid)
      try {
        if (overlap.status() !== 'NoError') throw Error('无法计算实例 ' + a.id + ' 与 ' + b.id + ' 的交叠')
        const volume = overlap.volume()
        if (volume > Math.max(0.001, Math.min(a.volume, b.volume) * 1e-7)) results.push({ a: a.id, b: b.id, volume })
      } finally {
        overlap.delete()
      }
    }
    return results.sort((a, b) => b.volume - a.volume)
  } finally {
    for (const solid of owned) solid.delete()
  }
}
export function build(part: Part, section = false, sectionCut?: SectionCut, n: 64 | 128 | 256 = 128): Shape {
  const M = kernel.Manifold
  const owned = new Set<Manifold>()
  function keep(m: Manifold) {
    owned.add(m)
    return m
  }
  // An enclosed void has a separate inward-facing shell, not a second solid.
  const solidCount = (s: Manifold) =>
    s
      .decompose()
      .map(keep)
      .filter((shell) => shell.volume() > 0).length
  const move = (m: Manifold, x: number, y: number, z: number) => keep(m.translate(x, y, z))
  const turn = (m: Manifold, x: number, y = 0, z = 0) => keep(m.rotate(x, y, z))
  const cyl = (h: number, r: number, t = r) => keep(M.cylinder(h, r, t, n))
  const extrude = (poly: Vec2[], depth: number) => keep(M.extrude(poly, depth))
  const combine = (ms: Manifold[]) => keep(M.union(ms))
  function cylinder(h: number, r: number, c: number) {
    if (!c) return cyl(h, r)
    c = Math.min(c, h * 0.35, r * 0.4)
    return combine([cyl(c, r - c, r), move(cyl(h - 2 * c, r), 0, 0, c), move(cyl(c, r, r - c), 0, 0, h - c)])
  }
  try {
    const { disabled } = validatePart(part)
    part = resolveParameters(part)
    const fs = part.features.filter((f) => !disabled.has(f.id))
    const primary = fs.find((f) => isBase(f) && !f.newBody && f.targetBody === undefined)?.id
    const byId = new Map(fs.map((f) => [f.id, f]))
    const params = (k: string) => fs.find((f) => f.kind === k)?.p
    const bh = params('base')?.h ?? 0,
      center = params('arch')?.z ?? 63,
      archR = params('arch')?.r ?? 39
    const c = params('bevel')?.c ?? 0,
      round = params('round')?.r ?? 0
    let body: Manifold | undefined
    const bodies = new Map<number, Manifold>()
    const owners = new Map<number, number>()
    const surfaces = new Map<number, OpenMesh>()
    const consumedSurfaces = new Set<number>()
    const sheets = new Map<number, ReturnType<typeof sheetPlan>>()
    const welds = new Map<number, Member>()
    const manufactured = new Map<number, Manifold>()
    const cutReports = new Map<number, CutItem>()
    const extrusions: Record<number, ExtrusionRange> = {}
    const finishEdges: NonNullable<Shape['finishEdges']> = {}
    const operands = new Map<number, { solid: Manifold; negative: boolean; copies: number }>()
    const removedByDrill = new Map<number, number>()
    // Assign an owner at mesh creation. asOriginal() would recompute faces
    // and merge the adjacent shallow tapers on patterned copies.
    function taggedLoft(
      data: Pick<Mesh, 'numProp' | 'vertProperties' | 'triVerts' | 'faceID'>,
      owner: number,
      caps?: { start: number; owner: number },
    ) {
      const id = M.reserveIDs(caps ? 2 : 1)
      // Draft changes the flanks only. Keep the original support references
      // on both end faces, including when inserted before existing holes.
      if (caps) mapping.set(id + 1, caps.owner)
      loftIDs.add(owner)
      mapping.set(id, owner)
      return keep(
        new M(
          new kernel.Mesh({
            ...data,
            runOriginalID: new Uint32Array(caps ? [id, id + 1] : [id]),
            runIndex: new Uint32Array(
              caps ? [0, caps.start, data.triVerts.length] : [0, data.triVerts.length],
            ),
          }),
        ),
      )
    }
    const loftIDs = new Set<number>()
    const drafts: NonNullable<Shape['drafts']> = {}
    const ribs: NonNullable<Shape['ribs']> = {}
    const shellPlans = new Map<number, ShellPlan>()
    const posts: Record<number, PostReport> = {}
    const postBlanks = new Map<number, Manifold>()
    let postEdges: FloorEdge[] | undefined
    let ribEdges: FloorEdge[] | undefined
    const previousRibs: Feature[] = []
    const shells: NonNullable<Shape['shells']> = {}
    const sweepCuts: NonNullable<Shape['sweepCuts']> = {}
    const loftCuts: NonNullable<Shape['loftCuts']> = {}
    const importedCuts: NonNullable<Shape['importedCuts']> = {}
    let clipPlane: ReturnType<typeof cutPlane> | undefined
    const mapping = new Map<number, number>()
    const bounds: NonNullable<Shape['bounds']> = {}
    const holeRims: HoleRim[] = []
    const rotary = new Map<number, RotarySurface[]>()
    function recordRotary(
      owner: number, role: string, start: Vec3, end: Vec3, u: Vec3,
      radii: [number, number], segments: number = n,
    ) {
      const surface = rotarySurface(owner, role, toView(start), toView(end), toView(u), radii, segments)
      if (!surface) return
      const group = rotary.get(owner) ?? []
      group.push(surface)
      rotary.set(owner, group)
    }
    function axialSurface(
      owner: number, role: string, basis: Frame, xy: Vec2, start: number, end: number,
      r0: number, r1 = r0,
    ) {
      recordRotary(owner, role, framePoint(basis, xy, start), framePoint(basis, xy, end), basis.u, [r0, r1])
    }
    function recordHole(
      owner: number,
      plane: number,
      sign: number,
      basis: Frame,
      xy: Vec2,
      member: number,
      start: number,
      shaft: number,
      mouth: number,
      depth: number,
    ) {
      const add = (rim: NonNullable<EdgeRef['hole']>['rim'], z: number, radius: number) => {
        holeRims.push({
          ref: { owner, a: sign * (planeAxis[plane] + 1), b: 0, hole: { member, rim } },
          center: toView(framePoint(basis, xy, z)),
          radius,
        })
      }
      add('entry', start, mouth)
      if (depth) add('shoulder', start - sign * depth, shaft)
    }
    const resolvedSketches: Record<number, Sketch> = {}
    const sketchOffsets: Record<number, number> = {}
    const sketchFrames: Record<number, Frame> = {}
    const sketchPlacement = (f: Feature) => {
      const { basis, offset } = placement(f, fs)
      return { basis: sketchFrames[f.id] ?? basis, offset: sketchOffsets[f.id] ?? offset }
    }
    const transformPose = (pose: PatternPose) => {
      if (pose.kind === 'translation') return { vector: (v: Vec3) => v, point: (v: Vec3) => plus(v, pose.delta) }
      const { axis, origin } = pose
      const angle = pose.kind === 'mirror' ? 0 : (pose.degrees * Math.PI) / 180
      const vector = pose.kind === 'mirror'
        ? (v: Vec3) => plus(v, scale(axis, -2 * dot(axis, v)))
        : (v: Vec3) => plus(plus(scale(v, Math.cos(angle)), scale(cross(axis, v), Math.sin(angle))),
          scale(axis, dot(axis, v) * (1 - Math.cos(angle))))
      return { vector, point: (v: Vec3) => plus(origin, vector(plus(v, scale(origin, -1)))) }
    }
    const applyPose = (solid: Manifold, pose: PatternPose) => {
      if (pose.kind === 'translation') return keep(solid.translate(pose.delta))
      const { axis } = pose
      if (pose.kind === 'mirror')
        return keep(keep(solid.mirror(axis)).translate(scale(axis, 2 * dot(axis, pose.origin))))
      const { vector, point } = transformPose(pose)
      return keep(
        solid.transform([
          ...vector([1, 0, 0]),
          0,
          ...vector([0, 1, 0]),
          0,
          ...vector([0, 0, 1]),
          0,
          ...point([0, 0, 0]),
          1,
        ]),
      )
    }
    const snapshot = (solid: Manifold, cut = false) => {
      const mesh = solid.getMesh(),
        ids = new Int32Array(mesh.triVerts.length / 3)
      mesh.runOriginalID.forEach((key, i) =>
        ids.fill(mapping.get(key) ?? (cut ? -100 : 0), mesh.runIndex[i] / 3, mesh.runIndex[i + 1] / 3),
      )
      const pos = mesh.vertProperties.slice()
      for (let i = 0; i < pos.length; i += 3) {
        const y = pos[i + 1]
        pos[i + 1] = pos[i + 2]
        pos[i + 2] = -y
      }
      const patches = loftIDs.size ? new Uint32Array(ids.length) : undefined
      if (patches) {
        for (let i = 0; i < ids.length; i++) if (loftIDs.has(ids[i])) patches[i] = mesh.faceID[i]
      }
      return {
        pos,
        index: mesh.triVerts.slice(),
        ids,
        bounds,
        sketchOffsets,
        sketchFrames,
        resolvedSketches,
        patches,
        holeRims: holeRims.slice(),
        rotary: [...rotary.values()].flat(),
      }
    }
    function installStock(id: number, owner: number, raw: Manifold, name: string) {
      if (raw.status() !== 'NoError' || raw.volume() <= 1e-7 || solidCount(raw) !== 1)
        throw Error(name + ' · 无法生成单个封闭实体，请检查厚度或交叠')
      const solid = keep(raw.asOriginal())
      mapping.set(solid.originalID(), id)
      const {min,max} = solid.boundingBox()
      bounds[id] = [[min[0],min[2],-max[1]],[max[0],max[2],-min[1]]]
      bodies.set(id,solid)
      manufactured.set(id,solid)
      owners.set(owner,id)
    }
    const solidFromMesh = (mesh:ClosedMesh) => keep(new M(new kernel.Mesh(mesh)))
    function installMember(member: Member, owner: number) {
      const plan = memberPlan(member)
      const section = kernel.CrossSection.evenOdd(plan.contours)
      let raw: Manifold
      try { raw = keep(section.extrude(plan.length)) }
      finally { section.delete() }
      raw = keep(keep(raw.transform(plan.transform)).translate(plan.origin))
      for (const plane of plan.planes) raw = keep(raw.trimByPlane(plane.normal,plane.offset))
      installStock(member.f.id, owner, raw, member.f.name)
      welds.set(member.f.id, member)
      cutReports.set(member.f.id,plan.item)
    }
    function processManufacturing(f: Feature) {
      const sources = f.surfaces?.map((id)=>surfaces.get(id)!) ?? []
      try {
        switch (f.kind) {
          case 'surfacePatch': surfaces.set(f.id,boundarySurface(f.boundary!)); break
          case 'surfaceTrim': {
            const datum=byId.get(f.surfacePlane!)?.p
            const n = datum ? planeFrame(datum.plane,datum.tilt,datum.azimuth).n :
              [0,1,2].map((i)=>i===f.p.axis?1:0) as Vec3
            surfaces.set(f.id,trimSurface(sources[0],n,f.p.offset+(datum?.offset ?? 0),f.p.keepSide))
            break
          }
          case 'surfaceSew': surfaces.set(f.id,sewSurfaces(sources,f.p.tolerance)); break
          case 'surfaceThicken':
            installStock(f.id,f.id,solidFromMesh(thickenSurface(sources[0],f.p.thickness,f.p.side)),f.name)
            break
          case 'sheetBase':
          case 'sheetBend':
          case 'sheetHole':
          case 'sheetSlot':
          case 'sheetCut': {
            const plan=sheetPlan(f,fs), id=plan.base.id
            if(f.kind!=='sheetBase' && (sheets.get(id)?.end.id!==f.sheetParent || bodies.get(id)!==manufactured.get(id)))
              throw Error('钣金加工历史须连续，请选择仍由钣金特征控制的加工末端')
            let blank = solidFromMesh(sheetMesh(plan))
            const stock = plan.flat.thickness
            for (const opening of plan.openings) {
              const overcut = 0.002
              const depth = stock + 2 * overcut
              let cutter
              if (opening.radius) cutter = keep(cyl(depth, opening.radius))
              else {
                const section = kernel.CrossSection.evenOdd([openingPolygon(opening.shape)])
                try { cutter = keep(section.extrude(depth)) } finally { section.delete() }
              }
              const tool = keep(cutter.transform(frameMatrix(opening.basis, [0, 0], -stock / 2 - overcut)))
              const placed = keep(tool.translate(opening.center))
              const cut = keep(blank.subtract(placed))
              const expected = placed.volume() * stock / depth
              if (Math.abs(blank.volume() - cut.volume() - expected) > Math.max(1e-5, expected * 0.0001) || solidCount(cut) !== 1)
                throw Error(opening.shape.name + ' · 折叠后切口与其他法兰干涉')
              blank = cut
            }
            installStock(id,f.id,blank,f.name)
            sheets.set(id,plan)
            break
          }
          case 'weldMember': {
            const path=memberPath(f,(id)=>{
              const drawing=byId.get(id)
              if(!drawing?.sketch) return undefined
              return {feature:{ ...drawing, sketch:resolvedSketches[id] ?? drawing.sketch },...sketchPlacement(drawing)}
            })
            installMember(newMember(f,path),f.id)
            break
          }
          case 'weldTrim': {
            const ends=f.endTrim!, ids=[ends.member,...(ends.other === undefined ? [] : [ends.other])]
            if(ids.some((id)=>!welds.has(id) || bodies.get(id)!==manufactured.get(id)))
              throw Error('裁切需要仍由骨架控制的独立型材')
            for(const member of trimMembers(f,welds.get(ends.member)!,welds.get(ends.other!)))
              installMember(member,member.f.id)
            break
          }
        }
      } catch(e) {
        const message=e instanceof Error ? e.message : '无法重建制造特征'
        throw Error(message.startsWith(f.name) ? message : f.name+' · '+message)
      }
      for(const id of f.surfaces ?? []) consumedSurfaces.add(id)
    }
    for (const f of fs) {
      const k = f.kind
      if (isManufacturing(k)) { processManufacturing(f); continue }
      const bodyId = targetOf(f, bodies, owners, primary)
      body = bodies.get(bodyId)
      if (f.targetBody !== undefined && !body) throw Error(f.name + ' · 目标实体已不存在')
      if (k === 'bodyBoolean') {
        const tool = bodies.get(f.toolBody!)
        if (!body || !tool) throw Error(f.name + ' · 缺少目标或工具实体')
        const result = keep(
          f.p.mode === 1 ? body.add(tool) : f.p.mode === 2 ? body.subtract(tool) : body.intersect(tool),
        )
        if (
          result.isEmpty() ||
          result.volume() <= 1e-7 ||
          (f.p.mode === 2 && Math.abs(result.volume() - body.volume()) <= 1e-7)
        )
          throw Error(f.name + ' · 布尔运算未改变实体或结果为空')
        bodies.set(bodyId, result)
        if (f.p.keep === 2) bodies.delete(f.toolBody!)
        owners.set(f.id, bodyId)
        continue
      }
      if (body) owners.set(f.id, bodyId)
      const support = f.planeId === undefined ? undefined : byId.get(f.planeId)!.p
      const p = support ? { ...f.p, plane: support.plane, offset: f.p.offset + support.offset } : f.p
      let ribMeshVolume = 0
      let m: Manifold
      const { w, h, d, r, r2, depth, x, y, offset } = p
      const hasProjection = f.sketch?.curves.some((c) => c.sourceEdge)
      const geometry = (f.face || hasProjection) && body ? snapshot(body) : undefined
      const topo = geometry && topology(geometry)
      if (f.face) {
        // Resolve against the history immediately before the sketch. Its own
        // cuts can subsequently divide the supporting face.
        const { owner, sign } = f.face,
          plane = p.plane
        const face = topo?.resolveSurface(surfaceKey(f.face, plane))
        if (!face && f.kind === 'sketch')
          throw new ProjectionFailure(f.id, f.name + ' 的支撑面已消失或分裂，请重选支撑面', 'face')
        if (!face && byId.get(owner)?.kind === 'shell')
          throw Error(f.name + ' · 抽壳内底面已改变或分裂，请恢复开口方向或重选支撑面')
        if (!face)
          throw Error(
            f.name +
              ' · ' +
              byId.get(owner)!.name +
              ' 的' +
              (f.face.surface ? '斜面' : faceName(plane, sign)) +
              (k === 'shell'
                ? '已消失或分裂，请重选开口面'
                : k === 'draft'
                  ? '不可用，请重选中性面'
                  : '已消失或分裂，请先重选支撑面'),
          )
        if (k === 'shell' && f.through && !topo!.surfaces.has(surfaceKey({ owner, sign: -sign }, plane)))
          throw Error(f.name + ' · 对面的开口已消失或分裂，请重选开口方向')
        let basis: Frame | undefined
        try {
          basis = faceBasis(face.basis, face.support, f.face)
        } catch (e) {
          if (k === 'sketch')
            throw new ProjectionFailure(f.id, f.name + ' 的斜面方向已改变，请重选支撑面', 'face')
          throw e
        }
        if (k === 'drill') {
          try {
            checkMouth(
              basis ? { ...face, basis } : face,
              geometry!.pos,
              p,
              p.form === 1 ? holeDiameter(f) : undefined,
            )
          } catch (e) {
            throw Error(f.name + ' · ' + (e instanceof Error ? e.message : '请检查孔口'))
          }
        }
        if (basis) sketchFrames[f.id] = basis
        sketchOffsets[f.id] =
          (face.basis ? face.offset : bounds[owner][sign > 0 ? 1 : 0][planeAxis[plane]]) + (f.p.offset ?? 0)
      }
      if (hasProjection) {
        try {
          if (!topo) throw Error('缺少投影源实体')
          const sketch = resolveProjection(f.sketch!, sketchPlacement(f).basis, bounds, topo.projectable)
          resolvedSketches[f.id] = sketch
          byId.set(f.id, { ...f, sketch })
        } catch (e) {
          throw new ProjectionFailure(
            f.id,
            f.name + ' · ' + (e instanceof Error ? e.message : '无法重建关联投影'),
          )
        }
      }
      if (['round', 'bevel', 'plane', 'sketch'].includes(k)) continue
      const sources = isPattern(k) ? (f.pattern?.sources ?? [f.sourceId!]).map((id) => operands.get(id)) : []
      const source = sources[0]
      if (sources.some((item) => !item || item.negative !== source?.negative))
        throw Error(f.name + ' · 阵列源应同为添加材料或同为切除材料')
      const negative =
        source?.negative ??
        (f.spaceSweep?.cut || [
          'drill',
          'revolveCut',
          'edgeRound',
          'edgeBevel',
          'loftCut',
          'sweepCut',
          'shell',
          'profileCut',
          'cut',
          'groove',
          'bore',
          'holes',
          'hole',
        ].includes(k))
      let instances = 1
      let copyCount = 0
      switch (k) {
        case 'stepBase': {
          const original = f.imported!
          try {
            let mesh = baseMeshes.get(original)
            if (!mesh) {
              mesh = new kernel.Mesh(unmesh(original)).merge()
              baseMeshes.set(original, mesh)
            }
            m = keep(new M(mesh))
            if (
              m.isEmpty() ||
              !Number.isFinite(m.volume()) ||
              Math.abs(m.volume() - original.volume) > Math.max(1e-5, original.volume * 0.003)
            )
              throw Error('体积偏差过大')
            if (solidCount(m) !== 1) throw Error('实体数量异常')
          } catch {
            throw Error('STEP 无法生成可靠的封闭实体，仍可只读预览')
          }
          break
        }
        case 'edgeRound':
        case 'edgeBevel': {
          if (!body) throw Error('缺少待处理实体')
          const snap = snapshot(body)
          const data = topology(snap)
          const current = body
          const junctions = new Map<number, EdgeRef[]>()
          const resolved: (FinishResult | undefined)[] = []
          finishEdges[f.id] = resolved
          const size = r ?? p.c
          const round = k === 'edgeRound'
          const usedEdges = new Set()
          const cutters = f.edges!.map((ref) => {
            const edge = data.projectable.get(edgeKey(ref))
            if (!edge)
              throw new ProjectionFailure(f.id, f.name + ' · ' + edgeName(ref) + ' 已消失或被分割，请重选', 'finish')
            if (usedEdges.has(edge))
              throw new ProjectionFailure(f.id, f.name + ' · 多条引用已合并为同一条边，请重选', 'finish')
            usedEdges.add(edge)
            for (const {index} of edge.corners) {
              const group = junctions.get(index) ?? []
              group.push(ref)
              junctions.set(index,group)
            }
            let cutter: Manifold
            let detail: FinishResult | undefined
            if (ref.arc && edge.arc) {
              const geometry = arcFinish(edge.arc, size, round)
              cutter = keep(keep(M.revolve(geometry.path, n, geometry.degrees)).transform(geometry.matrix))
              detail = geometry.detail
            } else if (f.circlePeakRadius !== undefined) {
              const sizeMax = Math.max(size,f.circlePeakRadius)
              const standard = edge.holeRim
                ? boreFinish(ref,edge.holeRim.center,edge.holeRim.radius,sizeMax,true)
                : finishTool(ref,bounds[ref.owner],sizeMax,true)
              const radius = edge.holeRim?.radius ?? Math.max(...standard.path.map(([r])=>r))
              const cutterMesh = circularRound(radius,size,f.circlePeakRadius,n,!!edge.holeRim)
              cutter = keep(keep(new M(new kernel.Mesh(cutterMesh))).transform(standard.matrix))
              detail = { center: standard.matrix.slice(12,15) as Vec3, radius,
                axis: standard.matrix.slice(8,11) as Vec3, zero: standard.matrix.slice(0,3) as Vec3 }
            } else if (edge.holeRim) {
              const { center, radius } = edge.holeRim
              const { path, matrix } = boreFinish(ref, center, radius, size, round)
              cutter = keep(keep(M.revolve(path,n)).transform(matrix))
              const axis = fromView([0,1,2].map((i) => i === Math.abs(ref.a)-1 ? 1 : 0) as Vec3)
              detail = {center:fromView(center),radius,axis}
            } else if (ref.segment || f.endRadius !== undefined) {
              if (edge.corners.length !== 2 || !edge.normals) throw Error(edgeName(ref) + ' · 变半径需要完整直边')
              const ends = edge.corners.map(({ index }) => fromView(Array.from(snap.pos.subarray(index*3,index*3+3)) as Vec3))
                .sort((a,b) => a[0]-b[0] || a[1]-b[1] || a[2]-b[2]) as [Vec3,Vec3]
              const mesh = straightFinish(ends,edge.normals,size,f.endRadius ?? size,round)
              cutter = keep(new M(new kernel.Mesh(mesh)))
              detail = {ends}
            } else {
              const { path, matrix, span, rim } = finishTool(ref,bounds[ref.owner],size,round)
              const local = rim ? keep(M.revolve(path,n)) : extrude(path,span)
              cutter = keep(local.transform(matrix))
            }
            resolved.push(detail)
            const volume = cutter.volume()
            const inside = keep(current.intersect(cutter)).volume()
            if (
              volume < 1e-8 ||
              inside < (ref.segment ? volume*0.65 : volume-Math.max(1e-6,volume*(ref.arc ? 0.06 :
                f.circlePeakRadius ? 0.012 : f.endRadius ? 0.002 : 0.0001)))
            )
              throw Error(edgeName(ref) + ' 与孔或其他特征相交，请减小尺寸')
            return cutter
          })
          if (round && f.endRadius === undefined) for (const [index, refs] of junctions) {
            if (refs.length !== 3 || refs.some((ref) => ref.segment || ref.arc || !ref.b)) continue
            const signs = new Map(refs.flatMap((ref) => [ref.a,ref.b]).map((axis) => [Math.abs(axis),Math.sign(axis)]))
            if (signs.size !== 3) continue
            const p = Array.from(snap.pos.subarray(index*3,index*3+3)) as Vec3
            const corner = p.map((x,i) => x-signs.get(i+1)!*size) as Vec3
            const lo = fromView([Math.min(p[0],corner[0]),Math.min(p[1],corner[1]),Math.max(p[2],corner[2])])
            const box = keep(keep(M.cube([size,size,size])).translate(lo))
            const sphere = keep(keep(M.sphere(size,n)).translate(fromView(corner)))
            cutters.push(keep(box.subtract(sphere)))
          }
          m = combine(cutters)
          if (
            cutters.length > 1 &&
            f.edges!.every((ref) => Math.abs(ref.a) === Math.abs(f.edges![0].a)) &&
            f.edges!.every((ref) => Math.abs(ref.b) === Math.abs(f.edges![0].b)) &&
            m.volume() + 1e-6 < cutters.reduce((v, c) => v + c.volume(), 0)
          )
            throw Error('相对边处理范围重叠，请减小尺寸')
          break
        }
        case 'drill': {
          if (!body) throw Error('缺少钻孔目标')
          const start = sketchOffsets[f.id],
            { min, max } = body.boundingBox()
          const slope = sketchFrames[f.id]
          const { length, shoulder, r, outer, sign } = drillDimensions(f, start, min, max, slope)
          const margin = slope ? 1e-4 : 0
          const shaft = cyl(length + margin, r)
          const tool = shoulder ? combine([shaft, cyl(shoulder, outer, p.form === 3 ? r : outer)]) : shaft
          m = sign > 0 ? turn(tool, 180) : tool
          m = slope ? keep(m.transform(frameMatrix(slope, [x, y], start + margin))) : move(m, x, y, start)
          if (!slope && p.plane === 0) m = turn(m, 90)
          if (!slope && p.plane === 2) m = turn(turn(m, 90), 0, 0, 90)
          if (f.thread) {
            const basis = slope ?? planeFrame(p.plane)
            const g = f.thread.depth
            const gauge = keep(cyl(g, r).transform(frameMatrix(basis, [x, y], start - (sign > 0 ? g : 0))))
            if (gauge.volume() - keep(gauge.intersect(body)).volume() > Math.max(1e-5, gauge.volume() * 1e-5))
              throw Error('螺纹有效深度超过此处可用材料厚度')
          }
          if (
            !f.through &&
            Math.abs(keep(body.intersect(m)).volume() - m.volume()) >
              1e-4 + Math.PI * (shoulder ? outer : r) ** 2 * margin
          )
            throw Error('盲孔穿出实体或与已有孔相交，请调整位置或深度')
          if (!slope)
            recordHole(
              f.id,
              p.plane,
              sign,
              planeFrame(p.plane),
              [x, y],
              0,
              start,
              r,
              shoulder ? outer : r,
              shoulder,
            )
          const axis = slope ?? planeFrame(p.plane)
          const direction = -sign
          const toolStart = start + margin
          const neck = p.form === 3 ? r : outer
          if (shoulder)
            axialSurface(f.id, 'entry', axis, [x, y], toolStart, toolStart + direction * shoulder, outer, neck)
          axialSurface(f.id, 'shaft', axis, [x, y], toolStart + direction * shoulder,
            toolStart + direction * (length + margin), r)
          break
        }
        case 'loftCut':
        case 'loft': {
          let plan = loftPlan(f, fs, sketchOffsets, resolvedSketches)
          if (k === 'loftCut') {
            if (!body) throw Error(f.name + ' 缺少切除基体')
            if (f.through) {
              const { min, max } = body.boundingBox()
              plan = throughLoft(plan, min, max)
            }
            if (sectionCut === f.id) clipPlane = cutPlane(plan)
            loftCuts[f.id] = { removed: 0, inlet: plan.inlet, outlet: plan.outlet }
          }
          m = taggedLoft(loftMesh(plan), f.id)
          if (m.isEmpty() || !Number.isFinite(m.volume()) || m.volume() < 1e-7)
            throw Error('无法生成放样实体，请检查截面与间距')
          break
        }
        case 'spaceSweep':
        case 'guidedLoft': {
          if (f.spaceSweep?.cut && !body) throw Error(f.name + ' · 缺少空间扫描切除目标')
          const mesh = spatialMesh(f, fs, sketchOffsets, sketchFrames, resolvedSketches)
          m = keep(new M(new kernel.Mesh(mesh)))
          if (m.status() !== 'NoError' || m.volume() <= 1e-6 || solidCount(m) !== 1)
            throw Error(f.name + ' · 扫掠面或放样面无法形成封闭实体，请检查截面和路径')
          break
        }
        case 'draft': {
          const owner = f.face!.owner
          const { plan, report, stock } = draftPlan(f, [...byId.values()], bounds[owner])
          if (!body || solidCount(body) !== 1 || Math.abs(body.volume() - stock) > stock * 0.001)
            throw Error(f.name + ' · 基体与实心拉伸体不符')
          const { capStart, ...mesh } = loftMesh(plan)
          body = taggedLoft(mesh, f.id, { start: capStart, owner })
          if (report.circular)
            recordRotary(f.id, 'wall', plan.a.center, plan.b.center, plan.basis.u,
              [plan.a.half[0], plan.b.half[0]], 192)
          bodies.set(bodyId, body)
          const target = loftVolume(plan)
          if (
            !Number.isFinite(body.volume()) ||
            solidCount(body) !== 1 ||
            Math.abs(body.volume() - target) > target * 0.001
          )
            throw Error(f.name + ' · 拔模实体异常，请检查角度与末端尺寸')
          drafts[f.id] = report
          if (sectionCut === f.id) clipPlane = cutPlane(plan)
          continue
        }
        case 'mountPost': {
          if (!body) throw Error('安装柱缺少基体')
          const host = byId.get(f.baseId!)!,
            shell = shellPlans.get(host.id)!
          const post = postPlan(f, host, shell)
          const { basis, positions, points, start, outer, inner, cutStart, cutHeight, sign, floor, info } =
            post
          const stock = body
          const edges = floorEdges(snapshot(stock), host, shell)
          const fail = (reason: string) => Error(f.name + ' · ' + reason)
          const column = (xy: Vec2, r: number, z: number, length: number) =>
            keep(cyl(length, r).transform(frameMatrix(basis, xy, z)))
          const tag = (m: Manifold) => {
            const solid = keep(m.asOriginal())
            mapping.set(solid.originalID(), f.id)
            return solid
          }
          const probeDepth = Math.min(0.05, shell.report.bottom / 2)
          for (const [i, pt] of positions.entries()) {
            const label = positions.length > 1 ? '第 ' + (i + 1) + ' 根' : '柱底'
            const footRadius = outer + (f.rootRadius ?? 0)
            const hit = edges.find((e) => postHits(pt, footRadius, e))
            if (hit)
              throw fail(label + '与「' + (byId.get(hit.owner)?.name ?? '内底边界') + '」干涉，请调整位置')
            const foot = column(points[i], footRadius, sign > 0 ? floor - probeDepth : floor, probeDepth)
            if (keep(foot.subtract(stock)).volume() > Math.max(1e-7, foot.volume() * 1e-5))
              throw fail(label + '缺少完整内底面支撑')
          }
          const columns = tag(combine(points.map((pt) => {
            const shaft = column(pt,outer,start,h)
            if (!f.rootRadius) return shaft
            const collar = keep(keep(M.revolve(rootSection(outer,f.rootRadius),n)).scale([1,1,sign]))
            return combine([shaft,keep(collar.transform(frameMatrix(basis,pt,floor)))])
          })))
          if (positions.length === 1) postBlanks.set(f.id, columns)
          const raised = keep(stock.add(columns))
          if (
            Math.abs(raised.volume() - stock.volume() - columns.volume()) >
            Math.max(1e-6, columns.volume() * 1e-5)
          )
            throw fail('柱身与已有实体干涉')
          const holes = tag(
            combine(
              points.map((pt) => {
                const shaft = column(pt, inner, cutStart, cutHeight)
                if (!info.shoulder) return shaft
                const neck = post.form === 3 ? inner : post.mouth
                const entry =
                  sign > 0 ? cyl(info.shoulder, neck, post.mouth) : cyl(info.shoulder, post.mouth, neck)
                const z = sign > 0 ? post.top - info.shoulder : post.top
                return combine([shaft, keep(entry.transform(frameMatrix(basis, pt, z)))])
              }),
            ),
          )
          body = keep(raised.subtract(holes))
          bodies.set(bodyId, body)
          // Both cylinders and frusta use the same regular n-gon cross sections.
          const target = (post.removed * Math.sin((2 * Math.PI) / n)) / ((2 * Math.PI) / n)
          if (
            solidCount(body) !== 1 ||
            Math.abs(raised.volume() - body.volume() - target) > Math.max(1e-6, target * 1e-5)
          )
            throw fail('孔与现有切口相交或底板厚度不足')
          posts[f.id] = info
          points.forEach((pt, i) =>
            recordHole(
              f.id,
              host.p.plane,
              sign,
              basis,
              pt,
              points.length === 1 ? 5 : i + 1,
              post.top,
              inner,
              post.mouth,
              info.shoulder,
            ),
          )
          if (sectionCut === f.id) {
            clipPlane = post.section
            postEdges = edges
          }
          ribEdges = undefined
          continue
        }
        case 'pathRib': {
          if (!body) throw Error(f.name + ' · 缺少壳体')
          const host = byId.get(f.baseId!)!, shell = shellPlans.get(host.id)!
          const plan = pathRibPlan(f,host,shell,byId.get(f.postId!))
          const raw = keep(new M(new kernel.Mesh(plan.mesh)))
          if (raw.status() !== 'NoError') throw Error(f.name + ' · 路径偏移轮廓自交')
          let web = keep(raw.intersect(operands.get(host.id)!.solid))
          const probeDepth = Math.min(0.025,shell.report.bottom/2)
          const region = kernel.CrossSection.evenOdd([plan.foot])
          let probe: Manifold
          try { probe = keep(region.extrude(probeDepth)) }
          finally { region.delete() }
          // Check the web's footprint just under the floor before fusing it.
          probe = keep(probe.transform(frameMatrix(plan.basis,[0,0],plan.floor-(plan.sign>0?probeDepth:0))))
          if (plan.anchor && plan.radius) {
            const bore = keep(cyl(h+2,plan.radius).transform(frameMatrix(plan.basis,plan.anchor,
              plan.floor + (plan.sign > 0 ? -1 : -h-1))))
            web = keep(web.subtract(bore))
            probe = keep(probe.subtract(bore))
          }
          const missing = keep(probe.subtract(body)).volume()
          if (missing > Math.max(1e-5,probe.volume()*0.001))
            throw Error(f.name + ' · 筋底与已有孔或内底边界干涉')
          const raised = keep(body.add(web))
          if (solidCount(raised)!==1 || raised.volume()-body.volume()<1e-6)
            throw Error(f.name + ' · 路径没有生成连接到壳底的加强筋')
          body = raised
          bodies.set(bodyId,body)
          continue
        }
        case 'radialRib':
        case 'shellRib': {
          if (!body) throw Error('加强筋缺少壳体')
          const host = byId.get(f.baseId!)!
          const shell = shellPlans.get(host.id)!
          const stock = body
          ribEdges ??= floorEdges(snapshot(stock), host, shell).filter(
            (e) => !isShellRib(byId.get(e.owner)?.kind),
          )
          const edges = ribEdges
          const adjustment = k === 'radialRib' ? '请调整起始角或内端半径' : '请调整偏移或方向'
          const members = ribMembers(f, shell.report, byId.get(f.postId!))
          const sectionMember = members[Math.floor((members.length - 1) / 2)]
          let added = 0
          const tools = members.map((member) => {
            const rib = ribPlan(member, host, shell, previousRibs)
            const hit = edges.find((edge) => crossesEdge(edge, member))
            if (hit) {
              const feature = byId.get(hit.owner)
              const conflict = operands.get(hit.owner)?.negative ? '孔或切口' : '凸台'
              throw Error(
                member.name +
                  ' · 筋底与' +
                  conflict +
                  '「' +
                  (feature?.name ?? '底面边界') +
                  '」干涉，' +
                  adjustment,
              )
            }
            const { basis, centerline, start, dimensions, info, sign, floor, footprint } = rib
            const slab = (size: Vec2, z: number, height: number, xy = centerline) => {
              const block = keep(M.cube([size[0], size[1], height], true))
              return keep(block.transform(frameMatrix(basis, xy, z + height / 2)))
            }
            // Test for missing material directly under the web, including holes
            // created by mirrors, patterns and sketch cuts.
            const probeDepth = Math.min(0.05, shell.report.bottom / 2)
            const probe = slab(footprint, sign > 0 ? floor - probeDepth : floor, probeDepth, rib.probeCenter)
            if (keep(probe.subtract(stock)).volume() > Math.max(1e-7, probe.volume() * 1e-6))
              throw Error(member.name + ' · 筋底与孔或切口相交，' + adjustment)
            const web = keep(operands.get(host.id)!.solid.intersect(slab(dimensions, start, h)))
            // The full cylinder excludes the bore as well as the post wall.
            const solid = f.postId === undefined ? web : keep(web.subtract(postBlanks.get(f.postId)!))
            // The display cylinder is polygonal. Compare the union with the
            // clipped mesh volume, keeping the smooth-wall volume for STEP.
            const increment = k === 'radialRib' ? solid.volume() : info.added
            if (increment <= 1e-7) throw Error(member.name + ' · 筋长过小，请减小内端半径')
            ribMeshVolume += increment
            if (member === sectionMember && sectionCut === f.id) clipPlane = rib.section
            previousRibs.push(member)
            added += info.added
            ribs[f.id] = { ...info, added }
            return solid
          })
          m = tools.length === 1 ? tools[0] : combine(tools)
          break
        }
        case 'shell': {
          if (!body) throw Error('抽壳缺少基体')
          const plan = shellPlan(f, [...byId.values()], bounds[f.face!.owner])
          if ((!('advanced' in plan) && Math.abs(body.volume() - plan.stock) > plan.stock * 0.001) || solidCount(body) !== 1)
            throw Error(f.name + ' · 基体与预期外形不符，无法可靠抽壳')
          const { width, length, radii, circular } = plan.report
          if (plan.taperTool) {
            m = taggedLoft(loftMesh(plan.taperTool), f.id)
          } else {
            const cavity = circular
              ? cyl(plan.toolDepth, width / 2)
              : extrude(
                  shellCorners(width, length, radii).flatMap((corner, i) =>
                    radii[i] ? Array.from({ length: 33 }, (_, j) => corner(j / 32)) : [corner(0)],
                  ),
                  plan.toolDepth,
                )
            m = keep(cavity.transform(frameMatrix(plan.basis, plan.center, plan.start)))
          }
          if (plan.floorBounds) bounds[f.id] = plan.floorBounds
          if ('advanced' in plan) plan.report.removed = keep(body.intersect(m)).volume()
          shellPlans.set(f.id, plan)
          shells[f.id] = plan.report
          if (sectionCut === f.id) clipPlane = shellPlane(plan)
          break
        }
        case 'sweepCut':
        case 'sweep': {
          const drawing = byId.get(f.sketchId!)!
          const { basis, offset } = sketchPlacement(drawing)
          const path = sweepPath(drawing.sketch!, p)
          const center = sweepOffset(
            sketchOffsets[drawing.id] ?? offset,
            drawing.face?.sign ?? -1,
            p,
            f.reverse,
          )
          if (k === 'sweepCut') {
            if (!body) throw Error(f.name + ' 缺少切除基体')
            // Internal tangency to a supporting plane leaves a zero-thickness roof.
            if (drawing.face && !path.halfDepth) {
              const sign = drawing.face.sign
              const faceOffset = sketchOffsets[drawing.id] - drawing.p.offset
              if (Math.abs((faceOffset - center) * sign - path.outer) < 1e-7)
                throw Error(f.name + ' · 通道与支撑面内切，会留下零厚度壁，请调整中心偏移或截面直径')
            }
            if (sectionCut === f.id) clipPlane = sweepPlane(path, basis, center)
            if (typeof sectionCut === 'object' && sectionCut.parallelTo === f.id) {
              // Section inside the stock even when only part of the tool enters it.
              const { min, max } = body.boundingBox()
              const range = throughRange(basis, min, max, 0)
              const half = path.halfDepth ?? path.outer
              const lo = Math.max(center - half, range.start)
              const hi = Math.min(center + half, range.start + range.depth)
              const keepSide = -(drawing.face?.sign ?? 1)
              clipPlane = { n: basis.n.map((x) => keepSide * x) as Vec3, offset: (keepSide * (lo + hi)) / 2 }
            }
          }
          const mesh = new kernel.Mesh(sweepMesh(path, basis, center))
          m = keep(new M(mesh))
          const expected = sweepArea(path) * path.length
          if (
            m.isEmpty() ||
            !Number.isFinite(m.volume()) ||
            Math.abs(m.volume() - expected) > expected * 0.003
          )
            throw Error('扫描实体体积异常，请检查路径或壁厚')
          break
        }
        case 'revolveBoss':
        case 'revolveCut':
        case 'profileBoss':
        case 'profileCut': {
          const drawing = byId.get(f.sketchId!)!
          const { loops, error } = contours(drawing.sketch!)
          if (error) throw Error(drawing.name + ' · ' + error)
          const selectedLoops = loops.filter((loop) => !f.loops || f.loops.includes(loop.id))
          const paths = selectedLoops.map((loop) => loop.path)
          const members = new Set(selectedLoops.flatMap((loop) => loop.members))
          if (f.loops && paths.length !== f.loops.length) throw Error(f.name + ' 的闭环已失效，请重选')
          const { basis, offset } = sketchPlacement(drawing)
          if (isRevolve(k)) {
            if (negative && !body) throw Error('旋转切除缺少基体')
            const { profile, matrix } = revolveFrame(drawing.sketch!, f.axisId, paths, basis, offset)
            const section = kernel.CrossSection.evenOdd(profile)
            try {
              m = keep(keep(section.revolve(n, f.reverse ? -p.angle : p.angle)).transform(matrix))
            } finally {
              section.delete()
            }
            if (m.isEmpty()) throw Error('旋转轮廓没有生成实体')
            const { a, dir } = axisLine(drawing.sketch!, f.axisId)
            const origin = matrix.slice(12, 15) as Vec3
            const u = matrix.slice(0, 3) as Vec3
            const axis = matrix.slice(8, 11) as Vec3
            const coordinates = ([x, y]: Vec2): Vec2 => [
              Math.abs((x - a[0]) * dir[1] - (y - a[1]) * dir[0]),
              (x - a[0]) * dir[0] + (y - a[1]) * dir[1],
            ]
            for (const curve of drawing.sketch!.curves) {
              if (curve.type !== 'line' || !members.has(curve.id)) continue
              const [[r0, z0], [r1, z1]] = [drawing.sketch!.points[curve.a], drawing.sketch!.points[curve.b!]]
                .map(coordinates).sort((a, b) => a[1] - b[1])
              recordRotary(f.id, 'line-' + curve.id, plus(origin, scale(axis, z0)),
                plus(origin, scale(axis, z1)), u, [r0, r1])
            }
            break
          }
          const nextHost =
            f.extrusion?.kind === 'next'
              ? (body ?? bodies.get(owners.get(drawing.id) ?? primary!))
              : undefined
          const stock = nextHost && snapshot(nextHost)
          const host =
            f.extrusion?.kind === 'face' ? bodies.get(owners.get(f.extrusion.face.owner)!) : undefined
          const findSurface = host ? topology(snapshot(host)).resolveSurface : undefined
          let { start, depth, clip } = resolveExtrusion(f, basis, offset, paths, fs, stock, findSurface)
          if (
            drawing.face?.surface &&
            !f.extrusion &&
            ((!negative && !f.reverse) || (negative && f.reverse))
          ) {
            if (!negative) start -= 1e-4
            depth += 1e-4
          }
          if (negative && !body) throw Error(f.name + ' 缺少切除目标')
          if (f.through && body) {
            const { min, max } = body.boundingBox()
            const range = throughRange(basis, min, max)
            start = range.start
            depth = range.depth
          }
          extrusions[f.id] = { start, depth, clip }
          const region = kernel.CrossSection.evenOdd(paths)
          try {
            m = keep(keep(region.extrude(depth)).transform(frameMatrix(basis, [0, 0], start)))
            if (clip) m = keep(m.trimByPlane(clip.n, clip.offset))
          } finally {
            region.delete()
          }
          for (const curve of drawing.sketch!.curves) {
            if (!members.has(curve.id) || (curve.type !== 'circle' && curve.type !== 'arc')) continue
            const points = drawing.sketch!.points
            const circle = curve.type === 'arc'
              ? arcData(points[curve.a], points[curve.b!], points[curve.via!])
              : { o: points[curve.a], r: curve.r!, sweep: 2 * Math.PI }
            const segments = (polyline(drawing.sketch!, curve).length - 1) * 2 * Math.PI / Math.abs(circle.sweep)
            recordRotary(f.id, 'curve-' + curve.id, framePoint(basis, circle.o, start),
              framePoint(basis, circle.o, start + depth), basis.u, [circle.r, circle.r], segments)
          }
          break
        }
        case 'base': {
          if (round > Math.min(w, d) / 2 || c >= Math.min(h, w, d) / 2) throw Error('圆角或倒角过大')
          const corners = (inset: number, z: number) => {
            const a: Vec3[] = []
            const rad = Math.max(0, round - inset)
            for (let i = 0; i < 4; i++) {
              const cx = (i === 0 || i === 3 ? 1 : -1) * (w / 2 - inset - rad),
                cy = (i < 2 ? 1 : -1) * (d / 2 - inset - rad)
              for (let j = 0; j <= (rad ? 24 : 0); j++) {
                const t = ((i + j / 24) * Math.PI) / 2
                a.push([cx + rad * Math.cos(t), cy + rad * Math.sin(t), z])
              }
            }
            return a
          }
          m = keep(M.hull([...corners(c, 0), ...corners(0, c), ...corners(0, h - c), ...corners(c, h)]))
          break
        }
        case 'arch': {
          if (p.z <= bh) throw Error('轴心需高于底座')
          const poly: Vec2[] = [
            [-r - 6, bh],
            [r + 6, bh],
          ]
          for (let i = 0; i <= 80; i++) {
            const a = Math.PI * ((i / 80) * 1.08 - 0.04)
            poly.push([r * Math.cos(a), p.z + r * Math.sin(a)])
          }
          m = move(turn(extrude(poly, d), 90), 0, d / 2, 0)
          break
        }
        case 'boss':
          m = move(turn(cylinder(d, r, c), 90), 0, d / 2, center)
          break
        case 'bore': {
          const L = Math.max(params('boss')?.d ?? 0, params('arch')?.d ?? 32)
          if (r2 <= r || depth * 2 >= L) throw Error('请检查沉孔半径和深度')
          const cuts = [move(cyl(L + 2, r), 0, 0, -L / 2 - 1)]
          for (const s of [-1, 1]) {
            const sink = combine([
              move(cyl(depth + 1, r2), 0, 0, L / 2 - depth),
              ...(c ? [move(cyl(c + 0.2, r2, r2 + c + 0.2), 0, 0, L / 2 - c)] : []),
            ])
            cuts.push(s === 1 ? sink : turn(sink, 180))
          }
          m = move(turn(combine(cuts), 90), 0, 0, center)
          break
        }
        case 'rib': {
          const rib = move(
            turn(
              extrude(
                [
                  [archR - 4, bh],
                  [archR + w, bh],
                  [archR + w, bh + 4],
                  [archR + 1, bh + h],
                  [archR - 4, bh + h],
                ],
                d,
              ),
              90,
            ),
            0,
            d / 2,
            0,
          )
          m = combine([rib, turn(rib, 0, 0, 180)])
          break
        }
        case 'holes':
        case 'hole': {
          const t = k === 'hole' ? h : bh
          if (r2 < r || depth >= t) throw Error('请检查孔径和沉孔深度')
          const tool = combine([
            move(cyl(t + 1, r), 0, 0, -t - 1),
            move(cyl(depth + 1, r2), 0, 0, -depth),
            ...(c ? [move(cyl(c * 0.6 + 1, r2, r2 + c * 0.6 + 1), 0, 0, -c * 0.6)] : []),
          ])
          if (k === 'hole') {
            m = tool
            break
          }
          const b = params('base')!
          m = combine(
            [-1, 1].flatMap((a) =>
              [-1, 1].map((s) => move(tool, a * (b.w / 2 - p.margin), s * (b.d / 2 - p.margin), t)),
            ),
          )
          break
        }
        case 'linear':
        case 'mirror':
        case 'polar': {
          if (!source) throw Error(f.name + ' 缺少源几何')
          const ref = f.pattern?.guide
          const sketch = ref && byId.get(ref.sketch)!
          const guide =
            sketch &&
            ref &&
            guideDirection(sketch, ref.line, sketchPlacement(sketch).basis, sketchPlacement(sketch).offset)
          const plane = f.pattern?.plane !== undefined ? placement(byId.get(f.pattern.plane)!, fs) : undefined
          const poses = patternPoses(
            f,
            plane?.basis.n ?? guide?.axis,
            plane ? scale(plane.basis.n, plane.offset) : guide?.origin,
          )
          copyCount = poses.length
          instances = sources.reduce((sum, s) => sum + s!.copies, 0) * poses.length
          if (instances > 128) throw Error('连续阵列最多支持 128 个副本')
          m = combine(sources.flatMap((s) => poses.map((pose) => applyPose(s!.solid, pose))))
          for (const id of f.pattern?.sources ?? [f.sourceId!])
            for (const data of rotary.get(id) ?? [])
              for (const pose of poses) {
                const transform = transformPose(pose)
                const start = transform.point(fromView(data.start))
                const end = transform.point(fromView(plus(data.start, scale(data.axis, data.length))))
                recordRotary(f.id, 'p' + id + '-' + data.role.slice(-32), start, end, transform.vector(fromView(data.u)),
                  [data.radius, data.radius + data.length * data.slope], data.segments)
                const copy = rotary.get(f.id)?.at(-1)
                if (copy) copy.copy = gridPoint(copy.start)
              }
          break
        }
        case 'spin':
        case 'groove': {
          if (p.inner >= r) throw Error('内半径需小于外半径')
          m = keep(
            M.revolve(
              [
                [p.inner, 0],
                [r, 0],
                [r, h],
                [p.inner, h],
              ],
              n,
              p.angle,
            ),
          )
          break
        }
        default: {
          if (w) {
            const rad = Math.min(round, w / 2, d / 2)
            const profile = keep(M.cube([w, d, h], true))
            m = move(profile, 0, 0, h / 2)
            if (!negative && rad > 0 && !params('base'))
              m = keep(
                M.hull(
                  [-1, 1].flatMap((a) =>
                    [-1, 1].map((b) => move(cyl(h, rad), a * (w / 2 - rad), b * (d / 2 - rad), 0)),
                  ),
                ),
              )
          } else m = cylinder(h, r, negative ? 0 : c)
        }
      }
      if (p.plane !== undefined && k !== 'drill' && k !== 'shell') {
        const basis = planeFrame(p.plane, support?.tilt, support?.azimuth)
        if (k === 'circle' || k === 'cut' || k === 'spin' || k === 'groove') {
          const xy: Vec2 = [x, y]
          const bevel = k === 'circle' ? Math.min(c, h * 0.35, r * 0.4) : 0
          axialSurface(f.id, 'wall', basis, xy, offset + bevel, offset + h - bevel, r)
          if (bevel) {
            axialSurface(f.id, 'bottom', basis, xy, offset, offset + bevel, r - bevel, r)
            axialSurface(f.id, 'top', basis, xy, offset + h - bevel, offset + h, r, r - bevel)
          }
          if ((k === 'spin' || k === 'groove') && p.inner > 0)
            axialSurface(f.id, 'inner', basis, xy, offset, offset + h, p.inner)
        }
        m = keep(m.transform(frameMatrix(basis, [x, y], offset)))
      }
      if (f.sourceId !== undefined && loftIDs.has(f.sourceId)) {
        if (m.isEmpty()) throw Error(f.name + ' · 放样副本为空')
        const { numProp, vertProperties, triVerts, faceID } = m.getMesh()
        m = taggedLoft({ numProp, vertProperties, triVerts, faceID }, f.id)
      }
      const last = loftIDs.has(f.id) ? m : keep(m.asOriginal())
      operands.set(f.id, { solid: last, negative, copies: instances })
      if (!loftIDs.has(f.id)) mapping.set(last.originalID(), f.id)
      if (canHost(f)) {
        const { min, max } = last.boundingBox()
        bounds[f.id] = [
          [min[0], min[2], -max[1]],
          [max[0], max[2], -min[1]],
        ]
      }
      const sourceRemovals = copyCount
        ? (f.pattern?.sources ?? [f.sourceId!]).map((id) => removedByDrill.get(id))
        : []
      const drilled =
        sourceRemovals.length && sourceRemovals.every((v) => v !== undefined)
          ? sourceRemovals.reduce<number>((total, v) => total + v!, 0) * copyCount
          : undefined
      const sweepRemoval = k === 'sweepCut' || f.spaceSweep?.cut || sweepCuts[f.sourceId!] !== undefined
      const checkRemoval = k === 'shell' || sweepRemoval || (negative && loftIDs.has(f.id))
      const before =
        (checkRemoval ||
          drilled !== undefined ||
          (copyCount > 0 && negative) ||
          f.edges ||
          ['drill', 'profileCut', 'revolveCut'].includes(k)) &&
        body
          ? body.volume()
          : undefined
      const beforeRib = isShellRib(k) ? body!.volume() : undefined
      body = body ? keep(negative ? body.subtract(last) : body.add(last)) : negative ? undefined : last
      if (body) {
        bodies.set(bodyId, body)
        owners.set(f.id, bodyId)
      }
      if (beforeRib !== undefined && body) {
        const target = ribMeshVolume
        if (
          solidCount(body) !== 1 ||
          Math.abs(body.volume() - beforeRib - target) > Math.max(1e-5, target * 0.0001)
        )
          throw Error(f.name + ' · 加强筋与已有凸台或其他实体干涉，请调整偏移或筋高')
      }
      if (before !== undefined && body) {
        const volume = body.volume()
        if (checkRemoval) {
          if (!Number.isFinite(volume) || volume < 1e-7)
            throw Error(f.name + ' · 切除会移除整个实体，请缩小截面或调整范围')
          if (volume >= before - 1e-7) throw Error(f.name + ' · 未切入实体，请检查截面位置和切除范围')
          if (f.spaceSweep?.cut && solidCount(body) !== 1)
            throw Error(f.name + ' · 空间扫描切除将分离实体，请调整路径或截面')
          if (k === 'shell') {
            const target = shells[f.id].removed
            if (solidCount(body) !== 1 || Math.abs(before - volume - target) > Math.max(1e-6, target * 0.001))
              throw Error(f.name + ' · 内腔与外壁相交，请检查壁厚与圆角')
          }
          if (sweepRemoval) sweepCuts[f.id] = { removed: before - volume }
          if (k === 'loftCut') loftCuts[f.id].removed = before - volume
        }
        if (k === 'drill') removedByDrill.set(f.id, before - volume)
        if ((k === 'drill' || k === 'profileCut' || f.spaceSweep?.cut) && byId.get(bodyId)?.kind === 'stepBase')
          importedCuts[f.id] = { body: bodyId, removed: before - volume }
        if (drilled !== undefined) {
          if (Math.abs(before - volume - drilled) > Math.max(drilled * 0.0001, 1e-5))
            throw Error(f.name + ' · 复制孔与已有孔重叠、越界或孔深不同，请调整间距或方向')
          removedByDrill.set(f.id, drilled)
        }
        if (volume < 1e-7 || volume >= before - 1e-7) throw Error(f.name + ' 未切入目标或移除了整个实体')
      }
    }
    const manufacturing = surfaces.size || sheets.size || welds.size ? {
      surfaces: Array.from(surfaces).filter(([id])=>!consumedSurfaces.has(id)).map(([id,mesh])=>({
        id,pos:new Float32Array(mesh.points.flatMap(toView)),index:new Uint32Array(mesh.triangles),
      })),
      surfaceReports:Object.fromEntries(Array.from(surfaces,([id,mesh])=>[id,surfaceMetrics(mesh)])),
      sheetPatterns:Object.fromEntries(Array.from(sheets).filter(([id])=>bodies.get(id)===manufactured.get(id))
        .map(([,plan])=>[plan.end.id,plan.flat])),
      cutItems:Array.from(cutReports).filter(([id])=>bodies.has(id)).map(([,item])=>item),
    } : {}
    if (!bodies.size)
      return {
        ...manufacturing,
        pos: new Float32Array(),
        index: new Uint32Array(),
        ids: new Int32Array(),
        volume: 0,
        area: 0,
        solids: 0,
      }
    let volume = 0,
      area = 0,
      solids = 0,
      vertices = 0,
      triangles = 0
    const ranges: BodyRange[] = []
    const snapshots = Array.from(bodies, ([id, stock]) => {
      const measured = stock.volume(),
        pieces = solidCount(stock)
      volume += measured
      area += stock.surfaceArea()
      solids += pieces
      let shown = stock
      if (section) {
        const { min, max } = stock.boundingBox()
        shown = keep(stock.trimByPlane(clipPlane?.n ?? [0, 1, 0], clipPlane?.offset ?? (min[1] + max[1]) / 2))
      }
      const mesh = snapshot(shown, section)
      const option = part.bodyOptions?.[id]
      const vertexCount = mesh.pos.length / 3,
        triangleCount = mesh.ids.length
      ranges.push({
        id,
        name: option?.name ?? '实体 ' + (ranges.length + 1),
        hidden: !!option?.hidden,
        solids: pieces,
        volume: measured,
        vertexStart: vertices,
        vertexCount,
        triangleStart: triangles,
        triangleCount,
      })
      vertices += vertexCount
      triangles += triangleCount
      return mesh
    })
    const mesh =
      snapshots.length === 1
        ? snapshots[0]
        : {
            ...snapshots[0],
            pos: new Float32Array(vertices * 3),
            index: new Uint32Array(triangles * 3),
            ids: new Int32Array(triangles),
            patches: loftIDs.size ? new Uint32Array(triangles) : undefined,
          }
    if (snapshots.length > 1)
      snapshots.forEach((data, i) => {
        const { vertexStart, triangleStart } = ranges[i]
        mesh.pos.set(data.pos, vertexStart * 3)
        mesh.index.set(
          data.index.map((v) => v + vertexStart),
          triangleStart * 3,
        )
        mesh.ids.set(data.ids, triangleStart)
        if (data.patches) mesh.patches?.set(data.patches, triangleStart)
      })
    // Keep the layout available even if the first rib starts on a hole
    // and the preview must retain the last valid geometry.
    if (!section) {
      for (const [id, plan] of shellPlans) {
        if (plan.floor !== undefined && fs.at(-1)?.id !== id) {
          postEdges = floorEdges(
            snapshots[ranges.findIndex((r) => r.id === owners.get(id))] ?? mesh,
            byId.get(id)!,
            plan,
          )
          ribEdges ??= postEdges.filter((e) => !isShellRib(byId.get(e.owner)?.kind))
        }
      }
    }
    return {
      ...mesh,
      ...manufacturing,
      finishEdges,
      bodies: ranges,
      extrusions,
      volume,
      area,
      solids,
      loftCuts,
      importedCuts,
      sweepCuts,
      shells,
      drafts,
      ribs,
      ribEdges,
      posts,
      postEdges,
    }
  } finally {
    owned.forEach((m) => m.delete())
  }
}
