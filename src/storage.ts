import { build } from './model'
import { decode, encode, sample, type Part } from './project'

export const currentKey = 'solid.v2'
export const backupKey = 'solid.v2.previous'
export const legacyKey = 'solid.v1'
type Store = Pick<Storage, 'getItem' | 'setItem'>

export function openProject(data: string) {
  const result = decode(data)
  build(result.part)
  return result
}

export type Startup = { part: Part; notice: string; saved: boolean; protect: boolean; pointer?: string | null }
export function startup(storage: Pick<Store, 'getItem'>): Startup {
  let damaged = false
  for (const key of [currentKey, backupKey, legacyKey]) {
    try {
      const raw = storage.getItem(key)
      if (raw === null) continue
      const result = openProject(raw)
      const fallback = key === backupKey || damaged
      return {
        ...result,
        notice: fallback ? '已恢复备份，请检查后手动保存。' + result.notice : result.notice,
        saved: key === currentKey,
        protect: fallback,
      }
    } catch {
      damaged = true
    }
  }
  return {
    part: sample,
    saved: false,
    protect: damaged,
    notice: damaged ? '无法恢复存档，已暂停自动覆盖，请手动保存或打开工程' : '',
  }
}

// Store only a successfully rebuilt document. Never rotate corrupt data into the backup.
let lastGood: string | undefined
export function prepareSave(part: Part, old: string | null) {
  const data = encode(part)
  if (data === old) return
  build(part)
  let valid = old === lastGood
  if (old !== null) {
    try {
      if (!valid) {
        openProject(old)
        valid = true
      }
    } catch {
      /* keep the last healthy backup */
    }
  }
  return {
    data,
    commit(storage: Store, current: string | null = old, next: string = data) {
      if (valid && current !== null) storage.setItem(backupKey, current)
      storage.setItem(currentKey, next)
      lastGood = data
    },
  }
}
export function persist(storage: Store, part: Part) {
  prepareSave(part, storage.getItem(currentKey))?.commit(storage)
}
