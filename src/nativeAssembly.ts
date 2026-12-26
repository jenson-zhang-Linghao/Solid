import { Matrix4, Quaternion as ThreeQuaternion } from 'three/webgpu'
import {
  defaultConfiguration,
  groupLimit,
  instanceLimit,
  newAssembly,
  revisionLimit,
  validateAssembly,
  type Assembly,
  type AssemblyGroup,
  type AssemblyRevision,
  type Instance,
  type Pose,
  type Vec,
} from './assembly'
import { assemblyGeometry } from './assemblyGeometry'
import { cross, dot } from './assemblyMath'
import { fromBase64 } from './imported'
import {
  readNativeDocument,
  type NativeComponent,
  type NativeDefinition,
  type NativeDocument,
} from './nativeSolidWorks'
import { partFromStep, readStep } from './stepImport'

export type NativeAssembly = Extract<NativeDocument, { type: 'sldasm' }>

export function nativeAssemblySelection(document: NativeAssembly, definitions = document.definitions ?? []) {
  const suppressed = new Set<number>()
  const components = document.components.filter((node) => {
    if (node.state !== 'suppressed' && !suppressed.has(node.parent)) return true
    suppressed.add(node.id)
    return false
  })
  const assigned = new Set(definitions.flatMap((asset) => asset.instances))
  const parts = components.filter((node) => node.kind === 'part' && node.state !== 'missing')
  const gaps = parts.filter((node) => !assigned.has(node.id))
  return { parts, components, gaps, suppressed: suppressed.size }
}

export function nativePose(node: NativeComponent): Pose {
  const raw = node.transform
  if (!raw) throw Error(node.name + ' · 缺少根装配位姿')
  const [a, b, c, d, e, f, g, h, i, x, y, z, scale] = raw
  const u: Vec = [a, b, c],
    v: Vec = [d, e, f],
    w: Vec = [g, h, i]
  const errors = [
    scale - 1,
    dot(u, u) - 1,
    dot(v, v) - 1,
    dot(w, w) - 1,
    dot(u, v),
    dot(v, w),
    dot(w, u),
    dot(cross(u, v), w) - 1,
  ]
  if (errors.some((error) => !Number.isFinite(error) || Math.abs(error) > 1e-5))
    throw Error(node.name + ' · 位姿包含缩放、镜像或非正交变换')
  // MathTransform stores the transformed basis vectors in rows. Three.js takes column bases.
  const matrix = new Matrix4().set(a, d, g, 0, b, e, h, 0, c, f, i, 0, 0, 0, 0, 1)
  const rotation = new ThreeQuaternion().setFromRotationMatrix(matrix).normalize().toArray()
  return { position: [x, y, z], rotation }
}

export async function editableNativeAssembly(
  input: NativeAssembly,
  definitions: NativeDefinition[],
  signal: AbortSignal,
  progress: (message: string) => void,
) {
  const document = readNativeDocument({ ...input, definitions }) as NativeAssembly
  const plan = nativeAssemblySelection(document)
  const unsupported = plan.components.find((node) => node.kind === 'unknown' || node.state === 'missing')
  if (unsupported) throw Error(unsupported.name + ' · 请先补齐原生组件引用或确认组件类型')
  if (!plan.parts.length) throw Error('装配中没有可转换的零件实例')
  if (plan.gaps.length) throw Error(plan.gaps.length + ' 个实例仍缺少组件级 STEP')
  if (plan.parts.length > instanceLimit || plan.components.length - plan.parts.length > groupLimit)
    throw Error('超出可编辑装配的组件数量上限')
  const poses = new Map(plan.components.map((node) => [node.id, nativePose(node)]))
  const nodes = new Map(plan.components.map((node) => [node.id, node]))
  const revisions: AssemblyRevision[] = []
  const revisionIds = new Map<number, string>()
  const assets = definitions.filter((asset) => asset.instances.some((id) => nodes.has(id)))
  if (assets.length > revisionLimit) throw Error('超出可编辑装配的零件定义数量上限')
  for (const [index, asset] of assets.entries()) {
    const node = nodes.get(asset.instances.find((id) => nodes.has(id))!)!
    progress(`正在读取组件 ${index + 1} / ${assets.length} · ${node.name}`)
    try {
      const name = (node.file.replace(/\.sldprt$/i, '') || node.name).slice(0, 120)
      const result = await readStep(fromBase64(asset.step).buffer, signal)
      const part = partFromStep(name, result)
      if (node.file && /\.sldprt$/i.test(node.file))
        part.nativeSource = {
          file: node.file,
          configuration: node.configuration,
          version: document.source.version,
        }
      const id = crypto.randomUUID()
      revisions.push({ id, family: id, revision: 'A', number: name.slice(0, 64), part })
      for (const member of asset.instances) revisionIds.set(member, id)
    } catch (e) {
      if (signal.aborted) throw signal.reason
      throw Error(node.name + ' · ' + (e instanceof Error ? e.message : '组件几何读取失败'))
    }
  }
  const groups: AssemblyGroup[] = []
  const instances: Instance[] = []
  for (const node of plan.components) {
    const placement = {
      ...poses.get(node.id)!,
      id: node.id,
      parent: node.parent || undefined,
      name: node.name.trim().slice(0, 72),
      hidden: node.state === 'hidden',
    }
    if (node.kind === 'assembly')
      groups.push({
        ...placement,
        nativeSource: /\.sldasm$/i.test(node.file)
          ? { file: node.file, configuration: node.configuration, version: document.source.version }
          : undefined,
      })
    else
      instances.push({
        ...placement,
        revisionId: revisionIds.get(node.id)!,
        configuration: defaultConfiguration,
        fixed: false,
      })
  }
  const draft: Assembly = {
    ...newAssembly(),
    name:
      document.source.file
        .replace(/\.sldasm$/i, '')
        .trim()
        .slice(0, 72) || 'SolidWorks 装配',
    next: Math.max(...document.components.map((node) => node.id)) + 1,
    groups,
    instances,
    revisions,
    nativeSource: document.source,
  }
  const assembly = validateAssembly(draft)
  assemblyGeometry(assembly)
  const size = new Blob([JSON.stringify(assembly)]).size
  if (size > 64 * 1024 * 1024) throw Error('转换后的可编辑装配超过 64 MB')
  const notice =
    '已转入 ' +
    instances.length +
    ' 个可编辑实例' +
    (plan.suppressed ? ' · 已排除 ' + plan.suppressed + ' 个压缩组件或下级' : '')
  return { assembly, notice }
}
