import { ui } from './i18n'
import { canCopy, type FaceRef, type Feature } from './project'
import type { BodyRange, Extrusion, Pattern } from './solidFeatures'
import { surfaceKey } from './topology'
import { useState } from 'react'
import { Eye, EyeOff, Pencil } from 'lucide-react'

type Props = { draft: Feature; edit: (f: Feature) => void }
type Surface = { key: string; face: FaceRef; plane: number; name: string }

export function ExtrusionFields({
  draft,
  edit,
  faces,
  planes,
}: Props & { faces: Surface[]; planes: Feature[] }) {
  const end = draft.extrusion
  const kind = draft.through ? 'all' : (end?.kind ?? 'depth')
  function mode(value: string) {
    const first = faces[0]
    let extrusion: Extrusion | undefined
    if (value === 'twoSides') extrusion = { kind: value, back: draft.p.h }
    if (value === 'next') extrusion = { kind: value }
    if (value === 'face' && first) extrusion = { kind: value, face: first.face, plane: first.plane }
    if (value === 'datum' && planes[0]) extrusion = { kind: value, id: planes[0].id }
    edit({ ...draft, through: value === 'all' || undefined, extrusion })
  }
  return (
    <>
      <label>
        {ui('终止条件')}
        <select value={kind} onChange={(e) => mode(e.target.value)}>
          <option value="depth">{ui('给定深度')}</option>
          {draft.kind === 'profileCut' && <option value="all">{ui('贯穿全部')}</option>}
          <option value="twoSides">{ui('两侧独立深度')}</option>
          <option value="next">{ui('到下一面')}</option>
          <option value="face" disabled={!faces.length}>
            {ui('到指定面')}
          </option>
          <option value="datum" disabled={!planes.length}>
            {ui('到指定基准面')}
          </option>
        </select>
      </label>
      {end?.kind === 'twoSides' && (
        <label>
          {ui('反侧深度')}
          <span className="number">
            <input
              type="number"
              min="0.001"
              step="any"
              required
              aria-label={ui('反侧深度')}
              value={Number.isNaN(end.back) ? '' : end.back}
              onChange={(e) => edit({ ...draft, extrusion: { ...end, back: e.target.valueAsNumber } })}
            />{' '}
            mm
          </span>
        </label>
      )}
      {end?.kind === 'face' && (
        <label>
          {ui('终止面')}
          <select
            aria-label={ui('终止面')}
            value={surfaceKey(end.face, end.plane)}
            onChange={(e) => {
              const surface = faces.find((f) => f.key === e.target.value)
              if (surface)
                edit({ ...draft, extrusion: { kind: 'face', face: surface.face, plane: surface.plane } })
            }}
          >
            {!faces.some((f) => f.key === surfaceKey(end.face, end.plane)) && (
              <option value={surfaceKey(end.face, end.plane)} disabled>
                {ui('此面不可用，请重选')}
              </option>
            )}
            {faces.map((f) => (
              <option key={f.key} value={f.key}>
                {ui(f.name)}
              </option>
            ))}
          </select>
        </label>
      )}
      {end?.kind === 'datum' && (
        <label>
          {ui('终止基准面')}
          <select
            value={end.id}
            aria-label={ui('终止基准面')}
            onChange={(e) => edit({ ...draft, extrusion: { ...end, id: Number(e.target.value) } })}
          >
            {planes.map((p) => (
              <option key={p.id} value={p.id}>
                {ui(p.name)}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}

export function PatternFields({
  draft,
  edit,
  earlier,
  disabled,
}: Props & { earlier: Feature[]; disabled: Set<number> }) {
  const sources = earlier.filter(canCopy)
  const pattern = draft.pattern
  const update = (input: Partial<Pattern>) => {
    if (pattern) edit({ ...draft, pattern: { ...pattern, ...input } })
  }
  const n = draft.kind === 'mirror' ? 2 : draft.p.count * (pattern?.second?.count ?? 1)
  const guides = earlier.flatMap((f) =>
    (f.sketch?.curves ?? [])
      .filter((c) => c.type === 'line' && c.construction)
      .map((c) => ({ sketch: f.id, line: c.id, name: f.name + ' · 构造线 ' + c.id })),
  )
  const planes = earlier.filter((f) => f.kind === 'plane')
  return (
    <>
      <label>
        {ui('高级阵列与镜像')}
        <input
          aria-label={ui('高级阵列与镜像')}
          type="checkbox"
          checked={!!pattern}
          onChange={(e) => {
            if (e.target.checked) {
              const first = draft.sourceId ?? sources.find((f) => !disabled.has(f.id))?.id
              if (first)
                edit({ ...draft, sourceId: undefined, needsSource: undefined, pattern: { sources: [first] } })
            } else
              edit({ ...draft, pattern: undefined, sourceId: pattern?.sources[0], needsSource: undefined })
          }}
        />
      </label>
      {!pattern ? (
        <label>
          {ui('源特征')}
          <select
            value={draft.sourceId ?? ''}
            onChange={(e) => edit({ ...draft, sourceId: Number(e.target.value), needsSource: undefined })}
          >
            <option disabled value="">
              {ui('请选择源特征')}
            </option>
            {sources.map((f) => (
              <option key={f.id} value={f.id} disabled={disabled.has(f.id)}>
                {ui(f.name)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <h4>{ui('源特征')}</h4>
          <div className="solid-checks">
            {sources.map((f) => (
              <label key={f.id}>
                <input
                  type="checkbox"
                  checked={pattern.sources.includes(f.id)}
                  disabled={
                    disabled.has(f.id) || (pattern.sources.length === 1 && pattern.sources[0] === f.id)
                  }
                  onChange={(e) =>
                    update({
                      sources: e.target.checked
                        ? [...pattern.sources, f.id]
                        : pattern.sources.filter((id) => id !== f.id),
                    })
                  }
                />
                {ui(f.name)}
              </label>
            ))}
          </div>
          {draft.kind === 'mirror' ? (
            <label>
              {ui('镜像基准面')}
              <select
                value={pattern.plane ?? ''}
                onChange={(e) => update({ plane: e.target.value ? Number(e.target.value) : undefined })}
              >
                <option value="">{ui('使用坐标方向与偏移')}</option>
                {planes.map((f) => (
                  <option key={f.id} value={f.id} disabled={disabled.has(f.id)}>
                    {ui(f.name)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              {ui('自选方向')}
              <select
                aria-label={ui('自选方向')}
                value={pattern.guide ? pattern.guide.sketch + '/' + pattern.guide.line : ''}
                onChange={(e) => {
                  const ref = guides.find((g) => g.sketch + '/' + g.line === e.target.value)
                  update({ guide: ref ? { sketch: ref.sketch, line: ref.line } : undefined })
                }}
              >
                <option value="">{ui('使用坐标方向')}</option>
                {guides.map((g) => (
                  <option
                    key={g.sketch + '/' + g.line}
                    value={g.sketch + '/' + g.line}
                    disabled={disabled.has(g.sketch)}
                  >
                    {ui(g.name)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {draft.kind === 'linear' && (
            <>
              <label>
                {ui('第二方向')}{' '}
                <input
                  type="checkbox"
                  checked={!!pattern.second}
                  onChange={(e) =>
                    update({
                      second: e.target.checked
                        ? { axis: (draft.p.axis + 1) % 3, step: draft.p.step, count: 2 }
                        : undefined,
                      skip: [],
                    })
                  }
                />
              </label>
              {pattern.second && (
                <>
                  <label>
                    {ui('第二方向坐标轴')}{' '}
                    <select
                      value={pattern.second.axis}
                      onChange={(e) =>
                        update({ second: { ...pattern.second!, axis: Number(e.target.value) } })
                      }
                    >
                      {['X 轴', 'Y 轴', 'Z 轴'].map((axis, i) => (
                        <option value={i} key={axis}>
                          {ui(axis)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {(['count', 'step'] as const).map((k) => (
                    <label key={k}>
                      {ui(k === 'count' ? '第二方向实例数' : '第二方向间距')}
                      <span className="number">
                        <input
                          type="number"
                          min={k === 'count' ? 2 : 0.001}
                          step={k === 'count' ? 1 : 'any'}
                          value={Number.isFinite(pattern.second![k]) ? pattern.second![k] : ''}
                          onChange={(e) =>
                            update({
                              second: { ...pattern.second!, [k]: e.target.valueAsNumber },
                              ...(k === 'count' ? { skip: [] } : {}),
                            })
                          }
                        />
                      </span>
                    </label>
                  ))}
                </>
              )}
            </>
          )}
          {n > 2 && n <= 128 && (
            <>
              <h4>{ui('跳过实例')}</h4>
              <div className="solid-checks solid-slots">
                {Array.from({ length: n - 1 }, (_, i) => i + 2).map((i) => (
                  <label key={i}>
                    <input
                      type="checkbox"
                      aria-label={ui('跳过实例 ' + i)}
                      checked={!!pattern.skip?.includes(i)}
                      onChange={(e) =>
                        update({
                          skip: e.target.checked
                            ? [...(pattern.skip ?? []), i]
                            : pattern.skip?.filter((j) => j !== i),
                        })
                      }
                    />
                    {i}
                  </label>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </>
  )
}

export function BooleanFields({ draft, edit, bodies }: Props & { bodies: BodyRange[] }) {
  const options = bodies.map((b) => (
    <option key={b.id} value={b.id}>
      {ui(b.name)}
    </option>
  ))
  return (
    <>
      <label>
        {ui('目标实体')}{' '}
        <select
          value={draft.targetBody ?? ''}
          onChange={(e) => edit({ ...draft, targetBody: Number(e.target.value) })}
        >
          {options}
        </select>
      </label>
      <label>
        {ui('工具实体')}{' '}
        <select
          value={draft.toolBody ?? ''}
          onChange={(e) => edit({ ...draft, toolBody: Number(e.target.value) })}
        >
          {options}
        </select>
      </label>
      <label>
        {ui('布尔类型')}{' '}
        <select
          value={draft.p.mode}
          onChange={(e) => edit({ ...draft, p: { ...draft.p, mode: Number(e.target.value) } })}
        >
          <option value="1">{ui('合并')}</option>
          <option value="2">{ui('切除')}</option>
          <option value="3">{ui('求交')}</option>
        </select>
      </label>
      <label>
        {ui('保留工具实体')}{' '}
        <input
          type="checkbox"
          checked={draft.p.keep === 1}
          onChange={(e) => edit({ ...draft, p: { ...draft.p, keep: e.target.checked ? 1 : 2 } })}
        />
      </label>
    </>
  )
}

export function BodyRow({
  body,
  active,
  choose,
  change,
}: {
  body: BodyRange
  active: boolean
  choose: () => void
  change: (name: string, hidden: boolean) => void
}) {
  const [name, setName] = useState<string>()
  return (
    <div data-body={body.id} className={'solid-body' + (active ? ' picked' : '')}>
      {name === undefined ? (
        <>
          <button
            type="button"
            className="solid-body-name"
            title={ui('设为目标实体 · ' + body.name)}
            onClick={choose}
          >
            {ui(body.name)}
          </button>
          <button type="button" title={ui('重命名实体 · ' + body.name)} onClick={() => setName(body.name)}>
            <Pencil size={14} />
          </button>
          <button
            type="button"
            title={ui((body.hidden ? '显示实体 · ' : '隐藏实体 · ') + body.name)}
            onClick={() => change(body.name, !body.hidden)}
          >
            {body.hidden ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) {
              change(name.trim(), body.hidden)
              setName(undefined)
            }
          }}
        >
          <input
            autoFocus
            maxLength={64}
            aria-label={ui('实体名称')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setName(undefined)
              }
            }}
          />
          <button type="submit">{ui('保存')}</button>
        </form>
      )}
    </div>
  )
}
