import { ui } from './i18n'
import { degrees, radialContact, radialHit, radialSize, radialSlots } from './radial'
import { ScanEye, Slice } from 'lucide-react'
import type { Feature, RibPattern } from './project'
import {
  crossesEdge,
  parallelContact,
  patternRib,
  ribMembers,
  ribSlots,
  ribRange,
  ribPitch,
  type FloorEdge,
  type RibReport,
} from './rib'
import type { PointerEvent } from 'react'
import { shellCorners, type ShellReport } from './shell'

const fmt = (n: number) => String(+n.toFixed(3))
type Props = {
  draft: Feature
  edit: (f: Feature) => void
  shell: ShellReport | undefined
  others: Feature[]
  posts: Feature[]
  edges: FloorEdge[]
  report?: RibReport
  section: boolean
  onSection: () => void
  onNormal: () => void
}

function Layout({
  shell,
  draft,
  others,
  edges,
  edit,
  slots,
  conflicts,
  toggle,
}: Pick<Props, 'draft' | 'others' | 'edges' | 'edit'> & {
  shell: ShellReport
  slots: ReturnType<typeof ribSlots>
  conflicts: Set<number>
  toggle: (i: number) => void
}) {
  const array = draft.ribPattern
  const [width, length] = shell.taper?.far ?? [shell.width, shell.length]
  const scale = Math.min(179 / width, 84 / length)
  const w = width * scale,
    d = length * scale,
    x = (212 - w) / 2,
    y = (102 - d) / 2
  const place = (e: PointerEvent<SVGSVGElement>) => {
    const ctm = e.currentTarget.getScreenCTM()
    if (!ctm) return
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse())
    const offset = +((draft.p.axis ? pt.x - 106 : 51 - pt.y) / scale).toFixed(1)
    edit({ ...draft, p: { ...draft.p, offset } })
  }
  function bar(f: Feature, index?: number, skipped = false) {
    const { offset, axis, thickness } = f.p
    if (!Number.isFinite(offset) || !(thickness > 0)) return null
    const t = Math.max(thickness * scale, 1.5),
      v = offset * scale
    const selected = index !== undefined
    const bad = selected && conflicts.has(index)
    const click = selected && array
    return (
      <rect
        key={f.id + '-' + (index ?? offset)}
        onClick={click ? () => toggle(index!) : undefined}
        style={{ cursor: click ? 'pointer' : undefined }}
        x={axis ? 106 + v - t / 2 : x}
        y={axis ? y : 51 - v - t / 2}
        width={axis ? t : w}
        height={axis ? d : t}
        fill={skipped ? '#e2e9f4' : bad ? '#ff8784' : selected ? '#ffa63d' : '#a2c8ff'}
        stroke={skipped ? '#8297b4' : bad ? '#da3030' : selected ? '#ad5c05' : '#5383be'}
        strokeDasharray={skipped ? '3 2' : undefined}
        strokeWidth="1"
      />
    )
  }
  return (
    <div className="wall-diagram">
      <svg
        viewBox="0 0 212 104"
        role="img"
        aria-label={ui('加强筋在内底面上的布置')}
        style={{
          cursor: array ? 'default' : draft.p.axis ? 'ew-resize' : 'ns-resize',
          touchAction: array ? 'pan-y' : 'none',
        }}
        onPointerDown={(e) => {
          if (array || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          place(e)
        }}
        onPointerMove={(e) => {
          if (!array && e.currentTarget.hasPointerCapture(e.pointerId)) place(e)
        }}
      >
        <title>{ui(array ? '点击筋或编号跳过，再次点击恢复' : '点击或拖动定位加强筋')}</title>
        <polygon
          points={shellCorners(width, length, shell.radii)
            .flatMap((corner, i) =>
              Array.from({ length: shell.radii[i] ? 13 : 1 }, (_, j) => {
                const [u, v] = corner(j / 12)
                return `${106 + u * scale},${51 - v * scale}`
              }),
            )
            .join(' ')}
          fill="#fff"
          stroke="#4174ae"
          strokeWidth="2"
        />
        <path d="M106 3V99M8 51H204" stroke="#97afce" strokeDasharray="4 3" />
        {others.map((f) => bar(f))}
        {slots.map((s) => bar(s.member, s.index, s.skipped))}
        {edges.map((edge, i) => (
          <path
            key={i}
            d={edge.segments
              .map(
                ([a, b, c, d]) =>
                  'M' +
                  (106 + a * scale) +
                  ' ' +
                  (51 - b * scale) +
                  'L' +
                  (106 + c * scale) +
                  ' ' +
                  (51 - d * scale),
              )
              .join('')}
            pointerEvents="none"
            stroke={slots.some((s) => !s.skipped && crossesEdge(edge, s.member)) ? '#da3030' : '#536d94'}
            strokeWidth={1.5}
            strokeLinecap="round"
            fill="none"
          />
        ))}
      </svg>
    </div>
  )
}
export function RibFields({
  draft,
  posts,
  edit,
  report,
  others,
  edges,
  shell,
  section,
  onSection,
  onNormal,
}: Props) {
  if (draft.kind === 'radialRib')
    return (
      <RadialFields {...{ draft, edit, report, others, posts, edges, shell, section, onSection, onNormal }} />
    )
  const set = (field: string, n: number) => edit({ ...draft, p: { ...draft.p, [field]: n } })
  const { offset, axis } = draft.p
  const a = draft.ribPattern
  const slots = shell ? ribSlots(draft, shell) : []
  const active = slots.filter((s) => !s.skipped)
  const peers = shell ? others.flatMap((f) => ribMembers(f, shell)) : []
  const conflicts = new Set<number>()
  if (shell && a) {
    const { minOffset, maxOffset } = ribRange(draft, shell)
    for (const { index, member } of active) {
      const z = member.p.offset
      if (
        z <= minOffset + 1e-6 ||
        z >= maxOffset - 1e-6 ||
        edges.some((edge) => crossesEdge(edge, member)) ||
        peers.some((f) => parallelContact(f, member)) ||
        active.some((s) => s.index !== index && parallelContact(s.member, member))
      )
        conflicts.add(index)
    }
  }
  const change = (patch: Partial<RibPattern>) => edit({ ...draft, ribPattern: { ...a!, ...patch } })
  const toggle = (i: number) => {
    if (!a) return
    const skip = a.skip.includes(i) ? a.skip.filter((n) => n !== i) : [...a.skip, i].sort((x, y) => x - y)
    if (skip.length < a.count) change({ skip })
  }
  const pitch = a && shell ? ribPitch(draft, shell) : 0
  const mode = (m: RibPattern['mode']) => {
    if (!a || m === a.mode) return
    const step = Number.isFinite(pitch) ? +pitch.toFixed(6) : 10
    edit({
      ...draft,
      p: { ...draft.p, offset: m === 'equal' ? 0 : draft.p.offset },
      ribPattern: { ...a, mode: m, step: m === 'equal' ? null : step },
    })
  }
  const input = (field: string, label: string) => (
    <label>
      {ui(label)}
      <span className="number">
        <input
          aria-label={ui(label)}
          type="number"
          step="any"
          required
          value={Number.isFinite(draft.p[field]) ? draft.p[field] : ''}
          onChange={(e) => set(field, e.target.valueAsNumber)}
        />
        mm
      </span>
    </label>
  )
  const half = Math.floor((shell?.taper?.far ?? [shell?.width ?? 0, shell?.length ?? 0])[1 - axis] * 5) / 10
  return (
    <div className={'shell-fields rib-fields' + (a ? ' patterned' : '')}>
      <div className="rib-mode-pair">
        <div className="finish-mode rib-count-mode">
          <button
            type="button"
            aria-pressed={!a}
            className={!a ? 'on' : ''}
            onClick={() => edit({ ...draft, ribPattern: undefined })}
          >
            {ui('单根')}
          </button>
          <button
            type="button"
            aria-pressed={!!a}
            className={a ? 'on' : ''}
            disabled={!shell}
            onClick={() => edit(patternRib(draft, shell!))}
          >
            {ui('等距阵列')}
          </button>
        </div>
        <div className="finish-mode" role="group" aria-label={ui('加强筋方向')}>
          {['横向', '纵向'].map((text, i) => (
            <button
              key={text}
              type="button"
              aria-pressed={axis === i}
              className={axis === i ? 'on' : ''}
              onClick={() => set('axis', i)}
            >
              {ui(text)}
            </button>
          ))}
        </div>
      </div>
      {ui(input('thickness', '筋厚'))}
      {ui(input('h', '筋高'))}
      {a && (
        <>
          <div className="finish-mode" role="group" aria-label={ui('阵列定位')}>
            {(['start', 'center', 'equal'] as const).map((m, i) => (
              <button
                key={m}
                type="button"
                aria-pressed={m === a.mode}
                className={a.mode === m ? 'on' : ''}
                onClick={() => mode(m)}
              >
                {ui(['首根定位', '居中分布', '自动均分'][i])}
              </button>
            ))}
          </div>
          <label>
            {ui('位置数')}
            <span className="number">
              <input
                type="number"
                aria-label={ui('位置数')}
                min="2"
                max="32"
                step="1"
                required
                value={Number.isFinite(a.count) ? a.count : ''}
                onChange={(e) => {
                  const count = e.target.valueAsNumber
                  change({
                    count,
                    skip:
                      Number.isInteger(count) && count >= 2 && count <= 32
                        ? a.skip.filter((i) => i <= count)
                        : a.skip,
                  })
                }}
              />
              {ui('个')}
            </span>
          </label>
          {a.mode !== 'equal' && (
            <label>
              {ui('中心间距')}
              <span className="number">
                <input
                  aria-label={ui('中心间距')}
                  type="number"
                  required
                  step="any"
                  value={Number.isFinite(a.step) ? a.step! : ''}
                  onChange={(e) => change({ step: e.target.valueAsNumber })}
                />
                mm
              </span>
            </label>
          )}
          {a.mode === 'equal' && Number.isFinite(pitch) && (
            <div className="rib-summary">
              {ui('间距 ')}{fmt(pitch)} mm<span>{ui('净宽 ')}{fmt(pitch - draft.p.thickness)} mm</span>
            </div>
          )}
        </>
      )}
      {ui(a?.mode !== 'equal' && input('offset', a?.mode === 'start' ? '首根偏移' : '中心偏移'))}
      {!a && (
        <div className="rib-slider">
          <input
            type="range"
            className="draft-range"
            aria-label={ui('调整加强筋位置')}
            min={-half}
            max={half}
            step="0.1"
            value={Number.isFinite(offset) ? offset : 0}
            onChange={(e) => set('offset', e.target.valueAsNumber)}
          />
          <button type="button" onClick={() => set('offset', 0)}>
            {ui('居中')}
          </button>
        </div>
      )}
      {shell && (
        <Layout
          draft={draft}
          shell={shell}
          others={peers}
          edges={edges}
          edit={edit}
          slots={slots}
          conflicts={conflicts}
          toggle={toggle}
        />
      )}
      {a && <SlotButtons a={a} slots={slots} conflicts={conflicts} toggle={toggle} change={change} />}
      <RibInspector
        report={report}
        section={section}
        onSection={onSection}
        onNormal={onNormal}
        pattern={!!a}
      />
      {!a && report && (
        <p className="sweep-note">
          {ui('拖动定位，')}{fmt(report.minOffset)}{ui(' < 偏移 < ')}{fmt(report.maxOffset)} mm
        </p>
      )}
    </div>
  )
}

function SlotButtons({
  a,
  slots,
  conflicts,
  toggle,
  change,
}: {
  a: { skip: number[] }
  slots: ReturnType<typeof ribSlots>
  conflicts: Set<number>
  toggle: (i: number) => void
  change: (patch: { skip: number[] }) => void
}) {
  const active = slots.filter((s) => !s.skipped)
  return (
    <>
      <div className="rib-summary">
        <span>
          {ui(conflicts.size ? conflicts.size + ' 处冲突' : '点击跳过 · 保留 ' + active.length + ' 根')}
        </span>
        {conflicts.size > 0 && conflicts.size < active.length && (
          <button
            type="button"
            onClick={() => change({ skip: [...a.skip, ...conflicts].sort((x, y) => x - y) })}
          >
            {ui('跳过冲突')}
          </button>
        )}
        <button type="button" disabled={!a.skip.length} onClick={() => change({ skip: [] })}>
          {ui('全部恢复')}
        </button>
      </div>
      <div className="rib-slots" role="group" aria-label={ui('跳过位置')}>
        {slots.map(({ index, member, skipped }) => (
          <button
            key={index}
            type="button"
            aria-label={ui('位置 ' + index)}
            title={
              ui('第 ' +
              index +
              ' 位 · ' +
              (member.kind === 'radialRib' ? fmt(member.p.azimuth) + '°' : fmt(member.p.offset) + ' mm') +
              ' · ' +
              (skipped ? '点击恢复' : conflicts.has(index) ? '干涉，点击跳过' : '点击跳过'))
            }
            aria-pressed={skipped}
            className={skipped ? 'skipped' : conflicts.has(index) ? 'conflict' : ''}
            disabled={!skipped && active.length === 1}
            onClick={() => toggle(index)}
          >
            {index}
          </button>
        ))}
      </div>
    </>
  )
}

function RibInspector({
  report,
  section,
  onSection,
  onNormal,
  pattern,
}: Pick<Props, 'report' | 'section' | 'onSection' | 'onNormal'> & { pattern: boolean }) {
  return (
    <div className="cut-inspector">
      <div className="shell-views">
        <button type="button" aria-pressed={section} onClick={onSection}>
          <Slice size={15} />
          {ui('沿筋剖视')}
        </button>
        <button type="button" onClick={onNormal}>
          <ScanEye size={15} />
          {ui('正视开口')}
        </button>
      </div>
      {report && (
        <>
          <div>
            {ui('筋底长度')}<b>{fmt(report.base)} mm</b>
          </div>
          <div>
            {ui('筋顶长度')}<b>{fmt(report.top)} mm</b>
          </div>
          <div>
            {ui('距开口')}<b>{fmt(report.clearance)} mm</b>
          </div>
          <div title={ui('交叉部分只计算一次')}>
            {ui(pattern ? '整组新增体积' : '新增体积')}
            <b>{fmt(report.added / 1000)} cm³</b>
          </div>
        </>
      )}
    </div>
  )
}
function RadialFields({
  draft,
  edit,
  shell,
  others,
  posts,
  edges,
  report,
  section,
  onSection,
  onNormal,
}: Props) {
  const a = draft.arcPattern
  const post = posts.find((p) => p.id === draft.postId)
  const slots = radialSlots(draft, post)
  const active = slots.filter((s) => !s.skipped)
  const peers = others.flatMap((f) =>
    radialSlots(
      f,
      posts.find((p) => p.id === f.postId),
    )
      .filter((s) => !s.skipped)
      .map((s) => s.member),
  )
  const conflicts = new Set<number>()
  if (shell)
    for (const { index, member } of active) {
      if (
        !radialSize(member, shell).fits ||
        edges.some((e) => radialHit(e, member)) ||
        peers.some((f) => radialContact(member, f, shell)) ||
        active.some((s) => s.index !== index && radialContact(member, s.member, shell))
      )
        conflicts.add(index)
    }
  const set = (k: string, n: number) => edit({ ...draft, p: { ...draft.p, [k]: n } })
  const change = (patch: Partial<NonNullable<Feature['arcPattern']>>) =>
    edit({ ...draft, arcPattern: { ...a!, ...patch } })
  const toggle = (i: number) => {
    if (!a) return
    const skip = a.skip.includes(i) ? a.skip.filter((n) => n !== i) : [...a.skip, i].sort((x, y) => x - y)
    if (skip.length < a.count) change({ skip })
  }
  const radius = (shell?.taper?.far[0] ?? shell?.width ?? 2) / 2
  const scale = 54 / radius
  const { azimuth } = draft.p
  const inner = post ? post.p.diameter / 2 : draft.p.inner
  const angle = (e: PointerEvent<SVGSVGElement>) => {
    const ctm = e.currentTarget.getScreenCTM()
    if (!ctm) return
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse())
    if (Math.hypot(pt.x - 62, 62 - pt.y) > 5)
      set('azimuth', degrees(Math.round((Math.atan2(62 - pt.y, pt.x - 62) * 180) / Math.PI)))
  }
  function web(f: Feature, i: number, skip = false, peer = false) {
    const { inner, azimuth, thickness } = f.p
    if (!Number.isFinite(inner + azimuth + thickness) || thickness <= 0 || inner < 0 || inner >= radius)
      return null
    const w = Math.max(1.4, thickness * scale)
    const bad = !peer && conflicts.has(i)
    return (
      <rect
        key={peer ? 'peer' + i : i}
        transform={'rotate(' + -azimuth + ' 62 62)'}
        x={62 + (f.postId ? 0 : inner * scale)}
        y={62 - w / 2}
        width={54 - (f.postId ? 0 : inner * scale)}
        height={w}
        fill={peer ? '#a2c8ff' : skip ? '#f4f7fb' : bad ? '#ff8784' : '#ffad42'}
        stroke={peer ? '#5383be' : skip ? '#8297b4' : bad ? '#d42c28' : '#ad5c05'}
        strokeDasharray={skip ? '3 2' : undefined}
      />
    )
  }
  const input = (label: string, k: string, n = draft.p[k], unit = 'mm') => (
    <label>
      {ui(label)}
      <span className="number">
        <input
          type="number"
          required
          aria-label={ui(label)}
          step={k === 'count' ? 1 : 'any'}
          value={Number.isFinite(n) ? n : ''}
          onChange={(e) => {
            const v = e.target.valueAsNumber
            if (k === 'count')
              change({
                count: v,
                skip: Number.isInteger(v) && v >= 2 && v <= 32 ? a!.skip.filter((i) => i <= v) : a!.skip,
              })
            else if (k === 'angle') change({ angle: v })
            else set(k, v)
          }}
        />
        {unit}
      </span>
    </label>
  )
  const pitch = a && slots.length ? a.angle / (a.angle === 360 ? a.count : a.count - 1) : 0
  return (
    <div className="shell-fields rib-fields patterned radial-fields">
      <div className="finish-mode">
        <button
          type="button"
          aria-pressed={!a}
          className={!a ? 'on' : ''}
          onClick={() => edit({ ...draft, arcPattern: undefined })}
        >
          {ui('单根')}
        </button>
        <button
          type="button"
          aria-pressed={!!a}
          className={a ? 'on' : ''}
          onClick={() => edit({ ...draft, arcPattern: a ?? { count: 6, angle: 360, skip: [] } })}
        >
          {ui('圆周阵列')}
        </button>
      </div>
      {posts.length > 0 && (
        <label className="rib-attachment">
          {ui('筋内端')}
          <select
            aria-label={ui('筋内端')}
            value={draft.postId ?? ''}
            onChange={(e) =>
              edit({
                ...draft,
                postId: e.target.value ? Number(e.target.value) : undefined,
                p: draft.p.inner > 0 ? draft.p : { ...draft.p, inner: +(radius * 0.4).toFixed(3) },
              })
            }
          >
            <option value="">{ui('手动半径')}</option>
            {posts.map((p) => (
              <option key={p.id} value={p.id}>
                {ui('连接 · ')}{ui(p.name)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="radial-values">
        {ui(input('筋厚', 'thickness'))}
        {ui(input('筋高', 'h'))}
        {post ? (
          <div className="post-depth">
            {ui('柱外半径')}<b>{fmt(inner)} mm</b>
          </div>
        ) : (
          input('内端半径', 'inner')
        )}
        {ui(input('起始角', 'azimuth', azimuth, '°'))}
        {ui(a && input('位置数', 'count', a.count, '个'))}
        {ui(a && input('角度范围', 'angle', a.angle, '°'))}
      </div>
      <div className="wall-diagram radial-diagram">
        <svg
          role="img"
          aria-label={ui('径向筋布置')}
          viewBox="0 0 124 124"
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            angle(e)
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) angle(e)
          }}
        >
          <title>{ui('拖动调整起始角')}</title>
          <circle cx="62" cy="62" r="54" fill="white" stroke="#4174ae" strokeWidth="1.7" />
          <path d="M6 62H118M62 6V118" stroke="#adc1dc" strokeDasharray="3 3" />
          {!post && Number.isFinite(inner) && inner > 0 && inner < radius && (
            <circle cx="62" cy="62" r={inner * scale} fill="#edf5ff" stroke="#7199d8" strokeDasharray="3 2" />
          )}
          {peers.map((m, i) => web(m, i, false, true))}
          {slots.map((s) => web(s.member, s.index, s.skipped))}
          {posts.map((p) => (
            <g key={p.id}>
              <circle
                cx="62"
                cy="62"
                r={(p.p.diameter * scale) / 2}
                fill={p === post ? '#b8d7ff' : '#e3edfc'}
                stroke="#3267b1"
                strokeWidth="1.4"
              />
              <circle cx="62" cy="62" r={(p.p.bore * scale) / 2} fill="white" stroke="#3267b1" />
            </g>
          ))}
          {edges.map((edge, i) => (
            <path
              key={'edge' + i}
              d={edge.segments
                .map(
                  ([a, b, c, d]) =>
                    'M' +
                    (62 + a * scale) +
                    ' ' +
                    (62 - b * scale) +
                    'L' +
                    (62 + c * scale) +
                    ' ' +
                    (62 - d * scale),
                )
                .join('')}
              stroke={active.some((s) => radialHit(edge, s.member)) ? '#da3030' : '#536d94'}
              fill="none"
              strokeWidth="1.5"
            />
          ))}
          {Number.isFinite(azimuth) && (
            <circle
              transform={'rotate(' + -azimuth + ' 62 62)'}
              cx="116"
              cy="62"
              r="4"
              fill="#1768ea"
              stroke="#fff"
              strokeWidth="1.5"
            />
          )}
        </svg>
        <div>
          {ui(posts.length ? '底径' : '内底直径')}
          <b>{fmt(radius * 2)} mm</b>
          {a && Number.isFinite(pitch) && (
            <>
              {ui('等分角')}<b>{fmt(pitch)}°</b>
            </>
          )}
          {post && (
            <>
              {ui('柱高')}<b>{fmt(post.p.h)} mm</b>
            </>
          )}
          <span>{ui('拖动调角度')}</span>
        </div>
      </div>
      {a && <SlotButtons a={a} slots={slots} conflicts={conflicts} toggle={toggle} change={change} />}
      <RibInspector
        report={report}
        section={section}
        onSection={onSection}
        onNormal={onNormal}
        pattern={!!a}
      />
    </div>
  )
}
