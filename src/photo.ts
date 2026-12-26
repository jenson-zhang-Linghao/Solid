import * as T from 'three/webgpu'
import { normalView, uniform, float, vec3, mix, attribute } from 'three/tsl'
import type { Engine } from './engine'
import type { studio } from './shading'

import {
  backgrounds,
  type FaceAppearance,
  type MaterialGraph,
  type Photo,
  type StudioMaterial,
} from './studioSpec'
import { materialPrograms } from './photoMaterial'
import { photoFaces } from './photoFaces'

// Camera-space soft boxes. Roughness widens the reflected strips and reduces peak intensity.
export function photoLighting(shader: ReturnType<typeof studio>) {
  const gain = uniform(1)
  const axis = uniform(new T.Vector2())
  const keyPower = uniform(1)
  const fillPower = uniform(1)
  const selection = uniform(1)
  const materials = materialPrograms(({ color, metal, rough }) => {
    const n = normalView
    const x = n.x.mul(axis.y).sub(n.y.mul(axis.x))
    const y = n.y.mul(axis.y).add(n.x.mul(axis.x))
    const z = n.z.clamp(0, 1)
    const reflection = vec3(x, y, z)
      .mul(z.mul(2))
      .sub(vec3(0, 0, 1))
    const box = (d: typeof n.x, width: number) => {
      const spread = d.div(rough.mul(rough).mul(0.5).add(width))
      return spread.mul(spread).negate().exp()
    }
    const main = box(reflection.y.sub(0.74), 0.13).mul(reflection.z.smoothstep(-0.8, 0.1))
    const fill = box(reflection.x.add(0.83), 0.045).mul(reflection.y.smoothstep(-0.85, 0.1))
    const rim = box(reflection.x.sub(0.92), 0.08)
    const strip = box(reflection.x.add(0.37), 0.056).mul(reflection.z.smoothstep(-0.65, 0.2))
    const spec = main
      .mul(keyPower.mul(1.24))
      .add(fill.mul(fillPower.mul(0.9)))
      .add(rim.mul(fillPower.mul(0.93)))
      .add(strip.mul(keyPower.mul(1.22)))
      .mul(rough.mul(-0.8).add(1.08))
    const sky = reflection.y.mul(0.46).add(0.54)
    const diffuse = y.mul(0.77).add(z.mul(0.54)).max(0).mul(keyPower.mul(0.76)).add(fillPower.mul(0.29))
    const ambient = sky
      .mul(0.66)
      .add(0.055)
      .add(box(reflection.y.add(0.64), 0.09).mul(0.35))
    const base = color.mul(mix(diffuse, ambient, metal.mul(0.88)))
    const glossy = mix(vec3(1), color.mul(0.82).add(0.18), metal)
    const edge = z.oneMinus().pow(4).mul(0.44)
    const lit = base.add(glossy.mul(spec.mul(metal.mul(0.77).add(0.23)))).add(edge)
    const ao = shader.shade.pow(float(2.8))
    const light = lit.mul(ao).mul(gain)
    const compressed = light.div(light.mul(0.53).add(0.61))
    const hovered = mix(
      compressed,
      vec3(0.08, 0.48, 0.95),
      attribute('selected', 'float').mul(selection).mul(0.45),
    )
    shader.mat.colorNode = mix(hovered, vec3(0.78, 0.48, 0.22).mul(ao), attribute('sectionFace', 'float'))
    shader.mat.needsUpdate = true
  })
  const light = (p: Photo, graph?: MaterialGraph, palette?: StudioMaterial[]) => {
    materials(p, graph, palette)
    keyPower.value = p.keyPower / 100
    fillPower.value = p.fillPower / 100
    gain.value = 2 ** p.exposure
    const angle = (p.light * Math.PI) / 180
    axis.value.set(Math.sin(angle), Math.cos(angle))
  }
  return { light, selection }
}

function canvas(w: number, h: number) {
  const target = document.createElement('canvas')
  target.width = w
  target.height = h
  const ctx = target.getContext('2d')
  if (!ctx) throw Error('无法创建图片画布')
  return ctx
}

// Rasterize the footprint once. Projecting actual triangles retains holes and spaces between parts.
function footprint(e: Engine) {
  const { pos, index } = e.shape!
  const { min, max } = e.box
  const span = Math.max(max.x - min.x, max.z - min.z)
  const scale = 384 / span
  const mask = canvas(512, 512)
  mask.setTransform(scale, 0, 0, scale, 64 - min.x * scale, 64 - min.z * scale)
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3,
      b = index[i + 1] * 3,
      c = index[i + 2] * 3
    if ((pos[b] - pos[a]) * (pos[c + 2] - pos[a + 2]) >= (pos[c] - pos[a]) * (pos[b + 2] - pos[a + 2]))
      continue
    mask.moveTo(pos[a], pos[a + 2])
    mask.lineTo(pos[b], pos[b + 2])
    mask.lineTo(pos[c], pos[c + 2])
    mask.closePath()
  }
  mask.fill()
  const soft = canvas(512, 512)
  for (const [blur, alpha] of [
    [19, 0.46],
    [4, 0.53],
  ]) {
    soft.filter = 'blur(' + blur + 'px)'
    soft.globalAlpha = alpha
    soft.drawImage(mask.canvas, 0, 0)
  }
  return (ctx: CanvasRenderingContext2D, p: Photo) => {
    if (e.angle[1] <= 0 || p.shadow === 0) return
    const [x, y] = e.pixel([min.x, min.y, min.z])
    const [u, v] = e.pixel([min.x + span, min.y, min.z])
    const [s, t] = e.pixel([min.x, min.y, min.z + span])
    const offset = Math.sin((p.light * Math.PI) / 180) * span * e.ppu * 0.045
    ctx.save()
    ctx.globalAlpha = (p.shadow / 100) * Math.min(1, e.angle[1] * 6)
    ctx.transform(
      (u - x) / 384,
      (v - y) / 384,
      (s - x) / 384,
      (t - y) / 384,
      x - offset,
      y + span * e.ppu * 0.015,
    )
    ctx.drawImage(soft.canvas, -64, -64)
    ctx.restore()
  }
}

export function photoScene(e: Engine) {
  const { light, selection } = photoLighting(e.shader!)
  const faces = photoFaces(e.shape!, e.topology!)
  const mesh = e.mesh!.geometry
  const slots = new T.BufferAttribute(new Float32Array(e.shape!.index.length), 1)
  mesh.setAttribute('photoSlot', slots)
  let lastAssignments = ''
  function update(
    photo: Photo,
    base: MaterialGraph | undefined,
    materials: StudioMaterial[],
    assignments: FaceAppearance[],
  ) {
    const assigned = new Set(assignments.map((item) => item.material))
    const used = materials.filter((m) => assigned.has(m.id))
    const key = JSON.stringify([used.map((m) => m.id), assignments])
    if (key !== lastAssignments) {
      const indexes = new Map(used.map((m, i) => [m.id, i + 1]))
      const matched = faces.assignments(assignments)
      slots.array.fill(0)
      for (const item of assignments) {
        const face = matched.get(item.face)
        const slot = indexes.get(item.material)
        if (slot && face) for (const tri of face.triangles) slots.array.fill(slot, tri * 3, tri * 3 + 3)
      }
      slots.needsUpdate = true
      lastAssignments = key
    }
    light(photo, base, used)
  }
  const shadow = footprint(e)
  const background = (ctx: CanvasRenderingContext2D, p: Photo) => {
    const { width, height } = ctx.canvas
    ctx.clearRect(0, 0, width, height)
    const bg = backgrounds[p.background]
    if (bg.base === 'transparent') return
    const g = ctx.createLinearGradient(0, 0, 0, height)
    g.addColorStop(0, bg.top)
    g.addColorStop(0.78, bg.base)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, width, height)
    ctx.save()
    ctx.scale(width / e.w, height / e.h)
    shadow(ctx, p)
    ctx.restore()
  }
  function capture(w: number, h: number, p: Photo) {
    const out = canvas(w, h)
    const gpu = e.gpu,
      ratio = gpu.getPixelRatio()
    try {
      selection.value = 0
      gpu.setDrawingBufferSize(w, h, 1)
      e.renderFrame(w / h)
      background(out, p)
      out.drawImage(gpu.domElement, 0, 0)
    } finally {
      selection.value = 1
      gpu.setDrawingBufferSize(e.w, e.h, ratio)
      e.draw()
    }
    return new Promise<Blob>((resolve, reject) =>
      out.canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('PNG 编码失败'))), 'image/png'),
    )
  }
  return { update, background, capture, faces }
}
