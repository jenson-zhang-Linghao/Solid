// Isolated, single-use worker. Terminating it releases the entire Emscripten heap.
import init from './occt.mjs'
const start = performance.now()
let phase = '初始化'
try {
  let memory
  const oc = await init({
    instantiateWasm(imports, done) {
      WebAssembly.instantiateStreaming(fetch('./occt.wasm'), imports)
        .then(({ instance }) => {
          memory = Object.values(instance.exports).find((v) => v instanceof WebAssembly.Memory)
          done(instance)
        })
        .catch((err) => postMessage({ error: String(err) }))
    },
  })
  const initialized = performance.now()
  const volume = (shape) => {
    const props = new oc.GProp_GProps()
    oc.BRepGProp.VolumeProperties(shape, props, true, false, false)
    return props.Mass()
  }
  phase = '长方体与切孔'
  const range = new oc.Message_ProgressRange()
  const box = new oc.BRepPrimAPI_MakeBox(new oc.gp_Pnt(-40, -20, 0), 80, 40, 10).Shape()
  const drill = new oc.BRepPrimAPI_MakeCylinder(4, 12).Shape()
  const cut = new oc.BRepAlgoAPI_Cut(box, drill, range).Shape()
  const cutVolume = volume(cut)
  phase = '选边圆角'
  const explorer = new oc.TopExp_Explorer(cut, oc.TopAbs_ShapeEnum.TopAbs_EDGE)
  const fillet = new oc.BRepFilletAPI_MakeFillet(cut)
  fillet.Add(2, oc.TopoDS.Edge(explorer.Current()))
  fillet.Build(range)
  if (!fillet.IsDone()) throw Error('圆角失败')
  const shape = fillet.Shape()
  const finalVolume = volume(shape)
  const modeled = performance.now()
  phase = '三角化'
  const mesh = new oc.BRepMesh_IncrementalMesh(shape, 0.08, false, 0.25, false)
  if (!mesh.IsDone()) throw Error('网格生成失败')
  const faces = new oc.TopExp_Explorer(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE)
  let triangles = 0
  for (; faces.More(); faces.Next()) {
    const face = oc.TopoDS.Face(faces.Current())
    const tri = oc.BRep_Tool.Triangulation(face, new oc.TopLoc_Location(), 0)
    triangles += tri.NbTriangles()
  }
  const meshed = performance.now()
  phase = 'STEP 写入'
  const writer = new oc.STEPControl_Writer()
  const check = (result) => {
    if (result !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) throw Error('STEP ' + String(result))
  }
  check(writer.Transfer(shape, oc.STEPControl_StepModelType.STEPControl_AsIs, true, range))
  const file = '/test.step'
  check(writer.Write(file))
  const stepBytes = oc.FS.readFile(file).length
  const written = performance.now()
  phase = 'STEP 回读'
  const reader = new oc.STEPControl_Reader()
  check(reader.ReadFile(file))
  if (reader.TransferRoots(range) !== 1) throw Error('回读实体异常')
  const reopenedVolume = volume(reader.OneShape())
  const done = performance.now()
  postMessage({
    cutVolume,
    finalVolume,
    reopenedVolume,
    triangles,
    stepBytes,
    wasmMemoryBytes: memory.buffer.byteLength,
    ms: {
      init: initialized - start,
      geometry: modeled - initialized,
      mesh: meshed - modeled,
      write: written - meshed,
      read: done - written,
    },
  })
} catch (e) {
  postMessage({ error: phase + ' ' + String(e) + ' ' + (e?.stack ?? '') })
}
