import { ui } from './i18n'
import { useState } from 'react'
import { Boxes, GitFork, Plus, Trash2 } from 'lucide-react'
import type { XYZ } from './advancedSpec'
import {
  addMeshNode,
  isMeshGeometry,
  meshDependsOn,
  meshLimits,
  meshNodeNames,
  meshNodeType,
  meshPortNames,
  meshPorts,
  meshPortType,
  removeMeshNode,
  type MeshAxis,
  type MeshGraph,
  type MeshNode,
  type MeshPort,
} from './meshSpec'

export function MeshNumber({
  label,
  value,
  min,
  max,
  step = 1,
  disabled,
  integral,
  change,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  disabled?: boolean
  integral?: boolean
  change: (v: number) => void
}) {
  const [typed, setTyped] = useState<string>()
  return (
    <label className="mesh-number">
      <span>{ui(label)}</span>
      <input
        type="number"
        aria-label={ui(label)}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={typed ?? (value || (min > 0 ? '' : 0))}
        onChange={(ev) => {
          setTyped(ev.target.value)
          const n = ev.target.valueAsNumber
          if (Number.isFinite(n) && n >= min && n <= max && (!integral || Number.isInteger(n))) change(n)
        }}
        onBlur={() => setTyped(undefined)}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter') ev.currentTarget.blur()
        }}
      />
    </label>
  )
}

export function MeshAxisSelect({
  label,
  axis,
  change,
}: {
  label: string
  axis: MeshAxis
  change: (axis: MeshAxis) => void
}) {
  return (
    <label className="mesh-number">
      <span>{ui(label)}</span>
      <select aria-label={ui(label)} value={axis} onChange={(e) => change(+e.target.value as MeshAxis)}>
        {['X', 'Y', 'Z'].map((name, i) => (
          <option key={name} value={i}>
            {ui(name)}
          </option>
        ))}
      </select>
    </label>
  )
}

export function MeshGraphPanel({
  graph,
  change,
  step,
}: {
  graph: MeshGraph
  change: (g: MeshGraph) => void
  step: XYZ
}) {
  const [kind, setKind] = useState<MeshNode['kind']>('linear')
  const edit = (node: MeshNode) =>
    change({ ...graph, nodes: graph.nodes.map((n) => (n.id === node.id ? node : n)) })
  function port(n: MeshNode, p: MeshPort) {
    const sources = graph.nodes.filter(
      (source) => meshNodeType(source) === meshPortType(p) && !meshDependsOn(graph.nodes, source.id, n.id),
    )
    return (
      <label className="mesh-port" key={p}>
        <span>{ui(meshPortNames[p])}</span>
        <select
          aria-label={ui(meshNodeNames[n.kind] + ' ' + n.id + ' · ' + meshPortNames[p])}
          value={n.inputs?.[p] ?? 0}
          onChange={(e) => {
            const id = +e.target.value
            const inputs = { ...n.inputs }
            if (id || p === 'mesh') inputs[p] = id
            else delete inputs[p]
            edit({ ...n, inputs })
          }}
        >
          <option value={0}>{ui(p === 'mesh' ? '修改后网格' : '使用节点参数')}</option>
          {sources.map((m) => (
            <option value={m.id} key={m.id}>
              {ui(meshNodeNames[m.kind])} {m.id}
            </option>
          ))}
        </select>
      </label>
    )
  }
  function vector(
    name: string,
    value: XYZ,
    set: (v: XYZ) => void,
    disabled = false,
    layer: 'line' | 'grid' = 'line',
  ) {
    return (
      <div className="mesh-vector">
        {(['X', 'Y', 'Z'] as const).slice(0, layer === 'grid' ? 2 : 3).map((axis, i) => (
          <MeshNumber
            key={axis}
            label={name + ' ' + axis}
            value={value[i]}
            min={-100000}
            max={100000}
            step={0.1}
            disabled={disabled}
            change={(v) => {
              const next = [...value] as XYZ
              next[i] = v
              set(next)
            }}
          />
        ))}
      </div>
    )
  }
  function parameters(n: MeshNode) {
    const prefix = meshNodeNames[n.kind] + ' ' + n.id + ' · '
    const count = (key: 'count' | 'rows' | 'columns', value: number) => (
      <MeshNumber
        label={ui(prefix + meshPortNames[key])}
        value={value}
        min={1}
        max={meshLimits.instances}
        integral
        disabled={n.inputs?.[key] !== undefined}
        change={(v) => edit({ ...n, [key]: v })}
      />
    )
    switch (n.kind) {
      case 'number':
        return (
          <MeshNumber
            label={ui(prefix + '常量')}
            value={n.value}
            min={-100000}
            max={100000}
            step={0.1}
            change={(value) => edit({ ...n, value })}
          />
        )
      case 'vector':
        return vector(prefix + '分量', n.value, (value) => edit({ ...n, value }))
      case 'linear':
        return (
          <>
            {count('count', n.count)}
            {ui(vector(prefix + '间距', n.step, (step) => edit({ ...n, step }), n.inputs?.step !== undefined))}
          </>
        )
      case 'grid':
        return (
          <>
            {count('rows', n.rows)}
            {count('columns', n.columns)}
            {ui(vector(
              prefix + '间距',
              n.step,
              (step) => edit({ ...n, step }),
              n.inputs?.step !== undefined,
              'grid',
            ))}
          </>
        )
      case 'radial':
        return (
          <>
            {count('count', n.count)}
            <MeshNumber
              label={ui(prefix + '半径（mm）')}
              value={n.radius}
              min={0}
              max={100000}
              step={0.1}
              disabled={n.inputs?.radius !== undefined}
              change={(radius) => edit({ ...n, radius })}
            />
            <MeshNumber
              label={ui(prefix + '分布角（°）')}
              value={n.angle}
              min={-360}
              max={360}
              step={1}
              disabled={n.inputs?.angle !== undefined}
              change={(angle) => edit({ ...n, angle })}
            />
            <MeshAxisSelect label={ui(prefix + '环绕轴')} axis={n.axis} change={(axis) => edit({ ...n, axis })} />
            <label className="mesh-check">
              <input
                type="checkbox"
                checked={n.rotate}
                onChange={(e) => edit({ ...n, rotate: e.target.checked })}
              />
              {ui('实例随角度转动')}
            </label>
          </>
        )
    }
  }
  return (
    <div className="mesh-graph">
      <div className="mesh-actions">
        <select
          aria-label={ui('新几何节点类型')}
          value={kind}
          onChange={(e) => setKind(e.target.value as MeshNode['kind'])}
        >
          {Object.entries(meshNodeNames).map(([k, name]) => (
            <option key={k} value={k}>
              {ui(name)}
            </option>
          ))}
        </select>
        <button
          disabled={graph.nodes.length >= meshLimits.nodes}
          onClick={() => change(addMeshNode(graph, kind, step))}
        >
          <Plus size={16} />
          {ui('添加节点')}
        </button>
      </div>
      <div className="mesh-node-board" aria-label={ui('几何节点图')}>
        <div className="mesh-node mesh-source">
          <header>
            <Boxes size={15} />
            {ui('修改后网格')}
          </header>
        </div>
        {graph.nodes.map((node) => (
          <section key={node.id} aria-label={ui(meshNodeNames[node.kind] + ' ' + node.id)} className="mesh-node">
            <header>
              <GitFork size={15} />
              {ui(meshNodeNames[node.kind])} {node.id}
              <span className="grow" />
              <button
                aria-label={ui('删除节点 ' + node.id)}
                onClick={() => change(removeMeshNode(graph, node.id))}
              >
                <Trash2 size={14} />
              </button>
            </header>
            <div className="mesh-node-fields">
              {meshPorts[node.kind].map((p) => port(node, p))}
              {parameters(node)}
            </div>
          </section>
        ))}
        <section className="mesh-node mesh-output">
          <header>
            <Boxes size={15} />
            {ui('几何输出')}
          </header>
          <div className="mesh-node-fields">
            <label className="mesh-port">
              <span>{ui('输出来源')}</span>
              <select
                aria-label={ui('几何输出来源')}
                value={graph.output}
                onChange={(e) => change({ ...graph, output: +e.target.value })}
              >
                <option value={0}>{ui('修改后网格')}</option>
                {graph.nodes.filter(isMeshGeometry).map((n) => (
                  <option key={n.id} value={n.id}>
                    {ui(meshNodeNames[n.kind])} {n.id}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>
      </div>
    </div>
  )
}
