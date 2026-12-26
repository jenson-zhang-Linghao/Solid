import { ui } from './i18n'
import { Slice, ArrowDownUp, ArrowDownWideNarrow, ChevronUp, ChevronDown, X, PenLine } from 'lucide-react'
import { useRef, useState } from 'react'
import { loftIds, withLoftIds } from './project'
import type { Engine } from './engine'
import { toView } from './frame'
import { sectionPoint, orderSections, type Loft, type Section } from './loft'
import type { Shape, Feature } from './model'

const fmt = (x: number) => String(+x.toFixed(3))
const size = (s: Section) => (s.round ? 'Ø' + fmt(2 * s.half[0]) : s.half.map((v) => fmt(2 * v)).join(' × '))

// Longitudinal schematic in the common local U direction.
function Diagram({ plan, active, cut }: { plan: Loft; active: number; cut: boolean }) {
  const { sections, distances, inlet, outlet, height, basis, a } = plan
  const levels = sections.map((s, i) => ({
    x: distances[i] + inlet,
    y: s.center.reduce((sum, v, k) => sum + (v - a.center[k]) * basis.u[k], 0),
    r: s.half[0],
    inner: s.inner?.[0] ?? 0,
  }))
  const bottom = Math.min(...levels.map((l) => l.y - l.r)),
    top = Math.max(...levels.map((l) => l.y + l.r))
  const length = inlet + height + outlet
  const scale = Math.min(184 / length, 76 / (top - bottom))
  const sx = (x: number) => 104 + (x - length / 2) * scale
  const sy = (y: number) => 46 - (y - (top + bottom) / 2) * scale
  const points = [{ ...levels[0], x: 0 }, ...levels, { ...levels.at(-1)!, x: length }]
  const side = (k: number) =>
    [
      ...points.map((l) => [sx(l.x), sy(l.y + k * l.r)]),
      ...points.map((l) => [sx(l.x), sy(l.y + k * l.inner)]).reverse(),
    ].join(' ')
  const chosen = sections[active] ?? a
  return (
    <div className={cut ? 'loft-diagram subtract' : 'loft-diagram'}>
      <svg viewBox="0 0 208 92" fill="none" role="img" aria-label={ui('放样纵截面示意')}>
        {[-1, 1].map((k) => (
          <polygon
            key={k}
            points={side(k)}
            fill={cut ? '#ffdaab' : '#bfdbff'}
            stroke={cut ? '#bd6814' : '#2866bc'}
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
        ))}
        <polyline
          points={points.map((l) => [sx(l.x), sy(l.y)]).join(' ')}
          stroke="#6782a4"
          strokeDasharray="7 3 1 3"
        />
        {levels.map((l, i) => (
          <line
            key={i}
            x1={sx(l.x)}
            x2={sx(l.x)}
            y1={sy(l.y + l.r) - 4}
            y2={sy(l.y - l.r) + 4}
            stroke={i === active ? (cut ? '#2066ce' : '#e78113') : '#8193a9'}
            strokeWidth={i === active ? 2 : 1}
            strokeDasharray={i === active ? '' : '3 2'}
          />
        ))}
      </svg>
      <div>
        <b>{size(chosen)}</b>
        <span>{ui('距起点 ')}{fmt(distances[active] ?? 0)} mm</span>
      </div>
    </div>
  )
}

export function LoftHighlight({ engine, plan, active }: { engine: Engine; plan: Loft; active: number }) {
  const s = plan.sections[active],
    count = s.round ? 96 : 4
  const contour = (inside = false) =>
    Array.from({ length: count }, (_, i) =>
      engine.pixel(toView(sectionPoint(s, plan.basis, (4 * i) / count, inside))),
    )
  const outer = contour()
  const [x, y] = outer.reduce((furthest, p) => (p[0] > furthest[0] ? p : furthest))
  const title = s.name.length > 10 ? s.name.slice(0, 9) + '…' : s.name
  const width = Math.max(116, Math.min(218, 52 + title.length * 13 + size(s).length * 7))
  const tx = x + 46,
    ty = y - 24
  const path = (pts: number[][]) => 'M' + pts.map((p) => p.join(',')).join('L') + 'Z'
  return (
    <svg className="rubber loft-highlight" aria-label={ui('当前截面 ' + s.name)}>
      <path
        d={path(outer) + (s.inner ? path(contour(true)) : '')}
        fillRule="evenodd"
        fill="#ff9b2536"
        stroke="#fb9425"
        strokeWidth="1.8"
      />
      {tx + width < engine.w - 8 && ty > 22 && ty < engine.h - 18 && (
        <g>
          <path d={`M${x} ${y}l24 -24h22`} fill="none" stroke="#e88822" strokeWidth="1.4" />
          <circle cx={x} cy={y} r="3.5" fill="#f18c20" stroke="white" />
          <rect x={tx} y={ty - 15} width={width} height="30" rx="6" fill="white" stroke="#ecb773" />
          <text x={tx + 11} y={ty + 4} fill="#374961" fontSize="12">
            {active + 1} · {ui(title)}
          </text>
          <text x={tx + width - 10} y={ty + 4} textAnchor="end" fontSize="12" fontWeight="600" fill="#b75a08">
            {size(s)}
          </text>
        </g>
      )}
    </svg>
  )
}

type Props = {
  cutReport?: NonNullable<Shape['loftCuts']>[number]
  section: boolean
  onSection: () => void
  plan?: Loft
  active: number
  selectSection: (id: number) => void
  draft: Feature
  edit: (f: Feature) => void
  earlier: Feature[]
  disabled: Set<number>
  onDraw: (plan: Loft) => void
  shape: Shape
}
export function LoftFields({
  cutReport,
  section,
  onSection,
  draft,
  edit,
  earlier,
  disabled,
  shape,
  onDraw,
  plan,
  active,
  selectSection,
}: Props) {
  const { p } = draft
  const cut = draft.kind === 'loftCut'
  const preview =
    plan && draft.through ? { ...plan, inlet: cutReport?.inlet ?? 0, outlet: cutReport?.outlet ?? 0 } : plan
  const ids = loftIds(draft)
  const sketches = earlier.filter((f) => f.sketch)
  const available = sketches.filter((f) => !ids.includes(f.id) && !disabled.has(f.id))
  function reorder(next: number[]) {
    try {
      return orderSections(next, earlier, shape.sketchOffsets, shape.resolvedSketches)
    } catch {
      return next
    } // Keep invalid rows visible so they can be replaced.
  }
  function move(i: number, step: number) {
    const next = ids.slice()
    next.splice(i, 1)
    next.splice(i + step, 0, ids[i])
    selectSection(ids[i])
    edit(withLoftIds(draft, next))
  }
  const previous = useRef(p.wall || 2)
  const [zero, setZero] = useState(false)
  const change = (key: string, n: number) => edit({ ...draft, p: { ...p, [key]: n } })
  const input = (key: string, title: string) => (
    <label>
      {ui(title)}
      <span className="number">
        <input
          required
          type="number"
          step="any"
          value={key === 'wall' && zero ? 0 : Number.isNaN(p[key]) ? '' : p[key]}
          onChange={(e) => {
            const v = e.target.valueAsNumber
            if (key === 'wall') setZero(v === 0)
            change(key, key === 'wall' && v === 0 ? NaN : v)
          }}
        />
        mm
      </span>
    </label>
  )
  return (
    <div className="loft-fields">
      <div className="loft-head">
        <strong>{ui('截面序列 · ')}{ids.length}</strong>
        <button type="button" title={ui('按位置排序')} onClick={() => edit(withLoftIds(draft, reorder(ids)))}>
          <ArrowDownWideNarrow size={14} />
          {ui('排序')}
        </button>
        <button
          type="button"
          title={ui('交换截面和直段')}
          onClick={() =>
            edit({
              ...withLoftIds(draft, ids.slice().reverse()),
              p: { ...p, inlet: p.outlet, outlet: p.inlet },
            })
          }
        >
          <ArrowDownUp size={14} />
          {ui('反转')}
        </button>
      </div>
      <div className="loft-list">
        {ids.map((id, i) => {
          const name = earlier.find((s) => s.id === id)?.name
          return (
            <div
              key={id}
              className={'loft-row' + (active === i ? ' current' : '')}
              onMouseEnter={() => selectSection(id)}
              onFocus={() => selectSection(id)}
            >
              <button
                type="button"
                className="loft-index"
                onClick={() => selectSection(id)}
                title={ui('查看' + name)}
              >
                {i + 1}
              </button>
              <select
                aria-label={ui(i === 0 ? '起点截面' : i === ids.length - 1 ? '终点截面' : '中间截面 ' + i)}
                value={id}
                onChange={(e) => {
                  const chosen = +e.target.value
                  selectSection(chosen)
                  edit(
                    withLoftIds(
                      draft,
                      ids.map((v) => (v === id ? chosen : v)),
                    ),
                  )
                }}
              >
                {sketches.map((s) => (
                  <option
                    key={s.id}
                    value={s.id}
                    disabled={disabled.has(s.id) || (s.id !== id && ids.includes(s.id))}
                  >
                    {ui(s.name)}
                  </option>
                ))}
              </select>
              <button type="button" title={ui('上移' + name)} disabled={i === 0} onClick={() => move(i, -1)}>
                <ChevronUp size={15} />
              </button>
              <button
                type="button"
                title={ui('下移' + name)}
                disabled={i === ids.length - 1}
                onClick={() => move(i, 1)}
              >
                <ChevronDown size={15} />
              </button>
              <button
                type="button"
                title={ui('移除' + name)}
                disabled={ids.length === 2}
                onClick={() =>
                  edit(
                    withLoftIds(
                      draft,
                      ids.filter((v) => v !== id),
                    ),
                  )
                }
              >
                <X size={14} />
              </button>
            </div>
          )
        })}
      </div>
      <div className="loft-add">
        <button type="button" disabled={!plan} onClick={() => plan && onDraw(plan)}>
          <PenLine size={14} />
          {ui('绘制截面')}
        </button>
        {available.length > 0 && (
          <select
            aria-label={ui('添加已有草图')}
            value=""
            onChange={(e) => {
              const id = +e.target.value
              const next = ids.slice()
              next.splice(-1, 0, id)
              selectSection(id)
              edit(withLoftIds(draft, reorder(next)))
            }}
          >
            <option value="" disabled>
              {ui('添加已有草图')}
            </option>
            {available.map((s) => (
              <option key={s.id} value={s.id}>
                {ui(s.name)}
              </option>
            ))}
          </select>
        )}
      </div>
      {preview ? (
        <Diagram plan={preview} active={active} cut={cut} />
      ) : (
        <div className="loft-diagram">{ui('请检查截面顺序与参数')}</div>
      )}
      {cut && (
        <label>
          {ui('切除范围')}
          <select
            value={draft.through ? 'through' : 'limited'}
            onChange={(e) => {
              const through = e.target.value === 'through'
              const length = (n: number) => (n >= 0 && n <= 1000 ? n : 0)
              edit({
                ...draft,
                through,
                p: through ? { ...p, inlet: length(p.inlet), outlet: length(p.outlet) } : p,
              })
            }}
          >
            <option value="limited">{ui('按截面限定')}</option>
            <option value="through">{ui('贯穿全部')}</option>
          </select>
        </label>
      )}
      {plan?.drawnBore ? (
        <p className="sweep-note">
          {ui(ids.length === 2 ? '内壁由两张草图的同心圆定义。' : '内壁由各截面的同心圆定义。')}
        </p>
      ) : (
        <div className="finish-mode">
          <button
            type="button"
            className={p.wall === 0 ? 'on' : ''}
            onClick={() => {
              if (p.wall > 0) previous.current = p.wall
              setZero(false)
              change('wall', 0)
            }}
          >
            {ui(cut ? '整截面切除' : '实心')}
          </button>
          <button
            type="button"
            className={p.wall !== 0 ? 'on' : ''}
            onClick={() => {
              if (p.wall === 0)
                change(
                  'wall',
                  plan
                    ? Math.min(previous.current, Math.min(...plan.sections.flatMap((s) => s.half)) / 2)
                    : previous.current,
                )
            }}
          >
            {ui(cut ? '环形切除' : '薄壁')}
          </button>
        </div>
      )}
      {ui(p.wall !== 0 && input('wall', cut ? '环形宽度' : '截面壁厚'))}
      {!draft.through && (
        <>
          {ui(input('inlet', cut ? '起点延伸' : '起点直段'))}
          {ui(input('outlet', cut ? '终点延伸' : '终点直段'))}
        </>
      )}
      {cut && (
        <div className="cut-inspector">
          <button type="button" aria-pressed={section} onClick={onSection}>
            <Slice size={15} />
            {ui(section ? '关闭轴向剖视' : '轴向剖视')}
          </button>
          <div>
            {ui('截面间距')}<b>{plan ? fmt(plan.height) + ' mm' : '—'}</b>
          </div>
          <div title={ui('网格预览估算，仅此特征，不含阵列副本')}>
            {ui('单次移除体积')}
            <b>
              {cutReport
                ? '≈ ' + cutReport.removed.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' mm³'
                : '—'}
            </b>
          </div>
        </div>
      )}
      {!cut && plan && (
        <div className="sweep-report">
          <div>
            {ui('起止间距')}<b>{fmt(plan.height)} mm</b>
          </div>
          <div>
            {ui('端部偏距')}<b>{fmt(plan.eccentricity)} mm</b>
          </div>
          <div>
            {ui('轴向总长')}<b>{fmt(plan.height + p.inlet + p.outlet)} mm</b>
          </div>
        </div>
      )}
      {cut ? (
        <p className="sweep-note">
          {ui(draft.through
            ? '沿两端截面等尺寸延伸，贯穿当前实体。'
            : '切除止于两端截面及延伸段。调节终点草图偏移可改变孔深。')}
        </p>
      ) : (
        <p className="sweep-note">
          {ui('返回设计树，双击草图调整截面。')}
          {ui(p.wall !== 0 ? '壁厚在截面内测量。' : '支持平行平面上的圆、矩形或同心圆环。')}
        </p>
      )}
    </div>
  )
}
