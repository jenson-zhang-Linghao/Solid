import { ui } from './i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Link2, RotateCcw, X } from 'lucide-react'
import { edgeKey, edgeName } from './finishing'
import { projectPoint, type Frame } from './frame'
import { polyline, type Pt } from './sketch'
import {
  projectReference,
  rebindProjection,
  sourceOptions,
  type LinkGeometry,
  type Reference,
} from './projection'
import { planes, type Feature, type EdgeRef, type FaceRef } from './project'
import './repair.css'

type Props = {
  feature: Feature
  reference: Reference
  basis: Frame
  initialId?: number
  onApply: (next: Feature) => void
  onCancel: () => void
  reason?: string
  supportOptions?: { key: string; face: FaceRef; name: string; offset: number }[]
  finishOptions?: Map<string, EdgeRef>
}
const fmt = (v: number) => String(+v.toFixed(3))
function geometry(e: LinkGeometry) {
  if (e.type === 'line') return 'M' + e.a + 'L' + e.b
  if (e.type === 'arc') {
    const sketch = { next: 5, points: { 1: e.a, 2: e.b, 3: e.via }, curves: [], rules: [] }
    return 'M' + polyline(sketch, { id: 4, type: 'arc', a: 1, b: 2, via: 3 }).join('L')
  }
  const {
    a: [x, y],
    r,
  } = e
  return `M${x - r},${y}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0`
}

export function ProjectionDialog(props: Props) {
  if (props.finishOptions) return <FinishRepair {...props} />
  return props.supportOptions ? <SupportRepair {...props} /> : <EdgeRepair {...props} />
}

function FinishRepair({ feature, reference, reason, finishOptions, onApply, onCancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const edges = feature.edges!
  const [choices, update] = useState(() => edges.map(edgeKey))
  const [error, fail] = useState('')
  const label = (ref: EdgeRef) =>
    (reference.names?.get(ref.owner) ?? '特征 ' + ref.owner) + ' · ' + edgeName(ref)
  const options = finishOptions!
  const chosen = choices.map((key) => options.get(key))
  const resolved = chosen.map((ref) => ref && reference.selectable?.get(edgeKey(ref)))
  const valid = resolved.every(Boolean) && new Set(resolved).size === resolved.length
  return (
    <dialog ref={dialog} aria-label={ui('修复圆角或倒角引用')} className="projection-dialog support-repair"
      onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); onCancel() }}>
      <div className="pr-title">
        <Link2 size={19} />
        <strong>{ui('修复圆角或倒角引用')}</strong>
        <span>{ui(feature.name)}</span>
      </div>
      <div className="pr-refs pr-row">
        <p>{reason}</p>
        {edges.map((ref, i) => (
          <label key={edgeKey(ref)}>
            {ui('目标边 ')}{i + 1} · {ui(label(ref))}
            <select aria-label={ui('重选目标边 ' + (i + 1))} value={chosen[i] ? choices[i] : ''}
              onChange={(e) => {
                update(choices.map((key, j) => i === j ? e.target.value : key))
                fail('')
              }}>
              {!chosen[i] && <option value="" disabled>{ui('已失联 · 请选择替代边')}</option>}
              {[...options].map(([key, edge]) => <option key={key} value={key}>{ui(label(edge))}</option>)}
            </select>
          </label>
        ))}
        {error && <p role="alert">{ui(error)}</p>}
      </div>
      <div className="pr-actions">
        <button onClick={onCancel}>{ui('取消')}</button>
        <button className="primary" disabled={!valid} onClick={() => {
          try {
            onApply({ ...feature, edges: chosen as EdgeRef[] })
          } catch (e) {
            fail(e instanceof Error ? e.message : '目标边无法重建')
          }
        }}>{ui('应用并重建')}</button>
      </div>
    </dialog>
  )
}

function SupportRepair({ feature, supportOptions, onApply, onCancel, reason }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [choice, choose] = useState('')
  const [error, fail] = useState('')
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  function apply() {
    const selected = supportOptions?.find((option) => option.key === choice)
    if (!selected && choice !== 'plane') return
    try {
      onApply({ ...feature, face: selected?.face })
    } catch (e) {
      fail(e instanceof Error ? e.message : '草图无法重建')
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-label={ui('修复草图支撑面')}
      className="projection-dialog support-repair"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault()
        onCancel()
      }}
    >
      <div className="pr-title">
        <Link2 size={19} />
        <strong>{ui('修复草图支撑面')}</strong>
        <span>{ui(feature.name)}</span>
      </div>
      <div className="pr-refs pr-row">
        <p>{reason}</p>
        <label>
          {ui('新的支撑面')}
          <select
            value={choice}
            onChange={(e) => {
              choose(e.target.value)
              fail('')
            }}
          >
            <option value="" disabled>
              {ui('请选择新的支撑面')}
            </option>
            {supportOptions?.map((option) => (
              <option key={option.key} value={option.key}>
                {ui(option.name)} · {fmt(option.offset)} mm
              </option>
            ))}
            <option value="plane">{planes[feature.p.plane]}{ui(' · 转为基准平面草图')}</option>
          </select>
        </label>
        {error && <p role="alert">{ui(error)}</p>}
      </div>
      <div className="pr-actions">
        <button onClick={onCancel}>{ui('取消')}</button>
        <button className="primary" disabled={!choice} onClick={apply}>
          {ui('应用并重建')}
        </button>
      </div>
    </dialog>
  )
}

function EdgeRepair({ feature, reference, basis, initialId, onApply, onCancel, reason }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const s = feature.sketch!
  const linked = s.curves.filter((c) => c.sourceEdge)
  const options = useMemo(() => sourceOptions(reference, basis, s.curves.flatMap((c) => c.sourceEdge ? [c.sourceEdge] : [])), [reference, basis, s])
  const ghost = useMemo(() => projectReference(reference, basis).path, [reference, basis])
  const missing = linked.filter((c) => !options.has(edgeKey(c.sourceEdge!)))
  const [active, activate] = useState(initialId ?? missing[0]?.id ?? linked[0].id)
  const [changes, update] = useState(new Map<number, EdgeRef | null>())
  const [error, fail] = useState('')
  const [overlap, showOverlap] = useState<string[]>([])
  const current = linked.find((c) => c.id === active)!
  const choice = (id: number, ref: EdgeRef) => (changes.has(id) ? changes.get(id) : ref)
  const selected = choice(active, current.sourceEdge!)
  const candidates = Array.from(options).filter(([, edge]) => edge.type === current.type)
  const label = (ref: EdgeRef) =>
    (reference.names?.get(ref.owner) ?? '特征 ' + ref.owner) + ' · ' + edgeName(ref)
  const changed = linked.some(
    (c) =>
      changes.has(c.id) && (!changes.get(c.id) || edgeKey(changes.get(c.id)!) !== edgeKey(c.sourceEdge!)),
  )
  function choose(id: number, ref: EdgeRef | null) {
    activate(id)
    update(new Map(changes).set(id, ref))
    showOverlap([])
    fail('')
  }
  const preview = useMemo(() => {
    try {
      return { sketch: rebindProjection(s, basis, reference, changes) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : '投影无法重建' }
    }
  }, [s, basis, reference, changes])
  const view = useMemo(() => {
    const points: Pt[] = Object.values(s.points)
    for (const c of s.curves)
      if (c.type === 'circle') {
        const [x, y] = s.points[c.a],
          r = c.r!
        points.push([x - r, y - r], [x + r, y + r])
      }
    for (const [lo, hi] of Object.values(reference.bounds ?? {}))
      for (let i = 0; i < 8; i++)
        points.push(
          projectPoint(
            basis,
            lo.map((x, j) => (i & (1 << j) ? hi[j] : x)),
          ),
        )
    const xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1])
    const x = Math.min(...xs),
      y = Math.max(...ys),
      w = Math.max(...xs) - x,
      h = y - Math.min(...ys)
    const pad = Math.max(w, h, 1) * 0.1
    return [x - pad, -y - pad, w + 2 * pad, h + 2 * pad].join(' ')
  }, [s, reference, basis])
  const groups = new Map<string, string[]>()
  for (const [key, e] of candidates) {
    const pt = (p: Pt) => p.map(fmt).join(',')
    const id = e.type === 'circle'
      ? pt(e.a) + '/' + fmt(e.r)
      : [e.type, ...[pt(e.a), pt(e.b)].sort(), ...(e.type === 'arc' ? [pt(e.via)] : [])].join('/')
    groups.set(id, [...(groups.get(id) ?? []), key])
  }
  const target = selected && options.get(edgeKey(selected))
  const value =
    target?.type === 'circle'
      ? 'Ø ' + fmt(target.r * 2)
      : target?.type === 'line'
        ? '长度 ' + fmt(Math.hypot(target.a[0] - target.b[0], target.a[1] - target.b[1]))
        : ''
  const old = s.points[current.a]
  const measures =
    target?.type === 'circle'
      ? ([
          ['圆心 X', old[0], target.a[0]],
          ['圆心 Y', old[1], target.a[1]],
          ['直径', current.r! * 2, target.r * 2],
        ] as const)
      : target?.type === 'line'
        ? ([
            ['起点 X', old[0], target.a[0]],
            ['起点 Y', old[1], target.a[1]],
            ['终点 X', s.points[current.b!][0], target.b[0]],
            ['终点 Y', s.points[current.b!][1], target.b[1]],
          ] as const)
        : []
  const title = reason ? '修复投影关联' : '重选投影源边'
  return (
    <dialog
      ref={dialog}
      aria-label={ui(title)}
      className="projection-dialog"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault()
        onCancel()
      }}
    >
      <div className="pr-title">
        <Link2 size={19} />
        <strong>{ui(title)}</strong>
        <span>{ui(feature.name)}</span>
        <button aria-label={ui('关闭')} onClick={onCancel}>
          <X size={18} />
        </button>
      </div>
      <div className="pr-content">
        <div className="pr-canvas">
          <div className="pr-legend">
            <span>{ui('原投影')}</span>
            <span>{ui('可选源边')}</span>
            <span>{ui('修复预览')}</span>
          </div>
          <svg viewBox={view} aria-label={ui('源边投影预览')}>
            <g transform="scale(1 -1)" fill="none" strokeLinejoin="round">
              <path d={ghost} stroke="#a1afc3" />
              {Array.from(groups.values(), (keys) => {
                const edge = options.get(keys[0])!
                return <path key={keys[0]} d={geometry(edge)} stroke="#478df0" strokeWidth="2" />
              })}
              <polyline
                points={polyline(s, current).join(' ')}
                stroke="#e27712"
                strokeWidth="2.5"
                strokeDasharray="6 4"
              />
              {preview.sketch?.curves.map((c) => (
                <polyline
                  key={c.id}
                  points={polyline(preview.sketch!, c).join(' ')}
                  stroke={c.id === active ? '#7142cc' : '#364775'}
                  strokeWidth={c.id === active ? 3 : 1.6}
                  strokeDasharray={c.construction ? '8 3' : undefined}
                />
              ))}
              {Array.from(groups.values(), (keys) => {
                const e = options.get(keys[0])!
                return (
                  <path
                    className="pr-hit"
                    key={keys[0]}
                    d={geometry(e)}
                    stroke="transparent"
                    strokeWidth="14"
                    onClick={() => (keys.length === 1 ? choose(active, e.source) : showOverlap(keys))}
                  >
                    <title>{ui(keys.map((k) => label(options.get(k)!.source)).join(' / '))}</title>
                  </path>
                )
              })}
            </g>
          </svg>
          {overlap.length > 0 ? (
            <div className="pr-overlap">
              {ui('多条源边重合，请选择')}
              {overlap.map((k) => {
                const e = options.get(k)!
                return (
                  <button key={k} onClick={() => choose(active, e.source)}>
                    {ui(label(e.source))}
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="pr-caption">
              {ui(target
                ? label(target.source) + '　' + value + ' mm'
                : selected
                  ? '请选择新的投影源边'
                  : '已解除关联')}
            </div>
          )}
        </div>
        <div className="pr-refs">
          <b>{ui('投影图元 · ')}{linked.length}</b>
          <p>{ui(reason ?? '点击蓝色边线或从列表选择源边。草图尺寸和图元编号会保留。')}</p>
          {measures.length > 0 && (
            <div className="pr-metrics">
              <div>
                <span>{ui('尺寸 · mm')}</span>
                <span>{ui('原投影')}</span>
                <span>{ui('新投影')}</span>
              </div>
              {measures.map(([key, from, to]) => (
                <div key={key}>
                  <span>{key}</span>
                  <span>{fmt(from)}</span>
                  <b className={Math.abs(from - to) > 1e-6 ? 'different' : ''}>{fmt(to)}</b>
                </div>
              ))}
            </div>
          )}
          {missing.length > 1 && (
            <button
              className="pr-detach"
              onClick={() => {
                const next = new Map(changes)
                for (const c of missing) if (!next.has(c.id)) next.set(c.id, null)
                update(next)
                showOverlap([])
                fail('')
              }}
            >
              {ui('解除剩余失联边')}
            </button>
          )}
          {linked.map((c) => {
            const ref = choice(c.id, c.sourceEdge!)
            const lost = ref && !options.has(edgeKey(ref))
            const name = (c.type === 'circle' ? '圆 ' : c.type === 'arc' ? '圆弧 ' : '直线 ') + c.id
            return (
              <div
                key={c.id}
                className={'pr-row' + (active === c.id ? ' active' : '')}
                onClick={() => {
                  if (active !== c.id) {
                    activate(c.id)
                    showOverlap([])
                  }
                }}
              >
                <button
                  onClick={() => {
                    activate(c.id)
                    showOverlap([])
                  }}
                >
                  {ui(name)}
                  {ui(c.construction ? ' · 构造' : '')}
                  <small className={lost ? 'lost' : ''}>
                    {ui(lost
                      ? '失联'
                      : !ref
                        ? '已解除'
                        : edgeKey(ref) !== edgeKey(c.sourceEdge!)
                          ? '已重选'
                          : '关联中')}
                  </small>
                </button>
                <div title={ui(label(c.sourceEdge!))}>{ui('原边　')}{ui(label(c.sourceEdge!))}</div>
                <select
                  aria-label={ui(name + ' 的投影源边')}
                  value={ref ? edgeKey(ref) : 'detach'}
                  onFocus={() => {
                    activate(c.id)
                    showOverlap([])
                  }}
                  onChange={(e) => choose(c.id, options.get(e.target.value)?.source ?? null)}
                >
                  {lost && (
                    <option disabled value={edgeKey(ref)}>
                      {ui('请选择替代边')}
                    </option>
                  )}
                  <option value="detach">{ui('解除关联，保留当前位置')}</option>
                  {Array.from(
                    options,
                    ([k, e]) =>
                      e.type === c.type && (
                        <option key={k} value={k}>
                          {ui(label(e.source))} · #{e.source.owner}
                        </option>
                      ),
                  )}
                </select>
              </div>
            )
          })}
        </div>
      </div>
      <div className="pr-actions">
        <button
          title={ui('重置本次选择')}
          onClick={() => {
            update(new Map())
            showOverlap([])
            fail('')
          }}
        >
          <RotateCcw size={14} />
          {ui('重置')}
        </button>
        <div role="status">
          {ui(error ||
            (reason && !changes.size ? '请选择替代边或解除关联' : preview.error) ||
            (changed ? '' : '请选择新的源边或解除关联'))}
        </div>
        <button onClick={onCancel}>{ui('取消')}</button>
        <button
          className="primary"
          disabled={!preview.sketch || !changed}
          onClick={() => {
            try {
              onApply({ ...feature, sketch: preview.sketch! })
            } catch (e) {
              fail(e instanceof Error ? e.message : '无法重建后续特征')
            }
          }}
        >
          <Check size={15} />
          {ui(reason ? '修复并重建' : '应用选择')}
        </button>
      </div>
    </dialog>
  )
}
