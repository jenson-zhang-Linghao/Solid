import { ui } from './i18n'
import { useState, useEffect, useRef } from 'react'
import {
  Aperture,
  Check,
  Download,
  Focus,
  RotateCcw,
  Sun,
  Orbit,
  Palette,
  Plus,
  Minus,
  Save,
  Crosshair,
  GitFork,
  Layers3,
  Trash2,
} from 'lucide-react'
import { Engine } from './engine'
import type { Shape } from './model'
import { photoScene } from './photo'
import { cameraOf, restoreCamera } from './photoFaces'
import { faceName } from './topology'
import { MaterialNodes } from './MaterialNodes'
import { downloadBlob } from './drawingPdf'
import {
  backgrounds,
  dimensions,
  finishes,
  initialPhoto,
  ratios,
  sizes,
  faceLimit,
  materialLimit,
  initialMaterial,
  validateStudio,
  type MaterialGraph,
  type Photo,
  type StudioAppearance,
} from './studioSpec'
import './photo.css'

type Draft = Omit<StudioAppearance, 'camera'>
const emptyGraph: MaterialGraph = { nodes: [], output: {} }
function draftOf(material: number, saved?: StudioAppearance): Draft {
  if (saved) {
    const { camera: _camera, ...draft } = saved
    return draft
  }
  return { photo: initialPhoto(material), ratio: 0, size: 2048, materials: [], faces: [] }
}

export function PhotoStudio({
  shape,
  material,
  name,
  angle,
  section,
  saved,
  onSave,
}: {
  shape: Shape
  material: number
  name: string
  angle: number[]
  section: boolean
  saved?: StudioAppearance
  onSave: (scene: StudioAppearance) => void
}) {
  // The modal edits appearance for the geometry visible at entry.
  // Publishing scene metadata can rerun the CAD preview without changing it.
  const [renderShape] = useState(shape)
  const [draft, setDraft] = useState(() => draftOf(material, saved))
  const { photo, ratio, size, materials, faces, baseGraph } = draft
  const [tab, setTab] = useState<'scene' | 'nodes'>('scene')
  const [materialId, selectMaterial] = useState(0)
  const [selected, selectFace] = useState('')
  const [repairing, repairFace] = useState('')
  const [picking, pickFaces] = useState(false)
  const [status, setStatus] = useState('')
  const selectedMaterial = materials.find((m) => m.id === materialId)
  const graph = selectedMaterial ?? baseGraph ?? emptyGraph
  const [width, height] = dimensions(ratio, size)
  const [backend, setBackend] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [zoom, setZoom] = useState(100)
  const surface = useRef<HTMLDivElement>(null)
  const backdrop = useRef<HTMLCanvasElement>(null)
  const engine = useRef<Engine | null>(null)
  const scene = useRef<ReturnType<typeof photoScene> | null>(null)
  const picked = scene.current?.faces.resolve(selected)
  const available = scene.current?.faces.assignments(faces)
  const assignment = faces.find((f) => f.face === selected || (picked && available?.get(f.face) === picked))
  const drag = useRef<{ x: number; y: number; mode: 'orbit' | 'pan' | 'pick' } | null>(null)
  const view = useRef(angle)
  const camera = useRef(saved?.camera)
  const current = useRef(draft)
  const highlighted = useRef(selected)
  const update = (change: Partial<Photo>) => setDraft((d) => ({ ...d, photo: { ...d.photo, ...change } }))
  useEffect(() => {
    current.current = draft
    scene.current?.update(photo, baseGraph, materials, faces)
    engine.current?.draw()
    setStatus('')
  }, [draft])
  useEffect(() => {
    highlighted.current = selected
    const face = scene.current?.faces.resolve(selected)
    engine.current?.highlight(face ? [face] : [])
  }, [selected])
  useEffect(() => {
    setBackend('')
    const container = surface.current!
    const bg = backdrop.current!
    const ctx = bg.getContext('2d')!
    let closed = false
    const e = new Engine(container, ({ zoom }) => {
      if (!scene.current || closed) return
      const { width, height } = e.gpu.domElement
      if (bg.width !== width || bg.height !== height) {
        bg.width = width
        bg.height = height
      }
      scene.current.background(ctx, current.current.photo)
      setZoom(Math.round(zoom * 100))
    })
    const ro = new ResizeObserver(() => e.resize(true))
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault()
      const b = container.getBoundingClientRect()
      e.magnify(
        Math.exp(-Math.sign(ev.deltaY) * 0.105),
        ev.clientX - b.left - b.width / 2,
        ev.clientY - b.top - b.height / 2,
      )
    }
    e.init()
      .then((driver) => {
        if (closed) {
          e.dispose()
          return
        }
        engine.current = e
        e.angle = [...view.current]
        e.setShape({ ...renderShape, surfaces: undefined }, true)
        if (!e.mesh) {
          setBackend('')
          setError('请先显示要渲染的实体')
          return
        }
        e.show({ ...e.display, style: 1 })
        restoreCamera(e, camera.current)
        scene.current = photoScene(e)
        const { photo, baseGraph, materials, faces } = current.current
        scene.current.update(photo, baseGraph, materials, faces)
        const face = scene.current.faces.resolve(highlighted.current)
        if (face) e.highlight([face])
        ro.observe(container)
        container.addEventListener('wheel', wheel, { passive: false })
        setBackend(driver)
      })
      .catch(() => {
        if (!closed) setError('无法初始化产品预览，请关闭工作室后重试')
      })
    return () => {
      closed = true
      ro.disconnect()
      container.removeEventListener('wheel', wheel)
      if (engine.current === e) {
        if (scene.current) camera.current = cameraOf(e)
        e.dispose()
      }
      engine.current = null
      scene.current = null
    }
  }, [renderShape])
  async function download() {
    const frame = scene.current
    if (!frame || busy) return
    setBusy(true)
    setError('')
    try {
      engine.current?.resize(true)
      frame.update(photo, baseGraph, materials, faces)
      const blob = await frame.capture(width, height, photo)
      downloadBlob(blob, name + '-' + width + 'x' + height + '.png')
    } catch {
      setError('图片导出失败，请降低分辨率后重试')
    } finally {
      setBusy(false)
    }
  }
  function saveScene() {
    if (!engine.current || !scene.current) return
    engine.current.resize(true)
    const next = { ...draft, camera: cameraOf(engine.current) }
    try {
      validateStudio(next)
      onSave(next)
      setError('')
      setStatus('场景已写入当前工程')
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法保存场景')
    }
  }
  function restoreScene() {
    if (!saved || !engine.current) return
    setDraft(draftOf(material, saved))
    setTab('scene')
    repairFace('')
    selectMaterial(0)
    selectFace('')
    pickFaces(false)
    camera.current = saved.camera
    restoreCamera(engine.current, saved.camera)
    setError('')
  }
  function clickedFace(ev: React.PointerEvent<HTMLDivElement>) {
    const start = drag.current
    if (start?.mode !== 'pick' || Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 5) return
    const bounds = ev.currentTarget.getBoundingClientRect()
    const hit = engine.current?.hit(ev.clientX - bounds.left, ev.clientY - bounds.top)
    const face = hit?.pick?.kind === 'face' ? hit.pick : undefined
    const key = face && (!section || face.support) ? scene.current?.faces.byFace.get(face) : undefined
    selectFace(key ?? '')
    setError(
      hit && !key ? (section ? '请在完整模型中为此面分配材质' : '此面无法唯一定位，无法保存材质分配') : '',
    )
    const material = faces.find((f) => f.face === key)?.material
    if (materialId === 0 && material !== undefined) selectMaterial(material)
  }
  function addMaterial() {
    if (materials.length >= materialLimit) return
    let id = 1
    while (materials.some((m) => m.id === id)) id++
    setDraft((d) => ({ ...d, materials: [...d.materials, initialMaterial(id)] }))
    selectMaterial(id)
  }
  function removeMaterial() {
    setDraft((d) => ({
      ...d,
      materials: d.materials.filter((m) => m.id !== materialId),
      faces: d.faces.filter((f) => f.material !== materialId),
    }))
    selectMaterial(0)
  }
  function editGraph(g: MaterialGraph) {
    const { nodes, output } = g
    setDraft((d) =>
      selectedMaterial
        ? { ...d, materials: d.materials.map((m) => (m.id === materialId ? { ...m, nodes, output } : m)) }
        : { ...d, baseGraph: { nodes, output } },
    )
  }
  function assign() {
    if (!selected || !selectedMaterial || (!repairing && !assignment && faces.length >= faceLimit)) return
    setDraft((d) => ({
      ...d,
      faces: [
        ...d.faces.filter((f) => f.face !== selected && f.face !== repairing && f.face !== assignment?.face),
        { face: selected, material: materialId },
      ],
    }))
    repairFace('')
    selectFace('')
  }
  const unavailable = available ? faces.filter((f) => !available.has(f.face)) : []
  const materialSelect = (
    <select aria-label={ui('渲染材质')} value={materialId} onChange={(ev) => selectMaterial(+ev.target.value)}>
      <option value={0}>{ui('零件默认材质')}</option>
      {materials.map((m) => (
        <option key={m.id} value={m.id}>
          {ui(m.name)}
        </option>
      ))}
    </select>
  )
  function slider(
    key: 'rough' | 'metal' | 'light' | 'keyPower' | 'fillPower' | 'exposure' | 'shadow',
    label: string,
    min = 0,
    max = 100,
    unit = '%',
    step = 1,
  ) {
    return (
      <label className="photo-range">
        {ui(label)}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          aria-label={ui(label)}
          value={photo[key]}
          disabled={key === 'shadow' && backgrounds[photo.background].base === 'transparent'}
          onChange={(ev) => update({ [key]: ev.target.valueAsNumber })}
        />
        <output>
          {ui(key === 'shadow' && backgrounds[photo.background].base === 'transparent'
            ? '关闭'
            : photo[key] + unit)}
        </output>
      </label>
    )
  }
  const [a, b] = ratios[ratio]
  return (
    <div className={'photo-layout' + (tab === 'nodes' ? ' photo-layout-nodes' : '')}>
      <div className="photo-preview">
        <div className="photo-toolbar">
          <strong title={ui(name)}>
            {ui(name)}
            {ui(section ? ' · 剖视' : '')}
          </strong>
          <span className="grow" />
          <button title={ui('缩小预览')} onClick={() => engine.current?.magnify(0.8)}>
            <Minus size={15} />
          </button>
          <output>{zoom}%</output>
          <button title={ui('放大预览')} onClick={() => engine.current?.magnify(1.25)}>
            <Plus size={15} />
          </button>
          <button title={ui('适应画幅')} onClick={() => engine.current?.fit()}>
            <Focus size={16} />
          </button>
          <button
            title={ui('恢复建模视角')}
            onClick={() => {
              const e = engine.current
              if (e) {
                e.angle = [...view.current]
                e.fit()
              }
            }}
          >
            <Orbit size={16} />
          </button>
        </div>
        <div className="photo-mat">
          <div
            className="photo-frame"
            style={{ aspectRatio: a + '/' + b, width: 'min(100cqw, ' + (100 * a) / b + 'cqh)' }}
          >
            <canvas ref={backdrop} />
            <div
              ref={surface}
              className={'photo-surface' + (picking ? ' photo-picking' : '')}
              onPointerDown={(ev) => {
                if (ev.button > 1) return
                ev.preventDefault()
                ev.currentTarget.setPointerCapture(ev.pointerId)
                drag.current = {
                  x: ev.clientX,
                  y: ev.clientY,
                  mode: ev.shiftKey || ev.button === 1 ? 'pan' : picking ? 'pick' : 'orbit',
                }
              }}
              onPointerMove={(ev) => {
                const prev = drag.current
                if (!prev || prev.mode === 'pick') return
                const dx = ev.clientX - prev.x,
                  dy = ev.clientY - prev.y
                if (prev.mode === 'pan') engine.current?.pan(dx, dy)
                else engine.current?.orbit(dx, dy)
                prev.x = ev.clientX
                prev.y = ev.clientY
              }}
              onPointerUp={clickedFace}
              onLostPointerCapture={() => (drag.current = null)}
            />
            {!backend && <span>{ui(error || '正在准备预览…')}</span>}
          </div>
        </div>
        <div className="photo-caption">
          <span>{backend}</span>
          {ui(picking ? '点选实体表面 · Shift + 拖动平移' : '拖动旋转 · Shift + 拖动平移 · 滚轮缩放')}
        </div>
      </div>
      <div className="photo-controls">
        <div className="photo-tabs" role="group" aria-label={ui('渲染设置')}>
          <button aria-pressed={tab === 'scene'} onClick={() => setTab('scene')}>
            <Layers3 />
            {ui('场景')}
          </button>
          <button
            aria-pressed={tab === 'nodes'}
            onClick={() => {
              setTab('nodes')
              pickFaces(false)
              selectFace('')
            }}
          >
            <GitFork />
            {ui('材质节点')}
          </button>
        </div>
        <div key={tab} className="photo-scroll">
          {tab === 'nodes' ? (
            <>
              <div className="photo-material-row">
                {materialSelect}
                <button disabled={materials.length >= materialLimit} onClick={addMaterial}>
                  <Plus />
                  {ui('新建材质')}
                </button>
              </div>
              {selectedMaterial && (
                <div className="photo-material-row">
                  <input
                    aria-label={ui('材质名称')}
                    maxLength={40}
                    key={selectedMaterial.id}
                    defaultValue={selectedMaterial.name}
                    onBlur={(ev) => {
                      const name = ev.target.value.trim()
                      if (name)
                        setDraft((d) => ({
                          ...d,
                          materials: d.materials.map((m) => (m.id === materialId ? { ...m, name } : m)),
                        }))
                      else ev.target.value = selectedMaterial.name
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter') ev.currentTarget.blur()
                    }}
                  />
                  <button onClick={removeMaterial} aria-label={ui('删除材质')}>
                    <Trash2 />
                  </button>
                </div>
              )}
              {selectedMaterial && !faces.some((face) => face.material === materialId) && (
                <small className="photo-note">{ui('在场景中把此材质指定给一个面即可预览。')}</small>
              )}
              <MaterialNodes key={materialId} graph={graph} change={editGraph} />
            </>
          ) : (
            <>
              <div className="photo-head">
                <Palette />
                {ui('表面外观')}
                <span className="grow" />
                <button onClick={() => setDraft((d) => ({ ...d, photo: initialPhoto(material) }))}>
                  <RotateCcw />
                  {ui('重置外观')}
                </button>
              </div>
              <div className="photo-swatches">
                {finishes.map((f) => (
                  <button key={ui(f.name)} aria-pressed={f.name === photo.name} onClick={() => update(f)}>
                    <i style={{ backgroundColor: f.color }} />
                    {ui(f.name)}
                  </button>
                ))}
              </div>
              <label className="photo-color">
                {ui('表面颜色')}
                <span className="grow" />
                <input
                  type="color"
                  value={photo.color}
                  onChange={(ev) => update({ color: ev.target.value, name: '' })}
                />
                {photo.color.toUpperCase()}
              </label>
              {ui(slider('metal', '金属度'))}
              {ui(slider('rough', '粗糙度'))}
              <div className="photo-head">
                <Crosshair />
                {ui('逐面材质')}
                <span className="grow" />
                <button
                  aria-pressed={picking}
                  onClick={() => {
                    pickFaces(!picking)
                    selectFace('')
                    setError('')
                  }}
                >
                  {ui(picking ? '退出选面' : '选取表面')}
                </button>
              </div>
              {picking && (
                <p className="photo-note">
                  {ui(section ? '剖切面为显示辅助面。请选择原实体表面。' : '点选预览中的实体表面。')}
                </p>
              )}
              <div className="photo-material-row">
                {materialSelect}
                <button
                  disabled={materials.length >= materialLimit}
                  onClick={() => {
                    addMaterial()
                    setTab('nodes')
                    pickFaces(false)
                    selectFace('')
                  }}
                >
                  <Plus />
                  {ui('新建材质')}
                </button>
              </div>
              {picked && (
                <div className="photo-face-actions">
                  <output>
                    {ui(picked.plane === undefined
                      ? '特征 ' + picked.owner + ' 表面'
                      : faceName(picked.plane, picked.sign))}
                  </output>
                  <button
                    disabled={!selectedMaterial || (!repairing && !assignment && faces.length >= faceLimit)}
                    onClick={assign}
                  >
                    {ui(repairing ? '替换材质绑定' : '应用到选中面')}
                  </button>
                  {assignment && (
                    <button
                      onClick={() =>
                        setDraft((d) => ({ ...d, faces: d.faces.filter((f) => f.face !== assignment.face) }))
                      }
                    >
                      {ui('清除面材质')}
                    </button>
                  )}
                </div>
              )}
              {!!faces.length && (
                <div className="photo-bindings" aria-label={ui('已分配的表面')}>
                  {faces.map((binding, i) => {
                    const match = available?.get(binding.face)
                    return (
                      <div key={binding.face}>
                        <button
                          title={binding.face}
                          disabled={!match}
                          onClick={() => {
                            selectFace(binding.face)
                            selectMaterial(binding.material)
                          }}
                        >
                          {ui('面 ')}{i + 1} · {ui(materials.find((m) => m.id === binding.material)?.name)}
                        </button>
                        {!match && !section && available && (
                          <button
                            onClick={() => {
                              repairFace(binding.face)
                              selectMaterial(binding.material)
                              selectFace('')
                              pickFaces(true)
                            }}
                          >
                            {ui('重选表面')}
                          </button>
                        )}
                        <button
                          aria-label={ui('移除面 ' + (i + 1) + ' 的材质')}
                          onClick={() =>
                            setDraft((d) => ({
                              ...d,
                              faces: d.faces.filter((f) => f.face !== binding.face),
                            }))
                          }
                        >
                          <Trash2 />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
              {repairing && (
                <p className="photo-note" role="status">
                  {ui('点选替代面，再确认材质绑定。')}
                  <button onClick={() => repairFace('')}>{ui('取消重选')}</button>
                </p>
              )}
              {!!unavailable.length && (
                <p className="photo-note">
                  {unavailable.length}{ui(' 个面当前不可定位。可在完整模型中检查，或选取新面重新分配。')}
                </p>
              )}
              <div className="photo-head">
                <Sun />
                {ui('灯光与背景')}
              </div>
              {ui(slider('light', '主光角度', -180, 180, '°'))}
              {ui(slider('keyPower', '主光强度', 0, 200))}
              {ui(slider('fillPower', '补光强度', 0, 200))}
              {ui(slider('exposure', '曝光', -2, 2, ' EV', 0.1))}
              {ui(slider('shadow', '阴影'))}
              <div className="photo-scenes">
                {backgrounds.map((bg, i) => (
                  <button
                    key={bg.name}
                    aria-pressed={i === photo.background}
                    onClick={() => update({ background: i })}
                  >
                    <i
                      style={
                        bg.base === 'transparent'
                          ? {}
                          : { background: 'linear-gradient(' + bg.top + ', ' + bg.base + ')' }
                      }
                    >
                      {i === photo.background && <Check size={14} />}
                    </i>
                    {ui(bg.name)}
                  </button>
                ))}
              </div>
              <div className="photo-head">
                <Aperture />
                {ui('画幅与分辨率')}
              </div>
              <div className="photo-ratios">
                {ratios.map(([w, h], i) => (
                  <button
                    key={i}
                    aria-pressed={ratio === i}
                    onClick={() => setDraft((d) => ({ ...d, ratio: i }))}
                  >
                    {w}∶{h}
                  </button>
                ))}
              </div>
              <select
                aria-label={ui('图片分辨率')}
                value={size}
                onChange={(e) => setDraft((d) => ({ ...d, size: +e.target.value }))}
              >
                {sizes.map((s) => (
                  <option key={s} value={s}>
                    {dimensions(ratio, s).join(' × ')} px
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
        <div className="photo-footer">
          {error && <div role="alert">{ui(error)}</div>}
          {status && (
            <div className="photo-save-status" role="status">
              {ui(status)}
            </div>
          )}
          <div className="photo-save-actions">
            <button disabled={!backend || busy} onClick={saveScene}>
              <Save size={15} />
              {ui('保存场景')}
            </button>
            <button disabled={!saved || !backend || busy} onClick={restoreScene}>
              <RotateCcw size={15} />
              {ui('恢复已保存场景')}
            </button>
          </div>
          <button className="primary" disabled={!backend || busy} onClick={download}>
            <Download size={16} />
            {ui(busy ? '正在导出…' : '导出 PNG')}
          </button>
        </div>
      </div>
    </div>
  )
}
