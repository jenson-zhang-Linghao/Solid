import { ui } from './i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Box,
  Crosshair,
  Focus,
  GitFork,
  Layers,
  MoveUp,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import type { XYZ } from './advancedSpec'
import type { Pose } from './assembly'
import type { Shape } from './model'
import { iso } from './engine'
import { MeshAxisSelect, MeshGraphPanel, MeshNumber } from './MeshGraphPanel'
import {
  copyMesh,
  extrudeMeshRegion,
  meshAfterModifiers,
  meshBounds,
  meshRegion,
  moveMeshVertex,
} from './meshGeometry'
import { meshInstances, singleMeshPose } from './meshNodes'
import {
  emptyMeshGraph,
  meshLimits,
  nextMeshId,
  validateMeshCopy,
  type EditableMesh,
  type MeshCopy,
  type MeshModifier,
} from './meshSpec'
import { MeshViewport, type MeshPick } from './meshViewport'
import './meshWorkspace.css'

type Tab = 'edit' | 'modifiers' | 'nodes'
const single = [singleMeshPose]
const message = (e: unknown) => (e instanceof Error ? e.message : '无法更新网格')

export function MeshWorkspace({
  saved,
  source,
  save,
  name,
}: {
  saved?: MeshCopy
  source: () => Shape
  save: (copy: MeshCopy) => void
  name: string
}) {
  const [start] = useState(() => {
    try {
      return { copy: saved ?? { mesh: copyMesh(source()), modifiers: [], graph: emptyMeshGraph() } }
    } catch (error) {
      return { error: message(error) }
    }
  })
  return start.copy ? (
    <MeshEditor initial={start.copy} saved={saved} save={save} name={name} />
  ) : (
    <p className="mesh-start-error" role="alert">
      {ui(start.error)}
    </p>
  )
}

type History = { past: MeshCopy[]; copy: MeshCopy; future: MeshCopy[] }
function MeshEditor({
  initial,
  saved,
  save,
  name,
}: {
  initial: MeshCopy
  saved?: MeshCopy
  save: (copy: MeshCopy) => void
  name: string
}) {
  const [history, remember] = useState<History>(() => ({ copy: initial, past: [], future: [] }))
  const { copy, past, future } = history
  const [checkpoint, setCheckpoint] = useState(saved)
  const [tab, setTab] = useState<Tab>('edit')
  const [mode, setMode] = useState<MeshPick['kind']>('face')
  const [pick, select] = useState<MeshPick>()
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [distance, setDistance] = useState(8)
  const [renderReady, setRenderReady] = useState(false)
  const modified = useMemo(() => {
    try {
      return { mesh: meshAfterModifiers(copy.mesh, copy.modifiers) }
    } catch (error) {
      return { mesh: copy.mesh, error: message(error) }
    }
  }, [copy.mesh, copy.modifiers])
  const placements = useMemo(() => {
    if (modified.error) return { poses: single }
    try {
      return { poses: meshInstances(copy.graph, modified.mesh.triangles.length / 3) }
    } catch (error) {
      return { poses: single, error: message(error) }
    }
  }, [copy.graph, modified])
  const selectedRegion = useMemo(() => {
    if (pick?.kind !== 'face' || pick.id * 3 >= copy.mesh.triangles.length) return
    try {
      return meshRegion(copy.mesh, pick.id)
    } catch {
      return
    }
  }, [copy.mesh, pick])
  const point = pick?.kind === 'vertex' ? copy.mesh.vertices[pick.id] : undefined
  const bounds = useMemo(() => meshBounds(modified.mesh), [modified.mesh])
  const step: XYZ = bounds.hi.map((max, i) =>
    Math.min(100000, Math.ceil((max - bounds.lo[i]) * 1.1) || 10),
  ) as XYZ
  const display = tab === 'edit' ? copy.mesh : modified.mesh
  const poses = tab === 'nodes' ? placements.poses : single
  const previewError = modified.error ?? placements.error

  function apply(next: MeshCopy) {
    remember((h) => ({ past: [...h.past.slice(-23), h.copy], copy: next, future: [] }))
    setError('')
    setNote('')
  }
  function undo(redo = false) {
    remember((h) => {
      const next = redo ? h.future[0] : h.past.at(-1)
      if (!next) return h
      return {
        copy: next,
        past: redo ? [...h.past, h.copy] : h.past.slice(0, -1),
        future: redo ? h.future.slice(1) : [h.copy, ...h.future],
      }
    })
    select(undefined)
    setError('')
    setNote('')
  }
  function store() {
    try {
      if (previewError) throw Error(previewError)
      validateMeshCopy(copy)
      save(copy)
      setCheckpoint(copy)
      setError('')
      setNote('网格副本已写入当前工程')
    } catch (e) {
      setError(message(e))
    }
  }
  function addModifier(kind: MeshModifier['kind']) {
    const id = nextMeshId(copy.modifiers)
    const mod: MeshModifier =
      kind === 'subdivide'
        ? { id, kind, enabled: true, levels: 1 }
        : {
            id,
            kind,
            enabled: true,
            axis: 0,
            offset: Math.min(1e6, Math.ceil(bounds.hi[0] + step[0] * 0.12)),
            bisect: false,
            side: 1,
          }
    apply({ ...copy, modifiers: [...copy.modifiers, mod] })
  }
  const editModifier = (mod: MeshModifier) =>
    apply({ ...copy, modifiers: copy.modifiers.map((m) => (m.id === mod.id ? mod : m)) })
  function reorder(i: number, target: number) {
    const modifiers = copy.modifiers.slice()
    ;[modifiers[i], modifiers[target]] = [modifiers[target], modifiers[i]]
    apply({ ...copy, modifiers })
  }
  const layer = tab === 'edit' ? '基础网格' : tab === 'modifiers' ? '修改器结果' : '几何输出'
  return (
    <div
      className="mesh-workspace"
      onKeyDown={(e) => {
        if (
          (e.metaKey || e.ctrlKey) &&
          e.key.toLowerCase() === 'z' &&
          !(e.target instanceof HTMLInputElement)
        ) {
          e.preventDefault()
          e.stopPropagation()
          undo(e.shiftKey)
        }
      }}
    >
      <MeshPreview
        name={name}
        layer={ui(layer)}
        mesh={display}
        poses={poses}
        editing={tab === 'edit'}
        mode={mode}
        onPick={select}
        ready={setRenderReady}
        vertex={point ? pick?.id : undefined}
        faces={selectedRegion?.faces}
      />
      <div className="mesh-sidebar">
        <div className="mesh-tabs" role="group" aria-label={ui('网格工作区页面')}>
          {(
            [
              ['edit', '编辑网格', Box],
              ['modifiers', '修改器', Layers],
              ['nodes', '几何节点', GitFork],
            ] as const
          ).map(([id, title, Icon]) => (
            <button
              key={id}
              aria-pressed={tab === id}
              onClick={() => {
                setTab(id)
                select(undefined)
                setError('')
              }}
            >
              <Icon size={16} />
              {ui(title)}
            </button>
          ))}
        </div>
        <div className="mesh-sidebar-tools">
          <button disabled={!past.length} onClick={() => undo()}>
            <Undo2 size={16} />
            {ui('撤销网格修改')}
          </button>
          <button disabled={!future.length} onClick={() => undo(true)}>
            <Redo2 size={16} />
            {ui('重做')}
          </button>
        </div>
        <div className="mesh-sidebar-scroll" key={tab}>
          {tab === 'edit' && (
            <>
              <p className="mesh-help">{ui('在预览里选择顶点或面，也可以输入编号。')}</p>
              <div className="mesh-segment" role="group" aria-label={ui('网格选择模式')}>
                <button
                  aria-pressed={mode === 'vertex'}
                  onClick={() => {
                    setMode('vertex')
                    select(undefined)
                  }}
                >
                  {ui('顶点')}
                </button>
                <button
                  aria-pressed={mode === 'face'}
                  onClick={() => {
                    setMode('face')
                    select(undefined)
                  }}
                >
                  {ui('面')}
                </button>
              </div>
              <MeshNumber
                key={mode}
                label={ui(mode === 'vertex' ? '顶点编号' : '三角面编号')}
                value={pick?.id !== undefined ? pick.id + 1 : 0}
                min={1}
                max={mode === 'vertex' ? copy.mesh.vertices.length : copy.mesh.triangles.length / 3}
                integral
                change={(id) => select({ kind: mode, id: id - 1 })}
              />
              {point && pick?.kind === 'vertex' && (
                <VertexFields
                  key={pick.id + '/' + point.join(',')}
                  position={point}
                  move={(next) => {
                    try {
                      apply({ ...copy, mesh: moveMeshVertex(copy.mesh, pick.id, next) })
                    } catch (e) {
                      setError(message(e))
                    }
                  }}
                />
              )}
              {selectedRegion && mode === 'face' && (
                <div className="mesh-fields">
                  <output className="mesh-selection">
                    {ui('已选 ')}{selectedRegion.faces.length}{ui(' 个相连的共面三角面')}
                  </output>
                  <MeshNumber
                    label={ui('挤出距离（mm）')}
                    value={distance}
                    min={-10000}
                    max={10000}
                    step={0.1}
                    change={setDistance}
                  />
                  <button
                    className="mesh-action"
                    onClick={() => {
                      try {
                        apply({ ...copy, mesh: extrudeMeshRegion(copy.mesh, selectedRegion, distance) })
                      } catch (e) {
                        setError(message(e))
                      }
                    }}
                  >
                    <MoveUp size={16} />
                    {ui('挤出选中面')}
                  </button>
                </div>
              )}
            </>
          )}
          {tab === 'modifiers' && (
            <>
              <div className="mesh-actions">
                <button
                  disabled={copy.modifiers.length >= meshLimits.modifiers}
                  onClick={() => addModifier('subdivide')}
                >
                  <Plus size={15} />
                  {ui('添加细分')}
                </button>
                <button
                  disabled={copy.modifiers.length >= meshLimits.modifiers}
                  onClick={() => addModifier('mirror')}
                >
                  <Plus size={15} />
                  {ui('添加镜像')}
                </button>
              </div>
              <p className="mesh-help">{ui('修改器从上到下执行。取消勾选可以查看停用后的结果。')}</p>
              <ol className="mesh-stack" aria-label={ui('修改器堆栈')}>
                {copy.modifiers.map((mod, i) => {
                  const title = mod.kind === 'subdivide' ? '细分' : '镜像'
                  return (
                    <li className="mesh-node" key={mod.id} aria-label={ui(title + ' ' + mod.id)}>
                      <header>
                        <label className="mesh-check">
                          <input
                            aria-label={ui('启用' + title + ' ' + mod.id)}
                            type="checkbox"
                            checked={mod.enabled}
                            onChange={(e) => editModifier({ ...mod, enabled: e.target.checked })}
                          />
                          {ui(title)}
                        </label>
                        <span className="grow" />
                        <button
                          aria-label={ui('上移' + title + ' ' + mod.id)}
                          disabled={i === 0}
                          onClick={() => reorder(i, i - 1)}
                        >
                          <ChevronUp size={16} />
                        </button>
                        <button
                          aria-label={ui('下移' + title + ' ' + mod.id)}
                          disabled={i === copy.modifiers.length - 1}
                          onClick={() => reorder(i, i + 1)}
                        >
                          <ChevronDown size={16} />
                        </button>
                        <button
                          aria-label={ui('删除' + title + ' ' + mod.id)}
                          onClick={() =>
                            apply({
                              ...copy,
                              modifiers: copy.modifiers.filter((m) => m.id !== mod.id),
                            })
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </header>
                      <div className="mesh-node-fields">
                        {mod.kind === 'subdivide' ? (
                          <MeshNumber
                            label={ui('细分级别 ' + mod.id)}
                            value={mod.levels}
                            integral
                            min={1}
                            max={3}
                            change={(levels) => editModifier({ ...mod, levels })}
                          />
                        ) : (
                          <>
                            <MeshAxisSelect
                              label={ui('镜像轴 ' + mod.id)}
                              axis={mod.axis}
                              change={(axis) => editModifier({ ...mod, axis })}
                            />
                            <MeshNumber
                              label={ui('镜像平面位置（mm） ' + mod.id)}
                              value={mod.offset}
                              min={-1e6}
                              max={1e6}
                              step={0.1}
                              change={(offset) => editModifier({ ...mod, offset })}
                            />
                            <label className="mesh-check">
                              <input
                                type="checkbox"
                                checked={mod.bisect}
                                aria-label={ui('裁切并拼合 ' + mod.id)}
                                onChange={(e) => editModifier({ ...mod, bisect: e.target.checked })}
                              />
                              {ui('裁切并拼合')}
                            </label>
                            {mod.bisect && (
                              <label className="mesh-number">
                                <span>{ui('保留侧')}</span>
                                <select
                                  aria-label={ui('镜像保留侧 ' + mod.id)}
                                  value={mod.side}
                                  onChange={(e) => editModifier({ ...mod, side: +e.target.value as 1 | -1 })}
                                >
                                  <option value={1}>{ui('坐标较大侧')}</option>
                                  <option value={-1}>{ui('坐标较小侧')}</option>
                                </select>
                              </label>
                            )}
                          </>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </>
          )}
          {tab === 'nodes' && (
            <MeshGraphPanel graph={copy.graph} step={step} change={(graph) => apply({ ...copy, graph })} />
          )}
        </div>
        <div className="mesh-footer">
          {(error || previewError) && (
            <div role="alert">
              {error || previewError}
              {ui(previewError && ' · 当前预览使用可用的上游几何')}
            </div>
          )}
          <div className="mesh-footer-status" role="status">
            {ui(note || (checkpoint === copy ? '已写入工程' : '网格副本尚未写入工程'))}
          </div>
          <button
            className="primary"
            disabled={!renderReady || !!previewError || checkpoint === copy}
            onClick={store}
          >
            <Save size={16} />
            {ui('保存网格工作区')}
          </button>
        </div>
      </div>
    </div>
  )
}

function VertexFields({ position, move }: { position: XYZ; move: (point: XYZ) => void }) {
  const [point, setPoint] = useState<XYZ>(position)
  return (
    <div className="mesh-fields">
      {(['X', 'Y', 'Z'] as const).map((axis, i) => (
        <MeshNumber
          key={axis}
          label={ui('顶点 ' + axis + '（mm）')}
          value={point[i]}
          min={-1e6}
          max={1e6}
          step={0.1}
          change={(value) => {
            const next = [...point] as XYZ
            next[i] = value
            setPoint(next)
          }}
        />
      ))}
      <button
        className="mesh-action"
        disabled={position.every((v, i) => v === point[i])}
        onClick={() => move(point)}
      >
        <Crosshair size={16} />
        {ui('移动顶点')}
      </button>
    </div>
  )
}

function MeshPreview({
  name,
  layer,
  mesh,
  poses,
  editing,
  mode,
  vertex,
  faces,
  onPick,
  ready,
}: {
  name: string
  layer: string
  mesh: EditableMesh
  poses: Pose[]
  editing: boolean
  mode: MeshPick['kind']
  vertex?: number
  faces?: number[]
  onPick: (pick?: MeshPick) => void
  ready: (ok: boolean) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const preview = useRef<MeshViewport | undefined>(undefined)
  const [backend, setBackend] = useState('')
  const [failure, setFailure] = useState('')
  const [zoom, setZoom] = useState(100)
  const current = useRef({ mesh, poses, editing, vertex, faces })
  const gesture = useRef<{ x: number; y: number; pan: boolean; dragged: boolean } | undefined>(undefined)
  useEffect(() => {
    current.current = { mesh, poses, editing, vertex, faces }
    preview.current?.set(mesh, poses, editing)
    preview.current?.highlight(vertex, faces)
  }, [mesh, poses, editing, vertex, faces])
  useEffect(() => {
    const container = host.current!
    const vp = new MeshViewport(container, (v) => setZoom(Math.round(v * 100)))
    let closed = false
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const bounds = container.getBoundingClientRect()
      vp.view.magnify(
        Math.exp(-Math.sign(e.deltaY) * 0.1),
        e.clientX - bounds.left - bounds.width / 2,
        e.clientY - bounds.top - bounds.height / 2,
      )
    }
    vp.init()
      .then((driver) => {
        if (closed) {
          vp.dispose()
          return
        }
        preview.current = vp
        const props = current.current
        vp.set(props.mesh, props.poses, props.editing)
        vp.highlight(props.vertex, props.faces)
        container.addEventListener('wheel', wheel, { passive: false })
        setBackend(driver)
        ready(true)
      })
      .catch(() => {
        if (!closed) setFailure('无法初始化网格预览')
      })
    return () => {
      closed = true
      container.removeEventListener('wheel', wheel)
      if (preview.current === vp) vp.dispose()
      preview.current = undefined
    }
  }, [])
  return (
    <div className="mesh-preview">
      <div className="mesh-preview-toolbar">
        <strong title={ui(name)}>{ui(name)}</strong>
        <span>{ui(layer)}</span>
        <span className="grow" />
        <output>{zoom}%</output>
        <button title={ui('适应网格')} aria-label={ui('适应网格')} onClick={() => preview.current?.fit()}>
          <Focus size={17} />
        </button>
        <button
          title={ui('恢复等轴测')}
          aria-label={ui('恢复等轴测')}
          onClick={() => {
            const vp = preview.current
            if (vp) {
              vp.view.angle = iso
              vp.fit()
            }
          }}
        >
          <RotateCcw size={16} />
        </button>
      </div>
      <div
        className="mesh-canvas"
        ref={host}
        onPointerDown={(e) => {
          if (e.button > 1) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          gesture.current = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 1, dragged: false }
        }}
        onPointerMove={(e) => {
          const drag = gesture.current
          const vp = preview.current
          if (!drag || !vp) return
          const dx = e.clientX - drag.x,
            dy = e.clientY - drag.y
          if (!drag.dragged && Math.hypot(dx, dy) < 4) return
          drag.dragged = true
          if (drag.pan) vp.view.pan(dx, dy)
          else vp.view.orbit(dx, dy)
          drag.x = e.clientX
          drag.y = e.clientY
        }}
        onPointerUp={(e) => {
          const drag = gesture.current
          gesture.current = undefined
          if (!drag || drag.dragged || drag.pan || !editing) return
          const b = e.currentTarget.getBoundingClientRect()
          onPick(preview.current?.pick(e.clientX - b.left, e.clientY - b.top, mode))
        }}
        onLostPointerCapture={() => {
          gesture.current = undefined
        }}
      >
        {!backend && <div className="mesh-viewport-wait">{ui(failure || '正在准备网格预览…')}</div>}
      </div>
      <div className="mesh-preview-footer">
        <span>{backend}</span>
        <output aria-label={ui('预览实例数量')}>{poses.length}{ui(' 个实例')}</output>
        <output aria-label={ui('预览网格统计')}>
          {mesh.vertices.length}{ui(' 顶点 · ')}{mesh.triangles.length / 3}{ui(' 三角面')}
        </output>
      </div>
    </div>
  )
}
