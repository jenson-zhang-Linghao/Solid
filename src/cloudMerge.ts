import { isAssembly, type CloudDocument } from './cloud'
import { dependencies, type Part } from './project'

type Choice = 'local' | 'remote'
export type MergeIssue = { id: string; label: string; local: unknown; remote: unknown }
type RecordValue = Record<string, unknown>
const record = (value: unknown): value is RecordValue =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i]))
  if (!record(a) || !record(b)) return false
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
  )
}
function changedDependents(base: Part, branch: Part) {
  const previous = new Map(base.features.map((feature) => [feature.id, feature]))
  const graph = dependencies(branch.features).parents
  const referenced = new Set<number>()
  function visit(id: number) {
    for (const parent of graph.get(id) ?? []) {
      if (referenced.has(parent)) continue
      referenced.add(parent)
      visit(parent)
    }
  }
  for (const feature of branch.features) if (!same(previous.get(feature.id), feature)) visit(feature.id)
  return referenced
}
const collections: Record<string, string> = {
  features: 'id',
  instances: 'id',
  groups: 'id',
  mates: 'id',
  pages: 'id',
  revisions: 'id',
  'parameters/variables': 'name',
}
const at = (path: string[], key: string) => [...path, key]
const text = (path: string[]) => path.join(' / ')

export function mergeCloud(
  base: CloudDocument,
  local: CloudDocument,
  remote: CloudDocument,
  choices: Record<string, Choice> = {},
) {
  if (isAssembly(base) !== isAssembly(local) || isAssembly(base) !== isAssembly(remote))
    throw Error('工程类型不同，无法合并')
  const issues: MergeIssue[] = []
  const changed: { label: string; before: unknown; after: unknown }[] = []
  const localReferences = !isAssembly(base) && !isAssembly(local) ? changedDependents(base, local) : undefined
  const remoteReferences =
    !isAssembly(base) && !isAssembly(remote) ? changedDependents(base, remote) : undefined
  function clash(left: unknown, right: unknown, path: string[]) {
    const id = JSON.stringify(path)
    if (!choices[id]) issues.push({ id, label: text(path), local: left, remote: right })
    return choices[id] === 'local' ? left : right
  }
  function merge(old: unknown, left: unknown, right: unknown, path: string[]): unknown {
    if (same(left, right)) return left
    if (same(left, old)) return right
    if (same(right, old)) {
      changed.push({ label: text(path) || '整份工程', before: old, after: left })
      return left
    }
    if (
      path.length === 1 &&
      ['next', 'nextId'].includes(path[0]) &&
      typeof left === 'number' &&
      typeof right === 'number'
    )
      return Math.max(left, right)
    const collection = path.join('/')
    const identity = Object.hasOwn(collections, collection) ? collections[collection] : undefined
    if (identity && Array.isArray(old) && Array.isArray(left) && Array.isArray(right)) {
      const map = (rows: unknown[]) => new Map(rows.filter(record).map((row) => [String(row[identity]), row]))
      const a = map(old),
        b = map(left),
        c = map(right)
      const ids = [...new Set([...c.keys(), ...b.keys()])]
      const merged = new Map(
        ids.flatMap((id) => {
          const target = at(path, id)
          const deletionConflict =
            path[0] === 'features' &&
            a.has(id) &&
            ((!c.has(id) && localReferences?.has(Number(id))) ||
              (!b.has(id) && remoteReferences?.has(Number(id))))
          const row = deletionConflict
            ? clash(b.get(id), c.get(id), at(target, '被修改特征引用'))
            : merge(a.get(id), b.get(id), c.get(id), target)
          return row === undefined ? [] : [[id, row] as const]
        }),
      )
      const shared = [...a.keys()].filter((id) => b.has(id) && c.has(id) && merged.has(id))
      const order = (order: Map<string, RecordValue>) => [...order.keys()].filter((id) => shared.includes(id))
      const baseOrder = order(a),
        localOrder = order(b),
        remoteOrder = order(c)
      const preferLocal =
        !same(localOrder, baseOrder) &&
        (same(remoteOrder, baseOrder) ||
          (!same(localOrder, remoteOrder) && clash(localOrder, remoteOrder, at(path, '排序')) === localOrder))
      const preferred = preferLocal ? b : c
      const secondary = preferLocal ? c : b
      const result = [...preferred.keys()].filter((id) => merged.has(id))
      for (const [index, id] of [...secondary.keys()].entries()) {
        if (result.includes(id) || !merged.has(id)) continue
        const after = [...secondary.keys()].slice(index + 1).find((candidate) => result.includes(candidate))
        if (after) result.splice(result.indexOf(after), 0, id)
        else result.push(id)
      }
      return result.map((id) => merged.get(id))
    }
    if (record(old) && record(left) && record(right)) {
      const keys = new Set([...Object.keys(old), ...Object.keys(left), ...Object.keys(right)])
      return Object.fromEntries(
        [...keys].flatMap((key) => {
          const get = (obj: RecordValue) => (Object.hasOwn(obj, key) ? obj[key] : undefined)
          const value = merge(get(old), get(left), get(right), at(path, key))
          return value === undefined ? [] : [[key, value]]
        }),
      )
    }
    return clash(left, right, path)
  }
  return { document: merge(base, local, remote, []) as CloudDocument, issues, changed }
}
