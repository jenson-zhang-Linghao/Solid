import type { Feature, Part } from './project'

export type Parameters = {
  variables: { name: string; expression: string }[]
  bindings: { feature: number; parameter: string; expression: string }[]
}
type Values = { p: Feature['p']; off?: boolean }
export type Configuration = { name: string; values: Record<number, Values> }
export type DesignTable = { active: string; options: Configuration[] }
const namePattern = /^[\p{L}_][\p{L}\p{N}_]{0,31}$/u
export const bindable = (key: string) => !['axis', 'plane', 'form', 'layout'].includes(key)

export function expressionValue(source: string, lookup: (name: string) => number): number {
  if (typeof source !== 'string' || !source.trim() || source.length > 160)
    throw Error('请输入 1 至 160 字符的方程式')
  const token = /\s*(?:(\d+(?:\.\d*)?|\.\d+)([eE][+-]?\d+)?|([\p{L}_][\p{L}\p{N}_]*)|([+*/()\-]))/uy
  const text = source.trim()
  let value = '',
    numeric = false,
    variable = false
  function next() {
    if (token.lastIndex === text.length) {
      value = ''
      return
    }
    const m = token.exec(text)
    if (!m) throw Error('方程式中含有无效字符')
    numeric = !!m[1]
    variable = !!m[3]
    value = numeric ? m[1] + (m[2] ?? '') : (m[3] ?? m[4])
  }
  const peek = () => value
  function item(): number {
    const op = peek()
    if (op === '+' || op === '-') {
      next()
      return (op === '-' ? -1 : 1) * item()
    }
    if (op === '(') {
      next()
      const result = sum()
      if (peek() !== ')') throw Error('方程式缺少右括号')
      next()
      return result
    }
    if (!op || !(numeric || variable)) throw Error('方程式缺少数值或变量')
    const result = numeric ? Number(op) : lookup(op)
    next()
    return result
  }
  function product(): number {
    let result = item()
    while (peek() === '*' || peek() === '/') {
      const op = peek()
      next()
      const b = item()
      if (op === '/' && b === 0) throw Error('方程式不能除以零')
      result = op === '*' ? result * b : result / b
    }
    return result
  }
  function sum(): number {
    let result = product()
    while (peek() === '+' || peek() === '-') {
      const op = peek()
      next()
      result += (op === '+' ? 1 : -1) * product()
    }
    return result
  }
  next()
  const result = sum()
  if (peek() || !Number.isFinite(result)) throw Error('方程式未结束或结果超出数值范围')
  return Object.is(result, -0) ? 0 : result
}

export function parameterValues(parameters: Parameters) {
  if (
    !parameters ||
    !Array.isArray(parameters.variables) ||
    !Array.isArray(parameters.bindings) ||
    parameters.variables.length > 64 ||
    parameters.bindings.length > 128
  )
    throw Error('全局变量或方程式列表无效')
  const variables = new Map<string, string>()
  for (const row of parameters.variables) {
    if (
      !row ||
      typeof row.name !== 'string' ||
      !namePattern.test(row.name) ||
      row.name === 'pi' ||
      variables.has(row.name)
    )
      throw Error('变量名无效或重复 · ' + (row?.name ?? ''))
    variables.set(row.name, row.expression)
  }
  const results = new Map<string, number>([['pi', Math.PI]])
  const stack: string[] = []
  function lookup(name: string): number {
    if (results.has(name)) return results.get(name)!
    const i = stack.indexOf(name)
    if (i >= 0) throw Error('循环引用 · ' + [...stack.slice(i), name].join(' → '))
    if (!variables.has(name)) throw Error('未知全局变量 · ' + name)
    stack.push(name)
    try {
      const v = expressionValue(variables.get(name)!, lookup)
      results.set(name, v)
      return v
    } catch (e) {
      if (e instanceof Error && !e.message.includes(' · ')) throw Error(name + ' · ' + e.message)
      throw e
    } finally {
      stack.pop()
    }
  }
  for (const name of variables.keys()) lookup(name)
  return { values: results, evaluate: (source: string) => expressionValue(source, lookup) }
}

export function resolveParameters(part: Part): Part {
  if (!part || part.parameters === undefined) return part
  const { evaluate } = parameterValues(part.parameters)
  const byId = new Map(part.features.map((f) => [f.id, f]))
  const changed = new Map<number, Feature['p']>()
  const seen = new Set<string>()
  for (const row of part.parameters.bindings) {
    const feature = row && byId.get(row.feature)
    const key = row?.parameter
    if (!feature || typeof key !== 'string' || !Object.hasOwn(feature.p, key) || !bindable(key))
      throw Error('方程式所绑定的特征尺寸不存在')
    const id = row.feature + '/' + key
    if (seen.has(id)) throw Error(feature.name + ' · 同一尺寸只能绑定一条方程式')
    seen.add(id)
    const values = changed.get(row.feature) ?? { ...feature.p }
    try {
      values[key] = evaluate(row.expression)
    } catch (e) {
      throw Error(feature.name + ' · ' + key + ' · ' + (e instanceof Error ? e.message : '方程式无效'))
    }
    changed.set(row.feature, values)
  }
  if (
    !changed.size ||
    part.features.every(
      (f) => !changed.has(f.id) || Object.keys(f.p).every((k) => f.p[k] === changed.get(f.id)![k]),
    )
  )
    return part
  return {
    ...part,
    features: part.features.map((f) => (changed.has(f.id) ? { ...f, p: changed.get(f.id)! } : f)),
  }
}

export const snapshot = (part: Part): Record<number, Values> =>
  Object.fromEntries(part.features.map((f) => [f.id, { p: { ...f.p }, ...(f.off ? { off: true } : {}) }]))
export const initialDesignTable = (part: Part): DesignTable => ({
  active: '默认',
  options: [{ name: '默认', values: snapshot(part) }],
})

export function validateDesignTable(table: DesignTable | undefined) {
  if (table === undefined) return
  if (!table || !Array.isArray(table.options) || !table.options.length || table.options.length > 16)
    throw Error('零件配置须包含 1 到 16 组')
  const names = new Set<string>()
  for (const option of table.options) {
    if (
      !option ||
      typeof option.name !== 'string' ||
      !option.name.trim() ||
      option.name.length > 32 ||
      names.has(option.name) ||
      !option.values ||
      typeof option.values !== 'object' ||
      Array.isArray(option.values)
    )
      throw Error('配置名称重复或格式无效')
    names.add(option.name)
    for (const [id, row] of Object.entries(option.values)) {
      if (
        !/^\d+$/.test(id) ||
        !row ||
        !row.p ||
        typeof row.p !== 'object' ||
        Array.isArray(row.p) ||
        !Object.values(row.p).every(Number.isFinite) ||
        (row.off !== undefined && typeof row.off !== 'boolean')
      )
        throw Error(option.name + ' · 配置尺寸或压缩状态无效')
    }
  }
  if (!names.has(table.active)) throw Error('当前零件配置不存在')
}

export function configurationPart(part: Part, table: DesignTable, name: string) {
  validateDesignTable(table)
  const target = table.options.find((option) => option.name === name)
  if (!target) throw Error('找不到配置 · ' + name)
  const features = part.features.map((f) => {
    const row = target.values[f.id]
    if (!row) return f
    const p = Object.fromEntries(Object.entries(f.p).map(([key, value]) => [key, row.p[key] ?? value]))
    return { ...f, p, off: row.off || undefined }
  })
  return resolveParameters({ ...part, features, designTable: { ...table, active: name } })
}

export function captureConfiguration(part: Part, table = part.designTable ?? initialDesignTable(part)) {
  const values = snapshot(part)
  return { ...table, options: table.options.map((o) => (o.name === table.active ? { ...o, values } : o)) }
}

export function pruneParameterTargets(part: Part): Part {
  const ids = new Set(part.features.map((f) => f.id))
  return {
    ...part,
    ...(part.parameters
      ? {
          parameters: {
            ...part.parameters,
            bindings: part.parameters.bindings.filter((b) => ids.has(b.feature)),
          },
        }
      : {}),
    ...(part.designTable
      ? {
          designTable: {
            ...part.designTable,
            options: part.designTable.options.map((o) => ({
              ...o,
              values: Object.fromEntries(Object.entries(o.values).filter(([id]) => ids.has(Number(id)))),
            })),
          },
        }
      : {}),
  }
}
