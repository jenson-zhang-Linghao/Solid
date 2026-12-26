import { framePoint, toView, type Frame } from './frame'
import { dependencies, placement, type Feature } from './project'
import { topology, type Pick } from './topology'
import { polyline } from './sketch'
import * as T from 'three/webgpu'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import { studio } from './shading'
import { materials, type Shape } from './model'

const V = T.Vector3
function visibleShape(shape: Shape): Shape {
  if (!shape.bodies?.some((b) => b.hidden)) return shape
  const shown = shape.bodies.filter((b) => !b.hidden)
  const vertices = shown.reduce((sum, b) => sum + b.vertexCount, 0)
  const triangles = shown.reduce((sum, b) => sum + b.triangleCount, 0)
  const pos = new Float32Array(vertices * 3),
    index = new Uint32Array(triangles * 3),
    ids = new Int32Array(triangles)
  const patches = shape.patches && new Uint32Array(triangles)
  let v = 0,
    t = 0
  for (const body of shown) {
    const a = body.vertexStart,
      b = body.triangleStart
    pos.set(shape.pos.subarray(a * 3, (a + body.vertexCount) * 3), v * 3)
    const indices = shape.index.subarray(b * 3, (b + body.triangleCount) * 3)
    indices.forEach((i, j) => {
      index[t * 3 + j] = i - a + v
    })
    ids.set(shape.ids.subarray(b, b + body.triangleCount), t)
    if (shape.patches) patches?.set(shape.patches.subarray(b, b + body.triangleCount), t)
    v += body.vertexCount
    t += body.triangleCount
  }
  return { ...shape, bodies: undefined, pos, index, ids, patches }
}
// Smooth each ruled face separately. A fixed crease angle would split
// an eccentric reducer partway around the joint with its straight end.
function shadePatches(geo: T.BufferGeometry, shape: Shape, topo: ReturnType<typeof topology>) {
  const normal = geo.getAttribute('normal')
  const a = new V(),
    b = new V(),
    c = new V(),
    n = new V()
  for (const face of topo.faces) {
    if (!shape.patches?.[face.triangles[0]]) continue
    const sums = new Map<number, T.Vector3>()
    for (const i of face.triangles) {
      const t = i * 3
      a.fromArray(shape.pos, 3 * shape.index[t])
      b.fromArray(shape.pos, 3 * shape.index[t + 1])
      c.fromArray(shape.pos, 3 * shape.index[t + 2])
      T.Triangle.getNormal(a, b, c, n)
      for (let j = t; j < t + 3; j++) {
        const id = shape.index[j]
        const sum = sums.get(id)
        if (sum) sum.add(n)
        else sums.set(id, n.clone())
      }
    }
    for (const sum of sums.values()) sum.normalize()
    for (const i of face.triangles)
      for (let j = i * 3; j < i * 3 + 3; j++) {
        const q = sums.get(shape.index[j])!
        normal.setXYZ(j, q.x, q.y, q.z)
      }
  }
  return new T.BufferGeometry()
    .setAttribute('position', geoPosition(shape))
    .setIndex(topo.edges.flatMap((e) => e.segments.flat()))
}
function geoPosition(shape: Shape) {
  return new T.BufferAttribute(shape.pos, 3)
}
function planeRotation({ u, v, n }: Frame) {
  return new T.Matrix4().makeBasis(new V(...toView(u)), new V(...toView(v)), new V(...toView(n)))
}
export const iso = [0.53, 0.42]
export const views: Record<string, number[]> = {
  等轴测: iso,
  前视: [0, 0],
  后视: [Math.PI, 0],
  左视: [-Math.PI / 2, 0],
  右视: [Math.PI / 2, 0],
  上视: [0, Math.PI / 2],
  下视: [0, -Math.PI / 2],
}
export type Projection = { axes: number[][]; shadow: string; zoom: number }
export type Display = {
  style: number
  hidden: boolean
  material: number
  selected: number
  interference?: number[]
  plane?: { basis: Frame; offset: number }
  origin: boolean
}
export class Engine {
  scene = new T.Scene()
  sketchLines = new T.LineSegments(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({ color: 0x1266eb, depthTest: false, transparent: true }),
  )
  sketchPoints = new Float32Array(0)
  showSketch(fs: Feature[], selected: number, preview = false) {
    const { disabled } = dependencies(fs)
    const lines: number[] = []
    for (const f of fs) {
      if (!f.sketch || disabled.has(f.id) || preview) continue
      if (
        f.id !== selected &&
        fs.some(
          (child) =>
            (child.sketchId === f.id ||
              child.endSketchId === f.id ||
              child.middleSketchIds?.includes(f.id)) &&
            !disabled.has(child.id),
        )
      )
        continue
      const { basis: plane, offset: fixed } = placement(f, fs)
      const basis = this.shape?.sketchFrames?.[f.id] ?? plane
      const offset = this.shape?.sketchOffsets?.[f.id] ?? fixed
      const sketch = this.shape?.resolvedSketches?.[f.id] ?? f.sketch
      for (const edge of sketch.curves) {
        const path = polyline(sketch, edge)
        for (let i = 1; i < path.length; i++) {
          for (const [x, y] of [path[i - 1], path[i]]) {
            lines.push(...toView(framePoint(basis, [x, y], offset)))
          }
        }
      }
    }
    const fresh = !this.sketchPoints.length
    this.sketchPoints = new Float32Array(lines)
    this.sketchLines.visible = !!lines.length
    this.sketchLines.geometry.dispose()
    this.sketchLines.geometry = new T.BufferGeometry()
    if (lines.length)
      this.sketchLines.geometry.setAttribute('position', new T.BufferAttribute(this.sketchPoints, 3))
    if (!this.mesh && lines.length && fresh) this.fit()
    this.draw()
  }
  cam = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10000)
  gpu = new T.WebGPURenderer({ alpha: true, antialias: true })
  target = new V()
  angle = iso
  w = 1
  h = 1
  scale = 1
  zoom = 1
  mesh?: T.Mesh
  edges?: T.LineSegments
  surfaceMeshes: { id: number; mesh: T.Mesh<T.BufferGeometry,T.MeshBasicMaterial>;
    outline: T.LineSegments<T.BufferGeometry,T.LineBasicMaterial> }[] = []
  shader?: ReturnType<typeof studio>
  shape?: Shape
  topology?: ReturnType<typeof topology>
  group = new T.Group()
  plane = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.MeshBasicMaterial({
      color: 0x388dff,
      side: T.DoubleSide,
      transparent: true,
      opacity: 0.15,
      depthWrite: false,
    }),
  )
  planeAxes = new T.Group()
  planeBorder = new T.LineSegments(
    new T.EdgesGeometry(this.plane.geometry),
    new T.LineBasicMaterial({ color: 0x2f85ff, transparent: true, opacity: 0.9, depthTest: false }),
  )
  origin = new T.AxesHelper(42)
  box = new T.Box3()
  display: Display = { style: 0, hidden: false, material: 0, selected: 0, origin: false }
  frame = 0
  active = false
  constructor(
    public el: HTMLDivElement,
    public update: (p: Projection) => void,
  ) {
    this.sketchLines.visible = false
    this.scene.add(this.group, this.plane, this.planeAxes, this.origin, this.sketchLines)
    this.plane.add(this.planeBorder)
    for (const [axis, color] of [0xe14a4d, 0x139366, 0x0e66f4].entries()) {
      const arrow = new T.ArrowHelper(
        new V().setComponent(axis, 1),
        new V(),
        axis === 2 ? 1.15 : 0.78,
        color,
        0.14,
        0.08,
      )
      for (const part of [arrow.line, arrow.cone]) {
        const material = part.material as T.Material
        material.depthTest = false
        material.transparent = true
        part.renderOrder = 4
      }
      this.planeAxes.add(arrow)
    }
    this.planeAxes.visible = this.plane.visible = this.origin.visible = false
  }
  async init() {
    await this.gpu.init()
    this.gpu.setPixelRatio(Math.min(2, Math.max(1.5, window.devicePixelRatio)))
    this.gpu.setClearColor(0xffffff, 0)
    this.el.append(this.gpu.domElement)
    this.active = true
    this.resize()
    return 'isWebGPUBackend' in this.gpu.backend ? 'WebGPU' : 'WebGL 2'
  }
  resize(preserveView = false) {
    if (!this.active) return
    const w = this.el.clientWidth,
      h = this.el.clientHeight
    if (!w || !h) return
    if (w === this.w && h === this.h) return
    if (preserveView) this.scale *= h / this.h
    this.w = w
    this.h = h
    this.gpu.setSize(w, h)
    if (preserveView) this.draw()
    else this.fit(false)
  }
  clear() {
    this.mesh?.geometry.dispose()
    this.edges?.geometry.dispose()
    ;(this.edges?.material as T.Material)?.dispose()
    this.shader?.mat.dispose()
    this.shader?.map?.dispose()
    for (const {mesh,outline} of this.surfaceMeshes) {
      mesh.geometry.dispose()
      mesh.material.dispose()
      outline.geometry.dispose()
      outline.material.dispose()
    }
    this.surfaceMeshes = []
    this.group.clear()
    this.mesh = undefined
    this.edges = undefined
    this.shader = undefined
  }
  setShape(shape: Shape, reset = false, interactive = true, colors?: Map<number, [number, number, number]>) {
    shape = visibleShape(shape)
    const empty = !this.mesh && !this.surfaceMeshes.length
    this.clear()
    this.shape = shape
    this.topology = interactive ? topology(shape) : undefined
    if (shape.pos.length) {
      const raw = new T.BufferGeometry()
      raw.setAttribute('position', geoPosition(shape))
      raw.setIndex(new T.BufferAttribute(shape.index, 1))
      this.box.setFromBufferAttribute(raw.getAttribute('position') as T.BufferAttribute)
      const geo = toCreasedNormals(raw, 0.37)
      geo.setAttribute('selected', new T.BufferAttribute(new Float32Array(shape.index.length), 1))
      if (colors) {
        const tint = new Float32Array(shape.index.length * 3)
        shape.ids.forEach((id, i) => {
          const rgb = colors.get(id) ?? [1, 1, 1]
          for (let j = 0; j < 3; j++) tint.set(rgb, i * 9 + j * 3)
        })
        geo.setAttribute('instanceTint', new T.BufferAttribute(tint, 3))
      }
      const hatch = new Float32Array(shape.index.length)
      shape.ids.forEach((id, i) => {
        if (id === -100) hatch.fill(1, i * 3, i * 3 + 3)
      })
      geo.setAttribute('sectionFace', new T.BufferAttribute(hatch, 1))
      this.shader = studio(shape, this.box, !!colors)
      this.mesh = new T.Mesh(geo, this.shader.mat)
      this.edges = new T.LineSegments(
        shape.patches && this.topology
          ? shadePatches(geo, shape, this.topology)
          : new T.EdgesGeometry(raw, 16),
        new T.LineBasicMaterial({ color: 0x233044, transparent: true, opacity: 0.89 }),
      )
      this.group.add(this.mesh, this.edges)
      raw.dispose()
    } else this.box.makeEmpty()
    for (const surface of shape.surfaces ?? []) {
      const geometry = new T.BufferGeometry()
      const pos = new T.BufferAttribute(surface.pos, 3)
      geometry.setAttribute('position',pos)
      geometry.setIndex(new T.BufferAttribute(surface.index,1))
      this.box.union(new T.Box3().setFromBufferAttribute(pos))
      const mesh = new T.Mesh(geometry,new T.MeshBasicMaterial({
        color:0x70b9ce, side:T.DoubleSide, transparent:true, opacity:.76, depthWrite:false,
      }))
      const outline = new T.LineSegments(new T.EdgesGeometry(geometry,28),
        new T.LineBasicMaterial({color:0x1b5e77}))
      this.surfaceMeshes.push({id:surface.id,mesh,outline})
      this.group.add(mesh,outline)
    }
    if (this.box.isEmpty()) this.box.set(new V(-65, -40, -50), new V(65, 40, 50))
    this.show(this.display)
    if (empty || reset) this.fit()
  }
  show(d: Display) {
    this.display = d
    this.group.visible = !d.hidden
    this.origin.visible = d.origin
    this.planeAxes.visible = this.plane.visible = !!d.plane
    if (d.plane) {
      const { basis, offset } = d.plane
      const width = this.mesh ? Math.max(40, this.box.getSize(new V()).length() * 1.2) : 158
      this.plane.scale.set(width, width * 0.7, 1)
      this.plane.quaternion.setFromRotationMatrix(planeRotation(basis))
      this.plane.position.set(...toView(framePoint(basis, [0, 0], offset)))
      this.planeAxes.position.copy(this.plane.position)
      this.planeAxes.quaternion.copy(this.plane.quaternion)
      this.planeAxes.scale.setScalar(width * 0.16)
    }
    if (this.mesh && this.shader && this.edges) {
      this.shader.tint.value.fromArray(materials[d.material].color)
      this.highlight([])
      this.edges.visible = d.style !== 1
      this.mesh.visible = d.style !== 2
      this.shader.mat.transparent = d.style === 3
      this.shader.mat.opacity = d.style === 3 ? 0.4 : 1
      this.shader.mat.needsUpdate = true
    }
    for (const {id,mesh,outline} of this.surfaceMeshes) {
      mesh.visible = d.style !== 2
      outline.visible = d.style !== 1
      mesh.material.color.setHex(id === d.selected ? 0x3c95ff : 0x70b9ce)
      outline.material.color.setHex(id === d.selected ? 0x1a62b4 : 0x1b5e77)
    }
    this.draw()
  }
  highlight(picks: Pick[], hover?: Pick) {
    if (!this.mesh || !this.shape) return
    const attr = this.mesh.geometry.getAttribute('selected')
    const id = this.display.selected
    attr.array.fill(id === -5 ? 1 : 0)
    if (id > 0 && !picks.length)
      this.shape.ids.forEach((owner, i) => {
        if (owner === id) attr.array.fill(1, 3 * i, 3 * i + 3)
      })
    if (this.display.interference?.length)
      this.shape.ids.forEach((owner, i) => {
        if (this.display.interference!.includes(owner)) attr.array.fill(-1, 3 * i, 3 * i + 3)
      })
    const paint = (obj: Pick | undefined, tint: number) => {
      if (obj?.kind === 'face') for (const i of obj.triangles) attr.array.fill(tint, i * 3, i * 3 + 3)
    }
    paint(hover, 0.46)
    for (const obj of picks) paint(obj, 1)
    attr.needsUpdate = true
    this.draw()
  }
  vertex(i: number) {
    return new V().fromArray(this.shape!.pos, 3 * i)
  }
  screen(i: number) {
    return this.pixel(this.vertex(i).toArray())
  }
  orient() {
    const [a, b] = this.angle
    this.cam.rotation.set(-b, a, this.angle[2] ?? 0, 'YXZ')
    const distance = Math.max(3000, this.box.getSize(new V()).length() * 2)
    this.cam.far = Math.max(10000, distance * 2)
    this.cam.position.copy(this.target).add(new V(0, 0, distance).applyQuaternion(this.cam.quaternion))
    this.cam.updateMatrixWorld()
  }
  fit(reset = true, owners?: number[], bounds?: T.Box3) {
    if (reset) this.zoom = 1
    this.orient()
    const box = new T.Box3()
    const tmp = new V()
    const inv = this.cam.quaternion.clone().invert()
    if (bounds && !bounds.isEmpty())
      for (const x of [bounds.min.x, bounds.max.x])
        for (const y of [bounds.min.y, bounds.max.y])
          for (const z of [bounds.min.z, bounds.max.z])
            box.expandByPoint(tmp.set(x, y, z).applyQuaternion(inv))
    if (owners?.length && this.shape) {
      const { ids, index, pos } = this.shape
      ids.forEach((id, i) => {
        if (owners.includes(id))
          for (let t = i * 3; t < i * 3 + 3; t++)
            box.expandByPoint(tmp.fromArray(pos, index[t] * 3).applyQuaternion(inv))
      })
    }
    if (box.isEmpty()) {
      for (const points of [this.shape?.pos ?? [], this.sketchPoints, ...(this.shape?.surfaces ?? []).map((s)=>s.pos)])
        for (let i = 0; i < points.length; i += 3)
          box.expandByPoint(tmp.fromArray(points, i).applyQuaternion(inv))
    }
    if (box.isEmpty()) box.set(new V(-96, -72, -60), new V(96, 72, 60))
    const dim = box.getSize(tmp)
    this.scale = Math.min((this.w * 0.675) / dim.x, (this.h * 0.7) / dim.y, 100)
    box.getCenter(this.target)
    this.target.y -= (this.h * 0.026) / this.scale
    this.target.applyQuaternion(this.cam.quaternion)
    this.draw()
  }
  normalTo(basis: Frame) {
    const r = new T.Euler().setFromRotationMatrix(planeRotation(basis), 'YXZ')
    this.angle = [r.y, -r.x, r.z]
    this.fit()
  }
  view(name: string) {
    this.angle = views[name] ?? iso
    this.fit()
  }
  pan(dx: number, dy: number) {
    this.target.add(new V(-dx, dy, 0).multiplyScalar(1 / this.ppu).applyQuaternion(this.cam.quaternion))
    this.draw()
  }
  dragDelta(dx: number, dy: number): [number, number, number] {
    const v = new V(dx, -dy, 0).multiplyScalar(1 / this.ppu).applyQuaternion(this.cam.quaternion)
    return [v.x, -v.z, v.y]
  }
  get ppu() {
    return this.zoom * this.scale
  }
  magnify(v: number, x = 0, y = 0) {
    const z = this.zoom
    this.zoom = T.MathUtils.clamp(z * v, 0.06, 24)
    this.pan(x * (1 - this.zoom / z), y * (1 - this.zoom / z))
  }
  orbit(dx: number, dy: number) {
    this.angle = [
      this.angle[0] - dx * 0.009,
      T.MathUtils.clamp(this.angle[1] + dy * 0.009, -Math.PI / 2, Math.PI / 2),
      this.angle[2] ?? 0,
    ]
    this.draw()
  }
  pixel(point: number[]) {
    const v = new V(...point).project(this.cam)
    return [((v.x + 1) * this.w) / 2, ((1 - v.y) * this.h) / 2]
  }
  faceId(x: number, y: number) {
    return this.faceAt(x, y)?.id ?? 0
  }
  faceAt(x: number, y: number) {
    if (!this.mesh || !this.shape) return
    const ray = new T.Raycaster()
    ray.setFromCamera(new T.Vector2((2 * x) / this.w - 1, 1 - (2 * y) / this.h), this.cam)
    const hit = ray.intersectObject(this.mesh)[0]
    if (hit?.faceIndex != null) return { id: this.shape.ids[hit.faceIndex], triangle: hit.faceIndex }
  }
  surfaceId(x: number, y: number) {
    if (!this.surfaceMeshes.length || this.display.hidden) return 0
    const ray = new T.Raycaster()
    ray.setFromCamera(new T.Vector2((2*x)/this.w-1,1-(2*y)/this.h),this.cam)
    const hit = ray.intersectObjects(this.surfaceMeshes.map((s)=>s.mesh))[0]
    if (!hit) return 0
    const front = this.mesh && ray.intersectObject(this.mesh)[0]
    return front && front.distance < hit.distance ? 0 :
      (this.surfaceMeshes.find((s)=>s.mesh===hit.object)?.id ?? 0)
  }
  hit(x: number, y: number, filter: Pick['kind'] | 'auto' = 'face') {
    if (!this.mesh || this.display.hidden) return
    const ray = new T.Raycaster()
    ray.setFromCamera(new T.Vector2((2 * x) / this.w - 1, 1 - (2 * y) / this.h), this.cam)
    const hit = ray.intersectObject(this.mesh)[0]
    const face = hit && this.topology!.triangleFaces[hit.faceIndex!]
    const id = face ? Math.max(face.owner, 0) : 0
    if (filter !== 'face') {
      // Restrict snapping to the visible region. Allow the cursor a few pixels
      // outside silhouettes, checking depth before accepting a boundary.
      let best = 7,
        bestCorner = 9,
        point = hit?.point,
        pick: Pick | undefined
      const visible = (v: T.Vector3) => {
        const [u, w] = this.pixel(v.toArray())
        ray.setFromCamera(new T.Vector2((2 * u) / this.w - 1, 1 - (2 * w) / this.h), this.cam)
        const front = ray.intersectObject(this.mesh!)[0]
        return !front || ray.ray.origin.distanceTo(v) <= front.distance + 0.15 / this.ppu
      }
      for (const edge of face?.edges ?? this.topology!.edges) {
        if (filter !== 'edge')
          for (const v of edge.corners) {
            const [u, w] = this.screen(v.index),
              dist = Math.hypot(x - u, y - w)
            if (dist < bestCorner && visible(this.vertex(v.index))) {
              bestCorner = dist
              pick = v
              point = this.vertex(v.index)
            }
          }
        if (filter === 'vertex' || pick?.kind === 'vertex') continue
        for (const [a, b] of edge.segments) {
          const [ax, ay] = this.screen(a),
            [bx, by] = this.screen(b)
          const dx = bx - ax,
            dy = by - ay
          const t = T.MathUtils.clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1)
          const dist = Math.hypot(x - ax - t * dx, y - ay - t * dy)
          if (dist >= best) continue
          const v = this.vertex(a).lerp(this.vertex(b), t)
          if (!visible(v)) continue
          pick = edge
          best = dist
          point = v
        }
      }
      if (pick) return { id, point, pick }
      if (filter !== 'auto') return
    }
    if (face) return { id, point: hit.point, pick: face as Pick }
  }
  renderFrame(aspect = this.w / this.h) {
    this.orient()
    const c = this.cam
    c.right = (this.h * aspect) / 2 / this.ppu
    c.left = -c.right
    c.top = this.h / 2 / this.ppu
    c.bottom = -c.top
    c.updateProjectionMatrix()
    this.gpu.render(this.scene, c)
  }
  draw() {
    if (!this.active || this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.renderFrame()
      const c = this.cam
      const inv = c.quaternion.clone().invert()
      const axes = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ].map((a) => new V(...a).applyQuaternion(inv).toArray())
      const { min, max } = this.box
      const shadow =
        this.mesh && this.angle[1] > 0.04 && this.display.style < 2 && !this.display.hidden
          ? [
              [min.x, min.z],
              [min.x, max.z],
              [max.x, max.z],
              [max.x, min.z],
            ]
              .map(([x, z]) => {
                const v = new V(x, min.y, z).project(c)
                return [((v.x + 1) * this.w) / 2, ((1 - v.y) * this.h) / 2 + 4].join(',')
              })
              .join(' ')
          : ''
      this.update({ axes, shadow, zoom: this.zoom })
    })
  }
  dispose() {
    this.active = false
    cancelAnimationFrame(this.frame)
    this.clear()
    this.sketchLines.geometry.dispose()
    this.sketchLines.material.dispose()
    this.origin.dispose()
    this.planeBorder.geometry.dispose()
    this.planeBorder.material.dispose()
    this.planeAxes.children.forEach((a) => (a as T.ArrowHelper).dispose())
    this.plane.geometry.dispose()
    this.plane.material.dispose()
    this.gpu.domElement.remove()
    this.gpu.dispose()
  }
}
