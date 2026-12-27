import { ui } from './i18n'
import { useMemo, useState, useRef } from 'react'
import { build, type Feature, type Part, type EdgeRef } from './model'
import { surfaceKey, topology } from './topology'
import { edgeKey, edgeName } from './finishing'
import { Icon } from './icons'
import { clearanceSizes, threadSizes, type Thread } from './solidFeatures'
type Props = { part: Part; draft: Feature; edit: (f: Feature) => void }
export function FinishFields({ part, draft, edit }: Props) {
  const targets = useMemo(() => {
    const index = part.features.findIndex((f) => f.id === draft.id)
    const features = index < 0 ? part.features : part.features.slice(0, index)
    try {
      const mesh = build({ ...part, features })
      return topology(mesh).projectable
    } catch {
      /* Keep stale references available for removal. */
    }
    return new Map<string, { ref?: EdgeRef }>()
  }, [part, draft.id])
  const selected = draft.edges!
  const all = new Map([...targets].flatMap(([id, edge]) => edge.ref ? [[id, edge.ref] as const] : []))
  for (const ref of selected) all.set(edgeKey(ref), ref)
  const round = draft.kind === 'edgeRound'
  return (
    <>
      <div className="finish-mode">
        {['edgeRound', 'edgeBevel'].map((kind, i) => (
          <button
            type="button"
            key={kind}
            className={draft.kind === kind ? 'on' : ''}
            onClick={() =>
              edit({
                ...draft,
                kind,
                name: draft.name.replace(/圆角|倒角/, i ? '倒角' : '圆角'),
                p: i ? { c: draft.p.r ?? draft.p.c } : { r: draft.p.r ?? draft.p.c },
              })
            }
          >
            <Icon k={kind} size={20} />
            {ui(i ? '等距倒角' : '等半径圆角')}
          </button>
        ))}
      </div>
      <h4>{ui('目标边 · ')}{selected.length}</h4>
      <div className="target-list">
        {[...all].map(([id, ref]) => {
          const checked = selected.some((v) => edgeKey(v) === id)
          return (
            <label key={id} className={checked ? 'checked' : ''}>
              <input
                type="checkbox"
                checked={checked}
                onChange={() =>
                  edit({
                    ...draft,
                    edges: checked ? selected.filter((v) => edgeKey(v) !== id) : [...selected, ref],
                  })
                }
              />
              <span>{ui(edgeName(ref))}</span>
              <small>
                {ui(targets.has(id) ? part.features.find((f) => f.id === ref.owner)?.name : '已失效')}
              </small>
            </label>
          )
        })}
      </div>
      <p>{ui(round ? '半径' : '倒角距离')}{ui('应用到勾选的外边。可在列表中增减目标。')}</p>
    </>
  )
}
const presets = [
  [3.4, 6, 3.5],
  [4.5, 8, 4.5],
  [5.5, 10, 5.5],
  [6.6, 11, 6.5],
  [9, 15, 8.5],
  [11, 18, 10.5],
]
export function DrillFields({
  part,
  draft,
  edit,
  faces,
}: Props & { faces: { key: string; name: string; plane: number; face: NonNullable<Feature['face']> }[] }) {
  const p = draft.p
  const patch = (change: Record<string, number>) => edit({ ...draft, p: { ...p, ...change } })
  const spec = draft.thread && threadSizes[draft.thread.size]
  const clearance = draft.clearance && clearanceSizes[draft.clearance.size]
  function selectClearance(size: string) {
    edit({
      ...draft,
      thread: undefined,
      clearance: { standard: 'ISO273-medium-v1', size },
      p: { ...p, form: 1, diameter: clearanceSizes[size] },
    })
  }
  function selectThread(size: string) {
    const thread: Thread = {
      standard: 'ISO261-coarse-v1',
      size,
      depth: draft.thread?.depth ?? Math.min(p.h, 6),
    }
    edit({ ...draft, thread, clearance: undefined, p: { ...p, form: 1, diameter: threadSizes[size].bore } })
  }
  const [polar, setPolar] = useState(() =>
    part.features.some((f) => f.kind === 'polar' && f.sourceId === draft.id && f.p.axis === 2 - p.plane),
  )
  const angleInput = useRef<HTMLInputElement>(null)
  const pitch = 2 * Math.hypot(p.x, p.y)
  const theta = (Math.atan2(p.y, p.x) * 180) / Math.PI
  const locate = (d: number, angle: number) => {
    if (!Number.isFinite(d) || !Number.isFinite(angle)) return
    const t = (angle * Math.PI) / 180
    patch({ x: +((d * Math.cos(t)) / 2).toFixed(9), y: +((d * Math.sin(t)) / 2).toFixed(9) })
  }
  const side = p.form === 1 ? 'H87' : p.form === 2 ? 'H73 V41 H87' : 'H70 L87 43'
  const end = draft.through ? 79 : 62
  return (
    <>
      <label>
        {ui('支撑面')}
        <select
          className="support-select"
          value={surfaceKey(draft.face!, p.plane)}
          onChange={(e) => {
            const parent = faces.find((v) => v.key === e.target.value)!
            edit({ ...draft, face: parent.face, p: { ...p, plane: parent.plane } })
          }}
        >
          {faces.map((v) => (
            <option key={v.key} value={v.key}>
              {ui(v.name)}
            </option>
          ))}
        </select>
      </label>
      <svg className="hole-diagram" viewBox="0 0 200 94" aria-label={ui('孔型示意图')}>
        {[1, -1].map((sign) => (
          <path
            key={sign}
            transform={sign < 0 ? 'translate(200 0) scale(-1 1)' : ''}
            d={'M24 20 ' + side + ' V' + end + (draft.through ? '' : ' H100 V79') + ' H24 Z'}
            fill="#dbe9ff"
            stroke="#4d77b0"
            strokeWidth="1.3"
          />
        ))}
        <path d="M100 6 V90" stroke="#5c80b6" strokeDasharray="8 3 2 3" />
        <path d={'M87 53 H113 M91 50 L87 53 L91 56 M109 50 L113 53 L109 56'} fill="none" stroke="#1769f6" />
        <text x="145" y="58" fill="#1758b7" fontSize="12" textAnchor="middle">
          Ø{spec?.bore ?? clearance ?? (p.diameter || '—')}
        </text>
      </svg>
      <label>
        {ui('孔型')}
        <select
          value={draft.thread ? 'thread' : draft.clearance ? 'clearance' : p.form}
          onChange={(ev) => {
            if (ev.target.value === 'thread') selectThread('M6')
            else if (ev.target.value === 'clearance') selectClearance('M6')
            else
              edit({
                ...draft,
                thread: undefined,
                clearance: undefined,
                p: { ...p, form: Number(ev.target.value) },
              })
          }}
        >
          <option value="1">{ui('直孔')}</option>
          <option value="2">{ui('柱形沉孔')}</option>
          <option value="3">{ui('锥形沉孔 90°')}</option>
          <option value="thread">{ui('公制螺纹孔')}</option>
          <option value="clearance">{ui('公制间隙孔')}</option>
        </select>
      </label>
      {draft.thread && spec ? (
        <>
          <label>
            {ui('螺纹规格')}
            <select
              aria-label={ui('螺纹规格')}
              value={draft.thread.size}
              onChange={(e) => selectThread(e.target.value)}
            >
              {Object.entries(threadSizes).map(([size, row]) => (
                <option key={size} value={size}>
                  {size} × {row.pitch}
                </option>
              ))}
            </select>
          </label>
          <p>
            {ui('底孔 Ø')}{spec.bore}{ui(' mm · 螺距 ')}{spec.pitch} mm ·{' '}
            <a href="https://www.iso.org/standard/4165.html" target="_blank" rel="noreferrer">
              {ui('ISO 261:1998 粗牙')}
            </a>{' '}
            {ui('· 规格表 v1')}
          </p>
          <label>
            {ui('螺纹有效深度')}{' '}
            <span className="number">
              <input
                aria-label={ui('螺纹有效深度')}
                type="number"
                min="0.001"
                step="any"
                required
                value={Number.isFinite(draft.thread.depth) ? draft.thread.depth : ''}
                onChange={(e) =>
                  edit({ ...draft, thread: { ...draft.thread!, depth: e.target.valueAsNumber } })
                }
              />{' '}
              mm
            </span>
          </label>
        </>
      ) : draft.clearance ? (
        <>
          <label>
            {ui('螺栓规格')}{' '}
            <select value={draft.clearance.size} onChange={(e) => selectClearance(e.target.value)}>
              {Object.entries(clearanceSizes).map(([size, value]) => (
                <option value={size} key={size}>
                  {size} · Ø{value} mm
                </option>
              ))}
            </select>
          </label>
          <p>
            <a href="https://www.iso.org/standard/4183.html" target="_blank" rel="noreferrer">
              ISO 273:1979
            </a>{' '}
            {ui('中等系列 · 规格表 v1')}
          </p>
        </>
      ) : (
        <label>
          {ui('尺寸预设')}
          <select
            value={presets.findIndex(
              ([d, h, s]) =>
                p.diameter === d && (p.form === 1 || p.head === h) && (p.form !== 2 || p.depth === s),
            )}
            onChange={(ev) => {
              const [diameter, head, depth] = presets[+ev.target.value]
              patch({ diameter, head, depth })
            }}
          >
            <option disabled value="-1">
              {ui('自定义')}
            </option>
            {presets.map(([d], i) => (
              <option key={d} value={i}>
                Ø{d} mm
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {ui('孔心定位')}
        <select value={polar ? 'polar' : 'xy'} onChange={(e) => setPolar(e.target.value === 'polar')}>
          <option value="xy">{ui('水平 / 垂直')}</option>
          <option value="polar">{ui('节圆 / 角度')}</option>
        </select>
      </label>
      {polar ? (
        <div className="pitch-position">
          <label>
            {ui('节圆直径')}
            <span className="number">
              <input
                type="number"
                min="0"
                step="any"
                required
                key={'d' + draft.id}
                defaultValue={+pitch.toFixed(6)}
                onChange={(e) => locate(e.target.valueAsNumber, angleInput.current?.valueAsNumber ?? theta)}
              />
              mm
            </span>
          </label>
          <label>
            {ui('起始角度')}
            <span className="number">
              <input
                type="number"
                step="any"
                required
                ref={angleInput}
                defaultValue={+theta.toFixed(6)}
                onChange={(e) => locate(pitch, e.target.valueAsNumber)}
              />
              °
            </span>
          </label>
        </div>
      ) : (
        ['x', 'y'].map((k) => (
          <label key={k}>
            {ui(k === 'x' ? '水平位置' : '垂直位置')}
            <span className="number">
              <input
                type="number"
                step="any"
                required
                value={Number.isNaN(p[k]) ? '' : p[k]}
                onChange={(ev) => patch({ [k]: ev.target.valueAsNumber })}
              />
              mm
            </span>
          </label>
        ))
      )}
      <label>
        {ui('终止条件')}
        <select
          value={draft.through ? 'all' : 'depth'}
          onChange={(ev) => edit({ ...draft, through: ev.target.value === 'all' })}
        >
          <option value="all">{ui('贯穿全部')}</option>
          <option value="depth">{ui('给定深度')}</option>
        </select>
      </label>
    </>
  )
}
