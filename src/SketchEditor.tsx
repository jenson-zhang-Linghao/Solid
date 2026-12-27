import { ui } from './i18n'
import { sweepPath } from './sweep'
import { at, tau } from './sweepGeometry'
import { ProjectionDialog } from './ProjectionDialog'
import { useState, useRef, useMemo, useEffect, useLayoutEffect, type PointerEvent } from 'react'
import {
  Check,
  X,
  Undo2,
  Redo2,
  MousePointer2,
  Slash,
  RectangleHorizontal,
  Circle,
  Pill,
  Radius,
  Scan,
  Move,
  ZoomIn,
  ZoomOut,
  Trash2,
  Ruler,
  Magnet,
  Grid2x2,
  Axis3d,
  Box,
  SquareDashed,
  SquareDot,
  LockKeyhole,
  PenLine,
  ChevronRight,
  ScanLine,
  Eye,
  EyeOff,
} from 'lucide-react'
import {
  blankSketch,
  arcData,
  contours,
  drawCurve,
  removeCurve,
  degrees,
  dist,
  isDimension,
  mid,
  polyline,
  relationNames,
  curveRelations,
  isCurveRule,
  SketchConflict,
  round,
  solve,
  type Pt,
  type Tool,
  type Rule,
  type Curve,
} from './sketch'
import { offsetContour, sketchCorner, trimOrExtend } from './sketchEditing'
import type { Frame } from './frame'
import { edgeName, edgeKey } from './finishing'
import {
  outerProjection,
  resolveProjection,
  projectReference,
  copyProjection,
  sourceOptions,
  type Projected,
  type Reference,
} from './projection'
import { faceBasis, surfaceKey } from './topology'
import { planes, placement, type Feature, type FaceRef } from './project'
import logo from '../solid.svg'
import './sketch.css'

const tools = [
  ['select', '选择', MousePointer2],
  ['line', '直线', Slash],
  ['rect', '矩形', RectangleHorizontal],
  ['centerRect', '中心矩形', SquareDot],
  ['disk', '圆', Circle],
  ['arc', '三点圆弧', Radius],
  ['ellipse', '椭圆', Circle],
  ['spline', '三次样条', PenLine],
  ['slot', '直槽口', Pill],
  ['dimension', '智能尺寸', Ruler],
] as const
type EditorTool = Tool | 'project'
const hints: Record<EditorTool, string> = {
  project: '点击高亮边线创建投影，Esc 结束',
  select: '选择图元或拖动端点，按住 Shift 多选',
  line: '点击起点与终点，连续点击可绘制折线，Esc 结束',
  rect: '指定矩形的两个对角点',
  centerRect: '指定中心和角点，捕捉原点可保持居中',
  disk: '指定圆心和圆周上的点',
  slot: '依次选择两端圆心，再指定槽端半径',
  arc: '依次指定起点、终点和弧上点',
  ellipse: '依次指定中心、第一半轴端点和第二半轴的宽度',
  spline: '依次指定起点、终点、起点控制点和终点控制点',
  dimension: '选择一条线、圆、圆弧，或依次选择两个点',
}
type Props = {
  sweepCutGuide?: boolean
  loftGuide?: { first?: Feature; insert?: boolean; cut?: boolean }
  attachedSweep?: Feature
  partName: string
  initial: Feature
  initialTool: Tool
  supports: Feature[]
  faces: { key: string; face: FaceRef; plane: number; name: string; offset: number; basis?: Frame }[]
  reference?: Reference
  canCut: boolean
  existing: boolean
  onClose: () => void
  onSave: (f: Feature, action?: 'profileBoss' | 'profileCut' | 'sweep' | 'sweepCut') => string
}
type Edit = { rule: Rule; index: number; diameter: boolean }
const sameRule = (a: Rule, b: Rule) =>
  a.kind === b.kind && ((a.a === b.a && a.b === b.b) || (isCurveRule(a.kind) && a.a === b.b && a.b === b.a))
const fmt = (v: number) => String(+v.toFixed(3))
const curveNames = { line: '直线', arc: '圆弧', circle: '圆', ellipse: '椭圆', spline: '三次样条' }
const geometryNames = {
  trim: '修剪',
  extend: '延伸',
  offset: '等距偏移',
  fillet: '草图圆角',
  bevel: '草图倒角',
}
export function SketchEditor({
  sweepCutGuide,
  loftGuide,
  attachedSweep,
  partName,
  initial,
  initialTool,
  supports,
  faces,
  reference,
  canCut,
  existing,
  onClose,
  onSave,
}: Props) {
  const [reselect, reselectEdge] = useState<number>()
  const [linked, link] = useState(false)
  const [feature, setFeature] = useState(initial)
  const s = feature.sketch!
  const first = loftGuide?.first
  const outline =
    first && first.planeId === feature.planeId && first.p.plane === feature.p.plane ? first.sketch : undefined
  const [past, history] = useState<Feature[]>([]),
    [future, forward] = useState<Feature[]>([])
  const [tool, choose] = useState<EditorTool>(initialTool),
    [pending, start] = useState<Pt[]>([])
  const [selection, select] = useState<number[]>([]),
    [error, warn] = useState(''),
    [editor, edit] = useState<Edit>()
  const [cursor, setCursor] = useState<Pt>([0, 0]),
    [snapLabel, setSnapLabel] = useState('')
  const [grid, showGrid] = useState(true),
    [snap, enableSnap] = useState(true),
    [construction, construct] = useState(false),
    [ghost, showGhost] = useState(true)
  const [pan, panMode] = useState(false)
  const [size, resize] = useState([900, 600]),
    [zoom, magnify] = useState(1),
    [shift, move] = useState<Pt>([0, 0])
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<
    { pt: Pt; start: Pt; id?: number; old: Feature; pan?: Pt; draw: boolean; moved: boolean } | undefined
  >(undefined)
  const parentPlane = supports.find((f) => f.id === feature.planeId)
  const { plane, basis: base } = useMemo(() => placement(feature, supports), [feature.p, parentPlane])
  const support = feature.face && faces.find((f) => f.key === surfaceKey(feature.face!, plane))
  const basis = (support && faceBasis(support.basis, support.face, feature.face)) || base
  const [w, h] = size,
    scale = Math.min(w / 170, h / 112) * zoom
  const ox = w / 2 + shift[0],
    oy = h / 2 + shift[1]
  const xy = ([x, y]: Pt): Pt => [ox + x * scale, oy - y * scale]
  const local = ([x, y]: Pt): Pt => [(x - ox) / scale, (oy - y) / scale]
  const location = (e: PointerEvent): Pt => {
    const r = svg.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  const chosen = selection.map((id) => s.curves.find((e) => e.id === id)).filter((c) => c !== undefined)
  const selected = chosen[0]
  const pairKinds = selection.length === 2 && chosen.length === 2 ? curveRelations(chosen[0], chosen[1]) : []
  const [highlight, showRelation] = useState<Rule>()
  const relevant = new Set([...selection, ...chosen.flatMap((c) => [c.a, c.b, c.via, c.control])])
  const [conflicts, setConflicts] = useState<number[]>([])
  const [geometryTool, setGeometryTool] = useState<keyof typeof geometryNames>()
  const [geometryValue, setGeometryValue] = useState('2')
  const [geometryEnd, setGeometryEnd] = useState<'a' | 'b'>('b')
  const picks = selection.filter((id) => s.points[id] !== undefined)
  const pair =
    selection.length === 2 && picks.length === 2
      ? picks
      : selection.length === 1 && selected?.type === 'line'
        ? [selected.a, selected.b!]
        : []
  const centers = selection
    .map((id) => s.curves.find((c) => c.id === id && c.type === 'circle')?.a)
    .filter((id): id is number => !!id)
  const { loops, error: issue, bad } = useMemo(() => contours(s), [s])
  const [showPath, togglePath] = useState(true)
  const swept = useMemo(() => {
    if (!attachedSweep) return
    try {
      const path = sweepPath(s, attachedSweep.p)
      const route = path.parts.flatMap((seg) => {
        const n = seg.arc ? Math.max(2, Math.ceil((Math.abs(seg.arc.sweep) * 128) / tau)) : 1
        return Array.from({ length: n }, (_, i) => at(seg, i / n))
      })
      if (!path.closed) route.push(path.parts.at(-1)!.b)
      return { path, route }
    } catch (e) {
      return { error: e instanceof Error ? e.message : '无法预览扫描' }
    }
  }, [s, attachedSweep])
  const freedom = useMemo(() => degrees(s), [s])
  const curves = useMemo(() => s.curves.map((e) => ({ e, pts: polyline(s, e) })), [s])
  const { path: refLines, edges: projected } = useMemo(
    () => (reference ? projectReference(reference, basis, feature.face, plane) : { path: '', edges: [] }),
    [reference, basis, feature.face, plane],
  )
  const outer = feature.face ? outerProjection(projected) : []
  const holeSources = useMemo(
    () => (reference ? [...sourceOptions(reference, basis).values()].filter((e) => e.source.hole) : []),
    [reference, basis],
  )
  function projectEdge(edge: Projected) {
    try {
      const sketch = copyProjection(s, edge, construction, linked)
      recordSupport({ ...feature, sketch })
      select([sketch.curves.at(-1)!.id])
    } catch (e) {
      fail(e)
    }
  }
  function projectOuter() {
    try {
      const sketch = outer.reduce((current, edge) => copyProjection(current, edge, construction, linked), s)
      recordSupport({ ...feature, sketch })
      select([])
    } catch (e) {
      fail(e)
    }
  }
  function fit() {
    const pts = curves.flatMap((e) => e.pts)
    if (!pts.length || tool === 'project')
      for (const edge of projected) {
        if (edge.type === 'circle') {
          const [u, v] = edge.a
          pts.push([u - edge.r, v - edge.r], [u + edge.r, v + edge.r])
        } else pts.push(edge.a, edge.b)
      }
    if (!pts.length) {
      magnify(1)
      move([0, 0])
      return
    }
    const xs = pts.map((p) => p[0]),
      ys = pts.map((p) => p[1])
    const a = Math.min(...xs),
      b = Math.max(...xs),
      c = Math.min(...ys),
      d = Math.max(...ys)
    const k = Math.min((w * 0.68) / (b - a), (h * 0.62) / (d - c), 100)
    magnify((k * zoom) / scale)
    move([(-(a + b) * k) / 2, ((c + d) * k) / 2])
  }
  useLayoutEffect(() => {
    const el = svg.current!
    resize([el.clientWidth, el.clientHeight])
    const ro = new ResizeObserver(() => resize([el.clientWidth, el.clientHeight]))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (existing) fit()
  }, [size[0], size[1]])
  function zoomBy(by: number, pt: Pt = [w / 2, h / 2]) {
    const z = Math.max(0.05, Math.min(80, zoom * by))
    move([pt[0] - w / 2 - ((pt[0] - ox) * z) / zoom, pt[1] - h / 2 - ((pt[1] - oy) * z) / zoom])
    magnify(z)
  }
  function reset(next: EditorTool = 'select') {
    choose(next)
    start([])
    select([])
    edit(undefined)
    warn('')
    setSnapLabel('')
    panMode(false)
    drag.current = undefined
  }
  function record(f: Feature, old = feature) {
    history((p) => [...p.slice(-69), old])
    forward([])
    setFeature(f)
    setConflicts([])
    warn('')
  }
  function recordSupport(next: Feature) {
    const sketch = next.sketch!
    if (sketch.curves.some((c) => c.sourceEdge)) {
      if (!reference?.bounds || !reference.selectable) throw Error('缺少投影源实体')
      const nextSupport = next.face && faces.find((f) => f.key === surfaceKey(next.face!, next.p.plane))
      next = {
        ...next,
        sketch: resolveProjection(
          sketch,
          (nextSupport && faceBasis(nextSupport.basis, nextSupport.face, next.face)) ||
            placement(next, supports).basis,
          reference.bounds,
          reference.selectable,
        ),
      }
    }
    record(next)
  }
  function undo(redo = false) {
    const f = redo ? future[0] : past.at(-1)
    if (!f) return
    history(redo ? [...past, feature] : past.slice(0, -1))
    forward(redo ? future.slice(1) : [feature, ...future])
    setFeature(f)
    reset()
  }
  function fail(e: unknown) {
    setConflicts(e instanceof SketchConflict ? e.rules.filter((i) => i < s.rules.length) : [])
    warn(e instanceof Error ? e.message : '无法应用此操作')
  }
  function apply(rule: Rule, index = -1) {
    try {
      const changed = structuredClone(s)
      if (index < 0) {
        if (s.rules.some((r) => sameRule(r, rule))) throw Error('该约束已存在')
        changed.rules.push(rule)
      } else changed.rules[index] = rule
      const next = solve(changed)
      if (index < 0 && degrees(next) === freedom) throw Error('草图过定义，这条关系已由其他尺寸或约束确定')
      record({ ...feature, sketch: next })
      setConflicts([])
      edit(undefined)
      select([])
    } catch (e) {
      fail(e)
    }
  }
  function dim(rule: Rule, diameter = false) {
    const i = s.rules.findIndex((r) => sameRule(r, rule))
    edit({ rule: i === -1 ? rule : s.rules[i], index: i, diameter })
    warn('')
  }
  function dimensionFor(c: Curve) {
    if (c.type === 'line') dim({ kind: 'length', a: c.a, b: c.b, value: dist(s.points[c.a], s.points[c.b!]) })
    else if (c.type === 'arc' || c.type === 'circle')
      dim(
        { kind: 'radius', a: c.id, value: c.r ?? arcData(s.points[c.a], s.points[c.b!], s.points[c.via!]).r },
        c.type === 'circle',
      )
    else warn('请选择椭圆轴或样条控制点，使用点坐标或两点距离约束')
  }
  function geometryEdit() {
    try {
      if (!selected || !geometryTool) return
      const size = Number(geometryValue)
      const sketch =
        geometryTool === 'offset'
          ? offsetContour(s, selected.id, size)
          : geometryTool === 'fillet' || geometryTool === 'bevel'
            ? sketchCorner(s, selected, chosen[1], size, geometryTool === 'fillet')
            : trimOrExtend(s, selected, chosen[1], geometryEnd, geometryTool === 'extend')
      record({ ...feature, sketch })
      setGeometryTool(undefined)
      select([])
    } catch (e) {
      fail(e)
    }
  }
  function pointDimension(kind: 'dx' | 'dy' | 'length', ids = pair) {
    const [a, b] = ids,
      p = s.points[a],
      q = s.points[b]
    dim({
      kind,
      a,
      b,
      value: kind === 'length' ? dist(p, q) : q[kind === 'dx' ? 0 : 1] - p[kind === 'dx' ? 0 : 1],
    })
  }
  function remove() {
    let next = s
    for (const c of s.curves)
      if (selection.includes(c.id) || [c.a, c.b, c.via, c.control].some((id) => id && picks.includes(id)))
        next = removeCurve(next, c.id)
    if (next !== s) record({ ...feature, sketch: next })
    reset()
  }
  function finish(action?: 'profileBoss' | 'profileCut' | 'sweep' | 'sweepCut') {
    if (!s.curves.length) {
      warn('请至少绘制一个图元')
      return
    }
    if ((action === 'sweep' || action === 'sweepCut') && !s.curves.some((c) => !c.construction)) {
      warn('请先绘制路径实线')
      return
    }
    if (action && action !== 'sweep' && action !== 'sweepCut' && issue) {
      warn(issue)
      return
    }
    const msg = onSave(feature, action)
    if (msg) warn(msg)
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (editor) {
          edit(undefined)
          warn('')
        } else if (pending.length) start([])
        else reset()
        return
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || editor) return
      const k = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) {
        e.preventDefault()
        undo(e.shiftKey || k === 'y')
        return
      }
      if (k === 'delete' || k === 'backspace') {
        e.preventDefault()
        remove()
      }
      if (k === 'f') fit()
      if (k === 'l') reset('line')
      if (k === 'd') reset('dimension')
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function snapped(screen: Pt, skip?: number): [Pt, string] {
    const p = local(screen)
    if (snap) {
      const candidates: [Pt, string][] = [[[0, 0], '原点']]
      for (const [key, pos] of Object.entries(s.points))
        if (+key !== skip)
          candidates.push([pos, s.curves.some((c) => c.type === 'circle' && c.a === +key) ? '圆心' : '端点'])
      for (const c of s.curves)
        if (c.type === 'line' && c.a !== skip && c.b !== skip)
          candidates.push([mid(s.points[c.a], s.points[c.b!]), '中点'])
      for (const match of candidates) if (dist(xy(match[0]), screen) < 8) return match
      const a = pending.at(-1)
      if ((tool === 'line' || (tool === 'slot' && pending.length === 1)) && a) {
        if (Math.abs(p[0] - a[0]) * scale < 5) return [[a[0], round(p[1])], '垂直']
        if (Math.abs(p[1] - a[1]) * scale < 5) return [[round(p[0]), a[1]], '水平']
      }
      if (grid) {
        const q: Pt = [Math.round(p[0] / step) * step, Math.round(p[1] / step) * step]
        if (dist(screen, xy(q)) < 6) return [q, '网格']
      }
    }
    return [[round(p[0]), round(p[1])], '']
  }
  function draw(points: Pt[]) {
    if (tool === 'project') return
    if (
      points.length <
      (tool === 'spline' ? 4 : tool === 'arc' || tool === 'slot' || tool === 'ellipse' ? 3 : 2)
    ) {
      if (tool === 'slot' && points.length === 2 && dist(points[0], points[1]) < 0.001) {
        warn('两端圆心不能重合')
        return
      }
      warn('')
      start(points)
      return
    }
    try {
      const sketch = drawCurve(s, tool, points, construction)
      record({ ...feature, sketch })
      start(tool === 'line' && contours(sketch).error ? [points[1]] : [])
    } catch (e) {
      fail(e)
      start([])
    }
  }
  function down(e: PointerEvent<SVGSVGElement>) {
    if (editor) return
    const pt = location(e)
    if (e.button === 2) {
      reset()
      return
    }
    const [point] = snapped(pt)
    e.currentTarget.setPointerCapture(e.pointerId)
    const id = Number((e.target as SVGElement).dataset.id)
    const panning = e.button === 1 || pan
    if (tool === 'project' && !panning) {
      const edge = projected[Number((e.target as SVGElement).dataset.project)]
      if (!edge) {
        warn('请选择高亮的直边、圆弧或圆边')
        return
      }
      projectEdge(edge)
      return
    }
    const drawing = tool !== 'select' && tool !== 'dimension' && tool !== 'project'
    drag.current = {
      pt,
      start: point,
      old: feature,
      pan: panning ? shift : undefined,
      id: !panning && !drawing && tool === 'select' && s.points[id] ? id : undefined,
      draw: drawing,
      moved: false,
    }
    if (panning || drawing) return
    if (!id) {
      select([])
      warn('')
      return
    }
    warn('')
    const curve = s.curves.find((c) => c.id === id)
    if (tool === 'dimension') {
      if (curve) dimensionFor(curve)
      else if (picks.length === 1 && picks[0] !== id) pointDimension('length', [picks[0], id])
      else select([id])
    } else
      select(
        e.shiftKey ? (selection.includes(id) ? selection.filter((v) => v !== id) : [...selection, id]) : [id],
      )
  }
  function pointerMove(e: PointerEvent<SVGSVGElement>) {
    const pt = location(e),
      d = drag.current
    const [p, label] = snapped(pt, d?.id)
    setCursor(p)
    setSnapLabel(label)
    if (!d || (dist(d.pt, pt) < 3 && !d.moved)) return
    d.moved = true
    if (d.pan) {
      move([d.pan[0] + pt[0] - d.pt[0], d.pan[1] + pt[1] - d.pt[1]])
      return
    }
    if (d.id) {
      try {
        setFeature({ ...d.old, sketch: solve(d.old.sketch!, { id: d.id, to: p }) })
        warn('')
      } catch (err) {
        fail(err)
      }
    } else if (d.draw && !pending.length) start([d.start])
  }
  function up(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current
    drag.current = undefined
    if (!d || d.pan) return
    if (d.id && d.moved && feature !== d.old) record(feature, d.old)
    if (d.draw) draw([...(pending.length ? pending : d.moved ? [d.start] : []), snapped(location(e))[0]])
  }
  let preview: Pt[] = []
  if (pending.length) {
    const a = pending[0],
      b = cursor
    if (tool === 'rect' || tool === 'centerRect') {
      const p: Pt = tool === 'centerRect' ? [2 * a[0] - b[0], 2 * a[1] - b[1]] : a
      preview = [p, [b[0], p[1]], b, [p[0], b[1]], p]
    } else if (
      ((tool === 'arc' || tool === 'ellipse') && pending.length === 2) ||
      (tool === 'spline' && pending.length === 3)
    ) {
      try {
        const temp = drawCurve(blankSketch(), tool, [...pending, b])
        preview = polyline(temp, temp.curves[0])
      } catch {
        preview = [...pending, b]
      }
    } else preview = [a, b]
  }
  const step = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200].find((v) => v * scale >= 17) ?? 500
  const unit = step * scale
  function dimensionLabel(r: Rule, i: number) {
    if (!isDimension(r)) return null
    const radial = r.kind === 'radius',
      c = radial ? s.curves.find((c) => c.id === r.a) : undefined
    const diameter = c?.type === 'circle'
    const text =
      (diameter ? 'Ø ' : radial ? 'R ' : r.kind === 'x' ? 'X ' : r.kind === 'y' ? 'Y ' : '') +
      fmt(r.value! * (diameter ? 2 : 1)) +
      (r.kind === 'angle' ? '°' : '')
    let a: Pt,
      b: Pt,
      path = '',
      label: Pt
    if (r.kind === 'angle') {
      const b = s.curves.find((curve) => curve.id === r.b)!
      a = xy(mid(s.points[b.a], s.points[b.b!]))
      label = [a[0] + 22, a[1] - 24]
      path = 'M' + a + ' L' + label
    } else if (c) {
      const o =
        c.type === 'circle' ? s.points[c.a] : arcData(s.points[c.a], s.points[c.b!], s.points[c.via!]).o
      a = xy(o)
      const shift = r.value! * scale * 0.707
      const dx = o[0] < 0 ? -1 : 1
      const dy =
        c.type === 'circle' && s.curves.some((e) => e.type === 'circle' && e.a === c.a && e.id !== c.id)
          ? 1
          : -1
      b = [a[0] + dx * shift, a[1] + dy * shift]
      label = [b[0] + 35 * dx, b[1] + 19 * dy]
      path = 'M' + a + ' L' + b + ' l' + 19 * dx + ' ' + 19 * dy + ' H' + label[0]
    } else if (r.b) {
      a = xy(s.points[r.a])
      b = xy(s.points[r.b])
      const horiz = r.kind === 'dx' || (r.kind === 'length' && Math.abs(b[1] - a[1]) < 0.01)
      const vert = r.kind === 'dy' || (r.kind === 'length' && Math.abs(b[0] - a[0]) < 0.01)
      const x = Math.max(a[0], b[0]) + 32,
        y = Math.abs(a[1] - b[1]) < 0.01 && a[1] > oy ? Math.max(a[1], b[1]) + 32 : Math.min(a[1], b[1]) - 32
      const p: Pt = horiz ? [a[0], y] : vert ? [x, a[1]] : a,
        q: Pt = horiz ? [b[0], y] : vert ? [x, b[1]] : b
      path =
        'M' +
        a +
        ' L' +
        p +
        ' L' +
        q +
        ' L' +
        b +
        ' M' +
        p +
        ' l-4 5 m4 -5 l4 -5 M' +
        q +
        ' l-4 5 m4 -5 l4 -5'
      label = mid(p, q)
    } else {
      a = xy(s.points[r.a])
      label = [a[0] - 35, a[1] + (r.kind === 'x' ? 20 : 42)]
      path = 'M' + a + ' L' + label
    }
    const width = text.length * 7 + 17
    return (
      <g
        key={i}
        className="sk-dim"
        onPointerDown={(e) => {
          e.stopPropagation()
          edit({ rule: r, index: i, diameter })
        }}
      >
        <path d={path} stroke="#516788" fill="none" />
        <rect x={label[0] - width / 2} y={label[1] - 10} width={width} height={20} rx="4" />
        <text x={label[0]} y={label[1] + 4} textAnchor="middle">
          {ui(text)}
        </text>
      </g>
    )
  }
  const pairButtons = pair.length === 2 && (
    <div className="sk-chips">
      {(['length', 'dx', 'dy'] as const).map((k) => (
        <button key={k} onClick={() => pointDimension(k)}>
          {ui(relationNames[k])}
        </button>
      ))}
      {(['horizontal', 'vertical', 'coincident', 'symmetric', 'mirror'] as const).map((k) => (
        <button key={k} onClick={() => apply({ kind: k, a: pair[0], b: pair[1] })}>
          {ui(relationNames[k])}
        </button>
      ))}
    </div>
  )
  return (
    <div className="sk-editor">
      {reselect && reference && (
        <ProjectionDialog
          feature={feature}
          reference={reference}
          basis={basis}
          initialId={reselect}
          onCancel={() => reselectEdge(undefined)}
          onApply={(next) => {
            record(next)
            reset()
            reselectEdge(undefined)
            select([reselect])
          }}
        />
      )}
      <header>
        <div className="brand">
          <img src={logo} alt="" />
          Solid
        </div>
        <i />
        <button title={ui('撤销草图操作')} disabled={!past.length} onClick={() => undo()}>
          <Undo2 />
        </button>
        <button title={ui('重做草图操作')} disabled={!future.length} onClick={() => undo(true)}>
          <Redo2 />
        </button>
        <div className="doc">
          <span>{ui(partName)}</span>
          <ChevronRight size={15} />
          <PenLine size={16} color="#226bf6" />
          <b>{ui(feature.name)}</b>
        </div>
        <div className="grow" />
        <button className="sk-cancel" onClick={onClose}>
          {ui('取消')}
        </button>
        <button className="primary" onClick={() => finish(sweepCutGuide ? 'sweepCut' : undefined)}>
          <Check size={16} />
          {ui(sweepCutGuide
            ? '预览切除'
            : loftGuide?.insert
              ? '加入放样'
              : loftGuide
                ? first
                  ? loftGuide.cut
                    ? '预览切除'
                    : '预览放样'
                  : '下一截面'
                : '完成草图')}
        </button>
      </header>
      <div className="ribbon sk-ribbon">
        <div className="group">
          {tools.map(([id, title, I]) => (
            <button key={id} className={tool === id && !pan ? 'active' : ''} onClick={() => reset(id)}>
              <span className="glyph">
                <I size={23} />
              </span>
              {ui(title)}
            </button>
          ))}
        </div>
        <div className="group">
          <button
            className={tool === 'project' && !pan ? 'active' : ''}
            disabled={!projected.length}
            title={ui(projected.length ? '投影模型边线' : '当前平面没有可投影的边线')}
            onClick={() => {
              reset(tool === 'project' ? 'select' : 'project')
              showGhost(true)
            }}
          >
            <span className="glyph">
              <ScanLine size={23} />
            </span>
            {ui('投影边线')}
          </button>
          <button
            className={construction ? 'active' : ''}
            onClick={() => construct(!construction)}
            title={ui('后续绘制为构造几何')}
          >
            <span className="glyph">
              <SquareDashed size={23} />
            </span>
            {ui('构造线')}
          </button>
          <button disabled={!selection.length} onClick={remove}>
            <span className="glyph">
              <Trash2 size={21} />
            </span>
            {ui('删除')}
          </button>
        </div>
        <div className="group">
          <button className={snap ? 'active' : ''} onClick={() => enableSnap(!snap)}>
            <span className="glyph">
              <Magnet size={22} />
            </span>
            {ui('自动捕捉')}
          </button>
          <button className={grid ? 'active' : ''} onClick={() => showGrid(!grid)}>
            <span className="glyph">
              <Grid2x2 size={22} />
            </span>
            {ui('网格')}
          </button>
        </div>
      </div>
      <div className="workspace">
        <aside>
          <div className="side-title">
            <strong>{ui('草图属性')}</strong>
            <span className="grow" />
            <span className={'sk-flag ' + (!freedom && s.curves.length ? 'defined' : '')}>
              {ui(s.curves.length ? (freedom ? '欠定义' : '完全定义') : '空草图')}
            </span>
          </div>
          <div className="fields">
            {sweepCutGuide && (
              <div className="loft-guide">
                <strong>{ui('扫描切除 · 路径草图')}</strong>
                {ui('绘制一条连续路径或一个圆。相邻直线自动圆弯，圆弧须与相邻段相切。')}
              </div>
            )}
            {loftGuide && (
              <div className="loft-guide">
                <strong>
                  {ui(loftGuide.cut ? '放样切除' : '放样')} ·{' '}
                  {ui(loftGuide.insert ? '添加截面' : '截面 ' + (first ? 2 : 1) + ' / 2')}
                </strong>
                {ui(loftGuide.insert
                  ? (outline ? '虚线为「' + first?.name + '」。' : '') +
                    '可调整平面偏移，完成后将按轴向位置插入。'
                  : first
                    ? outline
                      ? '虚线为起点截面。可调整平面偏移后绘制终点截面。'
                      : '请在与起点平行的另一平面上绘制截面。'
                    : '绘制圆、矩形或同心圆环，再点击「下一截面」。')}
              </div>
            )}
            <label>
              {ui('草图平面')}
              <select
                value={
                  feature.face
                    ? surfaceKey(feature.face, plane)
                    : feature.planeId
                      ? 'ref' + feature.planeId
                      : String(plane)
                }
                onChange={(e) => {
                  const val = e.target.value,
                    ref = supports.find((f) => 'ref' + f.id === val)
                  const face = faces.find((f) => f.key === val)
                  try {
                    recordSupport({
                      ...feature,
                      face: face?.face,
                      planeId: ref?.id,
                      p: { plane: face?.plane ?? ref?.p.plane ?? +val, offset: 0 },
                    })
                  } catch (e) {
                    fail(e)
                  }
                }}
              >
                {feature.face && !support && (
                  <option disabled value={surfaceKey(feature.face, plane)}>
                    {ui('支撑面不可用，请重选')}
                  </option>
                )}
                {!!faces.length && (
                  <optgroup label={ui('实体支撑面')}>
                    {faces.map((f) => (
                      <option key={f.key} value={f.key}>
                        {ui(f.name)}
                      </option>
                    ))}
                  </optgroup>
                )}
                {planes.map((p, i) => (
                  <option value={i} key={i}>
                    {ui(p)}
                  </option>
                ))}
                {supports.map((p) => (
                  <option key={p.id} value={'ref' + p.id}>
                    {ui(p.name)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {ui(feature.planeId || feature.face ? '相对偏移' : '平面偏移')}
              <span className="number">
                <input
                  key={feature.planeId + '-' + feature.p.offset}
                  type="number"
                  step="any"
                  defaultValue={feature.p.offset}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                  onBlur={(e) => {
                    const n = e.target.valueAsNumber
                    if (Number.isFinite(n) && Math.abs(n) <= 1000 && n !== feature.p.offset)
                      record({ ...feature, p: { ...feature.p, offset: n } })
                    else e.target.value = String(feature.p.offset)
                  }}
                />
                mm
              </span>
            </label>
            {parentPlane && (
              <div className="face-binding">
                {ui(parentPlane.name)} · {ui(planes[plane])}
                <br />
                {parentPlane.p.tilt !== undefined && (
                  <>
                    {ui('倾角 ')}{fmt(parentPlane.p.tilt)}{ui('° · 方位角 ')}{fmt(parentPlane.p.azimuth)}°<br />
                  </>
                )}
                {ui('法向偏移 ')}{fmt(parentPlane.p.offset + feature.p.offset)} mm
              </div>
            )}
            {support && (
              <div className="face-binding">
                {ui(support.name)}
                <br />
                {ui('支撑位置 ')}{fmt(support.offset)}{ui(' mm · 随特征更新')}
              </div>
            )}
            {refLines && (
              <button
                className="sk-ghost"
                onClick={() => {
                  if (tool === 'project') reset()
                  showGhost(!ghost)
                }}
              >
                {ghost ? <Eye size={15} /> : <EyeOff size={15} />}{ui('参考模型边线')}
              </button>
            )}
            {tool === 'project' && (
              <div className="sk-pair">
                <strong>{projected.length}{ui(' 条可投影边线')}</strong>
                <label className="sk-link">
                  <input
                    type="checkbox"
                    checked={linked}
                    onChange={(e) => {
                      link(e.target.checked)
                      warn('')
                    }}
                  />
                  {ui('保持关联')}
                </label>
                {linked ? (
                  <p>
                    {ui('可关联 ')}{projected.filter((e) => e.source).length}{' '}
                    {ui('条。紫色图元随源边更新，灰色边线仅可复制。')}
                  </p>
                ) : (
                  <p>{ui('按当前模型生成')}{ui(construction ? '构造线' : '实线')}{ui('副本。修改源模型后，副本保持原尺寸。')}</p>
                )}
                {!!holeSources.length && (
                  <label>
                    {ui('内孔圆边')}
                    <select
                      value=""
                      onChange={(e) => {
                        const edge = holeSources.find((item) => edgeKey(item.source) === e.target.value)
                        if (edge) projectEdge(edge)
                      }}
                    >
                      <option value="" disabled>
                        {ui('选择圆边并投影')}
                      </option>
                      {holeSources.map((edge) => (
                        <option key={edgeKey(edge.source)} value={edgeKey(edge.source)}>
                          {ui(reference?.names?.get(edge.source.owner))} · {ui(edgeName(edge.source))}
                          {edge.type === 'circle' && ' · Ø' + fmt(2 * edge.r)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {!!outer.length && (
                  <div className="sk-chips">
                    <button onClick={projectOuter} title={ui('一次投影支撑面的完整外轮廓，不包含内孔')}>
                      {ui('投影外轮廓')}
                    </button>
                  </div>
                )}
              </div>
            )}
            {attachedSweep && (
              <button className="sk-sweep" aria-pressed={showPath} onClick={() => togglePath(!showPath)}>
                {showPath ? <Eye size={15} /> : <EyeOff size={15} />}{ui(' 扫描预览')}
                <span className="grow" />
                {ui(swept?.path ? fmt(swept.path.length) + ' mm' : attachedSweep.name)}
              </button>
            )}
            <div className="sk-info">
              <span>
                {ui('图元')}<b>{s.curves.length}</b>
              </span>
              <span>
                {ui('闭环')}<b>{loops.length}</b>
              </span>
              <span>
                {ui('自由度')}<b>{freedom}</b>
              </span>
            </div>
            <h4>{ui('几何关系与尺寸')}</h4>
            {!selection.length && <p>{ui('按住 Shift 选两条直线设置平行或垂直，选直线和圆设置相切。')}</p>}
            {selection.length === 2 && chosen.length === 2 && (
              <div className="sk-pair">
                <strong>{ui(chosen.map((c) => curveNames[c.type] + ' ' + c.id).join('  +  '))}</strong>
                {pairKinds.length > 0 ? (
                  <div className="sk-chips">
                    {pairKinds.map((kind) => (
                      <button
                        key={kind}
                        onClick={() => {
                          if (kind === 'angle') {
                            const vector = (e: Curve) => [
                              s.points[e.b!][0] - s.points[e.a][0],
                              s.points[e.b!][1] - s.points[e.a][1],
                            ]
                            const [x, y] = vector(chosen[0]),
                              [u, v] = vector(chosen[1])
                            const value = (Math.abs(Math.atan2(x * v - y * u, x * u + y * v)) * 180) / Math.PI
                            dim({
                              kind,
                              a: chosen[0].id,
                              b: chosen[1].id,
                              value: value > 0 && value < 180 ? value : 45,
                            })
                          } else apply({ kind, a: chosen[0].id, b: chosen[1].id })
                        }}
                      >
                        {ui(relationNames[kind])}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p>{ui('直线和圆弧相切时需共用端点，圆心不能是相切直线的端点。')}</p>
                )}
              </div>
            )}
            {selection.length === 2 && picks.length === 1 && chosen[0]?.type === 'line' && (
              <div className="sk-chips">
                <button onClick={() => apply({ kind: 'pointOnLine', a: picks[0], b: chosen[0].id })}>
                  {ui('点在线上')}
                </button>
              </div>
            )}
            {(chosen.length === 1 || chosen.length === 2) && (
              <div className="sk-pair">
                <div className="sk-chips">
                  {(chosen.length === 1
                    ? (['offset'] as const)
                    : (['trim', 'extend', 'fillet', 'bevel'] as const)
                  ).map((kind) => (
                    <button key={kind} onClick={() => setGeometryTool(kind)}>
                      {ui(geometryNames[kind])}
                    </button>
                  ))}
                </div>
                {geometryTool &&
                  (chosen.length === 1 ? geometryTool === 'offset' : geometryTool !== 'offset') && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        geometryEdit()
                      }}
                    >
                      {geometryTool === 'trim' || geometryTool === 'extend' ? (
                        <label>
                          {ui('图元 ')}{selected.id}{ui(' 的端点')}
                          <select
                            aria-label={ui('编辑端点')}
                            value={geometryEnd}
                            onChange={(e) => setGeometryEnd(e.target.value === 'a' ? 'a' : 'b')}
                          >
                            <option value="a">{ui('起点')}</option>
                            <option value="b">{ui('终点')}</option>
                          </select>
                        </label>
                      ) : (
                        <label>
                          {ui(geometryTool === 'offset'
                            ? '偏移距离（正值向内）'
                            : geometryTool === 'fillet'
                              ? '圆角半径'
                              : '等距倒角边长')}
                          <input
                            aria-label={ui('草图编辑尺寸')}
                            type="number"
                            step="any"
                            required
                            value={geometryValue}
                            onChange={(e) => setGeometryValue(e.target.value)}
                          />
                        </label>
                      )}
                      <div className="sk-chips">
                        <button type="submit">{ui('应用')}{ui(geometryNames[geometryTool])}</button>
                      </div>
                    </form>
                  )}
              </div>
            )}
            {selection.length === 1 && picks.length === 1 && (
              <div className="sk-chips">
                {(['x', 'y'] as const).map((kind, i) => (
                  <button key={kind} onClick={() => dim({ kind, a: picks[0], value: s.points[picks[0]][i] })}>
                    {kind.toUpperCase()} {fmt(s.points[picks[0]][i])}
                  </button>
                ))}
              </div>
            )}
            {pairButtons}
            {selection.length === 2 && centers.length === 2 && centers[0] !== centers[1] && (
              <div className="sk-chips">
                <button onClick={() => apply({ kind: 'coincident', a: centers[0], b: centers[1] })}>
                  {ui('同心')}
                </button>
                <button onClick={() => apply({ kind: 'mirror', a: centers[0], b: centers[1] })}>
                  {ui('左右对称')}
                </button>
              </div>
            )}
            {selected && selection.length === 1 && (
              <div className="sk-chips">
                {selected.sourceEdge && reference && (
                  <button onClick={() => reselectEdge(selected.id)}>{ui('重选源边')}</button>
                )}
                {selected.sourceEdge && (
                  <button
                    title={
                      ui((reference?.names?.get(selected.sourceEdge.owner) ?? '源特征') +
                      ' · ' +
                      edgeName(selected.sourceEdge))
                    }
                    onClick={() =>
                      record({
                        ...feature,
                        sketch: {
                          ...s,
                          curves: s.curves.map((c) =>
                            c.id === selected.id ? { ...c, sourceEdge: undefined } : c,
                          ),
                        },
                      })
                    }
                  >
                    {ui('解除关联')}
                  </button>
                )}
                {(selected.type === 'circle' || selected.type === 'arc') && (
                  <button onClick={() => dimensionFor(selected)}>
                    {ui(selected.type === 'circle' ? '直径' : '半径')}
                  </button>
                )}
                <button
                  onClick={() =>
                    record({
                      ...feature,
                      sketch: {
                        ...s,
                        curves: s.curves.map((c) =>
                          c.id === selected.id ? { ...c, construction: !c.construction } : c,
                        ),
                      },
                    })
                  }
                >
                  {ui(selected.construction ? '转为实线' : '转为构造线')}
                </button>
              </div>
            )}
            {s.rules.map((r, i) => {
              if (
                !conflicts.includes(i) &&
                selection.length &&
                !relevant.has(r.a) &&
                (!r.b || !relevant.has(r.b))
              )
                return null
              const circle = r.kind === 'radius' && s.curves.some((e) => e.id === r.a && e.type === 'circle')
              return (
                <div
                  className={'sk-rule' + (conflicts.includes(i) ? ' bad' : '')}
                  key={i}
                  onMouseEnter={() => showRelation(r)}
                  onMouseLeave={() => showRelation(undefined)}
                >
                  <button
                    className={isDimension(r) ? undefined : 'sk-locate'}
                    title={ui(isDimension(r) ? '编辑尺寸' : '定位关联图元')}
                    onClick={() => {
                      if (isDimension(r)) edit({ rule: r, index: i, diameter: circle })
                      else {
                        reset()
                        select(r.b ? [r.a, r.b] : [r.a])
                      }
                    }}
                  >
                    {isDimension(r) ? <Ruler size={14} /> : <LockKeyhole size={13} />}
                    {ui(circle ? '直径' : relationNames[r.kind])}
                    {isDimension(r)
                      ? ' ' + fmt(r.value! * (circle ? 2 : 1)) + (r.kind === 'angle' ? '°' : ' mm')
                      : ' · ' + r.a + (r.b ? ' / ' + r.b : '')}
                  </button>
                  <button
                    title={ui('移除约束')}
                    onClick={() =>
                      record({ ...feature, sketch: { ...s, rules: s.rules.filter((_, j) => i !== j) } })
                    }
                  >
                    <X size={14} />
                  </button>
                </div>
              )
            })}
            {!!s.curves.length && (
              <>
                <h4>{ui('草图图元')}</h4>
                {s.curves.map((c) => (
                  <button
                    key={c.id}
                    className={
                      'sk-entity ' +
                      (selection.includes(c.id) ? 'on' : '') +
                      (!swept?.path && bad.includes(c.id) ? ' bad' : '')
                    }
                    onClick={(ev) => {
                      reset()
                      select(
                        ev.shiftKey
                          ? selection.includes(c.id)
                            ? selection.filter((v) => v !== c.id)
                            : [...selection, c.id]
                          : [c.id],
                      )
                      ev.currentTarget.closest('.fields')?.scrollTo({ top: 0 })
                    }}
                  >
                    {c.type === 'line' ? (
                      <Slash size={14} />
                    ) : c.type === 'circle' ? (
                      <Circle size={14} />
                    ) : (
                      <Radius size={14} />
                    )}
                    {ui(curveNames[c.type])} {c.id}
                    {ui(c.sourceEdge ? ' · 关联' : '')}
                    {ui(c.construction ? ' · 构造' : '')}
                    <span className="grow" />
                    {c.type === 'circle'
                      ? 'Ø ' + fmt(c.r! * 2)
                      : c.type === 'line'
                        ? fmt(dist(s.points[c.a], s.points[c.b!]))
                        : ''}
                  </button>
                ))}
              </>
            )}
          </div>
          <div className="sk-actions">
            {error && !editor ? (
              <p className="error">{ui(error)}</p>
            ) : loftGuide || sweepCutGuide ? null : swept?.error ? (
              <p className="error">{ui(swept.error)}</p>
            ) : !attachedSweep && issue && s.curves.length > 0 ? (
              <p>
                {ui(issue === '存在未闭合端点' ? '开放路径可直接扫描，拉伸需要闭环' : issue + '，可先保存草图')}
              </p>
            ) : null}
            {!loftGuide && !sweepCutGuide && (
              <>
                {' '}
                <button disabled={!!issue} onClick={() => finish('profileBoss')}>
                  <Box size={16} />
                  {ui('拉伸凸台')}
                </button>
                <button disabled={!!issue || !canCut} onClick={() => finish('profileCut')}>
                  {ui('拉伸切除')}
                </button>
                <button disabled={!s.curves.some((c) => !c.construction)} onClick={() => finish('sweep')}>
                  {ui(attachedSweep?.kind === 'sweep' ? '编辑扫描' : '扫描')}
                </button>
                {canCut && (
                  <button
                    disabled={!s.curves.some((c) => !c.construction)}
                    onClick={() => finish('sweepCut')}
                  >
                    {ui(attachedSweep?.kind === 'sweepCut' ? '编辑扫描切除' : '扫描切除')}
                  </button>
                )}
              </>
            )}
          </div>
        </aside>
        <section>
          <svg
            ref={svg}
            className={'sk-canvas ' + (pan ? 'pan' : tool)}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={down}
            onPointerUp={up}
            onPointerMove={pointerMove}
            onPointerCancel={() => {
              if (drag.current) setFeature(drag.current.old)
              reset()
            }}
            onWheel={(e) => {
              const box = svg.current!.getBoundingClientRect()
              zoomBy(Math.exp(Math.min(0.35, Math.max(-0.35, -e.deltaY * 0.0018))), [
                e.clientX - box.left,
                e.clientY - box.top,
              ])
            }}
          >
            <defs>
              <pattern id="fine" width={unit} height={unit} x={ox} y={oy} patternUnits="userSpaceOnUse">
                <path d={'M0 ' + unit + 'V0H' + unit} stroke="#dfe7f2" strokeWidth="1.2" fill="none" />
              </pattern>
              <pattern
                id="major"
                width={unit * 5}
                height={unit * 5}
                x={ox}
                y={oy}
                patternUnits="userSpaceOnUse"
              >
                <path
                  d={'M0 ' + unit * 5 + 'V0H' + unit * 5}
                  stroke="#c6d4e6"
                  strokeWidth="1.5"
                  fill="none"
                />
              </pattern>
            </defs>
            {grid && (
              <>
                <rect width="100%" height="100%" fill="url(#fine)" />
                <rect width="100%" height="100%" fill="url(#major)" />
              </>
            )}
            <path d={'M0 ' + oy + 'H' + w} stroke="#e79292" />
            <path d={'M' + ox + ' 0V' + h} stroke="#77ba9d" />
            {outline && (
              <g
                className="loft-outline"
                pointerEvents="none"
                fill="none"
                stroke="#5782be"
                strokeWidth="1.6"
                strokeDasharray="7 5"
              >
                {outline.curves
                  .filter((c) => !c.construction)
                  .map((c) => (
                    <polyline key={c.id} points={polyline(outline, c).map(xy).join(' ')} />
                  ))}
              </g>
            )}
            {ghost && refLines && (
              <path
                d={refLines}
                fill="none"
                transform={'translate(' + ox + ' ' + oy + ') scale(' + scale + ' ' + -scale + ')'}
                stroke="#94a6bd"
                strokeOpacity=".55"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {showPath && swept?.path && (
              <g pointerEvents="none" fill="none" strokeLinejoin="round">
                {[swept.path.outer, swept.path.inner].map(
                  (radius, i) =>
                    radius > 0 && (
                      <path
                        key={i}
                        d={'M' + swept.route.map(xy).join('L') + (swept.path.closed ? 'Z' : '')}
                        strokeWidth={radius * scale * 2}
                        stroke={
                          attachedSweep?.kind === 'sweepCut' ? '#f28b2847' : i ? '#f6faffb3' : '#508bf153'
                        }
                      />
                    ),
                )}
                <path
                  d={'M' + swept.route.map(xy).join('L') + (swept.path.closed ? 'Z' : '')}
                  stroke={attachedSweep?.kind === 'sweepCut' ? '#b25a09' : '#2e71df'}
                  strokeDasharray="5 3"
                  strokeWidth={1.5}
                />
              </g>
            )}
            <circle cx={ox} cy={oy} r={4} stroke="#d45156" fill="white" strokeWidth="2" />
            <path
              d={loops.map((loop) => 'M' + loop.path.map(xy).join('L') + 'Z').join('')}
              fill="#287cfc15"
              fillRule="evenodd"
            />
            {curves.map(({ e, pts }) => {
              const active =
                highlight && s.rules.includes(highlight) && [highlight.a, highlight.b].includes(e.id)
              const color = active
                ? '#008768'
                : selection.includes(e.id)
                  ? '#ed8b20'
                  : !swept?.path && bad.includes(e.id)
                    ? '#db6f32'
                    : e.sourceEdge
                      ? '#8450c6'
                      : freedom
                        ? '#1367ed'
                        : '#1f354b'
              return (
                <g key={e.id} className="sk-edge">
                  <polyline
                    points={pts.map(xy).join(' ')}
                    stroke={color}
                    fill="none"
                    strokeWidth={active || selection.includes(e.id) ? 3 : 2}
                    strokeDasharray={e.construction ? '8 5' : ''}
                  />
                  <polyline
                    data-id={e.id}
                    points={pts.map(xy).join(' ')}
                    stroke="transparent"
                    strokeWidth="13"
                    fill="none"
                    onDoubleClick={() => {
                      if (tool === 'select') dimensionFor(e)
                    }}
                  />
                </g>
              )
            })}
            {Object.entries(s.points).map(([key, p]) => {
              const [x, y] = xy(p)
              return (
                <g key={key} className="sk-point" transform={'translate(' + x + ' ' + y + ')'}>
                  <circle
                    r={3.6}
                    fill={
                      highlight && s.rules.includes(highlight) && [highlight.a, highlight.b].includes(+key)
                        ? '#008768'
                        : selection.includes(+key)
                          ? '#ff9924'
                          : 'white'
                    }
                    stroke="#166bec"
                    strokeWidth="1.6"
                  />
                  <circle r="7" data-id={key} fill="transparent" />
                </g>
              )
            })}
            {s.rules.map(dimensionLabel)}
            {tool === 'project' &&
              projected.map((edge, i) => {
                const [x, y] = xy(edge.a)
                const edgeElement = (hit: boolean) => {
                  const attrs = {
                    'data-project': hit ? i : undefined,
                    stroke: hit ? 'transparent' : '#139879',
                    strokeWidth: hit ? 12 : 1.8,
                  }
                  if (edge.type === 'circle') return <circle cx={x} cy={y} r={edge.r * scale} {...attrs} />
                  if (edge.type === 'arc' || edge.type === 'ellipse') {
                    const temp = {
                      next: 5,
                      points: { 1: edge.a, 2: edge.b, 3: edge.via },
                      curves: [],
                      rules: [],
                    }
                    const points = polyline(temp, { id: 4, type: edge.type, a: 1, b: 2, via: 3 }).map(xy)
                    return <polyline points={points.join(' ')} {...attrs} />
                  }
                  const [u, v] = xy(edge.b)
                  return <line x1={x} y1={y} x2={u} y2={v} {...attrs} />
                }
                return (
                  <g
                    className={
                      linked ? (edge.source ? 'sk-project linked' : 'sk-project unavailable') : 'sk-project'
                    }
                    fill="none"
                    key={i}
                  >
                    {edgeElement(false)}
                    {edgeElement(true)}
                  </g>
                )
              })}
            {tool === 'slot' && pending.length > 0 && (
              <g pointerEvents="none">
                <polyline
                  points={(pending.length === 1 ? [pending[0], cursor] : pending).map(xy).join(' ')}
                  fill="none"
                  stroke="#5384cc"
                  strokeDasharray="9 4 2 4"
                />
                {pending.map((p, i) => (
                  <circle key={i} cx={xy(p)[0]} cy={xy(p)[1]} r="3" fill="#1769f6" />
                ))}
              </g>
            )}
            {preview.length > 0 && (
              <g pointerEvents="none" stroke="#2672ed" strokeWidth="1.6" strokeDasharray="6 4" fill="none">
                <polyline points={preview.map(xy).join(' ')} />
                {tool === 'disk' && (
                  <circle
                    cx={xy(pending[0])[0]}
                    cy={xy(pending[0])[1]}
                    r={dist(cursor, pending[0]) * scale}
                  />
                )}
              </g>
            )}
            {snapLabel && tool !== 'select' && tool !== 'project' && (
              <g pointerEvents="none" transform={'translate(' + xy(cursor) + ')'}>
                <rect x="-5" y="-5" width="10" height="10" stroke="#0aa375" strokeWidth="2" fill="white" />
                <text x="10" y="-10" fill="#05805e">
                  {ui(snapLabel)}
                </text>
              </g>
            )}
          </svg>
          <div className="sk-hint floating">
            <PenLine size={15} />
            {ui(pan
              ? '拖动平移画布'
              : tool === 'slot' && pending.length
                ? pending.length === 1
                  ? '选择第二个圆心 · 中心距 ' + fmt(dist(pending[0], cursor)) + ' mm'
                  : '指定槽端半径 · 槽宽 ' + fmt(dist(pending[1], cursor) * 2) + ' mm'
                : hints[tool])}
          </div>
          <div className="sk-plane">
            <Axis3d size={17} />
            {ui(support?.name ?? parentPlane?.name ?? planes[plane])}
          </div>
          <div className="dock floating">
            <button title={ui('适应草图')} onClick={fit}>
              <Scan />
            </button>
            <button title={ui('放大')} onClick={() => zoomBy(1.25)}>
              <ZoomIn />
            </button>
            <button title={ui('缩小')} onClick={() => zoomBy(0.8)}>
              <ZoomOut />
            </button>
            <button title={ui('平移')} className={pan ? 'on' : ''} onClick={() => panMode(!pan)}>
              <Move />
            </button>
          </div>
        </section>
      </div>
      <footer>
        <span className="dot" />
        {ui('编辑草图')}
        <i />
        {ui(construction ? '构造几何' : '普通几何')}
        <span className="grow" />
        {grid && (
          <>
            {ui('网格 ')}{step} mm
            <i />
          </>
        )}
        X {cursor[0].toFixed(2)}　Y {cursor[1].toFixed(2)} mm
        <i />
        {Math.round(zoom * 100)}%
      </footer>
      {editor && (
        <div className="overlay">
          <form
            className="dialog sk-dialog"
            onSubmit={(e) => {
              e.preventDefault()
              const value = Number(new FormData(e.currentTarget).get('value')) / (editor.diameter ? 2 : 1)
              if (!Number.isFinite(value) || Math.abs(value) > 10000) {
                warn('请输入有效尺寸')
                return
              }
              apply({ ...editor.rule, value }, editor.index)
            }}
          >
            <div className="side-title">
              <Ruler size={17} />
              <strong>{ui('智能尺寸 · ')}{ui(editor.diameter ? '直径' : relationNames[editor.rule.kind])}</strong>
              <span className="grow" />
              <button
                type="button"
                onClick={() => {
                  edit(undefined)
                  warn('')
                }}
              >
                <X />
              </button>
            </div>
            <div className="body">
              <label className="number">
                <input
                  name="value"
                  aria-label={ui('尺寸值')}
                  type="number"
                  required
                  step="any"
                  autoFocus
                  onFocus={(e) => e.target.select()}
                  defaultValue={round(editor.rule.value! * (editor.diameter ? 2 : 1))}
                />
                {editor.rule.kind === 'angle' ? '°' : 'mm'}
              </label>
              {error && <p className="error">{ui(error)}</p>}
              <div className="actions">
                <button
                  type="button"
                  onClick={() => {
                    edit(undefined)
                    warn('')
                  }}
                >
                  {ui('取消')}
                </button>
                <button className="primary">{ui('确定')}</button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
