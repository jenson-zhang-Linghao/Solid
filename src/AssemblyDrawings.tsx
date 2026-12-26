import { ui } from './i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, FilePlus2, X } from 'lucide-react'
import { assemblyTree, configuredPart, pageLimit, type Assembly, type AssemblyPage } from './assembly'
import type { Component } from './assemblyGeometry'
import {
  drawingScales,
  drawingTarget,
  isCircular,
  paperSizes,
  type CircularAnnotation,
  type DrawingGeometry,
  type DrawingSheet,
} from './drawing'
import { holesFor } from './DrawingPanel'
import { DrawingDimensionsEditor } from './DrawingDimensionsEditor'
import { dimensionsFor } from './drawingDimensions'
import { downloadBlob, drawingPdf } from './drawingPdf'
import { makeSheet, type SheetScene } from './drawingScene'
import { reconstruction, unsupportedStep, type AssemblyDrawingRequest, type StepRequest } from './step'
import './drawing.css'

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const noPages: AssemblyPage[] = []

function modelFor(doc: Assembly, members: Map<number, Component>, instance?: number) {
  const tree = assemblyTree(doc)
  const items =
    instance === undefined
      ? doc.instances.filter((item) => !tree.hidden(item))
      : doc.instances.filter((item) => item.id === instance)
  if (!items.length)
    throw Error(instance === undefined ? '总装没有可出图的可见实例' : '关联实例已移除，请重新选择图页来源')
  const parts: AssemblyDrawingRequest['assemblyDrawing']['parts'] = []
  const indexes = new Map<string, number>()
  const placements = items.map((item) => {
    const key = JSON.stringify([item.revisionId, item.configuration])
    let index = indexes.get(key)
    if (index === undefined) {
      const revision = doc.revisions.find((r) => r.id === item.revisionId)!
      const part = configuredPart(revision.part, item.configuration)
      const bad = unsupportedStep(part)
      if (bad) throw Error(item.name + ' · 当前特征无法精确出图 · ' + bad.name)
      const shape = members.get(item.id)!.shape
      index = parts.length
      indexes.set(key, index)
      parts.push({ name: item.name, job: reconstruction(part, shape) })
    }
    return { part: index, position: item.position, rotation: item.rotation }
  })
  const name = instance === undefined ? doc.name : items[0].name
  const holes = instance === undefined ? [] : holesFor(parts[0].job.part, members.get(instance)!.shape)
  const dimensions = dimensionsFor(
    items.map((item, i) => ({
      part: parts[placements[i].part].job.part,
      shape: members.get(item.id)!.shape,
      instance: instance === undefined ? item.id : undefined,
      path: instance === undefined ? tree.path(item).join(' / ') : undefined,
      pose: instance === undefined ? item : undefined,
    })),
  )
  return { parts, placements, name, holes, dimensions }
}

function project(model: ReturnType<typeof modelFor>, page: AssemblyPage, signal: AbortSignal) {
  return new Promise<DrawingGeometry>((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new Worker(new URL('./step.worker.ts', import.meta.url), { type: 'module' })
    function close() {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }
    function fail(error: string) {
      close()
      reject(Error(error))
    }
    function abort() {
      close()
      reject(signal.reason)
    }
    const timer = setTimeout(() => fail('工程图计算超时，请检查装配复杂度'), 45000)
    signal.addEventListener('abort', abort, { once: true })
    worker.onerror = (event) => {
      event.preventDefault()
      fail('无法加载 OpenCascade 工程图')
    }
    worker.onmessage = ({ data }) => {
      close()
      if (data.drawing) resolve(data.drawing)
      else reject(Error(data.error ?? '未生成工程图视图'))
    }
    const section = page.sheet.sectionY
    const job: StepRequest | AssemblyDrawingRequest =
      page.instance === undefined
        ? { assemblyDrawing: { parts: model.parts, placements: model.placements, section } }
        : { ...model.parts[0].job, inspect: true, drawing: { section } }
    worker.postMessage(job)
  })
}

export function DrawingPreview({ scene }: { scene: SheetScene }) {
  return (
    <svg aria-label={ui('工程图纸预览')} role="img" viewBox={`0 0 ${scene.width} ${scene.height}`}>
      <rect width={scene.width} height={scene.height} fill="white" />
      <g fill="none" stroke="black" strokeLinejoin="round" strokeLinecap="round">
        {scene.strokes.map((line, index) => (
          <polyline
            key={index}
            points={line.points.map((point) => point.join(',')).join(' ')}
            strokeWidth={line.width}
            strokeDasharray={line.dash?.join(' ')}
            data-view={line.view}
          />
        ))}
      </g>
      <g fill="black" fontFamily={'Arial, "PingFang SC", "Microsoft YaHei", sans-serif'}>
        {scene.labels.map((label, index) => (
          <text
            key={index}
            x={label.at[0]}
            y={label.at[1]}
            fontSize={label.size}
            data-annotation={label.annotation}
          >
            {ui(label.value)}
          </text>
        ))}
      </g>
    </svg>
  )
}

export function AssemblyDrawings({
  doc,
  members,
  readOnly,
  close,
  save,
}: {
  doc: Assembly
  members: Map<number, Component>
  readOnly?: boolean
  close: () => void
  save: (next: Assembly) => boolean
}) {
  const pages = doc.pages ?? noPages
  const [selected, select] = useState(pages[0]?.id)
  const index = pages.findIndex((p) => p.id === selected)
  const page = pages[index]
  const [projection, setProjection] = useState<{ key: string; data?: DrawingGeometry; error?: string }>()
  const [exportStatus, setExportStatus] = useState('')
  const [exporting, setExporting] = useState(false)
  const exportController = useRef<AbortController | null>(null)
  const tree = assemblyTree(doc)
  const instance = page?.instance
  const key = page ? JSON.stringify([page.id, instance, page.sheet.sectionY]) : ''
  const model = useMemo(() => {
    if (selected === undefined) return undefined
    try {
      return modelFor(doc, members, instance)
    } catch (e) {
      return errorText(e)
    }
  }, [doc.instances, doc.groups, doc.revisions, doc.name, members, instance, selected])
  useEffect(() => {
    if (!page || !model || typeof model === 'string') return
    const controller = new AbortController()
    setProjection(undefined)
    project(model, page, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setProjection({ key, data })
      },
      (e) => {
        if (!controller.signal.aborted) setProjection({ key, error: errorText(e) })
      },
    )
    return () => controller.abort()
  }, [model, key])
  useEffect(() => () => exportController.current?.abort(), [])
  const current = projection?.key === key ? projection : undefined
  const scene =
    current?.data && model && typeof model !== 'string' && page
      ? makeSheet(
          page.sheet,
          current.data,
          model.holes,
          model.name,
          `${index + 1} / ${pages.length}`,
          model.dimensions,
        )
      : undefined
  const holes = model && typeof model !== 'string' ? model.holes : []
  function change(patch: Partial<AssemblyPage>) {
    if (page) save({ ...doc, pages: pages.map((p) => (p === page ? { ...p, ...patch } : p)) })
  }
  function sheet(patch: Partial<DrawingSheet>) {
    if (page) change({ sheet: { ...page.sheet, ...patch } })
  }
  function addPage() {
    const id = doc.next
    const record: AssemblyPage = {
      id,
      sheet: {
        title: '',
        number: '',
        author: '',
        revision: 'A',
        sectionY: 0,
        hidden: true,
        paper: 'A4',
        scale: '1:2',
        annotations: [],
      },
    }
    if (save({ ...doc, next: id + 1, pages: [...pages, record] })) select(id)
  }
  function remove() {
    const next = pages.filter((p) => p !== page)
    if (save({ ...doc, pages: next })) select(next[Math.max(0, index - 1)]?.id)
  }
  function reorder(offset: number) {
    const next = pages.slice()
    const other = next[index + offset]
    next[index + offset] = next[index]
    next[index] = other
    save({ ...doc, pages: next })
  }
  function addAnnotation(kind: CircularAnnotation['kind'], edge: string) {
    const hole = holes.find((h) => h.edge === edge) ?? holes[0]
    if (!page || !hole || page.sheet.annotations.length >= 32) return
    sheet({
      annotations: [
        ...page.sheet.annotations,
        { kind, edge: hole.edge, view: hole.view, plus: 0, minus: 0, offset: [12, -10] },
      ],
    })
  }
  function updateAnnotation(index: number, patch?: Partial<CircularAnnotation>) {
    if (!page) return
    sheet({
      annotations: page.sheet.annotations.flatMap((a, i) =>
        i !== index ? [a] : patch && isCircular(a) ? [{ ...a, ...patch }] : [],
      ),
    })
  }
  async function download() {
    const controller = new AbortController()
    exportController.current = controller
    setExporting(true)
    try {
      const scenes: SheetScene[] = []
      const models = new Map<number | undefined, ReturnType<typeof modelFor>>()
      const projections = new Map<string, DrawingGeometry>()
      for (const [i, entry] of pages.entries()) {
        const name = '第 ' + (i + 1) + ' 页'
        setExportStatus('正在生成' + name + ' / ' + pages.length)
        try {
          let model = models.get(entry.instance)
          if (!model) {
            model = modelFor(doc, members, entry.instance)
            models.set(entry.instance, model)
          }
          // Details use the revision's own coordinates. Distinct instances
          // with the same configuration can reuse the same projected geometry.
          const instance = doc.instances.find((item) => item.id === entry.instance)
          const projectionKey = JSON.stringify([instance?.revisionId, instance?.configuration, entry.sheet.sectionY])
          let data = projections.get(projectionKey)
          if (!data) {
            data = await project(model, entry, controller.signal)
            projections.set(projectionKey, data)
          }
          const next = makeSheet(
            entry.sheet,
            data,
            model.holes,
            model.name,
            `${i + 1} / ${pages.length}`,
            model.dimensions,
          )
          if (next.blocked || !next.strokes.some((stroke) => stroke.view && stroke.view !== 'section'))
            throw Error(next.issues.join(' ') || '视图为空')
          scenes.push(next)
        } catch (e) {
          throw Error(name + ' · ' + errorText(e))
        }
      }
      controller.signal.throwIfAborted()
      downloadBlob(drawingPdf(scenes), doc.name + '-工程图.pdf')
      setExportStatus('已生成 ' + scenes.length + ' 页 PDF')
    } catch (e) {
      if (!controller.signal.aborted) setExportStatus(errorText(e))
    } finally {
      if (!controller.signal.aborted) setExporting(false)
      exportController.current = null
    }
  }
  const [edge, setEdge] = useState('')
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.currentTarget === e.target) close()
      }}
    >
      <div className="dialog drawing-dialog" role="dialog" aria-modal="true" aria-label={ui('装配工程图')}>
        <div className="side-title">
          <strong>{ui('装配工程图')}</strong>
          <span className="grow" />
          <button aria-label={ui('关闭装配工程图')} onClick={close}>
            <X size={17} />
          </button>
        </div>
        <div className="body">
          <div className="assembly-drawing-actions">
            <select aria-label={ui('图页')} value={selected ?? ''} onChange={(e) => select(Number(e.target.value))}>
              {!pages.length && <option value="">{ui('尚无图页')}</option>}
              {pages.map((p, i) => (
                <option key={p.id} value={p.id}>
                  {i + 1} ·{' '}
                  {ui(p.sheet.title ||
                    (p.instance === undefined
                      ? '总装图'
                      : (doc.instances.find((entry) => entry.id === p.instance)?.name ?? '关联实例已移除')))}
                </option>
              ))}
            </select>
            <button onClick={addPage} disabled={readOnly || exporting || pages.length >= pageLimit}>
              <FilePlus2 size={16} />
              {ui('添加图页')}
            </button>
            <button onClick={() => reorder(-1)} disabled={readOnly || exporting || index < 1}>
              {ui('上移')}
            </button>
            <button
              onClick={() => reorder(1)}
              disabled={readOnly || exporting || index < 0 || index >= pages.length - 1}
            >
              {ui('下移')}
            </button>
            <button onClick={remove} disabled={readOnly || exporting || !page}>
              {ui('删除当前图页')}
            </button>
            <button className="primary" disabled={!pages.length || exporting} onClick={download}>
              <Download size={16} />
              {ui('导出整套 PDF')}
            </button>
          </div>
          {exportStatus && <p role="status">{ui(exportStatus)}</p>}
          {page && (
            <div className="drawing-workspace">
              <div>
                <div className="drawing-stage">
                  {typeof model === 'string' || current?.error ? (
                    <p role="alert">{ui(typeof model === 'string' ? model : current?.error)}</p>
                  ) : scene ? (
                    <DrawingPreview scene={scene} />
                  ) : (
                    <p role="status">{ui('正在计算关联视图…')}</p>
                  )}
                </div>
                {!!scene?.issues.length && (
                  <ul className="drawing-issues">
                    {scene.issues.map((issue) => (
                      <li key={issue}>{ui(issue)}</li>
                    ))}
                  </ul>
                )}
              </div>
              <fieldset className="drawing-settings assembly-sheet-settings" disabled={readOnly || exporting}>
                <label>
                  {ui('图页来源')}
                  <select
                    aria-label={ui('图页来源')}
                    value={instance ?? ''}
                    onChange={(e) => {
                      const target = e.currentTarget.value ? Number(e.currentTarget.value) : undefined
                      if (
                        page.sheet.annotations.length &&
                        !window.confirm(ui('切换关联实例会清除本页现有标注。继续切换？'))
                      )
                        return
                      change({ instance: target, sheet: { ...page.sheet, annotations: [] } })
                    }}
                  >
                    <option value="">{ui('总装 · 可见实例')}</option>
                    {instance !== undefined && !doc.instances.some((item) => item.id === instance) && (
                      <option value={instance} disabled>
                        {ui('关联实例已移除')}
                      </option>
                    )}
                    {doc.instances.map((item) => (
                      <option key={item.id} value={item.id}>
                        {tree.path(item).join(' / ')}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="drawing-row">
                  <label>
                    {ui('纸张')}
                    <select
                      aria-label={ui('纸张')}
                      value={page.sheet.paper}
                      onChange={(e) => sheet({ paper: e.target.value as DrawingSheet['paper'] })}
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
                      value={page.sheet.scale}
                      onChange={(e) => sheet({ scale: e.target.value as DrawingSheet['scale'] })}
                    >
                      {Object.keys(drawingScales).map((scale) => (
                        <option key={scale}>{scale}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label>
                  {ui('剖切 Y（mm）')}
                  <input
                    key={page.id + '/' + page.sheet.sectionY}
                    type="number"
                    step="any"
                    min={-100000}
                    max={100000}
                    defaultValue={page.sheet.sectionY}
                    onBlur={(e) => {
                      if (
                        e.target.value &&
                        e.target.validity.valid &&
                        +e.target.value !== page.sheet.sectionY
                      )
                        sheet({ sectionY: +e.target.value })
                      else e.target.value = String(page.sheet.sectionY)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                    }}
                  />
                </label>
                <label className="drawing-check">
                  <input
                    type="checkbox"
                    checked={page.sheet.hidden}
                    onChange={(e) => sheet({ hidden: e.target.checked })}
                  />
                  {ui('显示隐藏线')}
                </label>
                {(
                  [
                    ['title', '图纸名称'],
                    ['number', '图号'],
                    ['revision', '图纸修订'],
                    ['author', '绘制人'],
                  ] as const
                ).map(([field, label]) => (
                  <label key={field}>
                    {ui(label)}
                    <input
                      key={page.id + '/' + page.sheet[field]}
                      maxLength={48}
                      defaultValue={page.sheet[field]}
                      onBlur={(e) => {
                        if (e.target.value !== page.sheet[field]) sheet({ [field]: e.target.value })
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur()
                      }}
                    />
                  </label>
                ))}
                {instance !== undefined && (holes.length > 0 || page.sheet.annotations.some(isCircular)) && (
                  <>
                    <label>
                      {ui('关联圆边')}
                      <select
                        value={holes.some((hole) => hole.edge === edge) ? edge : (holes[0]?.edge ?? '')}
                        onChange={(e) => setEdge(e.target.value)}
                      >
                        {holes.map((hole) => (
                          <option key={hole.edge} value={hole.edge}>
                            {ui(hole.label)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="drawing-row">
                      <button
                        disabled={!holes.length || page.sheet.annotations.length >= 32}
                        onClick={() => addAnnotation('diameter', edge)}
                      >
                        {ui('添加孔径')}
                      </button>
                      <button
                        disabled={!holes.length || page.sheet.annotations.length >= 32}
                        onClick={() => addAnnotation('center', edge)}
                      >
                        {ui('添加中心线')}
                      </button>
                    </div>
                    {page.sheet.annotations.map((a, i) => {
                      if (!isCircular(a)) return null
                      const match = drawingTarget(holes, a)
                      return (
                        <div key={i} className="drawing-row">
                          <label>
                            {ui(a.kind === 'diameter' ? '孔径' : '中心线')}
                            <select
                              aria-label={ui('关联标注 ' + (i + 1))}
                              value={match?.edge ?? ''}
                              onChange={(e) => {
                                const hole = holes.find((h) => h.edge === e.target.value)
                                if (hole) updateAnnotation(i, { edge: hole.edge, view: hole.view })
                              }}
                            >
                              {!match && <option value="">{ui('引用失联 · 请重新关联')}</option>}
                              {match && !holes.some((h) => h.edge === match.edge) && (
                                <option value={match.edge}>{ui(match.label)}</option>
                              )}
                              {holes.map((hole) => (
                                <option key={hole.edge} value={hole.edge}>
                                  {ui(hole.label)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button onClick={() => updateAnnotation(i)}>{ui('移除标注')}</button>
                        </div>
                      )
                    })}
                  </>
                )}
                <DrawingDimensionsEditor
                  key={page.id + '/' + instance}
                  annotations={page.sheet.annotations}
                  targets={model && typeof model !== 'string' ? model.dimensions : undefined}
                  change={(annotations) => sheet({ annotations })}
                />
              </fieldset>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
