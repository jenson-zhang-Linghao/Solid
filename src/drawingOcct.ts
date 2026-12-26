import type { OpenCascadeInstance as OC } from 'replicad-opencascadejs'
import { planeFrame } from './frame'
import type { DrawingGeometry, Orthographic } from './drawing'
import type { Pt } from './sketch'

type Solid = InstanceType<OC['TopoDS_Shape']>
export const drawingDeflection = 0.005

export function drawingGeometry(
  o: OC,
  shape: Solid,
  min: number[],
  max: number[],
  sectionY: number,
): DrawingGeometry {
  let total = 0
  function paths(source: Solid, section = false) {
    const result: Pt[][] = []
    if (source.IsNull()) return result
    const explorer = new o.TopExp_Explorer(source, o.TopAbs_ShapeEnum.TopAbs_EDGE)
    try {
      for (; explorer.More(); explorer.Next()) {
        const raw = explorer.Current()
        const edge = o.TopoDS.Edge(raw)
        raw.delete()
        if (o.BRep_Tool.Degenerated(edge)) {
          edge.delete()
          continue
        }
        const curve = new o.BRepAdaptor_Curve(edge)
        const first = curve.FirstParameter(),
          last = curve.LastParameter()
        if (!Number.isFinite(first) || !Number.isFinite(last)) throw Error('工程图边界参数无效')
        if (last <= first) {
          curve.delete()
          edge.delete()
          continue
        }
        // Pass the full trimmed range explicitly. The WASM overloads share
        // the same prefix when the unrestricted constructor uses defaults.
        const points = new o.GCPnts_TangentialDeflection(curve, first, last, 0.04, drawingDeflection, 2, 1e-8, 1e-6)
        try {
          const count = points.NbPoints()
          total += count
          if (total > 120000) throw Error('工程图投影超出本地复杂度上限')
          const path: Pt[] = []
          for (let i = 1; i <= count; i++) {
            const p = points.Value(i)
            path.push([p.X(), section ? p.Z() : p.Y()])
            p.delete()
          }
          if (path.length >= 2 && path.every((p) => p.every(Number.isFinite))) result.push(path)
        } finally {
          points.delete()
          curve.delete()
          edge.delete()
        }
      }
      return result
    } finally {
      explorer.delete()
    }
  }

  function project(plane: number) {
    const frame = planeFrame(plane)
    const origin = new o.gp_Pnt(0, 0, 0),
      normal = new o.gp_Dir(...frame.n),
      x = new o.gp_Dir(...frame.u)
    const placement = new o.gp_Ax2(origin, normal, x)
    const projector = new o.HLRAlgo_Projector(placement),
      algo = new o.HLRBRep_Algo()
    try {
      algo.Projector(projector)
      algo.Add(shape, 0)
      algo.Update()
      algo.Hide()
      const output = new o.HLRBRep_HLRToShape(algo)
      const extract = (parts: Solid[]) => {
        try {
          return parts.flatMap((part) => paths(part))
        } finally {
          parts.forEach((part) => part.delete())
        }
      }
      try {
        return {
          visible: extract([output.VCompound(), output.OutLineVCompound()]),
          hidden: extract([output.HCompound(), output.OutLineHCompound()]),
        }
      } finally {
        output.delete()
      }
    } finally {
      algo.delete()
      projector.delete()
      placement.delete()
      x.delete()
      normal.delete()
      origin.delete()
    }
  }

  function sectionPaths() {
    if (sectionY <= min[1] + 1e-7 || sectionY >= max[1] - 1e-7) return []
    const plane = new o.gp_Pln(0, 1, 0, -sectionY)
    const operation = new o.BRepAlgoAPI_Section(shape, plane, true)
    try {
      if (!operation.IsDone()) throw Error('工程图剖切计算失败')
      const cut = operation.Shape()
      try {
        return paths(cut, true)
      } finally {
        cut.delete()
      }
    } finally {
      operation.delete()
      plane.delete()
    }
  }
  const planes: Record<Orthographic, number> = { front: 0, top: 1, right: 2 }
  return {
    min,
    max,
    sectionY,
    views: {
      front: project(planes.front),
      top: project(planes.top),
      right: project(planes.right),
      section: { visible: sectionPaths(), hidden: [] },
    },
  }
}
