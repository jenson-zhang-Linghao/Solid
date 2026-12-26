import { ui } from './i18n'
import type { PointerEvent } from 'react'
import { ScanEye, Slice } from 'lucide-react'
import type { Feature } from './project'
import type { FloorEdge } from './rib'
import { shellCorners, type ShellReport } from './shell'
import { postCenters, postGap, postHits, type PostReport } from './post'
import { recessDepth } from './operations'

const fmt = (n: number) => String(+n.toFixed(3))

function EntryDiagram({ p, through, length }: { p: Feature['p']; through: boolean; length: number }) {
  const depth = recessDepth(p.form, p.bore, p.head, p.recess)
  if (!(p.diameter > p.head && p.head > p.bore && p.bore > 0 && depth > 0 && depth < length)) return null
  const mouth = (32 * p.head) / p.diameter,
    bore = (32 * p.bore) / p.diameter
  const end = through ? 68 : 58
  const ledge = 10 + ((end - 10) * depth) / length
  const profile =
    'M 7 10 H ' +
    (39 - mouth) +
    (p.form === 2 ? ' V ' + ledge + ' H ' + (39 - bore) : ' L ' + (39 - bore) + ' ' + ledge) +
    ' V ' +
    end +
    (through ? '' : ' H 39 V 68') +
    ' H 7 Z'
  return (
    <svg role="img" aria-label={ui('柱顶孔型剖面示意')} viewBox="0 0 78 78">
      <title>{ui('孔口剖面示意，轴向按孔深缩放')}</title>
      <g fill="#dbe9ff" stroke="#547bb4" strokeWidth="1.1">
        <path d={profile} />
        <path d={profile} transform="translate(78 0) scale(-1 1)" />
      </g>
      <path d="M39 3V75" stroke="#6484aa" strokeDasharray="4 3" />
      <path d={`M7 10 H${39 - mouth} M${39 + mouth} 10 H71`} stroke="#d68017" strokeWidth="3" />
    </svg>
  )
}
type Props = {
  draft: Feature
  edit: (feature: Feature) => void
  shell?: ShellReport
  report?: PostReport
  edges: FloorEdge[]
  ribs: Feature[]
  section: boolean
  onSection: () => void
  onNormal: () => void
}

export function PostFields({ draft, edit, shell, report, edges, ribs, section, onSection, onNormal }: Props) {
  const p = draft.p
  const count = ribs.reduce(
    (sum, f) => sum + (f.arcPattern ? f.arcPattern.count - f.arcPattern.skip.length : 1),
    0,
  )
  const linked = new Set(ribs.map((f) => f.id))
  const corners = p.layout === 4
  const set = (patch: Record<string, number>) => edit({ ...draft, p: { ...p, ...patch } })
  const form = p.form ?? 1
  const recessed = form !== 1
  const length = draft.through ? p.h + (shell?.bottom ?? 0) : p.depth
  const changeEntry = (next: number) => {
    const bore = p.bore > 0 ? p.bore : 5
    const diameter = p.diameter > bore ? p.diameter : bore * 2
    // Keep the last cylindrical depth while switching to an automatic 90° seat.
    const head = p.head > 0 && p.head <= 1000 ? p.head : +((bore + diameter) / 2).toFixed(4)
    const recess =
      p.recess > 0 && p.recess <= 1000 ? p.recess : +Math.min(bore, length > 0 ? length / 2 : 5).toFixed(4)
    set({ form: next, head, recess })
  }
  const [w, d] = shell?.taper?.far ?? [shell?.width ?? 0, shell?.length ?? 0]
  const scale = Math.min(188 / w, 104 / d)
  const centers = shell ? postCenters(p, shell) : []
  const r = p.diameter / 2
  const changeLayout = (four: boolean) => {
    if (corners === four) return
    if (four) {
      const margin = Math.min(Math.min(w, d) / 4, Math.max(r * 1.65, r + 2))
      set({ layout: 4, x: +margin.toFixed(2), y: +margin.toFixed(2) })
    } else set({ layout: 1, x: 0, y: 0 })
  }
  const move = (ev: PointerEvent<SVGSVGElement>) => {
    const m = ev.currentTarget.getScreenCTM()
    if (!m) return
    const pt = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse())
    const u = (pt.x - 106) / scale,
      v = (60 - pt.y) / scale
    set({
      x: +(corners ? w / 2 - Math.abs(u) : u).toFixed(1),
      y: +(corners ? d / 2 - Math.abs(v) : v).toFixed(1),
    })
  }
  const input = (key: string, label: string) => (
    <label>
      {ui(label)}
      <span className="number">
        <input
          type="number"
          required
          aria-label={ui(label)}
          step="any"
          value={Number.isFinite(p[key]) ? p[key] : ''}
          onChange={(e) => set({ [key]: e.target.valueAsNumber })}
        />
        mm
      </span>
    </label>
  )
  const valid = Number.isFinite(p.x + p.y + p.diameter + p.bore) && r > 0
  const hit = (e: FloorEdge) => valid && !linked.has(e.owner) && centers.some((pt) => postHits(pt, r, e))
  const bad = (i: number) =>
    !!shell &&
    (postGap(centers[i], p, shell) <= 1e-6 ||
      edges.some((e) => !linked.has(e.owner) && postHits(centers[i], r, e)) ||
      (count > 0 && (p.x !== 0 || p.y !== 0)) ||
      (corners && (centers[0][0] <= r || centers[0][1] <= r)) ||
      p.bore >= p.diameter ||
      (recessed && !(p.head > p.bore && p.head < p.diameter)))
  const hole = (through: boolean) =>
    edit({ ...draft, through, p: { ...p, depth: through && !(p.depth > 0) ? p.h : p.depth } })
  return (
    <div className={'shell-fields rib-fields patterned post-fields' + (recessed ? ' recessed' : '')}>
      {!shell?.circular && (
        <div className="finish-mode" role="group" aria-label={ui('安装柱布局')}>
          <button
            type="button"
            className={!corners ? 'on' : ''}
            aria-pressed={!corners}
            onClick={() => changeLayout(false)}
          >
            {ui('单柱')}
          </button>
          <button
            type="button"
            className={corners ? 'on' : ''}
            aria-pressed={corners}
            onClick={() => changeLayout(true)}
          >
            {ui('四角联动')}
          </button>
        </div>
      )}
      <div className="post-values">
        {ui(input('diameter', '柱外径'))}
        {ui(input('bore', '孔径'))}
        {ui(input('x', corners ? '横向边距' : '横向偏移'))}
        {ui(input('y', corners ? '纵向边距' : '纵向偏移'))}
        {ui(input('h', '柱高'))}
        {draft.through ? (
          <div className="post-depth">
            {ui('贯穿深度')}<b>{report ? fmt(report.length) + ' mm' : '—'}</b>
          </div>
        ) : (
          input('depth', '盲孔深度')
        )}
      </div>
      <label className="post-entry">
        {ui('孔口类型')}
        <select aria-label={ui('孔口类型')} value={form} onChange={(ev) => changeEntry(+ev.target.value)}>
          <option value={1}>{ui('直孔')}</option>
          <option value={2}>{ui('柱形沉孔')}</option>
          <option value={3}>{ui('锥形沉孔 90°')}</option>
        </select>
      </label>
      {recessed && (
        <div className="post-values">
          {ui(input('head', '沉孔直径'))}
          {form === 2 ? (
            input('recess', '沉孔深度')
          ) : (
            <div className="post-depth" title={ui('90° 锥形沉孔深度等于直径差的一半')}>
              {ui('锥深（自动）')}
              <b>{p.head > p.bore ? fmt(recessDepth(form, p.bore, p.head, p.recess)) + ' mm' : '—'}</b>
            </div>
          )}
        </div>
      )}
      <div className="finish-mode" role="group" aria-label={ui('孔终止条件')}>
        <button
          type="button"
          aria-pressed={!draft.through}
          className={!draft.through ? 'on' : ''}
          onClick={() => hole(false)}
        >
          {ui('盲孔')}
        </button>
        <button
          type="button"
          aria-pressed={!!draft.through}
          className={draft.through ? 'on' : ''}
          onClick={() => hole(true)}
        >
          {ui('贯穿底板')}
        </button>
      </div>
      {shell && (
        <div className="wall-diagram post-diagram">
          <svg
            role="img"
            aria-label={ui('安装柱在内底面上的布置')}
            viewBox="0 0 212 120"
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              move(e)
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e)
            }}
          >
            <title>{ui('点击或拖动定位柱心')}</title>
            <g transform={`translate(106 60) scale(${scale} ${-scale})`}>
              <g fill="white" stroke="#4174ae" strokeWidth={1.5 / scale}>
                {shell.circular ? (
                  <circle r={w / 2} />
                ) : (
                  <polygon
                    points={shellCorners(w, d, shell.radii)
                      .flatMap((c, i) =>
                        Array.from({ length: shell.radii[i] ? 13 : 1 }, (_, j) => c(j / 12).join(',')),
                      )
                      .join(' ')}
                  />
                )}
              </g>
              <path
                d={`M${-w / 2} 0H${w / 2}M0 ${-d / 2}V${d / 2}`}
                stroke="#97afce"
                strokeDasharray={4 / scale}
                strokeWidth={1 / scale}
              />
              {edges.map((e, i) => (
                <path
                  key={i}
                  d={e.segments.map(([a, b, c, d]) => `M${a} ${b}L${c} ${d}`).join('')}
                  fill="none"
                  stroke={hit(e) ? '#d73731' : linked.has(e.owner) ? '#316ed2' : '#536d94'}
                  strokeWidth={1.45 / scale}
                  strokeLinecap="round"
                />
              ))}
              {valid &&
                centers.map(([x, y], i) => (
                  <g
                    key={i}
                    transform={`translate(${x} ${y})`}
                    stroke={bad(i) ? '#d73731' : '#ab5b04'}
                    strokeWidth={1.3 / scale}
                  >
                    <circle r={r} fill={bad(i) ? '#ffb0ab' : '#ffc26b'} fillOpacity=".85" />
                    {recessed && p.head > 0 && <circle r={p.head / 2} fill="#ffeed6" />}
                    {p.bore > 0 && <circle r={p.bore / 2} fill={draft.through ? '#eff5ff' : 'white'} />}
                    <path
                      d={`M${-2 / scale} 0h${4 / scale}M0 ${-2 / scale}v${4 / scale}`}
                      strokeWidth={1 / scale}
                    />
                  </g>
                ))}
            </g>
          </svg>
          {recessed && <EntryDiagram p={p} through={!!draft.through} length={length} />}
        </div>
      )}
      <div className="rib-summary">
        <span>
          {ui(count
            ? '已连 ' + count + ' 根筋 · 柱高 ≥ ' + fmt(Math.max(...ribs.map((f) => f.p.h))) + ' mm'
            : corners
              ? '拖动任一柱心同步定位'
              : '拖动柱心定位')}
        </span>
        {!corners ? (
          <button type="button" onClick={() => set({ x: 0, y: 0 })}>
            {ui('居中')}
          </button>
        ) : (
          <button type="button" onClick={() => set({ y: p.x })}>
            {ui('边距相等')}
          </button>
        )}
      </div>
      <div className="cut-inspector">
        <div className="shell-views">
          <button type="button" aria-pressed={section} onClick={onSection}>
            <Slice size={15} />
            {ui('沿柱剖视')}
          </button>
          <button type="button" onClick={onNormal}>
            <ScanEye size={15} />
            {ui('正视开口')}
          </button>
        </div>
        {report && (
          <>
            <div>
              {ui(recessed ? '最小柱壁厚度' : '柱壁厚度')}
              <b>{fmt(report.wall)} mm</b>
            </div>
            <div>
              {ui('距开口')}<b>{fmt(report.clearance)} mm</b>
            </div>
            <div>
              {ui(draft.through ? '柱外缘到内壁' : '孔底余厚')}
              <b>{fmt(draft.through ? report.gap : report.remaining)} mm</b>
            </div>
            <div>
              {ui('净体积变化')}<b>{fmt(report.net / 1000)} cm³</b>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
