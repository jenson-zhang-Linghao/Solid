import { ui } from './i18n'
import { useState } from 'react'
import { Download } from 'lucide-react'
import { exportFlatDxf } from './dxf'
import { downloadBlob } from './drawingPdf'
import type { FlatPattern } from './sheetMetal'
import type { FlatCut } from './sheetCut'
import { weldCutCsv, weldCutList, type CutItem } from './weldments'

const fmt = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 3 })
function cutPath({ vertices }: FlatCut, width: number) {
  const [x, y] = vertices[0].point
  const segments = vertices.map(({ point: [a, b], bulge }, i) => {
    const [u, v] = vertices[(i + 1) % vertices.length].point
    const end = u + ' ' + (width - v)
    const radius = Math.hypot(u - a, v - b) / 2
    return bulge ? 'A ' + radius + ' ' + radius + ' 0 0 0 ' + end : 'L ' + end
  })
  return ['M ' + x + ' ' + (width - y), ...segments, 'Z'].join(' ')
}
export function FlatPanel({ pattern, name }: { pattern: FlatPattern; name: string }) {
  const [withBends, setWithBends] = useState(true)
  const { length, width } = pattern
  const pad = Math.min(length, width) / 15
  return (
    <>
      <div className="flat-preview">
        <svg
          role="img"
          aria-label={ui('钣金展开预览')}
          viewBox={`-${pad} -${pad} ${length + 2 * pad} ${width + 2 * pad}`}
        >
          <rect
            width={length}
            height={width}
            fill="#f3f8ff"
            stroke="#22334b"
            vectorEffect="non-scaling-stroke"
          />
          {pattern.holes.map((hole) => (
            <circle
              key={hole.id}
              cx={hole.x}
              cy={width - hole.y}
              r={hole.radius}
              fill="none"
              stroke="#22334b"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {pattern.cuts.map((cut) => (
            <path
              key={cut.id}
              aria-label={ui(cut.name)}
              data-cut={cut.id}
              fill="none"
              stroke="#22334b"
              vectorEffect="non-scaling-stroke"
              d={cutPath(cut, width)}
            />
          ))}
          {withBends &&
            pattern.bends.map((b) => (
              <line
                key={b.id}
                x1={b.at}
                x2={b.at}
                y1={0}
                y2={width}
                stroke={b.angle > 0 ? '#2564b5' : '#a84b34'}
                strokeDasharray="5 4"
                vectorEffect="non-scaling-stroke"
              />
            ))}
        </svg>
      </div>
      <p className="manufacturing-summary">
        {ui(name)} · {fmt(length)} × {fmt(width)}{ui(' mm · 板厚 ')}{fmt(pattern.thickness)} mm
        {ui(!!pattern.holes.length && ' · ' + pattern.holes.length + ' 个圆孔')}
        {ui(!!pattern.cuts.length && ' · ' + pattern.cuts.length + ' 个长圆孔或闭合切口')}
      </p>
      {!!pattern.bends.length && (
        <div className="manufacturing-table">
          <table aria-label={ui('折弯余量')}>
            <thead>
              <tr>
                <th>{ui('折弯角')}</th>
                <th>{ui('内弯半径（mm）')}</th>
                <th>{ui('折弯余量（mm）')}</th>
                <th>{ui('折弯线位置（mm）')}</th>
              </tr>
            </thead>
            <tbody>
              {pattern.bends.map((b) => (
                <tr key={b.id}>
                  <td>{fmt(b.angle)}°</td>
                  <td>{fmt(b.radius)}</td>
                  <td>{fmt(b.allowance)}</td>
                  <td>{fmt(b.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="actions">
        <label className="manufacturing-check">
          <input type="checkbox" checked={withBends} onChange={(e) => setWithBends(e.target.checked)} />
          {ui('包含折弯线')}
        </label>
        <button
          className="primary"
          onClick={() =>
            downloadBlob(
              new Blob([exportFlatDxf(pattern, withBends)], { type: 'application/dxf' }),
              name + '-展开.dxf',
            )
          }
        >
          <Download size={16} />
          {ui('下载展开 DXF')}
        </button>
      </div>
    </>
  )
}
export function CutListPanel({ items, name }: { items: CutItem[]; name: string }) {
  const rows = weldCutList(items)
  return (
    <>
      <div className="manufacturing-table">
        <table aria-label={ui('焊件切割清单')}>
          <thead>
            <tr>
              {[
                '型材',
                '数量',
                '最大下料长（mm）',
                '中心长（mm）',
                '起端斜角 / 方位',
                '末端斜角 / 方位',
                '实例',
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id}>
                <td>{i.profile}</td>
                <td>{i.quantity}</td>
                <td>{fmt(i.length)}</td>
                <td>{fmt(i.centerLength)}</td>
                <td>
                  {fmt(i.startAngle)}° / {fmt(i.startClock)}°
                </td>
                <td>
                  {fmt(i.endAngle)}° / {fmt(i.endClock)}°
                </td>
                <td>{i.members.join(' / ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="actions">
        <button
          className="primary"
          onClick={() =>
            downloadBlob(
              new Blob([weldCutCsv(items)], { type: 'text/csv;charset=utf-8' }),
              name + '-切割清单.csv',
            )
          }
        >
          <Download size={16} />
          {ui('下载切割清单 CSV')}
        </button>
      </div>
    </>
  )
}
