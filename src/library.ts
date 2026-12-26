import { build } from './model'
import { encode, type Part } from './project'
import { backupKey, currentKey, openProject, prepareSave, startup } from './storage'
import type { CloudDraft, CloudSubmission, CloudSubmissionData } from './cloud'

export type Revision = {
  id: string
  name: string
  label: string
  time: number
  count: number
  size: number
}
let database: Promise<IDBDatabase> | undefined
function connect() {
  if (!database)
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('solid.library', 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore('versions', { keyPath: 'id' })
        request.result.createObjectStore('documents')
        request.result.createObjectStore('workspace')
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          database = undefined
        }
        resolve(db)
      }
      request.onerror = () => {
        database = undefined
        reject(request.error)
      }
    })
  return database
}
async function transaction<T>(
  stores: string[],
  mode: IDBTransactionMode,
  op: (tx: IDBTransaction) => IDBRequest<T>,
) {
  const db = await connect()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(stores, mode)
    tx.onabort = () => reject(tx.error)
    try {
      const request = op(tx)
      tx.oncomplete = () => resolve(request.result)
    } catch (e) {
      tx.abort()
      reject(e)
    }
  })
}
const assemblyKey = 'solid.assembly.active'
const assemblyPreviousKey = 'solid.assembly.previous'
const draftKey = (draft: Pick<CloudDraft, 'project' | 'actor' | 'id'>) =>
  'solid.cloud.draft/' + draft.actor + '/' + draft.project + '/' + draft.id
function readFallback<T>(key: string): T | undefined {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined } catch { return undefined }
}
function removeFallback(key: string) {
  try { localStorage.removeItem(key) } catch { /* The fallback may be inaccessible. */ }
}
async function resilientPut<T>(key: string, record: T) {
  try {
    await transaction(['workspace'], 'readwrite', (tx) => tx.objectStore('workspace').put(record, key))
    removeFallback(key)
  } catch {
    localStorage.setItem(key, JSON.stringify(record))
  }
}
async function scopedRecords<T extends { id: string; updated: number }>(prefix: string) {
  const rows = await transaction<T[]>(['workspace'], 'readonly', (tx) =>
    tx.objectStore('workspace').getAll(IDBKeyRange.bound(prefix, prefix + '\uffff'))).catch(() => [])
  const copies = new Map(rows.map((item) => [item.id, item]))
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue
      const copy = readFallback<T>(key)
      if (copy && (copies.get(copy.id)?.updated ?? 0) <= copy.updated) copies.set(copy.id, copy)
    }
  } catch { /* The fallback may be inaccessible. */ }
  return [...copies.values()].sort((a, b) => b.updated - a.updated)
}
async function removeIf<T>(key: string, matches: (item: T) => boolean) {
  const db = await connect()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['workspace'], 'readwrite')
    const store = tx.objectStore('workspace')
    const request = store.get(key)
    request.onsuccess = () => { if (request.result && matches(request.result)) store.delete(key) }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? Error('本机副本无法更新'))
  })
}
export async function storeCloudDraft(draft: CloudDraft, remove = false) {
  const key = draftKey(draft)
  if (!remove) return resilientPut(key, draft)
  const matches = (item: CloudDraft) =>
    item.updated < draft.updated || (item.updated === draft.updated && item.stamp === draft.stamp)
  const fallback = readFallback<CloudDraft>(key)
  if (fallback && matches(fallback)) removeFallback(key)
  await removeIf(key, matches)
}
export async function cloudDrafts(project: string, actor?: string): Promise<CloudDraft[]> {
  if (!actor) return []
  return scopedRecords(draftKey({ project, actor, id: '' }))
}
const submissionPrefix = (project: string, actor: string) => 'solid.cloud.submit/' + actor + '/' + project + '/'
export function cloudSubmissions(project: string, actor?: string): Promise<CloudSubmission[]> {
  return actor ? scopedRecords(submissionPrefix(project, actor)) : Promise.resolve([])
}
export async function queueCloudSubmission(data: CloudSubmissionData): Promise<CloudSubmission> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(data)))
  const key = submissionPrefix(data.project, data.actor) +
    Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  const ensure = async () => {
    const fallback = readFallback<CloudSubmission>(key)
    const record = { ...data, key, id: crypto.randomUUID(), updated: Date.now() }
    try {
      const db = await connect()
      const saved = await new Promise<CloudSubmission>((resolve, reject) => {
        const tx = db.transaction(['workspace'], 'readwrite')
        const store = tx.objectStore('workspace')
        const read = store.get(key)
        let selected: CloudSubmission
        read.onsuccess = () => {
          selected = read.result ?? fallback ?? record
          if (!read.result) store.add(selected, key)
        }
        tx.oncomplete = () => resolve(selected)
        tx.onabort = () => reject(tx.error ?? Error('待提交修订无法写入'))
      })
      removeFallback(key)
      return saved
    } catch {
      if (fallback) return fallback
      localStorage.setItem(key, JSON.stringify(record))
      return record
    }
  }
  return navigator.locks ? navigator.locks.request(key, ensure) : ensure()
}
export async function finishCloudSubmission(item: CloudSubmission) {
  const matches = (saved: CloudSubmission) => saved.id === item.id
  const fallback = readFallback<CloudSubmission>(item.key)
  if (fallback && matches(fallback)) removeFallback(item.key)
  await removeIf(item.key, matches)
}
export function readCloudQueue<T>(key: string): Promise<T | undefined> {
  return transaction(['workspace'], 'readonly', (tx) => tx.objectStore('workspace').get('solid.cloud.live/' + key))
}
export async function updateCloudQueue<T>(key: string, initial: T, update: (value: T) => T) {
  const db = await connect(), address = 'solid.cloud.live/' + key
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(['workspace'], 'readwrite')
    const store = tx.objectStore('workspace')
    const request = store.get(address)
    let result: T
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(tx.error ?? Error('本机待提交队列无法更新'))
    request.onsuccess = () => {
      try {
        result = update(request.result ?? initial)
        store.put(result, address)
      } catch (e) {
        reject(e)
        tx.abort()
      }
    }
  })
}
const assemblyBackupKey = 'solid.assembly.beforeNative'
export function readAssemblyDocument(): Promise<string | undefined> {
  return transaction(['workspace'], 'readonly', (tx) => tx.objectStore('workspace').get(assemblyKey))
}
export function readAssemblyBackup(): Promise<string | undefined> {
  return transaction(['workspace'], 'readonly', (tx) => tx.objectStore('workspace').get(assemblyBackupKey))
}
export function readAssemblyPrevious(): Promise<string | undefined> {
  return transaction(['workspace'], 'readonly', (tx) => tx.objectStore('workspace').get(assemblyPreviousKey))
}
export async function writeAssemblyDocument(
  data: string, expected: string | undefined, keepPrevious = false, validPrevious = true,
) {
  const db = await connect()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['workspace'], 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? Error('装配保存已取消'))
    const store = tx.objectStore('workspace')
    const read = store.get(assemblyKey)
    read.onsuccess = () => {
      if (read.result !== expected) {
        reject(new WorkspaceConflict('装配已在其他窗口更新'))
        tx.abort()
        return
      }
      if (keepPrevious && validPrevious && typeof read.result === 'string')
        store.put(read.result, assemblyBackupKey)
      if (validPrevious && typeof read.result === 'string' && read.result !== data)
        store.put(read.result, assemblyPreviousKey)
      store.put(data, assemblyKey)
    }
  })
}
export async function listVersions(): Promise<Revision[]> {
  const items: Revision[] = await transaction(['versions'], 'readonly', (tx) =>
    tx.objectStore('versions').getAll(),
  )
  return items.sort((a, b) => b.time - a.time)
}
export async function saveVersion(part: Part, label: string) {
  const raw = encode(part)
  build(part)
  const entry: Revision = {
    id: crypto.randomUUID(),
    name: part.name,
    label: label.trim(),
    time: Date.now(),
    count: part.features.length,
    size: new Blob([raw]).size,
  }
  await transaction(['versions', 'documents'], 'readwrite', (tx) => {
    tx.objectStore('documents').add(raw, entry.id)
    return tx.objectStore('versions').add(entry)
  })
  return entry
}
export async function loadVersion(id: string) {
  const raw = await transaction(['documents'], 'readonly', (tx) => tx.objectStore('documents').get(id))
  return openProject(raw).part
}
export async function deleteVersion(id: string) {
  await transaction(['versions', 'documents'], 'readwrite', (tx) => {
    tx.objectStore('documents').delete(id)
    return tx.objectStore('versions').delete(id)
  })
}

// Small projects retain the existing localStorage format. For larger ones, publish
// an immutable IDB record first, then rotate the two lightweight references.
const prefix = 'solid-idb:'
const large = (value: string | null): value is string => !!value?.startsWith(prefix)
async function resolveRecord(raw: string | null) {
  if (!large(raw)) return raw
  const data = await transaction(['workspace'], 'readonly', (tx) => tx.objectStore('workspace').get(raw))
  // A missing record may be replaced after recovery. A failed read must
  // instead abort a save so the old reference and data remain available.
  return typeof data === 'string' ? data : ''
}
export async function startWorkspace() {
  const read = (key: string) => {
    try {
      return localStorage.getItem(key)
    } catch {
      return ''
    }
  }
  const keys = [currentKey, backupKey]
  for (let attempt = 0; attempt < 2; attempt++) {
    const pointers = keys.map(read)
    const documents = await Promise.all(pointers.map((raw) => resolveRecord(raw).catch(() => '')))
    if (pointers.every((p, i) => p === read(keys[i])))
      return { ...startup({ getItem: (key) => (keys.includes(key) ? documents[keys.indexOf(key)] : read(key)) }),
        pointer: pointers[0] }
  }
  // Avoid autosaving over another tab while it is updating the workspace.
  const fallback = startup({ getItem: () => '' })
  return { ...fallback, notice: '本机工程正在其他窗口更新，请刷新后继续。已暂停自动覆盖。' }
}
let pending = Promise.resolve()
export async function previousDocument() {
  await pending
  return resolveRecord(localStorage.getItem(backupKey))
}
export class WorkspaceConflict extends Error {}
export function saveWorkspace(part: Part, expected: () => string | null | undefined) {
  async function commit() {
    const current = localStorage.getItem(currentKey)
    if (current !== expected()) throw new WorkspaceConflict('零件已在其他窗口更新')
    const previous = localStorage.getItem(backupKey)
    const old = large(current) ? await resolveRecord(current) : current
    const save = prepareSave(part, old)
    if (!save) return current
    const { data } = save
    const key = data.length > 1500000 ? prefix + crypto.randomUUID() : data
    if (large(key)) {
      await transaction(['workspace'], 'readwrite', (tx) => tx.objectStore('workspace').add(data, key))
    }
    const cleanup = async (item: string | null) => {
      if (
        large(item) &&
        item !== localStorage.getItem(currentKey) &&
        item !== localStorage.getItem(backupKey)
      )
        await transaction(['workspace'], 'readwrite', (tx) => tx.objectStore('workspace').delete(item))
    }
    try {
      if (localStorage.getItem(currentKey) !== current || localStorage.getItem(backupKey) !== previous)
        throw new WorkspaceConflict('零件已在其他窗口更新')
      save.commit(localStorage, current, key)
    } catch (e) {
      await cleanup(key).catch(() => {})
      throw e
    }
    await cleanup(previous).catch(() => {})
    await cleanup(current).catch(() => {})
    return key
  }
  const write = pending.then(() =>
    navigator.locks ? navigator.locks.request('solid.workspace.part', commit) : commit())
  pending = write.then(() => {}, () => {})
  return write
}

export type WorkspaceKind = 'part' | 'assembly'
export type RecoveryCopy = { id: string; time: number; name: string; data: string }
const journalPrefix = (kind: WorkspaceKind) => 'solid.recovery/' + kind + '/'

export async function stageRecovery(kind: WorkspaceKind, copy: RecoveryCopy) {
  const key = journalPrefix(kind) + copy.id
  try {
    await transaction(['workspace'], 'readwrite', (tx) => tx.objectStore('workspace').put(copy, key))
    try { localStorage.removeItem(key) } catch { /* The IDB record is durable. */ }
  } catch {
    localStorage.setItem(key, JSON.stringify(copy))
  }
}

export async function clearRecovery(kind: WorkspaceKind, id: string) {
  const key = journalPrefix(kind) + id
  await transaction(['workspace'], 'readwrite', (tx) => tx.objectStore('workspace').delete(key)).catch(() => {})
  try { localStorage.removeItem(key) } catch { /* Keep any inaccessible fallback. */ }
}

export async function recoveryCopies(kind: WorkspaceKind) {
  const prefix = journalPrefix(kind)
  const copies = await transaction<RecoveryCopy[]>(['workspace'], 'readonly', (tx) =>
    tx.objectStore('workspace').getAll(IDBKeyRange.bound(prefix, prefix + '\uffff'))).catch(() => [])
  const results = new Map(copies.map((copy) => [copy.id, copy]))
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue
      try {
        const copy = JSON.parse(localStorage.getItem(key)!)
        if ((results.get(copy.id)?.time ?? 0) < copy.time) results.set(copy.id, copy)
      } catch { /* Skip a damaged fallback record. */ }
    }
  } catch { /* Local storage may be disabled. */ }
  return [...results.values()].sort((a, b) => b.time - a.time)
}

export async function workspaceRecovery(kind: WorkspaceKind) {
  const copies = await recoveryCopies(kind)
  if (kind === 'assembly') {
    const [current, previous, native] = await Promise.all([
      readAssemblyDocument(),
      readAssemblyPrevious(),
      readAssemblyBackup(),
    ]).catch(() => [undefined, undefined, undefined])
    return { current, previous: previous ?? native, copies }
  }
  const read = (key: string) => Promise.resolve().then(() => resolveRecord(localStorage.getItem(key))).catch(() => undefined)
  const [current, previous] = await Promise.all([read(currentKey), read(backupKey)])
  return { current, previous, copies }
}

export async function recoveryBaseline(kind: 'part'): Promise<string | null>
export async function recoveryBaseline(kind: 'assembly'): Promise<string | undefined>
export async function recoveryBaseline(kind: WorkspaceKind) {
  return kind === 'part' ? localStorage.getItem(currentKey) : await readAssemblyDocument()
}
