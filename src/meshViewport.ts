import * as T from 'three/webgpu'
import { Engine } from './engine'
import { toView } from './frame'
import type { Pose } from './assembly'
import type { EditableMesh } from './meshSpec'

export type MeshPick = { kind: 'vertex' | 'face'; id: number }
export class MeshViewport {
  readonly view: Engine
  private data?: EditableMesh
  private geom?: T.BufferGeometry
  private mesh?: T.Mesh
  private instances?: T.InstancedMesh
  private wire = new T.LineSegments(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({
      color: 0x354d6f,
      opacity: 0.5,
      transparent: true,
    }),
  )
  private fill = new T.MeshStandardMaterial({
    color: 0x8daed2,
    side: T.DoubleSide,
    roughness: 0.63,
    metalness: 0.07,
  })
  private editFill = new T.MeshStandardMaterial({
    color: 0x91b3d5,
    side: T.DoubleSide,
    roughness: 0.65,
    flatShading: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
  private selected = new T.Mesh(
    new T.BufferGeometry(),
    new T.MeshBasicMaterial({
      color: 0x1769e5,
      transparent: true,
      opacity: 0.48,
      side: T.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  )
  private dot = new T.Mesh(
    new T.SphereGeometry(1, 12, 8),
    new T.MeshBasicMaterial({ color: 0x065be6, depthTest: false }),
  )
  private ray = new T.Raycaster()
  private count = 0
  private editing = false
  private ro: ResizeObserver
  constructor(container: HTMLDivElement, onZoom: (zoom: number) => void) {
    this.view = new Engine(container, ({ zoom }) => {
      const radius = 5.5 / this.view.ppu
      if (this.dot.visible && this.dot.scale.x !== radius) {
        this.dot.scale.setScalar(radius)
        this.view.draw()
      }
      onZoom(zoom)
    })
    const ambient = new T.HemisphereLight(0xf2f7ff, 0xb5c4d4, 2.2)
    const key = new T.DirectionalLight(0xfff7ea, 2.25)
    key.position.set(-2, 7, 4)
    const fill = new T.DirectionalLight(0xc9e3ff, 1.1)
    fill.position.set(5, 1, -4)
    this.view.scene.add(ambient, key, fill)
    this.selected.renderOrder = 2
    this.dot.renderOrder = 3
    this.wire.renderOrder = 1
    this.selected.visible = this.dot.visible = false
    this.view.group.add(this.wire, this.selected, this.dot)
    this.ro = new ResizeObserver(() => this.view.resize(true))
  }
  async init() {
    const driver = await this.view.init()
    this.ro.observe(this.view.el)
    return driver
  }
  fit() {
    this.view.fit(true, undefined, this.view.box)
  }
  set(data: EditableMesh, poses: Pose[], editing: boolean) {
    const changed = data !== this.data
    const modeChanged = editing !== this.editing
    const sizeChanged = poses.length !== this.count
    const prior = this.view.box.getSize(new T.Vector3()).length()
    if (changed) {
      this.geom?.dispose()
      const points = new Float32Array(data.vertices.length * 3)
      data.vertices.forEach((v, i) => points.set(toView(v), i * 3))
      this.geom = new T.BufferGeometry()
      this.geom.setAttribute('position', new T.BufferAttribute(points, 3))
      this.geom.setIndex(new T.BufferAttribute(new Uint32Array(data.triangles), 1))
      this.geom.computeVertexNormals()
      this.geom.computeBoundingBox()
      this.geom.computeBoundingSphere()
      this.data = data
    }
    const geom = this.geom!
    if (modeChanged || changed) {
      this.wire.geometry.dispose()
      this.wire.geometry = editing ? new T.WireframeGeometry(geom) : new T.BufferGeometry()
      this.wire.visible = editing
    }
    this.view.box.makeEmpty()
    if (editing) {
      if (this.instances) {
        this.view.group.remove(this.instances)
        this.instances.dispose()
        this.instances = undefined
      }
      if (!this.mesh) {
        this.mesh = new T.Mesh(geom, this.editFill)
        this.view.group.add(this.mesh)
      } else this.mesh.geometry = geom
      this.view.box.copy(geom.boundingBox!)
    } else {
      if (this.mesh) {
        this.view.group.remove(this.mesh)
        this.mesh = undefined
      }
      if (!this.instances || sizeChanged) {
        if (this.instances) {
          this.view.group.remove(this.instances)
          this.instances.dispose()
        }
        this.instances = new T.InstancedMesh(geom, this.fill, poses.length)
        this.view.group.add(this.instances)
      } else this.instances.geometry = geom
      const transform = new T.Matrix4()
      const position = new T.Vector3()
      const q = new T.Quaternion()
      const scale = new T.Vector3(1, 1, 1)
      const instanceBox = new T.Box3()
      poses.forEach((pose, i) => {
        position.fromArray(toView(pose.position))
        q.set(...toView([pose.rotation[0], pose.rotation[1], pose.rotation[2]]), pose.rotation[3])
        transform.compose(position, q, scale)
        this.instances!.setMatrixAt(i, transform)
        this.view.box.union(instanceBox.copy(geom.boundingBox!).applyMatrix4(transform))
      })
      this.instances.instanceMatrix.needsUpdate = true
      this.instances.boundingBox = this.view.box.clone()
      this.instances.boundingSphere = this.view.box.getBoundingSphere(new T.Sphere())
    }
    this.editing = editing
    this.count = poses.length
    const extent = this.view.box.getSize(new T.Vector3()).length()
    if (modeChanged || sizeChanged || extent > prior * 1.4) this.fit()
    else this.view.draw()
  }
  highlight(vertex: number | undefined, faces: number[] = []) {
    const pt = vertex === undefined ? undefined : this.data?.vertices[vertex]
    this.dot.visible = !!pt && this.editing
    if (pt) {
      this.dot.position.fromArray(toView(pt))
      this.dot.scale.setScalar(5.5 / this.view.ppu)
    }
    this.selected.visible = this.editing && !!faces.length
    this.selected.geometry.dispose()
    this.selected.geometry = new T.BufferGeometry()
    if (this.selected.visible && this.data && this.geom) {
      const points = new Float32Array(faces.length * 9)
      let offset = 0
      for (const face of faces) {
        for (const id of this.data.triangles.slice(face * 3, face * 3 + 3)) {
          points.set(toView(this.data.vertices[id]), offset)
          offset += 3
        }
      }
      this.selected.geometry.setAttribute('position', new T.BufferAttribute(points, 3))
    }
    this.view.draw()
  }
  pick(x: number, y: number, kind: MeshPick['kind']): MeshPick | undefined {
    if (!this.mesh || !this.data) return
    const view = this.view
    const rayAt = (u: number, v: number) => {
      this.ray.setFromCamera(new T.Vector2((2 * u) / view.w - 1, 1 - (2 * v) / view.h), view.cam)
      return this.ray.intersectObject(this.mesh!)[0]
    }
    const hit = rayAt(x, y)
    if (kind === 'face') return hit?.faceIndex == null ? undefined : { kind, id: hit.faceIndex }
    const pts = this.data.vertices
    let min = 13
    let best: number | undefined
    for (let i = 0; i < pts.length; i++) {
      const xyz = toView(pts[i])
      const [u, v] = view.pixel(xyz)
      const distance = Math.hypot(x - u, y - v)
      if (distance >= min) continue
      const front = rayAt(u, v)
      if (front && front.distance + 0.4 / view.ppu < this.ray.ray.origin.distanceTo(new T.Vector3(...xyz)))
        continue
      min = distance
      best = i
    }
    return best === undefined ? undefined : { kind, id: best }
  }
  dispose() {
    this.ro.disconnect()
    this.geom?.dispose()
    this.instances?.dispose()
    this.fill.dispose()
    this.editFill.dispose()
    for (const object of [this.wire, this.selected, this.dot]) {
      object.geometry.dispose()
      object.material.dispose()
    }
    this.view.dispose()
  }
}
