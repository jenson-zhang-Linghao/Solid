import { ui } from './i18n'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Focus, Home, Move, Orbit, Rotate3D } from 'lucide-react'
import { Engine } from './engine'
import { cross, mul, unit, zero } from './assemblyMath'
import type { Vec } from './assembly'
import type { sceneAssembly } from './assemblyGeometry'

type Mode = 'orbit' | 'move' | 'spin'
type Drag = {
  x: number
  y: number
  lastX: number
  lastY: number
  id: number
  mode: Mode | 'pan'
  moved: boolean
}
export function AssemblyViewport({
  scene,
  selected,
  emphasis,
  fitKey,
  select,
  pickFace,
  transform,
  end,
}: {
  scene: ReturnType<typeof sceneAssembly>
  selected: number
  emphasis: number[]
  fitKey: number
  select: (id: number) => void
  pickFace?: (id: number, triangle: number) => void
  transform: (id: number, shift: Vec, rotation: Vec) => void
  end: (commit: boolean) => void
}) {
  const node = useRef<HTMLDivElement>(null)
  const engine = useRef<Engine | null>(null)
  const dragging = useRef<Drag | null>(null)
  const lastFit = useRef(-1)
  const [backend, setBackend] = useState('')
  const [mode, setMode] = useState<Mode>('orbit')
  useEffect(() => {
    let mounted = true
    const element = node.current!
    const viewer = new Engine(element, () => {})
    const observer = new ResizeObserver(() => viewer.resize())
    const zoom = (ev: WheelEvent) => {
      ev.preventDefault()
      viewer.magnify(Math.exp(-Math.sign(ev.deltaY) * 0.13))
    }
    viewer
      .init()
      .then((name) => {
        if (!mounted) {
          viewer.dispose()
          return
        }
        engine.current = viewer
        observer.observe(element)
        element.addEventListener('wheel', zoom, { passive: false })
        setBackend(name)
      })
      .catch(() => {
        if (mounted) setBackend('无法初始化三维视口')
      })
    return () => {
      mounted = false
      observer.disconnect()
      element.removeEventListener('wheel', zoom)
      engine.current?.dispose()
      engine.current = null
    }
  }, [])
  useEffect(() => {
    const viewer = engine.current
    if (!viewer) return
    const reset = fitKey !== lastFit.current
    viewer.setShape(scene.shape, reset && !emphasis.length, false, scene.colors)
    if (reset && emphasis.length) viewer.fit(true, emphasis)
    lastFit.current = fitKey
  }, [backend, scene, fitKey, emphasis])
  useEffect(() => {
    const viewer = engine.current
    if (viewer) viewer.show({ ...viewer.display, selected, interference: emphasis })
  }, [backend, selected, emphasis])

  const point = (ev: PointerEvent<HTMLDivElement>) => {
    const box = ev.currentTarget.getBoundingClientRect()
    return [ev.clientX - box.left, ev.clientY - box.top]
  }
  function down(ev: PointerEvent<HTMLDivElement>) {
    const viewer = engine.current
    if (!viewer || ev.button === 2) return
    const [x, y] = point(ev)
    const hit = viewer.faceAt(x, y)
    if (pickFace && ev.button === 0 && !ev.shiftKey) {
      if (hit) pickFace(hit.id, hit.triangle)
      return
    }
    const id = hit?.id ?? 0
    const action = ev.shiftKey || ev.button === 1 ? 'pan' : id ? mode : 'orbit'
    dragging.current = { x, y, lastX: x, lastY: y, id, mode: action, moved: false }
    ev.currentTarget.setPointerCapture(ev.pointerId)
    if (id && (action === 'move' || action === 'spin')) select(id)
  }
  function move(ev: PointerEvent<HTMLDivElement>) {
    const viewer = engine.current,
      drag = dragging.current
    if (!viewer || !drag) return
    const [x, y] = point(ev)
    if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < 3) return
    drag.moved = true
    if (drag.mode === 'pan') viewer.pan(x - drag.lastX, y - drag.lastY)
    else if (drag.mode === 'orbit') viewer.orbit(x - drag.lastX, y - drag.lastY)
    else if (drag.mode === 'move') transform(drag.id, viewer.dragDelta(x - drag.x, y - drag.y), zero)
    else {
      const axis = unit(cross(viewer.dragDelta(1, 0), viewer.dragDelta(0, -1)))
      transform(drag.id, zero, mul(axis, (x - drag.x) * 0.014))
    }
    drag.lastX = x
    drag.lastY = y
  }
  function release(commit: boolean) {
    const drag = dragging.current
    dragging.current = null
    if (!drag) return
    if (drag.moved && (drag.mode === 'move' || drag.mode === 'spin')) end(commit)
    else if (!drag.moved && commit) select(drag.id)
  }
  return (
    <section className="assembly-scene" aria-label={ui('装配三维视口')}>
      <div className="assembly-view-tools">
        <button
          title={ui('旋转视图')}
          aria-label={ui('旋转视图')}
          aria-pressed={mode === 'orbit'}
          onClick={() => setMode('orbit')}
        >
          <Orbit size={17} />
        </button>
        <button
          title={ui('拖动平移实例')}
          aria-label={ui('拖动平移实例')}
          aria-pressed={mode === 'move'}
          onClick={() => setMode('move')}
        >
          <Move size={17} />
        </button>
        <button
          title={ui('拖动旋转实例')}
          aria-label={ui('拖动旋转实例')}
          aria-pressed={mode === 'spin'}
          onClick={() => setMode('spin')}
        >
          <Rotate3D size={17} />
        </button>
        <i />
        <button title={ui('适合窗口')} aria-label={ui('适合窗口')} onClick={() => engine.current?.fit()}>
          <Focus size={17} />
        </button>
        <button title={ui('等轴测')} aria-label={ui('等轴测')} onClick={() => engine.current?.view('等轴测')}>
          <Home size={17} />
        </button>
        <select aria-label={ui('装配视图方向')} value="" onChange={(e) => engine.current?.view(e.target.value)}>
          <option value="" disabled>
            {ui('视角')}
          </option>
          {['前视', '后视', '左视', '右视', '上视', '下视'].map((v) => (
            <option key={v} value={v}>{ui(v)}</option>
          ))}
        </select>
      </div>
      <div
        className={'viewport assembly-viewport ' + (pickFace ? 'assembly-pick-face' : mode)}
        ref={node}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => release(true)}
        onPointerCancel={() => release(false)}
        onLostPointerCapture={() => release(false)}
      />
      {!scene.shape.pos.length && (
        <div className="assembly-empty">{ui('插入零件，或打开支座、轴套与导向轴示例。')}</div>
      )}
      <small className="assembly-backend">{ui(backend || '正在初始化三维视口…')}</small>
    </section>
  )
}
