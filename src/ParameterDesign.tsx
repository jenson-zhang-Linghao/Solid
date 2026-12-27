import { ui } from './i18n'
import { useMemo, useState } from 'react'
import { build } from './model'
import { labels } from './project'
import {
  bindable,
  captureConfiguration,
  configurationPart,
  initialDesignTable,
  parameterValues,
  resolveParameters,
  snapshot,
  type DesignTable,
  type Parameters,
} from './parameters'
import type { Part } from './project'
import './parameter-design.css'

export function ParameterDesign({ part, commit }: { part: Part; commit: (next: Part) => void }) {
  const [tab, setTab] = useState<'equations' | 'configurations'>('equations')
  const [parameters, setParameters] = useState<Parameters>(part.parameters ?? { variables: [], bindings: [] })
  const [table, setTable] = useState<DesignTable>(() =>
    captureConfiguration(part, part.designTable ?? initialDesignTable(part)),
  )
  const [newName, name] = useState('')
  const [active, choose] = useState(table.active)
  const [featureId, setFeatureId] = useState(
    part.features.find((f) => Object.keys(f.p).some(bindable))?.id ?? 0,
  )
  const [error, fail] = useState('')
  const feature = part.features.find((f) => f.id === featureId)
  const preview = useMemo(() => {
    try {
      return parameterValues(parameters).values
    } catch {
      return undefined
    }
  }, [parameters])
  const bindings = new Set(parameters.bindings.filter((b) => b.feature === featureId).map((b) => b.parameter))
  const keys = Object.keys(feature?.p ?? {}).filter(bindable)
  const parameterPart = () => resolveParameters({ ...part, parameters })
  function save() {
    try {
      const input = parameterPart()
      const configured = configurationPart(input, table, active)
      for (const option of table.options) {
        if (option.name === active) continue
        try {
          build(configurationPart(input, table, option.name))
        } catch (e) {
          throw Error(option.name + ' · ' + (e instanceof Error ? e.message : '重建失败'))
        }
      }
      build(configured)
      commit(configured)
    } catch (e) {
      fail(e instanceof Error ? e.message : '无法应用参数或配置')
    }
  }
  function addConfiguration() {
    const value = newName.trim()
    if (!value || table.options.some((o) => o.name === value) || table.options.length >= 16) {
      fail('请使用未使用的配置名称，最多保存 16 组')
      return
    }
    const values = snapshot(configurationPart(part, table, active))
    setTable({ ...table, options: [...table.options, { name: value, values }] })
    name('')
    choose(value)
    fail('')
  }
  function updateConfig(config: string, key: string, value: number | boolean) {
    if (!feature) return
    setTable({
      ...table,
      options: table.options.map((o) => {
        if (o.name !== config) return o
        const prev = o.values[feature.id] ?? { p: feature.p, off: !!feature.off }
        const row =
          key === 'off' ? { ...prev, off: !!value } : { ...prev, p: { ...prev.p, [key]: Number(value) } }
        return { ...o, values: { ...o.values, [feature.id]: row } }
      }),
    })
    fail('')
  }
  function updateVariable(i: number, key: 'name' | 'expression', value: string) {
    setParameters({
      ...parameters,
      variables: parameters.variables.map((row, j) => (j === i ? { ...row, [key]: value } : row)),
    })
    fail('')
  }
  function updateBinding(i: number, patch: Partial<Parameters['bindings'][number]>) {
    setParameters({
      ...parameters,
      bindings: parameters.bindings.map((row, j) => (j === i ? { ...row, ...patch } : row)),
    })
    fail('')
  }
  return (
    <section className="parameter-design">
      <div className="param-tabs">
        <button aria-pressed={tab === 'equations'} onClick={() => setTab('equations')}>
          {ui('全局变量与方程式')}
        </button>
        <button aria-pressed={tab === 'configurations'} onClick={() => setTab('configurations')}>
          {ui('配置与设计表')}
        </button>
      </div>
      {tab === 'equations' ? (
        <>
          <p>{ui('按工程单位输入数值。方程式支持变量、括号及加减乘除。')}</p>
          <div className="param-heading">
            <h3>{ui('全局变量')}</h3>
            <button
              onClick={() =>
                setParameters({
                  ...parameters,
                  variables: [...parameters.variables, { name: '', expression: '' }],
                })
              }
            >
              {ui('添加变量')}
            </button>
          </div>
          {parameters.variables.map((row, i) => (
            <div className="param-row" key={i}>
              <input
                aria-label={ui('变量名 ' + (i + 1))}
                value={row.name}
                placeholder={ui('例如 壁厚')}
                onChange={(e) => updateVariable(i, 'name', e.target.value)}
              />
              <input
                aria-label={ui('变量方程式 ' + (i + 1))}
                value={row.expression}
                placeholder={ui('例如 4 + 2')}
                onChange={(e) => updateVariable(i, 'expression', e.target.value)}
              />
              <output>
                {preview?.get(row.name) !== undefined ? Number(preview.get(row.name)!.toPrecision(8)) : '—'}
              </output>
              <button
                onClick={() =>
                  setParameters({ ...parameters, variables: parameters.variables.filter((_, j) => j !== i) })
                }
              >
                {ui('移除')}
              </button>
            </div>
          ))}
          <div className="param-heading">
            <h3>{ui('特征方程式')}</h3>
            <button
              disabled={!keys.length}
              onClick={() =>
                setParameters({
                  ...parameters,
                  bindings: [
                    ...parameters.bindings,
                    { feature: featureId, parameter: keys[0], expression: '' },
                  ],
                })
              }
            >
              {ui('添加尺寸绑定')}
            </button>
          </div>
          {parameters.bindings.map((row, i) => {
            const f = part.features.find((f) => f.id === row.feature)
            return (
              <div className="param-row" key={i}>
                <select
                  aria-label={ui('驱动特征 ' + (i + 1))}
                  value={row.feature}
                  onChange={(e) => {
                    const f = part.features.find((f) => f.id === Number(e.target.value))!
                    updateBinding(i, { feature: f.id, parameter: Object.keys(f.p).find(bindable) ?? '' })
                  }}
                >
                  {part.features
                    .filter((f) => Object.keys(f.p).some(bindable))
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {ui(f.name)}
                      </option>
                    ))}
                </select>
                <select
                  aria-label={ui('驱动尺寸 ' + (i + 1))}
                  value={row.parameter}
                  onChange={(e) => updateBinding(i, { parameter: e.target.value })}
                >
                  {Object.keys(f?.p ?? {})
                    .filter(bindable)
                    .map((key) => (
                      <option key={key} value={key}>
                        {ui(labels[key] ?? key)}
                      </option>
                    ))}
                </select>
                <input
                  aria-label={ui('尺寸方程式 ' + (i + 1))}
                  value={row.expression}
                  placeholder={ui('例如 壁厚 * 2')}
                  onChange={(e) => updateBinding(i, { expression: e.target.value })}
                />
                <button
                  onClick={() =>
                    setParameters({ ...parameters, bindings: parameters.bindings.filter((_, j) => j !== i) })
                  }
                >
                  {ui('移除')}
                </button>
              </div>
            )
          })}
        </>
      ) : (
        <>
          <div className="param-row">
            <label>
              {ui('当前配置')}
              <select aria-label={ui('当前配置')} value={active} onChange={(e) => choose(e.target.value)}>
                {table.options.map((o) => (
                  <option key={o.name} value={o.name}>{ui(o.name)}</option>
                ))}
              </select>
            </label>
            <input
              aria-label={ui('新配置名称')}
              placeholder={ui('新配置名称')}
              maxLength={32}
              value={newName}
              onChange={(e) => name(e.target.value)}
            />
            <button onClick={addConfiguration}>{ui('复制为新配置')}</button>
            <button
              disabled={table.options.length < 2}
              onClick={() => {
                const options = table.options.filter((o) => o.name !== active)
                const next = options[0].name
                setTable({ active: next, options })
                choose(next)
              }}
            >
              {ui('移除此配置')}
            </button>
          </div>
          <label>
            {ui('设计表特征')}{' '}
            <select
              aria-label={ui('设计表特征')}
              value={featureId}
              onChange={(e) => setFeatureId(Number(e.target.value))}
            >
              {part.features.map((f) => (
                <option value={f.id} key={f.id}>
                  {ui(f.name)}
                </option>
              ))}
            </select>
          </label>
          {feature && (
            <div className="param-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{ui('配置')}</th>
                    {keys.map((key) => (
                      <th key={key}>{ui(labels[key] ?? key)}</th>
                    ))}
                    <th>{ui('压缩')}</th>
                  </tr>
                </thead>
                <tbody>
                  {table.options.map((option) => (
                    <tr key={option.name}>
                      <th scope="row">{ui(option.name)}</th>
                      {keys.map((key) => (
                        <td key={key}>
                          <input
                            aria-label={option.name + ' ' + (labels[key] ?? key)}
                            type="number"
                            step="any"
                            readOnly={bindings.has(key)}
                            title={ui(bindings.has(key) ? '方程式驱动' : undefined)}
                            value={
                              bindings.has(key)
                                ? feature.p[key]
                                : (option.values[feature.id]?.p[key] ?? feature.p[key])
                            }
                            onChange={(e) => {
                              if (e.target.value.length)
                                updateConfig(option.name, key, e.target.valueAsNumber)
                            }}
                          />
                        </td>
                      ))}
                      <td>
                        <input
                          type="checkbox"
                          aria-label={ui(option.name + ' 压缩')}
                          checked={
                            option.values[feature.id] ? !!option.values[feature.id].off : !!feature.off
                          }
                          onChange={(e) => updateConfig(option.name, 'off', e.target.checked)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {ui(error)}
        </p>
      )}
      <div className="param-actions">
        <button className="primary" onClick={save}>
          {ui('应用并重建')}
        </button>
      </div>
    </section>
  )
}
