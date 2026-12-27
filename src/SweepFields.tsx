import { ui } from './i18n'
import { Slice } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { defaults, type Feature } from './project'
import type { Sketch } from './sketch'
import { sweepPath } from './sweep'

const mm = (n: number) => String(+n.toFixed(3)) + ' mm'
type Props = {
  draft: Feature
  edit: (f: Feature) => void
  source?: Sketch
  earlier: Feature[]
  disabled: Set<number>
  section: boolean
  parallel: boolean
  onSection: (parallel: boolean) => void
  removed?: number
}

function CutSection({ draft }: { draft: Feature }) {
  const { diameter, depth, inset, form } = draft.p
  const flat = form === 2
  const r = diameter / 2
  const signed = draft.reverse ? -inset : inset
  const bottom = flat ? depth : signed + r
  const top = flat ? 0 : Math.min(0, signed - r)
  if (!(r > 0 && bottom > 0 && Number.isFinite(top))) return null
  const scale = Math.min(33 / r, 62 / (bottom - top))
  const y = 42 - ((bottom + top) * scale) / 2
  const w = scale * r,
    h = scale * bottom
  return (
    <div className="sweep-section sweep-cut">
      <svg viewBox="0 0 92 86" aria-label={ui('切除截面示意')}>
        <g transform={flat && draft.reverse ? 'translate(0 86) scale(1 -1)' : undefined}>
          <rect x="2" y={y} width="88" height={84 - y} fill="#e0e8f1" rx="2" />
          <g stroke="#ad5a07" fill="#ffce8d" strokeWidth="1.4">
            {flat ? (
              <rect x={46 - w} y={y} width={2 * w} height={h} />
            ) : (
              <circle cx="46" cy={y + signed * scale} r={w} />
            )}
          </g>
          <path d={'M2 ' + y + 'H90M46 2V84'} stroke="#546f8f" strokeDasharray="6 3 1 3" />
        </g>
      </svg>
      <div>
        {ui('截面尺寸')}<strong>{flat ? +diameter.toFixed(2) + ' × ' + mm(depth) : 'Ø ' + mm(diameter)}</strong>
        {ui(flat ? '截面积' : '最远切深')}
        <b>{flat ? +(depth * diameter).toFixed(2) + ' mm²' : mm(bottom)}</b>
      </div>
    </div>
  )
}

export function SweepFields({
  draft,
  edit,
  source,
  earlier,
  disabled,
  section,
  parallel,
  onSection,
  removed,
}: Props) {
  const cut = draft.kind === 'sweepCut'
  const face = earlier.find((f) => f.id === draft.sketchId)?.face
  const flat = draft.p.form === 2
  const { p } = draft,
    { diameter, wall, bend } = p
  const previous = useRef(wall || 2)
  const [zeroWall, setZeroWall] = useState(false)
  const pipe = wall !== 0
  const change = (key: string, n: number) => edit({ ...draft, p: { ...p, [key]: n } })
  // Do not strand an invalid value in a field hidden by a profile change.
  const setForm = (form: number) => {
    const depth = p.depth > 0 && p.depth <= 1000 ? p.depth : defaults.sweepCut.depth
    const inset = p.inset >= 0 && p.inset <= 1000 ? p.inset : defaults.sweepCut.inset
    edit({ ...draft, p: { ...p, form, depth, inset } })
  }
  const path = useMemo(() => {
    try {
      return source ? sweepPath(source, p) : undefined
    } catch {
      return undefined
    } // The preview worker reports validation errors.
  }, [source, p])
  const sectionOK = diameter > 0 && wall >= 0 && wall * 2 < diameter
  const corners = path?.corners
  const input = (key: string, title: string, n: number) => (
    <label>
      {ui(title)}
      <span className="number">
        <input
          required
          type="number"
          step="any"
          value={key === 'wall' && zeroWall ? 0 : Number.isNaN(n) ? '' : n}
          onChange={(ev) => {
            const v = ev.target.valueAsNumber
            if (key === 'wall') setZeroWall(v === 0)
            change(key, key === 'wall' && v === 0 ? NaN : v)
          }}
        />
        mm
      </span>
    </label>
  )
  return (
    <>
      <label>
        {ui('路径草图')}
        <select value={draft.sketchId} onChange={(ev) => edit({ ...draft, sketchId: +ev.target.value })}>
          {earlier
            .filter((f) => f.sketch)
            .map((f) => (
              <option key={f.id} value={f.id} disabled={disabled.has(f.id)}>
                {ui(f.name)}
              </option>
            ))}
        </select>
      </label>
      {cut ? (
        <>
          <div className="finish-mode">
            <button type="button" className={!flat ? 'on' : ''} onClick={() => setForm(1)}>
              {ui('圆形截面')}
            </button>
            <button type="button" className={flat ? 'on' : ''} onClick={() => setForm(2)}>
              {ui('矩形截面')}
            </button>
          </div>
          <CutSection draft={draft} />
          {ui(input('diameter', flat ? '槽宽' : '截面直径', diameter))}
          {ui(flat ? input('depth', '槽深', p.depth) : input('inset', '中心偏移', p.inset))}
          <label>
            {ui('切除方向')}
            <select
              value={draft.reverse ? 'back' : 'forward'}
              onChange={(e) => edit({ ...draft, reverse: e.target.value === 'back' })}
            >
              <option value="forward">{ui(face ? '朝向实体' : '沿平面法向')}</option>
              <option value="back">{ui(face ? '背向实体' : '反向')}</option>
            </select>
          </label>
        </>
      ) : (
        <>
          <div className="finish-mode">
            <button
              type="button"
              className={pipe ? 'on' : ''}
              onClick={() => {
                if (!pipe)
                  change('wall', previous.current < diameter / 2 ? previous.current : diameter / 4 || 2)
              }}
            >
              {ui('空心圆管')}
            </button>
            <button
              type="button"
              className={!pipe ? 'on' : ''}
              onClick={() => {
                if (wall > 0) previous.current = wall
                setZeroWall(false)
                change('wall', 0)
              }}
            >
              {ui('实心圆杆')}
            </button>
          </div>
          <div className="sweep-section">
            <svg viewBox="0 0 92 86" aria-label={ui('截面示意')}>
              <circle cx="46" cy="43" r="34" fill="#c0d9fc" stroke="#2367ca" strokeWidth="1.5" />
              {pipe && sectionOK && (
                <circle
                  cx="46"
                  cy="43"
                  r={34 * (1 - (2 * wall) / diameter)}
                  fill="#f6f9ff"
                  stroke="#2367ca"
                  strokeWidth="1.5"
                />
              )}
              <path d="M4 43H88M46 1V85" stroke="#849fbd" strokeDasharray="7 3 1 3" />
            </svg>
            <div>
              {sectionOK ? (
                <>
                  {ui(pipe ? '内径' : '截面直径')}
                  <strong>Ø {mm(diameter - 2 * wall)}</strong>{ui('截面积')}
                  <b>{+(Math.PI * (pipe ? wall * (diameter - wall) : diameter ** 2 / 4)).toFixed(2)} mm²</b>
                </>
              ) : (
                '请检查截面尺寸'
              )}
            </div>
          </div>
          {ui(input('diameter', pipe ? '外径' : '直径', diameter))}
          {ui(pipe && input('wall', '壁厚', wall))}
        </>
      )}
      {ui(corners !== 0 && input('bend', '弯曲半径', bend))}
      {path && (
        <div className="sweep-report">
          <div>
            {ui('中心线长度')}<b>{mm(path.length)}</b>
          </div>
          <div>
            {ui(path.closed ? '闭合路径' : '开放路径')}
            <b>{ui(path.corners ? path.corners + ' 处自动圆弯' : '按草图走向')}</b>
          </div>
        </div>
      )}
      {cut && (
        <div className="cut-inspector">
          <div className="sweep-planes">
            <button
              type="button"
              title={ui('垂直于最长路径段，在其中点剖开')}
              aria-pressed={section && !parallel}
              onClick={() => onSection(false)}
            >
              <Slice size={15} />
              {ui('横向剖视')}
            </button>
            <button
              type="button"
              title={ui('平行于草图平面，查看通道走向')}
              aria-pressed={section && parallel}
              onClick={() => onSection(true)}
            >
              <Slice size={15} />
              {ui('平行剖视')}
            </button>
          </div>
          <div title={ui('网格预览估算，仅此特征，不含阵列副本')}>
            {ui('单次移除体积')}
            <b>
              {removed !== undefined
                ? '≈ ' + removed.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' mm³'
                : '—'}
            </b>
          </div>
        </div>
      )}
      <p className="sweep-note">
        {cut ? (
          flat ? (
            '槽深从路径草图平面起算。'
          ) : (
            '中心偏移为 0 时，面上路径切出半圆槽。'
          )
        ) : (
          <>{ui(corners !== 0 ? '弯曲半径量到路径中心线。' : '')}{ui('手绘圆弧沿用草图半径，构造线不参与扫描。')}</>
        )}
      </p>
    </>
  )
}
