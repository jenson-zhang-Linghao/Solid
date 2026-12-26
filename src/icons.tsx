import { ui } from './i18n'
import {
  Camera,
  MousePointer2,
  Slash,
  SquareDot,
  Circle,
  RectangleHorizontal,
  Ruler,
  Scan,
  Box,
  Move,
  ZoomIn,
  ZoomOut,
  Orbit,
  Scale,
  Layers3,
  Grid2x2,
  Focus,
  Eye,
  Home,
  Component,
  FlipHorizontal,
  Rotate3d,
  Radius,
  Pill,
  Axis3d,
  Fullscreen,
  PenTool,
  Blend,
  FileBox,
  PanelLeft,
  FilePenLine,
} from 'lucide-react'
import type { Projection } from './engine'

const lineIcons: Record<string, typeof Box> = {
  studio: Camera,
  meshWorkspace: Layers3,
  drawing: FilePenLine,
  select: MousePointer2,
  line: Slash,
  arc: Radius,
  slot: Pill,
  centerRect: SquareDot,
  dimension: Ruler,
  rect: RectangleHorizontal,
  disk: Circle,
  measure: Ruler,
  fit: Scan,
  zoomIn: ZoomIn,
  zoomOut: ZoomOut,
  pan: Move,
  rotate: Orbit,
  mass: Scale,
  layer: Layers3,
  grid: Grid2x2,
  focus: Focus,
  hide: Eye,
  home: Home,
  part: Component,
  flip: FlipHorizontal,
  angle: Rotate3d,
  radius: Radius,
  axes: Axis3d,
  full: Fullscreen,
  sketch: PenTool,
  style: Blend,
  file: FileBox,
  panel: PanelLeft,
}
const front = '#a8ceff',
  side = '#689df0',
  top = '#e2f0ff',
  ink = '#265593',
  hot = '#f39a33'
function block(y = 0) {
  return (
    <g transform={`translate(0 ${y})`}>
      <path fill={front} d="M3 10 15 16 15 29 3 23Z" />
      <path fill={side} d="M15 16 29 9 29 22 15 29Z" />
      <path fill={top} d="M3 10 17 3 29 9 15 16Z" />
    </g>
  )
}
function dot(x: number, y: number, o = false) {
  return (
    <g key={x + ',' + y} transform={`translate(${x} ${y})`} stroke={o ? '#ba671b' : ink}>
      <path fill={o ? '#ffc771' : front} d="M-4 -2 0 -4 4 -2 4 2 0 4 -4 2Z" />
      <path d="M-4 -2 0 0 4 -2M0 0V4" />
    </g>
  )
}
export function Icon({ k, size = 28 }: { k: string; size?: number }) {
  if (k === 'surfacePatch' || k === 'surfaceSew') k = 'loft'
  if (k === 'surfaceTrim' || k === 'weldTrim') k = 'cut'
  if (k === 'surfaceThicken' || k === 'sheetBase') k = 'box'
  if (k === 'sheetBend') k = 'bevel'
  if (k === 'weldMember') k = 'sweep'
  if (k === 'sheetFlat' || k === 'cutList') k = 'file'
  if (k === 'stepBase') k = 'file'
  if (k === 'edgeRound') k = 'round'
  if (k === 'edgeBevel') k = 'bevel'
  if (k === 'revolveBoss') k = 'spin'
  if (k === 'revolveCut') k = 'groove'
  if (k === 'drill') k = 'hole'
  if (k === 'precise') k = 'focus'
  if (k === 'profileBoss') k = 'box'
  if (k === 'profileCut') k = 'cut'
  if (k === 'bodyBoolean') k = 'cut'
  if (k === 'pathRib') k = 'shellRib'
  if (k === 'guidedLoft') k = 'loft'
  if (k === 'spaceSweep') k = 'sweep'
  if (k === 'edgeChain') k = 'line'
  const IconLine = lineIcons[k]
  if (IconLine)
    return (
      <IconLine
        size={size * (size > 22 ? 0.87 : 1)}
        strokeWidth={size > 22 ? 1.75 : 1.8}
        fill={k === 'select' ? 'currentColor' : 'none'}
      />
    )
  const cut = ['cut', 'bore', 'groove'].includes(k)
  const plane = ['plane', 'plane0', 'plane1', 'plane2'].includes(k)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke={ink}
      strokeWidth={size < 23 ? 1.65 : 1.35}
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden
    >
      {k === 'draft' && (
        <g>
          <path fill={front} d="M8 9 16 13 15 29 2 22Z" />
          <path fill={side} d="M16 13 25 8 30 21 15 29Z" />
          <path fill={top} d="M8 9 17 4 25 8 16 13Z" />
          <path d="M2 22 15 29 30 21" stroke={hot} strokeWidth="2" />
          <path d="M2 21V6M2 12Q4 12 6 13" stroke="#b36610" strokeDasharray="2 2" />
        </g>
      )}
      {k === 'shell' && (
        <g>
          {block()}
          <path d="M7 10L17 5L25 9L15 14Z" fill="#4172b1" />
          <path d="M17 5V10L21 11" stroke="#204a80" />
          <path d="M11 12L17 9L21 11L15 14Z" fill="#8dbcf4" />
          <path d="M3 10L15 16L29 9" stroke="#ed921f" strokeWidth="1.75" />
        </g>
      )}
      {k === 'loftCut' && (
        <g>
          <g transform="translate(0 8) scale(1 .73)">{block()}</g>
          <path fill="#ffbf74" stroke="#ad5a07" d="M6 7Q6 11 10 17L11 21Q16 25 21 21L22 17Q26 11 26 7Z" />
          <ellipse cx="16" cy="7" rx="10" ry="4" stroke="#ad5a07" fill="#ffedcf" />
          <path d="M11 20Q16 16 21 20" strokeDasharray="2 2" stroke="#ad5a07" />
        </g>
      )}
      {k === 'loft' && (
        <g>
          <path fill={front} d="M10 7H23L29 23Q29 28 16 29Q3 28 3 23Z" />
          <path fill={side} stroke="none" d="M18 8L23 7L28 23Q28 27 20 28Z" />
          <path d="M3 23C4 17 28 17 29 23" strokeDasharray="2 2" />
          <ellipse cx="16.5" cy="7" rx="6.5" ry="3" fill={top} />
          <path d="M12 11L8 23" stroke="#f5fbff" strokeWidth="2" />
        </g>
      )}
      {k === 'sweepCut' && (
        <g>
          <g transform="translate(0 6) scale(1 .8)">{block()}</g>
          <path d="M7 17L15 12Q20 9 24 12T23 18L16 22" stroke="#a9570e" strokeWidth="6" />
          <path d="M7 17L15 12Q20 9 24 12T23 18L16 22" stroke="#ffc179" strokeWidth="3.6" />
          <ellipse cx="16" cy="22" rx="2.6" ry="2.2" fill="#ffe9cc" stroke="#ad5a07" />
        </g>
      )}
      {k === 'sweep' && (
        <>
          <path d="M3 23V14C3 7 8 3 15 3H25V12H15Q12 12 12 15V23Z" fill={front} />
          <path d="M7.5 22V15Q7.5 7.5 15 7.5H24" stroke="#f0f7ff" strokeWidth="2.7" />
          <ellipse cx="7.5" cy="23" rx="4.5" ry="3" fill="#e8f4ff" />
          <ellipse cx="7.5" cy="23" rx="2.2" ry="1.3" fill={ink} />
          <ellipse cx="25" cy="7.5" rx="3" ry="4.5" fill="#e8f4ff" />
          <ellipse cx="25" cy="7.5" rx="1.4" ry="2.3" fill={ink} />
          <path d="M17 25Q17 17 25 17H29" stroke="#df821e" strokeDasharray="2 2" />
        </>
      )}
      {['base', 'box', 'arch', 'boss', 'circle', 'bore', 'cut', 'partBox', 'hole', 'holes'].includes(k) && (
        <>
          <g transform={k === 'partBox' ? '' : 'translate(0 6) scale(1 .8)'}>{block()}</g>
          {['hole', 'holes'].includes(k) ? (
            <>
              <ellipse cx="16" cy="13.5" rx="6.5" ry="3.5" fill="#fff4de" stroke="#ae6309" />
              <ellipse cx="16" cy="14" rx="3.4" ry="1.7" fill={hot} stroke="#a66216" />
              <path d="M12.6 14v8m6.8-8v8" strokeDasharray="1.5 2" stroke="#bf7013" />
            </>
          ) : (
            k !== 'partBox' && (
              <>
                <path
                  d="M10 6V14L15 16.5 22 13V5L15 8.5Z"
                  fill={cut ? '#ffdb9a' : front}
                  stroke={cut ? '#b6661a' : ink}
                  strokeDasharray={cut ? '2 1' : undefined}
                />
                <path
                  d="M10 6 17 2.5 22 5 15 8.5Z"
                  fill={cut ? '#ffaa43' : top}
                  stroke={cut ? '#b6661a' : ink}
                />
                <path d="M15 8.5v8" stroke={cut ? '#b6661a' : ink} />
                {cut ? (
                  <path d="M25 2v12m-3-3 3 3 3-3" strokeWidth="2" stroke="#de7b20" />
                ) : (
                  <path d="M6 13V2m-3 3 3-3 3 3" stroke="#2075f8" strokeWidth="2" />
                )}
              </>
            )
          )}
        </>
      )}
      {['spin', 'groove'].includes(k) && (
        <>
          <path d="M7 9Q7 3 16 3T25 9v12q0 6-9 6t-9-6Z" fill={cut ? '#ffda97' : front} />
          <ellipse cx="16" cy="9" rx="9" ry="5.5" fill={cut ? '#fff0d1' : top} />
          <ellipse cx="16" cy="9" rx="4" ry="2.3" fill={cut ? hot : side} />
          <path d="M16 14V27" strokeDasharray="2 2" />
          <path
            d="M5 16C-6 25 20 34 29 19m-5 1 5-1v5"
            stroke={cut ? '#e97a17' : '#1e74ef'}
            strokeWidth="2.2"
          />
        </>
      )}
      {k === 'round' && (
        <>
          <path d="M3 10 16 3 29 9 16 16Z" fill={top} />
          <path d="M3 10 16 16V29L3 23Z" fill={front} />
          <path d="M16 16 29 9V22L16 29Z" fill={side} />
          <path
            d="M3 10 16 16C21 18.5 24 16 24 12L24 8 12 3.5 12 5Q12 11 3 10Z"
            fill="#f5f9ff"
            stroke="none"
          />
          <path d="M3 10C12 14.5 16 17 16 29L29 22C29 12 26 8 16 3Z" fill={top} />
          <path d="M3 10Q16 15 16 29" stroke="#1a71ef" strokeWidth="2.1" />
        </>
      )}
      {k === 'bevel' && (
        <>
          <path d="M3 10 16 3 29 9 16 16Z" fill={top} />
          <path d="M3 10 16 16V29L3 23Z" fill={front} />
          <path d="M16 16 29 9V22L16 29Z" fill={side} />
          <path d="M9 13 22 6 29 14 16 21Z" fill="#f9fbff" />
          <path d="M9 13 16 21" stroke="#2275ee" strokeWidth="2" />
        </>
      )}
      {k === 'linear' && [6, 16, 26].flatMap((x) => [10, 22].map((y) => dot(x, y, x === 6 && y === 22)))}
      {k === 'polar' && (
        <>
          <ellipse cx="16" cy="16" rx="12" ry="10" strokeDasharray="2 2" />
          {[
            [5, 12],
            [16, 6],
            [27, 12],
            [23, 24],
            [9, 24],
          ].map(([x, y]) => dot(x, y, x === 9))}
        </>
      )}
      {k === 'mirror' && (
        <>
          <path d="M16 2V30" strokeDasharray="3 2" />
          <path d="M2 24 12 7V24Z" fill={front} />
          <path d="M30 24 20 7V24Z" fill={top} />
        </>
      )}
      {k === 'mountPost' && (
        <g>
          <path d="M2 21L16 15L30 21V25L16 31L2 25Z" fill={front} />
          <path d="M2 21L16 27L30 21" />
          <path d="M8 7V21A8 3.7 0 0 0 24 21V7Z" fill="#ffbf68" stroke="#a55c13" />
          <ellipse cx="16" cy="7" rx="8" ry="3.8" fill="#ffebc5" stroke="#a55c13" />
          <ellipse cx="16" cy="7" rx="3.6" ry="1.8" fill="#bc681b" stroke="#a55c13" />
        </g>
      )}
      {(k === 'shellRib' || k === 'radialRib') && (
        <g>
          <path fill={front} d="M2 17 17 10 30 16 15 24Z" />
          <path fill={side} d="M2 17 15 24 30 16V21L15 29 2 22Z" />
          <path fill="#ffbf68" stroke="#a55c13" d="M7 19V10L21 3 25 5V14L11 21Z" />
          <path stroke="#a55c13" d="M7 10 11 12 25 5M11 12V21" />
        </g>
      )}
      {k === 'rib' && (
        <>
          <path d="M3 20 17 14 29 20 15 27Z" fill={front} />
          <path d="M3 20V5L16 11V26Z" fill={top} />
          <path d="M12 10 10 9V23L20 25 23 23Z" fill={side} />
        </>
      )}
      {plane && (
        <g stroke="#2876d5" fill="#d8ebff">
          {k === 'plane' && <path d="M4 12 17 5 28 11 15 18Z" fill="#f7fbff" strokeDasharray="2 2" />}
          <path
            d={
              k === 'plane0'
                ? 'M4 8 24 3 24 24 4 29Z'
                : k === 'plane2'
                  ? 'M7 3 25 10 25 29 7 22Z'
                  : k === 'plane1'
                    ? 'M2 18 18 7 30 14 14 25Z'
                    : 'M3 21 17 13 29 20 15 28Z'
            }
          />
          {k === 'plane' && <path d="M4 12v9m24-10v9" strokeDasharray="2 2" />}
        </g>
      )}
      {k === 'origin' && (
        <g strokeWidth="2.8">
          <path d="M11 20V3m-3 4 3-4 3 4" stroke="#1fa36e" />
          <path d="M11 20H29m-4-3 4 3-4 3" stroke="#ed5256" />
          <path d="M11 20 3 29" stroke="#2a75df" />
        </g>
      )}
      {k === 'section' && (
        <>
          {block()}
          <path d="M1 21 16 13 31 20 16 28Z" fill="#ffdd92" fillOpacity=".9" stroke="#c97317" />
        </>
      )}
      {k === 'material' && (
        <>
          <defs>
            <radialGradient id="ball" cx=".32" cy=".27" r=".75">
              <stop stopColor="#fff" />
              <stop offset=".33" stopColor="#cfdbea" />
              <stop offset=".8" stopColor="#77869e" />
              <stop offset="1" stopColor="#a9b6c9" />
            </radialGradient>
          </defs>
          <circle cx="16" cy="16" r="13" fill="url(#ball)" stroke="#718199" />
        </>
      )}
    </svg>
  )
}

export function ViewCube({ axes, view }: { axes: Projection['axes']; view: (v: string) => void }) {
  if (!axes.length) return null
  const a = axes.map((v) => [v[0] * 24, -v[1] * 24, v[2]])
  const names = [
    ['左', '右'],
    ['下', '上'],
    ['后', '前'],
  ]
  return (
    <svg viewBox="-60 -60 120 120" className="viewcube">
      <ellipse
        rx="55"
        ry="21"
        cy="17"
        fill="none"
        stroke="#b8c6da"
        strokeWidth="1.1"
        strokeDasharray="110 7 52 7 74"
      />
      {a.map(([x, y, z], i) => {
        const sign = z < 0 ? -1 : 1
        if (Math.abs(z) < 0.001) return null
        const label = names[i][+(z > 0)]
        const u = i === 0 ? a[2].map((t) => -sign * t) : i === 2 ? a[0].map((t) => sign * t) : a[0]
        const v = i === 1 ? a[2].map((t) => sign * t) : a[1].map((t) => -t)
        return (
          <g
            key={i}
            onClick={() => view(label + '视')}
            transform={`matrix(${u[0]} ${u[1]} ${v[0]} ${v[1]} ${sign * x} ${sign * y})`}
          >
            <rect
              x="-1"
              y="-1"
              width="2"
              height="2"
              fill={['#d4deed', '#fbfdff', '#edf3fb'][i]}
              stroke="#8394af"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
            <text
              x="0"
              y="0"
              textAnchor="middle"
              dominantBaseline="central"
              fontSize=".62"
              fontWeight="600"
              fill="#52647d"
            >
              {ui(label)}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
export function Axes({ axes }: { axes: Projection['axes'] }) {
  return (
    <svg className="axes" viewBox="-50 -50 100 100">
      {axes.map(([x, y, z], i) => {
        const c = ['#ec5353', '#1bad71', '#307bfa'][i],
          r = Math.hypot(x, y)
        if (r < 0.02) return null
        return (
          <g key={i}>
            <g transform={`rotate(${(Math.atan2(-y, x) * 180) / Math.PI})`}>
              <path stroke={c} strokeWidth="2.3" d={`M0 0H${r * 31}`} />
              <path fill={c} d={`M${31 * r + 5} 0l-9 3v-6Z`} />
            </g>
            <text
              x={x * (31 + 13 / r)}
              y={-y * (31 + 13 / r)}
              textAnchor="middle"
              dominantBaseline="central"
              fontWeight="600"
              fontSize="12"
              fill={c}
            >
              {'XYZ'[i]}
            </text>
          </g>
        )
      })}
      <circle r="3" fill="#8696a9" />
    </svg>
  )
}
