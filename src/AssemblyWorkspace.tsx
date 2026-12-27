import { formatMessage, ui } from './i18n'
import { LanguagePicker } from './LanguagePicker'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  Box,
  ChevronLeft,
  ClipboardList,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  FolderOpen,
  Layers,
  Link2,
  Lock,
  Plus,
  Redo2,
  Save,
  ScanLine,
  FileText,
  Trash2,
  Undo2,
  Unlock,
  X,
} from 'lucide-react'
import { Euler, Quaternion as ThreeQuaternion } from 'three/webgpu'
import {
  appendSubassembly,
  assemblyTree,
  bom,
  bomCsv,
  configurationLabel,
  configurations,
  hierarchicalBom,
  insertInstance,
  instanceLimit,
  mateLimit,
  newAssembly,
  moveGroup,
  revisionLimit,
  validateAssembly,
  type Assembly,
  type AssemblyRevision,
  type Instance,
  type Mate,
  type Pose,
  type Quaternion,
  type Vec,
} from './assembly'
import { assemblyExample } from './assemblyExample'
import { assemblyGeometry, geometry, sceneAssembly } from './assemblyGeometry'
import { add, qMultiply, qRotation } from './assemblyMath'
import { mateDiagnostics, mateResolved, movement, solveAssembly, type MateSide } from './assemblySolver'
import { AssemblyViewport } from './AssemblyViewport'
import { MateEditor, mateNames, type MatePick } from './MateEditor'
import { isAssembly, type CloudDraft, type CloudSnapshot, type CloudTarget } from './cloud'
import { CloudLibrary } from './CloudLibrary'
import { useCloudDraft } from './useCloudDraft'
import { RecoveryPanel } from './RecoveryPanel'
import { downloadBlob } from './drawingPdf'
import {
  listVersions,
  loadVersion,
  clearRecovery,
  recoveryBaseline,
  readAssemblyBackup,
  readAssemblyDocument,
  readAssemblyPrevious,
  stageRecovery,
  writeAssemblyDocument,
  type Revision,
} from './library'
import { decode, encode, type Part } from './project'
import { AssemblyDrawings } from './AssemblyDrawings'
import './assembly.css'

export type AssemblySource = {
  part: Part
  cloud?: CloudTarget
  document?: Assembly
  notice?: string
  assemblyTarget?: CloudTarget
  draft?: CloudDraft
}
type Interference = { a: number; b: number; volume: number }
type Inspection = { running?: boolean; pairs?: Interference[]; error?: string }
type Modal = 'insert' | 'mate' | 'bom' | 'drawing' | 'cloud' | 'recovery'
type Incoming = { part: Part; family?: string; number: string; revision: string }
const stableEmpty = newAssembly()
const emptyPair: number[] = []
const rounded = (value: number) => +value.toFixed(4)
const radians = Math.PI / 180
const assemblyFileLimit = 64 * 1024 * 1024
const publicDemo = import.meta.env.MODE === 'demo'
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
function serialize(doc: Assembly) {
  const data = JSON.stringify(doc)
  if (new Blob([data]).size > assemblyFileLimit) throw Error('装配文件超过 64 MB')
  return data
}
function validated(input: Assembly, seed?: number, anchor?: Set<number>) {
  const doc = validateAssembly(input)
  const { references } = assemblyGeometry(doc)
  const mates = doc.mates.filter((mate) => mateResolved(mate, references))
  if (seed !== undefined && !mates.some((mate) => mate.id === seed))
    throw Error('请选择当前模型中的配合面或轴')
  const fixed = new Set(doc.instances.filter((i) => i.fixed).map((i) => i.id))
  const instances = anchor
    ? doc.instances.map((i) => (anchor.has(i.id) ? { ...i, fixed: true } : i))
    : doc.instances
  const result = solveAssembly({ ...doc, mates, instances }, references, seed)
  if (result.issues.length)
    throw Error('已保留上一次可用位姿。' + result.issues.map((issue) => '配合 ' + issue.id + ' · ' + issue.text).join('，'))
  return validateAssembly({
    ...result.doc,
    mates: doc.mates,
    instances: anchor
      ? result.doc.instances.map((i) => ({ ...i, fixed: fixed.has(i.id) }))
      : result.doc.instances,
  })
}
function poseForm(item: Pose & { id: number; fixed?: boolean }, update: (patch: Partial<Pose>) => void) {
  const angles = new Euler().setFromQuaternion(new ThreeQuaternion(...item.rotation))
  const names = ['X', 'Y', 'Z']
  const submit = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault()
    const data = new FormData(ev.currentTarget)
    const position = names.map((n) => Number(data.get(n))) as Vec
    const [x, y, z] = names.map((n) => Number(data.get('R' + n)) * radians)
    const rotation = new ThreeQuaternion().setFromEuler(new Euler(x, y, z)).toArray() as Quaternion
    update({ position, rotation })
  }
  return (
    <form
      className="assembly-form pose-form"
      onSubmit={submit}
      key={JSON.stringify([item.id, item.position, item.rotation, item.fixed])}
    >
      <div className="assembly-coordinate-row">
        {names.map((n, i) => (
          <label key={n}>
            {n}（mm）
            <input
              disabled={item.fixed}
              name={n}
              type="number"
              required
              min={-100000}
              max={100000}
              step="any"
              defaultValue={rounded(item.position[i])}
              aria-label={ui('位置 ' + n)}
            />
          </label>
        ))}
      </div>
      <div className="assembly-coordinate-row">
        {angles
          .toArray()
          .slice(0, 3)
          .map((angle, i) => (
            <label key={i}>
              R{ui(names[i])}（°）
              <input
                disabled={item.fixed}
                name={'R' + names[i]}
                type="number"
                required
                step="any"
                defaultValue={rounded(Number(angle) / radians)}
                aria-label={ui('旋转 ' + names[i])}
              />
            </label>
          ))}
      </div>
      <button disabled={item.fixed} type="submit">
        {ui('应用位置')}
      </button>
    </form>
  )
}

export function AssemblyWorkspace({
  source,
  exit,
  openCloud,
  localAssembly,
}: {
  source: AssemblySource
  exit: () => void
  openCloud: (snapshot: CloudSnapshot) => void
  localAssembly: () => void
}) {
  const [doc, setDoc] = useState(stableEmpty)
  const [target, setTarget] = useState(source.assemblyTarget)
  const [cloudSaved, setCloudSaved] = useState<Assembly>()
  const readOnly = target?.project.role === 'viewer'
  const dirty = !!target && !!cloudSaved && cloudSaved !== doc
  const draftStatus = useCloudDraft(doc, dirty, cloudSaved ? target : undefined, source.draft)
  useEffect(() => {
    if (target?.project.actor)
      history.replaceState(
        null,
        '',
        location.pathname +
          location.search +
          '#' +
          new URLSearchParams({ project: target.project.id, revision: target.revision.id }),
      )
  }, [target])
  const active = useRef(doc)
  const stored = useRef<string | undefined>(undefined)
  const validStored = useRef(true)
  const pauseSave = useRef(false)
  const writes = useRef(Promise.resolve())
  const [recoveryId] = useState(() => crypto.randomUUID())
  const volatileEdits = useRef(false)
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState('')
  const [saveStatus, setSaveStatus] = useState('')
  const [hasBackup, setHasBackup] = useState(false)
  const [past, setPast] = useState<Assembly[]>([])
  const [future, setFuture] = useState<Assembly[]>([])
  const [selected, select] = useState(0)
  const [fitKey, fit] = useState(0)
  const [modal, setModal] = useState<Modal>()
  const [picking, setPicking] = useState<MateSide>()
  const [matePick, setMatePick] = useState<MatePick>()
  const [located, setLocated] = useState<number>()
  const [editing, edit] = useState<Mate>()
  const [inspection, setInspection] = useState<Inspection>()
  const [emphasis, setEmphasis] = useState(emptyPair)
  const [ghost, setGhost] = useState<Assembly>()
  const preview = useRef<Assembly>(undefined)
  const [catalog, setCatalog] = useState('')
  const [catalogConfig, setCatalogConfig] = useState('')
  const [incoming, setIncoming] = useState<Incoming>()
  const [insertError, setInsertError] = useState('')
  const [versions, setVersions] = useState<Revision[]>([])
  const [versionId, setVersionId] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [layered, setLayered] = useState(false)
  const openInput = useRef<HTMLInputElement>(null)
  const subassemblyInput = useRef<HTMLInputElement>(null)
  const partInput = useRef<HTMLInputElement>(null)
  const scan = useRef<Worker | null>(null)
  const scanTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const { members, references } = useMemo(() => assemblyGeometry(doc), [doc.instances, doc.revisions])
  const diagnostics = useMemo(() => mateDiagnostics(doc, references), [doc, references])
  const tree = useMemo(() => assemblyTree(doc), [doc])
  const free = useMemo(() => movement(doc, references), [doc, references])
  const scene = useMemo(() => sceneAssembly(ghost ?? doc, members, emphasis), [doc, ghost, members, emphasis])
  const item = doc.instances.find((i) => i.id === selected)
  const locatedMate = doc.mates.find((m) => m.id === located)
  const locatedIssue = locatedMate && diagnostics.get(locatedMate.id)
  const group = doc.groups?.find((i) => i.id === selected)
  const insertionParent = group?.id ?? item?.parent
  const revision = doc.revisions.find((r) => r.id === item?.revisionId)
  const insertion = doc.revisions.find((r) => r.id === catalog) ?? doc.revisions[0]
  const insertConfig =
    insertion &&
    (configurations(insertion.part).includes(catalogConfig)
      ? catalogConfig
      : (insertion.part.designTable?.active ?? configurations(insertion.part)[0]))

  function show(next?: Modal) {
    setPicking(undefined)
    setMatePick(undefined)
    setModal(next)
  }
  function requestMatePick(side?: MateSide) {
    setMatePick(undefined)
    setPicking(side)
  }
  function chooseMateEnd(id: number, triangle?: number) {
    select(id)
    if (!picking) return
    const start = scene.triangleStarts.get(id)
    const ref = triangle !== undefined && start !== undefined
      ? members.get(id)?.faceReferences[triangle - start] : undefined
    setMatePick({ side: picking, instance: id, ref })
    setPicking(undefined)
  }
  function focusMate(mate: Mate) {
    stopScan()
    setInspection(undefined)
    setEmphasis([mate.a.instance, mate.b.instance])
    fit((n) => n + 1)
  }
  function locateMate(mate: Mate) {
    setLocated(mate.id)
    const side = diagnostics.get(mate.id)?.sides?.[0] ?? 'a'
    select(mate[side].instance)
    focusMate(mate)
  }

  useEffect(() => {
    if (source.assemblyTarget && source.document) {
      try {
        const base = validateAssembly(source.document)
        assemblyGeometry(base)
        const restored =
          source.draft && isAssembly(source.draft.document) ? validated(source.draft.document) : base
        setCloudSaved(base)
        active.current = restored
        setDoc(restored)
        select(
          restored.groups?.find((item) => item.parent === undefined)?.id ?? restored.instances[0]?.id ?? 0,
        )
      } catch (e) {
        setStatus('无法打开云端装配 · ' + message(e))
      }
      setLoading(false)
      return () => {
        scan.current?.terminate()
        clearTimeout(scanTimer.current)
      }
    }
    let alive = true
    Promise.all([readAssemblyDocument(), readAssemblyBackup(), readAssemblyPrevious()])
      .then(([raw, backup, previous]) => {
        if (!alive) return
        stored.current = raw
        setHasBackup(backup !== undefined)
        if (!source.document && raw === undefined) return
        let restored: Assembly
        try {
          restored = validated(source.document ?? JSON.parse(raw!))
        } catch (error) {
          if (source.document) throw error
          validStored.current = false
          pauseSave.current = true
          const fallback = [previous, backup].flatMap((candidate) => {
            if (!candidate) return []
            try { return [validated(JSON.parse(candidate))] } catch { return [] }
          })[0]
          if (!fallback) throw error
          restored = fallback
          setStatus('已打开最后有效装配，自动保存已暂停')
        }
        const serialized = serialize(restored)
        if (source.document) {
          if (raw !== undefined) {
            try {
              setPast([validated(JSON.parse(raw))])
            } catch {
              validStored.current = false
            }
          } else setPast([stableEmpty])
          setStatus(source.notice ?? '已转入可编辑装配')
          save(restored, serialized, true)
        } else if (pauseSave.current) setSaveStatus('待手动保存')
        else if ((JSON.parse(raw!) as Assembly).schemaVersion === 1) {
          save(restored, serialized)
          setStatus('已打开旧版装配并升级存档')
        } else setSaveStatus('已保存到本机')
        active.current = restored
        setDoc(restored)
        select(restored.groups?.find((i) => i.parent === undefined)?.id ?? restored.instances[0]?.id ?? 0)
      })
      .catch((e) => {
        if (alive) {
          pauseSave.current = true
          setStatus('无法打开本机装配 · ' + message(e))
        }
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
      scan.current?.terminate()
      clearTimeout(scanTimer.current)
    }
  }, [])
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (!volatileEdits.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [])
  useEffect(() => {
    if (modal !== 'insert') return
    let alive = true
    listVersions()
      .then((rows) => {
        if (alive) setVersions(rows)
      })
      .catch(() => {
        if (alive) setInsertError('无法读取本机版本库，仍可从文件插入')
      })
    return () => {
      alive = false
    }
  }, [modal])
  function stopScan() {
    scan.current?.terminate()
    scan.current = null
    clearTimeout(scanTimer.current)
  }
  function save(value = active.current, raw = serialize(value), keepPrevious = false, manual = false) {
    setSaveStatus('保存中…')
    if (raw !== stored.current) volatileEdits.current = true
    const write = writes.current.then(async () => {
      let durable = raw === stored.current
      if (!durable) {
        try {
          await stageRecovery('assembly', { id: recoveryId, time: Date.now(), name: value.name, data: raw })
          durable = true
        } catch { /* Try the primary save even when the journal is full. */ }
      }
      try {
        if (!pauseSave.current || manual) {
          await writeAssemblyDocument(raw, stored.current, keepPrevious, validStored.current)
          if (keepPrevious && validStored.current && stored.current !== undefined) setHasBackup(true)
          stored.current = raw
          validStored.current = true
          pauseSave.current = false
          durable = true
          await clearRecovery('assembly', recoveryId)
          if (active.current === value) setSaveStatus('已保存到本机')
        } else if (durable) {
          if (active.current === value) setSaveStatus('未提交副本已保留 · 待手动保存')
        } else throw Error('本机空间不足')
      } catch (error) {
        pauseSave.current = true
        if (active.current === value)
          setSaveStatus('保存失败 · ' + message(error) +
            (durable ? ' · 未提交副本已保留' : ' · 修改仅在当前窗口，请导出装配'))
      } finally {
        if (active.current === value) volatileEdits.current = !durable
      }
    })
    writes.current = write.catch(() => {})
  }
  function publish(next: Assembly, fitView = false, raw = serialize(next), keepPrevious = false) {
    active.current = next
    setDoc(next)
    stopScan()
    setInspection(undefined)
    setEmphasis(emptyPair)
    setLocated(undefined)
    preview.current = undefined
    setGhost(undefined)
    if (fitView) fit((n) => n + 1)
    if (!target) save(next, raw, keepPrevious)
  }
  function commit(next: Assembly, fitView = false, seed?: number, anchor?: Set<number>) {
    if (readOnly) throw Error('只读修订')
    const solved = validated(next, seed, anchor)
    remember(solved, fitView)
  }
  function remember(solved: Assembly, fitView = false, keepPrevious = false) {
    const raw = serialize(solved)
    const previous = active.current
    setPast((old) => [...old.slice(-29), previous])
    setFuture([])
    setStatus('')
    publish(solved, fitView, raw, keepPrevious)
  }
  function change(next: Assembly, fitView = false) {
    try {
      commit(next, fitView)
      return true
    } catch (e) {
      setStatus(message(e))
      return false
    }
  }
  function saveDrawings(next: Assembly) {
    try {
      if (readOnly) return false
      remember(validateAssembly(next))
      return true
    } catch (e) {
      setStatus(message(e))
      return false
    }
  }
  async function restorePrevious() {
    try {
      const raw = await readAssemblyBackup()
      if (raw === undefined) return
      const next = validated(JSON.parse(raw))
      remember(next, true, true)
      select(next.instances[0]?.id ?? 0)
      setStatus('已切换本机装配存档')
    } catch (e) {
      setStatus('无法恢复转入前的装配 · ' + message(e))
    }
  }
  function undo(redo = false) {
    const next = (redo ? future : past).at(-1)
    if (!next) return
    const previous = active.current
    if (redo) {
      setFuture((old) => old.slice(0, -1))
      setPast((old) => [...old, previous])
    } else {
      setPast((old) => old.slice(0, -1))
      setFuture((old) => [...old, previous])
    }
    if (![...(next.groups ?? []), ...next.instances].some((i) => i.id === selected))
      select(next.instances[0]?.id ?? 0)
    setStatus('')
    publish(next, true)
  }
  function replace(next: Assembly) {
    if (change(next, true)) select(next.instances[0]?.id ?? 0)
  }
  function updateInstance(patch: Partial<Instance>) {
    if (!item) return
    const changed = change({
      ...doc,
      instances: doc.instances.map((i) => (i === item ? { ...i, ...patch } : i)),
    })
    if (changed && (patch.revisionId || patch.configuration)) {
      const updated = assemblyGeometry(active.current).references
      const lost = active.current.mates.filter(
        (m) => [m.a.instance, m.b.instance].includes(item.id) && !mateResolved(m, updated),
      ).length
      if (lost) setStatus(lost + ' 项配合待修复，点击配合重新选择引用')
    }
    if (
      changed &&
      (patch.position || patch.rotation) &&
      doc.mates.some((m) => m.a.instance === item.id || m.b.instance === item.id)
    )
      setStatus('位置已按配合求解')
  }
  function updateGroup(patch: Partial<Pose>) {
    if (!group) return
    try {
      const next = moveGroup(doc, group, patch)
      const anchored = new Set(
        doc.instances.filter((entry, i) => entry !== next.instances[i]).map((entry) => entry.id),
      )
      commit(next, true, undefined, anchored)
    } catch (e) {
      setStatus(message(e))
    }
  }
  function deleteGroup() {
    if (!group) return
    const under = (entry: { parent?: number }) => tree.ancestors(entry.parent).includes(group)
    const instances = doc.instances.filter((entry) => !under(entry))
    const removed = doc.instances.length - instances.length
    if (!window.confirm(formatMessage('移除「{0}」及下属的 {1} 个零件实例？', group.name, removed))) return
    const ids = new Set(instances.map((entry) => entry.id))
    const groups = doc.groups?.filter((entry) => entry !== group && !under(entry))
    const mates = doc.mates.filter((mate) => ids.has(mate.a.instance) && ids.has(mate.b.instance))
    if (change({ ...doc, groups, instances, mates }, true)) select(group.parent ?? 0)
  }
  function deleteInstance() {
    if (!item) return
    const mates = doc.mates.filter((m) => m.a.instance !== item.id && m.b.instance !== item.id)
    const removed = doc.mates.length - mates.length
    if (
      !window.confirm(removed
        ? formatMessage('移除「{0}」及关联的 {1} 项配合？', item.name, removed)
        : formatMessage('移除「{0}」？', item.name))
    )
      return
    const instances = doc.instances.filter((i) => i !== item)
    if (change({ ...doc, instances, mates }, true)) select(instances[0]?.id ?? 0)
  }
  function showInsert(replaceRevision = false) {
    setReplacing(replaceRevision)
    setIncoming(undefined)
    setInsertError('')
    show('insert')
  }
  function placeInserted(next: Assembly) {
    const instance = next.instances.at(-1)!
    if (scene.shape.pos.length) {
      const source = next.revisions.find((r) => r.id === instance.revisionId)!
      const local = geometry(source.part, instance.configuration).shape.pos
      let right = -Infinity,
        left = Infinity
      for (let i = 0; i < scene.shape.pos.length; i += 3) right = Math.max(right, scene.shape.pos[i])
      for (let i = 0; i < local.length; i += 3) left = Math.min(left, local[i])
      const x = right - left + 12
      if (Math.abs(x) <= 100000) instance.position = [x, 0, 0]
    }
    commit(next, true)
    select(instance.id)
    show(undefined)
  }
  function insertExisting(id: string, configuration?: string) {
    try {
      placeInserted(insertInstance(doc, id, configuration, insertionParent))
    } catch (e) {
      setInsertError(message(e))
    }
  }
  function stage(part: Part, family?: string, revision = 'A', number = part.name) {
    geometry(part, part.designTable?.active ?? configurations(part)[0])
    setIncoming({ part, family, number: number.slice(0, 64), revision: revision.slice(0, 64) })
    setInsertError('')
  }
  function insertNew() {
    if (!incoming) return
    try {
      const number = incoming.number.trim(),
        revision = incoming.revision.trim()
      if (!number || !revision) throw Error('请填写零件编号与修订')
      const original =
        replacing && item ? doc.revisions.find((revision) => revision.id === item.revisionId) : undefined
      const family = original?.family ?? incoming.family ?? 'local/' + number
      const known = doc.revisions.find((r) => r.family === family && r.revision === revision)
      if (known) {
        if (encode(known.part) !== encode(incoming.part))
          throw Error('该零件修订已生成快照，请使用新的修订号')
      }
      if (!known && doc.revisions.length >= revisionLimit)
        throw Error('装配中最多可登记 ' + revisionLimit + ' 个修订')
      const registered: AssemblyRevision = known ?? {
        id: crypto.randomUUID(),
        family,
        number: original?.number ?? number,
        revision,
        part: structuredClone(incoming.part),
      }
      const updated = known ? doc : { ...doc, revisions: [...doc.revisions, registered] }
      if (item && original) {
        const choices = configurations(registered.part)
        const config = choices.includes(item.configuration)
          ? item.configuration
          : (registered.part.designTable?.active ?? choices[0])
        commit(
          {
            ...updated,
            instances: doc.instances.map((i) =>
              i === item ? { ...i, revisionId: registered.id, configuration: config } : i,
            ),
          },
          true,
        )
        show(undefined)
      } else placeInserted(insertInstance(updated, registered.id, undefined, insertionParent))
    } catch (e) {
      setInsertError(message(e))
    }
  }
  function applyMate(mate: Mate) {
    const exists = doc.mates.some((m) => m.id === mate.id)
    try {
      const next = exists
        ? { ...doc, mates: doc.mates.map((m) => (m.id === mate.id ? mate : m)) }
        : { ...doc, next: doc.next + 1, mates: [...doc.mates, mate] }
      commit(next, true, mate.id)
      show(undefined)
      return ''
    } catch (e) {
      focusMate(mate)
      return message(e)
    }
  }
  function drag(id: number, shift: Vec, rotation: Vec) {
    if (readOnly) return
    const linear = Math.hypot(...shift) > 0
    if (!(linear ? free.linear : free.angular).get(id)) return
    const instances = (preview.current?.instances ?? doc.instances).map((item) =>
      item.id === id
        ? {
            ...item,
            position: add(item.position, shift),
            rotation: qMultiply(qRotation(rotation), item.rotation),
          }
        : item,
    )
    const candidate = solveAssembly(
      { ...doc, instances, mates: doc.mates.filter((m) => mateResolved(m, references)) },
      references,
    )
    if (!candidate.issues.length) {
      preview.current = { ...candidate.doc, mates: doc.mates }
      setGhost(preview.current)
    }
  }
  function finishDrag(commitMove: boolean) {
    const next = preview.current
    preview.current = undefined
    setGhost(undefined)
    if (next && commitMove) change(next)
  }
  function checkInterference() {
    stopScan()
    setEmphasis(emptyPair)
    setLocated(undefined)
    let worker: Worker
    try {
      worker = new Worker(new URL('./interference.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      setInspection({ error: '无法启动干涉检查工作线程' })
      return
    }
    scan.current = worker
    setInspection({ running: true })
    function complete(result: Inspection) {
      if (scan.current !== worker) return
      stopScan()
      setInspection(result)
    }
    scanTimer.current = setTimeout(() => complete({ error: '干涉检查超时' }), 45000)
    worker.onmessage = ({ data }) => complete(data.error ? { error: data.error } : { pairs: data.pairs })
    worker.onerror = () => complete({ error: '无法加载干涉检查内核' })
    worker.postMessage(doc)
  }

  return (
    <main className="assembly-app">
      <input
        hidden
        ref={openInput}
        type="file"
        accept=".json"
        aria-label={ui('打开装配文件')}
        onChange={async (e) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (!file) return
          try {
            if (file.size > assemblyFileLimit) throw Error('请选择 64 MB 以内的装配文件')
            const next = JSON.parse(await file.text())
            replace(next)
          } catch (err) {
            setStatus('无法打开装配 · ' + message(err))
          }
        }}
      />
      <input
        hidden
        ref={subassemblyInput}
        type="file"
        accept=".json"
        aria-label={ui('打开子装配文件')}
        onChange={async (e) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (!file) return
          try {
            if (file.size > assemblyFileLimit) throw Error('请选择 64 MB 以内的装配文件')
            const child = JSON.parse(await file.text())
            const current = active.current
            const parent = current.groups?.some((g) => g.id === insertionParent) ? insertionParent : undefined
            if (change(appendSubassembly(current, child, parent), true)) select(current.next)
          } catch (err) {
            setStatus('无法插入子装配 · ' + message(err))
          }
        }}
      />
      <input
        hidden
        ref={partInput}
        type="file"
        accept=".json"
        aria-label={ui('打开零件文件')}
        onChange={async (e) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (!file) return
          try {
            if (file.size > 42 * 1024 * 1024) throw Error('请选择 42 MB 以内的零件文件')
            stage(decode(await file.text()).part)
          } catch (err) {
            setInsertError('无法读取零件 · ' + message(err))
          }
        }}
      />
      <header className="assembly-header" inert={!!picking}>
        <button onClick={exit}>
          <ChevronLeft size={17} />
          {ui('返回零件')}
        </button>
        <i />
        <Layers size={20} />
        <strong>{ui('装配体')}</strong>
        <input
          aria-label={ui('装配名称')}
          key={doc.name}
          maxLength={72}
          defaultValue={doc.name}
          disabled={loading || readOnly}
          onBlur={(e) => {
            const name = e.currentTarget.value.trim()
            if (name && name !== doc.name) change({ ...doc, name })
            else e.currentTarget.value = doc.name
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
        <span className="grow" />
        <LanguagePicker />
        <button title={ui('撤销')} aria-label={ui('撤销')} disabled={readOnly || !past.length} onClick={() => undo()}>
          <Undo2 size={17} />
        </button>
        <button
          title={ui('重做')}
          aria-label={ui('重做')}
          disabled={readOnly || !future.length}
          onClick={() => undo(true)}
        >
          <Redo2 size={17} />
        </button>
        <i />
        {!target && (
          <button disabled={loading} onClick={() => replace({ ...newAssembly(), name: ui('装配体') })}>
            <FilePlus2 size={17} />
            {ui('新建')}
          </button>
        )}
        {!target && (
          <button disabled={loading} onClick={() => openInput.current?.click()}>
            <FolderOpen size={17} />
            {ui('打开装配')}
          </button>
        )}
        {!readOnly && (
          <button disabled={loading} onClick={() => (target ? show('cloud') : save(active.current, undefined, false, true))}>
            <Save size={17} />
            {ui(target ? '保存云端修订' : '保存')}
          </button>
        )}
        {!target && <button disabled={loading} onClick={() => show('recovery')}>{ui('备份与恢复')}</button>}
        {!publicDemo && (!readOnly || target?.project.actor) && (
          <button disabled={loading} onClick={() => show('cloud')}>
            {ui('在线工程库')}
          </button>
        )}
        {target && (
          <span>
            {ui(readOnly ? '只读修订' : '云端修订')} {target.revision.seq}
          </span>
        )}
        {hasBackup && (
          <button disabled={loading || saveStatus === '保存中…'} onClick={restorePrevious}>
            {ui('切换上次装配')}
          </button>
        )}
        <button
          disabled={loading}
          onClick={() =>
            downloadBlob(
              new Blob([serialize(doc)], { type: 'application/json' }),
              doc.name + '.solid-assembly.json',
            )
          }
        >
          <Download size={17} />
          {ui('导出装配')}
        </button>
      </header>
      <nav className="assembly-tools" aria-label={ui('装配工具')} inert={!!picking}>
        <button
          className="primary"
          disabled={loading || readOnly || doc.instances.length >= instanceLimit}
          onClick={() => showInsert()}
        >
          <Plus size={17} />
          {ui('插入零件')}
        </button>
        <button disabled={loading || readOnly} onClick={() => subassemblyInput.current?.click()}>
          <Layers size={17} />
          {ui('插入子装配')}
        </button>
        <button
          disabled={readOnly || doc.instances.length < 2 || doc.mates.length >= mateLimit}
          onClick={() => {
            edit(undefined)
            show('mate')
          }}
        >
          <Link2 size={17} />
          {ui('添加配合')}
        </button>
        <button disabled={doc.instances.length < 2 || inspection?.running} onClick={checkInterference}>
          <ScanLine size={17} />
          {ui('干涉检查')}
        </button>
        <button disabled={!doc.instances.length} onClick={() => show('bom')}>
          <ClipboardList size={17} />
          {ui('物料清单')}
        </button>
        <button disabled={!doc.instances.length && !doc.pages?.length} onClick={() => show('drawing')}>
          <FileText size={17} />
          {ui('装配工程图')}
        </button>
        <span className="grow" />
        <button disabled={loading || !!target} onClick={() => replace(assemblyExample(ui))}>
          {ui('支座与轴套示例')}
        </button>
      </nav>
      <div className="assembly-layout">
        <aside className="assembly-tree" aria-label={ui('装配结构')}>
          <h2>
            {ui('零件实例 ')}<span>{doc.instances.length}</span>
          </h2>
          {[...tree.entries()].map(({ entry, depth }) => {
            if (!('revisionId' in entry))
              return (
                <button
                  key={entry.id}
                  className={'assembly-row ' + (entry.id === selected ? 'chosen' : '')}
                  style={{ paddingInlineStart: 10 + depth * 12 }}
                  aria-pressed={entry.id === selected}
                  aria-label={formatMessage('选择子装配 {0}', ui(entry.name))}
                  title={tree.path(entry).join(' / ')}
                  disabled={!!picking}
                  onClick={() => select(entry.id)}
                >
                  <Layers size={17} />
                  <span>
                    <b>{ui(entry.name)}</b>
                    <small>
                      {ui('子装配')}{entry.nativeSource?.configuration && ' · ' + entry.nativeSource.configuration}
                    </small>
                  </span>
                  {tree.hidden(entry) && <EyeOff size={14} />}
                </button>
              )
            const source = doc.revisions.find((r) => r.id === entry.revisionId)!
            return (
              <button
                key={entry.id}
                className={'assembly-row ' + (entry.id === selected ? 'chosen' : '')}
                style={depth ? { paddingInlineStart: 10 + depth * 12 } : undefined}
                aria-pressed={entry.id === selected}
                aria-label={formatMessage('选择实例 {0}', ui(entry.name))}
                title={tree.path(entry).join(' / ')}
                onClick={() => chooseMateEnd(entry.id)}
              >
                <Box size={17} />
                <span>
                  <b>{ui(entry.name)}</b>
                  <small>
                    {source.number} · {source.revision} ·{' '}
                    {ui(configurationLabel(source.part, entry.configuration))}
                  </small>
                </span>
                {tree.hidden(entry) ? <EyeOff size={14} /> : entry.fixed ? <Lock size={14} /> : null}
              </button>
            )
          })}
          <h2>
            {ui('配合 ')}<span>{doc.mates.length}</span>
          </h2>
          {doc.mates.map((mate) => {
            const a = doc.instances.find((i) => i.id === mate.a.instance)!
            const b = doc.instances.find((i) => i.id === mate.b.instance)!
            const issue = diagnostics.get(mate.id)
            return (
              <div className="assembly-mate-row" key={mate.id}>
                <button
                  onClick={() => {
                    edit(mate)
                    show('mate')
                  }}
                  title={ui('编辑配合 ' + mate.id)}
                  disabled={readOnly || !!picking}
                >
                  <Link2 size={15} />
                  <span>
                    <b>
                      {ui(mateNames[mate.kind])} {mate.id}{(mate.kind === 'distance' || mate.kind === 'angle') &&
                        ' · ' + mate.value + (mate.kind === 'distance' ? ' mm' : '°')}
                    </b>
                    <small>
                      {tree.path(a).join(' / ')} ↔ {tree.path(b).join(' / ')}
                    </small>
                    {issue && <small className="error">{ui(issue.sides ? '引用失联 · 待修复' : issue.text)}</small>}
                  </span>
                </button>
                <button className="icon" aria-label={ui('定位配合 ' + mate.id)} title={ui('定位配合 ' + mate.id)}
                  aria-pressed={located === mate.id} disabled={!!picking} onClick={() => locateMate(mate)}>
                  <ScanLine size={15} />
                </button>
                <button
                  className="icon"
                  aria-label={ui('移除配合 ' + mate.id)}
                  disabled={readOnly || !!picking}
                  onClick={() => change({ ...doc, mates: doc.mates.filter((m) => m !== mate) })}
                >
                  <X size={15} />
                </button>
              </div>
            )
          })}
        </aside>
        <AssemblyViewport
          scene={scene}
          selected={selected}
          emphasis={emphasis}
          fitKey={fitKey}
          select={select}
          pickFace={picking ? chooseMateEnd : undefined}
          transform={drag}
          end={finishDrag}
        />
        <aside className="assembly-properties" aria-label={ui('实例属性')} inert={!!picking}>
          {locatedMate && <section className="assembly-inspection" aria-label={ui('配合定位')}>
            <h2>{ui(mateNames[locatedMate.kind])}{ui('配合 ')}{locatedMate.id}
              <button aria-label={ui('关闭配合定位')} onClick={() => {
                setLocated(undefined)
                setEmphasis(emptyPair)
              }}><X size={16} /></button>
            </h2>
            {locatedIssue && <p role="status" className="error">{ui(locatedIssue.text)}</p>}
            {(['a', 'b'] as const).map((side) => {
              const end = locatedMate[side]
              const instance = doc.instances.find((i) => i.id === end.instance)!
              const ref = references.get(end.instance)?.get(end.ref)
              return <p key={side}>{side.toUpperCase()} · {tree.path(instance).join(' / ')}<br />
                {ref?.label ?? end.ref}</p>
            })}
          </section>}
          {inspection && (
            <section className="assembly-inspection">
              <h2>
                {ui('干涉结果')}{' '}
                <button
                  aria-label={ui('关闭干涉结果')}
                  onClick={() => {
                    stopScan()
                    setInspection(undefined)
                    setEmphasis(emptyPair)
                  }}
                >
                  <X size={15} />
                </button>
              </h2>
              {inspection.running ? (
                <p role="status">{ui('正在检查实体交叠…')}</p>
              ) : inspection.error ? (
                <p role="alert" className="error">
                  {ui(inspection.error)}
                </p>
              ) : (
                <div role="status">
                  <p>
                    {ui(inspection.pairs?.length
                      ? `发现 ${inspection.pairs.length} 对体积干涉`
                      : '未发现体积干涉')}
                  </p>
                  {inspection.pairs?.map(({ a, b, volume }) => {
                    const one = doc.instances.find((i) => i.id === a)!
                    const two = doc.instances.find((i) => i.id === b)!
                    return (
                      <button
                        key={a + '/' + b}
                        className="assembly-conflict"
                        aria-pressed={emphasis.includes(a) && emphasis.includes(b)}
                        onClick={() => {
                          setEmphasis([a, b])
                          select(a)
                          fit((n) => n + 1)
                        }}
                      >
                        <b>
                          {tree.path(one).join(' / ')}
                          {one.parent || two.parent ? ' ↔ ' : ' / '}
                          {tree.path(two).join(' / ')}
                        </b>
                        <small>{rounded(volume)}{ui(' mm³ · 定位零件对')}</small>
                      </button>
                    )
                  })}
                </div>
              )}
              <small>{ui('Manifold 256 分段实体网格 · 含隐藏实例')}</small>
            </section>
          )}
          <fieldset disabled={readOnly} className="assembly-editor-fields">
            {item && revision ? (
              <section>
                <h2>{ui('实例属性')}</h2>
                <label>
                  {ui('实例名称')}
                  <input
                    aria-label={ui('实例名称')}
                    key={item.id + item.name}
                    defaultValue={item.name}
                    maxLength={72}
                    onBlur={(e) => {
                      const name = e.currentTarget.value.trim()
                      if (name && name !== item.name) updateInstance({ name })
                      else e.currentTarget.value = item.name
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                    }}
                  />
                </label>
                <button onClick={() => showInsert(true)}>{ui('登记替换修订')}</button>
                <label>
                  {ui('零件修订')}
                  <select
                    aria-label={ui('零件修订')}
                    value={item.revisionId}
                    onChange={(e) => {
                      const next = doc.revisions.find((r) => r.id === e.target.value)!
                      const configuration = configurations(next.part).includes(item.configuration)
                        ? item.configuration
                        : (next.part.designTable?.active ?? configurations(next.part)[0])
                      updateInstance({ revisionId: next.id, configuration })
                    }}
                  >
                    {doc.revisions
                      .filter((r) => r.family === revision.family)
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.revision}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  {ui('零件配置')}
                  <select
                    aria-label={ui('零件配置')}
                    value={item.configuration}
                    onChange={(e) => updateInstance({ configuration: e.target.value })}
                  >
                    {configurations(revision.part).map((name) => (
                      <option key={name} value={name}>
                        {ui(configurationLabel(revision.part, name))}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="assembly-item-actions">
                  <button onClick={() => updateInstance({ fixed: !item.fixed })}>
                    {item.fixed ? <Unlock size={15} /> : <Lock size={15} />}
                    {ui(item.fixed ? '解除固定' : '固定实例')}
                  </button>
                  <button onClick={() => updateInstance({ hidden: !item.hidden })}>
                    {item.hidden ? <Eye size={15} /> : <EyeOff size={15} />}
                    {ui(item.hidden ? '显示' : '隐藏')}
                  </button>
                  <button aria-label={ui('移除实例')} onClick={deleteInstance}>
                    <Trash2 size={15} />
                  </button>
                </div>
                <h2>{ui('位置与自由度')}</h2>
                <p className="assembly-dof" aria-label={ui('实例剩余自由度')}>
                  {ui(item.fixed
                    ? '已固定'
                    : `${free.local.get(item.id)} 自由度 · ${free.linear.get(item.id)} 平移 / ${free.angular.get(item.id)} 转动`)}
                </p>
                {poseForm(item, updateInstance)}
              </section>
            ) : group ? (
              <section>
                <h2>{ui('子装配属性')}</h2>
                <label>
                  {ui('子装配名称')}
                  <input
                    key={group.id + group.name}
                    maxLength={72}
                    defaultValue={group.name}
                    onBlur={(e) => {
                      const name = e.currentTarget.value.trim()
                      if (name && name !== group.name)
                        change({ ...doc, groups: doc.groups?.map((g) => (g === group ? { ...g, name } : g)) })
                      else e.currentTarget.value = group.name
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                    }}
                  />
                </label>
                <p>{tree.path(group).join(' / ')}</p>
                <div className="assembly-item-actions">
                  <button
                    onClick={() =>
                      change({
                        ...doc,
                        groups: doc.groups?.map((g) => (g === group ? { ...g, hidden: !g.hidden } : g)),
                      })
                    }
                  >
                    {ui(group.hidden ? '显示子装配' : '隐藏子装配')}
                  </button>
                  <button onClick={deleteGroup}>{ui('移除子装配')}</button>
                </div>
                <h2>{ui('子装配位置')}</h2>
                {poseForm(group, updateGroup)}
              </section>
            ) : (
              <p>{ui('选择实例查看修订、配置和位置。')}</p>
            )}
          </fieldset>
        </aside>
      </div>
      <footer className="assembly-footer" inert={!!picking}>
        <span>
          {ui(loading
            ? '正在打开装配…'
            : target
              ? draftStatus || (readOnly ? '只读' : '已保存云端修订')
              : saveStatus || '就绪')}
        </span>
        {status && (
          <span className="assembly-status" role="status">
            {ui(status)}
          </span>
        )}
        <span className="grow" />
        <span aria-label={ui('装配规模')} data-triangles={scene.shape.index.length / 3}
          title={ui('当前可见网格 ' + (scene.shape.index.length / 3).toLocaleString() + ' 个三角面')}>
          {doc.instances.length} / {instanceLimit}{ui(' 实例')}
        </span>
        {!!diagnostics.size && <span aria-label={ui('配合待处理')}>{diagnostics.size}{ui(' 项配合待处理')}</span>}
        <span aria-label={ui('装配剩余自由度')} aria-live="polite">{free.total}{ui(' 装配自由度')}</span>
        <i />
        <span>mm</span>
      </footer>
      {modal === 'drawing' && (
        <AssemblyDrawings
          doc={doc}
          members={members}
          readOnly={readOnly}
          close={() => show(undefined)}
          save={saveDrawings}
        />
      )}
      {modal === 'cloud' && (
        <div className="overlay">
          <div className="dialog cloud-dialog" role="dialog" aria-modal="true" aria-label={ui('在线工程库')}>
            <div className="side-title">
              <strong>{ui('在线工程库')}</strong>
              <span className="grow" />
              <button aria-label={ui('关闭')} onClick={() => show(undefined)}>
                <X size={17} />
              </button>
            </div>
            <div className="body">
              <CloudLibrary
                document={doc}
                target={target}
                dirty={dirty}
                canSwitch={() => true}
                open={openCloud}
                saved={(next) => {
                  setTarget(next)
                  setCloudSaved(doc)
                }}
                local={localAssembly}
              />
            </div>
          </div>
        </div>
      )}
      {modal === 'recovery' && (
        <div className="overlay">
          <div className="dialog" role="dialog" aria-modal="true" aria-label={ui('备份与恢复')}>
            <div className="side-title">
              <strong>{ui('备份与恢复')}</strong>
              <span className="grow" />
              <button aria-label={ui('关闭')} onClick={() => show(undefined)}><X size={17} /></button>
            </div>
            <div className="body">
              <RecoveryPanel kind="assembly" current={{ name: doc.name, data: serialize(doc) }}
                restore={async (raw) => {
                  const next = validated(JSON.parse(raw))
                  await writes.current
                  const before = serialize(active.current)
                  if (before !== stored.current)
                    await stageRecovery('assembly', { id: crypto.randomUUID(), time: Date.now(),
                      name: active.current.name, data: before })
                  stored.current = await recoveryBaseline('assembly')
                  try {
                    if (stored.current !== undefined) validated(JSON.parse(stored.current))
                    validStored.current = true
                  } catch { validStored.current = false }
                  pauseSave.current = true
                  remember(next, true)
                  select(next.instances[0]?.id ?? 0)
                  show(undefined)
                }} />
            </div>
          </div>
        </div>
      )}
      {modal && modal !== 'drawing' && modal !== 'cloud' && modal !== 'recovery' && (
        <div
          className={'overlay' + (picking ? ' assembly-picking' : '')}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) show(undefined)
          }}
        >
          <div
            className={'dialog assembly-dialog ' + (modal === 'bom' ? 'assembly-bom' : '')}
            role="dialog"
            aria-modal={picking ? undefined : true}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && picking) requestMatePick()
            }}
            aria-label={
              ui({
                insert: replacing ? '登记替换修订' : '插入零件',
                mate: editing ? '编辑配合' : '添加配合',
                bom: '物料清单',
              }[modal])
            }
          >
            <div className="side-title">
              <strong>
                {
                  ui({
                    insert: replacing ? '登记替换修订' : '插入零件',
                    mate: editing ? '编辑配合' : '添加配合',
                    bom: '物料清单',
                  }[modal])
                }
              </strong>
              <span className="grow" />
              <button aria-label={ui('关闭')} onClick={() => show(undefined)}>
                <X size={17} />
              </button>
            </div>
            <div className="body">
              {modal === 'mate' && (
                <MateEditor
                  doc={doc}
                  references={references}
                  selected={selected}
                  initial={editing}
                  pick={matePick}
                  picking={picking}
                  requestPick={requestMatePick}
                  save={applyMate}
                  close={() => show(undefined)}
                />
              )}
              {modal === 'insert' && (
                <div className="assembly-form">
                  {!replacing && insertion && (
                    <fieldset>
                      <legend>{ui('装配零件目录')}</legend>
                      <label>
                        {ui('零件与修订')}
                        <select
                          aria-label={ui('目录零件与修订')}
                          value={insertion.id}
                          onChange={(e) => {
                            setCatalog(e.target.value)
                            setCatalogConfig('')
                          }}
                        >
                          {doc.revisions.map((r) => (
                            <option key={r.id} value={r.id}>
                              {ui(r.part.name)} · {r.number} · {r.revision}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        {ui('插入配置')}
                        <select
                          aria-label={ui('插入配置')}
                          value={insertConfig}
                          onChange={(e) => setCatalogConfig(e.target.value)}
                        >
                          {configurations(insertion.part).map((n) => (
                            <option key={n} value={n}>
                              {ui(configurationLabel(insertion.part, n))}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button className="primary" onClick={() => insertExisting(insertion.id, insertConfig)}>
                        {ui('插入所选零件')}
                      </button>
                    </fieldset>
                  )}
                  <fieldset>
                    <legend>{ui('登记零件修订')}</legend>
                    <div className="assembly-item-actions">
                      <button
                        onClick={() => {
                          try {
                            const cloud = source.cloud
                            stage(
                              source.part,
                              cloud ? 'cloud/' + cloud.project.id : undefined,
                              cloud ? 'r' + cloud.revision.seq : 'A',
                            )
                          } catch (e) {
                            setInsertError(message(e))
                          }
                        }}
                      >
                        {ui('从当前零件')}
                      </button>
                      <button onClick={() => partInput.current?.click()}>{ui('从零件 JSON')}</button>
                    </div>
                    {!!versions.length && (
                      <div className="assembly-item-actions">
                        <select
                          aria-label={ui('本机零件版本')}
                          value={versionId}
                          onChange={(e) => setVersionId(e.target.value)}
                        >
                          <option value="">{ui('本机零件版本')}</option>
                          {versions.map((v) => (
                            <option key={v.id} value={v.id}>
                              {ui(v.name)} · {v.label}
                            </option>
                          ))}
                        </select>
                        <button
                          disabled={!versionId}
                          onClick={async () => {
                            try {
                              const meta = versions.find((v) => v.id === versionId)!
                              stage(
                                await loadVersion(meta.id),
                                undefined,
                                meta.label.trim() || meta.id.slice(0, 8),
                              )
                            } catch (e) {
                              setInsertError(message(e))
                            }
                          }}
                        >
                          {ui('选择')}
                        </button>
                      </div>
                    )}
                    {incoming && (
                      <>
                        <b>{ui(incoming.part.name)}</b>
                        <label>
                          {ui('零件编号')}
                          <input
                            maxLength={64}
                            value={replacing ? (revision?.number ?? incoming.number) : incoming.number}
                            readOnly={replacing}
                            onChange={(e) => setIncoming({ ...incoming, number: e.target.value })}
                          />
                        </label>
                        <label>
                          {ui('修订号')}
                          <input
                            maxLength={64}
                            value={incoming.revision}
                            readOnly={!!incoming.family && !replacing}
                            onChange={(e) => setIncoming({ ...incoming, revision: e.target.value })}
                          />
                        </label>
                        <button className="primary" onClick={insertNew}>
                          {ui(replacing ? '登记并替换' : '登记并插入')}
                        </button>
                      </>
                    )}
                  </fieldset>
                  {insertError && (
                    <p className="error" role="alert">
                      {insertError}
                    </p>
                  )}
                </div>
              )}
              {modal === 'bom' && (
                <>
                  <label className="assembly-bom-mode">
                    {ui('清单视图')}
                    <select
                      aria-label={ui('清单视图')}
                      value={layered ? 'tree' : 'flat'}
                      onChange={(e) => setLayered(e.target.value === 'tree')}
                    >
                      <option value="flat">{ui('汇总')}</option>
                      <option value="tree">{ui('分层')}</option>
                    </select>
                  </label>
                  <div className="assembly-bom-scroll">
                    <table aria-label={ui('装配物料清单')}>
                      <thead>
                        <tr>
                          {[
                            ...(layered ? ['装配路径'] : []),
                            '零件编号',
                            '零件名称',
                            '修订',
                            '配置',
                            '数量',
                          ].map((column) => (
                            <th key={column}>{column}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(layered ? hierarchicalBom(doc) : bom(doc)).map((row, i) => (
                          <tr key={i}>
                            {layered && <td>{ui('path' in row ? String(row.path) || '根装配' : '')}</td>}
                            <td>{row.number}</td>
                            <td>{ui(row.name)}</td>
                            <td>{row.revision}</td>
                            <td>{row.configuration}</td>
                            <td>{row.quantity}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <th colSpan={layered ? 5 : 4}>{ui('实例合计')}</th>
                          <td>{doc.instances.length}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  <div className="actions">
                    <button
                      className="primary"
                      onClick={() =>
                        downloadBlob(
                          new Blob([bomCsv(doc, layered)], { type: 'text/csv;charset=utf-8' }),
                          doc.name + '-BOM.csv',
                        )
                      }
                    >
                      <Download size={16} />
                      {ui('下载 CSV')}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
