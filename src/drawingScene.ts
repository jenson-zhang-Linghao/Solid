import { currentLanguage, formatMessage, ui } from './i18n'
import {
  drawingScales,
  drawingTarget,
  isCircular,
  paperSizes,
  viewNames,
  type DrawingGeometry,
  type DrawingTargets,
  type DrawingSheet,
  type View,
} from './drawing'
import { resolveDimension, type DimensionTargets } from './drawingDimensions'
import type { Pt } from './sketch'

export type Stroke = { points: Pt[]; width: number; dash?: number[]; view?: View }
export type Label = { at: Pt; value: string; size: number; annotation?: number }
export type SheetScene = {
  width: number
  height: number
  strokes: Stroke[]
  labels: Label[]
  issues: string[]
  blocked?: boolean
}

const fmt = (n: number) => String(+n.toFixed(4))
function hatch(paths: Pt[][]): Pt[][] {
  const bins = new Map<number, number[]>()
  const spacing = 3 * Math.SQRT2
  for (const path of paths)
    for (let i = 1; i < path.length; i++) {
      let a = path[i - 1],
        b = path[i]
      if (a[0] + a[1] > b[0] + b[1]) [a, b] = [b, a]
      const start = a[0] + a[1],
        end = b[0] + b[1]
      for (let bin = Math.ceil(start / spacing); bin < end / spacing; bin++) {
        const t = (bin * spacing - start) / (end - start)
        const x = a[0] + (b[0] - a[0]) * t
        const hits = bins.get(bin) ?? []
        hits.push(x)
        bins.set(bin, hits)
      }
    }
  const result: Pt[][] = []
  for (const [bin, hits] of bins) {
    hits.sort((a, b) => a - b)
    if (hits.length % 2) continue
    for (let i = 0; i < hits.length; i += 2) {
      const a = hits[i],
        b = hits[i + 1]
      if (b - a > 0.02)
        result.push([
          [a, bin * spacing - a],
          [b, bin * spacing - b],
        ])
    }
  }
  return result
}

export function makeSheet(
  sheet: DrawingSheet,
  data: DrawingGeometry,
  holes: DrawingTargets,
  partName: string,
  pagination = '1 / 1',
  dimensions?: DimensionTargets,
): SheetScene {
  const [width, height] = paperSizes[sheet.paper]
  const factor = drawingScales[sheet.scale]
  const strokes: Stroke[] = [],
    labels: Label[] = [],
    issues: string[] = []
  const line = (points: Pt[], width = 0.25, dash?: number[], view?: View) =>
    strokes.push({ points, width, dash, view })
  const text = (at: Pt, value: string, size = 3) => labels.push({ at, value, size })
  let blocked = false
  function issue(message: string) {
    issues.push(message)
    blocked = true
  }
  const rect = (x: number, y: number, w: number, h: number) =>
    line(
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
        [x, y],
      ],
      0.4,
    )
  const frame = 8,
    titleTop = height - 29
  rect(frame, frame, width - 2 * frame, height - 2 * frame)
  const titleX = width - 160
  const english = currentLanguage() === 'en'
  rect(titleX, titleTop, width - frame - titleX, 21)
  line([
    [titleX, titleTop + 11],
    [width - frame, titleTop + 11],
  ])
  for (const x of [titleX + 46, titleX + 86, titleX + 117])
    line([
      [x, titleTop + 11],
      [x, height - frame],
    ])
  text([titleX + 3, titleTop + 4], (sheet.title || ui(partName)).slice(0, 38), 3.6)
  text(
    [titleX + 3, titleTop + 9],
    formatMessage('图号 {0}   版本 {1}', sheet.number.slice(0, 32), sheet.revision.slice(0, 8)),
    2.65,
  )
  text([titleX + 3, titleTop + 17], `${ui('绘制')} ${sheet.author.slice(0, 13)}`, 2.65)
  text([titleX + 49, titleTop + 17], ui('比例'), 2.65)
  text([titleX + (english ? 60 : 55), titleTop + 17], `${sheet.scale} · mm`, 2.65)
  text([titleX + 89, titleTop + 17], `${sheet.paper} · ${pagination}`, 2.65)
  text([titleX + 120, titleTop + 17], ui('第三角法'), 2.65)
  text([frame + 4, height - 13], formatMessage('剖面位置 Y = {0} mm', fmt(data.sectionY)), 2.65)

  const [xmin, ymin, zmin] = data.min,
    [xmax, ymax, zmax] = data.max
  const dx = (xmax - xmin) * factor,
    dy = (ymax - ymin) * factor,
    dz = (zmax - zmin) * factor
  const gap = 26,
    rowGap = 23,
    rightWidth = Math.max(dx, dy)
  const gridWidth = dx + gap + rightWidth,
    gridHeight = Math.max(dy, dz) + rowGap + dz
  if (gridWidth > width - 44 || gridHeight > titleTop - 33) {
    issue('视图超出图框，请减小比例或改用 A3。')
    return { width, height, strokes, labels, issues, blocked }
  }
  const x = (width - gridWidth) / 2,
    y = 14 + (titleTop - 29 - gridHeight) / 2
  const u = x + dx + gap,
    lower = y + Math.max(dy, dz) + rowGap
  const boxes: Record<View, { left: number; top: number; u: number; v: number; w: number; h: number }> = {
    top: { left: x, top: y, u: xmin, v: ymax, w: dx, h: dy },
    front: { left: x, top: lower, u: xmin, v: zmax, w: dx, h: dz },
    right: { left: u, top: lower, u: ymin, v: zmax, w: dy, h: dz },
    section: { left: u, top: y + (Math.max(dy, dz) - dz) / 2, u: xmin, v: zmax, w: dx, h: dz },
  }
  function paper(view: View, [a, b]: Pt): Pt {
    const box = boxes[view]
    return [box.left + (a - box.u) * factor, box.top + (box.v - b) * factor]
  }
  for (const view of Object.keys(boxes) as View[]) {
    const box = boxes[view],
      paths = data.views[view]
    const visible = paths.visible.map((path) => path.map((p) => paper(view, p)))
    if (view === 'section') {
      if (!visible.length) issues.push('当前 Y 位置没有剖切轮廓。')
      for (const path of hatch(visible)) line(path, 0.13, undefined, view)
    }
    if (sheet.hidden)
      for (const path of paths.hidden)
        line(
          path.map((p) => paper(view, p)),
          0.17,
          [1.4, 0.8],
          view,
        )
    for (const path of visible) line(path, 0.36, undefined, view)
    text([box.left, box.top + box.h + 6], ui(viewNames[view]), 3)
  }
  if (data.views.section.visible.length) {
    const [x1, yy] = paper('top', [xmin, data.sectionY]),
      [x2] = paper('top', [xmax, data.sectionY])
    line(
      [
        [x1 - 5, yy],
        [x2 + 5, yy],
      ],
      0.22,
      [5, 1, 1, 1],
    )
    for (const a of [x1 - 5, x2 + 5]) {
      line(
        [
          [a, yy + 4],
          [a, yy - 2],
          [a - 0.9, yy],
          [a, yy - 2],
          [a + 0.9, yy],
        ],
        0.35,
      )
      text([a - 1.1, yy + 7], 'A')
    }
  }

  sheet.annotations.forEach((a, index) => {
    const prefix = `标注 ${index + 1} `
    const outside = ([x, y]: Pt) =>
      x < frame + 0.3 || x > width - frame - 0.3 || y < frame + 0.3 || y > titleTop - 0.3
    const insideText = (at: Pt, value: string) =>
      !outside([at[0] - 0.2, at[1] - 3.2]) && !outside([at[0] + value.length * 1.85 + 0.2, at[1] + 0.8])
    const arrow = (tip: Pt, towards: Pt) => {
      const d = Math.hypot(towards[0] - tip[0], towards[1] - tip[1]) || 1
      const ux = (towards[0] - tip[0]) / d,
        uy = (towards[1] - tip[1]) / d
      const length = Math.min(2.6, d * 0.65)
      return [
        [tip[0] + length * ux - 0.42 * uy, tip[1] + length * uy + 0.42 * ux],
        tip,
        [tip[0] + length * ux + 0.42 * uy, tip[1] + length * uy - 0.42 * ux],
      ] as Pt[]
    }
    function leader(center: Pt, tip: Pt, value: string) {
      const [ox, oy] = a.offset
      const y = center[1] + oy
      const labelWidth = value.length * 1.85
      const left = center[0] + ox - (ox < 0 ? labelWidth : 0)
      const lead: Pt = [ox < 0 ? left + labelWidth + 1 : left, y]
      return {
        at: [left + 0.5, y - 0.8] as Pt,
        paths: [[tip, lead, [ox < 0 ? left : left + labelWidth + 1, y]], arrow(tip, lead)] as Pt[][],
      }
    }
    function annotate(value: string, at: Pt, paths: Pt[][]) {
      if (!insideText(at, value) || paths.some((path) => path.some(outside))) {
        issue(prefix + '超出绘图区，请调整标注位置。')
        return
      }
      paths.forEach((path) => line(path, 0.2))
      labels.push({ at, value, size: 3, annotation: index + 1 })
    }
    if (!isCircular(a)) {
      const result = resolveDimension(a, dimensions)
      if (!result.geometry) {
        issue(prefix + result.issue)
        return
      }
      const dim = result.geometry
      const [ox, oy] = a.offset
      if (dim.kind === 'radius') {
        const center = paper(a.view, dim.circle.center),
          r = dim.value * factor
        const length = Math.hypot(ox, oy)
        const tip: Pt = dim.circle.tip
          ? paper(a.view, dim.circle.tip)
          : [center[0] + r * (length ? ox / length : 1), center[1] + r * (length ? oy / length : 0)]
        const value = 'R' + fmt(dim.value)
        const placement = leader(center, tip, value)
        annotate(value, placement.at, placement.paths)
      } else if (dim.kind === 'linear') {
        const [p, q] = dim.points.map((point) => paper(a.view, point))
        const length = dim.value * factor
        const normal: Pt = [(p[1] - q[1]) / length, (q[0] - p[0]) / length]
        const distance = normal[0] * ox + normal[1] * oy
        const position = ([x, y]: Pt, amount: number): Pt => [x + amount * normal[0], y + amount * normal[1]]
        const u = position(p, distance),
          v = position(q, distance)
        const extension = distance + (distance < 0 ? -1.5 : 1.5)
        const value = fmt(dim.value)
        const at: Pt = [(p[0] + q[0]) / 2 + ox - value.length * 0.8, (p[1] + q[1]) / 2 + oy - 0.9]
        annotate(value, at, [
          [p, position(p, extension)],
          [q, position(q, extension)],
          [u, v],
          arrow(u, v),
          arrow(v, u),
        ])
      } else {
        const center = paper(a.view, dim.center)
        const radius = Math.max(6, Math.hypot(ox, oy) - 3)
        const start = Math.atan2(dim.start[1], dim.start[0])
        const count = Math.max(8, Math.ceil(Math.abs(dim.sweep) / 0.08))
        const arc = Array.from({ length: count + 1 }, (_, i): Pt => {
          const t = start + (dim.sweep * i) / count
          return [center[0] + radius * Math.cos(t), center[1] - radius * Math.sin(t)]
        })
        const value = fmt(dim.value) + '°'
        const at: Pt = [center[0] + ox - value.length * 0.8, center[1] + oy - 0.9]
        const labelAnchor: Pt = [center[0] + ox, center[1] + oy]
        const middle = arc[Math.floor(count / 2)]
        const labelGuide =
          Math.hypot(labelAnchor[0] - middle[0], labelAnchor[1] - middle[1]) > 4
            ? [[middle, labelAnchor]]
            : []
        annotate(value, at, [
          [center, arc[0]],
          [center, arc[count]],
          arc,
          arrow(arc[0], arc[Math.min(count, 3)]),
          arrow(arc[count], arc[count - 3]),
          ...labelGuide,
        ])
      }
      return
    }
    const target = drawingTarget(holes, a)
    if (!target) {
      issue(prefix + '已失联，请重选圆边。')
      return
    }
    const [cx, cy] = paper(a.view, target.center),
      r = target.radius * factor
    if (a.kind === 'center') {
      const d = r + 2
      if (outside([cx - d, cy - d]) || outside([cx + d, cy + d])) {
        issue(prefix + '中心线超出绘图区，请减小出图比例。')
        return
      }
      line(
        [
          [cx - d, cy],
          [cx + d, cy],
        ],
        0.2,
        [4, 0.8, 0.8, 0.8],
      )
      line(
        [
          [cx, cy - d],
          [cx, cy + d],
        ],
        0.2,
        [4, 0.8, 0.8, 0.8],
      )
      return
    }
    const [ox, oy] = a.offset
    const length = Math.hypot(ox, oy)
    const tip: Pt = target.tip
      ? paper(a.view, target.tip)
      : [cx + r * (length ? ox / length : 1), cy + r * (length ? oy / length : 0)]
    const value =
      'Ø' +
      fmt(target.radius * 2) +
      (a.plus || a.minus
        ? a.plus === a.minus
          ? ' ±' + fmt(a.plus)
          : ` +${fmt(a.plus)}/−${fmt(a.minus)}`
        : '')
    const placement = leader([cx, cy], tip, value)
    annotate(value, placement.at, placement.paths)
  })

  return { width, height, strokes, labels, issues, blocked }
}
