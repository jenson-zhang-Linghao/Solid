import { ui } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { Download, Home, CheckCircle2, LoaderCircle } from 'lucide-react'
import { Engine } from './engine'
import {
  reconstruction,
  unsupportedStep,
  type FaceMeasurement,
  type StepResult,
  type StepRequest,
} from './step'
import type { Shape } from './model'
import { materials, type Part } from './project'
import { partFromStep } from './stepImport'
const fmt = (n: number) =>
  (Math.abs(n) < 0.00005 ? 0 : n).toLocaleString('zh-CN', { maximumFractionDigits: 4 })
function Preview({
  result,
  fail,
  pick,
}: {
  result: StepResult
  fail: (s: string) => void
  pick?: (id: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const engine = useRef<Engine | null>(null)
  const [id, select] = useState(0)
  const drag = useRef<number[] | null>(null)
  const start = useRef<number[]>([])
  const moved = useRef(false)
  const face = result.faces[id - 1]
  useEffect(() => {
    const node = ref.current!
    const e = new Engine(node, () => {})
    let disposed = false
    const ro = new ResizeObserver(() => e.resize())
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault()
      e.magnify(Math.exp(-Math.sign(ev.deltaY) * 0.14))
    }
    e.init()
      .then(() => {
        if (disposed) {
          e.dispose()
          return
        }
        engine.current = e
        e.setShape(result.mesh, true, false)
        ro.observe(node)
        node.addEventListener('wheel', wheel, { passive: false })
      })
      .catch(() => {
        if (!disposed) fail('预览渲染初始化失败')
      })
    return () => {
      disposed = true
      ro.disconnect()
      node.removeEventListener('wheel', wheel)
      engine.current?.dispose()
      engine.current = null
    }
  }, [result, fail])
  function hover(id: number) {
    const e = engine.current
    if (!e || e.display.selected === id) return
    select(id)
    e.show({ ...e.display, selected: id })
  }
  return (
    <div className="step-scene">
      <div
        ref={ref}
        className="viewport"
        onPointerDown={(ev) => {
          drag.current = [ev.clientX, ev.clientY]
          start.current = drag.current
          moved.current = false
          ev.currentTarget.setPointerCapture(ev.pointerId)
          hover(0)
        }}
        onPointerMove={(ev) => {
          if (drag.current) {
            moved.current ||= Math.hypot(ev.clientX - start.current[0], ev.clientY - start.current[1]) > 3
            if (moved.current) {
              engine.current?.orbit(ev.clientX - drag.current[0], ev.clientY - drag.current[1])
              drag.current = [ev.clientX, ev.clientY]
            }
          } else {
            const b = ev.currentTarget.getBoundingClientRect()
            hover(engine.current?.faceId(ev.clientX - b.left, ev.clientY - b.top) ?? 0)
          }
        }}
        onPointerUp={(ev) => {
          if (pick && drag.current && !moved.current) {
            const b = ev.currentTarget.getBoundingClientRect()
            const id = engine.current?.faceId(ev.clientX - b.left, ev.clientY - b.top) ?? 0
            hover(id)
            if (id) pick(id)
          }
          drag.current = null
        }}
        onPointerCancel={() => (drag.current = null)}
        onPointerLeave={() => hover(0)}
      />
      <button className="floating" title={ui('重置预览')} onClick={() => engine.current?.view('等轴测')}>
        <Home size={17} />
      </button>
      <span>
        {ui(face
          ? '面 ' +
            id +
            ' · ' +
            face.kind +
            (face.radius ? ' · Ø' + fmt(face.radius * 2) + ' mm' : '') +
            ' · ' +
            fmt(face.area) +
            ' mm²'
          : pick
            ? '单击选面 · 拖动旋转 · 滚轮缩放'
            : '拖动旋转 · 滚轮缩放 · 悬停查看面属性')}
      </span>
    </div>
  )
}
export function StepViewer({
  part,
  shape,
  file,
  onImport,
  inspect = false,
  previewOnly = false,
  allowOpen = false,
  embedded = false,
  close,
}: {
  part: Part
  shape: Shape
  onImport: (part: Part) => void
  inspect?: boolean
  previewOnly?: boolean
  allowOpen?: boolean
  embedded?: boolean
  file?: File
  close: () => void
}) {
  const [result, setResult] = useState<StepResult>()
  const [error, fail] = useState('')
  const workerRef = useRef<Worker | null>(null)
  const serial = useRef(0)
  const measurementTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [selected, select] = useState<[number, number]>([0, 0])
  const [measurement, setMeasurement] = useState<FaceMeasurement>()
  const [measureStatus, setMeasureStatus] = useState('')
  useEffect(() => {
    const bad = !file && unsupportedStep(part)
    if (bad) {
      fail(
        '暂不支持「' +
          bad.name +
          '」。请使用拉伸、草图旋转、选边圆角或倒角、孔向导、阵列和镜像。可用“六孔法兰示例”体验。',
      )
      return
    }
    if (file && file.size > 20 * 1024 * 1024) {
      fail('请选择 20 MB 以内的 STEP 文件')
      return
    }
    let worker: Worker
    try {
      worker = new Worker(new URL('./step.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      fail('无法启动 OpenCascade 工作线程')
      return
    }
    let ended = false
    function finish() {
      ended = true
      worker.terminate()
      clearTimeout(timer)
      clearTimeout(measurementTimeout.current)
      workerRef.current = null
    }
    const timer = setTimeout(() => {
      finish()
      fail('操作超时，请检查模型复杂度')
    }, 45000)
    worker.onmessage = ({ data }) => {
      if (ended) return
      if (data.id !== undefined) {
        if (data.id !== serial.current) return
        clearTimeout(measurementTimeout.current)
        setMeasurement(data.measurement)
        setMeasureStatus(data.measurementError || '')
        return
      }
      clearTimeout(timer)
      if (inspect && !data.error) workerRef.current = worker
      else finish()
      if (data.error) fail(data.error)
      else setResult(data)
    }
    worker.onerror = (ev) => {
      ev.preventDefault()
      finish()
      fail('无法加载 OpenCascade，请检查浏览器与本地服务')
    }
    if (file)
      file
        .arrayBuffer()
        .then((buffer) => {
          if (!ended) worker.postMessage({ file: buffer, previewOnly, allowOpen } satisfies StepRequest, [buffer])
        })
        .catch(() => {
          finish()
          fail('无法读取文件')
        })
    else
      worker.postMessage({
        ...reconstruction(part, shape),
        inspect,
      } satisfies StepRequest)
    return finish
  }, [file, part, shape, inspect, previewOnly, allowOpen])
  function changeFaces(next: [number, number]) {
    select(next)
    serial.current++
    clearTimeout(measurementTimeout.current)
    setMeasurement(undefined)
    setMeasureStatus('')
  }
  function measure() {
    if (!workerRef.current) return
    const id = ++serial.current
    setMeasurement(undefined)
    setMeasureStatus('正在计算…')
    clearTimeout(measurementTimeout.current)
    measurementTimeout.current = setTimeout(() => {
      serial.current++
      setMeasureStatus('测量超时，请关闭面板后重试')
    }, 15000)
    workerRef.current.postMessage({ id, measure: selected })
  }
  const [importError, rejectImport] = useState('')
  function importPart() {
    if (!file || !result || (!result.imported && !result.importedBodies?.length)) return
    try {
      onImport(partFromStep(file.name, result))
    } catch (err) {
      rejectImport(err instanceof Error ? err.message : '该模型仅可预览')
    }
  }
  const download = () => {
    if (!result?.file) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([result.file], { type: 'model/step' }))
    a.download = part.name + '.step'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  return (
    <>
      <div className="step-name">
        {inspect ? ui(part.name) : (file?.name ?? ui(part.name) + '.step')}
        <span>
          {ui('OpenCascade · 本地处理')}
          {ui(!file && part.features.some((f) => !f.off && ['spaceSweep', 'guidedLoft', 'pathRib'].includes(f.kind))
            && ' · 含面片特征')}
        </span>
      </div>
      {error ? (
        <p className="error">{ui(error)}</p>
      ) : !result ? (
        <div className="step-wait">
          <LoaderCircle size={22} />
          {ui(inspect ? '正在计算精确几何…' : file ? '正在读取 STEP…' : '正在精确重建并回读 STEP…')}
        </div>
      ) : (
        <>
          <Preview
            result={result}
            fail={fail}
            pick={
              inspect
                ? (id) => {
                    if (!selected[0] || selected[1]) changeFaces([id, 0])
                    else if (id !== selected[0]) changeFaces([selected[0], id])
                  }
                : undefined
            }
          />
          {(inspect || file) && (
            <div className="precise-dims">
              {ui('包围盒（长 × 宽 × 高）')}<strong>{result.size.map(fmt).join(' × ')} mm</strong>
            </div>
          )}
          <div className="step-data">
            <span>
              {ui('实体')}<b>{result.mesh.solids}</b>
            </span>
            <span>
              {ui('面')}<b>{result.faces.length}</b>
            </span>
            <span>
              {ui('体积')}<b>{fmt(result.mesh.volume)} mm³</b>
            </span>
            <span>
              {ui('表面积')}<b>{fmt(result.mesh.area)} mm²</b>
            </span>
          </div>
          {!!result.machining?.length && (
            <details className="engineering-measure">
              <summary>{ui('导入实体切除校验（')}{result.machining.length}）</summary>
              <ul aria-label={ui('精确切除量')}>
                {result.machining.map(({ feature, body, removed }, i) => (
                  <li key={i}>{ui(feature)} · {ui(body)} · {fmt(removed)} mm³</li>
                ))}
              </ul>
            </details>
          )}
          {inspect && result.mass && (
            <details className="engineering-measure" open>
              <summary>{ui('质量属性 · ')}{ui(materials[part.material].name)}</summary>
              <div>
                {ui('质量 ')}<b>{fmt(result.mass.grams)} g</b>
              </div>
              <div>
                {ui('模型坐标系质心 XYZ ')}<b>{result.mass.center.map(fmt).join(' / ')} mm</b>
              </div>
              <div>{ui('过质心且平行于模型 XYZ 轴的惯性张量（g·mm²）')}</div>
              <table aria-label={ui('惯性张量')}>
                <tbody>
                  {result.mass.inertia.map((row, i) => (
                    <tr key={i}>
                      {row.map((n, j) => (
                        <td key={j}>{fmt(n)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
          {inspect && (
            <div className="engineering-measure">
              <div className="measure-selection">
                {selected.map((id, i) => (
                  <label key={i}>
                    {ui('面 ')}{i === 0 ? 'A' : 'B'}
                    <select
                      aria-label={ui(i === 0 ? '面 A' : '面 B')}
                      value={id}
                      onChange={(e) => {
                        const next: [number, number] = [...selected]
                        next[i] = +e.target.value
                        changeFaces(next)
                      }}
                    >
                      <option value={0}>{ui('选择实体面')}</option>
                      {result.faces.map((f, j) => (
                        <option key={j} value={j + 1}>
                          {j + 1} · {ui(f.kind)}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <button
                  disabled={!selected[0] || !selected[1] || selected[0] === selected[1]}
                  onClick={measure}
                >
                  {ui('计算面间测量')}
                </button>
              </div>
              <small>{ui('来源 OpenCascade B-Rep · 平面夹角取 0–90° · 轴距按无限圆柱轴线计算')}</small>
              {measureStatus && <p role="status">{ui(measureStatus)}</p>}
              {measurement && (
                <div role="status" className="measure-result">
                  <span>
                    {ui('最小距离 ')}<b>{fmt(measurement.distance)} mm</b>
                  </span>
                  {measurement.angle !== undefined && (
                    <span>
                      {ui('面间夹角 ')}<b>{fmt(measurement.angle)}°</b>
                    </span>
                  )}
                  {measurement.axisDistance !== undefined && (
                    <span>
                      {ui('圆柱轴距 ')}<b>{fmt(measurement.axisDistance)} mm</b>
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
      {importError && <p className="error">{importError}</p>}
      <div className="actions">
        {!error && !importError && result && (
          <small>
            <CheckCircle2 size={15} />
            {ui(inspect
              ? '已通过实体边界检查'
              : file
                ? previewOnly
                  ? '精确几何预览已就绪'
                  : result.imported || result.importedBodies?.length
                  ? '导入将替换当前工程，可撤销'
                  : (result.importIssue ?? '该文件仅可预览')
                : 'STEP 回读校验通过')}
          </small>
        )}
        {!embedded && <button onClick={close}>{ui(result || error ? '关闭' : '取消')}</button>}
        {!error && file && (result?.imported || !!result?.importedBodies?.length) && !importError && (
          <button className="primary" onClick={importPart}>
            {ui('导入为零件')}
          </button>
        )}
        {!error && result?.file && (
          <button className="primary" onClick={download}>
            <Download size={16} />
            {ui('下载 STEP')}
          </button>
        )}
      </div>
    </>
  )
}
