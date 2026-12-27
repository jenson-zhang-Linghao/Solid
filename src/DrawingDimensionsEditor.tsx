import { formatMessage, ui } from './i18n'
import { useState, type KeyboardEvent } from 'react'
import {
  isCircular,
  viewNames,
  type DimensionKind,
  type DrawingAnnotation,
  type DrawingDimension,
  type DrawingEdgeRef,
  type Orthographic,
} from './drawing'
import {
  dimensionNames,
  drawingViews,
  refOption,
  resolveDimension,
  type DimensionTargets,
} from './drawingDimensions'
import type { Pt } from './sketch'

const available = (targets: DimensionTargets | undefined, view: Orthographic, kind: DimensionKind) =>
  targets?.choices[view].filter((option) => option.kind === (kind === 'radius' ? 'circle' : 'line')) ?? []
const applyOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key === 'Enter') event.currentTarget.blur()
}

export function DrawingDimensionsEditor({
  annotations,
  targets,
  change,
}: {
  annotations: DrawingAnnotation[]
  targets?: DimensionTargets
  change: (next: DrawingAnnotation[]) => void
}) {
  const [view, setView] = useState<Orthographic>('front')
  const [kind, setKind] = useState<DimensionKind>('linear')
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const choices = available(targets, view, kind)
  const first = choices.find((item) => refOption(item.ref) === a)?.ref
  const second = choices.find((item) => refOption(item.ref) === b)?.ref
  const offset: Pt = [12, -10]
  const draft: DrawingDimension | undefined = first
    ? kind === 'radius'
      ? { kind, view, a: first, offset }
      : kind === 'linear'
        ? { kind, view, a: first, b: second ?? first, ends: [0, 1], offset }
        : second
          ? { kind, view, a: first, b: second, supplementary: false, offset }
          : undefined
    : undefined
  const draftIssue = draft && resolveDimension(draft, targets).issue
  const reset = () => {
    setA('')
    setB('')
  }
  const lost = annotations.flatMap((annotation, index) =>
    !isCircular(annotation) && resolveDimension(annotation, targets).issue?.includes('失联') ? [index] : [],
  )
  return (
    <>
      <h3>{ui('关联尺寸')}</h3>
      <div className="drawing-row">
        <label>
          {ui('标注类型')}
          <select
            aria-label={ui('标注类型')}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as DimensionKind)
              reset()
            }}
          >
            {Object.entries(dimensionNames).map(([key, text]) => (
              <option key={key} value={key}>
                {ui(text)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ui('标注视图')}
          <select
            aria-label={ui('标注视图')}
            value={view}
            onChange={(e) => {
              setView(e.target.value as Orthographic)
              reset()
            }}
          >
            {drawingViews.map((option) => (
              <option key={option} value={option}>
                {ui(viewNames[option])}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        {ui('尺寸引用 A')}
        <select
          aria-label={ui('尺寸引用 A')}
          value={first ? a : ''}
          onChange={(e) => setA(e.target.value)}
          disabled={!choices.length}
        >
          <option value="">{ui(choices.length ? '选择关联边' : '当前视图没有适用引用')}</option>
          {choices.map((item) => (
            <option key={refOption(item.ref)} value={refOption(item.ref)}>
              {ui(item.label)}
            </option>
          ))}
        </select>
      </label>
      {kind !== 'radius' && (
        <label>
          {ui('尺寸引用 B')}
          <select
            aria-label={ui('尺寸引用 B')}
            value={second ? b : ''}
            onChange={(e) => setB(e.target.value)}
            disabled={!choices.length}
          >
            <option value="">{ui(kind === 'linear' ? '沿用 A 边，测两端间距' : '选择第二条直边')}</option>
            {choices.map((item) => (
              <option key={refOption(item.ref)} value={refOption(item.ref)}>
                {ui(item.label)}
              </option>
            ))}
          </select>
        </label>
      )}
      {draftIssue && <small role="status">{ui(draftIssue)}</small>}
      <button
        type="button"
        disabled={!draft || !!draftIssue || annotations.length >= 32}
        onClick={() => {
          if (draft) change([...annotations, draft])
        }}
      >
        {formatMessage('添加{0}标注', ui(dimensionNames[kind]).toLowerCase())}
      </button>
      {targets && !!lost.length && (
        <button
          type="button"
          onClick={(event) =>
            event.currentTarget.parentElement
              ?.querySelector<HTMLSelectElement>('[data-dimension-lost]')
              ?.focus()
          }
        >
          {ui('定位失联尺寸（')}{lost.length}）
        </button>
      )}
      {annotations.map((entry, index) => {
        if (isCircular(entry)) return null
        const annotation = entry
        const name = dimensionNames[annotation.kind] + '标注 ' + (index + 1)
        const result = targets ? resolveDimension(annotation, targets) : undefined
        const geometry = result?.geometry
        function update(value: DrawingDimension) {
          change(annotations.map((entry, i) => (i === index ? value : entry)))
        }
        function reference(side: 'a' | 'b', ref: DrawingEdgeRef) {
          const items = available(targets, annotation.view, annotation.kind)
          const match = targets?.resolve(ref, annotation.view)
          const current =
            match?.kind === (annotation.kind === 'radius' ? 'circle' : 'line') ? match : undefined
          const key = refOption(ref)
          const title = '重选引用 ' + side.toUpperCase()
          return (
            <label>
              {ui(title)}
              <select
                aria-label={name + ' ' + title}
                value={current ? key : ''}
                disabled={!targets}
                data-dimension-lost={targets && !current ? '' : undefined}
                onChange={(event) => {
                  const next = items.find((item) => refOption(item.ref) === event.target.value)
                  if (next) update({ ...annotation, [side]: next.ref })
                }}
              >
                {!current && (
                  <option value="" disabled>
                    {ui(targets ? '引用失联 · 请重选' : '正在加载引用')}
                  </option>
                )}
                {current && !items.some((item) => refOption(item.ref) === key) && (
                  <option value={key}>{ui(current.label)}</option>
                )}
                {items.map((item) => (
                  <option key={refOption(item.ref)} value={refOption(item.ref)}>
                    {ui(item.label)}
                  </option>
                ))}
              </select>
            </label>
          )
        }
        return (
          <fieldset key={index}>
            <legend>
              {ui(name)} · {ui(viewNames[annotation.view])}
            </legend>
            {result?.issue && (
              <small className="error" role="status">
                {ui(result.issue)}
              </small>
            )}
            {geometry && (
              <output aria-label={ui(name + ' 数值')}>
                {+geometry.value.toFixed(4)} {geometry.kind === 'angle' ? '°' : 'mm'}
              </output>
            )}
            {reference('a', annotation.a)}
            {annotation.kind !== 'radius' && reference('b', annotation.b)}
            {annotation.kind === 'linear' && (
              <div className="drawing-row">
                {annotation.ends.map((end, i) => (
                  <label key={i}>
                    {ui('端点 ')}{i ? 'B' : 'A'}
                    <select
                      aria-label={ui(name + ' 端点 ' + (i ? 'B' : 'A'))}
                      value={end}
                      onChange={(e) => {
                        const ends = [...annotation.ends] as typeof annotation.ends
                        ends[i] = e.target.value === '0' ? 0 : 1
                        update({ ...annotation, ends })
                      }}
                    >
                      <option value={0}>{ui('起端')}</option>
                      <option value={1}>{ui('远端')}</option>
                    </select>
                  </label>
                ))}
              </div>
            )}
            {annotation.kind === 'angle' && (
              <label className="drawing-check">
                <input
                  type="checkbox"
                  checked={annotation.supplementary}
                  onChange={(e) => update({ ...annotation, supplementary: e.target.checked })}
                />
                {ui('标注补角')}
              </label>
            )}
            <div className="drawing-row">
              {annotation.offset.map((n, i) => {
                const title = '位置 ' + (i ? 'Y' : 'X')
                return (
                  <label key={i}>
                    {ui(title)}（mm）
                    <input
                      key={n}
                      aria-label={name + ' ' + title}
                      type="number"
                      min={-350}
                      max={350}
                      step="any"
                      defaultValue={n}
                      onKeyDown={applyOnEnter}
                      onBlur={(e) => {
                        const value = e.currentTarget.valueAsNumber
                        if (e.currentTarget.validity.valid && Number.isFinite(value)) {
                          if (value !== n) {
                            const offset = [...annotation.offset] as Pt
                            offset[i] = value
                            update({ ...annotation, offset })
                          }
                        } else e.currentTarget.value = String(n)
                      }}
                    />
                  </label>
                )
              })}
            </div>
            <button type="button" onClick={() => change(annotations.filter((_, i) => i !== index))}>
              {ui('移除标注')}
            </button>
          </fieldset>
        )
      })}
    </>
  )
}
