import { ui } from './i18n'
import { useEffect, useState, useRef } from 'react'
import { Download, FileBox, Search, Trash2, Plus } from 'lucide-react'
import { listVersions, loadVersion, saveVersion, deleteVersion, type Revision } from './library'
import type { Part } from './project'

export function Library({
  part,
  open,
  download,
}: {
  part: Part
  open: (p: Part) => void
  download: (p: Part) => void
}) {
  const [items, setItems] = useState<Revision[]>([])
  const [query, search] = useState('')
  const [label, name] = useState('')
  const [busy, wait] = useState(true)
  const [error, fail] = useState('')
  const [confirm, ask] = useState('')
  const active = useRef(true)
  async function run(task: () => Promise<void>) {
    wait(true)
    fail('')
    try {
      await task()
      ask('')
    } catch {
      fail('操作失败，请检查本机空间或工程数据。当前工程未更改。')
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    active.current = true
    run(async () => setItems(await listVersions()))
    return () => {
      active.current = false
    }
  }, [])
  const visible = items.filter((v) =>
    [v.name, ui(v.name)].some((name) => (name + ' ' + v.label).toLowerCase().includes(query.trim().toLowerCase())),
  )
  return (
    <div className="library">
      <form
        onSubmit={(ev) => {
          ev.preventDefault()
          if (!busy)
            run(async () => {
              const entry = await saveVersion(part, label)
              setItems([entry, ...items])
              name('')
              search('')
            })
        }}
      >
        <strong title={ui(part.name)}>{ui(part.name)}</strong>
        <input
          className="text"
          placeholder={ui('版本说明（可选）')}
          aria-label={ui('版本说明')}
          value={label}
          maxLength={64}
          onChange={(ev) => name(ev.target.value)}
        />
        <button className="primary" disabled={busy}>
          <Plus size={16} />
          {ui('保存版本')}
        </button>
      </form>
      <p>{ui('保存完整设计树和源文件，仅存于当前浏览器。打开版本后可以撤销。')}</p>
      <div className="version-search">
        <b>{ui('已存版本 · ')}{items.length}</b>
        <label>
          <Search size={15} />
          <input
            aria-label={ui('查找工程或版本')}
            placeholder={ui('查找工程或版本')}
            type="search"
            value={query}
            onChange={(ev) => {
              search(ev.target.value)
              ask('')
            }}
          />
        </label>
      </div>
      {error && <p className="error">{ui(error)}</p>}
      <div className="versions">
        {!visible.length && !error && (
          <p>
            {ui(busy
              ? '正在读取…'
              : items.length
                ? '没有匹配的版本'
                : '保存第一个版本后，可在这里打开或下载工程。')}
          </p>
        )}
        {visible.map((v) => (
          <div className="version" key={v.id}>
            <FileBox size={21} />
            <div>
              <strong title={ui(v.name)}>{ui(v.name)}</strong>
              {v.label && <span title={v.label}>{v.label}</span>}
              <small>
                {new Date(v.time).toLocaleString('zh-CN', { hour12: false })} · {v.count}{ui(' 个特征 ·')}{' '}
                {v.size < 1048576 ? Math.ceil(v.size / 1024) + ' KB' : (v.size / 1048576).toFixed(1) + ' MB'}
              </small>
            </div>
            {confirm === v.id ? (
              <>
                <button onClick={() => ask('')}>{ui('取消')}</button>
                <button
                  disabled={busy}
                  className="remove-version"
                  onClick={() =>
                    run(async () => {
                      await deleteVersion(v.id)
                      setItems(items.filter((item) => item.id !== v.id))
                    })
                  }
                >
                  {ui('确认删除')}
                </button>
              </>
            ) : (
              <>
                <button
                  title={ui('下载此版本')}
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const p = await loadVersion(v.id)
                      if (active.current) download(p)
                    })
                  }
                >
                  <Download size={16} />
                </button>
                <button title={ui('删除此版本')} disabled={busy} onClick={() => ask(v.id)}>
                  <Trash2 size={16} />
                </button>
                <button
                  className="open-version"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const p = await loadVersion(v.id)
                      if (active.current) open(p)
                    })
                  }
                >
                  {ui('打开')}
                </button>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
