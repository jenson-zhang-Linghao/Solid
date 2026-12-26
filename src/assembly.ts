import { resolveParameters, configurationPart } from './parameters.ts'
import { encode, validatePart, type Part } from './project.ts'
import { csvRows } from './csv.ts'
import { validateDrawing, type DrawingSheet } from './drawing.ts'
import { pointAt, qMultiply, rotate, sub } from './assemblyMath.ts'
import { validateNativeSource, type NativeSource } from './nativeSolidWorks.ts'

export type Vec = [number, number, number]
export type Quaternion = [number, number, number, number]
export type Pose = { position: Vec; rotation: Quaternion }
export type AssemblyRevision = {
  id: string
  family: string
  number: string
  revision: string
  part: Part
}
export type Instance = Pose & {
  id: number
  parent?: number
  revisionId: string
  configuration: string
  name: string
  fixed: boolean
  hidden: boolean
}
export type AssemblyGroup = Pose & {
  id: number
  parent?: number
  name: string
  hidden: boolean
  nativeSource?: NativeSource
}
export type AssemblyPage = { id: number; instance?: number; sheet: DrawingSheet }
export type MateEnd = { instance: number; ref: string }
type MatePair = {
  id: number
  a: MateEnd
  b: MateEnd
  opposite: boolean
}
export type Mate = MatePair &
  ({ kind: 'concentric' | 'coincident'; value?: never } | { kind: 'distance' | 'angle'; value: number })
export const mateDistanceLimit = 100000
export type Assembly = {
  kind: 'solid-assembly'
  schemaVersion: 1 | 2
  unit: 'mm'
  name: string
  next: number
  revisions: AssemblyRevision[]
  instances: Instance[]
  mates: Mate[]
  groups?: AssemblyGroup[]
  pages?: AssemblyPage[]
  nativeSource?: NativeSource
}
export const instanceLimit = 96
export const mateLimit = 96
export const revisionLimit = 96
export const groupLimit = 96
export const pageLimit = 12
export const defaultConfiguration = '默认'
export const identity: Quaternion = [0, 0, 0, 1]
export const newAssembly = (): Assembly => ({
  kind: 'solid-assembly',
  schemaVersion: 2,
  unit: 'mm',
  name: '装配体',
  next: 1,
  revisions: [],
  instances: [],
  mates: [],
  groups: [],
  pages: [],
})

const label = (v: unknown, limit: number) =>
  typeof v === 'string' && !!v.trim() && v.length <= limit && !/[\u0000-\u001f]/.test(v)
const id = (n: number) => Number.isSafeInteger(n) && n > 0
const numbers = (value: number[], length: number, limit: number) =>
  Array.isArray(value) &&
  value.length === length &&
  value.every((n) => Number.isFinite(n) && Math.abs(n) <= limit)
const validPose = ({ position, rotation }: Pose) =>
  numbers(position, 3, 100000) &&
  numbers(rotation, 4, 1.000001) &&
  Math.abs(Math.hypot(...rotation) - 1) <= 1e-6
export const configurations = (part: Part) =>
  part.designTable?.options.map((option) => option.name) ?? [defaultConfiguration]
export const configuredPart = (part: Part, configuration: string) =>
  part.designTable ? configurationPart(part, part.designTable, configuration) : resolveParameters(part)
export const configurationLabel = (part: Part, configuration: string) =>
  (!part.designTable && part.nativeSource?.configuration) || configuration

export function validateAssembly(doc: Assembly) {
  if (
    !doc ||
    doc.kind !== 'solid-assembly' ||
    (doc.schemaVersion !== 1 && doc.schemaVersion !== 2) ||
    doc.unit !== 'mm' ||
    !label(doc.name, 72) ||
    !id(doc.next) ||
    !Array.isArray(doc.revisions) ||
    !Array.isArray(doc.instances) ||
    !Array.isArray(doc.mates)
  )
    throw Error('装配工程格式无效')
  const groups = doc.schemaVersion === 1 ? [] : doc.groups
  const pages = doc.schemaVersion === 1 ? [] : doc.pages
  if (!Array.isArray(groups) || !Array.isArray(pages)) throw Error('子装配或图纸数据无效')
  for (const [name, length, max] of [
    ['零件修订', doc.revisions.length, revisionLimit],
    ['零件实例', doc.instances.length, instanceLimit],
    ['配合', doc.mates.length, mateLimit],
    ['子装配', groups.length, groupLimit],
    ['图页', pages.length, pageLimit],
  ] as const)
    if (length > max) throw Error(name + '超过上限（' + length + ' / ' + max + '）')
  if (doc.nativeSource) validateNativeSource(doc.nativeSource)
  const revisions = new Map<string, AssemblyRevision>()
  const versions = new Set<string>()
  for (const item of doc.revisions) {
    if (
      !item ||
      !label(item.id, 128) ||
      !label(item.family, 128) ||
      !label(item.number, 64) ||
      !label(item.revision, 64) ||
      revisions.has(item.id)
    )
      throw Error('零件修订标识无效')
    const key = JSON.stringify([item.family, item.revision])
    if (versions.has(key)) throw Error('零件修订重复')
    versions.add(key)
    validatePart(item.part)
    revisions.set(item.id, item)
  }
  const ids = new Set<number>()
  const unique = (value: number) => {
    if (!id(value) || value >= doc.next || ids.has(value)) throw Error('装配条目编号无效或重复')
    ids.add(value)
  }
  const instances = new Set<number>()
  const byId = new Map<number, AssemblyGroup>()
  for (const group of groups) {
    if (!group || !label(group.name, 72) || typeof group.hidden !== 'boolean' || !validPose(group))
      throw Error('子装配名称或变换无效')
    unique(group.id)
    if (group.nativeSource) validateNativeSource(group.nativeSource)
    byId.set(group.id, group)
  }
  const checkParent = (parent?: number) => {
    let depth = 0
    while (parent !== undefined) {
      const group = byId.get(parent)
      if (!group || ++depth > 12) throw Error('子装配父级缺失、形成循环或超过 12 层')
      parent = group.parent
    }
  }
  for (const group of groups) checkParent(group.id)
  for (const instance of doc.instances) {
    const source = instance && revisions.get(instance.revisionId)
    if (
      !source ||
      !label(instance.name, 72) ||
      typeof instance.fixed !== 'boolean' ||
      typeof instance.hidden !== 'boolean' ||
      !validPose(instance) ||
      !configurations(source.part).includes(instance.configuration)
    )
      throw Error('零件实例、变换或配置无效')
    unique(instance.id)
    checkParent(instance.parent)
    instances.add(instance.id)
  }
  for (const mate of doc.mates) {
    const end = (ref: MateEnd) => ref && instances.has(ref.instance) && label(ref.ref, 128)
    if (
      !mate ||
      !['concentric', 'coincident', 'distance', 'angle'].includes(mate.kind) ||
      typeof mate.opposite !== 'boolean' ||
      !end(mate.a) ||
      !end(mate.b) ||
      mate.a.instance === mate.b.instance
    )
      throw Error('装配配合引用无效')
    if (mate.kind === 'distance' && (!Number.isFinite(mate.value) || Math.abs(mate.value) > mateDistanceLimit))
      throw Error('距离配合须为 ±100000 mm 内的数值')
    if (mate.kind === 'angle' && (!Number.isFinite(mate.value) || mate.value < 0 || mate.value > 180))
      throw Error('角度配合须在 0° 至 180° 之间')
    unique(mate.id)
  }
  for (const page of pages) {
    if (
      !page ||
      !page.sheet ||
      (page.instance !== undefined &&
        (!id(page.instance) ||
          page.instance >= doc.next ||
          (ids.has(page.instance) && !instances.has(page.instance))))
    )
      throw Error('工程图关联实例无效')
    unique(page.id)
    validateDrawing(page.sheet)
  }
  if (
    pages.some(
      (page) => page.instance !== undefined && !instances.has(page.instance) && ids.has(page.instance),
    )
  )
    throw Error('工程图关联实例无效')
  return doc.schemaVersion === 1 ? { ...doc, schemaVersion: 2 as const, groups, pages } : doc
}
export function insertInstance(
  doc: Assembly,
  revisionId: string,
  configuration?: string,
  parent?: number,
): Assembly {
  const revision = doc.revisions.find((item) => item.id === revisionId)
  if (!revision) throw Error('请选择要插入的零件修订')
  if (doc.instances.length >= instanceLimit) throw Error('单个装配最多支持 ' + instanceLimit + ' 个实例')
  const index = doc.instances.filter(
    (i) => doc.revisions.find((r) => r.id === i.revisionId)?.family === revision.family,
  ).length
  const next: Instance = {
    id: doc.next,
    parent,
    revisionId,
    configuration: configuration ?? revision.part.designTable?.active ?? defaultConfiguration,
    name: revision.part.name.slice(0, 64) + ' · ' + (index + 1),
    fixed: doc.instances.length === 0,
    hidden: false,
    position: [0, 0, 0],
    rotation: identity,
  }
  return { ...doc, next: doc.next + 1, instances: [...doc.instances, next] }
}

export function assemblyTree(doc: Assembly) {
  const byId = new Map((doc.groups ?? []).map((group) => [group.id, group]))
  function ancestors(parent?: number) {
    const path: AssemblyGroup[] = []
    while (parent !== undefined) {
      const group = byId.get(parent)!
      path.unshift(group)
      parent = group.parent
    }
    return path
  }
  const path = (entry: AssemblyGroup | Instance) => [
    ...ancestors(entry.parent).map((group) => group.name),
    entry.name,
  ]
  const hidden = (entry: AssemblyGroup | Instance) =>
    entry.hidden || ancestors(entry.parent).some((group) => group.hidden)
  function* entries(
    parent?: number,
    depth = 0,
  ): Generator<{ entry: AssemblyGroup | Instance; depth: number }> {
    for (const group of doc.groups ?? []) {
      if (group.parent !== parent) continue
      yield { entry: group, depth }
      yield* entries(group.id, depth + 1)
    }
    for (const instance of doc.instances) if (instance.parent === parent) yield { entry: instance, depth }
  }
  return { entries, ancestors, path, hidden }
}

function compose(parent: Pose, local: Pose): Pose {
  return { position: pointAt(parent, local.position), rotation: qMultiply(parent.rotation, local.rotation) }
}

export function appendSubassembly(doc: Assembly, input: Assembly, parent?: number) {
  const source = validateAssembly(input)
  if (!source.instances.length) throw Error('所选子装配没有零件实例')
  const root = (doc.groups ?? []).find((group) => group.id === parent)
  const placement: Pose = root ?? { position: [0, 0, 0], rotation: identity }
  const id = doc.next
  let next = id + 1
  const names = new Set(
    (doc.groups ?? []).filter((group) => group.parent === parent).map((group) => group.name),
  )
  let name = source.name
  for (let copy = 2; names.has(name); copy++) name = source.name.slice(0, 64) + ' · ' + copy
  const groups = [
    ...(doc.groups ?? []),
    {
      id,
      parent,
      name,
      hidden: false,
      nativeSource: source.nativeSource,
      position: placement.position,
      rotation: placement.rotation,
    },
  ]
  const revisions = [...doc.revisions]
  const revisionIds = new Map<string, string>()
  for (const revision of source.revisions) {
    const existing = revisions.find((r) => r.family === revision.family && r.revision === revision.revision)
    if (existing && (existing.number !== revision.number || encode(existing.part) !== encode(revision.part)))
      throw Error(revision.number + ' · ' + revision.revision + ' 与当前装配中的同名修订内容不同')
    if (existing) revisionIds.set(revision.id, existing.id)
    else {
      const id = revisions.some((r) => r.id === revision.id) ? crypto.randomUUID() : revision.id
      revisions.push({ ...revision, id })
      revisionIds.set(revision.id, id)
    }
  }
  const ids = new Map<number, number>()
  for (const entry of [...(source.groups ?? []), ...source.instances]) ids.set(entry.id, next++)
  const parentId = (parent?: number) => (parent === undefined ? id : ids.get(parent)!)
  for (const group of source.groups ?? [])
    groups.push({
      ...group,
      ...compose(placement, group),
      parent: parentId(group.parent),
      id: ids.get(group.id)!,
    })
  const instances = [
    ...doc.instances,
    ...source.instances.map((instance) => ({
      ...instance,
      ...compose(placement, instance),
      id: ids.get(instance.id)!,
      parent: parentId(instance.parent),
      revisionId: revisionIds.get(instance.revisionId)!,
    })),
  ]
  const mates = [
    ...doc.mates,
    ...source.mates.map((mate) => ({
      ...mate,
      id: next++,
      a: { ...mate.a, instance: ids.get(mate.a.instance)! },
      b: { ...mate.b, instance: ids.get(mate.b.instance)! },
    })),
  ]
  return validateAssembly({
    ...doc,
    schemaVersion: 2,
    next,
    groups,
    pages: doc.pages ?? [],
    revisions,
    instances,
    mates,
  })
}

export function moveGroup(doc: Assembly, group: AssemblyGroup, patch: Partial<Pose>) {
  const tree = assemblyTree(doc)
  const [x, y, z, w] = group.rotation
  const inverse: Quaternion = [-x, -y, -z, w]
  const moved = { ...group, ...patch }
  const delta = qMultiply(moved.rotation, inverse)
  const move = <T extends Pose & { parent?: number }>(entry: T): T =>
    tree.ancestors(entry.parent).includes(group)
      ? {
          ...entry,
          position: pointAt(moved, rotate(inverse, sub(entry.position, group.position))),
          rotation: qMultiply(delta, entry.rotation),
        }
      : entry
  return {
    ...doc,
    groups: doc.groups?.map((entry) => (entry === group ? moved : move(entry))),
    instances: doc.instances.map(move),
  }
}

export function bom(doc: Assembly) {
  const rows = new Map<
    string,
    { number: string; name: string; revision: string; configuration: string; quantity: number }
  >()
  for (const instance of doc.instances) {
    const source = doc.revisions.find((r) => r.id === instance.revisionId)!
    const key = JSON.stringify([source.family, source.revision, instance.configuration])
    const entry = rows.get(key)
    if (entry) entry.quantity++
    else
      rows.set(key, {
        number: source.number,
        name: source.part.name,
        revision: source.revision,
        configuration: configurationLabel(source.part, instance.configuration),
        quantity: 1,
      })
  }
  return [...rows.values()].sort(
    (a, b) =>
      a.number.localeCompare(b.number, 'zh-CN', { numeric: true }) ||
      a.revision.localeCompare(b.revision, 'zh-CN', { numeric: true }) ||
      a.configuration.localeCompare(b.configuration, 'zh-CN'),
  )
}

export function hierarchicalBom(doc: Assembly) {
  const tree = assemblyTree(doc)
  const rows = []
  for (const { entry } of tree.entries()) {
    if ('revisionId' in entry) continue
    rows.push({
      path: tree.path(entry).join(' / '),
      number: '',
      name: entry.name,
      revision: '',
      configuration: entry.nativeSource?.configuration ?? '',
      quantity: 1,
    })
    for (const row of bom({ ...doc, instances: doc.instances.filter((i) => i.parent === entry.id) }))
      rows.push({ path: tree.path(entry).join(' / '), ...row })
  }
  return [
    ...bom({ ...doc, instances: doc.instances.filter((i) => i.parent === undefined) }).map((row) => ({
      path: '',
      ...row,
    })),
    ...rows,
  ]
}

export function bomCsv(doc: Assembly, layered = false) {
  const rows = layered ? hierarchicalBom(doc) : bom(doc)
  return csvRows([
    [...(layered ? ['装配路径'] : []), '零件编号', '零件名称', '修订', '配置', '数量'],
    ...rows.map((row) => [
      ...('path' in row ? [String(row.path)] : []),
      row.number,
      row.name,
      row.revision,
      row.configuration,
      row.quantity,
    ]),
  ])
}
