import { ui } from './i18n'
import { Axis3d, RotateCcw, Scan } from 'lucide-react'
import type { Feature } from './project'
import { planeFrame, toView } from './frame'

type Props = { draft: Feature; edit: (f: Feature) => void }
export function PlaneMode({ draft, edit }: Props) {
  const { plane, offset, tilt } = draft.p
  return (
    <div className="finish-mode">
      <button
        type="button"
        className={tilt === undefined ? 'on' : ''}
        onClick={() => edit({ ...draft, p: { plane, offset } })}
      >
        {ui('平行偏移')}
      </button>
      <button
        type="button"
        className={tilt !== undefined ? 'on' : ''}
        onClick={() => {
          if (tilt === undefined) edit({ ...draft, p: { plane, offset, tilt: 30, azimuth: 0 } })
        }}
      >
        {ui('角度基准面')}
      </button>
    </div>
  )
}
export function PlaneInfo({ draft, edit, normal }: Props & { normal: () => void }) {
  const { plane, tilt, azimuth } = draft.p
  const direction = toView(planeFrame(plane, tilt, azimuth).n)
  return (
    <div className="plane-info">
      {tilt !== undefined && (
        <>
          <div className="plane-presets">
            {[0, 90, 180, 270].map((a, i) => (
              <button
                type="button"
                key={a}
                className={((azimuth % 360) + 360) % 360 === a ? 'on' : ''}
                onClick={() => edit({ ...draft, p: { ...draft.p, azimuth: a } })}
              >
                {['+U', '+V', '−U', '−V'][i]}
              </button>
            ))}
          </div>
          <p>{ui('方位角从草图横轴 U 向纵轴 V 计量。偏移距离沿倾斜后的法线计算。')}</p>
        </>
      )}
      <div className="plane-vector">
        <strong>
          <Axis3d size={15} />
          {ui('法线方向')}
        </strong>
        <div>
          {direction.map((n, i) => (
            <span key={i}>
              <b>{'XYZ'[i]}</b>
              {Number(n.toFixed(3))}
            </span>
          ))}
        </div>
      </div>
      <div className="plane-buttons">
        <button type="button" onClick={normal}>
          <Scan size={15} />
          {ui('正视基准面')}
        </button>
        {tilt !== undefined && (
          <button type="button" onClick={() => edit({ ...draft, p: { ...draft.p, tilt: -tilt } })}>
            <RotateCcw size={14} />
            {ui('反向倾斜')}
          </button>
        )}
      </div>
    </div>
  )
}
