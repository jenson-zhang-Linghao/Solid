import { ui } from './i18n'
import { useState } from 'react'
import { Blend, GitFork, Plus, Trash2 } from 'lucide-react'
import {
  dependsOn,
  inputType,
  mixPorts,
  newGraphNode,
  nodeLimit,
  nodeNames,
  outputPorts,
  outputType,
  portNames,
  removeNode,
  type GraphNode,
  type MaterialGraph,
} from './studioSpec'

export function MaterialNodes({
  graph,
  change,
}: {
  graph: MaterialGraph
  change: (graph: MaterialGraph) => void
}) {
  const [kind, setKind] = useState<GraphNode['kind']>('color')
  const add = () => {
    let id = 1
    while (graph.nodes.some((n) => n.id === id)) id++
    change({ ...graph, nodes: [...graph.nodes, newGraphNode(kind, id)] })
  }
  const edit = (node: GraphNode) =>
    change({ ...graph, nodes: graph.nodes.map((n) => (n.id === node.id ? node : n)) })
  function port(
    p: keyof typeof portNames,
    value: number | undefined,
    set: (id?: number) => void,
    node?: GraphNode,
  ) {
    const type = inputType(p)
    const sources = graph.nodes.filter(
      (n) => outputType(n) === type && (!node || !dependsOn(graph.nodes, n.id, node.id)),
    )
    return (
      <label key={p} className="node-port">
        <span>
          <i data-type={type} />
          {ui(portNames[p])}
        </span>
        <select
          aria-label={
            ui(node ? nodeNames[node.kind] + ' ' + node.id + ' · ' + portNames[p] : '输出 · ' + portNames[p])
          }
          value={value ?? 0}
          onChange={(ev) => set(+ev.target.value || undefined)}
        >
          <option value={0}>{ui(node ? '未连接' : '使用默认值')}</option>
          {sources.map((n) => (
            <option key={n.id} value={n.id}>
              {ui(nodeNames[n.kind])} {n.id}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <div className="node-editor">
      <div className="node-tools">
        <select
          aria-label={ui('新节点类型')}
          value={kind}
          onChange={(ev) => setKind(ev.target.value as GraphNode['kind'])}
        >
          {Object.entries(nodeNames).map(([key, label]) => (
            <option key={key} value={key}>
              {ui(label)}
            </option>
          ))}
        </select>
        <button disabled={graph.nodes.length >= nodeLimit} onClick={add}>
          <Plus />
          {ui('添加节点')}
        </button>
      </div>
      <div className="node-board" aria-label={ui('材质节点图')}>
        {graph.nodes.map((n) => (
          <section key={n.id} className="node-card" aria-label={ui(nodeNames[n.kind] + ' ' + n.id)}>
            <header>
              <GitFork size={14} />
              {ui(nodeNames[n.kind])} {n.id}
              <span className="grow" />
              <button
                aria-label={ui('删除' + nodeNames[n.kind] + ' ' + n.id)}
                onClick={() => change(removeNode(graph, n.id))}
              >
                <Trash2 size={14} />
              </button>
            </header>
            <div className="node-params">
              {n.kind === 'color' && (
                <label className="photo-color">
                  {ui('节点颜色')}
                  <span className="grow" />
                  <input
                    aria-label={ui('颜色 ' + n.id + ' · 节点颜色')}
                    type="color"
                    value={n.color}
                    onChange={(ev) => edit({ ...n, color: ev.target.value })}
                  />
                  {n.color.toUpperCase()}
                </label>
              )}
              {n.kind === 'value' && (
                <label className="node-range">
                  {ui('数值')}
                  <input
                    aria-label={ui('数值 ' + n.id + ' · 常量')}
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={n.value}
                    onChange={(ev) => edit({ ...n, value: ev.target.valueAsNumber })}
                  />
                  <output>{n.value.toFixed(2)}</output>
                </label>
              )}
              {(n.kind === 'checker' || n.kind === 'stripes') && (
                <label className="node-period">
                  {ui('周期（mm）')}
                  <input
                    aria-label={ui(nodeNames[n.kind] + ' ' + n.id + ' · 周期（mm）')}
                    type="number"
                    min={0.2}
                    max={1000}
                    step={0.2}
                    defaultValue={n.period}
                    onChange={(ev) => {
                      const value = ev.target.valueAsNumber
                      if (Number.isFinite(value) && value >= 0.2 && value <= 1000)
                        edit({ ...n, period: value })
                    }}
                    onBlur={(ev) => {
                      ev.target.value = String(n.period)
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter') ev.currentTarget.blur()
                    }}
                  />
                </label>
              )}
              {n.kind === 'mix' &&
                mixPorts.map((p) => port(p, n[p], (source) => edit({ ...n, [p]: source }), n))}
              <div className="node-socket">
                <i data-type={outputType(n)} />
                {ui(outputType(n) === 'color' ? '颜色输出' : '数值输出')}
              </div>
            </div>
          </section>
        ))}
        <section className="node-card node-output" aria-label={ui('表面输出')}>
          <header>
            <Blend size={15} />
            {ui('表面输出')}
          </header>
          <div className="node-params">
            {outputPorts.map((p) =>
              port(p, graph.output[p], (source) =>
                change({ ...graph, output: { ...graph.output, [p]: source } }),
              ),
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
