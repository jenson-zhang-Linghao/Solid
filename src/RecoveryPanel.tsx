import { formatDateTime, ui } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { validateAssembly } from './assembly'
import { assemblyGeometry } from './assemblyGeometry'
import { downloadBlob } from './drawingPdf'
import { workspaceRecovery, type WorkspaceKind } from './library'
import { openProject } from './storage'

type Entry = { name: string; data: string; time?: number; role: string }
const format = 'solid-workspace-backup'
const maxBytes = 256 * 1024 * 1024
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function checked(kind: WorkspaceKind, data: string) {
  if (kind === 'part') return openProject(data).part
  const doc = validateAssembly(JSON.parse(data))
  assemblyGeometry(doc)
  return doc
}

export function RecoveryPanel({
  kind,
  current,
  restore,
}: {
  kind: WorkspaceKind
  current: { name: string; data: string }
  restore: (raw: string) => Promise<void>
}) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [imported, setImported] = useState<Entry[]>([])
  const [selected, select] = useState(0)
  const [busy, wait] = useState(true)
  const [error, fail] = useState('')
  const pick = useRef<HTMLInputElement>(null)
  const all: Entry[] = [{ ...current, role: '当前编辑' }, ...entries, ...imported]
  const entry = all[selected] ?? all[0]
  useEffect(() => {
    let active = true
    workspaceRecovery(kind)
      .then((result) => {
        const usable = (data: string | null | undefined, role: string): Entry[] => {
          if (!data) return []
          try {
            return [{ name: checked(kind, data).name, data, role }]
          } catch {
            return []
          }
        }
        if (active)
          setEntries([
            ...usable(result.current, '最后有效保存'),
            ...usable(result.previous, '上次保存'),
            ...result.copies.map((copy) => ({ ...copy, role: '未提交副本' })),
          ])
      })
      .catch((error) => {
        if (active) fail(message(error))
      })
      .finally(() => {
        if (active) wait(false)
      })
    return () => {
      active = false
    }
  }, [kind])

  function download(rows: Entry[]) {
    try {
      const entries = rows.map(({ role, data, time }) => ({ role, time, document: JSON.parse(data) }))
      const blob = new Blob([JSON.stringify({ kind: format, schemaVersion: 1, workspace: kind, entries })], {
        type: 'application/json',
      })
      if (blob.size > maxBytes) throw Error('备份超过 256 MB，请单独导出选中副本')
      downloadBlob(blob, current.name + '.solid-backup.json')
    } catch (error) {
      fail(message(error))
    }
  }
  async function load(file: File) {
    if (file.size > maxBytes) throw Error('备份文件超过 256 MB')
    const raw = await file.text()
    let value
    try {
      value = JSON.parse(raw)
    } catch {
      throw Error('备份不是有效的 JSON 文件。')
    }
    if (
      value?.kind !== format ||
      value.schemaVersion !== 1 ||
      value.workspace !== kind ||
      !Array.isArray(value.entries) ||
      value.entries.length < 1 ||
      value.entries.length > 1000
    )
      throw Error('备份格式或工作区不匹配')
    const rows = value.entries.map((row: { document?: unknown } | null): Entry => {
      if (!row || !row.document || typeof row.document !== 'object')
        throw Error('备份中的工程数据无效。')
      const data = JSON.stringify(row.document)
      const checkedDocument = checked(kind, data)
      return { name: checkedDocument.name, data, role: '导入备份' }
    })
    select(1 + entries.length)
    setImported(rows)
  }
  return (
    <section className="library" aria-label={ui('备份与恢复')}>
      <p>{ui('恢复会先打开副本。手动保存后才会更新本机存档。')}</p>
      {busy && <p role="status">{ui('正在读取本机副本…')}</p>}
      {error && <p role="alert">{ui(error)}</p>}
      <label>
        {ui('恢复来源')}
        <select
          aria-label={ui('恢复来源')}
          value={selected}
          onChange={(e) => {
            select(+e.target.value)
            fail('')
          }}
        >
          {all.map((row, i) => (
            <option key={i} value={i}>
              {ui(row.role)} · {ui(row.name)}
              {row.time === undefined ? '' : ' · ' + formatDateTime(row.time)}
            </option>
          ))}
        </select>
      </label>
      <div className="cloud-actions">
        <button onClick={() => download([entry])}>{ui('导出选中副本')}</button>
        <button disabled={busy} onClick={() => download(all)}>
          {ui('导出工程备份')}
        </button>
        <button disabled={busy} onClick={() => pick.current?.click()}>
          {ui('导入工程备份…')}
        </button>
        <button
          className="primary"
          disabled={busy || selected === 0}
          onClick={async () => {
            wait(true)
            fail('')
            try {
              checked(kind, entry.data)
              await restore(entry.data)
            } catch (error) {
              fail(message(error))
            } finally {
              wait(false)
            }
          }}
        >
          {ui('打开恢复副本')}
        </button>
      </div>
      <input
        hidden
        ref={pick}
        type="file"
        accept=".json"
        aria-label={ui('备份文件')}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          wait(true)
          fail('')
          void load(file)
            .catch((error) => fail(message(error)))
            .finally(() => wait(false))
        }}
      />
    </section>
  )
}
