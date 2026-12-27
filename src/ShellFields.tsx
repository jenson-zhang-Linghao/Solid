import { ui } from './i18n'
import { Slice, ScanEye, ArrowDownUp } from 'lucide-react'
import { useRef } from 'react'
import { surfaceKey, faceName } from './topology'
import { dependencies, type Feature, type FaceRef } from './project'
import type { ShellReport } from './shell'

const fmt = (n: number) => String(+n.toFixed(3))
type Props = {
  draft: Feature
  edit: (f: Feature) => void
  features: Feature[]
  faces: { key: string; name: string; face: FaceRef; plane: number }[]
  report?: ShellReport
  section: boolean
  onSection: () => void
  onNormal: () => void
}

function WallDiagram({ report, wall }: { report: ShellReport; wall: number }) {
  const { width, depth, bottom, taper } = report
  const mouth = width + 2 * (taper?.inset ?? wall)
  const base = taper?.outerFarWidth ?? mouth
  const scale = Math.min(166 / Math.max(mouth, base), 68 / (depth + bottom))
  const w = (width * scale) / 2,
    v = ((taper?.far[0] ?? width) * scale) / 2
  const outside = (mouth * scale) / 2,
    foot = (base * scale) / 2
  const x = 106 - w,
    y = 26 + (68 - (depth + bottom) * scale) / 2
  const b = bottom * scale,
    h = depth * scale
  const rim = (side: number) =>
    `M${106 + side * outside} ${y}H${106 + side * w}L${106 + side * v} ${y + h}H${106 + side * foot}Z`
  return (
    <div className="wall-diagram">
      <svg viewBox="0 0 212 118" role="img" aria-label={ui(bottom ? '抽壳纵剖面与壁厚' : '双端开口纵剖面')}>
        <defs>
          <pattern
            id="shellHatch"
            patternUnits="userSpaceOnUse"
            width="5"
            height="5"
            patternTransform="rotate(45)"
          >
            <rect width="5" height="5" fill="#bedaff" />
            <path d="M0 0V5" stroke="#568dd7" strokeWidth="1.5" />
          </pattern>
        </defs>
        <path d={`M${x} ${y}h${2 * w}L${106 + v} ${y + h}h${-2 * v}Z`} fill="#fff0d9" />
        <path
          d={
            bottom
              ? `M${106 - outside} ${y}H${x}L${106 - v} ${y + h}h${2 * v}L${106 + w} ${y}H${106 + outside}L${106 + foot} ${y + h + b}h${-2 * foot}Z`
              : rim(-1) + rim(1)
          }
          fill="url(#shellHatch)"
          stroke="#2263b3"
          strokeWidth="1.2"
        />
        <path
          d={`M${x} ${y}h${2 * w}` + (!bottom ? `M${106 - v} ${y + h}h${2 * v}` : '')}
          stroke="#e18a2c"
          strokeDasharray="4 3"
        />
        <path
          d={`M${x} ${y - 2}V20M${106 + w} ${y - 2}V20M${x} 22H${106 + w}`}
          stroke="#6c93c3"
          fill="none"
        />
        <g fontSize="11" fill="#285b99" textAnchor="middle">
          <text x="106" y="15">
            {report.circular ? 'Ø ' : ''}
            {fmt(width)} mm
          </text>
          <text x="106" y="112">
            {ui(bottom
              ? '底厚 ' + fmt(bottom) + ' mm'
              : taper
                ? (report.circular ? 'Ø ' : '') + fmt(taper.far[0]) + ' mm'
                : '两端贯通')}
          </text>
        </g>
        {bottom ? (
          <>
            <path d={`M106 99V${y + h + b / 2}`} stroke="#3873b8" />
            <circle cx={106} cy={y + h + b / 2} fill="#3873b8" r="2" />
          </>
        ) : (
          <ArrowDownUp x={96} y={y + h / 2 - 10} size={20} stroke="#ac601b" />
        )}
      </svg>
    </div>
  )
}

// Compare the same history with the floor present. Exclude features that
// the user suppressed separately, including their already inactive children.
function floorDependents(draft: Feature, features: Feature[]) {
  if (!draft.through) return []
  const single = dependencies(features.map((f) => (f.id === draft.id ? { ...f, through: false } : f)))
  const both = dependencies(features)
  return features.filter((f) => !single.disabled.has(f.id) && both.disabled.has(f.id))
}

export function ShellFields({ draft, edit, features, faces, report, section, onSection, onNormal }: Props) {
  const { wall, plane, bottom } = draft.p
  const key = surfaceKey(draft.face!, plane)
  const sizes = report ? [...new Set(report.radii.filter((r) => r > 0))].map(fmt) : []
  const independent = bottom !== undefined
  const tapered = features
    .slice(
      0,
      features.findIndex((s) => s.id === draft.id),
    )
    .some((s) => s.kind === 'draft' && !s.off)
  const wallLabel = tapered ? '法向壁厚' : '壁厚'
  const size = (w: number, d: number) => (report?.circular ? 'Ø ' + fmt(w) : fmt(w) + ' × ' + fmt(d)) + ' mm'
  const end = (sign: number) => faceName(plane, sign).slice(0, 1) + '端'
  const previous = useRef<number | undefined>(bottom)
  const affected = floorDependents(draft, features)
  const openings = draft.through
    ? faces.filter(
        (f) =>
          f.face.sign === draft.face!.sign &&
          faces.some((g) => g.plane === f.plane && g.face.sign !== f.face.sign),
      )
    : faces
  const mode = (through: boolean) => {
    const p = { ...draft.p }
    if (through && independent && !(bottom > 0 && bottom <= 1000)) delete p.bottom
    edit({ ...draft, through, p })
  }
  const input = (field: 'wall' | 'bottom', n: number) => (
    <span className="number">
      <input
        type="number"
        aria-label={ui(field === 'wall' ? wallLabel : '底厚')}
        required
        step="any"
        value={Number.isFinite(n) ? n : ''}
        onChange={(e) => edit({ ...draft, p: { ...draft.p, [field]: e.target.valueAsNumber } })}
      />
      mm
    </span>
  )
  return (
    <div className="shell-fields">
      <div className="finish-mode" role="group" aria-label={ui('开口方式')}>
        <button
          type="button"
          aria-pressed={!draft.through}
          className={!draft.through ? 'on' : ''}
          onClick={() => mode(false)}
        >
          {ui('单端开口')}
        </button>
        <button
          type="button"
          aria-pressed={!!draft.through}
          className={draft.through ? 'on' : ''}
          onClick={() => mode(true)}
        >
          {ui('双端开口')}
        </button>
      </div>
      <label>
        {ui(draft.through ? '开口方向' : '开口面')}
        <select
          aria-label={ui(draft.through ? '开口方向' : '开口面')}
          value={key}
          onChange={(e) => {
            const next = openings.find((s) => s.key === e.target.value)!
            edit({ ...draft, face: next.face, p: { ...draft.p, plane: next.plane } })
          }}
        >
          {!openings.some((f) => f.key === key) && (
            <option value={key} disabled>
              {ui('已失效')}
            </option>
          )}
          {openings.map((f) => (
            <option value={f.key} key={f.key} title={ui(f.name)}>
              {ui(draft.through ? ['前后贯通', '上下贯通', '左右贯通'][f.plane] : faceName(f.plane, f.face.sign))}
            </option>
          ))}
        </select>
      </label>
      <label>
        {ui(wallLabel)}
        {input('wall', wall)}
      </label>
      {!draft.through && (
        <div className="shell-bottom">
          <label>
            <input
              type="checkbox"
              checked={independent}
              onChange={(e) => {
                const p = { ...draft.p }
                if (e.target.checked) p.bottom = previous.current ?? (wall > 0 ? wall : 2)
                else {
                  if (bottom > 0 && bottom <= 1000) previous.current = bottom
                  delete p.bottom
                }
                edit({ ...draft, p })
              }}
            />
            {ui('独立底厚')}
          </label>
          {independent ? <label aria-label={ui('底厚')}>{input('bottom', bottom)}</label> : <span>{ui('跟随壁厚')}</span>}
        </div>
      )}
      {affected.length > 0 && (
        <details className="shell-affected">
          <summary>{ui('内底面移除，联动停用 ')}{affected.length}{ui(' 项')}</summary>
          {affected.map((f) => (
            <div key={f.id}>{ui(f.name)}</div>
          ))}
          <div>{ui('切回原开口可恢复，手动压缩状态不变。')}</div>
        </details>
      )}
      {report && <WallDiagram report={report} wall={wall} />}
      <div className="cut-inspector">
        <div className="shell-views">
          <button type="button" aria-pressed={section} onClick={onSection}>
            <Slice size={15} />
            {ui('中心剖视')}
          </button>
          <button type="button" onClick={onNormal}>
            <ScanEye size={15} />
            {ui('正视开口')}
          </button>
        </div>
        {report && (
          <>
            <div>
              {ui(report.taper
                ? (draft.through ? end(draft.face!.sign) : '开口') + (report.circular ? '内径' : '净尺寸')
                : report.circular
                  ? '内径'
                  : '内腔尺寸')}
              <b>{size(report.width, report.length)}</b>
            </div>
            {report.taper && (
              <>
                <div>
                  {ui(draft.through ? end(-draft.face!.sign) : '内底')}
                  {ui(report.circular ? '内径' : '净尺寸')}
                  <b>{size(...report.taper.far)}</b>
                </div>
                <div title={ui('同一截面内沿宽度或半径方向量取的单侧厚度')}>
                  {ui('截面单侧厚度')}<b>{fmt(report.taper.inset)} mm</b>
                </div>
                <div title={ui('按两端净尺寸和底厚计算，不含后续加工限制')}>
                  {ui('抽壳壁厚极限')}<b>{ui('约 ')}{fmt(report.taper.limit)} mm</b>
                </div>
              </>
            )}
            <div>
              {ui(draft.through ? '贯通长度' : '内腔深度')}
              <b>{fmt(report.depth)} mm</b>
            </div>
            {!!sizes.length && (
              <div>
                {ui('内圆角')}<b>R {sizes.join(' / ')} mm</b>
              </div>
            )}
            <div title={ui('仅计算抽壳特征，不含后续加工')}>
              {ui(draft.through ? '移除体积' : '内腔容积')}
              <b>{+(report.removed / 1000).toFixed(3)} cm³</b>
            </div>
          </>
        )}
      </div>
      <p className="sweep-note">
        {ui(report?.taper
          ? '拔模 ' + fmt(report.taper.angle) + '°，壁厚沿斜壁法线量取。'
          : draft.through
            ? '沿选定方向贯穿两端，保留外形与侧壁。'
            : independent
              ? '底厚从开口对面的外表面向内量取。'
              : '侧壁与底壁等厚。可在内底面草绘和打孔。')}
      </p>
    </div>
  )
}
