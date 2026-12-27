import { formatMessage, ui, useLanguage } from './i18n'
import { LanguagePicker } from './LanguagePicker'
import recessCase from '../examples/recess-case.json'
import bodyPair from '../examples/body-pair.json'
import recessCap from '../examples/recess-cap.json'
import configuredBracket from '../examples/configured-bracket.json'
import curvedProfile from '../examples/curved-profile.json'
import { PhotoStudio } from './PhotoStudio'
import { nativePackageName, nativeType } from './nativeSolidWorks'
import { PostFields } from './PostFields'
import postCap from '../examples/post-cap.json'
import hubCap from '../examples/hub-cap.json'
import hubDish from '../examples/hub-dish.json'
import { centeredPost } from './radial'
import postCase from '../examples/post-case.json'
import radialCap from '../examples/radial-cap.json'
import radialDish from '../examples/radial-dish.json'
import { isShellRib } from './project'
import patternTray from '../examples/pattern-tray.json'
import patternCase from '../examples/pattern-case.json'
import { patternRib, ribMembers } from './rib'
import ribbedCase from '../examples/ribbed-case.json'
import ribbedTray from '../examples/ribbed-tray.json'
import { RibFields } from './RibFields'
import draftCase from '../examples/draft-case.json'
import conicalSleeve from '../examples/conical-sleeve.json'
import draftedBase from '../examples/drafted-base.json'
import draftedHub from '../examples/drafted-hub.json'
import { DraftFields } from './DraftFields'
import sleeve from '../examples/rect-sleeve.json'
import tube from '../examples/flanged-tube.json'
import junction from '../examples/junction-box.json'
import instrument from '../examples/instrument-case.json'
import cap from '../examples/cylinder-cap.json'
import { ShellFields } from './ShellFields'
import seal from '../examples/seal-plate.json'
import channels from '../examples/channel-block.json'
import tapered from '../examples/tapered-plate.json'
import pocket from '../examples/pocket.json'
import venturi from '../examples/venturi.json'
import adapter from '../examples/adapter.json'
import { loftPlan, loftSection, orderSections, type Loft } from './loft'
import { LoftFields, LoftHighlight } from './LoftFields'
import reducer from '../examples/reducer.json'
import transition from '../examples/transition.json'
import serpentine from '../examples/serpentine.json'
import { SweepFields } from './SweepFields'
import locator from '../examples/locator-plate.json'
import { ProjectionDialog } from './ProjectionDialog'
import { edgeKey, ProjectionFailure, parseForRebuild, placement, loftIds, withLoftIds } from './project'
import { planeFrame, projectPoint } from './frame'
import { ParameterDesign } from './ParameterDesign'
import { resolveParameters } from './parameters'
import { BooleanFields, BodyRow, ExtrusionFields, PatternFields } from './SolidFields'
import { separateKinds } from './solidFeatures'
import { PlaneMode, PlaneInfo } from './PlaneControls'
import { fromBase64 } from './imported'
import flange from '../examples/flange.json'
import advancedPaths from '../examples/advanced-paths.json'
import fabrication from '../examples/fabrication.json'
import angledMount from '../examples/angled-mount.json'
import slottedLink from '../examples/slotted-link.json'
import { DrillFields, FinishFields } from './Machining'
import { localPoint } from './operations'
import { isRevolve, isFinish, historyPrefix, joinHistory } from './project'
import { StepViewer } from './StepViewer'
import { PickFilter, PickLines, describe, type Filter } from './Selection'
import { topology, faceName, faceBasis, surfaceKey, planeAxis, type Pick as ModelPick } from './topology'
import { Preview } from './preview'
import logo from '../solid.svg'
import driven from '../examples/driven-plate.json'
import plate from '../examples/plate.json'
import React, { lazy, Suspense, useEffect, useRef, useState, useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  CloudCheck,
  Cpu,
  Download,
  Eye,
  History,
  EyeOff,
  FilePlus2,
  FileBox,
  FolderOpen,
  HelpCircle,
  Home,
  Layers,
  Move,
  Orbit,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Redo2,
  Save,
  Scan,
  Search,
  Settings,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
  Maximize,
  FolderClosed,
  Copy,
  ChevronUp,
} from 'lucide-react'
import { build, resolvedFeature, ready, type Shape } from './model'
import { Engine, views, type Projection } from './engine'
import { Icon, ViewCube, Axes } from './icons'
import {
  materials,
  planes,
  defaults,
  labels,
  sample,
  type Feature,
  type Part,
  canCopy,
  isPattern,
  nextFeatureId,
  newPart,
  removeBranch,
  reorderFeature,
  validatePart,
  dependencies,
  encode,
} from './project'
import { openProject, type Startup } from './storage'
import {
  clearRecovery, cloudDrafts, cloudSubmissions, previousDocument, recoveryBaseline, saveWorkspace, stageRecovery, startWorkspace,
  WorkspaceConflict,
} from './library'
import { RecoveryPanel } from './RecoveryPanel'
import { CloudLibrary } from './CloudLibrary'
import { CloudViewer } from './CloudViewer'
import { cloudApi, cloudRevisionPath, isAssembly, type CloudDraft, type CloudPartSnapshot, type CloudSnapshot, type CloudTarget } from './cloud'
import { lastCloudActor, useCloudDraft } from './useCloudDraft'
import { LiveParameters } from './LiveParameters'
import { Library } from './ProjectLibrary'
import './style.css'
import { SketchEditor } from './SketchEditor'
import { blankSketch, contours, type Tool } from './sketch'
import { isProfile, isBase, isLoft, isSweep } from './project'
import { exportDxf, importDxf } from './dxf'
import { DrawingPanel } from './DrawingPanel'
import { downloadBlob } from './drawingPdf'
import type { AssemblySource } from './AssemblyWorkspace'
import { AdvancedFields } from './AdvancedFields'
import { advancedNames } from './advancedSpec'
import { isFlange, isManufacturing, isSheet, isSheetCut, isSurface, manufacturingNames } from './manufacturingSpec'
import { ManufacturingFields } from './ManufacturingFields'
import { CutListPanel, FlatPanel } from './ManufacturingPanels'

const AssemblyWorkspace = lazy(() => import('./AssemblyWorkspace').then((module) => ({ default: module.AssemblyWorkspace })))
const MeshWorkspace = lazy(() => import('./MeshWorkspace').then((module) => ({ default: module.MeshWorkspace })))
const NativeSolidWorksPanel = lazy(() => import('./NativeSolidWorksPanel').then((module) => ({ default: module.NativeSolidWorksPanel })))
const publicDemo = import.meta.env.MODE === 'demo'

const tabs: Record<string, string[][]> = {
  特征: [
    ['select'],
    ['box', 'spin', 'sweep', 'loft', 'cut', 'groove', 'sweepCut', 'loftCut'],
    ['round', 'bevel', 'shell', 'draft', 'shellRib', 'mountPost', 'drill', 'hole'],
    ['linear', 'polar', 'mirror', 'bodyBoolean'],
    ['edgeChain', 'pathRib', 'spaceSweep', 'guidedLoft'],
    ['plane', 'material'],
  ],
  草图: [
    ['sketch'],
    ['line', 'rect', 'centerRect', 'disk', 'arc', 'slot'],
    ['dimension'],
    ['box', 'cut', 'sweep', 'sweepCut', 'loft', 'loftCut'],
    ['plane', 'grid', 'axes'],
  ],
  制造: [
    ['surfacePatch','surfaceTrim','surfaceSew','surfaceThicken'],
    ['sheetBase','sheetBend','sheetHole','sheetSlot','sheetCut','sheetFlat'],
    ['weldMember','weldTrim','cutList'],
  ],
  评估: [['select'], ['measure', 'precise', 'mass', 'section'], ['drawing'], ['material', 'fit']],
  视图: [
    ['home', 'fit', 'zoomIn', 'zoomOut', 'pan', 'rotate'],
    ['style', 'section', 'hide'],
    ['studio', 'meshWorkspace'],
    ['grid', 'axes', 'panel', 'full'],
  ],
}
const toolNames: Record<string, string> = {
  ...manufacturingNames,
  ...advancedNames,
  edgeChain: '扩展边链',
  select: '选择',
  box: '拉伸凸台',
  spin: '旋转凸台',
  loft: '放样',
  loftCut: '放样切除',
  sweep: '扫描',
  sweepCut: '扫描切除',
  cut: '拉伸切除',
  groove: '旋转切除',
  round: '圆角',
  bevel: '倒角',
  hole: '异型孔',
  drill: '孔向导',
  shell: '抽壳',
  shellRib: '加强筋',
  mountPost: '安装柱',
  radialRib: '径向加强筋',
  draft: '拔模',
  studio: '渲染工作室',
  meshWorkspace: '网格工作区',
  precise: '精确测量',
  drawing: '二维工程图',
  linear: '线性阵列',
  polar: '圆周阵列',
  mirror: '镜像',
  bodyBoolean: '实体布尔',
  plane: '基准面',
  material: '材质',
  sketch: '新建草图',
  line: '直线',
  centerRect: '中心矩形',
  arc: '三点圆弧',
  slot: '直槽口',
  dimension: '智能尺寸',
  rect: '矩形',
  disk: '圆',
  measure: '测量',
  mass: '质量属性',
  section: '剖面视图',
  home: '等轴测',
  fit: '适应窗口',
  zoomIn: '放大',
  zoomOut: '缩小',
  pan: '平移',
  rotate: '旋转',
  style: '显示样式',
  hide: '显示/隐藏',
  grid: '网格',
  axes: '原点',
  panel: '设计树',
  full: '全屏',
}
const styles = ['带边线上色', '上色', '线框', '半透明']
const preferenceKey = 'solid.preferences'
function read<T>(key: string, initial: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? initial
  } catch {
    return initial
  }
}
const empty: Shape = {
  pos: new Float32Array(),
  index: new Uint32Array(),
  ids: new Int32Array(),
  volume: 0,
  area: 0,
  solids: 0,
}
const initView: Projection = { axes: [], shadow: '', zoom: 1 }
const planeViews = ['前视', '上视', '右视']
const fmt = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
function download(part: Part, shape: Shape, ext: string) {
  let data: Blob
  if (ext === 'json') data = new Blob([encode(part)], { type: 'application/json' })
  else {
    const buf = new ArrayBuffer(84 + (shape.index.length / 3) * 50),
      dv = new DataView(buf)
    dv.setUint32(80, shape.index.length / 3, true)
    let off = 84
    for (let i = 0; i < shape.index.length; i += 3) {
      const vs = [0, 1, 2].map((j) => {
        const k = shape.index[i + j] * 3
        return [shape.pos[k], -shape.pos[k + 2], shape.pos[k + 1]]
      })
      const [a, b, c] = vs,
        u = b.map((v, j) => v - a[j]),
        v = c.map((v, j) => v - a[j])
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      const len = Math.hypot(...n) || 1
      for (const num of [...n.map((x) => x / len), ...a, ...b, ...c]) {
        dv.setFloat32(off, num, true)
        off += 4
      }
      off += 2
    }
    data = new Blob([buf], { type: 'application/octet-stream' })
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(data)
  a.download = part.name + '.' + ext
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
function contextBefore(part: Part, supportId: number, allowEmpty = false) {
  const i = part.features.findIndex((f) => f.id === supportId)
  const features = i < 0 ? part.features : part.features.slice(0, i)
  if (!features.length && !allowEmpty) return undefined
  // A disabled parent can leave a valid project with no drawable prefix.
  let prefix: Shape
  try {
    prefix = build({ ...part, features })
  } catch (e) {
    if (allowEmpty) throw e
    return undefined
  }
  const data = topology(prefix)
  const reference = {
    names: new Map(features.map((f) => [f.id, f.name])),
    pos: prefix.pos,
    edges: data.edges,
    bounds: prefix.bounds,
    selectable: data.projectable,
  }
  const faces = Array.from(data.surfaces, ([key, f]) => ({
    key,
    face: f.support!,
    plane: f.plane ?? 1,
    offset: f.offset,
    basis: f.basis,
    name:
      reference.names.get(f.owner) +
      ' · ' +
      (f.basis
        ? '斜面 ' + f.support?.surface
        : prefix.shells?.[f.owner]
          ? '内底面'
          : faceName(f.plane!, f.sign)) +
      (f.support?.anchor ? ' · 片段 ' + f.support.anchor.slice(1).map((v) => v / 1000).join(' / ') : ''),
  }))
  const findSupport = (key: string) => {
    const resolved = data.resolveSurface(key)
    return resolved?.support && faces.find((f) => f.key === surfaceKey(resolved.support!, resolved.plane ?? 1))
  }
  return { faces, reference, findSupport, sketchOffsets: prefix.sketchOffsets, bodies: prefix.bodies ?? [] }
}
// A missing owner is detected during validation. An earlier edge may also
// have split, so repair the earliest failing history prefix first.
function repairContext(
  part: Part,
  issue: ProjectionFailure,
): Pick<
  React.ComponentProps<typeof ProjectionDialog>,
  'feature' | 'reference' | 'basis' | 'reason' | 'supportOptions' | 'finishOptions'
> {
  const feature = part.features.find((f) => f.id === issue.sketchId)!
  try {
    const { reference, faces, findSupport } = contextBefore(part, feature.id, true)!
    if (issue.reference === 'finish') {
      const choices = [...(reference.selectable ?? [])].flatMap(([id, edge]) => edge.ref &&
        (feature.endRadius === undefined || (edge.ref.b && !edge.ref.hole)) &&
        (feature.circlePeakRadius === undefined || (!edge.ref.b && !edge.ref.arc))
        ? [[id, edge.ref] as const] : [])
      const finishOptions = new Map(choices)
      for (const ref of feature.edges ?? [])
        if (reference.selectable?.has(edgeKey(ref))) finishOptions.set(edgeKey(ref), ref)
      return { feature, reference, reason: issue.message, basis: planeFrame(1), finishOptions }
    }
    const plane = feature.p.plane
    const attached = feature.face && findSupport(surfaceKey(feature.face, plane))
    const invalidSupport = feature.face && (issue.reference === 'face' || !attached)
    return {
      feature,
      reference,
      basis:
        (!invalidSupport && attached && faceBasis(attached.basis, attached.face, feature.face)) ||
        placement(feature, part.features).basis,
      reason: issue.message,
      supportOptions: invalidSupport
        ? faces.filter((f) => (feature.face?.surface ? f.basis : !f.basis && f.plane === plane))
        : undefined,
    }
  } catch (e) {
    if (e instanceof ProjectionFailure) return repairContext(part, e)
    throw e
  }
}
function replaceSketch(part: Part, next: Feature): Part {
  const previous = part.features.find((feature) => feature.id === next.id)?.face
  const flipped = previous && next.face && previous.sign !== next.face.sign
  return {
    ...part,
    features: part.features.map((feature) => {
      if (feature.id === next.id) return next
      if (flipped && feature.sketchId === next.id && !isSweep(feature.kind) && !isLoft(feature.kind))
        return { ...feature, reverse: !feature.reverse }
      return feature
    }),
  }
}
type WorkspaceProps = {
  initial: Startup
  target?: CloudTarget
  restoredDraft?: CloudDraft
  openCloud: (snapshot: CloudSnapshot, local?: Startup) => void
  openLocal: (part?: Part) => void
  openAssembly: (source: AssemblySource) => void
  suspended?: boolean
}
function App({ initial, target, restoredDraft, openCloud, openLocal, openAssembly, suspended }: WorkspaceProps) {
  const language = useLanguage()
  const [stepFile, setStepFile] = useState<File>()
  const [nativeFile, setNativeFile] = useState<File>()
  const [documentPart, setPart] = useState(() => restoredDraft && !isAssembly(restoredDraft.document) ?
    openProject(JSON.stringify(restoredDraft.document)).part : initial.part)
  const [cloud, setCloud] = useState(target)
  const [cloudSaved, setCloudSaved] = useState(initial.part)
  const cloudDirty = !!cloud && cloudSaved !== documentPart
  const draftStatus = useCloudDraft(documentPart, cloudDirty, cloud, restoredDraft)
  useEffect(() => {
    if (cloud?.project.actor && !suspended)
      history.replaceState(null, '', location.pathname + location.search + cloudHash(cloud))
  }, [cloud, suspended])
  useEffect(() => {
    if (!cloudDirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [cloudDirty])
  function canSwitch() {
    return !cloudDirty || window.confirm(ui('当前云端工作副本有未提交的修改。确定要切换工程吗？'))
  }
  const [position, seek] = useState<number>()
  const rolled = position !== undefined
  const part = useMemo(
    () => (position === undefined ? documentPart : historyPrefix(documentPart, position)),
    [position, documentPart],
  )
  const tail = documentPart.features.slice(part.features.length)
  function rollTo(count: number) {
    close()
    seek(count < documentPart.features.length ? count : undefined)
    filterBy('')
    expand([-1])
    hide(false)
    clip(false)
    reset.current = true
  }
  const [protect, setProtect] = useState(initial.protect)
  const [prefs, setPrefs] = useState(() =>
    read(preferenceKey, { grid: true, shadow: true, axes: true, auto: true }),
  )
  const [past, setPast] = useState<Part[]>([]),
    [future, setFuture] = useState<Part[]>([])
  const [tab, setTab] = useState('特征'),
    [menu, setMenu] = useState(''),
    [modal, setModal] = useState('')
  useEffect(() => {
    if (modal !== 'step') setStepFile(undefined)
    if (modal !== 'nativeSolidWorks') setNativeFile(undefined)
  }, [modal])
  const [backend, setBackend] = useState('初始化中'),
    [projection, setProjection] = useState(initView)
  const [shape, setShape] = useState(empty)
  const [activeBody, setActiveBody] = useState<number>()
  const preview = useRef<Preview | null>(null)
  const [result, setResult] = useState<{
    model: Part
    section: boolean
    parallel: boolean
    repairId?: number
    repairReference?: ProjectionFailure['reference']
  }>()
  const [projectionJob, setProjectionJob] = useState<React.ComponentProps<typeof ProjectionDialog>>()
  const pickPoint = useRef<number[]>([0, 0, 0])
  const [picks, setPicks] = useState<ModelPick[]>([])
  const [hover, setHover] = useState<ModelPick>()
  const [pickFilter, filterPick] = useState<Filter>('auto')
  const pickedFace = picks.length === 1 && picks[0].kind === 'face' ? picks[0] : undefined
  const isShellFloor = (host: Feature) =>
    pickedFace?.owner === host.id &&
    !pickedFace.basis &&
    pickedFace.plane === host.p.plane &&
    pickedFace.sign === host.face?.sign
  function select(id: number) {
    setPicks([])
    setHover(undefined)
    selectFeature(id)
  }
  const [selected, selectFeature] = useState(0),
    [hidden, hide] = useState(false),
    [section, clip] = useState(false),
    [parallel, parallelView] = useState(false),
    [style, display] = useState(0)
  const [side, sidebar] = useState(() => window.innerWidth > 650),
    [compact, collapse] = useState(false),
    [open, expand] = useState<number[]>([-1])
  const [filter, filterBy] = useState(''),
    [query, search] = useState(''),
    [mode, setMode] = useState('select')
  const [loftSelection, selectSection] = useState<number>()
  const [stagedSections, stageSections] = useState<Feature[]>([])
  const [draft, edit] = useState<Feature>(),
    [error, setError] = useState(''),
    [drawing, draw] = useState<{
      feature: Feature
      tool: Tool
      sweepCut?: boolean
      loft?: { first?: Feature; insert?: boolean; cut?: boolean }
    }>()
  const [message, say] = useState(initial.notice),
    [pos, coord] = useState([0, 0, 0]),
    [points, mark] = useState<number[][]>([])
  const [rename, name] = useState(''),
    [showOrigin, setOrigin] = useState(false),
    [saved, setSaved] = useState(initial.saved)
  const [unit, units] = useState('mm')
  const el = useRef<HTMLDivElement>(null),
    eng = useRef<Engine | null>(null),
    reset = useRef(true),
    file = useRef<HTMLInputElement>(null)
  const drag = useRef<{ x: number; y: number; u: number; v: number; pan: boolean; moved: boolean } | null>(
    null,
  )

  const markers = points.map((p) => eng.current!.pixel(p))
  const supportId = drawing?.loft?.insert ? draft?.id : (drawing?.feature.id ?? draft?.id)
  const sketchContext = useMemo(
    () => (supportId === undefined ? undefined : contextBefore(part, supportId)),
    [part, supportId],
  )
  const chosen = part.features.find((f) => f.id === selected)
  const flatEntries = Object.entries(shape.sheetPatterns ?? {})
  const flat = flatEntries.find(([,pattern]) => pattern.featureIds.includes(selected)) ?? flatEntries[0]
  const nextId = nextFeatureId(part)
  const graph = useMemo(() => dependencies(part.features), [part])
  const attachedSweep =
    drawing &&
    part.features.find(
      (f) => isSweep(f.kind) && f.sketchId === drawing.feature.id && !graph.disabled.has(f.id),
    )
  const linksPanel = useRef<HTMLDivElement>(null)
  const children = chosen ? graph.children(chosen.id) : []
  const parents = chosen ? part.features.filter((f) => graph.parents.get(chosen.id)?.includes(f.id)) : []
  const prefix =
    draft && draft.id !== nextId
      ? part.features.slice(
          0,
          part.features.findIndex((f) => f.id === draft.id),
        )
      : part.features
  const earlier = draft && isLoft(draft.kind) ? prefix.concat(stagedSections) : prefix
  const supports = earlier.filter((f) => f.kind === 'plane')
  const support = supports.find((f) => f.id === draft?.planeId)

  const model = useMemo(() => {
    if (!draft || draft.imported) return part
    // Tentative profiles go immediately before the loft, even when editing
    // a feature with downstream cuts. Cancel discards the entire insertion.
    const inserted = isLoft(draft.kind) ? stagedSections.filter((s) => loftIds(draft).includes(s.id)) : []
    const features = part.features.slice()
    const at = draft.id === nextId ? features.length : features.findIndex((f) => f.id === draft.id)
    if (at < 0) return part
    features.splice(at, 1, ...inserted, draft)
    return { ...part, features }
  }, [part, draft, stagedSections, nextId])
  const loftPreview = useMemo(() => {
    if (!draft || !isLoft(draft.kind) || !Object.values(draft.p).every((v) => Number.isFinite(v) && v >= 0))
      return
    try {
      return loftPlan(draft, model.features, shape.sketchOffsets, shape.resolvedSketches)
    } catch {
      // The preview worker provides the full validation error.
      return undefined
    }
  }, [draft, model, shape])
  const activeSection =
    draft && isLoft(draft.kind) ? Math.max(0, loftIds(draft).indexOf(loftSelection ?? 0)) : 0
  const apiReady = ['WebGPU', 'WebGL 2'].includes(backend)
  const activePlane: Record<string, number> | undefined =
    draft?.kind === 'plane'
      ? draft.p
      : selected <= -10
        ? { plane: -10 - selected, offset: 0 }
        : chosen?.kind === 'plane' && !graph.disabled.has(chosen.id)
          ? chosen.p
          : undefined
  const visiblePlane =
    activePlane && Object.values(activePlane).every(Number.isFinite)
      ? {
          basis: planeFrame(activePlane.plane, activePlane.tilt, activePlane.azimuth),
          offset: activePlane.offset,
        }
      : undefined
  function normalToPlane() {
    if (visiblePlane) eng.current?.normalTo(visiblePlane.basis)
  }
  function notify(text: string) {
    say(text)
  }
  useEffect(() => {
    if (message) {
      const t = setTimeout(() => say(''), 2400)
      return () => clearTimeout(t)
    }
  }, [message])
  useEffect(() => {
    preview.current = new Preview()
    const e = new Engine(el.current!, setProjection)
    eng.current = e
    Promise.all([ready, e.init()])
      .then(([, api]) => setBackend(api))
      .catch((err) => {
        console.error(err)
        setBackend('初始化失败')
        say('请启用浏览器硬件加速后重试')
      })
    const ro = new ResizeObserver(() => e.resize())
    ro.observe(el.current!)
    function wheel(ev: WheelEvent) {
      ev.preventDefault()
      const r = e.el.getBoundingClientRect()
      e.magnify(
        Math.exp(-Math.max(-150, Math.min(150, ev.deltaY)) * 0.0018),
        ev.clientX - r.left - r.width / 2,
        ev.clientY - r.top - r.height / 2,
      )
    }
    e.el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      preview.current?.dispose()
      ro.disconnect()
      e.dispose()
    }
  }, [])
  const pending = result?.model !== model || result.section !== section || result.parallel !== parallel
  useEffect(() => {
    if (!apiReady || !preview.current) return
    const processor = preview.current
    const failed = (e: unknown) => {
      setError(e instanceof Error ? e.message : '无法生成实体')
      setResult({
        model,
        section,
        parallel,
        repairId: e instanceof ProjectionFailure ? e.sketchId : undefined,
        repairReference: e instanceof ProjectionFailure ? e.reference : undefined,
      })
    }
    setError('')
    try {
      if (draft?.needsSource) throw Error('请选择源特征')
      if (draft) {
        const reason = validatePart(model).blocked.get(draft.id)
        if (reason) throw Error(reason)
      }
      const baseline =
        draft && ['cut', 'hole', 'groove'].includes(draft.kind) && draft.id === nextId ? part : undefined
      processor.request(
        {
          part: model,
          section,
          baseline,
          sectionCut:
            section && draft?.kind === 'sweepCut' && parallel
              ? { parallelTo: draft.id }
              : section &&
                  (draft?.kind === 'loftCut' ||
                    draft?.kind === 'sweepCut' ||
                    draft?.kind === 'shell' ||
                    isShellRib(draft?.kind) ||
                    draft?.kind === 'mountPost' ||
                    draft?.kind === 'draft')
                ? draft.id
                : undefined,
        },
        (reply) => {
          try {
            if ('error' in reply) {
              if (reply.repairId)
                throw new ProjectionFailure(reply.repairId, reply.error, reply.repairReference)
              throw Error(reply.error)
            }
            const { mesh, original } = reply
            if (draft && mesh.volume < 0.001 && draft.kind !== 'plane' && !isSurface(draft.kind))
              throw Error('当前操作没有生成有效实体')
            if (original !== undefined && Math.abs(mesh.volume - original) < 0.001)
              throw Error('切除范围未与实体相交')
            eng.current!.setShape(mesh, reset.current)
            setHover(undefined)
            setPicks((previous) =>
              previous.flatMap((p) => {
                if (p.kind !== 'face' || !p.support || section) return []
                const current = eng.current?.topology?.resolveSurface(surfaceKey(p.support, p.plane ?? 1))
                return current ? [current] : []
              }),
            )
            reset.current = false
            setShape(mesh)
            setResult({ model, section, parallel })
          } catch (e) {
            failed(e)
          }
        },
      )
    } catch (e) {
      failed(e)
    }
    return () => processor.cancel()
  }, [model, apiReady, section, parallel])
  useEffect(() => {
    eng.current?.showSketch(part.features, draft ? 0 : selected, !!draft)
    eng.current?.show({
      material: part.material,
      selected: draft ? 0 : selected,
      hidden,
      style,
      plane: visiblePlane,
      origin: showOrigin || selected === -4,
    })
  }, [selected, shape, hidden, style, part, draft, showOrigin])
  useEffect(() => {
    eng.current?.highlight(picks, hover)
  }, [picks, hover, selected, shape, hidden, style, part, draft, showOrigin])
  const saving = useRef(0)
  const localPointer = useRef(initial.pointer)
  const localSaved = useRef(initial.part)
  const localWrites = useRef(Promise.resolve())
  const [recoveryId] = useState(() => crypto.randomUUID())
  const volatileEdits = useRef(false)
  useEffect(() => {
    const protectEdits = (event: BeforeUnloadEvent) => {
      if (!volatileEdits.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', protectEdits)
    return () => window.removeEventListener('beforeunload', protectEdits)
  }, [])
  function save(p: Part, manual = true, publishFile = true) {
    if (cloud) {
      if (manual) dialog('cloud')
      return
    }
    const token = ++saving.current
    if (p !== localSaved.current) volatileEdits.current = true
    const write = localWrites.current.then(async () => {
      let durable = p === localSaved.current
      if (!durable) {
        try {
          await stageRecovery('part', { id: recoveryId, name: p.name, time: Date.now(), data: encode(p) })
          durable = true
        } catch { /* A failed journal can still be followed by a successful main save. */ }
      }
      try {
        if (publishFile) {
          localPointer.current = await saveWorkspace(p, () => localPointer.current)
          localSaved.current = p
          durable = true
          await clearRecovery('part', recoveryId)
          if (token === saving.current) {
            setProtect(false)
            setSaved(true)
            if (manual) notify('已保存到本机')
          }
        } else if (!durable) throw Error('本机空间不足')
      } catch (error) {
        if (token === saving.current) {
          setSaved(false)
          setProtect(true)
          notify(
            (error instanceof WorkspaceConflict ? error.message + '。' : '保存失败。') +
              (durable ? '未提交修改已保留在「备份与恢复」。' : '修改仍在当前窗口，请立即导出工程备份。'),
          )
        }
      } finally {
        if (token === saving.current) volatileEdits.current = !durable
      }
    })
    localWrites.current = write.catch(() => {})
  }
  useEffect(() => {
    if (!suspended) document.title = ui(part.name) + ' · Solid'
  }, [language, part.name, suspended])
  useEffect(() => {
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(prefs))
    } catch {
      /* storage may be disabled */
    }
    if (!cloud && prefs.auto && !protect) save(documentPart, false)
    else if (!cloud && documentPart !== localSaved.current) save(documentPart, false, false)
  }, [documentPart, prefs, protect])
  function close() {
    parallelView(false)
    if (
      draft?.kind === 'loftCut' ||
      draft?.kind === 'sweepCut' ||
      draft?.kind === 'shell' ||
      isShellRib(draft?.kind) ||
      draft?.kind === 'mountPost' ||
      draft?.kind === 'draft'
    )
      clip(false)
    say('')
    setMenu('')
    setModal('')
    edit(undefined)
    stageSections([])
    selectSection(undefined)
    select(0)
    setMode('select')
    mark([])
    setError('')
    draw(undefined)
    setProjectionJob(undefined)
  }
  function commit(p: Part, fit = false) {
    if (!fit && position !== undefined) {
      checkedChange(p)
      return
    }
    publish(p, fit)
  }
  // Keep the candidate (including any rolled-back suffix) outside the document.
  // A repair can expose another invalid sketch. Publish only after all rebuild.
  function checkedChange(p: Part, fit = false, after?: () => void) {
    const rollback = !fit && position !== undefined ? p.features.length : undefined
    const full = rollback === undefined ? p : joinHistory(documentPart, position!, p)
    function attempt(candidate: Part) {
      let built: Shape
      try {
        built = build(candidate)
      } catch (e) {
        if (!(e instanceof ProjectionFailure)) throw e
        setProjectionJob({
          ...repairContext(candidate, e),
          onCancel: () => setProjectionJob(undefined),
          onApply: (next) => attempt(replaceSketch(candidate, next)),
        })
        return
      }
      publish(candidate, fit, built, rollback)
      after?.()
    }
    attempt(full)
  }
  function publish(p: Part, fit: boolean, built?: Shape, rollback?: number, keepDialog = false) {
    if (built?.resolvedSketches) p = { ...p, features: p.features.map((f) => resolvedFeature(f, built!)) }
    validatePart(p)
    p = resolveParameters(p)
    if (cloud && fit) {
      if (canSwitch()) openLocal(p)
      return
    }
    seek(rollback)
    setPast((s) => [...s.slice(-49), documentPart])
    setFuture([])
    reset.current = fit
    saving.current++
    setPart(p)
    setSaved(false)
    if (!keepDialog) close()
    if (fit) {
      setActiveBody(undefined)
      hide(false)
      clip(false)
      display(0)
      filterBy('')
      expand([-1])
      eng.current?.view('等轴测')
    }
  }
  function undo(redo = false) {
    const item = redo ? future[0] : past.at(-1)
    if (!item) return
    seek(undefined)
    setFuture(redo ? future.slice(1) : [documentPart, ...future])
    setPast(redo ? [...past, documentPart] : past.slice(0, -1))
    close()
    saving.current++
    setPart(item)
    setSaved(false)
    reset.current = true
  }
  function editFeature(f: Feature) {
    close()
    if (f.kind === 'sketch') {
      draw({ feature: resolvedFeature(f, shape), tool: 'select' })
      return
    }
    const target =
      activeBody !== undefined &&
      shape.bodies?.some((b) => b.id === activeBody) &&
      !part.features.some((v) => v.id === f.id) &&
      !f.face &&
      !f.newBody &&
      !['plane', 'sketch', 'stepBase'].includes(f.kind) &&
      !isManufacturing(f.kind)
        ? activeBody
        : undefined
    edit(f.imported ? f : { ...f, targetBody: f.targetBody ?? target, off: false })
    sidebar(true)
    hide(false)
    clip(false)
  }
  function accept(repair = false) {
    if (pending || (error && (!repair || !result?.repairId)) || !draft || draft.imported) return
    try {
      checkedChange(model, false, () => {
        if (isProfile(draft.kind) || isSweep(draft.kind) || isLoft(draft.kind)) eng.current?.view('等轴测')
        notify(draft.name + ' 已更新')
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : '特征无效')
      return
    }
  }
  function toggle(m: string) {
    setMenu(menu === m ? '' : m)
    search('')
  }
  function dialog(m: string) {
    if (m === 'parameters' && rolled) {
      notify('请先回到历史末尾，再编辑方程式与配置')
      return
    }
    if (rolled && m === 'delete') {
      notify('请先回到末尾，再检查受影响的特征')
      return
    }
    setMenu('')
    setModal(m)
    if (m === 'rename') name(part.name)
  }
  function pref(k: keyof typeof prefs) {
    setPrefs({ ...prefs, [k]: !prefs[k] })
  }
  function view(v: string) {
    eng.current?.view(v)
    setMenu('')
  }
  function viewOpening(host: Feature) {
    // Fit again when the full mesh replaces the clipped preview.
    if (section) reset.current = true
    clip(false)
    view((host.face!.sign > 0 ? planeViews : ['后视', '下视', '左视'])[host.p.plane])
  }
  function featureName(p: Part, prefix: string) {
    return (
      prefix +
      (1 +
        Math.max(
          0,
          ...[...p.features, ...tail]
            .filter((f) => f.name.startsWith(prefix))
            .map((f) => Number(f.name.slice(prefix.length)) || 0),
        ))
    )
  }
  function startExtrusion(p: Part, sketchId: number, kind: 'profileBoss' | 'profileCut') {
    const name = featureName(p, kind === 'profileBoss' ? '凸台-拉伸' : '切除-拉伸')
    const face = p.features.find((f) => f.id === sketchId)?.face
    const baseId =
      kind === 'profileCut' && !face && activeBody === undefined
        ? p.features.find((f) => isBase(f) && !graph.disabled.has(f.id))?.id
        : undefined
    editFeature({
      reverse: face ? (kind === 'profileCut' ? face.sign > 0 : face.sign < 0) : undefined,
      id: nextFeatureId(p),
      kind,
      name,
      sketchId,
      baseId,
      targetBody: face ? undefined : activeBody,
      p: { ...defaults[kind] },
      through: kind === 'profileCut' ? true : undefined,
    })
    setTab('特征')
    eng.current?.view('等轴测')
  }
  function loftFeature(p: Part, sketchId: number, endSketchId: number, cut = false): Feature {
    const kind = cut ? 'loftCut' : 'loft'
    const owner = p.features.find((f) => f.id === sketchId)?.face?.owner
    const base =
      p.features.find((f) => f.id === owner && isBase(f)) ??
      p.features.find((f) => isBase(f) && !graph.disabled.has(f.id))
    return {
      id: nextFeatureId(p),
      kind,
      name: featureName(p, cut ? '放样切除' : '放样'),
      baseId: cut ? base?.id : undefined,
      through: cut ? true : undefined,
      sketchId,
      endSketchId,
      p: { ...defaults[kind] },
    }
  }
  function startLoft(p: Part, first: number, last: number, cut = false) {
    editFeature(loftFeature(p, first, last, cut))
    setTab('特征')
    eng.current?.view('等轴测')
  }
  function drawSection(p: Part, first?: Feature, cut = false) {
    close()
    let offset = first ? first.p.offset + (first.p.offset > 950 ? -50 : 50) : 0
    if (cut && first) {
      // A face-based cut proceeds into the part; both profiles follow the same support.
      const axis = planeAxis[first.p.plane]
      const extent = first.face && shape.bounds?.[first.face.owner]
      const box = eng.current!.box
      const depth = extent
        ? extent[1][axis] - extent[0][axis]
        : box.max.getComponent(axis) - box.min.getComponent(axis)
      const direction = first.face?.sign ?? (first.p.offset > 0 ? 1 : -1)
      const step = Math.max(0.01, Math.min(50, depth / 2))
      offset = +(first.p.offset - direction * step).toFixed(6)
    }
    draw({
      tool: 'disk',
      loft: { first, cut },
      feature: {
        id: nextFeatureId(p),
        name: featureName(p, '草图'),
        kind: 'sketch',
        sketch: blankSketch(),
        face: first ? first.face : pickedFace?.support,
        planeId: first ? first.planeId : activePlane && chosen?.kind === 'plane' ? chosen.id : undefined,
        p: { plane: first?.p.plane ?? pickedFace?.plane ?? activePlane?.plane ?? 1, offset },
      },
    })
  }
  function insertSection(plan: Loft) {
    if (!draft) return
    const ids = loftIds(draft)
    // Place a new sketch in the widest available interval by default.
    const gaps = plan.distances.slice(1).map((d, i) => d - plan.distances[i])
    const i = gaps.indexOf(Math.max(...gaps))
    const first = earlier.find((v) => v.id === ids[i])!
    const { basis } = placement(first, earlier)
    const direction = basis.n.reduce((sum, v, k) => sum + v * plan.basis.n[k], 0)
    const offset = first.p.offset + (direction * gaps[i]) / 2
    const pool = { ...part, features: [...part.features, ...stagedSections, draft] }
    draw({
      tool: 'disk',
      loft: { first: resolvedFeature(first, shape), insert: true, cut: draft.kind === 'loftCut' },
      feature: {
        id: nextFeatureId(pool),
        name: featureName(pool, '草图'),
        kind: 'sketch',
        sketch: blankSketch(),
        face: first.face,
        planeId: first.planeId,
        p: { plane: first.p.plane, offset: +offset.toFixed(9) },
      },
    })
  }
  function startSweep(p: Part, sketchId: number, cut = false) {
    const kind = cut ? 'sweepCut' : 'sweep'
    const owner = p.features.find((f) => f.id === sketchId)?.face?.owner
    const baseId = owner ?? p.features.find((f) => isBase(f) && !graph.disabled.has(f.id))?.id
    editFeature({
      id: nextFeatureId(p),
      kind,
      baseId: cut ? baseId : undefined,
      name: featureName(p, toolNames[kind]),
      p: { ...defaults[kind] },
      sketchId,
    })
    setTab('特征')
    eng.current?.view('等轴测')
  }
  function saveSketch(feature: Feature, action?: 'profileBoss' | 'profileCut' | 'sweep' | 'sweepCut') {
    const f = { ...feature, off: false }
    const updated = f.id === nextId ? { ...part, features: [...part.features, f] } : replaceSketch(part, f)
    try {
      const guide = drawing?.loft
      if (guide) {
        if (guide.first) {
          const offsets = { ...sketchContext?.sketchOffsets }
          if (f.face) {
            const key = surfaceKey(f.face, f.p.plane)
            const support = sketchContext?.findSupport(key)
            if (!support) throw Error('请重选终点截面的支撑面')
            offsets[f.id] = support.offset + f.p.offset
          }
          if (guide.insert && draft) {
            const fs = [...earlier, f]
            const ids = loftIds(draft)
            ids.splice(-1, 0, f.id)
            const next = withLoftIds(draft, orderSections(ids, fs, offsets, shape.resolvedSketches))
            loftPlan(next, fs, offsets, shape.resolvedSketches)
            stageSections([...stagedSections, f])
            edit(next)
            selectSection(f.id)
            draw(undefined)
            return ''
          }
          loftPlan(loftFeature(updated, guide.first.id, f.id, guide.cut), updated.features, offsets)
        } else loftSection(f, updated.features)
      }
      checkedChange(updated, false, () => {
        if (guide) {
          if (guide.first) startLoft(updated, guide.first.id, f.id, guide.cut)
          else drawSection(updated, f, guide.cut)
        } else if (action === 'sweep' || action === 'sweepCut') {
          if (attachedSweep?.kind === action) editFeature(attachedSweep)
          else startSweep(updated, f.id, action === 'sweepCut')
        } else if (action) startExtrusion(updated, f.id, action)
        else {
          select(f.id)
          setTab('特征')
          sidebar(true)
        }
      })
      return ''
    } catch (e) {
      return e instanceof Error ? e.message : '无法重建关联特征'
    }
  }
  function run(k: string) {
    const e = eng.current
    setMenu('')
    if (!e || !apiReady) return
    if (k === 'sheetFlat' || k === 'cutList') {
      if (rolled || section || pending || error || draft) return notify('请完成编辑并回到完整模型')
      if (k === 'sheetFlat' && !flat) return notify('请创建与折弯历史相连的钣金实体')
      if (k === 'cutList' && !shape.cutItems?.length) return notify('请先创建结构型材')
      dialog(k)
      return
    }
    if (isManufacturing(k)) {
      if (pending || draft || section) return notify('请完成重建与当前编辑，并退出剖视')
      const available = part.features.filter((f)=>!graph.disabled.has(f.id))
      const feature:Feature = { id:nextId,kind:k,name:featureName(part,toolNames[k]),p:{...defaults[k]} }
      if (k==='surfacePatch') feature.boundary={corners:[[-30,-22,0],[30,-22,0],[30,22,8],[-30,22,8]]}
      if (k==='surfaceTrim' || k==='surfaceSew' || k==='surfaceThicken') {
        const visible = new Set(shape.surfaces?.map((s)=>s.id))
        const all=available.filter((f)=>isSurface(f.kind) && visible.has(f.id))
        const seed=all.find((f)=>f.id===selected) ?? all.at(-1)
        const next=all.find((f)=>f!==seed)
        if(!seed || (k==='surfaceSew' && !next))
          return notify(k==='surfaceSew'?'请先创建至少两张相邻曲面':'请先创建一张曲面')
        feature.surfaces=k==='surfaceSew'?[seed.id,next!.id]:[seed.id]
        if(k==='surfaceTrim') {
          const pos=shape.surfaces?.find((s)=>s.id===seed.id)?.pos
          if(pos?.length) {
            let lo=Infinity,hi=-Infinity
            for(let i=0;i<pos.length;i+=3){ lo=Math.min(lo,pos[i]);hi=Math.max(hi,pos[i]) }
            feature.p.offset=+(lo+(hi-lo)/2).toFixed(4)
          }
        }
      }
      if(k==='sheetBend' || isSheetCut(k)) {
        const end = flat && available.find((f)=>f.id===+flat[0] && isSheet(f.kind))
        if(!end) return notify('请先创建基体法兰，再添加折弯边或直法兰切口')
        feature.sheetParent=end.id
        if (isSheetCut(k)) {
          const flanges=available.filter((f)=>flat![1].featureIds.includes(f.id) && isFlange(f.kind))
          const target=flanges.find((f)=>f.id===selected) ?? flanges.at(-1)!
          feature.sheetFlange=target.id
          feature.p.x=(target.kind==='sheetBase' ? target.p.d : target.p.length)/2
          if (k==='sheetCut') feature.sheetContour=[[-4,-4],[4,-4],[4,0],[0,4],[-4,4]]
        }
      }
      if(k==='weldMember') {
        const line=chosen?.sketch?.curves.find((c)=>c.type==='line')
        const offset=available.filter((f)=>f.kind==='weldMember').length*30
        feature.memberPath={points:[[0,offset,10],[85,offset,10]],line:line?{sketch:chosen!.id,curve:line.id}:undefined}
      }
      if(k==='weldTrim') {
        const members=available.filter((f)=>f.kind==='weldMember')
        const target=members.find((f)=>f.id===selected) ?? members[0]
        if(!target) return notify('请先创建需要裁切的结构型材')
        feature.endTrim={member:target.id,end:'end'}
        feature.p.length=5
      }
      editFeature(feature)
      return
    }
    if (k === 'spaceSweep' || k === 'guidedLoft' || k === 'pathRib') {
      if (pending || section || draft) return notify('请完成重建与当前编辑，并退出剖视')
      const available = part.features.filter((f)=>!graph.disabled.has(f.id))
      const sketches = available.filter((f)=>f.sketch)
      const host = available.find((f)=>f.id===selected && f.kind==='shell' && !f.through) ??
        available.slice().reverse().find((f)=>f.kind==='shell' && !f.through)
      if (k==='guidedLoft' && sketches.length<2) return notify('请先保存至少两个闭合截面草图')
      if (k==='pathRib' && !host) return notify('请先创建带内底面的抽壳')
      const feature: Feature = { id:nextId,kind:k,name:featureName(part,toolNames[k]),p:{...defaults[k]} }
      if (k==='spaceSweep') {
        feature.spaceSweep={path:[[0,0,0],[0,0,45],[45,0,45],[45,36,45]]}
        feature.newBody=!!shape.volume || undefined
      } else if (k==='guidedLoft') {
        feature.guidedLoft={sections:sketches.slice(-2).map((f)=>f.id),start:0,end:0}
        feature.newBody=!!shape.volume || undefined
      } else {
        feature.baseId=host!.id
        feature.ribPath={path:[[-8,0],[8,4]],root:0}
      }
      editFeature(feature)
      return
    }
    if (k === 'edgeChain') {
      if (section || pending) return notify('请等待重建并关闭剖面视图')
      const selected = picks.flatMap((p)=>p.kind==='edge' && p.ref ? [p] : [])
      if (!selected.length) {
        filterPick('edge')
        return notify('请先选边。分叉处可用 Shift 点选下一条边')
      }
      const sides = (edge: (typeof selected)[number]) => edge.ref!.segment ??
        [edge.ref!.a,edge.ref!.b].filter(Boolean).map((axis)=>edge.ref!.owner+'/'+axis)
      const face = selected.length>1 ? sides(selected[0]).find((key)=>selected.every((p)=>sides(p).includes(key))) : undefined
      const all = [...(e.topology?.selectable.values() ?? [])].filter((p)=>p.ref && (!face||sides(p).includes(face)))
      const chain = [...selected]
      for (const edge of chain) for (const end of edge.corners) {
        const candidates = all.filter((p)=>!chain.includes(p) && p.corners.some((v)=>v.index===end.index))
        if (candidates.length===1 && chain.length<32) chain.push(candidates[0])
      }
      setPicks(chain)
      return notify(chain.length===selected.length ? '边链已到端点或分叉，请用 Shift 指定下一条边' : '已选择 '+chain.length+' 条连续边')
    }
    if (k === 'bodyBoolean') {
      const list = shape.bodies ?? []
      const target = list.find((b) => b.id === activeBody) ?? list[0]
      const tool = list.find((b) => b.id !== target?.id)
      if (!target || !tool) return notify('请先创建至少两个独立实体')
      editFeature({
        id: nextId,
        kind: k,
        name: featureName(part, '实体布尔'),
        targetBody: target.id,
        toolBody: tool.id,
        p: { ...defaults.bodyBoolean },
      })
      return
    }
    if (['sketch', 'line', 'rect', 'centerRect', 'disk', 'arc', 'slot', 'dimension'].includes(k)) {
      const tool: Tool = k === 'sketch' ? 'select' : (k as Tool)
      if (picks.length && (!pickedFace?.support || section || pending)) {
        notify(section ? '请先关闭剖面视图' : (pickedFace?.issue ?? '请先选择一个可用的实体平面'))
        return
      }
      const target = pickedFace
        ? undefined
        : chosen?.sketch
          ? chosen
          : part.features.find((f) => f.id === chosen?.sketchId)
      if (k === 'dimension' && !target) {
        notify('请先选择要标注的草图')
        return
      }
      const existing = k !== 'sketch' && target
      close()
      draw({
        tool,
        feature: (existing && resolvedFeature(existing, shape)) || {
          id: nextId,
          name: featureName(part, '草图'),
          kind: 'sketch',
          sketch: blankSketch(),
          face: pickedFace?.support,
          p: { plane: pickedFace?.plane ?? activePlane?.plane ?? 1, offset: 0 },
          planeId: activePlane && chosen?.kind === 'plane' ? chosen.id : undefined,
        },
      })
      return
    }
    if (isLoft(k)) {
      const cut = k === 'loftCut'
      if (cut && (!shape.volume || !part.features.some((f) => isBase(f) && !graph.disabled.has(f.id)))) {
        notify('放样切除需要先创建实体')
        return
      }
      if (picks.length && (!pickedFace?.support || section || pending)) {
        notify('请先选择一个可用的实体平面')
        return
      }
      if (activePlane || pickedFace) return drawSection(part, undefined, cut)
      const sections = part.features.filter((f) => {
        if (
          cut &&
          f !== chosen &&
          part.features.some(
            (child) =>
              child.sketchId === f.id || child.endSketchId === f.id || child.middleSketchIds?.includes(f.id),
          )
        )
          return false
        if (!f.sketch || graph.disabled.has(f.id)) return false
        try {
          loftSection(f, part.features, shape.sketchOffsets, shape.resolvedSketches)
          return true
        } catch {
          return false
        }
      })
      const first = chosen && sections.includes(chosen) ? chosen : sections.at(-1)
      if (!first) return drawSection(part, undefined, cut)
      for (const other of sections.slice().reverse()) {
        if (other === first) continue
        const [a, b] = first === chosen ? [first, other] : [other, first]
        try {
          loftPlan(
            loftFeature(part, a.id, b.id, cut),
            part.features,
            shape.sketchOffsets,
            shape.resolvedSketches,
          )
        } catch {
          continue
        }
        return startLoft(part, a.id, b.id, cut)
      }
      return drawSection(part, resolvedFeature(first, shape), cut)
    }
    if (k === 'sweepCut') {
      if (!shape.volume || !part.features.some((f) => isBase(f) && !graph.disabled.has(f.id))) {
        notify('扫描切除需要先创建实体')
        return
      }
      if (picks.length && (!pickedFace?.support || section || pending)) {
        notify('请先选择一个可用的实体平面')
        return
      }
      const path = chosen?.sketch
        ? chosen
        : part.features
            .filter(
              (f) =>
                f.sketch &&
                !graph.disabled.has(f.id) &&
                !part.features.some(
                  (v) => v.sketchId === f.id || v.endSketchId === f.id || v.middleSketchIds?.includes(f.id),
                ),
            )
            .at(-1)
      if (!activePlane && !pickedFace && path) {
        if (graph.disabled.has(path.id)) return notify('请先解除路径草图压缩')
        return startSweep(part, path.id, true)
      }
      close()
      draw({
        tool: 'line',
        sweepCut: true,
        feature: {
          id: nextId,
          kind: 'sketch',
          name: featureName(part, '切除路径'),
          sketch: blankSketch(),
          face: pickedFace?.support,
          p: { plane: pickedFace?.plane ?? activePlane?.plane ?? 1, offset: 0 },
          planeId: activePlane && chosen?.kind === 'plane' ? chosen.id : undefined,
        },
      })
      return
    }
    if (k === 'sweep') {
      if (activePlane || pickedFace) {
        run('line')
        return
      }
      const path = chosen?.sketch
        ? chosen
        : part.features.filter((f) => f.sketch && !graph.disabled.has(f.id)).at(-1)
      if (!path) {
        run('line')
        return
      }
      if (graph.disabled.has(path.id)) {
        notify('请先解除路径草图压缩')
        return
      }
      startSweep(part, path.id)
      return
    }
    if (k === 'studio') {
      if (!shape.pos.length || draft || pending || error) return notify('请先完成实体建模')
      dialog('studio')
      return
    }
    if (k === 'meshWorkspace') {
      if (draft) return notify('请先完成当前特征编辑')
      if (!documentPart.meshCopy && (pending || error || (!shape.pos.length && !shape.surfaces?.length)))
        return notify('请先完成实体或曲面建模')
      dialog('meshWorkspace')
      return
    }
    if (k === 'precise') {
      if (!shape.volume || draft || pending || error || section) {
        if (section) return notify('请先关闭剖面视图')
        notify('请先完成实体建模')
        return
      }
      setStepFile(undefined)
      dialog('precise')
      return
    }
    if (k === 'drawing') {
      if (rolled || section) return notify('请回到特征末尾并关闭三维剖面')
      if (!shape.volume || draft || pending || error) return notify('请先完成实体建模')
      dialog('drawing')
      return
    }
    if (k === 'draft') {
      if (!shape.volume) return notify('拔模需要先创建实体')
      if (section || pending) return notify(section ? '请先关闭剖面视图' : '请等待重建完成')
      if (picks.length && !pickedFace?.support) return notify('请选择一个外平面作为中性面')
      const active = part.features.filter((f) => !graph.disabled.has(f.id))
      const stock = active.filter((f) => !['sketch', 'plane'].includes(f.kind))
      const base = stock[0]
      if (stock.length !== 1 || !['box', 'circle', 'profileBoss'].includes(base.kind))
        return notify('请先回退到单个实心矩形或圆形拉伸体，再添加拔模')
      const source = base.kind === 'profileBoss' ? active.find((f) => f.id === base.sketchId)! : base
      const normal = placement(source, active).basis.n
      const directions = [-normal[1], normal[2], normal[0]]
      const plane = directions.findIndex((n) => Math.abs(n) > 1 - 1e-10)
      if (plane < 0) return notify('暂不支持倾斜拉伸体')
      const sign = Math.sign(directions[plane]) * (base.reverse ? 1 : -1)
      const target = pickedFace ?? e.topology?.surfaces.get([base.id, plane, sign].join('/'))
      if (!target?.support || target.owner !== base.id) return notify('请选择拉伸体的外平面作为中性面')
      editFeature({
        kind: k,
        id: nextId,
        name: featureName(part, '拔模'),
        face: target.support,
        p: { ...defaults.draft, plane: target.plane! },
      })
      return
    }
    if (k === 'polar' && draft?.kind === 'radialRib') {
      edit({ ...draft, arcPattern: draft.arcPattern ?? { count: 6, angle: 360, skip: [] } })
      return
    }
    if (k === 'polar' && chosen?.kind === 'radialRib') {
      if (graph.disabled.has(chosen.id)) return notify('请先恢复加强筋和所属抽壳')
      editFeature({ ...chosen, arcPattern: chosen.arcPattern ?? { count: 6, angle: 360, skip: [] } })
      return
    }
    if (k === 'linear' && chosen?.kind === 'shellRib') {
      const shell = shape.shells?.[chosen.baseId!]
      if (!shell || graph.disabled.has(chosen.id)) return notify('请先恢复加强筋和所属抽壳')
      editFeature(patternRib(chosen, shell))
      return
    }
    if (isShellRib(k) || k === 'mountPost') {
      if (section || pending) return notify(section ? '请先关闭剖面视图' : '请等待重建完成')
      const host = part.features.find((f) => f.kind === 'shell' && !graph.disabled.has(f.id))
      if (!host || host.through)
        return notify((k === 'mountPost' ? '安装柱' : '加强筋') + '需要单端开口的壳体，请先抽壳')
      const shell = shape.shells?.[host.id]
      if (!shell) return notify('请先重建抽壳')
      const onFloor = isShellFloor(host)
      if (picks.length && !onFloor) return notify('请选择壳体内底面，或先清除选择')
      if (k === 'mountPost') {
        const d = Math.min(
          12,
          shell.width * 0.25,
          shell.length * 0.25,
          ...(shell.taper?.far.map((n) => n * 0.25) ?? []),
        )
        const h = Math.min(14, shell.depth * 0.65)
        const p = {
          ...defaults.mountPost,
          diameter: d,
          bore: Math.min(5, d / 2),
          h,
          depth: Math.min(10, h * 0.8),
          x: 0,
          y: 0,
        }
        if (onFloor && shape.bounds?.[host.id]) {
          const [lo, hi] = shape.bounds[host.id]
          const [cx, cy] = localPoint(
            host.p.plane,
            lo.map((v, i) => (v + hi[i]) / 2),
          )
          const [x, y] = localPoint(host.p.plane, pickPoint.current)
          p.x = +(x - cx).toFixed(1)
          p.y = +(y - cy).toFixed(1)
        }
        editFeature({
          kind: k,
          id: nextId,
          name: featureName(part, '安装柱'),
          baseId: host.id,
          p,
          through: false,
        })
        return
      }
      if (k === 'radialRib' && !shell.circular) return notify('径向加强筋需要圆形壳体')
      if (shell.circular) {
        const post =
          chosen && centeredPost(chosen) && chosen.baseId === host.id && !graph.disabled.has(chosen.id)
            ? chosen
            : undefined
        const radius = Math.min(shell.width, shell.taper?.far[0] ?? shell.width) / 2
        const p = {
          ...defaults.radialRib,
          inner: +(radius * 0.4).toFixed(3),
          h: Math.min(12, shell.depth * 0.6, post?.p.h ?? Infinity),
          thickness: Math.min(3, radius * 0.1, post ? post.p.diameter / 3 : Infinity),
          azimuth: 30,
        }
        if (onFloor && shape.bounds?.[host.id]) {
          const [lo, hi] = shape.bounds[host.id]
          const [cx, cy] = localPoint(
            host.p.plane,
            lo.map((x, i) => (x + hi[i]) / 2),
          )
          const [x, y] = localPoint(host.p.plane, pickPoint.current)
          p.azimuth = +((Math.atan2(y - cy, x - cx) * 180) / Math.PI).toFixed(1)
        }
        editFeature({
          kind: 'radialRib',
          id: nextId,
          name: featureName(part, '径向加强筋'),
          baseId: host.id,
          postId: post?.id,
          p,
        })
        return
      }
      const p = { ...defaults.shellRib }
      const [w, d] = shell.taper?.far ?? [shell.width, shell.length]
      const existing = part.features.filter((f) => !graph.disabled.has(f.id))
      const centered = existing
        .filter((f) => f.kind === 'shellRib')
        .flatMap((f) => ribMembers(f, shell))
        .filter((f) => Math.abs(f.p.offset) <= (f.p.thickness + p.thickness) / 2)
      const hole = existing.find((f) => f.kind === 'drill' && f.face?.owner === host.id)
      if (
        centered.some((f) => f.p.axis === 0) ||
        (!centered.length && hole && Math.abs(hole.p.y) < Math.abs(hole.p.x))
      )
        p.axis = 1
      p.h = Math.min(p.h, shell.depth * 0.6)
      p.thickness = Math.min(p.thickness, Math.min(w, d) * 0.1)
      if (onFloor && shape.bounds?.[host.id]) {
        const [lo, hi] = shape.bounds[host.id]
        const center = localPoint(
          host.p.plane,
          lo.map((v, i) => (v + hi[i]) / 2),
        )
        const pt = localPoint(host.p.plane, pickPoint.current)
        p.offset = +(pt[1 - p.axis] - center[1 - p.axis]).toFixed(1)
      } else if (centered.some((f) => f.p.axis === p.axis)) p.offset = +((p.axis ? w : d) / 4).toFixed(1)
      editFeature({ kind: k, id: nextId, name: featureName(part, '加强筋'), baseId: host.id, p })
      return
    }
    if (k === 'shell') {
      if (!shape.volume) return notify('抽壳需要先创建实体')
      if (section || pending) return notify(section ? '请先关闭剖面视图' : '请等待重建完成')
      const [first, second] = picks
      const pair =
        picks.length === 2 &&
        first.kind === 'face' &&
        second.kind === 'face' &&
        first.support &&
        second.support &&
        first.owner === second.owner &&
        first.plane === second.plane &&
        first.sign === -second.sign
      const adjacent = picks.length === 2 && first.kind === 'face' && second.kind === 'face' &&
        !!first.support && !!second.support && first.plane !== undefined && second.plane !== undefined &&
        first.plane !== second.plane && first.owner === second.owner
      if (picks.length && !pickedFace?.support && !pair && !adjacent)
        return notify('请选主开口面，可用 Shift 加选相对面或相邻面')
      const active = part.features.filter((f) => !graph.disabled.has(f.id))
      const base = active.find((f) => ['box', 'circle', 'profileBoss'].includes(f.kind))
      if (
        !base ||
        active.some((f) => f !== base && !['sketch', 'plane', 'edgeRound', 'round', 'draft'].includes(f.kind))
      )
        return notify('请在单个矩形或圆形拉伸体上抽壳，先回退到孔和其他加工之前')
      const taper = active.find((f) => f.kind === 'draft')
      const axial = active.find((f) => f.kind === 'edgeRound')?.edges?.[0]
      const initial = base.kind === 'profileBoss' ? active.find((f) => f.id === base.sketchId)! : base
      const preferred =
        taper?.p.plane ??
        (axial && axial.b
          ? planeAxis.indexOf(5 - Math.abs(axial.a) - Math.abs(axial.b))
          : placement(initial, active).plane)
      const preferredSign = taper ? taper.face!.sign * (taper.reverse ? -1 : 1) : 1
      const surfaces = [...(e.topology?.surfaces.values() ?? [])].filter((f) => f.owner === base.id)
      const target =
        (pair || adjacent) && first.kind === 'face'
          ? first
          : (pickedFace ??
            surfaces.find((f) => f.plane === preferred && f.sign === preferredSign) ??
            surfaces[0])
      if (!target?.support || target.owner !== base.id) return notify('请选择拉伸体的外平面作为开口')
      let openings: number[] = []
      if (adjacent && second.kind === 'face') {
        const frame = planeFrame(target.plane!), normal = planeFrame(second.plane!).n
        const dot = (axis: number[]) => axis.reduce((s,n,i)=>s+n*normal[i]*second.sign,0)
        const u = dot(frame.u), v = dot(frame.v)
        openings = [Math.abs(u) > 0.5 ? (u < 0 ? 0 : 1) : (v < 0 ? 2 : 3)]
      }
      editFeature({
        kind: 'shell',
        id: nextId,
        name: featureName(part, '抽壳'),
        through: !!pair,
        face: target.support,
        p: { ...defaults.shell, plane: target.plane! },
        sideShell: openings.length ? { walls:[2,2,2,2],openings } : undefined,
      })
      return
    }
    if (k === 'drill') {
      if (!pickedFace?.support || section || pending) {
        if (!shape.volume) {
          notify('请先创建实体')
          return
        }
        if (section) clip(false)
        filterPick('face')
        notify(pickedFace?.issue ?? '请单击孔心所在的外平面，再选择孔向导')
        return
      }
      const plane = pickedFace.plane ?? 1
      const [x, y] = projectPoint(pickedFace.basis ?? planeFrame(plane), pickPoint.current).map(
        (n) => Math.round(n * 10) / 10,
      )
      editFeature({
        id: nextId,
        kind: 'drill',
        face: pickedFace.support,
        name: featureName(part, '孔向导'),
        through: true,
        p: { ...defaults.drill, x, y, plane },
      })
      return
    }
    if ((k === 'round' || k === 'bevel') && picks.length) {
      const edges = picks.flatMap((p) => (p.kind === 'edge' && p.ref ? [p.ref] : []))
      if (section || pending || edges.length !== picks.length) {
        notify('请选择可识别的直边、孔口或圆边，Shift 可多选')
        return
      }
      const kind = k === 'round' ? 'edgeRound' : 'edgeBevel'
      editFeature({
        id: nextId,
        kind,
        name: featureName(part, toolNames[k]),
        p: { ...defaults[kind] },
        edges,
      })
      return
    }
    if ((k === 'spin' || k === 'groove') && chosen?.sketch) {
      const axisId = chosen.sketch.curves.find((v) => v.construction && v.type === 'line')?.id
      if (!axisId) {
        notify('请先在草图内绘制构造直线作为旋转轴')
        return
      }
      const baseId =
        k === 'groove' ? part.features.find((f) => isBase(f) && !graph.disabled.has(f.id))?.id : undefined
      if (k === 'groove' && !baseId) {
        notify('请先创建实体')
        return
      }
      const kind = k === 'spin' ? 'revolveBoss' : 'revolveCut'
      editFeature({
        id: nextId,
        kind,
        axisId,
        baseId,
        name: featureName(part, toolNames[k]),
        sketchId: chosen.id,
        p: { ...defaults[kind] },
      })
      return
    }
    if ((k === 'box' || k === 'cut') && chosen?.sketch) {
      if (graph.disabled.has(chosen.id)) {
        notify('请先解除草图压缩')
        return
      }
      if (k === 'cut' && !shape.volume) {
        notify('请先创建实体')
        return
      }
      const issue = contours(resolvedFeature(chosen, shape).sketch!).error
      if (issue) {
        notify(issue)
        return
      }
      startExtrusion(part, chosen.id, k === 'cut' ? 'profileCut' : 'profileBoss')
      return
    }
    switch (k) {
      case 'select':
        filterPick('auto')
        close()
        return
      case 'grid':
        pref('grid')
        return
      case 'axes':
        setOrigin(!showOrigin)
        return
      case 'material':
      case 'mass':
        if (k === 'mass' && (pending || error)) {
          notify('请等待有效模型完成重建')
          return
        }
        dialog(k)
        return
      case 'measure':
        mark([])
        select(0)
        setMode(mode === k ? 'select' : k)
        return
      case 'section':
        select(0)
        clip(!section)
        return
      case 'home':
        view('等轴测')
        return
      case 'fit':
        e.fit()
        return
      case 'zoomIn':
        e.magnify(1.25)
        return
      case 'zoomOut':
        e.magnify(0.8)
        return
      case 'pan':
      case 'rotate':
        setMode(mode === k ? 'select' : k)
        return
      case 'style':
        display((style + 1) % 4)
        return
      case 'hide':
        hide(!hidden)
        return
      case 'panel':
        sidebar(!side)
        return
      case 'full':
        if (document.fullscreenElement) document.exitFullscreen()
        else document.documentElement.requestFullscreen().catch(() => notify('当前浏览器不支持全屏'))
        return
    }
    if (['round', 'bevel'].includes(k)) {
      if (shape.volume && e.topology?.selectable.size && !part.features.some((f) => f.kind === k)) {
        filterPick('edge')
        notify('请单击外边后选择' + toolNames[k] + '，Shift 可多选')
        return
      }
      const f = part.features.find((f) => f.kind === k)
      if (f) {
        editFeature(f)
        return
      }
      if (!part.features.some((f) => (k === 'round' ? f.kind === 'box' : f.kind === 'circle'))) {
        notify(
          k === 'round' ? '请先创建矩形凸台，再为四角添加圆角' : '请先创建圆形凸台，再为圆周边缘添加倒角',
        )
        return
      }
    }
    if (['mirror', 'polar', 'linear', 'groove', 'cut', 'hole'].includes(k) && !shape.volume) {
      notify('请先创建实体')
      return
    }
    const kind = k
    const p = { ...defaults[kind] }
    const planeId =
      kind !== 'plane' && 'plane' in p && activePlane && chosen?.kind === 'plane' ? chosen.id : undefined
    const source = isPattern(kind)
      ? chosen && canCopy(chosen) && !graph.disabled.has(chosen.id)
        ? chosen
        : part.features.filter((f) => canCopy(f) && !graph.disabled.has(f.id)).at(-1)
      : undefined
    if ('plane' in p && activePlane) {
      p.plane = activePlane.plane
      p.offset = planeId ? 0 : activePlane.offset
      if (kind === 'plane' && activePlane.tilt !== undefined)
        Object.assign(p, { tilt: activePlane.tilt, azimuth: activePlane.azimuth })
    }
    if (k === 'hole' && !activePlane) p.offset = e.box.max.y
    const label =
      kind === 'box' || kind === 'circle' ? '凸台-拉伸' : kind === 'cut' ? '切除-拉伸' : toolNames[k]
    editFeature({ kind, p, id: nextId, name: featureName(part, label), planeId, sourceId: source?.id })
  }
  function removeOrToggle(remove: boolean) {
    if (!chosen) return
    if (rolled) {
      notify('请先回到末尾，再处理完整的特征关联')
      return
    }
    const updated = remove
      ? removeBranch(part, chosen.id)
      : {
          ...part,
          features: part.features.map((f) => (f === chosen ? { ...f, off: !f.off } : f)),
        }
    try {
      checkedChange(updated)
    } catch (e) {
      notify(e instanceof Error ? e.message : '存在依赖特征，请先处理关联特征')
    }
  }
  useEffect(() => {
    if (suspended) return
    function key(ev: KeyboardEvent) {
      if (drawing) return
      const cmd = ev.ctrlKey || ev.metaKey,
        k = ev.key.toLowerCase()
      if (k === 'escape') {
        if (menu) setMenu('')
        else if (modal) setModal('')
        else if (rolled && !draft) rollTo(documentPart.features.length)
        else close()
        return
      }
      if (modal) return
      if (cmd && k === 'k') {
        ev.preventDefault()
        toggle('search')
        return
      }
      if (ev.target instanceof HTMLInputElement && ev.target.type !== 'range') return
      if (cmd && k === 's') {
        ev.preventDefault()
        save(documentPart)
        return
      }
      if (cmd && (k === 'z' || k === 'y')) {
        ev.preventDefault()
        undo(ev.shiftKey || k === 'y')
        return
      }
      if (k === 'f') run('fit')
      if (k === ' ') {
        ev.preventDefault()
        toggle('view')
      }
      if (k === 'delete' && chosen) dialog('delete')
    }
    const outside = (ev: MouseEvent) => {
      if (!(ev.target as HTMLElement).closest('[data-menu]')) setMenu('')
    }
    window.addEventListener('keydown', key)
    window.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('pointerdown', outside)
    }
  })
  function point(ev: React.PointerEvent) {
    const r = el.current!.getBoundingClientRect()
    return [ev.clientX - r.left, ev.clientY - r.top]
  }
  function down(ev: React.PointerEvent<HTMLDivElement>) {
    const [x, y] = point(ev)
    setHover(undefined)
    drag.current = { x, y, u: x, v: y, pan: ev.button === 1 || ev.shiftKey || mode === 'pan', moved: false }
    ev.currentTarget.setPointerCapture(ev.pointerId)
  }
  function move(ev: React.PointerEvent) {
    const e = eng.current!,
      [x, y] = point(ev),
      d = drag.current
    if (d) {
      if (!d.moved && Math.hypot(x - d.x, y - d.y) < 3) return
      d.moved = true
      if (d.pan) e.pan(x - d.u, y - d.v)
      else e.orbit(x - d.u, y - d.v)
      d.u = x
      d.v = y
    } else {
      if (draft || pending) return
      const hit = e.hit(x, y, mode === 'measure' ? 'auto' : pickFilter)
      setHover(hit?.pick)
      if (hit) coord(hit.point.toArray())
    }
  }
  function up(ev: React.PointerEvent) {
    const e = eng.current!,
      [x, y] = point(ev),
      d = drag.current
    drag.current = null

    if (!d) return
    if (d.moved) return
    if (pending || draft) return
    const hit = e.hit(x, y, mode === 'measure' ? 'auto' : pickFilter)
    if (mode === 'measure') {
      if (hit) mark(points.length === 2 ? [hit.point.toArray()] : [...points, hit.point.toArray()])
      return
    }
    if (!hit) {
      select(e.surfaceId(x,y))
      return
    }
    pickPoint.current = hit.point.toArray()
    const obj = hit.pick
    const next =
      ev.shiftKey || ev.ctrlKey || ev.metaKey
        ? picks.includes(obj)
          ? picks.filter((p) => p !== obj)
          : [...picks, obj]
        : [obj]
    setPicks(next)
    setHover(undefined)
    selectFeature(next.length === 1 && next[0].kind === 'face' ? Math.max(0, next[0].owner) : 0)
    coord(hit.point.toArray())
  }
  const normalizedQuery = query.trim().toLowerCase()
  const commands = Object.keys(toolNames).filter((k) =>
    [ui(toolNames[k]), toolNames[k], k, k === 'studio' ? ui('产品图 png') : '']
      .some((label) => label.toLowerCase().includes(normalizedQuery)),
  )
  const active = (k: string) =>
    (mode === k && !(k === 'select' && draft)) ||
    (k === 'section' && section) ||
    (k === 'grid' && prefs.grid) ||
    (k === 'axes' && showOrigin) ||
    draft?.kind === k ||
    (draft?.kind === 'radialRib' && k === 'shellRib') ||
    (draft?.kind === 'edgeRound' && k === 'round') ||
    (draft?.kind === 'edgeBevel' && k === 'bevel') ||
    (draft?.kind === 'revolveBoss' && k === 'spin') ||
    (draft?.kind === 'revolveCut' && k === 'groove') ||
    (draft?.kind === 'profileBoss' && k === 'box') ||
    (draft?.kind === 'profileCut' && k === 'cut')
  const pop = (id: string, children: React.ReactNode) =>
    menu === id ? <div className={'pop ' + id}>{children}</div> : null
  const fold = (id: number) => expand(open.includes(id) ? open.filter((x) => x !== id) : [...open, id])
  function moveFeature(id: number, slot: number) {
    if (rolled || draft || pending) return
    try {
      const p = reorderFeature(documentPart, id, slot)
      if (p !== documentPart) checkedChange(p, false, () => select(id))
    } catch (e) {
      notify(e instanceof Error ? e.message : '特征无法重排')
    }
  }
  function row(id: number, k: string, label: string, sub = false, f?: Feature) {
    const pattern = f?.ribPattern ?? f?.arcPattern
    const nested =
      id === -1 ||
      id === -5 ||
      (!!f && ['box', 'base', 'arch', 'boss', 'bore', 'cut', 'spin', 'circle', 'groove'].includes(k))
    if (id !== -1 && !label.toLowerCase().includes(filter.toLowerCase())) return null
    const click = () => {
      if (id === -3) dialog('material')
      else if (id === -1) fold(-1)
      else select(id === selected ? 0 : id)
    }
    return (
      <React.Fragment key={id}>
        <div
          className={
            'row ' +
            (id === selected ? 'picked ' : '') +
            (graph.disabled.has(id) ? 'off ' : '') +
            (sub ? 'sub' : '')
          }
          onClick={click}
          draggable={!!f && !rolled && !draft && !filter}
          onDragStart={(e) => {
            if (f) {
              e.dataTransfer.setData('application/solid-feature', String(id))
              e.dataTransfer.effectAllowed = 'move'
            }
          }}
          onDragOver={(e) => {
            if (
              f &&
              !rolled &&
              !draft &&
              !filter &&
              e.dataTransfer.types.includes('application/solid-feature')
            ) {
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
            }
          }}
          onDrop={(e) => {
            if (
              !f ||
              rolled ||
              draft ||
              filter ||
              !e.dataTransfer.types.includes('application/solid-feature')
            )
              return
            e.preventDefault()
            const box = e.currentTarget.getBoundingClientRect()
            moveFeature(
              Number(e.dataTransfer.getData('application/solid-feature')),
              part.features.indexOf(f) + (e.clientY > box.top + box.height / 2 ? 1 : 0),
            )
          }}
          onDoubleClick={() => {
            if (f) editFeature(f)
            else if (id <= -10) view(planeViews[-10 - id])
          }}
          onContextMenu={(ev) => {
            ev.preventDefault()
            select(id)
          }}
        >
          {nested ? (
            <button
              className="disclose"
              onClick={(ev) => {
                ev.stopPropagation()
                fold(id)
              }}
            >
              {open.includes(id) ? <ChevronDown /> : <ChevronRight />}
            </button>
          ) : (
            <span className="spacer" />
          )}
          {k === 'folder' ? (
            <FolderClosed size={17} color="#aa7b2c" fill="#ffdb88" />
          ) : (
            <Icon k={k} size={19} />
          )}
          <span className="label">{ui(label)}</span>
          {pattern && !graph.disabled.has(id) && (
            <span className="rib-badge" title={ui('阵列中实际生成的加强筋数量')}>
              ×{pattern.count - pattern.skip.length}
            </span>
          )}
          {f && graph.disabled.has(id) && (
            <span className="state-tag" title={graph.blocked.get(id)}>
              {ui(f.needsSource ? '待修复' : f.off ? '已压缩' : '联动停用')}
            </span>
          )}
          {f && id === selected && !rolled && !draft && (
            <>
              <button
                type="button"
                className="rowact"
                title={ui('上移特征')}
                disabled={part.features[0]?.id === id}
                onClick={(e) => {
                  e.stopPropagation()
                  moveFeature(id, part.features.indexOf(f) - 1)
                }}
              >
                <ChevronUp />
              </button>
              <button
                type="button"
                className="rowact"
                title={ui('下移特征')}
                disabled={part.features.at(-1)?.id === id}
                onClick={(e) => {
                  e.stopPropagation()
                  moveFeature(id, part.features.indexOf(f) + 2)
                }}
              >
                <ChevronDown />
              </button>
            </>
          )}
          {id === -5 && (
            <button
              className="rowact"
              onClick={(ev) => {
                ev.stopPropagation()
                hide(!hidden)
              }}
            >
              {hidden ? <EyeOff /> : <Eye />}
            </button>
          )}
          {f && (
            <button
              className="rowact"
              onClick={(ev) => {
                ev.stopPropagation()
                editFeature(f)
              }}
            >
              <Pencil />
            </button>
          )}
        </div>
        {nested &&
          open.includes(id) &&
          id !== -1 &&
          (f ? (
            <button className="child" onClick={() => editFeature(f)}>
              <Icon k="sketch" size={15} />
              {ui('草图')}
              {
                part.features.filter(
                  (v) =>
                    v.id <= id &&
                    ['box', 'base', 'arch', 'boss', 'bore', 'cut', 'spin', 'circle', 'groove'].includes(
                      v.kind,
                    ),
                ).length
              }
            </button>
          ) : (
            shape.bodies?.map((body) => (
              <BodyRow
                key={body.id}
                body={body}
                active={activeBody === body.id}
                choose={() => {
                  setActiveBody(body.id)
                  notify('操作目标 · ' + body.name)
                }}
                change={(name, hidden) =>
                  commit({ ...part, bodyOptions: { ...part.bodyOptions, [body.id]: { name, hidden } } })
                }
              />
            ))
          ))}
      </React.Fragment>
    )
  }
  const tree = (
    <>
      <div className="side-title">
        <strong>{ui('设计树')}</strong>
        <span className="grow" />
        <button title={ui('折叠所有特征')} onClick={() => expand([-1])}>
          <ChevronsDownUp />
        </button>
        <button title={ui('隐藏设计树')} onClick={() => sidebar(false)}>
          <PanelLeftClose />
        </button>
      </div>
      <div className="filter">
        <Search size={15} />
        <input placeholder={ui('过滤设计树')} value={filter} onChange={(e) => filterBy(e.target.value)} />
        {filter && (
          <button onClick={() => filterBy('')}>
            <X size={14} />
          </button>
        )}
      </div>
      <div className="tree-scroll">
        <div className="tree">
          {row(-1, 'partBox', part.name)}
          {(open.includes(-1) || filter) && (
            <div className="branch">
              {ui(row(-5, 'folder', '实体 (' + shape.solids + ')', true))}
              {row(-3, 'material', materials[part.material].name, true)}
              {planes.map((label, i) => row(-10 - i, 'plane' + i, label, true))}
              {ui(row(-4, 'origin', '原点', true))}
              {part.features.map((f) => row(f.id, f.kind, f.name, true, f))}
              {!filter && (
                <>
                  <div className="rollback" title={ui('当前特征位置')}>
                    <span />
                  </div>
                  {tail.map((f) => (
                    <button
                      className="later-row"
                      key={f.id}
                      onClick={() => rollTo(documentPart.features.indexOf(f) + 1)}
                      title={ui('前进到 ' + f.name)}
                    >
                      <Icon k={f.kind} size={18} />
                      {ui(f.name)}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
        {chosen && (parents.length > 0 || children.length > 0 || graph.blocked.has(chosen.id)) && (
          <div ref={linksPanel} className="links">
            <strong>{ui('特征关联')}</strong>
            {graph.blocked.has(chosen.id) && <p>{ui(graph.blocked.get(chosen.id))}</p>}
            {parents.length > 0 && (
              <div>
                {ui('依赖于')}
                {parents.map((f) => (
                  <button key={f.id} onClick={() => select(f.id)}>
                    {ui(f.name)}
                  </button>
                ))}
              </div>
            )}
            {children.length > 0 && (
              <div>
                {ui('影响')}
                {children.map((f) => (
                  <button key={f.id} onClick={() => select(f.id)}>
                    {ui(f.name)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {!!documentPart.features.length && (
        <div className={'history-control ' + (rolled ? 'active' : '')}>
          <div>
            <strong>{ui('特征历史')}</strong>
            {chosen && !rolled && !!(parents.length + children.length) && (
              <button onClick={() => linksPanel.current?.scrollIntoView({ block: 'nearest' })}>
                {ui('关联 ')}{parents.length + children.length}
              </button>
            )}
            <span className="grow" />
            {part.features.length} / {documentPart.features.length}
            {rolled && <button onClick={() => rollTo(documentPart.features.length)}>{ui('回到末尾')}</button>}
          </div>
          <input
            type="range"
            aria-label={ui('特征历史')}
            title={ui('拖动回退，可在此位置插入特征')}
            min={0}
            max={documentPart.features.length}
            step={1}
            value={part.features.length}
            onChange={(e) => rollTo(+e.target.value)}
          />
          {rolled && <small>{ui('在此处插入 · 将检查后续 ')}{tail.length}{ui(' 个特征')}</small>}
        </div>
      )}
    </>
  )
  const repair =
    error.includes('重选支撑面') &&
    part.features.find((f) => f.face && f.id !== draft?.id && error.startsWith(f.name + ' · '))
  const profileSketch =
    (draft?.sketchId !== undefined ? shape.resolvedSketches?.[draft.sketchId] : undefined) ??
    earlier.find((f) => f.id === draft?.sketchId)?.sketch
  const profileLoops = profileSketch ? contours(profileSketch).loops : []
  const editor = draft && (
    <form
      className="editor"
      onSubmit={(ev) => {
        ev.preventDefault()
        accept()
      }}
    >
      <div className="side-title">
        <Icon k={draft.kind} size={21} />
        <strong>{ui(draft.name)}</strong>
        <span className="grow" />
        <button type="button" onClick={close}>
          <X />
        </button>
      </div>
      <div className="fields">
        <h4>{ui(draft.imported ? 'STEP 基体' : '特征参数')}</h4>
        {draft.imported && (
          <>
            <p>{ui('原始实体 · ')}{draft.imported.faces}{ui(' 个面')}</p>
            <p>{ui('体积 ')}{draft.imported.volume.toLocaleString('zh-CN', { maximumFractionDigits: 4 })} mm³</p>
            <p>{ui('源文件已随工程保存。原始特征历史不可编辑，可在外侧平面上添加草图或孔。')}</p>
            <button
              type="button"
              className="repair"
              onClick={() => {
                const a = document.createElement('a')
                a.href = URL.createObjectURL(
                  new Blob([fromBase64(draft.imported!.source)], { type: 'model/step' }),
                )
                a.download = part.name + '-原始.step'
                a.click()
                setTimeout(() => URL.revokeObjectURL(a.href), 2000)
              }}
            >
              {ui('提取源 STEP')}
            </button>
          </>
        )}
        <AdvancedFields key={'advanced-' + draft.id} draft={draft} edit={edit} earlier={earlier} />
        {isManufacturing(draft.kind) && <ManufacturingFields key={'manufacturing-'+draft.id} draft={draft}
          edit={edit} earlier={earlier} shape={!pending&&!error?shape:undefined}/>}
        {draft.kind === 'draft' && (
          <DraftFields
            draft={draft}
            edit={edit}
            faces={(sketchContext?.faces ?? []).filter((s) => s.face.owner === draft.face!.owner)}
            report={!draft.sideDraft && !error && !pending ? shape.drafts?.[draft.id] : undefined}
            shell={Object.values(shape.shells ?? {}).find((s) => s.taper?.draftId === draft.id)}
            section={section}
            onSection={() => clip(!section)}
            onNormal={() => viewOpening(draft)}
          />
        )}
        {draft.kind === 'mountPost' && (
          <PostFields
            draft={draft}
            edit={edit}
            shell={shape.shells?.[draft.baseId!]}
            edges={(shape.postEdges ?? []).filter((e) => e.owner !== draft.id)}
            ribs={part.features.filter((f) => f.postId === draft.id && !f.off)}
            report={!pending && !error ? shape.posts?.[draft.id] : undefined}
            section={section}
            onSection={() => clip(!section)}
            onNormal={() => viewOpening(part.features.find((f) => f.id === draft.baseId)!)}
          />
        )}
        {isShellRib(draft.kind) && (
          <RibFields
            posts={earlier.filter(
              (f) =>
                f.baseId === draft.baseId &&
                centeredPost(f) &&
                (!graph.disabled.has(f.id) || draft.postId === f.id),
            )}
            edges={shape.ribEdges ?? []}
            draft={draft}
            edit={edit}
            shell={shape.shells?.[draft.baseId!]}
            others={part.features.filter(
              (f) =>
                f.id !== draft.id &&
                f.kind === draft.kind &&
                f.baseId === draft.baseId &&
                !graph.disabled.has(f.id),
            )}
            report={!pending && !error ? shape.ribs?.[draft.id] : undefined}
            section={section}
            onSection={() => clip(!section)}
            onNormal={() => viewOpening(part.features.find((f) => f.id === draft.baseId)!)}
          />
        )}
        {draft.kind === 'shell' && (
          <ShellFields
            key={draft.id}
            features={model.features.concat(tail)}
            draft={draft}
            edit={edit}
            faces={(sketchContext?.faces ?? []).filter((s) => s.face.owner === draft.face!.owner)}
            report={!error && !pending ? shape.shells?.[draft.id] : undefined}
            section={section}
            onSection={() => clip(!section)}
            onNormal={() => viewOpening(draft)}
          />
        )}
        {isFinish(draft.kind) && <FinishFields draft={draft} edit={edit} part={part} />}
        {draft.kind === 'drill' && (
          <DrillFields
            faces={sketchContext?.faces ?? []}
            key={draft.id}
            draft={draft}
            edit={edit}
            part={part}
          />
        )}
        {isLoft(draft.kind) && (
          <LoftFields
            onDraw={insertSection}
            section={section}
            onSection={() => clip(!section)}
            cutReport={!pending && !error ? shape.loftCuts?.[draft.id] : undefined}
            active={activeSection}
            selectSection={selectSection}
            plan={loftPreview}
            key={draft.id}
            earlier={earlier}
            disabled={graph.disabled}
            draft={draft}
            edit={edit}
            shape={shape}
          />
        )}
        {isSweep(draft.kind) && (
          <SweepFields
            key={draft.id}
            source={profileSketch}
            section={section}
            parallel={parallel}
            onSection={(mode) => {
              parallelView(mode)
              clip(!section || mode !== parallel)
            }}
            removed={!pending && !error ? shape.sweepCuts?.[draft.id]?.removed : undefined}
            earlier={earlier}
            disabled={graph.disabled}
            draft={draft}
            edit={edit}
          />
        )}
        {isProfile(draft.kind) && (
          <>
            <label>
              {ui('源草图')}
              <select
                value={draft.sketchId}
                onChange={(e) => {
                  const sketchId = +e.target.value
                  const axisId = isRevolve(draft.kind)
                    ? earlier
                        .find((f) => f.id === sketchId)
                        ?.sketch?.curves.find((c) => c.type === 'line' && c.construction)?.id
                    : undefined
                  edit({ ...draft, sketchId, axisId, loops: undefined })
                }}
              >
                {earlier
                  .filter((f) => f.sketch)
                  .map((f) => (
                    <option key={f.id} value={f.id} disabled={graph.disabled.has(f.id)}>
                      {ui(f.name)}
                    </option>
                  ))}
              </select>
            </label>
            {isRevolve(draft.kind) && (
              <label>
                {ui('旋转轴')}
                <select
                  value={draft.axisId ?? ''}
                  onChange={(e) => edit({ ...draft, axisId: +e.target.value })}
                >
                  <option disabled value="">
                    {ui('选择构造线')}
                  </option>
                  {profileSketch?.curves
                    .filter((c) => c.type === 'line' && c.construction)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {ui('构造直线 ')}{c.id}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {!isRevolve(draft.kind) && (
              <ExtrusionFields
                draft={draft}
                edit={edit}
                faces={sketchContext?.faces ?? []}
                planes={earlier.filter((f) => f.kind === 'plane' && !graph.disabled.has(f.id))}
              />
            )}
            {!draft.through && (
              <label>
                {ui(isRevolve(draft.kind) ? '旋转方向' : '拉伸方向')}
                <select
                  value={draft.reverse ? 'back' : 'forward'}
                  onChange={(e) => edit({ ...draft, reverse: e.target.value === 'back' })}
                >
                  <option value="forward">{ui('正向')}</option>
                  <option value="back">{ui('反向')}</option>
                </select>
              </label>
            )}
            <h4>{ui('选择闭环')}</h4>
            <div className="sk-profiles">
              {profileLoops.map((loop, i) => (
                <label key={loop.id}>
                  <input
                    type="checkbox"
                    checked={!draft.loops || draft.loops.includes(loop.id)}
                    onChange={(e) => {
                      const before = draft.loops ?? profileLoops.map((v) => v.id)
                      const after = e.target.checked
                        ? [...before, loop.id]
                        : before.filter((id) => id !== loop.id)
                      edit({ ...draft, loops: after.length === profileLoops.length ? undefined : after })
                    }}
                  />
                  {ui('闭环 ')}{i + 1}
                </label>
              ))}
            </div>
            <p>{ui('同时选择内外闭环可保留内孔。')}</p>
          </>
        )}
        {isPattern(draft.kind) && (
          <PatternFields draft={draft} edit={edit} earlier={earlier} disabled={graph.disabled} />
        )}
        {draft.kind === 'bodyBoolean' && (
          <BooleanFields draft={draft} edit={edit} bodies={sketchContext?.bodies ?? []} />
        )}
        {!draft.imported &&
          draft.kind !== 'bodyBoolean' &&
          ((sketchContext?.bodies.length ?? 0) > 0 || draft.newBody) && (
            <>
              {separateKinds.has(draft.kind) && !draft.spaceSweep?.cut && (
                <label>
                  {ui('新建独立实体')}
                  <input
                    aria-label={ui('新建独立实体')}
                    type="checkbox"
                    checked={!!draft.newBody}
                    onChange={(e) =>
                      edit({ ...draft, newBody: e.target.checked || undefined, targetBody: undefined })
                    }
                  />
                </label>
              )}
              {!draft.newBody && (sketchContext?.bodies.length ?? 0) > 1 && (
                <label>
                  {ui('操作目标')}
                  <select
                    aria-label={ui('操作目标')}
                    value={draft.targetBody ?? ''}
                    onChange={(e) =>
                      edit({ ...draft, targetBody: e.target.value ? Number(e.target.value) : undefined })
                    }
                  >
                    <option value="">{ui('按支撑面或默认实体')}</option>
                    {sketchContext?.bodies.map((b) => (
                      <option key={b.id} value={b.id}>
                        {ui(b.name)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
        {draft.kind === 'bevel' && <p>{ui('为底座和圆柱边缘添加等距倒角。')}</p>}
        {draft.kind === 'round' && <p>{ui('调整矩形底座的四个圆角。')}</p>}
        {['box', 'circle', 'cut'].includes(draft.kind) && (
          <label>
            {ui('轮廓')}
            <select
              value={draft.p.r !== undefined ? 'circle' : 'box'}
              onChange={(e) => {
                const { r, w, d, ...rest } = draft.p
                const k = e.target.value
                edit({
                  ...draft,
                  kind: draft.kind === 'cut' ? 'cut' : k,
                  p: { ...rest, ...(k === 'circle' ? { r: w / 2 } : { w: 2 * r, d: 2 * r }) },
                })
              }}
            >
              <option value="box">{ui('矩形')}</option>
              <option value="circle">{ui('圆形')}</option>
            </select>
          </label>
        )}
        {draft.kind === 'plane' && <PlaneMode draft={draft} edit={edit} />}
        {draft.kind !== 'shell' &&
          draft.kind !== 'mountPost' &&
          !isShellRib(draft.kind) &&
          draft.kind !== 'draft' &&
          !isSweep(draft.kind) &&
          !isLoft(draft.kind) &&
          !isManufacturing(draft.kind) &&
          Object.entries(draft.p).map(([k, v]) => {
            if (draft.spaceSweep && (k === 'bend' && draft.spaceSweep.curve === 'spline' || k === 'diameter' && draft.spaceSweep.sketch))
              return null
            if (
              draft.kind === 'drill' &&
              (k === 'form' ||
                k === 'plane' ||
                k === 'x' ||
                k === 'y' ||
                (k === 'head' && draft.p.form === 1) ||
                (k === 'depth' && draft.p.form !== 2))
            )
              return null
            if ((draft.through || (draft.extrusion && draft.extrusion.kind !== 'twoSides')) && k === 'h')
              return null
            if (((draft.thread || draft.clearance) && k === 'diameter') || draft.kind === 'bodyBoolean')
              return null
            if (
              draft.pattern &&
              ((draft.pattern.guide && k === 'axis') ||
                (draft.pattern.plane && (k === 'axis' || k === 'offset')))
            )
              return null
            if (k === 'plane' && draft.kind !== 'plane')
              return (
                <label key={k}>
                  {ui('草图平面')}
                  <select
                    value={draft.planeId ? 'ref' + draft.planeId : String(v)}
                    onChange={(ev) => {
                      const val = ev.target.value
                      const ref = supports.find((f) => 'ref' + f.id === val)
                      const plane = ref?.p.plane ?? Number(val)
                      edit({
                        ...draft,
                        planeId: ref?.id,
                        p: {
                          ...draft.p,
                          plane,
                          offset: ref
                            ? 0
                            : support?.p.plane === plane && support
                              ? support.p.offset + draft.p.offset
                              : draft.p.offset,
                        },
                      })
                    }}
                  >
                    {planes.map((s, i) => (
                      <option key={i} value={i}>
                        {ui(s)}
                      </option>
                    ))}
                    {supports.map((f) => (
                      <option key={f.id} value={'ref' + f.id} disabled={graph.disabled.has(f.id)}>
                        {ui(f.name)}
                      </option>
                    ))}
                  </select>
                </label>
              )
            const options = k === 'plane' ? planes : k === 'axis' ? ['X 轴', 'Y 轴', 'Z 轴'] : null
            const change = (val: number) => {
              edit({
                ...draft,
                p: { ...draft.p, [k]: val },
                pattern: k === 'count' && draft.pattern ? { ...draft.pattern, skip: [] } : draft.pattern,
              })
            }
            return (
              <label key={k}>
                {ui(draft.kind === 'drill' && k === 'h'
                  ? '孔深'
                  : k === 'offset' && support
                    ? '相对偏移'
                    : draft.spaceSweep && k === 'diameter'
                      ? '截面直径'
                      : labels[k])}
                {options ? (
                  <select value={v} onChange={(e) => change(+e.target.value)}>
                    {options.map((s, i) => (
                      <option key={i} value={i}>
                        {ui(s)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="number">
                    <input
                      required
                      type="number"
                      step="any"
                      readOnly={part.parameters?.bindings.some(
                        (b) => b.feature === draft.id && b.parameter === k,
                      )}
                      value={Number.isNaN(v) ? '' : v}
                      onChange={(e) => change(e.target.valueAsNumber)}
                    />
                    {['angle', 'tilt', 'azimuth'].includes(k) ? '°' : k === 'count' ? '' : 'mm'}
                  </span>
                )}
              </label>
            )
          })}
        {draft.kind === 'plane' && visiblePlane && (
          <PlaneInfo draft={draft} edit={edit} normal={normalToPlane} />
        )}
        {error && !isLoft(draft.kind) && <p className="error">{ui(error)}</p>}
        {error && !pending && result?.repairId && (
          <button type="button" className="repair" onClick={() => accept(true)}>
            {ui(result.repairReference === 'face' ? '修复草图支撑面' :
              result.repairReference === 'finish' ? '修复圆角或倒角引用' : '修复投影关联')}
          </button>
        )}
        {repair && (
          <button type="button" className="repair" onClick={() => editFeature(repair)}>
            {ui('放弃本次修改，重选支撑面')}
          </button>
        )}
      </div>
      {error && isLoft(draft.kind) && (
        <p className="error loft-error" role="alert">
          {ui(error)}
        </p>
      )}
      <div className="editor-actions">
        {draft.imported ? (
          <button type="button" onClick={close}>
            {ui('关闭')}
          </button>
        ) : (
          <>
            <button type="button" onClick={close}>
              {ui('取消')}
            </button>
            <button className="primary" disabled={pending || !!error} type="submit">
              <Check size={16} />
              {ui('确定')}
            </button>
          </>
        )}
      </div>
    </form>
  )
  const saveAs = (ext: string) => {
    if (ext === 'json') download(documentPart, shape, ext)
    else download(part, section || pending || error ? build(part) : shape, ext)
    setMenu('')
  }
  const fileMenu = (
    <>
      <button onClick={() => dialog('new')}>
        <FilePlus2 />
        {ui('新建零件')}
      </button>
      <button
        disabled={pending || !!draft || !!drawing}
        onClick={() => {
          setMenu('')
          openAssembly({ part: cloud ? cloudSaved : documentPart, cloud })
        }}
      >
        <Layers />
        {ui('装配工作台')}
      </button>
      <button
        onClick={() => {
          if (file.current) {
            file.current.accept = '.json'
            file.current.click()
          }
          setMenu('')
        }}
      >
        <FolderOpen />
        {ui('打开工程…')}
      </button>
      <button
        onClick={() => {
          if (file.current) {
            file.current.accept = '.step,.stp'
            file.current.click()
          }
          setMenu('')
        }}
      >
        <Box />
        {ui('导入 STEP…')}
      </button>
      <button onClick={() => { setNativeFile(undefined); dialog('nativeSolidWorks') }}>
        <FileBox />
        {ui('导入 SolidWorks…')}
      </button>
      <button
        disabled={rolled || pending || !!draft}
        onClick={() => {
          if (file.current) {
            file.current.accept = '.dxf'
            file.current.click()
          }
          setMenu('')
        }}
      >
        <FileBox />
        {ui('导入 DXF 草图…')}
      </button>
      <button
        onClick={() => {
          save(documentPart)
          setMenu('')
        }}
      >
        <Save />
        {ui(cloud ? '保存云端修订' : '保存到本机')}
        <kbd>⌘ S</kbd>
      </button>
      {!publicDemo && <button onClick={() => dialog('cloud')}>
        <CloudCheck />
        {ui('在线工程库')}
      </button>}
      {cloud && (
        <button
          onClick={() => {
            if (canSwitch()) openLocal()
          }}
        >
          <FolderClosed />
          {ui('返回本机工程')}
        </button>
      )}
      <button onClick={() => dialog('library')}>
        <FolderClosed />
        {ui('本地工程库')}
      </button>
      {!cloud && <button onClick={() => dialog('recovery')}>
        <History />
        {ui('备份与恢复')}
      </button>}
      <button onClick={() => dialog('parameters')}>
        <Layers />
        {ui('参数与配置')}
      </button>
      <button
        onClick={async () => {
          setMenu('')
          const token = saving.current
          try {
            const raw = await previousDocument()
            if (token !== saving.current) return
            if (!raw) {
              notify('尚无可恢复的备份')
              return
            }
            commit(openProject(raw).part, true)
            notify('已恢复上次保存，可撤销')
          } catch {
            notify('备份不可用，已保留当前工程')
          }
        }}
      >
        <Undo2 />
        {ui('恢复上次保存')}
      </button>
      <button onClick={() => dialog('rename')}>
        <Pencil />
        {ui('重命名')}
      </button>
      <hr />
      <button onClick={() => saveAs('json')}>
        <Download />
        {ui('下载工程文件')}
      </button>
      <button onClick={() => dialog('configuredBracket')}>
        <FileBox />
        {ui('参数化双规格安装座示例')}
      </button>
      <button onClick={() => dialog('curvedProfile')}>
        <FileBox />
        {ui('椭圆孔与样条端盖示例')}
      </button>
      <button onClick={() => dialog('recessCase')}>
        <FileBox />
        {ui('柱形沉孔电器盒示例')}
      </button>
      <button onClick={() => dialog('bodyPair')}>
        <FileBox />
        {ui('双实体加工板示例')}
      </button>
      <button onClick={() => dialog('recessCap')}>
        <FileBox />
        {ui('锥形沉孔圆盖示例')}
      </button>
      <button onClick={() => dialog('hubCap')}>
        <FileBox />
        {ui('柱筋联动圆盖示例')}
      </button>
      <button onClick={() => dialog('hubDish')}>
        <FileBox />
        {ui('盲孔柱锥形盘示例')}
      </button>
      <button onClick={() => dialog('postCase')}>
        <FileBox />
        {ui('四角安装柱电器盒示例')}
      </button>
      <button onClick={() => dialog('postCap')}>
        <FileBox />
        {ui('中心柱圆盖示例')}
      </button>
      <button onClick={() => dialog('radialCap')}>
        <FileBox />
        {ui('六筋圆筒盖示例')}
      </button>
      <button onClick={() => dialog('radialDish')}>
        <FileBox />
        {ui('扇区筋锥形盘示例')}
      </button>
      <button onClick={() => dialog('patternTray')}>
        <FileBox />
        {ui('十五格零件盘示例')}
      </button>
      <button onClick={() => dialog('patternCase')}>
        <FileBox />
        {ui('避孔阵列仪表盒示例')}
      </button>
      <button onClick={() => dialog('ribbedTray')}>
        <FileBox />
        {ui('分格托盘示例')}
      </button>
      <button onClick={() => dialog('ribbedCase')}>
        <FileBox />
        {ui('加强筋仪表盒示例')}
      </button>
      <button onClick={() => dialog('draftCase')}>
        <FileBox />
        {ui('斜壁仪表盒示例')}
      </button>
      <button onClick={() => dialog('conicalSleeve')}>
        <FileBox />
        {ui('锥形套筒示例')}
      </button>
      <button onClick={() => dialog('draftedBase')}>
        <FileBox />
        {ui('拔模底座示例')}
      </button>
      <button onClick={() => dialog('draftedHub')}>
        <FileBox />
        {ui('锥形轮毂示例')}
      </button>
      <button onClick={() => dialog('sleeve')}>
        <FileBox />
        {ui('矩形套筒示例')}
      </button>
      <button onClick={() => dialog('tube')}>
        <FileBox />
        {ui('法兰圆管示例')}
      </button>
      <button onClick={() => dialog('junction')}>
        <FileBox />
        {ui('厚底接线盒示例')}
      </button>
      <button onClick={() => dialog('instrument')}>
        <FileBox />
        {ui('仪表盒示例')}
      </button>
      <button onClick={() => dialog('cap')}>
        <FileBox />
        {ui('圆筒盖示例')}
      </button>
      <button onClick={() => dialog('seal')}>
        <FileBox />
        {ui('流道密封板示例')}
      </button>
      <button onClick={() => dialog('channels')}>
        <FileBox />
        {ui('回流通道块示例')}
      </button>
      <button onClick={() => dialog('tapered')}>
        <FileBox />
        {ui('渐缩孔安装板示例')}
      </button>
      <button onClick={() => dialog('pocket')}>
        <FileBox />
        {ui('方圆盲腔底座示例')}
      </button>
      <button onClick={() => dialog('venturi')}>
        <FileBox />
        {ui('文丘里管示例')}
      </button>
      <button onClick={() => dialog('adapter')}>
        <FileBox />
        {ui('双向方圆接头示例')}
      </button>
      <button onClick={() => dialog('reducer')}>
        <FileBox />
        {ui('偏心变径接头示例')}
      </button>
      <button onClick={() => dialog('transition')}>
        <FileBox />
        {ui('方圆过渡管示例')}
      </button>
      <button onClick={() => dialog('serpentine')}>
        <FileBox />
        {ui('蛇形换热管示例')}
      </button>
      <button onClick={() => dialog('locator')}>
        <FileBox />
        {ui('双凸台定位板示例')}
      </button>
      <button onClick={() => dialog('angled')}>
        <FileBox />
        {ui('斜孔安装座示例')}
      </button>
      <button onClick={() => dialog('slotted')}>
        <FileBox />
        {ui('长圆槽连杆示例')}
      </button>
      <button onClick={() => dialog('flange')}>
        <FileBox />
        {ui('六孔法兰示例')}
      </button>
      <button onClick={() => dialog('advancedPaths')}>
        <FileBox />
        {ui('空间扫描与非平行放样示例')}
      </button>
      <button onClick={() => dialog('fabrication')}>
        <FileBox />
        {ui('曲面、钣金与焊件示例')}
      </button>
      <button onClick={() => dialog('driven')}>
        <FileBox />
        {ui('尺寸驱动安装板示例')}
      </button>
      <button onClick={() => dialog('plate')}>
        <FileBox />
        {ui('双孔安装板示例')}
      </button>
      <button onClick={() => dialog('sample')}>
        <FileBox />
        {ui('轴承支座示例')}
      </button>
    </>
  )
  const titles: Record<string, string> = {
    nativeSolidWorks: '导入 SolidWorks',
    meshWorkspace: '网格工作区',
    sheetFlat: '展开钣金',
    cutList: '焊件切割清单',
    library: '本地工程库',
    configuredBracket: '载入参数化双规格安装座',
    curvedProfile: '载入椭圆孔与样条端盖',
    parameters: '参数与配置',
    cloud: '在线工程库',
    live: '实时参数协作',
    recessCase: '载入柱形沉孔电器盒',
    bodyPair: '载入双实体加工板',
    recessCap: '载入锥形沉孔圆盖',
    hubCap: '载入柱筋联动圆盖',
    hubDish: '载入盲孔柱锥形盘',
    postCase: '载入四角安装柱电器盒',
    postCap: '载入中心柱圆盖',
    radialCap: '载入六筋圆筒盖',
    radialDish: '载入扇区筋锥形盘',
    patternTray: '载入十五格零件盘',
    patternCase: '载入避孔阵列仪表盒',
    ribbedTray: '载入分格托盘',
    ribbedCase: '载入加强筋仪表盒',
    draftCase: '载入斜壁仪表盒',
    conicalSleeve: '载入锥形套筒',
    draftedBase: '载入拔模底座',
    draftedHub: '载入锥形轮毂',
    sleeve: '载入矩形套筒',
    tube: '载入法兰圆管',
    junction: '载入厚底接线盒',
    instrument: '载入仪表盒',
    cap: '载入圆筒盖',
    seal: '载入流道密封板',
    channels: '载入回流通道块',
    tapered: '载入渐缩孔安装板',
    pocket: '载入方圆盲腔底座',
    venturi: '载入文丘里管',
    adapter: '载入双向方圆接头',
    reducer: '载入偏心变径接头',
    transition: '载入方圆过渡管',
    serpentine: '载入蛇形换热管',
    locator: '载入双凸台定位板',
    angled: '载入斜孔安装座',
    slotted: '载入长圆槽连杆',
    flange: '载入六孔法兰',
    advancedPaths: '载入空间扫描与非平行放样',
    fabrication: '载入曲面、钣金与焊件',
    studio: '渲染工作室',
    precise: '精确测量',
    drawing: '二维工程图',
    step: stepFile ? '导入 STEP' : '导出 STEP',
    new: '新建零件',
    sample: '载入轴承支座',
    driven: '载入尺寸驱动安装板',
    plate: '载入双孔安装板',
    delete: '删除特征',
    recovery: '备份与恢复',
    material: '选择材质',
    mass: '质量属性',
    rename: '重命名零件',
    help: '操作指南',
    settings: '偏好设置',
  }
  const menus = {
    style: styles.map((s, i) => (
      <button
        key={s}
        onClick={() => {
          display(i)
          setMenu('')
        }}
      >
        <Box />
        {ui(s)}
        {style === i && <Check className="right" />}
      </button>
    )),
    eye: [
      ['实体', !hidden, () => hide(!hidden)],
      ['网格', prefs.grid, () => pref('grid')],
      ['原点', showOrigin, () => setOrigin(!showOrigin)],
      ['坐标轴', prefs.axes, () => pref('axes')],
      ['阴影', prefs.shadow, () => pref('shadow')],
    ].map(([s, v, fn]) => (
      <button key={String(s)} onClick={fn as () => void}>
        {v ? <Eye /> : <EyeOff />}
        {ui(String(s))}
      </button>
    )),
    view: Object.keys(views).map((v) => (
      <button key={v} onClick={() => view(v)}>
        <Box />
        {formatMessage('{0}视图', ui(v))}
      </button>
    )),
  }
  const unitScale = unit === 'mm' ? 1 : unit === 'cm' ? 0.1 : 1 / 25.4
  return (
    <>
      <main inert={!!drawing}>
        <input
          ref={file}
          type="file"
          accept=".json,.step,.stp,.dxf,.sldprt,.sldasm,.slddrw"
          hidden
          onChange={async (ev) => {
            const f = ev.target.files?.[0]
            ev.target.value = ''
            if (!f) return
            if (nativeType(f.name) || nativePackageName(f.name)) {
              setNativeFile(f)
              dialog('nativeSolidWorks')
              return
            }
            if (ev.target.accept === '.dxf' || /\.dxf$/i.test(f.name)) {
              if (rolled || pending || draft) return notify('请回到特征末尾并完成编辑')
              if (!/\.dxf$/i.test(f.name) || f.size > 5 * 1024 * 1024)
                return notify('请选择 5 MB 以内的 ASCII DXF 文件')
              try {
                const result = importDxf(await f.text())
                const name = f.name.replace(/\.dxf$/i, '').trim().slice(0, 64) || featureName(part, 'DXF 草图')
                close()
                draw({ tool: 'select', feature: { id: nextId, kind: 'sketch', name, p: { plane: 1, offset: 0 }, sketch: result.sketch } })
                notify((result.assumedMillimeters ? 'DXF 按毫米读取' : 'DXF 已换算为毫米') +
                  (result.skipped.length ? ' · 已跳过 ' + result.skipped.slice(0, 8).join('、') : ''))
              } catch (e) {
                notify(e instanceof Error ? e.message : '无法读取 DXF 草图')
              }
              return
            }
            if (ev.target.accept === '.step,.stp' && !/\.(step|stp)$/i.test(f.name)) {
              notify('请选择 STEP 或 STP 文件')
              return
            }
            if (/\.(step|stp)$/i.test(f.name)) {
              setStepFile(f)
              dialog('step')
              return
            }
            try {
              const result = parseForRebuild(await f.text())
              checkedChange(result.part, true, () => notify(result.notice || '已打开工程'))
            } catch (e) {
              notify(
                e instanceof Error && !(e instanceof SyntaxError)
                  ? '无法打开 · ' + e.message
                  : '无法打开，请选择有效的 Solid 工程 JSON',
              )
            }
          }}
        />
        <header>
          <div className="brand">
            <img src={logo} alt="" />
            Solid
          </div>
          <i />
          <div data-menu>
            <button className="fileBtn" onClick={() => toggle('file')}>
              {ui('文件')}
              <ChevronDown size={14} />
            </button>
            {pop('file', fileMenu)}
          </div>
          <i />
          <button title={ui('撤销 ⌘Z')} disabled={!past.length} onClick={() => undo()}>
            <Undo2 />
          </button>
          <button title={ui('重做 ⇧⌘Z')} disabled={!future.length} onClick={() => undo(true)}>
            <Redo2 />
          </button>
          <div className="doc" data-menu>
            <button onClick={() => toggle('doc')}>
              <Icon k="partBox" size={19} />
              <b>{ui(part.name)}</b>
              <ChevronDown size={14} />
            </button>
            <button
              title={ui(cloud ? '保存云端修订' : saved ? '已保存到本机' : '保存到本机')}
              onClick={() => {
                save(documentPart)
              }}
            >
              {saved && !cloudDirty ? <CloudCheck size={18} /> : <Save size={17} />}
            </button>
            {pop(
              'doc',
              <>
                <button onClick={() => dialog('rename')}>
                  <Pencil />
                  {ui('重命名')}
                </button>
                <button
                  onClick={() => {
                    const copy = { ...documentPart, name: documentPart.name + ' 副本' }
                    if (cloud) {
                      if (canSwitch()) openLocal(copy)
                      return
                    }
                    commit(copy)
                    notify('已复制到当前工作区')
                  }}
                >
                  <Copy />
                  {ui('创建副本')}
                </button>
              </>,
            )}
          </div>
          <div className="grow" />
          <LanguagePicker />
          {!publicDemo && <button className="cloud-trigger" title={ui('打开在线工程库')} onClick={() => dialog('cloud')}>
            <CloudCheck size={18} />
            {cloud && (
              <span>
                {ui('修订 ')}{cloud.revision.seq}
                {ui(cloudDirty && ' · 未提交')}
                {draftStatus && <span className="cloud-draft-state" aria-label={ui('本机工作副本状态')}>{ui(draftStatus)}</span>}
              </span>
            )}
          </button>}
          {cloud && (
            <button title={ui('实时参数协作')} disabled={cloudDirty || rolled} onClick={() => dialog('live')}>
              {ui('实时协作')}
            </button>
          )}
          <button title={ui('操作指南')} onClick={() => dialog('help')}>
            <HelpCircle />
          </button>
          <button title={ui('偏好设置')} onClick={() => dialog('settings')}>
            <Settings />
          </button>
          <i />
          <div data-menu>
            <button className="primary export" onClick={() => toggle('exportMenu')}>
              <Download size={16} />
              {ui('导出')}
              <ChevronDown size={14} />
            </button>
            {pop(
              'exportMenu',
              <>
                <button
                  disabled={rolled || pending || !!error || !shape.volume || !!draft}
                  onClick={() => saveAs('stl')}
                >
                  <Box />
                  {ui('STL 模型')}
                </button>
                <button
                  disabled={rolled || pending || !!error || !shape.volume || !!draft}
                  onClick={() => {
                    setStepFile(undefined)
                    dialog('step')
                  }}
                >
                  <Layers />
                  {ui('STEP 实体')}
                </button>
                <button
                  disabled={rolled || pending || !!error || !!draft || !chosen?.sketch}
                  onClick={() => {
                    if (!chosen?.sketch) return
                    const sketch = shape.resolvedSketches?.[chosen.id] ?? chosen.sketch
                    downloadBlob(new Blob([exportDxf(sketch)], { type: 'application/dxf' }), chosen.name + '.dxf')
                    setMenu('')
                  }}
                >
                  <FileBox />
                  {ui('草图 DXF')}
                </button>
                <button
                  disabled={rolled || section || pending || !!error || !!draft || !shape.volume}
                  onClick={() => run('drawing')}
                >
                  <FileBox />
                  {ui('工程图 PDF')}
                </button>
                {!!flat && <button disabled={rolled || section || pending || !!error || !!draft}
                  onClick={()=>run('sheetFlat')}><FileBox />{ui('钣金展开 DXF')}</button>}
                {!!shape.cutItems?.length && <button disabled={rolled || section || pending || !!error || !!draft}
                  onClick={()=>run('cutList')}><FileBox />{ui('焊件切割清单 CSV')}</button>}
                <button
                  disabled={!shape.pos.length || !!draft || pending || !!error}
                  onClick={() => run('studio')}
                >
                  <Icon k="studio" size={17} />
                  {ui('产品图 PNG')}
                </button>
                <button disabled={!!draft} onClick={() => saveAs('json')}>
                  <FileBox />
                  {ui('工程文件 JSON')}
                </button>
                {draft && <small>{ui('请先完成编辑')}</small>}
                {rolled && <small>{ui('模型导出请先回到末尾')}</small>}
              </>,
            )}
          </div>
          <div data-menu>
            <button className="avatar" onClick={() => toggle('user')}>
              Z
            </button>
            {pop(
              'user',
              <>
                <strong>{ui('本地工作区')}</strong>
                <small>{ui('工程保存在此浏览器中')}</small>
                <hr />
                <button onClick={() => dialog('settings')}>
                  <Settings />
                  {ui('偏好设置')}
                </button>
              </>,
            )}
          </div>
        </header>
        <nav>
          {Object.keys(tabs).map((t) => (
            <button
              key={t}
              className={tab === t ? 'current' : ''}
              onClick={() => {
                setTab(t)
                collapse(false)
              }}
            >
              {ui(t)}
            </button>
          ))}
          <div className="grow" />
          <div data-menu className="cmd">
            <Search size={16} />
            <input
              placeholder={ui('搜索命令')}
              value={query}
              onFocus={() => setMenu('search')}
              onClick={() => setMenu('search')}
              onChange={(e) => {
                search(e.target.value)
                setMenu('search')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && commands.length) {
                  run(commands[0])
                  e.currentTarget.blur()
                }
              }}
              ref={(node) => {
                if (node && menu === 'search' && document.activeElement !== node) node.focus()
              }}
            />
            <kbd>⌘ K</kbd>
            {pop(
              'search',
              <>
                {commands.map((k) => (
                  <button key={k} onClick={() => run(k)}>
                    <Icon k={k} size={18} />
                    {ui(toolNames[k])}
                  </button>
                ))}
                {!commands.length && <small>{ui('未找到命令')}</small>}
              </>,
            )}
          </div>
          <button
            className="fold"
            title={ui(compact ? '展开工具栏' : '收起工具栏')}
            onClick={() => collapse(!compact)}
          >
            {compact ? <ChevronDown /> : <ChevronUp />}
          </button>
        </nav>
        {!compact && (
          <div className="ribbon">
            {tabs[tab].map((group) => (
              <div key={group[0]} className="group">
                {group.map((k) => (
                  <button
                    key={k}
                    title={ui(toolNames[k])}
                    className={active(k) ? 'active' : ''}
                    onClick={() => run(k)}
                  >
                    <span className="glyph">
                      <Icon k={k} size={29} />
                    </span>
                    <span>{ui(toolNames[k])}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
        <div className="workspace">
          {side && <aside>{editor || tree}</aside>}
          <section className={prefs.grid ? 'grid' : ''}>
            {prefs.shadow && projection.shadow && (
              <svg className="shadow">
                <polygon fill="#405775" points={projection.shadow} />
              </svg>
            )}
            <div
              className={'viewport ' + mode}
              ref={el}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={down}
              onPointerMove={move}
              onPointerLeave={() => setHover(undefined)}
              onPointerUp={up}
              onPointerCancel={() => {
                drag.current = null
              }}
              onDoubleClick={(ev) => {
                if (draft || mode === 'measure') return
                const r = el.current!.getBoundingClientRect(),
                  id = eng.current?.hit(ev.clientX - r.left, ev.clientY - r.top)?.id
                const found = part.features.find((f) => f.id === id)
                if (found) editFeature(found)
                else eng.current?.fit()
              }}
            />
            {loftPreview && eng.current && !hidden && !pending && !error && (
              <LoftHighlight engine={eng.current} plan={loftPreview} active={activeSection} />
            )}
            {rolled && !draft && (
              <button
                className="history-return floating"
                onClick={() => rollTo(documentPart.features.length)}
              >
                {ui('历史位置 ')}{part.features.length} / {documentPart.features.length}{ui('　回到末尾')}
              </button>
            )}
            {!hidden && eng.current && shape === eng.current.shape && (
              <PickLines engine={eng.current} picks={picks} hover={hover} />
            )}
            {!hidden && !draft && mode === 'select' && !!shape.volume && (
              <PickFilter
                filter={pickFilter}
                change={(f) => {
                  select(0)
                  filterPick(f)
                }}
              />
            )}
            {mode === 'measure' && markers.length > 0 && (
              <svg className="rubber">
                {markers.length === 2 && (
                  <line
                    x1={markers[0][0]}
                    y1={markers[0][1]}
                    x2={markers[1][0]}
                    y2={markers[1][1]}
                    stroke="#146afd"
                    strokeWidth="2"
                    strokeDasharray="6 3"
                  />
                )}
                {markers.map(([x, y], i) => (
                  <circle key={i} cx={x} cy={y} r="5" fill="#1666f6" stroke="white" strokeWidth="2" />
                ))}
              </svg>
            )}
            {!side && (
              <button className="reopen floating" onClick={() => sidebar(true)}>
                <PanelLeftOpen size={18} />
              </button>
            )}
            {!!picks.length && !draft && !hidden && mode !== 'measure' && (
              <div className="context floating selection" title={ui('Shift + 单击多选 · 面积和边长按网格估算')}>
                <span>{describe(picks, unit, unitScale)}</span>
                {!section && picks.every((p) => p.kind === 'edge' && p.ref) && (
                  <>
                    <i />
                    {['round', 'bevel'].map((k) => (
                      <button key={k} className="on-face" onClick={() => run(k)}>
                        <Icon k={k} size={17} />
                        {ui(toolNames[k])}
                      </button>
                    ))}
                  </>
                )}
                {pickedFace && !section && (
                  <>
                    <i />
                    <button
                      className="on-face"
                      title={ui(pickedFace.issue ?? '基于所选面绘制草图')}
                      disabled={!pickedFace.support}
                      onClick={() => run('sketch')}
                    >
                      <Icon k="sketch" size={17} />
                      {ui('面上草绘')}
                    </button>
                    {pickedFace.support &&
                      !pickedFace.basis &&
                      ['box', 'circle', 'profileBoss'].includes(
                        part.features.find((f) => f.id === pickedFace.owner)?.kind ?? '',
                      ) && (
                        <>
                          <button className="on-face" onClick={() => run('shell')}>
                            <Icon k="shell" size={17} />
                            {ui('抽壳')}
                          </button>
                          <button className="on-face" onClick={() => run('draft')}>
                            <Icon k="draft" size={17} />
                            {ui('拔模')}
                          </button>
                        </>
                      )}
                    {shape.shells?.[pickedFace.owner]?.bottom && part.features.some(isShellFloor) ? (
                      <>
                        <button className="on-face" onClick={() => run('mountPost')}>
                          <Icon k="mountPost" size={17} />
                          {ui('安装柱')}
                        </button>
                        <button className="on-face" onClick={() => run('shellRib')}>
                          <Icon k="shellRib" size={17} />
                          {ui('加强筋')}
                        </button>
                      </>
                    ) : null}
                    {pickedFace.support && (
                      <button className="on-face" onClick={() => run('drill')}>
                        <Icon k="drill" size={17} />
                        {ui('孔向导')}
                      </button>
                    )}
                  </>
                )}
                {chosen && (
                  <button
                    title={ui(chosen.imported ? '查看源实体' : '编辑特征')}
                    onClick={() => editFeature(chosen)}
                  >
                    <Pencil />
                  </button>
                )}
                <button title={ui('清空选择')} onClick={() => select(0)}>
                  <X />
                </button>
              </div>
            )}
            {chosen && !draft && !picks.length && (
              <div className="context floating">
                <Icon k={chosen.kind} size={19} />
                {ui(chosen.name)}
                <i />
                {chosen.kind === 'plane' && visiblePlane && (
                  <>
                    <button className="plane-command" onClick={() => run('sketch')}>
                      {ui('在此草绘')}
                    </button>
                    <button className="plane-command" onClick={normalToPlane}>
                      {ui('正视基准面')}
                    </button>
                    <i />
                  </>
                )}
                {chosen.sketch && !graph.disabled.has(chosen.id) && (
                  <>
                    <button
                      style={{ width: 'auto', padding: '0 8px', color: '#1769f6' }}
                      onClick={() => run('box')}
                    >
                      {ui('拉伸凸台')}
                    </button>
                    <button className="plane-command" onClick={() => run('loft')}>
                      {ui('放样')}
                    </button>
                    <button className="plane-command" onClick={() => run('sweep')}>
                      {ui('扫描')}
                    </button>
                    {!!shape.volume && (
                      <button style={{ width: 'auto', padding: '0 8px' }} onClick={() => run('cut')}>
                        {ui('拉伸切除')}
                      </button>
                    )}
                    <i />
                  </>
                )}
                <button title={ui('编辑特征')} onClick={() => editFeature(chosen)}>
                  <Pencil />
                </button>
                <button title={ui(chosen.off ? '解除压缩' : '压缩特征')} onClick={() => removeOrToggle(false)}>
                  {chosen.off ? <EyeOff /> : <Eye />}
                </button>
                <button title={ui('删除特征')} onClick={() => dialog('delete')}>
                  <Trash2 />
                </button>
              </div>
            )}
            {mode === 'measure' && (
              <div className="context floating">
                <Icon k="measure" size={18} />
                {ui(points.length < 2
                  ? '选择第' + (points.length + 1) + '个表面点'
                  : '两点距离 ' +
                    fmt(Math.hypot(...points[0].map((x, i) => x - points[1][i])) * unitScale) +
                    ' ' +
                    unit)}
                <button onClick={close}>
                  <X />
                </button>
              </div>
            )}
            <div className="orientation" data-menu>
              <button title={ui('恢复等轴测视图')} onClick={() => view('等轴测')}>
                <Home size={17} />
              </button>
              <ViewCube axes={projection.axes} view={view} />
              <button title={ui('标准视图')} onClick={() => toggle('view')}>
                <ChevronDown size={16} />
              </button>
              {pop('view', menus.view)}
            </div>
            {prefs.axes && <Axes axes={projection.axes} />}
            <div className="dock floating">
              {(
                [
                  ['fit', Scan, '适应窗口 (F)'],
                  ['zoomIn', ZoomIn, '放大'],
                  ['zoomOut', ZoomOut, '缩小'],
                  ['pan', Move, '平移'],
                  ['rotate', Orbit, '旋转'],
                ] as const
              ).map(([k, I, title]) => (
                <button key={k} title={ui(title)} className={active(k) ? 'on' : ''} onClick={() => run(k)}>
                  <I />
                </button>
              ))}
              <i />
              <div data-menu>
                <button className="split" title={ui('显示样式')} onClick={() => toggle('style')}>
                  <Box />
                  <ChevronDown size={12} />
                </button>
                {pop('style', menus.style)}
              </div>
              <button title={ui('剖面视图')} className={section ? 'on' : ''} onClick={() => run('section')}>
                <Layers />
              </button>
              <div data-menu>
                <button className="split" title={ui('显示或隐藏')} onClick={() => toggle('eye')}>
                  <Eye />
                  <ChevronDown size={12} />
                </button>
                {pop('eye', menus.eye)}
              </div>
            </div>
            {!pending &&
              !shape.volume &&
              apiReady &&
              !draft &&
              !error &&
              !part.features.some((f) => f.sketch && !graph.disabled.has(f.id)) && (
                <div className="blank">
                  <Icon k="partBox" size={45} />
                  <strong>{ui('创建第一个特征')}</strong>
                  <button
                    className="primary"
                    onClick={() => {
                      setTab('草图')
                      run('sketch')
                    }}
                  >
                    {ui('新建草图')}
                  </button>
                </div>
              )}
            {(message || !apiReady || (!draft && error)) && (
              <div className="toast">{ui(message || error || backend)}</div>
            )}
          </section>
        </div>
        <footer>
          <span className={'dot ' + (apiReady ? '' : 'waiting')} />
          {ui(pending ? '重建中' : draft ? '编辑特征' : mode === 'select' ? '就绪' : toolNames[mode])}
          <i />
          <span className="backend">
            <Cpu size={14} />
            {ui(backend)}
          </span>
          <span className="grow" />
          {protect && (
            <button className="save-warning" onClick={() => save(documentPart)}>
              {ui('已暂停自动覆盖 · 手动保存')}
            </button>
          )}
          <div className="coords">
            {pos.map((n, i) => (
              <span key={i}>
                {'XYZ'[i]} <b>{(n * unitScale).toFixed(2)}</b>
              </span>
            ))}{' '}
            {unit}
          </div>
          <i />
          <button title={ui('重置缩放')} onClick={() => eng.current?.fit()}>
            {Math.round(projection.zoom * 100)}%
          </button>
          <i />
          <div data-menu>
            <button title={ui('测量与坐标显示单位')} onClick={() => toggle('units')}>
              {unit === 'mm' ? 'MMGS' : unit === 'cm' ? 'CGS' : 'IPS'}
              <ChevronDown size={13} />
            </button>
            {pop(
              'units',
              ['mm', 'cm', 'in'].map((u, i) => (
                <button
                  key={u}
                  onClick={() => {
                    units(u)
                    setMenu('')
                  }}
                >
                  {ui(['毫米', '厘米', '英寸'][i])} ({u}){u === unit && <Check className="right" />}
                </button>
              )),
            )}
          </div>
          <i />
          <button onClick={() => run('full')} title={ui('全屏')}>
            <Maximize size={14} />
          </button>
        </footer>
        {modal && (
          <div
            className="overlay"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setModal('')
            }}
          >
            <div
              role="dialog"
              aria-label={ui(titles[modal])}
              className={
                modal === 'parameters'
                  ? 'dialog parameter-dialog'
                  : modal === 'nativeSolidWorks'
                    ? 'dialog native-dialog'
                  : modal === 'meshWorkspace'
                    ? 'dialog mesh-dialog'
                  : modal === 'sheetFlat' || modal === 'cutList'
                    ? 'dialog manufacturing-dialog'
                  : modal === 'drawing'
                    ? 'dialog drawing-dialog'
                    : modal === 'studio'
                    ? 'dialog photo-dialog'
                    : modal === 'step' || modal === 'precise'
                      ? 'dialog step-dialog'
                      : modal === 'cloud'
                        ? 'dialog cloud-dialog'
                        : modal === 'library'
                          ? 'dialog library-dialog'
                          : 'dialog'
              }
            >
              <div className="side-title">
                <strong>{ui(titles[modal])}</strong>
                <span className="grow" />
                <button aria-label={ui('关闭')} onClick={() => setModal('')}>
                  <X />
                </button>
              </div>
              <div className="body">
                {modal === 'parameters' && (
                  <ParameterDesign part={documentPart} commit={(next) => checkedChange(next)} />
                )}
                {modal === 'cloud' && (
                  <CloudLibrary
                    document={documentPart}
                    target={cloud}
                    dirty={cloudDirty}
                    canSwitch={canSwitch}
                    open={(snapshot) => {
                      openCloud(
                        snapshot,
                        cloud
                          ? undefined
                          : {
                              part: documentPart,
                              notice: '',
                              saved,
                              protect,
                              pointer: localPointer.current,
                            },
                      )
                    }}
                    saved={(binding) => {
                      setCloud(binding)
                      setCloudSaved(documentPart)
                      setSaved(true)
                    }}
                    local={() => {
                      if (canSwitch()) openLocal()
                    }}
                  />
                )}
                {modal === 'recovery' && (
                  <RecoveryPanel kind="part" current={{ name: documentPart.name, data: encode(documentPart) }}
                    restore={async (raw) => {
                      const next = openProject(raw).part
                      await localWrites.current
                      if (documentPart !== localSaved.current)
                        await stageRecovery('part', { id: crypto.randomUUID(), time: Date.now(),
                          name: documentPart.name, data: encode(documentPart) })
                      localPointer.current = await recoveryBaseline('part')
                      setProtect(true)
                      commit(next, true)
                      notify('已打开恢复副本，手动保存后更新本机存档')
                    }} />
                )}
                {modal === 'live' && cloud && (
                  <LiveParameters initial={documentPart} target={cloud} selected={selected}
                    openLibrary={() => setModal('cloud')}
                    onHead={(snapshot) => {
                      seek(undefined)
                      setPart(snapshot.part)
                      setCloudSaved(snapshot.part)
                      setCloud(snapshot)
                      setPast([])
                      setFuture([])
                      setSaved(true)
                    }}
                  />
                )}
                {modal === 'studio' && (
                  <PhotoStudio
                    shape={shape}
                    material={part.material}
                    name={part.name}
                    angle={eng.current?.angle ?? views.等轴测}
                    section={section}
                    saved={documentPart.appearance}
                    onSave={(appearance) => publish({ ...documentPart, appearance }, false, undefined, position, true)}
                  />
                )}
                {modal === 'meshWorkspace' && (
                  <Suspense fallback={<p>{ui('正在打开网格工作区…')}</p>}>
                    <MeshWorkspace
                      saved={documentPart.meshCopy}
                      source={() => section ? build(part) : shape}
                      name={documentPart.name}
                      save={(meshCopy) => publish({ ...documentPart, meshCopy }, false, undefined, position, true)}
                    />
                  </Suspense>
                )}
                {modal === 'nativeSolidWorks' && (
                  <Suspense fallback={<p role="status">{ui('正在打开 SolidWorks 导入…')}</p>}>
                    <NativeSolidWorksPanel
                      initial={nativeFile}
                      onImport={(p) => {
                        commit(p, true)
                        notify('已导入 SolidWorks 精确零件几何')
                      }}
                      onAssembly={(document, notice) => {
                        setModal('')
                        openAssembly({ part: documentPart, cloud, document, notice })
                      }}
                      close={() => setModal('')}
                    />
                  </Suspense>
                )}
                {modal === 'library' && (
                  <Library
                    part={documentPart}
                    open={(p) => {
                      commit(p, true)
                      notify('已打开本地版本，可撤销')
                    }}
                    download={(p) => download(p, shape, 'json')}
                  />
                )}
                {(modal === 'step' || modal === 'precise') && (
                  <StepViewer
                    inspect={modal === 'precise'}
                    part={part}
                    shape={shape}
                    file={stepFile}
                    onImport={(p) => {
                      commit(p, true)
                      notify('已导入 STEP · 选择外侧平面可草绘或打孔')
                    }}
                    close={() => setModal('')}
                  />
                )}
                {modal === 'drawing' && (
                  <DrawingPanel part={part} shape={shape} save={(sheet) => {
                    commit({ ...part, drawing: sheet })
                    notify('工程图已保存到当前工程')
                  }} close={() => setModal('')} />
                )}
                {modal==='sheetFlat' && flat && <FlatPanel pattern={flat[1]}
                  name={part.features.find((f)=>f.id===+flat[0])?.name ?? part.name}/>}
                {modal==='cutList' && <CutListPanel items={shape.cutItems ?? []} name={part.name}/>}
                {modal === 'settings' &&
                  (Object.keys(prefs) as (keyof typeof prefs)[]).map((k, i) => (
                    <button className="option" key={k} onClick={() => pref(k)}>
                      {ui(['显示点阵网格', '显示模型阴影', '显示坐标轴', '自动保存到本机'][i])}
                      <span className={'switch ' + (prefs[k] ? 'yes' : '')} />
                    </button>
                  ))}
                {modal === 'help' && (
                  <>
                    {[
                      ['旋转模型', '拖动鼠标'],
                      ['平移模型', 'Shift + 拖动 / 中键拖动'],
                      ['缩放', '滚轮'],
                      ['编辑特征', '双击模型或设计树特征'],
                      ['适应窗口', 'F'],
                      ['草图直线 / 智能尺寸', 'L / D'],
                      ['回退或插入特征', '拖动设计树下方的历史滑块'],
                      ['局部圆角与倒角', '选外边 → 圆角或倒角'],
                      ['孔向导', '单击外平面 → 孔向导'],
                      ['放样切除', '选外平面 → 放样切除 → 画截面 → 设定切除范围'],
                      ['多截面放样', '放样 → 绘制两端 → 预览放样 → 绘制截面'],
                      ['扫描圆管或圆杆', '绘制连续路径 → 扫描 → 设置截面'],
                      ['指定旋转轴', '草图轮廓和构造直线 → 旋转凸台'],
                      ['面、边、点多选', 'Shift + 单击'],
                      ['面上草绘', '单击拉伸外平面 → 面上草绘'],
                      ['草图多选', 'Shift + 单击两条线，或直线与圆'],
                      ['倾斜草绘', '基准面 → 角度基准面 → 在此草绘'],
                      ['关联投影', '面上草绘 → 投影边线 → 保持关联'],
                      ['直槽口', '选择两端圆心 → 指定半径'],
                      ['标准视图', '空格'],
                      ['产品图 PNG', '视图 → 渲染工作室'],
                      ['退出操作', 'Esc'],
                      ['撤销 / 重做', '⌘ Z / ⇧ ⌘ Z'],
                    ].map(([a, b]) => (
                      <div key={a} className="option">
                        {ui(a)}
                        <span>{ui(b)}</span>
                      </div>
                    ))}
                    <p>{ui('长度以毫米输入，角度以度输入。工程仅保存在本地，切换项目之前可导出 JSON 备份。')}</p>
                  </>
                )}
                {modal === 'mass' &&
                  [
                    ['材质', materials[part.material].name],
                    ['体积', fmt(shape.volume) + ' mm³'],
                    ['表面积', fmt(shape.area) + ' mm²'],
                    ['质量', fmt((shape.volume * materials[part.material].density) / 1000) + ' g'],
                  ].map(([a, b]) => (
                    <div className="option" key={a}>
                      {a}
                      <b>{b}</b>
                    </div>
                  ))}
                {modal === 'material' &&
                  materials.map((m, i) => (
                    <button className="option" key={m.name} onClick={() => commit({ ...part, material: i })}>
                      <span
                        className="swatch"
                        style={{
                          backgroundColor: 'rgb(' + m.color.map((c) => Math.round(c * 190)).join(',') + ')',
                        }}
                      />
                      {ui(m.name)}
                      <span className="grow" />
                      {part.material === i ? <Check size={18} /> : m.density + ' g/cm³'}
                    </button>
                  ))}
                {modal === 'rename' && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (rename.trim()) commit({ ...part, name: rename.trim() })
                    }}
                  >
                    <input
                      className="text"
                      autoFocus
                      value={rename}
                      maxLength={48}
                      onChange={(e) => name(e.target.value)}
                    />
                    <div className="actions">
                      <button className="primary" disabled={!rename.trim()}>
                        {ui('确定')}
                      </button>
                    </div>
                  </form>
                )}
                {[
                  'new',
                  'delete',
                  'sample',
                  'plate',
                  'driven',
                  'flange',
                  'advancedPaths',
                  'fabrication',
                  'slotted',
                  'angled',
                  'locator',
                  'configuredBracket',
                  'curvedProfile',
                  'recessCase',
                  'bodyPair',
                  'recessCap',
                  'hubCap',
                  'hubDish',
                  'postCase',
                  'postCap',
                  'radialCap',
                  'radialDish',
                  'patternTray',
                  'patternCase',
                  'ribbedTray',
                  'ribbedCase',
                  'draftCase',
                  'conicalSleeve',
                  'draftedBase',
                  'draftedHub',
                  'sleeve',
                  'tube',
                  'junction',
                  'instrument',
                  'cap',
                  'seal',
                  'channels',
                  'tapered',
                  'pocket',
                  'venturi',
                  'adapter',
                  'reducer',
                  'transition',
                  'serpentine',
                ].includes(modal) && (
                  <>
                    <p>
                      {ui(modal === 'delete'
                        ? '确认删除「' + chosen?.name + '」？'
                        : titles[modal] + '将替换当前工作区。可通过撤销恢复，或先下载工程文件。')}
                    </p>
                    {modal === 'delete' && children.length > 0 && (
                      <div className="cascade">
                        <strong>{ui('将一并删除以下关联特征（')}{children.length}）</strong>
                        <p>{ui(children.map((f) => f.name).join('、'))}</p>
                      </div>
                    )}
                    <div className="actions">
                      <button onClick={() => setModal('')}>{ui('取消')}</button>
                      <button
                        className="primary"
                        onClick={() => {
                          if (modal === 'delete') removeOrToggle(true)
                          else {
                            const examples: Record<string, unknown> = {
                              configuredBracket,
                              curvedProfile,
                              recessCase,
                              bodyPair,
                              recessCap,
                              hubCap,
                              hubDish,
                              postCase,
                              postCap,
                              radialCap,
                              radialDish,
                              patternTray,
                              patternCase,
                              ribbedTray,
                              ribbedCase,
                              draftCase,
                              conicalSleeve,
                              draftedBase,
                              draftedHub,
                              sleeve,
                              tube,
                              junction,
                              instrument,
                              cap,
                              seal,
                              channels,
                              tapered,
                              pocket,
                              venturi,
                              adapter,
                              reducer,
                              transition,
                              serpentine,
                              locator,
                              angled: angledMount,
                              slotted: slottedLink,
                              flange,
                              advancedPaths,
                              fabrication,
                              driven,
                              plate,
                              sample,
                            }
                            const data = examples[modal]
                            commit(data ? openProject(JSON.stringify(data)).part : newPart(ui('零件1')), true)
                          }
                          setModal('')
                        }}
                      >
                        {ui('确定')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
      {projectionJob && <ProjectionDialog key={projectionJob.feature.id} {...projectionJob} />}
      {drawing && (
        <SketchEditor
          key={drawing.feature.id}
          sweepCutGuide={drawing.sweepCut}
          loftGuide={drawing.loft}
          faces={sketchContext?.faces ?? []}
          attachedSweep={attachedSweep}
          initial={drawing.feature}
          initialTool={drawing.tool}
          partName={part.name}
          existing={!drawing.loft?.insert && drawing.feature.id !== nextId}
          canCut={!!shape.volume}
          supports={
            drawing.loft?.insert
              ? supports.filter((f) => !graph.disabled.has(f.id))
              : part.features
                  .slice(
                    0,
                    drawing.feature.id === nextId
                      ? part.features.length
                      : part.features.findIndex((f) => f.id === drawing.feature.id),
                  )
                  .filter((f) => f.kind === 'plane' && !graph.disabled.has(f.id))
          }
          reference={sketchContext?.reference}
          onClose={() => draw(undefined)}
          onSave={saveSketch}
        />
      )}
    </>
  )
}
function cloudHash(target?: CloudTarget) {
  return target?.project.actor
    ? '#' + new URLSearchParams({ project: target.project.id, revision: target.revision.id }).toString()
    : ''
}

function Workspace({ initial, starting }: { initial: Startup; starting?: CloudSnapshot }) {
  useLanguage()
  const [local, keepLocal] = useState(initial)
  const [remote, setRemote] = useState<CloudPartSnapshot & { draft?: CloudDraft } | undefined>(() =>
    starting && 'part' in starting ? starting : undefined,
  )
  const [generation, increment] = useState(0)
  const [assembly, setAssembly] = useState<AssemblySource | undefined>(() =>
    starting && 'assembly' in starting ? assemblySource(starting) :
    location.hash === '#assembly' ? { part: initial.part } : undefined,
  )
  function route(hash: string) {
    history.replaceState(null, '', location.pathname + location.search + hash)
  }
  function assemblySource(snapshot: Extract<CloudSnapshot, { assembly: unknown }>): AssemblySource {
    return { part: local.part, document: snapshot.assembly, assemblyTarget: snapshot, draft: snapshot.draft }
  }
  function openAssembly(source: AssemblySource) {
    setAssembly(source)
    route('#assembly')
  }
  function closeAssembly() {
    setAssembly(undefined)
    route(cloudHash(remote))
  }
  function openCloud(snapshot: CloudSnapshot, current?: Startup) {
    if (current) keepLocal(current)
    if ('assembly' in snapshot) setAssembly(assemblySource(snapshot))
    else {
      setAssembly(undefined)
      const part = openProject(JSON.stringify(snapshot.part)).part
      if (snapshot.draft) openProject(JSON.stringify(snapshot.draft.document))
      setRemote({ ...snapshot, part })
    }
    route(cloudHash(snapshot))
    increment((n) => n + 1)
  }
  function openLocal(part?: Part) {
    if (part) keepLocal((prior) => ({ ...prior, part, notice: '', saved: false, protect: false }))
    setRemote(undefined)
    route('')
    increment((n) => n + 1)
  }
  if (!assembly && remote?.project.role === 'viewer') return <CloudViewer snapshot={remote} exit={() => openLocal()} />
  const state: Startup = remote ? { part: remote.part, saved: true, protect: false, notice: '' } : local
  return (
    <>
      <div style={{ display: assembly ? 'none' : 'contents' }}>
        <App key={generation} initial={state} target={remote} restoredDraft={remote?.draft}
          openCloud={openCloud} openLocal={openLocal} openAssembly={openAssembly} suspended={!!assembly} />
      </div>
      {assembly && (
        <Suspense fallback={<p role="status">{ui('正在加载装配工作台…')}</p>}>
          <AssemblyWorkspace key={generation} source={assembly} exit={closeAssembly} openCloud={openCloud}
            localAssembly={() => { openAssembly({ part: local.part }); increment((n) => n + 1) }} />
        </Suspense>
      )}
    </>
  )
}
const root = createRoot(document.getElementById('root')!)
window.addEventListener('hashchange', () => location.reload())
ready
  .then(async () => {
    let initial: Startup
    try {
      initial = await startWorkspace()
    } catch {
      initial = { part: sample, saved: false, protect: true, notice: '无法访问本机存档' }
    }
    const route = new URLSearchParams(location.hash.slice(1))
    const share = route.get('share'), project = route.get('project'), revision = route.get('revision')
    if (!publicDemo && (share !== null || (project && /^[0-9a-f-]{36}$/.test(project)))) {
      try {
        const snapshot = await (share !== null ?
          cloudApi<CloudSnapshot>('/shared', { share }) :
          cloudApi<CloudSnapshot>(cloudRevisionPath(project!, revision && /^[0-9a-f-]{36}$/.test(revision) ? revision : 'head')))
        root.render(<Workspace initial={initial} starting={snapshot} />)
      } catch (e) {
        let actor: string | undefined
        try { actor = sessionStorage.getItem(lastCloudActor) ?? undefined } catch { /* Offline lookup is optional. */ }
        const [drafts, submissions] = share === null && project && actor
          ? await Promise.all([cloudDrafts(project, actor), cloudSubmissions(project, actor)])
          : [[], []] as const
        const copies = [
          ...drafts.map(({ document }) => ({ document, label: '下载本机工作副本' })),
          ...submissions.flatMap((item) => item.action === 'revisions'
            ? [{ document: item.document, label: '下载待提交工程' }] : []),
        ]
        root.render(<main className="cloud-reader">
          <p role="alert">{ui(e instanceof Error ? e.message : '无法打开云端修订')}</p>
          {copies.map(({ document, label }, i) => <button key={i} onClick={() =>
            downloadBlob(new Blob([JSON.stringify(document)], { type: 'application/json' }), document.name + '.json')}>
            {ui(label)} · {ui(document.name)}
          </button>)}
          <button onClick={() => location.reload()}>{ui('重新连接')}</button>
          <button onClick={() => location.replace(location.pathname + location.search)}>{ui('打开工作台')}</button>
        </main>)
      }
      return
    }
    root.render(<Workspace initial={initial} />)
  })
  .catch(() => root.render(<p>{ui('无法加载几何内核，请刷新页面重试。')}</p>))
