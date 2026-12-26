import { useState } from 'react'
import type { Feature } from './project'
import type { EndCondition, UV, XYZ } from './advancedSpec'

function Coordinates<T extends number[]>({
  name,
  dimensions,
  value,
  onChange,
}: {
  name: string
  dimensions: number
  value: T[]
  onChange: (pts: T[]) => void
}) {
  const [text, setText] = useState(() => value.map((p) => p.join(', ')).join('\n'))
  return (
    <label className="advanced-coordinates">
      {name}
      <textarea
        aria-label={name}
        value={text}
        rows={4}
        onChange={(e) => {
          setText(e.target.value)
          const rows = e.target.value
            .trim()
            .split(/\n+/)
            .filter((line) => line.trim())
            .map((line) =>
              line
                .trim()
                .split(/[,，\s]+/)
                .map(Number),
            )
          onChange(
            rows.every((row) => row.length === dimensions && row.every(Number.isFinite)) ? (rows as T[]) : [],
          )
        }}
      />
    </label>
  )
}

export function AdvancedFields({
  draft,
  edit,
  earlier,
}: {
  draft: Feature
  edit: (f: Feature) => void
  earlier: Feature[]
}) {
  const sketches = earlier.filter((f) => f.sketch && !f.off)
  const number = (name: string, value: number, change: (n: number) => void, min?: number, max?: number) => (
    <label key={name}>
      {name}
      <input
        type="number"
        aria-label={name}
        value={Number.isNaN(value) ? '' : value}
        step="any"
        min={min}
        max={max}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  )
  if (draft.kind === 'edgeRound' && draft.edges?.every((e) => e.b && !e.hole))
    return (
      <>
        <label className="advanced-check">
          <input
            type="checkbox"
            checked={draft.endRadius !== undefined}
            onChange={(e) => edit({ ...draft, endRadius: e.target.checked ? draft.p.r : undefined })}
          />
          沿边改变半径
        </label>
        {draft.endRadius !== undefined &&
          number('末端圆角半径（mm）', draft.endRadius, (endRadius) => edit({ ...draft, endRadius }), 0.01)}
      </>
    )
  if (draft.kind === 'edgeRound' && draft.edges?.length === 1 && !draft.edges[0].b && !draft.edges[0].arc)
    return (
      <>
        <label className="advanced-check">
          <input
            type="checkbox"
            checked={draft.circlePeakRadius !== undefined}
            onChange={(e) => edit({ ...draft, circlePeakRadius: e.target.checked ? draft.p.r : undefined })}
          />
          周向变半径
        </label>
        {draft.circlePeakRadius !== undefined &&
          number(
            '圆周对侧半径（mm）',
            draft.circlePeakRadius,
            (circlePeakRadius) => edit({ ...draft, circlePeakRadius }),
            0.01,
          )}
      </>
    )
  if (draft.kind === 'draft') {
    const sides = draft.sideDraft
    return (
      <>
        <label className="advanced-check">
          <input
            type="checkbox"
            checked={!!sides}
            onChange={(e) =>
              edit({
                ...draft,
                sideDraft: e.target.checked
                  ? { angles: [draft.p.angle, draft.p.angle, draft.p.angle, draft.p.angle], neutral: 0 }
                  : undefined,
              })
            }
          />
          逐面与分型面拔模
        </label>
        {sides && (
          <>
            <label className="advanced-check">
              <input
                type="checkbox"
                checked={sides.split === true}
                onChange={(e) =>
                  edit({
                    ...draft,
                    sideDraft: {
                      ...sides,
                      split: e.target.checked ? true : undefined,
                      neutral:
                        e.target.checked && (sides.neutral === 0 || sides.neutral === 1)
                          ? 0.5
                          : sides.neutral,
                    },
                  })
                }
              />
              沿分型面向两端拔模
            </label>
            {number(
              '分型面比例',
              sides.neutral,
              (neutral) => edit({ ...draft, sideDraft: { ...sides, neutral } }),
              0,
              1,
            )}
            <small>
              {sides.split
                ? '正角度从分型面向两端收缩。'
                : '从参考端量起，0.5 为中间平面。正角度沿远离参考端的方向收缩。'}
            </small>
            {['U−', 'U+', 'V−', 'V+'].map((side, i) =>
              number(
                side + ' 拔模角（°）',
                sides.angles[i],
                (angle) => {
                  const angles = sides.angles.slice() as typeof sides.angles
                  angles[i] = angle
                  edit({ ...draft, sideDraft: { ...sides, angles } })
                },
                -74,
                74,
              ),
            )}
          </>
        )}
      </>
    )
  }
  if (draft.kind === 'shell') {
    const sides = draft.sideShell
    return (
      <>
        <label className="advanced-check">
          <input
            type="checkbox"
            checked={!!sides}
            onChange={(e) =>
              edit({
                ...draft,
                sideShell: e.target.checked
                  ? { walls: [draft.p.wall, draft.p.wall, draft.p.wall, draft.p.wall], openings: [] }
                  : undefined,
              })
            }
          />
          独立侧壁厚度与相邻开口
        </label>
        {sides &&
          ['U−', 'U+', 'V−', 'V+'].map((side, i) => (
            <div className="advanced-row" key={side}>
              {number(
                side + ' 壁厚（mm）',
                sides.walls[i],
                (n) => {
                  const walls = sides.walls.slice() as typeof sides.walls
                  walls[i] = n
                  edit({ ...draft, sideShell: { ...sides, walls } })
                },
                0.01,
              )}
              <label className="advanced-check">
                <input
                  type="checkbox"
                  checked={sides.openings.includes(i)}
                  onChange={(e) =>
                    edit({
                      ...draft,
                      sideShell: {
                        ...sides,
                        openings: e.target.checked
                          ? [...sides.openings, i]
                          : sides.openings.filter((v) => v !== i),
                      },
                    })
                  }
                />
                打开 {side} 侧
              </label>
            </div>
          ))}
      </>
    )
  }
  if (draft.kind === 'mountPost')
    return number(
      '柱根圆角（mm）',
      draft.rootRadius ?? 0,
      (rootRadius) => edit({ ...draft, rootRadius: rootRadius || undefined }),
      0,
    )
  if (draft.kind === 'spaceSweep' && draft.spaceSweep) {
    const spec = draft.spaceSweep
    return (
      <>
        <label>
          <input type="checkbox" aria-label="沿空间路径切除" checked={!!spec.cut}
            onChange={(e) => edit({ ...draft, newBody: undefined, spaceSweep: { ...spec, cut: e.target.checked || undefined } })} />
          沿空间路径切除
        </label>
        <label>
          空间路径方式
          <select
            aria-label="空间路径方式"
            value={spec.curve ?? ''}
            onChange={(e) =>
              edit({
                ...draft,
                spaceSweep: { ...spec, curve: e.target.value === 'spline' ? 'spline' : undefined },
              })
            }
          >
            <option value="">圆角折线</option>
            <option value="spline">插值样条</option>
          </select>
        </label>
        <Coordinates<XYZ>
          name="路径点 XYZ（mm）"
          dimensions={3}
          value={spec.path}
          onChange={(path) => edit({ ...draft, spaceSweep: { ...spec, path } })}
        />
        <label>
          截面形状
          <select
            aria-label="扫描截面"
            value={spec.sketch ?? 0}
            onChange={(e) =>
              edit({
                ...draft,
                spaceSweep: {
                  ...spec,
                  sketch: +e.target.value || undefined,
                  wall: e.target.value === '0' ? spec.wall : undefined,
                },
              })
            }
          >
            <option value={0}>圆形截面</option>
            {sketches.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {!spec.sketch &&
          number(
            '管壁厚度（mm，0 为实心）',
            spec.wall ?? 0,
            (wall) => edit({ ...draft, spaceSweep: { ...spec, wall: wall === 0 ? undefined : wall } }),
            0,
          )}
        {spec.sketch && <small>草图可包含一个闭合外轮廓和最多四个互不接触的内环。</small>}
      </>
    )
  }
  if (draft.kind === 'guidedLoft' && draft.guidedLoft) {
    const spec = draft.guidedLoft
    return (
      <>
        {spec.sections.map((id, i) => (
          <div className="advanced-row" key={i}>
            <label>
              截面 {i + 1}
              <select
                aria-label={'截面 ' + (i + 1)}
                value={id}
                onChange={(e) =>
                  edit({
                    ...draft,
                    guidedLoft: {
                      ...spec,
                      sections: spec.sections.map((s, j) => (i === j ? +e.target.value : s)),
                    },
                  })
                }
              >
                {sketches.map((s) => (
                  <option key={s.id} value={s.id} disabled={s.id !== id && spec.sections.includes(s.id)}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={spec.sections.length <= 2}
              aria-label={'移除截面 ' + (i + 1)}
              onClick={() =>
                edit({ ...draft, guidedLoft: { ...spec, sections: spec.sections.filter((_, j) => j !== i) } })
              }
            >
              移除
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={sketches.length <= spec.sections.length || spec.sections.length >= 8}
          onClick={() =>
            edit({
              ...draft,
              guidedLoft: {
                ...spec,
                sections: [...spec.sections, sketches.find((s) => !spec.sections.includes(s.id))!.id],
              },
            })
          }
        >
          添加截面
        </button>
        {(['start', 'end'] as const).map((end) => (
          <label key={end}>
            {end === 'start' ? '起点' : '终点'}条件
            <select
              value={spec[end]}
              onChange={(e) =>
                edit({ ...draft, guidedLoft: { ...spec, [end]: +e.target.value as EndCondition } })
              }
            >
              <option value={0}>自然过渡</option>
              <option value={1}>沿截面法向相切</option>
              <option value={2}>沿截面法向零曲率</option>
            </select>
          </label>
        ))}
        <label className="advanced-check">
          <input
            type="checkbox"
            checked={spec.guide !== undefined}
            onChange={(e) =>
              edit({
                ...draft,
                guidedLoft: {
                  ...spec,
                  guide: e.target.checked ? [] : undefined,
                  secondGuide: e.target.checked ? spec.secondGuide : undefined,
                },
              })
            }
          />
          指定引导线
        </label>
        {spec.guide !== undefined && (
          <Coordinates<XYZ>
            name="引导线点 XYZ（mm）"
            dimensions={3}
            value={spec.guide}
            onChange={(guide) => edit({ ...draft, guidedLoft: { ...spec, guide } })}
          />
        )}
        {spec.guide !== undefined && (
          <label className="advanced-check">
            <input
              type="checkbox"
              checked={!!spec.secondGuide}
              onChange={(e) =>
                edit({ ...draft, guidedLoft: { ...spec, secondGuide: e.target.checked ? [] : undefined } })
              }
            />
            指定第二引导线
          </label>
        )}
        {spec.secondGuide && (
          <Coordinates<XYZ>
            name="第二引导线点 XYZ（mm）"
            dimensions={3}
            value={spec.secondGuide}
            onChange={(secondGuide) => edit({ ...draft, guidedLoft: { ...spec, secondGuide } })}
          />
        )}
      </>
    )
  }
  if (draft.kind === 'pathRib' && draft.ribPath) {
    const spec = draft.ribPath
    const posts = earlier.filter((s) => s.kind === 'mountPost' && s.baseId === draft.baseId && !s.off)
    const post = posts.find((s) => s.id === draft.postId)
    return (
      <>
        <label>
          所属抽壳
          <select
            value={draft.baseId}
            onChange={(e) =>
              edit({
                ...draft,
                baseId: +e.target.value,
                postId: undefined,
                ribPath: { ...spec, member: undefined },
              })
            }
          >
            {earlier
              .filter((s) => s.kind === 'shell' && !s.off && !s.through)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          加强筋路径方式
          <select
            aria-label="加强筋路径方式"
            value={spec.curve ?? ''}
            onChange={(e) =>
              edit({
                ...draft,
                ribPath: { ...spec, curve: e.target.value === 'spline' ? 'spline' : undefined },
              })
            }
          >
            <option value="">折线</option>
            <option value="spline">插值样条</option>
          </select>
        </label>
        <Coordinates<UV>
          name="相对内底中心的路径点 UV（mm）"
          dimensions={2}
          value={spec.path}
          onChange={(path) => edit({ ...draft, ribPath: { ...spec, path } })}
        />
        <label>
          连接安装柱
          <select
            aria-label="连接安装柱"
            value={draft.postId ?? 0}
            onChange={(e) =>
              edit({
                ...draft,
                postId: +e.target.value || undefined,
                ribPath: { ...spec, member: undefined },
              })
            }
          >
            <option value={0}>无</option>
            {posts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {post?.p.layout === 4 && (
          <label>
            柱位置
            <select
              value={spec.member ?? 0}
              onChange={(e) => edit({ ...draft, ribPath: { ...spec, member: +e.target.value } })}
            >
              {[0, 1, 2, 3].map((n) => (
                <option key={n} value={n}>
                  柱 {n + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        {number('筋根圆角（mm）', spec.root, (root) => edit({ ...draft, ribPath: { ...spec, root } }), 0)}
      </>
    )
  }
  return null
}
