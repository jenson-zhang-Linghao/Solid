import { ui } from './i18n'
import { Component, Dot, Minus, MousePointer2 } from 'lucide-react'
import type { Engine } from './engine'
import { faceName, type Pick } from './topology'
export type Filter = 'auto' | Pick['kind']
const tools = [
  ['auto', '自动', MousePointer2],
  ['face', '面', Component],
  ['edge', '边', Minus],
  ['vertex', '点', Dot],
] as const
export function PickFilter({ filter, change }: { filter: Filter; change: (f: Filter) => void }) {
  return (
    <div className="pick-filter floating" aria-label={ui('选择过滤器')}>
      {tools.map(([key, label, Icon]) => (
        <button
          key={key}
          title={ui(key === 'auto' ? '自动选择 · Shift 多选' : '只选择' + label)}
          aria-pressed={key === filter}
          onClick={() => change(key)}
        >
          <Icon size={15} />
          {ui(label)}
        </button>
      ))}
    </div>
  )
}
export function PickLines({ engine, picks, hover }: { engine: Engine; picks: Pick[]; hover?: Pick }) {
  const items = [hover, ...picks].filter((p): p is Pick => !!p && p.kind !== 'face')
  if (!items.length) return null
  return (
    <svg className="rubber pick-lines">
      {items.map((p, i) => {
        const color = picks.includes(p) ? '#0867f8' : '#ef8c18'
        if (p.kind === 'vertex') {
          const [x, y] = engine.screen(p.index)
          return <circle key={i} cx={x} cy={y} r="5.5" fill={color} stroke="white" strokeWidth="2" />
        }
        if (p.kind === 'edge')
          return (
            <path
              key={i}
              d={p.segments.map(([a, b]) => 'M' + engine.screen(a) + 'L' + engine.screen(b)).join('')}
              fill="none"
              stroke={color}
              strokeLinecap="round"
              strokeWidth="3.5"
            />
          )
        return null
      })}
    </svg>
  )
}
export function describe(picks: Pick[], unit: string, scale: number) {
  const fmt = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 3 })
  const p = picks[0]
  if (picks.length > 1) {
    const faces = picks.filter((p) => p.kind === 'face'),
      edges = picks.filter((p) => p.kind === 'edge')
    if (faces.length === picks.length)
      return (
        faces.length + ' 个面 · ' + fmt(faces.reduce((a, f) => a + f.area, 0) * scale ** 2) + ' ' + unit + '²'
      )
    if (edges.length === picks.length)
      return edges.length + ' 条边 · ' + fmt(edges.reduce((a, e) => a + e.length, 0) * scale) + ' ' + unit
    return '已选 ' + picks.length + ' 项'
  }
  if (p.kind === 'vertex') return '顶点'
  if (p.kind === 'edge') return '边 · ' + fmt(p.length * scale) + ' ' + unit
  return (
    (p.rotary ? (p.rotary.kind === 'cone' ? '圆锥面' : '圆柱面') :
      p.basis ? '斜面' : p.plane !== undefined ? faceName(p.plane, p.sign) : '面') +
    ' · ' +
    fmt(p.area * scale ** 2) +
    ' ' +
    unit +
    '²'
  )
}
