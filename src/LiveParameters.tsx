import { ui } from './i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CloudError,
  cloudApi,
  cloudProjectPath,
  cloudRevisionPath,
  type CloudPartSnapshot,
  type CloudRevision,
  type CloudTarget,
  type CloudWrite,
} from './cloud'
import { readCloudQueue, updateCloudQueue } from './library'
import { build } from './model'
import {
  applyParameter,
  parameterConflict,
  readParameter,
  type ParameterOperation,
} from './parameterOperation'
import { labels, type Part } from './project'

type Pending = {
  requestId: string
  base: string
  after?: string
  operation: ParameterOperation
  before: number
  undo?: boolean
}
type Receipt = { item: Pending; revision: string }
type Queue = { items: Pending[]; receipt?: Receipt; blocked?: CloudRevision }
type Presence = CloudTarget & { members: { username: string; tab: string; selection: number | null }[] }
const empty: Queue = { items: [] }
const explain = (e: unknown) => (e instanceof Error ? e.message : String(e))
const parameterLabel = (op: ParameterOperation) =>
  op.kind === 'variable' ? op.name : ui(labels[op.key] ?? op.key)

function available(part: Part, feature: number, category: 'dimension' | 'variable'): ParameterOperation[] {
  if (category === 'variable')
    return (part.parameters?.variables ?? []).flatMap(({ name }) => {
      const op = { kind: 'variable' as const, name, value: 0 }
      return readParameter(part, op) === undefined ? [] : [op]
    })
  const item = part.features.find((entry) => entry.id === feature)
  return Object.keys(item?.p ?? {}).flatMap((key) => {
    const op = { kind: 'dimension' as const, key, feature, value: 0 }
    return readParameter(part, op) === undefined ? [] : [op]
  })
}

export function LiveParameters({
  initial,
  target,
  selected,
  onHead,
  openLibrary,
}: {
  initial: Part
  target: CloudTarget
  selected: number
  onHead: (snapshot: CloudPartSnapshot) => void
  openLibrary: () => void
}) {
  const projectPath = cloudProjectPath(target.project.id)
  const key = target.project.actor + '/' + target.project.id
  const [tab] = useState(() => crypto.randomUUID())
  const [queue, setQueue] = useState<Queue>()
  const [head, setHead] = useState<CloudPartSnapshot>({ ...target, part: initial })
  const headRef = useRef(head)
  const [feature, setFeature] = useState(selected > 0 ? selected : (initial.features[0]?.id ?? 0))
  const selection = useRef(feature)
  const [category, setCategory] = useState<'dimension' | 'variable'>('dimension')
  const [field, setField] = useState('')
  const [value, setValue] = useState('')
  const [members, setMembers] = useState<Presence['members']>([])
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [permitted, setPermitted] = useState(target.project.role !== 'viewer')
  const retry = useRef<() => void>(() => {})
  const onHeadRef = useRef(onHead)
  onHeadRef.current = onHead
  selection.current = feature
  const options = useMemo(() => available(head.part, feature, category), [head.part, feature, category])
  const name = (op: ParameterOperation) => (op.kind === 'variable' ? op.name : op.key)
  const operation = options.find((choice) => name(choice) === field) ?? options[0]
  const write = (change: (loaded: Queue) => Queue) => updateCloudQueue(key, empty, change)
  const sameQueue = (a: Queue, b: Queue) =>
    a.blocked?.id === b.blocked?.id &&
    a.items.length === b.items.length &&
    a.items.every((item, index) => item.requestId === b.items[index].requestId)

  useEffect(() => {
    const controller = new AbortController()
    let running = false
    function update(snapshot: CloudPartSnapshot) {
      if (controller.signal.aborted || headRef.current.revision.id === snapshot.revision.id) return
      build(snapshot.part)
      headRef.current = snapshot
      setHead(snapshot)
      onHeadRef.current(snapshot)
    }
    async function poll() {
      if (running || controller.signal.aborted) return
      running = true
      try {
        let state = (await readCloudQueue<Queue>(key)) ?? empty
        if (controller.signal.aborted) return
        setQueue(state)
        if (!navigator.onLine) {
          setOnline(false)
          return
        }
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
        const presence = await cloudApi<Presence>(projectPath + '/presence', {
          method: 'POST',
          body: { tab, selection: selection.current || null },
          signal,
        })
        if (controller.signal.aborted) return
        setOnline(true)
        setPermitted(true)
        setMembers(presence.members)
        if (presence.revision.id !== headRef.current.revision.id)
          update(
            await cloudApi<CloudPartSnapshot>(cloudRevisionPath(target.project.id, presence.revision.id), {
              signal,
            }),
          )
        while (state.items.length && !state.blocked && !controller.signal.aborted) {
          const item = state.items[0]
          const observed = headRef.current
          const base =
            item.base === observed.revision.id
              ? observed
              : await cloudApi<CloudPartSnapshot>(cloudRevisionPath(target.project.id, item.base), { signal })
          let branch = parameterConflict(base.part, observed.part, item.operation)
          if (!branch) {
            try {
              build(applyParameter(observed.part, item.operation))
            } catch {
              branch = true
            }
          }
          const response = await cloudApi<CloudWrite & CloudPartSnapshot>(projectPath + '/parameters', {
            method: 'POST',
            signal,
            body: {
              ...item,
              branch,
              head: observed.revision.id,
              label: (item.undo ? '撤销我的参数修改 · ' : '实时参数修改 · ') + name(item.operation),
            },
          })
          state = await write((current) => {
            if (current.items[0]?.requestId !== item.requestId) return current
            const items = current.items.slice(1)
            if (response.conflict) return { ...current, items, blocked: response.revision }
            if (items[0]?.after === item.requestId)
              items[0] = { ...items[0], after: undefined, base: response.revision.id }
            return { items, receipt: item.undo ? undefined : { item, revision: response.revision.id } }
          })
          if (controller.signal.aborted) return
          setQueue(state)
          if (response.conflict) {
            setMessage('修改已保留为冲突副本 · 修订 ' + response.revision.seq)
          } else {
            if (response.project.head === response.revision.id) update(response)
            setMessage(item.undo ? '已提交撤销修订' : '参数已提交 · 修订 ' + response.revision.seq)
          }
        }
      } catch (e) {
        if (controller.signal.aborted) return
        if (e instanceof CloudError && [401, 403, 404].includes(e.status)) {
          setPermitted(false)
          setMembers([])
          setMessage('编辑权限已变更或登录已失效。本机待提交修改已保留。')
        } else if (e instanceof CloudError && e.status === 412) {
          setMessage('正在核对最新修订，待提交修改已保留')
        } else if (e instanceof CloudError && e.status === 400) {
          setMessage(explain(e))
        } else {
          setOnline(false)
          setMessage('暂时无法同步，待提交修改保存在本机')
        }
      } finally {
        running = false
      }
    }
    const timer = setInterval(() => void poll(), 1800)
    const reconnect = () => void poll()
    retry.current = reconnect
    window.addEventListener('online', reconnect)
    window.addEventListener('offline', reconnect)
    void poll()
    return () => {
      controller.abort()
      retry.current = () => {}
      clearInterval(timer)
      window.removeEventListener('online', reconnect)
      window.removeEventListener('offline', reconnect)
    }
  }, [key, projectPath, target.project.id, tab])

  async function submit(op: ParameterOperation, undo?: Receipt) {
    if (!queue || !permitted || submitting) return
    setSubmitting(true)
    try {
      if (queue.blocked) throw Error('请先处理冲突副本')
      if (queue.items.length >= 24) throw Error('本机待提交队列最多保留 24 项')
      const current = headRef.current
      let draft = current.part
      const last = queue.items.at(-1)
      for (const item of queue.items) draft = applyParameter(draft, item.operation)
      const before = readParameter(draft, op)
      if (before === undefined) throw Error('参数已失联，请重新选择尺寸')
      if (Number(before) === op.value) throw Error('请输入不同的数值')
      build(applyParameter(draft, op))
      const pending: Pending = {
        operation: op,
        before: Number(before),
        requestId: crypto.randomUUID(),
        base: undo?.revision ?? last?.base ?? current.revision.id,
        after: last?.requestId,
        undo: !!undo,
      }
      setQueue(
        await write((actual) => {
          if (!sameQueue(queue, actual)) throw Error('队列已更新，请核对后重试')
          return { ...actual, items: [...actual.items, pending] }
        }),
      )
      setValue('')
      setMessage('修改已加入本机队列')
    } catch (e) {
      setMessage(explain(e))
    } finally {
      setSubmitting(false)
    }
  }
  async function resume() {
    try {
      const state = await write((actual) => {
        if (!actual.blocked) return actual
        let draft = headRef.current.part
        for (const item of actual.items) {
          if (readParameter(draft, item.operation) !== item.before)
            throw Error('最新修订仍与队列中的参数冲突，请下载待提交操作后核对')
          draft = applyParameter(draft, item.operation)
        }
        build(draft)
        return {
          ...actual,
          blocked: undefined,
          items: actual.items.map((item, index) =>
            index === 0 ? { ...item, after: undefined, base: headRef.current.revision.id } : item,
          ),
        }
      })
      setQueue(state)
      setMessage('已恢复待提交队列')
    } catch (e) {
      setMessage(explain(e))
    }
  }
  return (
    <section className="cloud-live" aria-label={ui('实时参数协作')}>
      <p>
        {ui(online ? '已连接' : '离线')}{ui(' · 最新修订 ')}{head.revision.seq}{ui(' · 待提交 ')}{queue?.items.length ?? 0}{ui(' 项')}
      </p>
      <h3>{ui('在线成员')}</h3>
      {members.length ? (
        <ul aria-label={ui('在线成员')}>
          {members.map((member) => (
            <li key={member.tab}>
              {member.username}
              {ui(member.tab === tab ? '（本窗口）' : '')} ·{' '}
              {ui(head.part.features.find((entry) => entry.id === member.selection)?.name ?? '未选择特征')}
            </li>
          ))}
        </ul>
      ) : (
        <p>{ui('正在等待成员状态')}</p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (operation && value.trim() && Number.isFinite(+value))
            void submit({ ...operation, value: +value })
        }}
      >
        <fieldset disabled={!queue || !permitted || submitting || !!queue.blocked}>
          <label>
            {ui('参数类型')}
            <select
              aria-label={ui('参数类型')}
              value={category}
              onChange={(e) => setCategory(e.target.value === 'variable' ? 'variable' : 'dimension')}
            >
              <option value="dimension">{ui('特征尺寸')}</option>
              <option value="variable">{ui('数值全局变量')}</option>
            </select>
          </label>
          <label>
            {ui('特征')}
            <select aria-label={ui('协作特征')} value={feature} onChange={(e) => setFeature(+e.target.value)}>
              <option value={0}>{ui('未选择')}</option>
              {head.part.features.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {ui(entry.name)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {ui('参数')}
            <select
              aria-label={ui('协作参数')}
              value={operation ? name(operation) : ''}
              onChange={(e) => {
                setField(e.target.value)
                setValue('')
              }}
            >
              {!operation && <option value="">{ui('没有可编辑的数值参数')}</option>}
              {options.map((op) => (
                <option key={name(op)} value={name(op)}>
                  {parameterLabel(op)}
                </option>
              ))}
            </select>
          </label>
          {operation && <p>{ui('当前值 ')}{readParameter(head.part, operation)}</p>}
          <label>
            {ui('新数值')}
            <input
              aria-label={ui('新数值')}
              type="number"
              step="any"
              required
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <button className="primary" disabled={!operation}>
            {ui('提交参数修改')}
          </button>
        </fieldset>
      </form>
      {!!queue?.items.length && (
        <ol aria-label={ui('待提交操作')}>
          {queue.items.map((item) => (
            <li key={item.requestId}>
              {parameterLabel(item.operation)} · {item.before} → {item.operation.value}
            </li>
          ))}
        </ol>
      )}
      <div className="cloud-actions">
        {!!queue?.items.length && !queue.blocked && (
          <button onClick={() => retry.current()}>{ui('重试待提交操作')}</button>
        )}
        <button
          disabled={!permitted || submitting || !queue?.receipt || !!queue.items.length || !!queue.blocked}
          onClick={() => {
            const last = queue?.receipt
            if (last) void submit({ ...last.item.operation, value: last.item.before }, last)
          }}
        >
          {ui('撤销我的上次修改')}
        </button>
        {queue?.blocked && (
          <button disabled={!permitted || !online} onClick={resume}>
            {ui('核对最新修订后恢复队列')}
          </button>
        )}
        {!!queue?.items.length && (
          <button
            disabled={submitting}
            onClick={async () => {
              if (!window.confirm(ui('清除本机尚未提交的参数操作？'))) return
              try {
                setQueue(await write((state) => ({ ...state, items: [], blocked: undefined })))
                setMessage('已清除本机待提交操作')
              } catch (e) {
                setMessage(explain(e))
              }
            }}
          >
            {ui('清除待提交操作')}
          </button>
        )}
        {!!queue?.items.length && (
          <button
            onClick={() => {
              const url = URL.createObjectURL(
                new Blob([JSON.stringify(queue.items, null, 2)], { type: 'application/json' }),
              )
              const link = document.createElement('a')
              link.href = url
              link.download = ui('待提交参数.json')
              link.click()
              setTimeout(() => URL.revokeObjectURL(url), 2000)
            }}
          >
            {ui('下载待提交操作')}
          </button>
        )}
        <button onClick={openLibrary}>{ui('打开修订历史')}</button>
      </div>
      {(message || queue?.blocked) && (
        <p role="status">{ui(message || '队列因冲突暂停 · 修订 ' + queue?.blocked?.seq)}</p>
      )}
    </section>
  )
}
