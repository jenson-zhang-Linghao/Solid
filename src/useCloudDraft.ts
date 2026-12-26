import { useEffect, useRef, useState } from 'react'
import type { CloudDocument, CloudDraft, CloudTarget } from './cloud'
import { storeCloudDraft } from './library'

export const lastCloudActor = 'solid.cloud.actor'
export function useCloudDraft(
  value: CloudDocument,
  dirty: boolean,
  target?: CloudTarget,
  restoring?: CloudDraft,
) {
  const [id] = useState(() => crypto.randomUUID())
  const [status, setStatus] = useState('')
  const latest = useRef<CloudDraft>(undefined)
  const writes = useRef(Promise.resolve())
  const volatile = useRef(false)
  const project = target?.project.id,
    actor = target?.project.actor
  const base = target?.revision.id
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (!volatile.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [])
  useEffect(() => {
    if (!project || !actor || !base || target.project.role === 'viewer') return
    try {
      sessionStorage.setItem(lastCloudActor, actor)
    } catch {
      /* Offline lookup is optional. */
    }
    let current = true
    if (dirty) volatile.current = true
    const draft: CloudDraft = {
      project,
      actor,
      id,
      base,
      document: value,
      updated: Date.now(),
      stamp: crypto.randomUUID(),
    }
    const write = writes.current.then(async () => {
      if (dirty) {
        await storeCloudDraft(draft)
        latest.current = draft
      } else {
        const old = latest.current
        if (old?.project === project && old.actor === actor) await storeCloudDraft(old, true)
        if (restoring?.project === project && restoring.actor === actor && restoring.base !== base)
          await storeCloudDraft(restoring, true)
        latest.current = undefined
      }
    })
    writes.current = write.catch(() => {})
    write.then(
      () => {
        if (current) {
          volatile.current = false
          setStatus(dirty ? '工作副本已保存在本机' : '')
        }
      },
      () => {
        if (current) setStatus(dirty ? '本机工作副本保存失败，请导出工程文件' : '')
      },
    )
    return () => {
      current = false
    }
  }, [value, dirty, project, actor, base, id, target?.project.role, restoring])
  return status
}
