// Portable output of the licensed SolidWorks desktop adapter.
export const nativeFormat = 'solid-native-solidworks'
export const nativeTypes = ['sldprt', 'sldasm', 'slddrw'] as const
export type NativeType = (typeof nativeTypes)[number]
export type NativeSource = { file: string; configuration: string; version: string }
export type NativeComponent = {
  id: number
  parent: number
  name: string
  file: string
  configuration: string
  kind: 'part' | 'assembly' | 'unknown'
  state: 'resolved' | 'hidden' | 'suppressed' | 'missing'
  // Root assembly coordinates. The first nine values are SolidWorks rotation
  // coefficients, then translation in mm, then uniform scale.
  transform?: number[]
}
export type NativeView = {
  name: string
  model: string
  configuration: string
  scale: number
  outline?: number[]
  dimensions?: string[][]
}
export type NativeSheet = {
  name: string
  width: number
  height: number
  scale: [number, number]
  views: NativeView[]
  dimensions?: string[][]
}
export type NativeDefinition = { instances: number[]; step: string }
type Common = { format: typeof nativeFormat; schemaVersion: 1; source: NativeSource; warnings: string[] }
export type NativeDocument = Common &
  (
    | { type: 'sldprt'; step: string }
    | { type: 'sldasm'; step?: string; components: NativeComponent[]; definitions?: NativeDefinition[] }
    | { type: 'slddrw'; pdf: string; sheets: NativeSheet[] }
  )
const mib = 1024 * 1024
export const nativeLimits = { input: 160 * mib, files: 256, package: 50 * mib, step: 20 * mib, pdf: 30 * mib }
export const nativeType = (name: string): NativeType | undefined =>
  nativeTypes.find((ext) => name.toLowerCase().endsWith('.' + ext))
export const nativePackageName = (name: string) => /\.solidworks\.json$/i.test(name)
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const label = (value: unknown, max = 200): value is string =>
  typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value)
const basename = (value: unknown): value is string =>
  label(value) && !/[\\/:]/.test(value) && !['.', '..'].includes(value)
const finite = (value: unknown, min = -1e9, max = 1e9): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
const vector = (v: unknown, length: number) =>
  Array.isArray(v) && v.length === length && v.every((n) => finite(n))

export function validateNativeSource(value: unknown): asserts value is NativeSource {
  if (
    !isRecord(value) ||
    !basename(value.file) ||
    !value.file ||
    !nativeType(value.file) ||
    !label(value.configuration) ||
    !label(value.version, 80)
  )
    throw Error('SolidWorks 来源信息无效')
}
function payload(value: unknown, limit: number, magic: string) {
  if (
    typeof value !== 'string' ||
    value.length < 20 ||
    value.length > Math.ceil(limit / 3) * 4 ||
    value.length % 4 !== 0 ||
    /[^A-Za-z0-9+/=]/.test(value)
  )
    return false
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  if (value.indexOf('=') !== (padding ? value.length - padding : -1) || value.length * 0.75 - padding > limit)
    return false
  return atob(value.slice(0, 32))
    .replace(/^\u00ef\u00bb\u00bf/, '')
    .startsWith(magic)
}
function validComponents(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > 12000) return false
  // Adapter traverses in preorder. Parent-before-child also excludes cycles.
  const parents = new Map<number, { kind: string; depth: number }>()
  for (const node of raw) {
    if (
      !isRecord(node) ||
      !Number.isSafeInteger(node.id) ||
      !finite(node.id, 1, 1e9) ||
      parents.has(node.id) ||
      !Number.isSafeInteger(node.parent) ||
      !finite(node.parent, 0, 1e9) ||
      !label(node.name) ||
      !node.name ||
      !basename(node.file) ||
      !label(node.configuration) ||
      (node.kind !== 'part' && node.kind !== 'assembly' && node.kind !== 'unknown') ||
      (node.state !== 'resolved' &&
        node.state !== 'hidden' &&
        node.state !== 'suppressed' &&
        node.state !== 'missing') ||
      (node.transform !== undefined &&
        (!vector(node.transform, 13) || !finite(Math.abs((node.transform as number[])[12]), 1e-8, 1e8)))
    )
      return false
    const parent = parents.get(node.parent)
    if (node.parent !== 0 && (!parent || parent.kind === 'part' || parent.depth >= 32)) return false
    parents.set(node.id, { kind: node.kind, depth: (parent?.depth ?? 0) + 1 })
  }
  return true
}
function validSheets(raw: unknown) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 200) return false
  const names = new Set<string>()
  let total = 0
  let dimensions = 0
  function validDimensions(value: unknown) {
    if (value === undefined) return true
    if (!Array.isArray(value) || value.length + dimensions > 12000) return false
    dimensions += value.length
    return value.every(
      (item) => Array.isArray(item) && item.length === 10 && item.every((field) => label(field, 500)),
    )
  }
  for (const sheet of raw) {
    if (
      !isRecord(sheet) ||
      !label(sheet.name) ||
      !sheet.name ||
      names.has(sheet.name) ||
      !finite(sheet.width, 0.1, 1e6) ||
      !finite(sheet.height, 0.1, 1e6) ||
      !Array.isArray(sheet.scale) ||
      sheet.scale.length !== 2 ||
      !sheet.scale.every((n) => finite(n, 1e-8, 1e6)) ||
      !Array.isArray(sheet.views) ||
      !validDimensions(sheet.dimensions)
    )
      return false
    total += sheet.views.length
    if (
      total > 10000 ||
      !sheet.views.every(
        (view) =>
          isRecord(view) &&
          label(view.name) &&
          !!view.name &&
          basename(view.model) &&
          label(view.configuration) &&
          finite(view.scale, 1e-8, 1e8) &&
          (view.outline === undefined || vector(view.outline, 4)) &&
          validDimensions(view.dimensions),
      )
    )
      return false
    names.add(sheet.name)
  }
  return true
}
function validDefinitions(raw: unknown, components: NativeComponent[]) {
  if (!Array.isArray(raw) || raw.length > 96) return false
  const nodes = new Map(components.map((entry) => [entry.id, entry]))
  const assigned = new Set<number>()
  for (const entry of raw) {
    if (!isRecord(entry) || !Array.isArray(entry.instances) || !entry.instances.length ||
      !payload(entry.step, nativeLimits.step, 'ISO-10303-21;')) return false
    const first = nodes.get(entry.instances[0])
    for (const id of entry.instances) {
      const node = nodes.get(id)
      if (!node || node.kind !== 'part' || !['resolved', 'hidden'].includes(node.state) ||
        node.file.toLowerCase() !== first?.file.toLowerCase() || node.configuration !== first?.configuration || assigned.has(id)) return false
      assigned.add(id)
    }
  }
  return true
}
export function readNativeDocument(value: unknown): NativeDocument {
  if (
    !isRecord(value) ||
    value.format !== nativeFormat ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.warnings) ||
    value.warnings.length > 100 ||
    !value.warnings.every((w) => label(w, 300))
  )
    throw Error('请选择有效的 SolidWorks 交换包')
  validateNativeSource(value.source)
  if (nativeType(value.source.file) !== value.type) throw Error('SolidWorks 文件类型与交换包不一致')
  if (value.type === 'sldprt') {
    if (!payload(value.step, nativeLimits.step, 'ISO-10303-21;'))
      throw Error('零件精确几何数据无效或超过上限')
  } else if (value.type === 'sldasm') {
    if (!validComponents(value.components)) throw Error('装配层级、引用或位姿无效')
    if (value.definitions !== undefined && !validDefinitions(value.definitions, value.components as NativeComponent[]))
      throw Error('装配的组件 STEP 与实例绑定无效')
    if (value.step !== undefined && !payload(value.step, nativeLimits.step, 'ISO-10303-21;'))
      throw Error('装配精确几何数据无效或超过上限')
    if (value.step === undefined && !value.warnings.length && !(value.definitions as NativeDefinition[] | undefined)?.length)
      throw Error('装配交换包未说明几何缺失的原因')
  } else if (value.type === 'slddrw') {
    if (!validSheets(value.sheets) || !payload(value.pdf, nativeLimits.pdf, '%PDF-'))
      throw Error('工程图图纸、视图或 PDF 数据无效')
  } else throw Error('不支持该 SolidWorks 文件类型')
  return value as NativeDocument
}
