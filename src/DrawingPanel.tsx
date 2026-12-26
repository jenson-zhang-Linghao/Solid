import { ui, useLanguage } from './i18n'
import { useEffect, useMemo, useState } from 'react'
import { Download, LoaderCircle } from 'lucide-react'
import {
  drawingScales,
  drawingTarget,
  isCircular,
  paperSizes,
  validateDrawing,
  viewNames,
  type DrawingGeometry,
  type CircularAnnotation,
  type DrawingHole,
  type DrawingTargets,
  type DrawingSheet,
} from './drawing'
import { planeFrame, projectPoint } from './frame'
import { makeSheet } from './drawingScene'
import { DrawingDimensionsEditor } from './DrawingDimensionsEditor'
import { dimensionsFor } from './drawingDimensions'
import { downloadBlob, drawingPdf } from './drawingPdf'
import { reconstruction, unsupportedStep } from './step'
import { topology, type Edge } from './topology'
import { circlePoint, parseArcKey } from './rotary'
import { edgeName } from './finishing'
import type { Shape } from './model'
import type { Part } from './project'
import './drawing.css'

const rounded = (n: number) => +n.toFixed(3)

export function holesFor(part: Part, shape: Shape): DrawingTargets {
  const views = { 1: 'right', 2: 'top', 3: 'front' } as const
  if (!shape.holeRims?.length && !shape.rotary?.length) return []
  const { projectable } = topology(shape)
  const arcTarget = (edge: string, item?: Edge): DrawingHole | undefined => {
    const ref = parseArcKey(edge)
    const arc = item?.arc
    if (!ref || !arc) return
    const axis = (arc.normal.findIndex((n) => Math.abs(n) > 1 - 1e-8) + 1) as keyof typeof views
    const view = views[axis]
    if (!view) return
    const owner = part.features.find((f) => f.id === ref.surface.owner)
    if (!owner) return
    const basis = planeFrame(axis === 1 ? 2 : axis === 2 ? 1 : 0)
    return {
      edge,
      view,
      center: projectPoint(basis, arc.center),
      radius: arc.radius,
      tip: ref.open ? projectPoint(basis, circlePoint(arc, 0.5)) : undefined,
      label:
        owner.name +
        ' · ' +
        edgeName({ owner: owner.id, a: 1, b: 0, arc: ref }) +
        ' · Ø' +
        rounded(arc.radius * 2),
    }
  }
  const choices: DrawingTargets = [...projectable].flatMap(([edge, item]) => {
    const rim = item.holeRim
    if (!rim?.ref.hole) return []
    const axis = Math.abs(rim.ref.a) as keyof typeof views
    const view = views[axis]
    const plane = axis === 1 ? 2 : axis === 2 ? 1 : 0
    const owner = part.features.find((f) => f.id === rim.ref.owner)
    if (!owner || !view) return []
    const { member, rim: lip } = rim.ref.hole
    const center = projectPoint(planeFrame(plane), rim.center)
    return [
      {
        edge,
        view,
        center,
        radius: rim.radius,
        label: `${owner.name} · ${member + 1} · ${lip === 'entry' ? '入口' : '肩部'} · Ø${rounded(rim.radius * 2)}`,
      },
    ]
  })
  for (const [edge, item] of projectable) {
    if (!item.ref?.arc) continue
    const choice = arcTarget(edge, item)
    if (choice) choices.push(choice)
  }
  choices.resolve = (key) => (key.startsWith('arc:') ? arcTarget(key, projectable.get(key)) : undefined)
  return choices
}

function defaultSheet(part: Part, shape: Shape): DrawingSheet {
  let lo = Infinity,
    hi = -Infinity
  for (let i = 2; i < shape.pos.length; i += 3) {
    lo = Math.min(lo, -shape.pos[i])
    hi = Math.max(hi, -shape.pos[i])
  }
  return {
    sectionY: rounded((lo + hi) / 2),
    scale: '1:1',
    paper: 'A4',
    hidden: true,
    title: '',
    number: '',
    author: '',
    revision: 'A',
    annotations: [],
  }
}
const fields = { title: '图纸名称', number: '图号', revision: '版本', author: '绘制人' } as const

export function DrawingPanel({
  part,
  shape,
  save,
  close,
}: {
  part: Part
  shape: Shape
  save: (sheet: DrawingSheet) => void
  close: () => void
}) {
  const [sheet, setSheet] = useState(() => part.drawing ?? defaultSheet(part, shape))
  const [section, setSection] = useState(String(sheet.sectionY))
  const [data, setData] = useState<DrawingGeometry>()
  const [failure, setFailure] = useState('')
  const [notice, setNotice] = useState('')
  const holes = useMemo(() => holesFor(part, shape), [part, shape])
  const dimensions = useMemo(() => dimensionsFor([{ part, shape }]), [part, shape])
  const [target, setTarget] = useState('')
  const source = holes.find((h) => h.edge === target) ?? holes[0]
  const missing = sheet.annotations.flatMap((annotation, index) =>
    !isCircular(annotation) || drawingTarget(holes, annotation) ? [] : [index],
  )
  const [lastRepair, setLastRepair] = useState(-1)

  useEffect(() => {
    const bad = unsupportedStep(part)
    setData(undefined)
    setFailure('')
    if (bad) {
      setFailure('当前特征无法重建工程图 · ' + bad.name)
      return
    }
    let worker: Worker
    try {
      worker = new Worker(new URL('./step.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      setFailure('无法启动工程图工作线程')
      return
    }
    const end = () => {
      clearTimeout(timer)
      worker.terminate()
    }
    const timer = setTimeout(() => {
      end()
      setFailure('工程图计算超时，请检查实体复杂度')
    }, 45000)
    worker.onmessage = ({ data: message }) => {
      end()
      if (message.drawing) setData(message.drawing)
      else setFailure(message.error ?? '未生成工程图视图')
    }
    worker.onerror = (event) => {
      event.preventDefault()
      end()
      setFailure('无法加载 OpenCascade 工程图')
    }
    worker.postMessage({
      ...reconstruction(part, shape),
      inspect: true,
      drawing: { section: sheet.sectionY },
    })
    return end
  }, [part, shape, sheet.sectionY])

  const language = useLanguage()
  const scene = useMemo(
    () => (data ? makeSheet(sheet, data, holes, part.name, undefined, dimensions) : undefined),
    [sheet, data, holes, part.name, dimensions, language],
  )
  const change = (patch: Partial<DrawingSheet>) => setSheet((previous) => ({ ...previous, ...patch }))
  const applySection = () => {
    if (!section.trim() || !Number.isFinite(+section) || Math.abs(+section) > 100000) {
      setNotice('请输入有效的剖切 Y 坐标')
      return
    }
    setNotice('')
    change({ sectionY: +section })
  }
  function updateAnnotation(index: number, patch: Partial<CircularAnnotation>) {
    change({
      annotations: sheet.annotations.map((a, i) => (i === index && isCircular(a) ? { ...a, ...patch } : a)),
    })
  }
  function add(kind: 'diameter' | 'center') {
    if (!source || sheet.annotations.length >= 32) return
    const number = sheet.annotations.filter((a) => a.kind === 'diameter').length
    change({
      annotations: [
        ...sheet.annotations,
        {
          kind,
          edge: source.edge,
          view: source.view,
          plus: 0,
          minus: 0,
          offset: [source.center[0] > 0 ? -18 : 18, number % 2 ? 16 : -16],
        },
      ],
    })
  }
  function saveSheet() {
    try {
      validateDrawing(sheet)
      save(sheet)
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '无法保存图纸')
    }
  }
  function exportPdf() {
    if (!scene || scene.issues.length) return
    try {
      downloadBlob(drawingPdf(scene), (sheet.title || part.name) + '.pdf')
      setNotice('已生成 PDF · ' + sheet.paper + ' · ' + sheet.scale)
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '无法生成 PDF')
    }
  }

  return (
    <>
      <div className="drawing-workspace">
        <div className="drawing-stage">
          {failure ? (
            <p role="alert" className="error">
              {failure}
            </p>
          ) : !scene ? (
            <div className="step-wait">
              <LoaderCircle size={22} />
              {ui('正在计算关联视图…')}
            </div>
          ) : (
            <svg aria-label={ui('工程图纸预览')} role="img" viewBox={`0 0 ${scene.width} ${scene.height}`}>
              <rect width={scene.width} height={scene.height} fill="white" />
              <g fill="none" stroke="black" strokeLinejoin="round" strokeLinecap="round">
                {scene.strokes.map((l, i) => (
                  <polyline
                    key={i}
                    points={l.points.map((p) => p.join(',')).join(' ')}
                    strokeWidth={l.width}
                    strokeDasharray={l.dash?.join(' ')}
                    data-view={l.view}
                  />
                ))}
              </g>
              <g fill="black" fontFamily={'Arial, "PingFang SC", "Microsoft YaHei", sans-serif'}>
                {scene.labels.map((l, i) => (
                  <text key={i} x={l.at[0]} y={l.at[1]} fontSize={l.size} data-annotation={l.annotation}>
                    {l.value}
                  </text>
                ))}
              </g>
            </svg>
          )}
        </div>
        <div className="drawing-settings">
          <h3>{ui('图纸设置')}</h3>
          <div className="drawing-row">
            <label>
              {ui('纸张')}
              <select
                aria-label={ui('纸张')}
                value={sheet.paper}
                onChange={(e) => change({ paper: e.target.value as DrawingSheet['paper'] })}
              >
                {Object.keys(paperSizes).map((paper) => (
                  <option key={paper}>{paper}</option>
                ))}
              </select>
            </label>
            <label>
              {ui('出图比例')}
              <select
                aria-label={ui('出图比例')}
                value={sheet.scale}
                onChange={(e) => change({ scale: e.target.value as DrawingSheet['scale'] })}
              >
                {Object.keys(drawingScales).map((scale) => (
                  <option key={scale}>{scale}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="drawing-row">
            <label>
              {ui('剖切 Y（mm）')}
              <input
                type="number"
                value={section}
                step="any"
                onChange={(e) => setSection(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applySection()
                }}
              />
            </label>
            <button onClick={applySection} disabled={section !== '' && +section === sheet.sectionY}>
              {ui('更新剖视')}
            </button>
          </div>
          <label className="drawing-check">
            <input
              type="checkbox"
              checked={sheet.hidden}
              onChange={(e) => change({ hidden: e.target.checked })}
            />
            {ui('显示隐藏线')}
          </label>
          <h3>{ui('标注')}</h3>
          {!!missing.length && (
            <button
              onClick={(e) => {
                const next = missing.find((index) => index > lastRepair) ?? missing[0]
                e.currentTarget
                  .closest('.drawing-workspace')
                  ?.querySelector<HTMLSelectElement>('[data-annotation-repair="' + next + '"]')
                  ?.focus()
                setLastRepair(next)
              }}
            >
              {ui('定位失联标注（')}{missing.length}）
            </button>
          )}
          <label>
            {ui('关联圆边')}
            <select
              aria-label={ui('关联圆边')}
              value={source?.edge ?? ''}
              onChange={(e) => setTarget(e.target.value)}
              disabled={!holes.length}
            >
              {!holes.length && <option value="">{ui('当前模型没有可关联的孔圆边')}</option>}
              {holes.map((h) => (
                <option key={h.edge} value={h.edge}>
                  {ui(viewNames[h.view])} · {ui(h.label)}
                </option>
              ))}
            </select>
          </label>
          <div className="drawing-row">
            <button disabled={!source || sheet.annotations.length >= 32} onClick={() => add('diameter')}>
              {ui('添加孔径')}
            </button>
            <button disabled={!source || sheet.annotations.length >= 32} onClick={() => add('center')}>
              {ui('添加中心线')}
            </button>
          </div>
          {sheet.annotations.map((a, index) => {
            if (!isCircular(a)) return null
            const h = drawingTarget(holes, a)
            const name = (a.kind === 'diameter' ? '孔径' : '中心线') + ' ' + (index + 1)
            return (
              <fieldset key={index}>
                <legend>
                  {ui(name)} {ui(h ? '' : '· 已失联')}
                </legend>
                <label>
                  {ui('重选圆边')}
                  <select
                    aria-label={ui(name + ' 重选圆边')}
                    data-annotation-repair={index}
                    value={h?.edge ?? ''}
                    onChange={(e) => {
                      const next = holes.find((hole) => hole.edge === e.target.value)
                      if (next) updateAnnotation(index, { edge: next.edge, view: next.view })
                    }}
                  >
                    {!h && (
                      <option value="" disabled>
                        {ui('请选择替代圆边')}
                      </option>
                    )}
                    {h && !holes.some((hole) => hole.edge === h.edge) && (
                      <option value={h.edge}>{ui(h.label)}</option>
                    )}
                    {holes.map((hole) => (
                      <option key={hole.edge} value={hole.edge}>
                        {ui(viewNames[hole.view])} · {ui(hole.label)}
                      </option>
                    ))}
                  </select>
                </label>
                {a.kind === 'diameter' && (
                  <>
                    <div className="drawing-row">
                      <label>
                        {ui('上偏差（mm）')}
                        <input
                          type="number"
                          value={a.plus}
                          min={0}
                          max={100}
                          step="0.01"
                          onChange={(e) =>
                            updateAnnotation(index, { plus: Math.min(100, Math.max(0, +e.target.value)) })
                          }
                        />
                      </label>
                      <label>
                        {ui('下偏差量（mm）')}
                        <input
                          type="number"
                          value={a.minus}
                          min={0}
                          max={100}
                          step="0.01"
                          onChange={(e) =>
                            updateAnnotation(index, { minus: Math.min(100, Math.max(0, +e.target.value)) })
                          }
                        />
                      </label>
                    </div>
                    <div className="drawing-row">
                      {a.offset.map((v, i) => (
                        <label key={i}>
                          {ui('文字偏移 ')}{i ? 'Y' : 'X'}（mm）
                          <input
                            type="number"
                            min={-350}
                            max={350}
                            step={1}
                            value={v}
                            onChange={(e) => {
                              const offset = [...a.offset] as [number, number]
                              offset[i] = Math.min(350, Math.max(-350, +e.target.value))
                              updateAnnotation(index, { offset })
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  </>
                )}
                <button
                  onClick={() => change({ annotations: sheet.annotations.filter((_, i) => i !== index) })}
                >
                  {ui('移除标注')}
                </button>
              </fieldset>
            )
          })}
          <DrawingDimensionsEditor
            annotations={sheet.annotations}
            targets={dimensions}
            change={(annotations) => change({ annotations })}
          />
          <h3>{ui('标题栏')}</h3>
          {Object.entries(fields).map(([k, name]) => {
            const key = k as keyof typeof fields
            return (
              <label key={key}>
                {ui(name)}
                <input
                  value={sheet[key]}
                  placeholder={key === 'title' ? part.name : undefined}
                  maxLength={48}
                  onChange={(e) => change({ [key]: e.target.value })}
                />
              </label>
            )
          })}
        </div>
      </div>
      {!!scene?.issues.length && (
        <ul className="drawing-issues">
          {scene.issues.map((issue) => (
            <li key={issue}>{ui(issue)}</li>
          ))}
        </ul>
      )}
      {notice && <p role="status">{ui(notice)}</p>}
      <div className="actions">
        <small>{ui('OpenCascade · 第三角法 · 单位 mm')}</small>
        <button onClick={close}>{ui('关闭')}</button>
        <button onClick={saveSheet}>{ui('保存图纸')}</button>
        <button className="primary" onClick={exportPdf} disabled={!scene || !!scene.issues.length}>
          <Download size={16} />
          {ui('下载 PDF')}
        </button>
      </div>
    </>
  )
}
