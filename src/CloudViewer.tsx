import { ui } from './i18n'
import { LanguagePicker } from './LanguagePicker'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Cloud, LockKeyhole, Maximize } from 'lucide-react'
import { type CloudPartSnapshot } from './cloud'
import { Engine } from './engine'
import { build } from './model'
import { encode } from './project'
import './cloud.css'

export function CloudViewer({ snapshot, exit }: { snapshot: CloudPartSnapshot; exit: () => void }) {
  const document = snapshot
  const [message, setMessage] = useState('')
  const [backend, setBackend] = useState('')
  const pane = useRef<HTMLDivElement>(null)
  const engine = useRef<Engine | undefined>(undefined)
  const cursor = useRef<[number, number] | undefined>(undefined)
  useEffect(() => {
    if (!document || !pane.current) return
    let alive = true
    let settled = false
    const view = new Engine(pane.current, () => {})
    engine.current = view
    const resize = new ResizeObserver(() => view.resize())
    resize.observe(pane.current)
    view
      .init()
      .then((api) => {
        settled = true
        if (!alive) {
          view.dispose()
          return
        }
        view.setShape(build(document.part), true, false)
        view.show({ ...view.display, material: document.part.material })
        setBackend(api)
      })
      .catch(() => {
        settled = true
        if (alive) setMessage('无法显示此修订')
        else view.dispose()
      })
    return () => {
      alive = false
      resize.disconnect()
      engine.current = undefined
      if (settled) view.dispose()
    }
  }, [document])
  function move(e: PointerEvent<HTMLDivElement>) {
    if (!cursor.current) return
    engine.current?.orbit(e.clientX - cursor.current[0], e.clientY - cursor.current[1])
    cursor.current = [e.clientX, e.clientY]
  }
  function download() {
    if (!document) return
    const url = URL.createObjectURL(new Blob([encode(document.part)], { type: 'application/json' }))
    const link = window.document.createElement('a')
    link.href = url
    link.download = document.part.name + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  return (
    <main className="cloud-reader">
      <header>
        <Cloud size={23} />
        <strong>Solid</strong>
        <span className="grow" />
        <LanguagePicker />
        <button onClick={exit}>{ui('打开工作台')}</button>
      </header>
      {!document ? (
        <p className="cloud-reader-message" role={message ? 'alert' : 'status'}>
          {ui(message || '正在打开分享修订…')}
        </p>
      ) : (
        <div className="cloud-reader-layout">
          <aside>
            <div className="cloud-reader-role">
              <LockKeyhole size={16} />{ui(' 只读修订 ')}{document.revision.seq}
            </div>
            <h1>{ui(document.part.name)}</h1>
            <p>
              {document.project.owner} · {document.part.unit}
            </p>
            <h2>{ui('特征树')}</h2>
            <ol>
              {document.part.features.map((f) => (
                <li key={f.id}>
                  {ui(f.name)}
                  {ui(f.off && ' · 已压缩')}
                </li>
              ))}
            </ol>
            <button onClick={download}>{ui('下载工程副本')}</button>
          </aside>
          <section className="cloud-reader-stage" aria-label={ui('只读三维视图')}>
            <div
              ref={pane}
              className="cloud-reader-viewport"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                cursor.current = [e.clientX, e.clientY]
              }}
              onPointerMove={move}
              onPointerUp={() => {
                cursor.current = undefined
              }}
              onPointerCancel={() => {
                cursor.current = undefined
              }}
              onWheel={(e) => engine.current?.magnify(e.deltaY < 0 ? 1.12 : 0.89)}
            />
            <div className="cloud-reader-tools">
              <span>{ui(message || backend || '正在生成视图…')}</span>
              <button title={ui('适合窗口')} onClick={() => engine.current?.fit()}>
                <Maximize size={16} />
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}
