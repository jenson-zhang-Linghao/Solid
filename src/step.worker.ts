import { postPlan } from './post'
import { isShellRib } from './project'
import { ribMembers, ribPlan, type ShellPlan } from './rib'
import type { Feature } from './project'
import { draftPlan } from './draft'
import { shellCorners, shellPlan } from './shell'
import { loftPlan, loftVolume, throughLoft, extend, sectionPoint, type Loft, type Section } from './loft'
import { sweepPath, sweepOffset, sweepArea, sectionCorners } from './sweep'
import { at, tangent, tau, left, shift } from './sweepGeometry'
import { framePoint, throughRange, type Frame } from './frame'
// Every exchange gets a fresh worker and a private OCCT heap. No conversion
// through STL: reconstruct analytical curves directly from the feature history.
import init, { type OpenCascadeInstance as OC } from 'replicad-opencascadejs'
import wasm from 'replicad-opencascadejs/wasm?url'
import { packStep, fromBase64 } from './imported'
import { contours, ellipseAxes, type Pt } from './sketch'
import { resolveParameters } from './parameters'
import { guideDirection } from './extrusion'
import { cross, patternPoses, targetOf, plus, scale } from './solidFeatures'
import { viewBounds, targetBounds, edgeName } from './finishing'
import { axisLine, drillDimensions } from './operations'
import { dependencies, placement, isBase, isSweep, isProfile, isLoft, isPattern, isRevolve, materials } from './project'
import { axisSeparation, dot, unsupportedStep, type AssemblyDrawingRequest, type FaceMeasurement, type StepRequest, type StepResult } from './step'
import { drawingGeometry } from './drawingOcct'
import { axes, rotate } from './assemblyMath'
import { spatialMesh, type SurfaceMesh } from './spatialFeatures'
import { pathRibPlan } from './pathRib'

type Solid = InstanceType<OC['TopoDS_Shape']>
type V = [number, number, number]
type Face = InstanceType<OC['TopoDS_Face']>
const xyz = (p: { X(): number; Y(): number; Z(): number }): V => [p.X(), p.Y(), p.Z()]
function measure(o: OC, a: Face, b: Face): FaceMeasurement {
  const distance = new o.BRepExtrema_DistShapeShape()
  distance.LoadS1(a)
  distance.LoadS2(b)
  const range = new o.Message_ProgressRange()
  try {
    if (!distance.Perform(range)) throw Error('无法计算所选面之间的最小距离')
    const result: FaceMeasurement = { distance: distance.Value() }
    const surfaces = [a, b].map((f) => new o.BRepAdaptor_Surface(f, true))
    try {
      const [first, second] = surfaces
      const type = first.GetType()
      if (type === second.GetType() && type === o.GeomAbs_SurfaceType.GeomAbs_Plane) {
        const normals = surfaces.map((s) => {
          const p = s.Plane(), axis = p.Axis(), d = axis.Direction(), value = xyz(d)
          d.delete()
          axis.delete()
          p.delete()
          return value
        })
        result.angle = Math.acos(Math.min(1, Math.abs(dot(normals[0], normals[1])))) * 180 / Math.PI
      }
      if (type === second.GetType() && type === o.GeomAbs_SurfaceType.GeomAbs_Cylinder) {
        const axes = surfaces.map((s) => {
          const c = s.Cylinder(), axis = c.Axis(), p = axis.Location(), d = axis.Direction()
          const result = { point: xyz(p), direction: xyz(d) }
          d.delete()
          p.delete()
          axis.delete()
          c.delete()
          return result
        })
        result.axisDistance = axisSeparation(axes[0].point, axes[0].direction, axes[1].point, axes[1].direction)
      }
      return result
    } finally {
      surfaces.forEach((s) => s.delete())
    }
  } finally {
    range.delete()
    distance.delete()
  }
}
let session: { oc: OC; faces: Face[] } | undefined
function shapeBounds(o: OC, shape: Solid) {
  const box = new o.Bnd_Box()
  o.BRepBndLib.AddOptimal(shape, box, false, false)
  const min = box.CornerMin(), max = box.CornerMax()
  const result = [xyz(min), xyz(max)]
  min.delete()
  max.delete()
  box.delete()
  return result
}
function exchange(o: OC, request: StepRequest, selections?: Face[], context?: (label: string) => void): StepResult
function exchange(o: OC, request: StepRequest, selections: undefined, context: (label: string) => void, shapeOnly: true): Solid
function exchange(o: OC, request: StepRequest, selections?: Face[], context?: (label: string) => void, shapeOnly = false): StepResult | Solid {
  const range = new o.Message_ProgressRange()
  const point = (p: V) => new o.gp_Pnt(...p)
  const dir = (v: V) => new o.gp_Dir(...v)
  const vec = (v: V) => new o.gp_Vec(...v)
  const props = new o.GProp_GProps()
  const volume = (s: Solid) => {
    o.BRepGProp.VolumeProperties(s, props, true, false, false)
    return props.Mass()
  }
  const valid = (s: Solid) => {
    if (s.IsNull() || !new o.BRepCheck_Analyzer(s).IsValid(s)) throw Error('实体边界检查未通过')
  }
  function faceted({ vertProperties, triVerts }: SurfaceMesh, name: string) {
    if (triVerts.length > 36000) throw Error(name + ' · STEP 面片超过本地交换上限')
    const build = new o.TopoDS_Builder()
    const shell = new o.TopoDS_Shell()
    build.MakeShell(shell)
    const vertices = Array.from({ length: vertProperties.length / 3 }, (_, i) =>
      new o.BRepBuilderAPI_MakeVertex(point([
        vertProperties[i * 3], vertProperties[i * 3 + 1], vertProperties[i * 3 + 2],
      ])).Vertex(),
    )
    const edges = new Map<number, { forward: InstanceType<OC['TopoDS_Edge']>; back: InstanceType<OC['TopoDS_Edge']>; balance: number; uses: number }>()
    for (let i = 0; i < triVerts.length; i += 3) {
      const wire = new o.TopoDS_Wire()
      build.MakeWire(wire)
      for (let j = 0; j < 3; j++) {
        const a = triVerts[i + j], b = triVerts[i + (j + 1) % 3]
        const lo = Math.min(a, b), hi = Math.max(a, b)
        const key = lo * vertices.length + hi
        let item = edges.get(key)
        if (!item) {
          const make = new o.BRepBuilderAPI_MakeEdge(vertices[lo], vertices[hi])
          if (!make.IsDone()) throw Error(name + ' · 存在退化面片')
          const forward = make.Edge()
          item = { forward, back: o.TopoDS.Edge(forward.Reversed()), balance: 0, uses: 0 }
          edges.set(key, item)
        }
        item.uses++
        item.balance += a === lo ? 1 : -1
        build.Add(wire, a === lo ? item.forward : item.back)
      }
      wire.Closed(true)
      const face = new o.BRepBuilderAPI_MakeFace(wire, true)
      if (!face.IsDone()) throw Error(name + ' · 面片无法建立平面')
      build.Add(shell, face.Face())
    }
    if ([...edges.values()].some((e) => e.uses !== 2 || e.balance !== 0))
      throw Error(name + ' · STEP 面片边界未闭合')
    shell.Closed(true)
    const solid = new o.BRepBuilderAPI_MakeSolid(shell).Solid()
    if (!o.BRepLib.OrientClosedSolid(solid)) throw Error(name + ' · STEP 实体无法定向')
    o.BRepLib.SameParameter(solid, 1e-7, true)
    valid(solid)
    if (volume(solid) <= 1e-6) throw Error(name + ' · STEP 面片没有正体积')
    return solid
  }
  function ruledStations(mesh: SurfaceMesh, name: string) {
    const loft = new o.BRepOffsetAPI_ThruSections(true, true, 1e-7)
    loft.CheckCompatibility(false)
    for (const ring of mesh.rings) {
      const wire = new o.BRepBuilderAPI_MakeWire()
      ring.forEach((p, i) => wire.Add(new o.BRepBuilderAPI_MakeEdge(point(p), point(ring[(i + 1) % ring.length])).Edge()))
      if (!wire.IsDone()) throw Error(name + ' · STEP 截面无效')
      loft.AddWire(wire.Wire())
    }
    loft.Build(range)
    if (!loft.IsDone()) throw Error(name + ' · STEP 截面重建失败')
    const solid = loft.Shape()
    valid(solid)
    return solid
  }
  const combine = (a: Solid, b: Solid, cut = false) => {
    const op = cut ? new o.BRepAlgoAPI_Cut(a, b, range) : new o.BRepAlgoAPI_Fuse(a, b, range)
    if (!op.IsDone()) throw Error('布尔运算失败')
    return op.Shape()
  }
  // Use the same analytical entry geometry for the hole wizard and post holes.
  const recessTool = (
    shaft: Solid,
    basis: Frame,
    [x, y]: Pt,
    top: number,
    sign: number,
    form: number,
    r: number,
    outer: number,
    shoulder: number,
  ) => {
    if (form === 1) return shaft
    const at = (radius: number, z = top) => point(framePoint(basis, [x + radius, y], z))
    if (form === 2) {
      const place = new o.gp_Ax2(at(0), dir(framePoint(basis, [0, 0], -sign)), dir(basis.u))
      return combine(shaft, new o.BRepPrimAPI_MakeCylinder(place, outer, shoulder).Shape())
    }
    const a = at(r),
      b = at(outer),
      c = at(r, top - sign * shoulder)
    const edge = (s: typeof a, t: typeof a) => new o.BRepBuilderAPI_MakeEdge(s, t).Edge()
    const wire = new o.BRepBuilderAPI_MakeWire(edge(a, b), edge(b, c), edge(c, a)).Wire()
    const lip = new o.BRepBuilderAPI_MakeFace(wire, true).Face()
    const rotation = new o.gp_Ax1(at(0), dir(basis.n))
    return combine(shaft, new o.BRepPrimAPI_MakeRevol(lip, rotation, true).Shape())
  }
  const bounds = (s: Solid) => shapeBounds(o, s)
  const count = (s: Solid) => {
    const ex = new o.TopExp_Explorer(s, o.TopAbs_ShapeEnum.TopAbs_SOLID)
    let n = 0
    for (; ex.More(); ex.Next()) n++
    return n
  }
  const read = (path: string) => {
    const reader = new o.STEPControl_Reader()
    if (reader.ReadFile(path) !== o.IFSelect_ReturnStatus.IFSelect_RetDone || !reader.TransferRoots(range))
      throw Error('未能读取 STEP 实体')
    return reader.OneShape()
  }
  const path = '/part.step'
  function write(solid: Solid, path: string) {
    const writer = new o.STEPControl_Writer()
    const done = o.IFSelect_ReturnStatus.IFSelect_RetDone
    if (
      writer.Transfer(solid, o.STEPControl_StepModelType.STEPControl_AsIs, true, range) !== done ||
      writer.Write(path) !== done
    )
      throw Error('STEP 写入失败')
    return new Uint8Array(o.FS.readFile(path))
  }
  let file: Uint8Array<ArrayBuffer> | undefined
  let expected: number | undefined
  let expectedSolids: number | undefined
  let inspected: Solid | undefined
  let expectedPieces: { volume: number; bounds: number[][] }[] | undefined
  const machining: NonNullable<StepResult['machining']> = []
  function pieceMetrics(solid: Solid) {
    const walk = new o.TopExp_Explorer(solid, o.TopAbs_ShapeEnum.TopAbs_SOLID)
    const pieces: { volume: number; bounds: number[][] }[] = []
    for (; walk.More(); walk.Next()) {
      const item = walk.Current()
      pieces.push({ volume: volume(item), bounds: bounds(item) })
    }
    walk.delete()
    return pieces
  }
  if ('part' in request) {
    const part = resolveParameters(request.part)
    const bad = unsupportedStep(part)
    if (bad) throw Error('暂不支持 ' + bad.name)
    const { disabled } = dependencies(part.features)
    const fs = part.features.filter((f) => !disabled.has(f.id))
    const primary = fs.find((f) => isBase(f) && !f.newBody && f.targetBody === undefined)?.id
    const tools = new Map<number, { solid: Solid; negative: boolean }>()
    const shellPlans = new Map<number, ShellPlan>()
    const previousRibs: Feature[] = []
    const postBlanks = new Map<number, Solid>()
    const floors = new Map<number, number>()
    const round = fs.find((f) => f.kind === 'round')?.p.r
    const roundedPrism = (
      basis: Frame,
      center: Pt,
      start: number,
      w: number,
      d: number,
      radii: number[],
      depth: number,
    ) => {
      const pt = ([x, y]: Pt) => point(framePoint(basis, [x + center[0], y + center[1]], start))
      const wire = new o.BRepBuilderAPI_MakeWire()
      const corners = shellCorners(w, d, radii)
      corners.forEach((corner, i) => {
        const a = pt(corner(0)),
          b = pt(corner(1))
        if (radii[i])
          wire.Add(
            new o.BRepBuilderAPI_MakeEdge(new o.GC_MakeArcOfCircle(a, pt(corner(0.5)), b).Value()).Edge(),
          )
        const next = pt(corners[(i + 1) % 4](0))
        if (b.Distance(next) > 1e-7) wire.Add(new o.BRepBuilderAPI_MakeEdge(b, next).Edge())
      })
      if (!wire.IsDone()) throw Error('抽壳截面不闭合')
      const face = new o.BRepBuilderAPI_MakeFace(wire.Wire(), true)
      if (!face.IsDone()) throw Error('内腔截面无效')
      return new o.BRepPrimAPI_MakePrism(
        face.Face(),
        vec(framePoint(basis, [0, 0], depth)),
        false,
        true,
      ).Shape()
    }
    const taperedSolid = ({ a, b, basis, sections }: Loft, name: string): Solid => {
      const polygon = (points: V[]) => {
        const wire = new o.BRepBuilderAPI_MakeWire()
        points.forEach((p, i) =>
          wire.Add(new o.BRepBuilderAPI_MakeEdge(point(p), point(points[(i + 1) % points.length])).Edge()),
        )
        const face = new o.BRepBuilderAPI_MakeFace(wire.Wire(), true)
        if (!face.IsDone()) throw Error(name + ' · 拔模平面构建失败')
        return face.Face()
      }
      if (a.round) {
        // Revolving the straight generator preserves a conical STEP surface.
        const face = polygon([a.center, sectionPoint(a, basis, 1.5), sectionPoint(b, basis, 1.5), b.center])
        return new o.BRepPrimAPI_MakeRevol(face, new o.gp_Ax1(point(a.center), dir(basis.n)), true).Shape()
      } else {
        // Explicit planar faces avoid exporting ruled B-splines for flat flanks.
        const rings = sections.map((s) => [0, 1, 2, 3].map((i) => sectionPoint(s, basis, i)))
        const sew = new o.BRepBuilderAPI_Sewing(1e-7, true, true, true, false)
        sew.Add(polygon([...rings[0]].reverse()))
        sew.Add(polygon(rings.at(-1)!))
        for (let k = 1; k < rings.length; k++) {
          const lo = rings[k-1], hi = rings[k]
          for (let i = 0; i < 4; i++) {
            const j = (i + 1) % 4
            sew.Add(polygon([lo[i], lo[j], hi[j], hi[i]]))
          }
        }
        sew.Perform(range)
        const shell = sew.SewedShape()
        if (sew.NbFreeEdges() || shell.ShapeType() !== o.TopAbs_ShapeEnum.TopAbs_SHELL)
          throw Error(name + ' · 拔模侧壁未闭合')
        return new o.BRepBuilderAPI_MakeSolid(o.TopoDS.Shell(shell)).Shape()
      }
    }
    let body: Solid | undefined
    const bodies = new Map<number, Solid>()
    const owners = new Map<number, number>()
    const imported = new Set(fs.filter((f) => f.kind === 'stepBase').map((f) => f.id))
    const exactSketches = new Map<number, { basis: Frame; offset: number }>()
    const { sketchFrames, sketchOffsets } = request
    const bodyLabel = (id: number) => part.bodyOptions?.[id]?.name ?? fs.find((f) => f.id === id)?.name ?? '#' + id
    function exactSupport(drawing: Feature) {
      if (!drawing.face) return
      const owner = drawing.face.owner
      const host = owners.get(owner) ?? owner
      if (!imported.has(host)) return
      const stock = bodies.get(host)
      const basis = sketchFrames?.[drawing.id] ?? placement(drawing, fs).basis
      const approx = sketchOffsets?.[drawing.id]
      if (!stock || approx === undefined) throw Error('精确支撑面缺少实体或预览位置')
      const userOffset = drawing.p.offset ?? 0
      const expected = approx - userOffset
      const walk = new o.TopExp_Explorer(stock, o.TopAbs_ShapeEnum.TopAbs_FACE)
      let result: { normal: V; offset: number } | undefined
      for (; walk.More(); walk.Next()) {
        const face = o.TopoDS.Face(walk.Current())
        const adaptor = new o.BRepAdaptor_Surface(face, true)
        try {
          if (adaptor.GetType() !== o.GeomAbs_SurfaceType.GeomAbs_Plane) continue
          const plane = adaptor.Plane()
          const axis = plane.Axis(), direction = axis.Direction(), location = plane.Location()
          const outward = xyz(direction)
          const alignment = dot(outward, basis.n)
          const normal = scale(outward, Math.sign(alignment))
          const offset = dot(normal, xyz(location))
          location.delete(); direction.delete(); axis.delete(); plane.delete()
          if (Math.abs(alignment) < 1 - 1e-8 || Math.abs(offset - expected) > 0.0005) continue
          if (result && (Math.abs(result.offset - offset) > 1e-6 || dot(normal, result.normal) < 1 - 1e-10))
            throw Error('精确支撑面存在多个不同平面，请重选')
          result = { normal, offset }
        } finally {
          adaptor.delete()
          face.delete()
        }
      }
      walk.delete()
      if (!result) throw Error('导入实体没有与引用一致的精确平面，请重选支撑面')
      const n = result.normal
      const axis = plus(basis.u, scale(n, -dot(basis.u, n)))
      const u = scale(axis, 1 / Math.hypot(...axis))
      return { basis: { u, v: cross(n, u), n }, offset: result.offset + userOffset }
    }
    for (const f of fs) {
      const id = targetOf(f, bodies, owners, primary)
      body = bodies.get(id)
      context?.(f.name + ' · 目标 ' + bodyLabel(id))
      if (f.targetBody !== undefined && !body) throw Error(f.name + ' · 精确目标实体已不存在')
      if (body) owners.set(f.id, id)
      if (f.kind === 'bodyBoolean') {
        const other = bodies.get(f.toolBody!)
        if (!body || !other) throw Error(f.name + ' · 缺少精确工具实体')
        if (f.p.mode === 3) {
          const operation = new o.BRepAlgoAPI_Common(body, other, range)
          if (!operation.IsDone()) throw Error(f.name + ' · 精确求交失败')
          body = operation.Shape()
        } else body = combine(body, other, f.p.mode === 2)
        valid(body)
        if (!count(body)) throw Error(f.name + ' · 精确布尔结果为空')
        bodies.set(id, body)
        if (f.p.keep === 2) bodies.delete(f.toolBody!)
        continue
      }
      if (f.kind === 'sketch') {
        const support = exactSupport(f)
        if (support) exactSketches.set(f.id, support)
        continue
      }
      if (f.kind === 'plane' || f.kind === 'round') continue
      if (f.kind === 'stepBase') {
        const base = f.imported!
        o.FS.writeFile('/source.step', fromBase64(base.source))
        body = read('/source.step')
        valid(body)
        if (count(body) !== 1 || Math.abs(volume(body) - base.volume) > Math.max(1e-6, base.volume * 1e-7))
          throw Error('STEP 源实体与工程记录不一致')
        tools.set(f.id, { solid: body, negative: false })
        bodies.set(id, body)
        owners.set(f.id, id)
        continue
      }
      const p = f.p
      if (f.edges) {
        if (!body) throw Error('缺少待处理实体')
        const finish =
          f.kind === 'edgeRound'
            ? new o.BRepFilletAPI_MakeFillet(body)
            : new o.BRepFilletAPI_MakeChamfer(body)
        const selected: { name:string; edge: InstanceType<OC['TopoDS_Edge']> }[] = []
        for (const [index, ref] of f.edges.entries()) {
          const detail = request.finishEdges?.[f.id]?.[index]
          if (ref.arc && !detail) throw Error('缺少圆弧的重建结果，请重新选择目标边')
          const target = detail ? undefined : targetBounds(ref, viewBounds(bounds(tools.get(ref.owner)!.solid)))
          const walk = new o.TopExp_Explorer(body, o.TopAbs_ShapeEnum.TopAbs_EDGE)
          let found: InstanceType<OC['TopoDS_Edge']> | undefined
          for (; walk.More(); walk.Next()) {
            const e = o.TopoDS.Edge(walk.Current())
            const curve = new o.BRepAdaptor_Curve(e), type = curve.GetType()
            if (type !== (ref.b ? o.GeomAbs_CurveType.GeomAbs_Line : o.GeomAbs_CurveType.GeomAbs_Circle))
              continue
            const close = (p: V,q: V,tolerance = 1e-4) => Math.hypot(...p.map((x,i)=>x-q[i])) < tolerance
            if (detail && 'ends' in detail) {
              const a=xyz(curve.EvalD0(curve.FirstParameter())), b=xyz(curve.EvalD0(curve.LastParameter()))
              if (!((close(a,detail.ends[0])&&close(b,detail.ends[1])) || (close(a,detail.ends[1])&&close(b,detail.ends[0])))) continue
            } else if (detail && 'center' in detail) {
              const circle = curve.Circle()
              if (!close(xyz(circle.Location()),detail.center) || Math.abs(circle.Radius()-detail.radius) > 1e-4
                || Math.abs(dot(xyz(circle.Axis().Direction()),detail.axis)) < 0.999999) continue
              const start = curve.FirstParameter(), end = curve.LastParameter()
              if (detail.arc) {
                const [a, middle, b] = detail.arc
                const first = xyz(curve.EvalD0(start)), last = xyz(curve.EvalD0(end))
                const tolerance = detail.tolerance
                if (!close(xyz(curve.EvalD0((start + end) / 2)), middle, tolerance) ||
                  !((close(first, a, tolerance) && close(last, b, tolerance)) ||
                    (close(first, b, tolerance) && close(last, a, tolerance)))) continue
              } else if (Math.abs(end - start) < tau - 1e-5) continue
            } else if (!viewBounds(bounds(e)).every((row,i)=>row.every((v,j)=>Math.abs(v-target![i][j])<1e-5))) continue
            if (found && !found.IsSame(e)) throw Error(edgeName(ref) + ' 匹配到多条精确边')
            found = e
          }
          if (!found) throw Error('精确模型中找不到' + edgeName(ref))
          selected.push({ name:edgeName(ref), edge:found })
          if (f.circlePeakRadius !== undefined && finish instanceof o.BRepFilletAPI_MakeFillet && detail && 'center' in detail && detail.zero) {
            const law = new o.NCollection_Array1_gp_Pnt2d(1,17)
            const curve = new o.BRepAdaptor_Curve(found)
            const begin = curve.FirstParameter(), end = curve.LastParameter()
            for (let i=0;i<=16;i++) {
              const t = i/16
              const pnt = curve.EvalD0(begin + (end-begin)*t)
              const v = xyz(pnt).map((x,k)=>x-detail.center[k]) as V
              const cosine = Math.max(-1,Math.min(1,dot(v,detail.zero)/detail.radius))
              const point = new o.gp_Pnt2d(t,p.r+(f.circlePeakRadius-p.r)*(1-cosine)/2)
              law.SetValue(i+1,point)
              point.delete()
              pnt.delete()
            }
            finish.Add(law,found)
            law.delete()
            curve.delete()
          } else if (f.endRadius !== undefined && finish instanceof o.BRepFilletAPI_MakeFillet && detail && 'ends' in detail) {
            const c = new o.BRepAdaptor_Curve(found), point = xyz(c.EvalD0(c.FirstParameter()))
            const same = Math.hypot(...point.map((x,i)=>x-detail.ends[0][i])) < 1e-4
            finish.Add(same ? p.r : f.endRadius, same ? f.endRadius : p.r, found)
          } else finish.Add(p.r ?? p.c, found)
        }
        finish.Build(range)
        if (!finish.IsDone()) {
          let faulty = selected
          if (finish instanceof o.BRepFilletAPI_MakeFillet) {
            const ids = new Set(Array.from({length:finish.NbFaultyContours()},(_,i)=>finish.FaultyContour(i+1)))
            const matching = selected.filter(({edge})=>ids.has(finish.Contour(edge)))
            if (matching.length) faulty = matching
          }
          throw Error(f.name + ' · ' + faulty.slice(0,4).map(({name})=>name).join('、') + ' 精确重建失败，请减小尺寸')
        }
        body = finish.Shape()
        valid(body)
        bodies.set(id, body)
        continue
      }
      const sources = isPattern(f.kind)
        ? (f.pattern?.sources ?? [f.sourceId!]).map((id) => tools.get(id))
        : []
      const source = sources[0]
      if (sources.some((s) => !s || s.negative !== source?.negative))
        throw Error(f.name + ' · 阵列源实体类型不一致')
      const negative =
        source?.negative ??
        (!!f.spaceSweep?.cut || ['drill', 'revolveCut', 'profileCut', 'loftCut', 'sweepCut', 'shell', 'cut'].includes(f.kind))
      let tool: Solid
      let cavityVolume: number | undefined
      if (f.kind === 'spaceSweep' || f.kind === 'guidedLoft') {
        if (f.spaceSweep?.cut && !body) throw Error(f.name + ' · 缺少空间扫描切除目标')
        const mesh = spatialMesh(f, fs, request.sketchOffsets, request.sketchFrames)
        try { tool = faceted(mesh, f.name) }
        catch (e) {
          if (mesh.hollow) throw e
          tool = ruledStations(mesh, f.name)
        }
      } else if (f.kind === 'pathRib') {
        if (!body) throw Error('路径加强筋缺少壳体')
        const host = fs.find((v)=>v.id===f.baseId)!
        const shell = shellPlans.get(host.id)!
        const sink = 0.02
        const plan = pathRibPlan(f,host,shell,fs.find((v)=>v.id===f.postId),sink)
        tool = faceted(plan.mesh,f.name)
        if (shell.taperTool) {
          const clip = new o.BRepAlgoAPI_Common(tool,tools.get(host.id)!.solid,range)
          if (!clip.IsDone()) throw Error(f.name + ' · 筋侧壁裁剪失败')
          const clipped = clip.Shape()
          const footprint = Math.abs(plan.foot.reduce((sum,[x,y],i)=>{
            const [u,v]=plan.foot[(i+1)%plan.foot.length]
            return sum+x*v-y*u
          },0))/2
          // Keep the continuous solid when only its deliberate floor overlap was clipped.
          if (volume(tool)-volume(clipped)>footprint*sink+1e-4) {
            const bridge = new o.gp_Trsf()
            bridge.SetTranslation(vec(framePoint(plan.basis,[0,0],-plan.sign*sink)))
            tool = combine(clipped,new o.BRepBuilderAPI_Transform(clipped,bridge,true,false).Shape())
          }
        }
        const before = volume(body)
        const fuse = new o.BRepAlgoAPI_Fuse()
        const args = new o.NCollection_List_TopoDS_Shape(), add = new o.NCollection_List_TopoDS_Shape()
        args.Append(body)
        add.Append(tool)
        fuse.SetArguments(args)
        fuse.SetTools(add)
        fuse.SetFuzzyValue(0.00001)
        fuse.Build(range)
        if (!fuse.IsDone()) throw Error(f.name + ' · 无法链接路径筋与壳底')
        body = fuse.Shape()
        valid(body)
        const solids = count(body), added = volume(body)-before
        if (solids !== 1 || added <= 0)
          throw Error(f.name + ' · 路径筋未能合并为封闭 STEP 实体，请检查筋底和柱根' +
            '（实体 ' + solids + '，新增 ' + added.toFixed(4) + ' mm³）')
        bodies.set(id, body)
        owners.set(f.id, id)
        continue
      } else if (f.kind === 'mountPost') {
        if (!body) throw Error('安装柱缺少基体')
        const host = fs.find((v) => v.id === f.baseId)!
        const post = postPlan(f, host, shellPlans.get(host.id)!)
        const { basis, points, start, outer, inner, cutStart, cutHeight } = post
        for (const xy of points) {
          const column = (r: number, z: number, length: number) => {
            const frame = new o.gp_Ax2(point(framePoint(basis, xy, z)), dir(basis.n), dir(basis.u))
            return new o.BRepPrimAPI_MakeCylinder(frame, r, length).Shape()
          }
          const before = volume(body)
          let blank = column(outer, start, p.h)
          if (f.rootRadius) {
            const r = f.rootRadius
            const at = (x:number,z:number) => point(framePoint(basis,[xy[0]+x,xy[1]],post.floor+post.sign*z))
            const inner = at(outer,0), edge = at(outer+r,0), top = at(outer,r)
            const via = at(outer+r*(1-Math.SQRT1_2),r*(1-Math.SQRT1_2))
            const wire = new o.BRepBuilderAPI_MakeWire(
              new o.BRepBuilderAPI_MakeEdge(inner,edge).Edge(),
              new o.BRepBuilderAPI_MakeEdge(new o.GC_MakeArcOfCircle(edge,via,top).Value()).Edge(),
              new o.BRepBuilderAPI_MakeEdge(top,inner).Edge())
            const collar = new o.BRepPrimAPI_MakeRevol(new o.BRepBuilderAPI_MakeFace(wire.Wire(),true).Face(),
              new o.gp_Ax1(point(framePoint(basis,xy,post.floor)),dir(basis.n)),true).Shape()
            blank = combine(blank,collar)
          }
          if (points.length === 1) postBlanks.set(f.id, blank)
          body = combine(body, blank)
          const raised = volume(body)
          const shaft = column(inner, cutStart, cutHeight)
          const hole = recessTool(
            shaft,
            basis,
            xy,
            post.top,
            post.sign,
            post.form,
            inner,
            post.mouth,
            post.info.shoulder,
          )
          body = combine(body, hole, true)
          valid(body)
          const added = f.rootRadius ? volume(blank) : post.added / points.length,
            removed = post.removed / points.length
          if (
            count(body) !== 1 ||
            Math.abs(raised - before - added) > Math.max(1e-6, added * 1e-6) ||
            Math.abs(raised - volume(body) - removed) > Math.max(1e-6, removed * 1e-6)
          )
            throw Error(f.name + ' · 安装柱或孔的精确体积校验失败')
        }
        bodies.set(id, body)
        continue
      } else if (isShellRib(f.kind)) {
        if (!body) throw Error('加强筋缺少壳体')
        const host = fs.find((v) => v.id === f.baseId)!
        const plan = shellPlans.get(host.id)!
        for (const member of ribMembers(
          f,
          plan.report,
          fs.find((v) => v.id === f.postId),
        )) {
          const rib = ribPlan(member, host, plan, previousRibs)
          const { basis, origin, dimensions, info } = rib
          const frame = new o.gp_Ax2(point(origin), dir(basis.n), dir(basis.u))
          const blank = new o.BRepPrimAPI_MakeBox(frame, dimensions[0], dimensions[1], p.h).Shape()
          const common = new o.BRepAlgoAPI_Common(tools.get(host.id)!.solid, blank, range)
          if (!common.IsDone()) throw Error(member.name + ' · 加强筋端部裁切失败')
          const before = volume(body)
          const web =
            f.postId === undefined ? common.Shape() : combine(common.Shape(), postBlanks.get(f.postId)!, true)
          body = combine(body, web)
          valid(body)
          if (
            count(body) !== 1 ||
            Math.abs(volume(body) - before - info.added) > Math.max(1e-6, info.added * 1e-6)
          )
            throw Error(member.name + ' · 加强筋精确体积校验失败')
          previousRibs.push(member)
        }
        bodies.set(id, body)
        continue
      } else if (f.kind === 'shell') {
        if (!body) throw Error('抽壳缺少基体')
        const parent = tools.get(f.face!.owner)!
        const plan = shellPlan(f, fs, viewBounds(bounds(parent.solid)))
        const { width, length, circular, radii, removed } = plan.report
        if (!('advanced' in plan) && Math.abs(volume(body) - plan.stock) > Math.max(1e-6, plan.stock * 1e-6))
          throw Error('精确抽壳基体与外形尺寸不符')
        shellPlans.set(f.id, plan)
        cavityVolume = removed
        if (plan.floor !== undefined) floors.set(f.id, plan.floor)
        const frame = new o.gp_Ax2(
          point(framePoint(plan.basis, plan.center, plan.start)),
          dir(plan.basis.n),
          dir(plan.basis.u),
        )
        tool = plan.taperTool
          ? taperedSolid(plan.taperTool, f.name)
          : circular
            ? new o.BRepPrimAPI_MakeCylinder(frame, width / 2, plan.toolDepth).Shape()
            : roundedPrism(plan.basis, plan.center, plan.start, width, length, radii, plan.toolDepth)
        if ('advanced' in plan) {
          const hit = new o.BRepAlgoAPI_Common(body, tool, range)
          if (!hit.IsDone()) throw Error(f.name + ' · 逐面内腔求交失败')
          cavityVolume = volume(hit.Shape())
        }
      } else if (isPattern(f.kind)) {
        if (!source) throw Error('阵列源无效')
        const ref = f.pattern?.guide
        const sketch = ref && fs.find((s) => s.id === ref.sketch)
        const placed = sketch && placement(sketch, fs)
        const guide =
          sketch &&
          placed &&
          ref &&
          guideDirection(
            sketch,
            ref.line,
            request.sketchFrames?.[sketch.id] ?? placed.basis,
            request.sketchOffsets?.[sketch.id] ?? placed.offset,
          )
        const datum = fs.find((d) => d.id === f.pattern?.plane)
        const plane = datum && placement(datum, fs)
        const poses = patternPoses(
          f,
          plane?.basis.n ?? guide?.axis,
          plane ? scale(plane.basis.n, plane.offset) : guide?.origin,
        )
        const copies = poses.flatMap((pose) => {
          const tr = new o.gp_Trsf()
          if (pose.kind === 'mirror') tr.SetMirror(new o.gp_Ax2(point(pose.origin), dir(pose.axis)))
          else if (pose.kind === 'translation') tr.SetTranslation(vec(pose.delta))
          else
            tr.SetRotation(new o.gp_Ax1(point(pose.origin), dir(pose.axis)), (pose.degrees * Math.PI) / 180)
          return sources.map((s) => new o.BRepBuilderAPI_Transform(s!.solid, tr, true, false).Shape())
        })
        tool = copies.reduce((a, b) => combine(a, b))
      } else if (isLoft(f.kind) || f.kind === 'draft') {
        const draft =
          f.kind === 'draft'
            ? draftPlan(f, fs, viewBounds(bounds(tools.get(f.face!.owner)!.solid)))
            : undefined
        if (
          draft &&
          (!body || count(body) !== 1 || Math.abs(volume(body) - draft.stock) > draft.stock * 1e-6)
        )
          throw Error(f.name + ' · 精确拔模基体与外形尺寸不符')
        let plan = draft?.plan ?? loftPlan(f, fs, request.sketchOffsets)
        if (negative) {
          if (!body) throw Error(f.name + ' 缺少切除基体')
          if (f.through) {
            const [min, max] = bounds(body)
            plan = throughLoft(plan, min, max)
          }
        }
        const { a, b, basis, inlet, outlet, mixed } = plan
        const ruled = (inside: boolean) => {
          const make = new o.BRepOffsetAPI_ThruSections(true, true, 1e-7)
          // All wires already have corresponding seams and the same winding.
          make.CheckCompatibility(false)
          const add = (s: Section) => {
            const wire = new o.BRepBuilderAPI_MakeWire()
            const pt = (t: number) => point(sectionPoint(s, basis, t, inside))
            if (s.round && !mixed) {
              const frame = new o.gp_Ax2(point(s.center), dir(basis.n), dir(basis.u))
              const r = inside ? s.inner![0] : s.half[0]
              wire.Add(new o.BRepBuilderAPI_MakeEdge(new o.gp_Circ(frame, r)).Edge())
            } else {
              for (let i = 0; i < 4; i++) {
                const edge = s.round
                  ? new o.BRepBuilderAPI_MakeEdge(
                      new o.GC_MakeArcOfCircle(pt(i), pt(i + 0.5), pt(i + 1)).Value(),
                    )
                  : new o.BRepBuilderAPI_MakeEdge(pt(i), pt(i + 1))
                wire.Add(edge.Edge())
              }
            }
            if (!wire.IsDone()) throw Error(s.name + ' 的放样轮廓无效')
            make.AddWire(wire.Wire())
          }
          if (inlet) add(extend(a, basis, -inlet))
          plan.sections.forEach(add)
          if (outlet) add(extend(b, basis, outlet))
          make.Build(range)
          if (!make.IsDone()) throw Error(f.name + ' 精确放样失败，请检查截面')
          return make.Shape()
        }
        tool = draft ? taperedSolid(plan, f.name) : ruled(false)
        if (a.inner) tool = combine(tool, ruled(true), true)
        valid(tool)
        const target = loftVolume(plan)
        if (Math.abs(volume(tool) - target) > Math.max(1e-6, target * 1e-5))
          throw Error(f.name + ' · 精确体积校验失败')
        if (draft) {
          body = tool
          bodies.set(id, body)
          continue
        }
      } else {
        const drawing = isProfile(f.kind) || isSweep(f.kind) ? fs.find((v) => v.id === f.sketchId)! : f
        const { plane, offset, basis: flat } = placement(drawing, fs)
        const slope = request.sketchFrames?.[drawing.id]
        const precise = drawing === f ? exactSupport(drawing) : exactSketches.get(drawing.id)
        const basis = precise?.basis ?? slope ?? flat
        const normal = basis.n
        let support = offset
        if (precise) support = precise.offset
        else if (drawing.face?.surface) {
          const offset = request.sketchOffsets?.[drawing.id]
          if (!slope || offset === undefined) throw Error('斜面支撑位置不可用，请重新生成模型')
          support = offset
        } else if (drawing.face) {
          const parent = tools.get(drawing.face.owner)
          if (!parent) throw Error('精确模型缺少支撑面')
          const [min, max] = bounds(parent.solid)
          const side = drawing.face.sign > 0 ? 1 : 0
          support =
            [
              [-max[1], -min[1]],
              [min[2], max[2]],
              [min[0], max[0]],
            ][plane][side] + (drawing.p.offset ?? 0)
          if (floors.has(drawing.face.owner))
            support = floors.get(drawing.face.owner)! + (drawing.p.offset ?? 0)
          const original = request.sketchOffsets?.[drawing.id]
          if (original === undefined || Math.abs(support - original) > 1e-4)
            throw Error('支撑面位置不一致，已停止导出')
        }
        let h = p.h,
          start = support - (f.reverse ? h : 0)
        if (slope && ((f.kind === 'profileBoss' && !f.reverse) || (f.kind === 'profileCut' && f.reverse))) {
          if (f.kind === 'profileBoss') start -= 1e-4
          h += 1e-4
        }
        if (f.through && body && f.kind !== 'drill') {
          const [min, max] = bounds(body)
          const range = throughRange(basis, min, max)
          start = range.start
          h = range.depth
        }
        if (f.extrusion) {
          const extent = request.extrusions?.[f.id]
          if (!extent) throw Error(f.name + ' · 缺少已校验的拉伸终止范围')
          start = extent.start
          h = extent.depth
        }
        if (isRevolve(f.kind)) start = support
        if (isSweep(f.kind)) start = sweepOffset(support, drawing.face?.sign ?? -1, p, f.reverse)
        const base = (xy: Pt) => point(framePoint(basis, xy, start))
        const frame = (xy: Pt) => new o.gp_Ax2(base(xy), dir(normal), dir(basis.u))
        const cylinder = (xy: Pt, r: number) => new o.BRepPrimAPI_MakeCylinder(frame(xy), r, h).Shape()
        const s = drawing.sketch
        if (isSweep(f.kind)) {
          const path = sweepPath(s!, p),
            first = path.parts[0]
          const spine = new o.BRepBuilderAPI_MakeWire()
          for (const seg of path.parts) {
            const a = base(seg.a),
              b = base(seg.b)
            if (!seg.arc) spine.Add(new o.BRepBuilderAPI_MakeEdge(a, b).Edge())
            else if (Math.abs(seg.arc.sweep) === tau)
              spine.Add(new o.BRepBuilderAPI_MakeEdge(new o.gp_Circ(frame(seg.arc.o), seg.arc.r)).Edge())
            else
              spine.Add(
                new o.BRepBuilderAPI_MakeEdge(
                  new o.GC_MakeArcOfCircle(a, base(at(seg, 0.5)), b).Value(),
                ).Edge(),
              )
            if (!spine.IsDone()) throw Error('无法连接扫描路径')
          }
          const section = new o.gp_Ax2(
            base(first.a),
            dir(framePoint(basis, tangent(first, 0), 0)),
            dir(normal),
          )
          const pipe = (radius: number) => {
            const rim = new o.BRepBuilderAPI_MakeWire()
            if (path.halfDepth) {
              const side = left(tangent(first, 0))
              const vertices = sectionCorners(path).map(([x, z]) =>
                point(framePoint(basis, shift(first.a, side, x), start + z)),
              )
              vertices.forEach((v, i) =>
                rim.Add(new o.BRepBuilderAPI_MakeEdge(v, vertices[(i + 1) % 4]).Edge()),
              )
            } else rim.Add(new o.BRepBuilderAPI_MakeEdge(new o.gp_Circ(section, radius)).Edge())
            if (!rim.IsDone()) throw Error('扫描截面无效')
            const disk = new o.BRepBuilderAPI_MakeFace(rim.Wire(), true).Face()
            const sweep = new o.BRepOffsetAPI_MakePipe(spine.Wire(), disk)
            if (!sweep.IsDone()) throw Error('无法建立精确扫描实体')
            return sweep.Shape()
          }
          tool = pipe(path.outer)
          if (path.inner) tool = combine(tool, pipe(path.inner), true)
          const expected = path.length * sweepArea(path)
          if (Math.abs(volume(tool) - expected) > expected * 1e-5) throw Error('精确扫描体积校验失败')
        } else if (f.kind === 'drill' && body) {
          const [lo, hi] = bounds(body)
          const { length, shoulder, r, outer, sign } = drillDimensions(f, support, lo, hi, slope ? basis : undefined)
          const margin = slope ? 1e-4 : 0
          const place = new o.gp_Ax2(
            point(framePoint(basis, [p.x, p.y], support + margin)),
            dir(framePoint(basis, [0, 0], -sign)),
          )
          tool = new o.BRepPrimAPI_MakeCylinder(place, r, length + margin).Shape()
          tool = recessTool(tool, basis, [p.x, p.y], support + margin, sign, p.form, r, outer, shoulder)
        } else if (f.kind === 'box' && round) {
          const r = Math.min(round, p.w / 2, p.d / 2)
          tool = roundedPrism(basis, [p.x, p.y], start, p.w, p.d, [r, r, r, r], h)
        } else if (!s) {
          tool = p.w
            ? new o.BRepPrimAPI_MakeBox(frame([p.x - p.w / 2, p.y - p.d / 2]), p.w, p.d, h).Shape()
            : cylinder([p.x, p.y], p.r)
        } else {
          const loops = contours(s).loops.filter((loop) => !f.loops || f.loops.includes(loop.id))
          const solids = loops.map((loop) => {
            const edges = loop.members.map((id) => s.curves.find((e) => e.id === id)!)
            const e = edges[0]
            if (e.type === 'circle' && !isRevolve(f.kind)) return cylinder(s.points[e.a], e.r!)
            const wire = new o.BRepBuilderAPI_MakeWire()
            for (const edge of edges) {
              if (edge.type === 'circle') {
                wire.Add(
                  new o.BRepBuilderAPI_MakeEdge(new o.gp_Circ(frame(s.points[edge.a]), edge.r!)).Edge(),
                )
                continue
              }
              if (edge.type === 'ellipse') {
                const origin = s.points[edge.a]
                const { major, minor, direction } = ellipseAxes(
                  origin,
                  s.points[edge.b!],
                  s.points[edge.via!],
                )
                const axes = new o.gp_Ax2(base(origin), dir(normal), dir(framePoint(basis, direction, 0)))
                wire.Add(new o.BRepBuilderAPI_MakeEdge(new o.gp_Elips(axes, major, minor)).Edge())
                continue
              }
              if (edge.type === 'spline') {
                const poles = new o.NCollection_Array1_gp_Pnt(1, 4)
                ;[edge.a, edge.via!, edge.control!, edge.b!].forEach((id, i) =>
                  poles.SetValue(i + 1, base(s.points[id])),
                )
                const segment = new o.BRepBuilderAPI_MakeEdge(new o.Geom_BezierCurve(poles))
                wire.Add(segment.Edge())
                if (!wire.IsDone()) throw Error(drawing.name + ' 无法连接样条')
                continue
              }
              const a = base(s.points[edge.a]),
                b = base(s.points[edge.b!])
              const segment =
                edge.type === 'arc'
                  ? new o.BRepBuilderAPI_MakeEdge(
                      new o.GC_MakeArcOfCircle(a, base(s.points[edge.via!]), b).Value(),
                    )
                  : new o.BRepBuilderAPI_MakeEdge(a, b)
              wire.Add(segment.Edge())
              if (!wire.IsDone()) throw Error(drawing.name + ' 无法连接轮廓')
            }
            const face = new o.BRepBuilderAPI_MakeFace(wire.Wire(), true)
            if (!face.IsDone()) throw Error(drawing.name + ' 无法建立平面')
            if (isRevolve(f.kind)) {
              const { a, dir: direction } = axisLine(s, f.axisId)
              const rotation = new o.gp_Ax1(base(a), dir(framePoint(basis, direction, 0)))
              const sweep = ((p.angle * Math.PI) / 180) * (f.reverse ? -1 : 1)
              return new o.BRepPrimAPI_MakeRevol(face.Face(), rotation, sweep, true).Shape()
            }
            return new o.BRepPrimAPI_MakePrism(
              face.Face(),
              vec(framePoint(basis, [0, 0], h)),
              false,
              true,
            ).Shape()
          })
          // Even-odd fill for disjoint outlines, holes and islands.
          tool = solids.reduce((a, b) => combine(combine(a, b, true), combine(b, a, true)))
        }
      }
      const clip = request.extrusions?.[f.id]?.clip
      if (clip) {
        const planar = new o.gp_Pln(point(scale(clip.n, clip.offset)), dir(clip.n))
        const surface = new o.BRepBuilderAPI_MakeFace(planar).Face()
        const side = new o.BRepPrimAPI_MakeHalfSpace(surface, point(scale(clip.n, clip.offset + 1))).Solid()
        const common = new o.BRepAlgoAPI_Common(tool, side, range)
        if (!common.IsDone() || !count(common.Shape())) throw Error(f.name + ' · 精确终止面裁切失败')
        tool = common.Shape()
      }
      tools.set(f.id, { solid: tool, negative })
      const importedCut = request.importedCuts?.[f.id]
      if (importedCut && importedCut.body !== id) throw Error('精确切除目标和预览实体不一致')
      const preview = importedCut ?? request.sweepCuts?.[f.id] ?? request.loftCuts?.[f.id]
      const beforeCut =
        (cavityVolume !== undefined || preview || f.kind === 'loftCut' || f.kind === 'sweepCut') && body
          ? volume(body)
          : undefined
      body = body ? combine(body, tool, negative) : negative ? undefined : tool
      if (body) {
        bodies.set(id, body)
        owners.set(f.id, id)
      }
      if (beforeCut !== undefined && body) {
        valid(body)
        if (f.spaceSweep?.cut && count(body) !== 1)
          throw Error(f.name + ' · 空间扫描切除的 STEP 结果必须为一个封闭实体')
        const remaining = volume(body)
        if (
          cavityVolume !== undefined &&
          (count(body) !== 1 ||
            Math.abs(beforeCut - remaining - cavityVolume) > Math.max(1e-6, cavityVolume * 1e-6))
        )
          throw Error(f.name + ' · 精确内腔体积或实体数异常')
        // A small bore disappearing inside a large part could pass the
        // whole-body tolerance. Compare the removed volume separately.
        if (
          preview &&
          Math.abs(beforeCut - remaining - preview.removed) > Math.max(1e-5, preview.removed * 0.003)
        )
          throw Error('精确切除量与预览差异超过 0.3%，已停止导出' +
            `（预览 ${preview.removed.toFixed(4)} mm³，重建 ${(beforeCut - remaining).toFixed(4)} mm³）`)
        if (!Number.isFinite(remaining) || remaining <= 1e-7 || remaining >= beforeCut - 1e-7)
          throw Error(f.name + ' 精确切除未产生有效实体')
        if (importedCut) machining.push({ feature: f.name, body: bodyLabel(id), removed: beforeCut - remaining })
      }
    }
    context?.('')
    if (!bodies.size) throw Error('工程中没有可导出的实体')
    if (request.bodyVolumes) {
      if (bodies.size !== request.bodyVolumes.length) throw Error('精确重建的独立实体数量不符')
      for (const expected of request.bodyVolumes) {
        const solid = bodies.get(expected.id)
        if (
          !solid ||
          count(solid) !== expected.solids ||
          Math.abs(volume(solid) - expected.volume) > Math.max(1e-5, expected.volume * 0.003)
        )
          throw Error('实体 ' + expected.id + ' 的精确几何与预览不符，已停止导出' +
            (solid ? `（预览 ${expected.solids} 实体、${expected.volume.toFixed(3)} mm³，重建 ${count(solid)} 实体、${volume(solid).toFixed(3)} mm³）` : ''))
      }
    }
    if (bodies.size === 1) body = bodies.values().next().value!
    else {
      const compound = new o.TopoDS_Compound()
      const builder = new o.TopoDS_Builder()
      builder.MakeCompound(compound)
      for (const solid of bodies.values()) builder.Add(compound, solid)
      body = compound
    }
    valid(body)
    expected = volume(body)
    expectedSolids = count(body)
    if (
      !Number.isFinite(expected) ||
      expected <= 0 ||
      expectedSolids !== request.solids ||
      Math.abs(expected - request.volume) > Math.max(1e-5, request.volume * 0.003)
    )
      throw Error('精确重建与工作台实体数量或体积不符，已停止导出')
    if (shapeOnly) return body
    if (request.inspect) inspected = body
    else {
      expectedPieces = pieceMetrics(body)
      file = write(body, path)
    }
  } else o.FS.writeFile(path, new Uint8Array(request.file))
  const shape = inspected ?? read(path)
  valid(shape)
  const solids = count(shape)
  const mass = solids ? volume(shape) : 0
  if ((!solids && !('file' in request && request.allowOpen)) || !Number.isFinite(mass) || (solids && mass <= 0))
    throw Error('文件中没有可用的封闭实体')
  if (
    expected !== undefined &&
    (Math.abs(expected - mass) > Math.max(1e-6, expected * 1e-7) || solids !== expectedSolids)
  )
    throw Error('STEP 回读校验失败')
  if (expectedPieces) {
    const readback = pieceMetrics(shape)
    for (const piece of expectedPieces) {
      const match = readback.findIndex((item) =>
        Math.abs(item.volume - piece.volume) <= Math.max(1e-6, piece.volume * 1e-7) &&
        item.bounds.every((row, i) => row.every((value, j) => Math.abs(value - piece.bounds[i][j]) <= 0.0001)),
      )
      if (match < 0) throw Error('STEP 回读的独立实体体积、尺寸或摆放不一致')
      readback.splice(match, 1)
    }
  }
  const [min, max] = bounds(shape)
  const drawing = 'part' in request && request.drawing
    ? drawingGeometry(o, shape, min, max, request.drawing.section)
    : undefined
  if (drawing) return {
    drawing, faces: [], size: max.map((v, i) => v - min[i]),
    mesh: { area: 0, volume: mass, solids, pos: new Float32Array(), index: new Uint32Array(), ids: new Int32Array() },
  }
  let properties: StepResult['mass']
  if ('part' in request && request.inspect && !request.drawing) {
    const center = props.CentreOfMass()
    const density = materials[request.part.material].density / 1000
    const moment = (d: V) => {
      const direction = dir(d)
      const axis = new o.gp_Ax1(center, direction)
      const value = props.MomentOfInertia(axis) * density
      axis.delete()
      direction.delete()
      return value
    }
    const diagonal = [moment([1, 0, 0]), moment([0, 1, 0]), moment([0, 0, 1])]
    const mixed = (a: number, b: number) => {
      const d: V = [0, 0, 0]
      d[a] = d[b] = Math.SQRT1_2
      return moment(d) - (diagonal[a] + diagonal[b]) / 2
    }
    const xy = mixed(0, 1), xz = mixed(0, 2), yz = mixed(1, 2)
    properties = {
      grams: mass * density, center: xyz(center),
      inertia: [[diagonal[0], xy, xz], [xy, diagonal[1], yz], [xz, yz, diagonal[2]]],
    }
    center.delete()
  }
  const span = Math.max(...max.map((v, i) => v - min[i]))
  // Preserve the STEP coordinate frame when bringing geometry into a part.
  const center = 'file' in request ? [0, 0, 0] : min.map((v, i) => (v + max[i]) / 2)
  const mesh = new o.BRepMesh_IncrementalMesh(shape, Math.max(0.0001, span / 4000), false, 0.1, false)
  if (!mesh.IsDone()) throw Error('STEP 显示网格生成失败')
  const explorer = new o.TopExp_Explorer(shape, o.TopAbs_ShapeEnum.TopAbs_FACE)
  const index: number[] = [],
    pos: number[] = [],
    ids: number[] = [],
    faces: StepResult['faces'] = []
  let area = 0
  for (; explorer.More(); explorer.Next()) {
    const face = o.TopoDS.Face(explorer.Current())
    selections?.push(face)
    const loc = new o.TopLoc_Location()
    const tri = o.BRep_Tool.Triangulation(face, loc, 0),
      tr = loc.Transformation()
    const flipped = face.Orientation() === o.TopAbs_Orientation.TopAbs_REVERSED
    const first = pos.length / 3 - 1
    if (ids.length + tri.NbTriangles() > 200000 || faces.length >= 5000) throw Error('超出本地预览上限')
    const adaptor = new o.BRepAdaptor_Surface(face, true)
    const type = adaptor.GetType()
    const kind =
      type === o.GeomAbs_SurfaceType.GeomAbs_Plane
        ? '平面'
        : type === o.GeomAbs_SurfaceType.GeomAbs_Cylinder
          ? '圆柱面'
          : type === o.GeomAbs_SurfaceType.GeomAbs_Torus
            ? '圆环面'
            : type === o.GeomAbs_SurfaceType.GeomAbs_Cone
              ? '圆锥面'
              : '曲面'
    o.BRepGProp.SurfaceProperties(face, props, false, false)
    area += props.Mass()
    faces.push({
      kind,
      area: props.Mass(),
      radius: kind === '圆柱面' ? adaptor.Cylinder().Radius() : undefined,
    })
    for (let i = 1; i <= tri.NbNodes(); i++) {
      const p = tri.Node(i)
      p.Transform(tr)
      pos.push(p.X() - center[0], p.Z() - center[2], center[1] - p.Y())
      p.delete()
    }
    for (let i = 1; i <= tri.NbTriangles(); i++) {
      const t = tri.Triangle(i)
      index.push(first + t.Value(1), first + t.Value(flipped ? 3 : 2), first + t.Value(flipped ? 2 : 3))
      ids.push(faces.length)
      t.delete()
    }
  }
  if (!ids.length || !pos.every(Number.isFinite)) throw Error('STEP 显示数据无效')
  const triangles = new Uint32Array(index)
  let imported
  let importedBodies: StepResult['importedBodies']
  let importIssue: string | undefined
  if ('file' in request && !request.previewOnly && solids === 1) {
    const vertices = new Float32Array(pos.length)
    for (let i = 0; i < pos.length; i += 3) {
      vertices[i] = pos[i]
      vertices[i + 1] = -pos[i + 2]
      vertices[i + 2] = pos[i + 1]
    }
    imported = packStep(request.file, vertices, triangles, mass, faces.length)
  }
  if ('file' in request && !request.previewOnly && solids > 1) {
    if (solids > 16) importIssue = '本地再加工最多支持 16 个独立实体'
    else {
      try {
        const pieces = new o.TopExp_Explorer(shape, o.TopAbs_ShapeEnum.TopAbs_SOLID)
        const result = []
        let bytes = 0
        for (; pieces.More(); pieces.Next()) {
          const solid = pieces.Current()
          const name = '/component-' + result.length + '.step'
          const source = write(solid, name)
          o.FS.unlink(name)
          bytes += source.length
          if (source.length > 20 * 1024 * 1024 || bytes > 32 * 1024 * 1024)
            throw Error('分离后的精确实体数据超出再加工上限')
          const { imported } = exchange(o, { file: source.buffer })
          if (!imported || Math.abs(imported.volume - volume(solid)) > Math.max(1e-6, imported.volume * 1e-7))
            throw Error('独立实体分离后体积校验失败')
          result.push(imported)
        }
        importedBodies = result
      } catch (e) {
        importIssue = e instanceof Error ? e.message : '无法分离精确实体'
      }
    }
  }
  return {
    mass: properties,
    imported,
    importedBodies,
    importIssue,
    machining,
    file,
    size: max.map((v, i) => v - min[i]),
    faces,
    mesh: {
      volume: mass,
      area,
      solids,
      pos: new Float32Array(pos),
      index: triangles,
      ids: new Int32Array(ids),
    },
  }
}
function assemblyProjection(o: OC, { parts, placements, section }: AssemblyDrawingRequest['assemblyDrawing']) {
  const compound = new o.TopoDS_Compound()
  const builder = new o.TopoDS_Builder()
  builder.MakeCompound(compound)
  const solids = parts.map(({ name, job }) => {
    let feature = ''
    try {
      return exchange(o, job, undefined, (label) => { feature = label }, true)
    } catch (e) {
      throw Error([name, feature, e instanceof Error ? e.message : '精确重建失败'].filter(Boolean).join(' · '))
    }
  })
  for (const { part, position: [x, y, z], rotation } of placements) {
    const [u, v, w] = axes.map((axis) => rotate(rotation, axis))
    const transform = new o.gp_Trsf()
    transform.SetValues(u[0], v[0], w[0], x, u[1], v[1], w[1], y, u[2], v[2], w[2], z)
    const location = new o.TopLoc_Location(transform)
    const placed = solids[part].Moved(location)
    builder.Add(compound, placed)
    placed.delete()
    location.delete()
    transform.delete()
  }
  const [min, max] = shapeBounds(o, compound)
  return drawingGeometry(o, compound, min, max, section)
}
self.onmessage = async ({ data }: { data: StepRequest | AssemblyDrawingRequest | { measure: [number, number]; id: number } }) => {
  if ('measure' in data) {
    try {
      const [a, b] = data.measure.map((id) => session?.faces[id - 1])
      if (!session || !a || !b || a === b) throw Error('请选择两个不同的实体面')
      self.postMessage({ id: data.id, measurement: measure(session.oc, a, b) })
    } catch (e) {
      self.postMessage({ id: data.id, measurementError: e instanceof Error ? e.message : '精确测量失败' })
    }
    return
  }
  let activeFeature = ''
  try {
    const oc = await init({ locateFile: () => wasm, print: () => {}, printErr: () => {} })
    if ('assemblyDrawing' in data) {
      self.postMessage({ drawing: assemblyProjection(oc, data.assemblyDrawing) })
      return
    }
    const faces = 'part' in data && data.inspect && !data.drawing ? [] as Face[] : undefined
    const result = exchange(oc, data, faces, (label) => { activeFeature = label })
    if (faces) session = { oc, faces }
    const { pos, index, ids } = result.mesh
    self.postMessage(result, {
      transfer: [pos.buffer, index.buffer, ids.buffer, ...(result.file ? [result.file.buffer] : [])],
    })
  } catch (e) {
    const reason = e instanceof Error ? e.message : 'OpenCascade 无法处理该模型，请检查轮廓与实体。'
    self.postMessage({
      error: activeFeature ? activeFeature + ' · ' + reason : reason,
    })
  }
}
