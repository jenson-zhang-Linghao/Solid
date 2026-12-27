import { ui } from './i18n'
import type { ShellReport } from './shell'
import { Slice, ScanEye } from 'lucide-react'
import { surfaceKey, faceName } from './topology'
import type { Feature, FaceRef } from './project'
import type { DraftReport } from './draft'

const fmt = (n: number) => String(+n.toFixed(3))
function Diagram({ report, top }: { report: DraftReport; top: boolean }) {
  const { neutral, end, height, circular } = report
  const scale = Math.min(172 / Math.max(neutral[0], end[0]), 68 / height)
  const w = (neutral[0] * scale) / 2,
    r = (end[0] * scale) / 2,
    h = height * scale
  const y = 58 + (top ? -h / 2 : h / 2),
    z = 116 - y
  const dim = (v: number) => (circular ? 'Ø ' : '') + fmt(v) + ' mm'
  return (
    <div className="wall-diagram draft-diagram">
      <svg viewBox="0 0 212 116" role="img" aria-label={ui('拔模中性面和末端面截面示意')}>
        <path
          d={`M${106 - w} ${y}L${106 - r} ${z}H${106 + r}L${106 + w} ${y}Z`}
          fill="#dcecff"
          stroke="#2864ad"
          strokeWidth="1.5"
        />
        <path
          d={`M${106 - w} ${y}V${z}M${106 + w} ${y}V${z}M106 22V94`}
          stroke="#7899bf"
          strokeDasharray="4 3"
          fill="none"
        />
        <path d={`M${106 - w} ${y}h${w * 2}`} stroke="#1367dc" strokeWidth="3" />
        <path d={`M${106 - r} ${z}h${r * 2}`} stroke="#e08b19" strokeWidth="3" />
        <g fontSize="11" textAnchor="middle" fontWeight="500">
          <text x="106" y={top ? 15 : 109} fill="#165dbb">
            {ui('中性面 · ')}{dim(neutral[0])}
          </text>
          <text x="106" y={top ? 109 : 15} fill="#a45d06">
            {ui('末端 · ')}{dim(end[0])}
          </text>
        </g>
      </svg>
    </div>
  )
}
type Props = {
  draft: Feature
  edit: (f: Feature) => void
  faces: { key: string; plane: number; face: FaceRef }[]
  section: boolean
  onSection: () => void
  onNormal: () => void
  report?: DraftReport
  shell?: ShellReport
}
export function DraftFields({ draft, edit, faces, report, section, onSection, onNormal, shell }: Props) {
  const { angle, plane } = draft.p
  const setAngle = (angle: number) => edit({ ...draft, p: { ...draft.p, angle } })
  const size = ([w, d]: number[]) => (report?.circular ? 'Ø ' + fmt(w) : fmt(w) + ' × ' + fmt(d)) + ' mm'
  const current = surfaceKey(draft.face!, plane)
  return (
    <div className="shell-fields draft-fields">
      <label>
        {ui('中性面')}
        <select
          aria-label={ui('中性面')}
          value={current}
          onChange={(e) => {
            const target = faces.find((s) => s.key === e.target.value)!
            edit({ ...draft, face: target.face, p: { ...draft.p, plane: target.plane } })
          }}
        >
          {!faces.some((s) => s.key === current) && (
            <option value={current} disabled>
              {ui('已失效')}
            </option>
          )}
          {faces.map((s) => (
            <option value={s.key} key={s.key}>
              {ui(faceName(s.plane, s.face.sign))}
            </option>
          ))}
        </select>
      </label>
      <div className="finish-mode" role="group" aria-label={ui('拔模方向')}>
        {[false, true].map((out) => {
          const active = !!draft.reverse === out
          return (
            <button
              type="button"
              key={String(out)}
              aria-pressed={active}
              className={active ? 'on' : ''}
              onClick={() => edit({ ...draft, reverse: out })}
            >
              {ui(out ? '向外扩张' : '向内收缩')}
            </button>
          )
        })}
      </div>
      <label>
        {ui('拔模角度')}
        <span className="number">
          <input
            type="number"
            aria-label={ui('拔模角度')}
            step="any"
            required
            value={Number.isFinite(angle) ? angle : ''}
            onChange={(e) => setAngle(e.target.valueAsNumber)}
          />
          °
        </span>
      </label>
      <input
        className="draft-range"
        type="range"
        min="0.1"
        max="89.9"
        step="0.1"
        aria-label={ui('调整拔模角度')}
        value={Number.isFinite(angle) ? angle : 0.1}
        onChange={(e) => setAngle(e.target.valueAsNumber)}
      />
      {report && <Diagram report={report} top={draft.face!.sign > 0} />}
      <div className="cut-inspector">
        <div className="shell-views">
          <button type="button" aria-pressed={section} onClick={onSection}>
            <Slice size={15} />
            {ui('中心剖视')}
          </button>
          <button type="button" onClick={onNormal}>
            <ScanEye size={15} />
            {ui('正视中性面')}
          </button>
        </div>
        {report && (
          <>
            <div>
              {ui('中性面尺寸')}<b>{size(report.neutral)}</b>
            </div>
            <div>
              {ui('末端尺寸')}<b>{size(report.end)}</b>
            </div>
            <div>
              {ui('拔模高度')}<b>{fmt(report.height)} mm</b>
            </div>
            <div>
              {ui('单侧偏移')}
              <b>
                {report.shift > 0 ? '+' : ''}
                {fmt(report.shift)} mm
              </b>
            </div>
            {shell?.taper && (
              <div className="draft-clearance">
                {ui('最小内腔')}
                <b>
                  {size(shell.width < shell.taper.far[0] ? [shell.width, shell.length] : shell.taper.far)}
                </b>
              </div>
            )}
            {!draft.reverse && (
              <div>
                {ui(shell?.taper ? '毛坯收缩极限' : '收缩极限')}
                <b>{ui('约 ')}{fmt(report.limit)}°</b>
              </div>
            )}
          </>
        )}
      </div>
      <div className="sweep-note">{ui('中性面尺寸固定，各侧壁角度相同。')}</div>
    </div>
  )
}
