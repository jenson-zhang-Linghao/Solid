import { ui } from './i18n'
import { useEffect, useState } from 'react'
import { assemblyTree, mateDistanceLimit, type Assembly, type Mate } from './assembly'
import { allowsMateReference, type MateSide, type References } from './assemblySolver'

export const mateNames = { concentric: '同心', coincident: '重合', distance: '距离', angle: '角度' }
export type MatePick = { side: MateSide; instance: number; ref?: string }

export function MateEditor({
  doc,
  references,
  selected,
  initial,
  pick,
  picking,
  requestPick,
  save,
  close,
}: {
  doc: Assembly
  references: References
  selected: number
  initial?: Mate
  pick?: MatePick
  picking?: MateSide
  requestPick: (side?: MateSide) => void
  save: (mate: Mate) => string
  close: () => void
}) {
  const first = doc.instances.find((i) => i.fixed && i.id !== selected) ?? doc.instances[0]
  const second =
    doc.instances.find((i) => i.id === selected && i !== first) ?? doc.instances.find((i) => i !== first)
  const [draft, update] = useState<Mate>(
    () =>
      initial ?? {
        id: doc.next,
        kind: 'concentric',
        opposite: false,
        a: { instance: first?.id ?? 0, ref: '' },
        b: { instance: second?.id ?? 0, ref: '' },
      },
  )
  const [value, setValue] = useState(String(initial?.value ?? ''))
  const [explicit, setExplicit] = useState<MateSide[]>([])
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const { kind } = draft
  const parameterized = kind === 'distance' || kind === 'angle'
  const tree = assemblyTree(doc)
  const items = [...tree.entries()].flatMap(({ entry }) => ('revisionId' in entry ? [entry] : []))
  const sideName = (side: MateSide) => side.toUpperCase()
  useEffect(() => {
    if (!pick) return
    const match = pick.ref && references.get(pick.instance)?.get(pick.ref)
    const ref = match && allowsMateReference(kind, match) ? match.id : ''
    update((current) => ({ ...current, [pick.side]: { instance: pick.instance, ref } }))
    setExplicit((old) => [...new Set([...old, pick.side])])
    setError('')
    setNotice(
      ref
        ? '已选取引用 ' + sideName(pick.side)
        : '已选取实例 ' + sideName(pick.side) + '，请在列表中选择适用的面或轴',
    )
  }, [pick, references, kind])

  const options = (side: MateSide) => {
    const list = references.get(draft[side].instance)
    const current = list?.get(draft[side].ref)
    const choices = [...(list?.values() ?? [])].filter((r) => allowsMateReference(kind, r))
    if (current && allowsMateReference(kind, current) && !choices.some((r) => r.id === current.id))
      choices.unshift(current)
    return choices
  }
  const endpoint = (side: MateSide) => {
    const choices = options(side)
    return (
      choices.find((r) => r.id === draft[side].ref) ??
      (initial || parameterized || explicit.includes(side) ? undefined : choices[0])
    )
  }
  const aRef = endpoint('a'),
    bRef = endpoint('b')
  const mismatched = kind === 'angle' && aRef && bRef && aRef.kind !== bRef.kind
  const min = kind === 'angle' ? 0 : -mateDistanceLimit
  const max = kind === 'angle' ? 180 : mateDistanceLimit
  const valid =
    (!parameterized || (!!value.trim() && Number.isFinite(+value) && +value >= min && +value <= max)) &&
    !!aRef &&
    !!bRef &&
    !mismatched &&
    draft.a.instance !== draft.b.instance
  function changeKind(kind: Mate['kind']) {
    const pair = {
      id: draft.id,
      a: { ...draft.a, ref: '' },
      b: { ...draft.b, ref: '' },
      opposite: kind === 'coincident',
    }
    if (kind === 'angle' || kind === 'distance') {
      const next = kind === 'angle' ? 90 : 0
      setValue(String(next))
      update({ ...pair, kind, value: next })
    } else update({ ...pair, kind })
    setExplicit([])
    setError('')
    setNotice('')
    requestPick()
  }
  return (
    <form
      className="assembly-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (!valid || !aRef || !bRef) return
        const pair = {
          id: draft.id,
          opposite: draft.opposite,
          a: { ...draft.a, ref: aRef.id },
          b: { ...draft.b, ref: bRef.id },
        }
        const mate: Mate =
          kind === 'angle' || kind === 'distance' ? { ...pair, kind, value: +value } : { ...pair, kind }
        setError(save(mate))
      }}
    >
      <label>
        {ui('配合类型')}
        <select
          aria-label={ui('配合类型')}
          value={kind}
          onChange={(e) => changeKind(e.target.value as Mate['kind'])}
        >
          {Object.entries(mateNames).map(([key, label]) => (
            <option key={key} value={key}>
              {ui(label)}
            </option>
          ))}
        </select>
      </label>
      {parameterized && (
        <label>
          {ui(kind === 'angle' ? '角度（°）' : '距离（mm）')}
          <input
            aria-label={ui(kind === 'angle' ? '配合角度（°）' : '配合距离（mm）')}
            type="number"
            min={min}
            max={max}
            step="any"
            required
            value={value}
            onChange={(e) => {
              setValue(e.target.value)
              setError('')
            }}
          />
          <small>
            {ui(kind === 'angle' ? '平面取法向夹角，轴取方向夹角。' : '正值沿 A 面法向，负值沿反方向。')}
          </small>
        </label>
      )}
      {(['a', 'b'] as const).map((side) => {
        const label = sideName(side)
        const current = side === 'a' ? aRef : bRef
        return (
          <fieldset key={side}>
            <legend>{ui('零件 ')}{ui(label)}</legend>
            <label>
              {ui('选择实例')}
              <select
                aria-label={ui('实例 ' + label)}
                value={draft[side].instance}
                onChange={(e) => {
                  update({ ...draft, [side]: { instance: +e.target.value, ref: '' } })
                  setError('')
                }}
              >
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {tree.path(item).map(ui).join(' / ')}
                    {ui(tree.hidden(item) ? '（隐藏）' : '')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {ui(kind === 'angle' ? '平面或轴' : kind === 'concentric' ? '圆轴或基准轴' : '平面或基准面')}
              <select
                aria-label={ui('引用 ' + label)}
                value={current?.id ?? ''}
                onChange={(e) => {
                  update({ ...draft, [side]: { ...draft[side], ref: e.target.value } })
                  setError('')
                }}
              >
                {!current && <option value="">{ui('选择有效引用')}</option>}
                {options(side).map((r) => (
                  <option key={r.id} value={r.id}>
                    {ui(r.label)}
                  </option>
                ))}
              </select>
            </label>
            {draft[side].ref && !current && (
              <small className="error">
                {ui('引用 ')}{ui(label)}{ui(' 已失联 · ')}{draft[side].ref}
              </small>
            )}
            <button
              type="button"
              aria-pressed={picking === side}
              onClick={() => requestPick(picking === side ? undefined : side)}
            >
              {ui(picking === side ? '结束选取 ' + label : '从视口选取 ' + label)}
            </button>
          </fieldset>
        )
      })}
      {picking && (
        <p role="status">{ui('在视口点选实例上的面，或在结构树选择实例，为引用 ')}{ui(sideName(picking))}{ui(' 取值。')}</p>
      )}
      {!picking && notice && <p role="status">{ui(notice)}</p>}
      <label className="assembly-check">
        <input
          type="checkbox"
          checked={draft.opposite}
          onChange={(e) => {
            update({ ...draft, opposite: e.target.checked })
            setError('')
          }}
        />
        {ui(kind === 'angle' ? '反转 B 方向' : '反向对齐')}
      </label>
      {mismatched && <p className="error">{ui('角度配合请选择两个平面或两根轴。')}</p>}
      {error && (
        <p role="alert" className="error">
          {ui(error)}
        </p>
      )}
      <div className="actions">
        <button type="button" onClick={close}>
          {ui('取消')}
        </button>
        <button className="primary" disabled={!valid || !!picking}>
          {ui('应用配合')}
        </button>
      </div>
    </form>
  )
}
