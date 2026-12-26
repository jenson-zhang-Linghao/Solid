import * as T from 'three/webgpu'
import {
  attribute,
  normalView,
  normalLocal,
  positionLocal,
  vec3,
  texture3D,
  uniform,
  mix,
  float,
} from 'three/tsl'
import type { Shape } from './model'

// Fill a small volume by scanning each Z column through the closed mesh.
// Two separable blur scales approximate contact and cavity shading in model space.
function occupancy(s: Shape, bounds: T.Box3) {
  const size = bounds.getSize(new T.Vector3()),
    cell = Math.max(size.x, size.y, size.z) / 116
  const start = bounds.min.clone().addScalar(-cell * 16)
  const [w, h, d] = size.toArray().map((v) => Math.ceil(v / cell) + 32)
  let a = new Float32Array(w * h * d),
    b = a.slice()
  const pts = s.pos.map((v, i) => (v - start.getComponent(i % 3)) / cell - 0.5)
  for (let i = 0; i < s.index.length; i += 3) {
    const p = s.index[i] * 3,
      q = s.index[i + 1] * 3,
      r = s.index[i + 2] * 3
    const x0 = pts[p],
      y0 = pts[p + 1],
      u = pts[q] - x0,
      v = pts[q + 1] - y0,
      t = pts[r] - x0,
      l = pts[r + 1] - y0
    const det = u * l - v * t
    if (Math.abs(det) < 1e-8) continue
    const xmax = Math.max(x0, pts[q], pts[r]),
      ymax = Math.max(y0, pts[q + 1], pts[r + 1])
    for (let y = Math.ceil(Math.min(y0, pts[q + 1], pts[r + 1])); y <= ymax; y++)
      for (let x = Math.ceil(Math.min(x0, pts[q], pts[r])); x <= xmax; x++) {
        const f = ((x - x0) * l - (y - y0) * t) / det,
          g = ((y - y0) * u - (x - x0) * v) / det
        if (f < 0 || g < 0 || f + g > 1) continue
        const z = Math.ceil(pts[p + 2] * (1 - f - g) + pts[q + 2] * f + pts[r + 2] * g)
        a[(z * h + y) * w + x] += Math.sign(-det)
      }
  }
  for (let i = w * h; i < a.length; i++) a[i] += a[i - w * h]
  for (let i = 0; i < a.length; i++) a[i] = a[i] > 0 ? 1 : 0
  const data = new Uint8Array(a.length * 2)
  function blur(radius: number, stride: number, len: number) {
    for (let block = 0; block < a.length; block += stride * len) {
      for (let off = block; off < block + stride; off++) {
        let sum = 0
        for (let j = 0; j < len + radius; j++) {
          if (j < len) sum += a[off + j * stride]
          if (j > radius * 2) sum -= a[off + (j - radius * 2 - 1) * stride]
          if (j >= radius) b[off + (j - radius) * stride] = sum / (2 * radius + 1)
        }
      }
    }
    const temp = a
    a = b
    b = temp
  }
  for (let k = 0; k < 2; k++) {
    const r = k ? 5 : 2
    for (let j = 0; j < 2; j++) {
      blur(r, 1, w)
      blur(r, w, h)
      blur(r, w * h, d)
    }
    for (let j = 0; j < a.length; j++) data[2 * j + k] = Math.round(a[j] * 255)
  }
  const map = new T.Data3DTexture(data, w, h, d)
  map.format = T.RGFormat
  map.minFilter = map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return { map, start, cell, span: new T.Vector3(w, h, d).multiplyScalar(cell) }
}

export function studio(s: Shape, box: T.Box3, instanceColors = false) {
  const volume = instanceColors ? undefined : occupancy(s, box)
  const mat = new T.MeshBasicNodeMaterial()
  const n = normalView
  const ao = ({ map, start, cell, span }: ReturnType<typeof occupancy>, distance: number) =>
    texture3D(
      map,
      positionLocal
        .sub(uniform(start))
        .add(normalLocal.mul(uniform(cell * distance)))
        .div(uniform(span)),
    )
  const shade = volume ? ao(volume, 2.8).r.mul(0.61).add(ao(volume, 7.1).g.mul(0.7)).clamp(0, 0.45).oneMinus() : float(1)
  const band = (x: typeof n.y, w: number) => x.mul(x).mul(-w).exp()
  const light = n.y
    .mul(0.25)
    .sub(n.x.mul(0.17))
    .add(n.z.mul(0.045))
    .add(0.55)
    .add(band(n.y.sub(n.x.mul(0.23)).sub(0.64), 34).mul(0.24))
    .add(band(n.y.add(n.x.mul(0.22)).add(0.65), 60).mul(0.16))
    .add(band(n.x.sub(0.9), 170).mul(0.15))
  const tint = uniform(new T.Vector3(1, 1, 1))
  const metal = light
    .mul(vec3(0.98, 1.019, 1.065))
    .add(vec3(0.005, 0.023, 0.056))
    .mul(instanceColors ? attribute('instanceTint', 'vec3') : tint)
  const selected = attribute('selected', 'float')
  const blue = mix(metal, vec3(0.24, 0.61, 1), selected.clamp(0, 1).mul(0.78))
  const col = instanceColors ? mix(blue, vec3(1, 0.25, 0.21), selected.negate().clamp(0, 1).mul(0.85)) : blue
  const stripes = positionLocal.x.add(positionLocal.y).mul(1.9).sin().smoothstep(0.76, 0.99)
  const face = mix(col, vec3(0.86, 0.91, 1).sub(stripes.mul(0.39)), attribute('sectionFace', 'float'))
  mat.colorNode = face.mul(shade).clamp(0.025, 1).pow(float(2.2))
  mat.polygonOffset = true
  mat.polygonOffsetFactor = 1
  mat.polygonOffsetUnits = 1
  return { mat, tint, map: volume?.map, shade }
}
