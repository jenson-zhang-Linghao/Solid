import { Color, Vector3, type Node } from 'three/webgpu'
import { attribute, float, mix, positionLocal, select, step, uniform, vec3 } from 'three/tsl'
import { nodeInputs, type MaterialGraph, type Photo, type StudioMaterial } from './studioSpec'

type ColorNode = Node<'vec3'>
type NumberNode = Node<'float'>
function linearColor(hex: string) {
  const color = new Color(hex)
  return new Vector3(color.r, color.g, color.b)
}
type Inputs = { color: ColorNode; metal: NumberNode; rough: NumberNode }

function compile(graph: MaterialGraph, defaults: Inputs) {
  const colors = new Map<number, ColorNode>()
  const numbers = new Map<number, NumberNode>()
  const updates = new Map<number, (node: MaterialGraph['nodes'][number]) => void>()
  const byId = new Map(graph.nodes.map((node) => [node.id, node]))
  function visit(id?: number) {
    if (id === undefined || colors.has(id) || numbers.has(id)) return
    const node = byId.get(id)
    if (!node) return
    for (const input of nodeInputs(node)) visit(input)
    switch (node.kind) {
      case 'color': {
        const value = uniform(linearColor(node.color))
        colors.set(id, vec3(value))
        updates.set(id, (n) => {
          if (n.kind === 'color') value.value.copy(linearColor(n.color))
        })
        break
      }
      case 'value': {
        const value = uniform(node.value)
        numbers.set(id, float(value))
        updates.set(id, (n) => {
          if (n.kind === 'value') value.value = n.value
        })
        break
      }
      case 'checker':
      case 'stripes': {
        const period = uniform(node.period)
        const pos = positionLocal.div(period)
        const mask =
          node.kind === 'checker' ? pos.floor().dot(vec3(1)).mod(2).abs() : step(0.5, pos.x.fract())
        numbers.set(id, float(mask))
        updates.set(id, (n) => {
          if (n.kind === 'checker' || n.kind === 'stripes') period.value = n.period
        })
        break
      }
      case 'mix':
        colors.set(
          id,
          vec3(
            mix(
              colors.get(node.from ?? 0) ?? vec3(0.03),
              colors.get(node.to ?? 0) ?? vec3(0.85),
              numbers.get(node.factor ?? 0) ?? float(0.5),
            ),
          ),
        )
        break
    }
  }
  const { color, metal, rough } = graph.output
  for (const port of [color, metal, rough]) visit(port)
  return {
    color: colors.get(color ?? 0) ?? defaults.color,
    metal: numbers.get(metal ?? 0) ?? defaults.metal,
    rough: numbers.get(rough ?? 0) ?? defaults.rough,
    update: (next: MaterialGraph) => next.nodes.forEach((n) => updates.get(n.id)?.(n)),
  }
}
const emptyGraph: MaterialGraph = { nodes: [], output: {} }
const wiring = (graph: MaterialGraph) => [
  [graph.output.color, graph.output.metal, graph.output.rough],
  graph.nodes.map((n) => [n.id, n.kind, ...nodeInputs(n)]),
]

export function materialPrograms(install: (inputs: Inputs) => void) {
  const color = uniform(new Vector3(1, 1, 1))
  const metal = uniform(0.8)
  const rough = uniform(0.3)
  const defaults = { color: vec3(color), metal: float(metal), rough: float(rough) }
  const slots = attribute('photoSlot', 'float').round()
  let last = ''
  let programs: ReturnType<typeof compile>[] = []
  return (photo: Photo, baseGraph = emptyGraph, materials: StudioMaterial[] = []) => {
    color.value.copy(linearColor(photo.color))
    metal.value = photo.metal / 100
    rough.value = photo.rough / 100
    const graphs = [baseGraph, ...materials]
    const signature = JSON.stringify(graphs.map(wiring))
    if (signature !== last) {
      programs = graphs.map((graph) => compile(graph, defaults))
      let props: Inputs = programs[0]
      for (let slot = 1; slot < programs.length; slot++) {
        const condition = slots.equal(slot)
        const program = programs[slot]
        props = {
          color: vec3(select(condition, program.color, props.color)),
          metal: float(select(condition, program.metal, props.metal)),
          rough: float(select(condition, program.rough, props.rough)),
        }
      }
      install(props)
      last = signature
    }
    programs.forEach((program, i) => program.update(graphs[i]))
  }
}
