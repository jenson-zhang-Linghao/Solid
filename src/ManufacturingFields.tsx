import { ui } from './i18n'
import { useState } from 'react'
import type { UV, XYZ } from './advancedSpec'
import type { Shape } from './model'
import type { Feature } from './project'
import { isFlange, isSheet, isSheetCut, isSurface } from './manufacturingSpec'
import './manufacturing.css'

function Points<P extends UV | XYZ>({
  label,
  value,
  onChange,
  axes = 3,
}: {
  label: string
  value: P[]
  onChange: (points: P[]) => void
  axes?: 2 | 3
}) {
  const [text, setText] = useState(() => value.map((p) => p.join(', ')).join('\n'))
  return (
    <label className="manufacturing-field">
      {ui(label)}
      <textarea
        aria-label={ui(label)}
        rows={4}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          const rows = e.target.value
            .trim()
            .split(/\r?\n/)
            .filter((l) => l.trim())
            .map((l) =>
              l
                .trim()
                .split(/[,，\s]+/)
                .map(Number),
            )
          onChange(
            rows.every((row) => row.length === axes && row.every(Number.isFinite)) ? (rows as P[]) : [],
          )
        }}
      />
    </label>
  )
}

export function ManufacturingFields({
  draft,
  earlier,
  shape,
  edit,
}: {
  draft: Feature
  earlier: Feature[]
  shape?: Shape
  edit: (feature: Feature) => void
}) {
  const { p, kind } = draft
  const number = (key: string, label: string, step = 'any') => (
    <label className="manufacturing-field" key={key}>
      {ui(label)}
      <input
        type="number"
        aria-label={ui(label)}
        step={step}
        value={Number.isFinite(p[key]) ? p[key] : ''}
        onChange={(e) => edit({ ...draft, p: { ...p, [key]: e.target.valueAsNumber } })}
      />
    </label>
  )
  const select = (
    label: string,
    value: number,
    options: [number, string][],
    onChange: (n: number) => void,
  ) => (
    <label className="manufacturing-field">
      {ui(label)}
      <select aria-label={ui(label)} value={value} onChange={(e) => onChange(+e.target.value)}>
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {ui(name)}
          </option>
        ))}
      </select>
    </label>
  )
  const parameter = (key: string, label: string, options: [number, string][]) =>
    select(label, p[key], options, (value) => edit({ ...draft, p: { ...p, [key]: value } }))
  const inputs = earlier.filter((f) => isSurface(f.kind) && !f.off)
  const members = earlier.filter((f) => f.kind === 'weldMember' && !f.off)
  const report = shape?.surfaceReports?.[draft.id]
  const summary = report && (
    <p className="manufacturing-summary">
      {ui('面积 ')}{report.area.toFixed(2)} mm² ·
      {ui(report.freeEdges ? ' 自由边总长 ' + report.perimeter.toFixed(2) + ' mm' : ' 边界闭合')}
    </p>
  )

  if (kind === 'surfacePatch') {
    const boundary = draft.boundary!
    return (
      <>
        <Points
          label={ui('边界角点 XYZ（mm）')}
          value={boundary.corners}
          onChange={(corners) => edit({ ...draft, boundary: { ...boundary, corners } })}
        />
        <small>{ui('沿曲面边界依次输入四个角点，每行一个 XYZ 坐标。')}</small>
        <label className="manufacturing-check">
          <input
            type="checkbox"
            checked={!!boundary.mids}
            onChange={(e) =>
              edit({
                ...draft,
                boundary: {
                  ...boundary,
                  mids: e.target.checked
                    ? boundary.corners.map((a, i) => {
                        const b = boundary.corners[(i + 1) % 4]
                        return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
                      })
                    : undefined,
                },
              })
            }
          />
          {ui('指定曲线边中点')}
        </label>
        {boundary.mids && (
          <Points
            label={ui('边界中点 XYZ（mm）')}
            value={boundary.mids}
            onChange={(mids) => edit({ ...draft, boundary: { ...boundary, mids } })}
          />
        )}
        {ui(summary)}
      </>
    )
  }
  if (kind === 'surfaceTrim' || kind === 'surfaceThicken')
    return (
      <>
        {ui(select(
          '输入曲面',
          draft.surfaces![0],
          inputs.map((f) => [f.id, f.name]),
          (id) => edit({ ...draft, surfaces: [id] }),
        ))}
        {kind === 'surfaceTrim' ? (
          <>
            {ui(select(
              '修剪基准',
              draft.surfacePlane ?? 0,
              [
                [0, '坐标平面'],
                ...earlier
                  .filter((f) => f.kind === 'plane' && !f.off)
                  .map((f) => [f.id, f.name] as [number, string]),
              ],
              (id) => edit({ ...draft, surfacePlane: id || undefined, p: { ...p, offset: 0 } }),
            ))}
            {ui(!draft.surfacePlane &&
              parameter('axis', '修剪平面法向', [
                [0, 'X'],
                [1, 'Y'],
                [2, 'Z'],
              ]))}
            {ui(number('offset', draft.surfacePlane ? '相对基准面偏移（mm）' : '修剪平面位置（mm）'))}
            {ui(parameter('keepSide', '保留方向', [
              [1, '坐标大于平面位置'],
              [2, '坐标小于平面位置'],
            ]))}
          </>
        ) : (
          <>
            {ui(number('thickness', '加厚量（mm）'))}
            {ui(parameter('side', '加厚方向', [
              [1, '沿法向'],
              [2, '反法向'],
              [3, '双侧均分'],
            ]))}
          </>
        )}
        {ui(summary)}
      </>
    )
  if (kind === 'surfaceSew')
    return (
      <>
        <div className="manufacturing-inputs" aria-label={ui('缝合曲面来源')}>
          {inputs.map((f) => (
            <label className="manufacturing-check" key={f.id}>
              <input
                type="checkbox"
                checked={draft.surfaces!.includes(f.id)}
                onChange={(e) =>
                  edit({
                    ...draft,
                    surfaces: e.target.checked
                      ? [...draft.surfaces!, f.id]
                      : draft.surfaces!.filter((id) => id !== f.id),
                  })
                }
              />
              {ui(f.name)}
            </label>
          ))}
        </div>
        {ui(number('tolerance', '缝合公差（mm）'))}
        {ui(summary)}
      </>
    )
  if (kind === 'sheetBase')
    return (
      <>
        {ui(number('w', '板宽（mm）'))}
        {ui(number('d', '基体直段长度（mm）'))}
        {ui(number('thickness', '板厚（mm）'))}
        {ui(number('kFactor', 'K 因子'))}
      </>
    )
  if (kind === 'sheetBend')
    return (
      <>
        {ui(select(
          '前一法兰',
          draft.sheetParent!,
          earlier.filter((f) => isSheet(f.kind) && !f.off).map((f) => [f.id, f.name]),
          (sheetParent) => edit({ ...draft, sheetParent }),
        ))}
        {ui(number('length', '折弯后直段长度（mm）'))}
        {ui(number('bendRadius', '内弯半径（mm）'))}
        {ui(number('bendAngle', '折弯角（°）'))}
        <small>{ui('折弯跨整个板宽。角度的正负表示折弯方向。')}</small>
        {shape?.sheetPatterns?.[draft.id] && (
          <p className="manufacturing-summary">{ui('展开长 ')}{shape.sheetPatterns[draft.id].length.toFixed(3)} mm</p>
        )}
      </>
    )
  if (isSheetCut(kind)) {
    const pattern = shape?.sheetPatterns?.[draft.sheetParent!]
    const chain = new Set<number>()
    let current = earlier.find((f) => f.id === draft.sheetParent)
    while (current && !chain.has(current.id)) {
      chain.add(current.id)
      const parent = current.sheetParent
      current = earlier.find((f) => f.id === parent)
    }
    const flanges = earlier.filter((f) => isFlange(f.kind) && chain.has(f.id))
    return (
      <>
        {ui(select(
          kind === 'sheetHole' ? '孔所在直法兰' : '切口所在直法兰',
          draft.sheetFlange!,
          flanges.map((f) => [f.id, f.name]),
          (sheetFlange) => edit({ ...draft, sheetFlange }),
        ))}
        {ui(number('x', '距直段起点（mm）'))}
        {ui(number('y', '距板宽中心（mm）'))}
        {ui(kind === 'sheetHole' && number('diameter', '圆孔直径（mm）'))}
        {kind === 'sheetSlot' && (
          <>
            {ui(number('length', '长圆孔总长（mm）'))}
            {ui(number('diameter', '长圆孔宽度（mm）'))}
            {ui(number('clock', '长圆孔转角（°）'))}
          </>
        )}
        {kind === 'sheetCut' && (
          <>
            <Points
              label={ui('切口顶点 XY（mm）')}
              value={draft.sheetContour!}
              axes={2}
              onChange={(sheetContour) => edit({ ...draft, sheetContour })}
            />
            <small>{ui('坐标相对切口原点，依次输入各顶点，末点自动连接首点。')}</small>
          </>
        )}
        {pattern && <small>{ui('板宽 ')}{pattern.width}{ui(' mm，切口沿所选法兰法向贯穿。')}</small>}
      </>
    )
  }
  if (kind === 'weldMember') {
    const path = draft.memberPath!
    const choices = earlier.flatMap((f) =>
      (f.sketch?.curves ?? [])
        .filter((c) => c.type === 'line')
        .map((c) => ({
          key: f.id + '/' + c.id,
          sketch: f.id,
          curve: c.id,
          label: f.name + ' · 直线 ' + c.id,
        })),
    )
    return (
      <>
        {ui(parameter('profile', '型材截面', [
          [1, '矩形管'],
          [2, '圆管'],
          [3, '矩形实心'],
        ]))}
        {ui(number('w', p.profile === 2 ? '外径（mm）' : '截面宽（mm）'))}
        {ui(p.profile !== 2 && number('d', '截面高（mm）'))}
        {ui(p.profile !== 3 && number('wall', '管壁厚度（mm）'))}
        {ui(number('clock', '截面转角（°）'))}
        <label className="manufacturing-field">
          {ui('骨架来源')}
          <select
            aria-label={ui('骨架来源')}
            value={path.line ? path.line.sketch + '/' + path.line.curve : ''}
            onChange={(e) => {
              const item = choices.find((c) => c.key === e.target.value)
              edit({
                ...draft,
                memberPath: { ...path, line: item ? { sketch: item.sketch, curve: item.curve } : undefined },
              })
            }}
          >
            <option value="">{ui('输入空间直线')}</option>
            {choices.map((c) => (
              <option key={c.key} value={c.key}>
                {ui(c.label)}
              </option>
            ))}
          </select>
        </label>
        {!path.line && (
          <Points
            label={ui('骨架端点 XYZ（mm）')}
            value={path.points}
            onChange={(points) => edit({ ...draft, memberPath: { ...path, points: points as [XYZ, XYZ] } })}
          />
        )}
      </>
    )
  }
  if (kind === 'weldTrim') {
    const end = draft.endTrim!
    const others = members.filter((f) => f.id !== end.member)
    return (
      <>
        {ui(select(
          '待裁切型材',
          end.member,
          members.map((f) => [f.id, f.name]),
          (member) =>
            edit({
              ...draft,
              endTrim: {
                ...end,
                member,
                other: end.other === member ? members.find((f) => f.id !== member)?.id : end.other,
              },
            }),
        ))}
        {ui(select(
          '裁切方法',
          end.other === undefined ? 1 : 2,
          [[1, '单端修短'], ...(others.length ? [[2, '公共端点斜接'] as [number, string]] : [])],
          (mode) =>
            edit({
              ...draft,
              p: { length: mode === 1 ? 5 : 0 },
              endTrim:
                mode === 1 ? { member: end.member, end: 'end' } : { member: end.member, other: others[0].id },
            }),
        ))}
        {end.other === undefined ? (
          <>
            {ui(select(
              '修短端',
              end.end === 'start' ? 1 : 2,
              [
                [1, '起端'],
                [2, '末端'],
              ],
              (value) => edit({ ...draft, endTrim: { ...end, end: value === 1 ? 'start' : 'end' } }),
            ))}
            {ui(number('length', '修短长度（mm）'))}
          </>
        ) : (
          select(
            '配对型材',
            end.other,
            others.map((f) => [f.id, f.name]),
            (other) => edit({ ...draft, endTrim: { ...end, other } }),
          )
        )}
      </>
    )
  }
  return null
}
