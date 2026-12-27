import { currentLanguage, formatDateTime, formatMessage, ui, useLanguage, type Language } from './i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Cloud, Copy, History, LockKeyhole, RotateCcw, Users } from 'lucide-react'
import {
  cloudApi,
  cloudDocument,
  cloudPayload,
  cloudProjectPath,
  cloudRevisionPath,
  type CloudMember,
  type CloudDocument,
  type CloudDraft,
  type CloudProject,
  type CloudRevision,
  type CloudShare,
  type CloudSnapshot,
  type CloudSubmission,
  type CloudSubmissionData,
  type CloudTarget,
  type CloudUser,
  type CloudWrite,
  isAssembly,
} from './cloud'
import { validateAssembly } from './assembly'
import { assemblyGeometry } from './assemblyGeometry'
import { mateResolved, solveAssembly } from './assemblySolver'
import { cloudDrafts, cloudSubmissions, finishCloudSubmission, queueCloudSubmission, storeCloudDraft } from './library'
import { downloadBlob } from './drawingPdf'
import { lastCloudActor } from './useCloudDraft'
import { mergeCloud } from './cloudMerge'
import { openProject } from './storage'
import { encode, labels, type Part } from './project'
import './cloud.css'

const roleText = { owner: '所有者', editor: '可编辑', viewer: '只读' }
type Detail = { project: CloudProject; revisions: CloudRevision[] }
type Props = {
  document: CloudDocument
  target?: CloudTarget
  dirty: boolean
  canSwitch: () => boolean
  open: (snapshot: CloudSnapshot) => void
  saved: (target: CloudTarget) => void
  local: () => void
}
type RequestKey = { scope: string; document?: CloudDocument; id: string }
type MergeInput = { base: CloudSnapshot; local: CloudSnapshot; head: CloudSnapshot }
type Difference = {
  message: string
  names?: string[]
  dimensions?: { key: string; before?: number; after?: number }[]
}
type Comparison = { from: number; to: number; items: Difference[] }
const assemblyComparisons = {
  groups: '子装配已修改',
  instances: '零件实例已修改',
  revisions: '引用修订已修改',
  mates: '配合已修改',
  pages: '工程图已修改',
} as const
const mergeFields: Readonly<Record<string, string>> = {
  name: '名称', material: '材质', features: '特征', p: '参数', instances: '零件实例',
  groups: '子装配', mates: '配合', pages: '工程图', revisions: '引用修订', parameters: '参数',
  variables: '全局变量', equations: '方程式', configurations: '配置', off: '压缩',
}

function mergePath(path: string[], language: Language) {
  if (!path.length) return ui('整份工程')
  if (language === 'zh-CN') return path.join(' / ')
  return path.map((key, index) => ui((path[index - 1] === 'p' ? labels[key] : mergeFields[key]) ?? key)).join(' / ')
}

function previewValue(value: unknown) {
  if (value === undefined) return ui('已删除')
  if (value && typeof value === 'object' && !Array.isArray(value) && 'name' in value)
    return ui(String(value.name)).slice(0, 64)
  return JSON.stringify(value).slice(0, 100)
}

function checked(doc: CloudDocument) {
  if (!isAssembly(doc)) return openProject(encode(doc)).part
  const assembly = validateAssembly(doc)
  const { references } = assemblyGeometry(assembly)
  const active = assembly.mates.filter((mate) => mateResolved(mate, references))
  const result = solveAssembly({ ...assembly, mates: active }, references)
  if (result.issues.length)
    throw Error(result.issues.map((issue) => '配合 ' + issue.id + ' · ' + issue.text).join('\n'))
  return { ...result.doc, mates: assembly.mates }
}

function partChanges(before: Part, after: Part): Difference[] {
  const old = new Map(before.features.map((f) => [f.id, f]))
  const current = new Map(after.features.map((f) => [f.id, f]))
  const items = new Map([...old, ...current])
  const result: Difference[] = []
  if (before.name !== after.name) result.push({ message: '零件名称 · {0} → {1}', names: [before.name, after.name] })
  if (before.material !== after.material) result.push({ message: '材质已修改' })
  for (const [id, feature] of items) {
    const a = old.get(id)
    const b = current.get(id)
    if (!a) result.push({ message: '新增 · {0}', names: [feature.name] })
    else if (!b) result.push({ message: '移除 · {0}', names: [feature.name] })
    else if (JSON.stringify(a) !== JSON.stringify(b)) {
      const dimensions = [...new Set([...Object.keys(a.p), ...Object.keys(b.p)])]
        .filter((key) => a.p[key] !== b.p[key])
        .map((key) => ({ key, before: a.p[key], after: b.p[key] }))
      result.push({ message: '修改 · {0}', names: [feature.name], dimensions })
    }
  }
  if (!result.length && before.features.some((f, i) => f.id !== after.features[i]?.id))
    result.push({ message: '特征顺序已修改' })
  return result
}

function comparisonItems(before: CloudDocument, after: CloudDocument): Difference[] {
  if (isAssembly(before) && isAssembly(after)) {
    return [
      ...(['groups', 'instances', 'revisions', 'mates', 'pages'] as const).flatMap((field) =>
        JSON.stringify(before[field]) === JSON.stringify(after[field]) ? [] : [{ message: assemblyComparisons[field] }],
      ),
      ...(before.name === after.name ? [] :
        [{ message: '装配名称 · {0} → {1}', names: [before.name, after.name] }]),
    ]
  }
  return !isAssembly(before) && !isAssembly(after) ? partChanges(before, after) : []
}

function describeDifference({ message, names = [], dimensions }: Difference, language: Language) {
  const title = formatMessage(message, ...names.map(ui))
  if (!dimensions?.length) return title
  const fields = dimensions.map(({ key, before, after }) => {
    const label = language === 'en' ? ui(labels[key] ?? key) : key
    return `${label} ${before ?? '—'} → ${after ?? '—'}`
  })
  return title + ' · ' + fields.join(language === 'en' ? ', ' : '，')
}

export function CloudLibrary({ document, target, dirty, canSwitch, open, saved, local }: Props) {
  const language = useLanguage()
  const [session, setSession] = useState<CloudUser | null>()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [register, setRegister] = useState(false)
  const [projects, setProjects] = useState<CloudProject[]>([])
  const [detail, setDetail] = useState<Detail>()
  const [members, setMembers] = useState<CloudMember[]>([])
  const [shares, setShares] = useState<CloudShare[]>([])
  const [member, setMember] = useState('')
  const [role, setRole] = useState<'viewer' | 'editor'>('editor')
  const [label, setLabel] = useState('')
  const [panel, setPanel] = useState<'revisions' | 'access'>('revisions')
  const [shareLink, setShareLink] = useState('')
  const [comparison, setComparison] = useState<Comparison>()
  const [conflict, setConflict] = useState<CloudRevision>()
  const [drafts, setDrafts] = useState<CloudDraft[]>([])
  const [submissions, setSubmissions] = useState<CloudSubmission[]>([])
  const [merging, setMerging] = useState<MergeInput>()
  const [choices, choose] = useState<Record<string, 'local' | 'remote'>>({})
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const request = useRef<RequestKey | undefined>(undefined)
  const mounted = useRef(false)

  function key(scope: string, value?: CloudDocument) {
    if (request.current?.scope !== scope || request.current.document !== value)
      request.current = { scope, document: value, id: crypto.randomUUID() }
    return request.current.id
  }
  async function run(fn: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : '操作失败，请重试')
    } finally {
      lock.current = false
      if (mounted.current) setBusy(false)
    }
  }
  async function refreshList() {
    const { projects: list } = await cloudApi<{ projects: CloudProject[] }>('/projects')
    setProjects(list)
  }
  async function readDetail(id: string) {
    const result = await cloudApi<Detail>(cloudProjectPath(id))
    setDetail(result)
    const [copies, pending] = await Promise.all([
      cloudDrafts(id, result.project.actor),
      cloudSubmissions(id, result.project.actor),
    ])
    setDrafts(copies)
    setSubmissions(pending)
    return result
  }
  async function readAccess(id: string) {
    const path = cloudProjectPath(id)
    const [a, b] = await Promise.all([
      cloudApi<{ members: CloudMember[] }>(path + '/members'),
      cloudApi<{ shares: CloudShare[] }>(path + '/shares'),
    ])
    setMembers(a.members)
    setShares(b.shares)
  }
  function loadProject(id: string) {
    void run(async () => {
      await readDetail(id)
      setPanel('revisions')
      setShareLink('')
      setComparison(undefined)
      setConflict(undefined)
      setMerging(undefined)
    })
  }
  async function initialize() {
    const { user } = await cloudApi<{ user: CloudUser | null }>('/session')
    if (!mounted.current) return
    setSession(user)
    if (user) {
      try { sessionStorage.setItem(lastCloudActor, user.id) } catch { /* Offline lookup is optional. */ }
    }
    if (user) {
      await refreshList()
      if (target) await readDetail(target.project.id)
    }
  }
  useEffect(() => {
    mounted.current = true
    void run(initialize)
    return () => {
      mounted.current = false
    }
  }, [])
  async function auth() {
    const { user } = await cloudApi<{ user: CloudUser }>(register ? '/register' : '/login', {
      method: 'POST',
      body: { username, password },
    })
    setPassword('')
    setSession(user)
    try { sessionStorage.setItem(lastCloudActor, user.id) } catch { /* Offline lookup is optional. */ }
    await refreshList()
  }
  async function upload() {
    const clean = checked(document)
    const id = key('upload/' + label, document)
    const result = await cloudApi<CloudWrite>('/projects', {
      method: 'POST',
      body: { ...cloudPayload(clean), label, requestId: id },
    })
    request.current = undefined
    await Promise.all([refreshList(), readDetail(result.project.id)])
    setLabel('')
    setPanel('revisions')
    setNotice('已上传一份独立的云端工程')
  }
  async function send(item: CloudSubmission) {
    if (item.actor !== session?.id) throw Error('请用原账号登录后重试')
    const data = item.action === 'revisions' ? cloudPayload(item.document) : { revision: item.revision }
    try {
      const result = await cloudApi<CloudWrite>(cloudProjectPath(item.project) + '/' + item.action, {
        method: 'POST',
        body: { ...data, base: item.base, label: item.label, requestId: item.id },
      })
      await finishCloudSubmission(item).catch(() => {})
      setSubmissions(await cloudSubmissions(item.project, item.actor))
      return result
    } catch (error) {
      setSubmissions(await cloudSubmissions(item.project, item.actor))
      throw Error('待提交修订已保存在本机，可重试。' + (error instanceof Error ? error.message : '服务暂不可用'))
    }
  }
  async function queue(data: CloudSubmissionData) {
    if (!session || data.actor !== session.id) throw Error('请用当前工程的账号登录')
    let item: CloudSubmission
    try { item = await queueCloudSubmission(data) }
    catch { throw Error('本机空间不足，提交记录无法保全。请先下载当前工程文件。') }
    return send(item)
  }
  async function save() {
    if (!target) return
    const clean = checked(document)
    const result = await queue({
      project: target.project.id, actor: target.project.actor ?? '', base: target.revision.id, label,
      action: 'revisions', document: clean,
    })
    if (mounted.current) saved(result)
    if (result.conflict) {
      setConflict(result.revision)
      setNotice('你的修改已保存为冲突副本。可以在修订列表打开或恢复该副本。')
    } else {
      setConflict(undefined)
      setLabel('')
      setNotice('云端修订已保存')
    }
    await Promise.all([refreshList(), readDetail(result.project.id)])
    setPanel('revisions')
  }
  async function openRevision(id: string, rev?: string) {
    if (!canSwitch()) return
    const snapshot = await cloudApi<CloudSnapshot>(cloudRevisionPath(id, rev))
    if (mounted.current) open(snapshot)
  }
  async function restore(revision: CloudRevision) {
    if (!detail || !canSwitch()) return
    const { id, head } = detail.project
    const result = await queue({
      project: id, actor: detail.project.actor ?? '', base: head, label: '',
      action: 'restore', revision: revision.id,
    })
    if (result.conflict) {
      setConflict(result.revision)
      setNotice('恢复期间已出现新修订。此次恢复的内容已保留为冲突副本。')
      await readDetail(id)
    } else {
      const snapshot = await cloudApi<CloudSnapshot>(cloudRevisionPath(id, result.revision.id))
      if (mounted.current) open(snapshot)
    }
  }
  async function compare(revision: CloudRevision) {
    if (!detail) return
    const { id, head } = detail.project
    const [before, after] = await Promise.all([
      cloudApi<CloudSnapshot>(cloudRevisionPath(id, revision.id)),
      cloudApi<CloudSnapshot>(cloudRevisionPath(id, head)),
    ])
    setComparison({
      from: before.revision.seq,
      to: after.revision.seq,
      items: comparisonItems(cloudDocument(before), cloudDocument(after)),
    })
  }
  async function previewMerge(revision: CloudRevision) {
    if (!detail || !revision.base) return
    const path = (id?: string) => cloudRevisionPath(detail.project.id, id)
    const [base, local, head] = await Promise.all([
      cloudApi<CloudSnapshot>(path(revision.base)),
      cloudApi<CloudSnapshot>(path(revision.id)),
      cloudApi<CloudSnapshot>(path()),
    ])
    setMerging({ base, local, head })
    choose({})
  }
  const merge = useMemo(
    () =>
      merging &&
      mergeCloud(
        cloudDocument(merging.base),
        cloudDocument(merging.local),
        cloudDocument(merging.head),
        choices,
      ),
    [merging, choices],
  )
  const reviewed = useMemo(() => {
    if (!merge || merge.issues.length) return undefined
    try {
      return { document: checked(merge.document) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : '合并稿无法重建' }
    }
  }, [merge])
  async function submitMerge() {
    if (!merging || !merge || !reviewed?.document || !canSwitch()) return
    const clean = reviewed.document
    const base = merging.head.revision.id
    const result = await queue({
      project: merging.head.project.id, actor: merging.head.project.actor ?? '', base,
      label: '合并修订 ' + merging.local.revision.seq, action: 'revisions', document: clean,
    })
    setMerging(undefined)
    if (result.conflict) {
      setConflict(result.revision)
      setNotice('预览期间最新修订已变化，合并稿已保留为冲突副本。')
      await readDetail(result.project.id)
    } else {
      const snapshot = await cloudApi<CloudSnapshot>(cloudRevisionPath(result.project.id, result.revision.id))
      if (mounted.current) open(snapshot)
    }
  }
  async function openDraft(draft: CloudDraft) {
    if (!canSwitch()) return
    const base = await cloudApi<CloudSnapshot>(cloudRevisionPath(draft.project, draft.base))
    if (mounted.current) open({ ...base, draft })
  }
  async function retry(item: CloudSubmission) {
    const result = await send(item)
    if (result.conflict) setConflict(result.revision)
    setNotice(result.conflict ? '重试完成，修改已保留为冲突副本。' : '重试完成 · 修订 ' + result.revision.seq)
    if (mounted.current && target?.project.id === item.project && target.revision.id === item.base &&
      item.action === 'revisions' && JSON.stringify(document) === JSON.stringify(item.document))
      saved(result)
    await Promise.all([refreshList(), readDetail(item.project)])
  }
  const selected = detail?.project
  const path = selected && cloudProjectPath(selected.id)
  return (
    <section className="cloud-library" aria-label={ui('在线工程库')}>
      {error && (
        <p className="cloud-error" role="alert">
          {ui(error)}
        </p>
      )}
      {notice && (
        <p className="cloud-notice" role="status">
          {ui(notice)}
        </p>
      )}
      {session === undefined && !error && <p>{ui('正在连接工程服务…')}</p>}
      {!session && (
        <form
          className="cloud-login"
          onSubmit={(e) => {
            e.preventDefault()
            void run(auth)
          }}
        >
          <div>
            <LockKeyhole size={21} />
            <h2>{ui(register ? '创建工作台账号' : '登录在线工程库')}</h2>
          </div>
          <p>{ui('上传后的工程可在任何访问同一服务的设备上打开。')}</p>
          <label>
            {ui('账号')}
            <input
              aria-label={ui('账号')}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              minLength={3}
              maxLength={32}
              required
              autoComplete="username"
            />
          </label>
          <label>
            {ui('密码')}
            <input
              type="password"
              aria-label={ui('密码')}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={12}
              maxLength={128}
              required
              autoComplete={register ? 'new-password' : 'current-password'}
            />
          </label>
          <div className="cloud-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setRegister(!register)
                setError('')
              }}
            >
              {ui(register ? '返回登录' : '注册账号')}
            </button>
            <button className="primary" disabled={busy}>
              {ui(register ? '注册并登录' : '登录')}
            </button>
          </div>
        </form>
      )}
      {session && (
        <>
          <div className="cloud-account">
            <Cloud size={19} />
            <strong>{session.username}</strong>
            {target && (
              <button disabled={busy} onClick={local}>
                {ui('返回本机工程')}
              </button>
            )}
            <span className="grow" />
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await cloudApi('/session', { method: 'DELETE' })
                  try { sessionStorage.removeItem(lastCloudActor) } catch { /* Offline lookup may be disabled. */ }
                  setSession(null)
                  setDetail(undefined)
                  setProjects([])
                  setDrafts([])
                  setSubmissions([])
                  setShareLink('')
                })
              }
            >
              {ui('退出登录')}
            </button>
          </div>
          <form
            className="cloud-save"
            onSubmit={(e) => {
              e.preventDefault()
              void run(target ? save : upload)
            }}
          >
            <div>
              <strong>{ui(target ? target.project.name : document.name)}</strong>
              <small>
                {ui(target
                  ? (dirty ? '有未提交修改' : '当前工作副本') + ' · 基于修订 ' + target.revision.seq
                  : '当前本机工程 · ' +
                    (isAssembly(document)
                      ? document.instances.length + ' 个实例'
                      : document.features.length + ' 个特征'))}
              </small>
            </div>
            <input
              aria-label={ui('修订说明')}
              placeholder={ui('修订说明（选填）')}
              value={label}
              maxLength={120}
              onChange={(e) => setLabel(e.target.value)}
            />
            <button
              className="primary"
              disabled={busy || target?.project.role === 'viewer' || (!!target && !dirty)}
            >
              {ui(target ? '保存云端修订' : '上传本机工程')}
            </button>
          </form>
          <div className="cloud-columns">
            <aside className="cloud-projects">
              <div className="cloud-heading">
                <h2>{ui('工程')}</h2>
                <button
                  aria-label={ui('刷新工程')}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await refreshList()
                      if (selected) await readDetail(selected.id)
                    })
                  }
                >
                  <RotateCcw size={15} />
                </button>
              </div>
              {!projects.length && <p>{ui('上传当前零件，或请工程所有者将你的账号加入工程。')}</p>}
              {projects.map((p) => (
                <button
                  key={p.id}
                  aria-pressed={p.id === selected?.id}
                  disabled={busy}
                  onClick={() => loadProject(p.id)}
                >
                  <strong>{ui(p.name)}</strong>
                  <small>
                    {p.owner} · {ui(roleText[p.role])}
                    {ui(p.documentKind === 'assembly' ? ' · 装配' : '')}
                  </small>
                </button>
              ))}
            </aside>
            <div className="cloud-detail">
              {!detail || !selected || !path ? (
                <p>{ui('选择工程，查看已保存的修订。')}</p>
              ) : (
                <>
                  <div className="cloud-heading">
                    <h2>{ui(selected.name)}</h2>
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() => void run(() => openRevision(selected.id))}
                    >
                      {ui(selected.role === 'viewer' ? '查看最新修订' : '打开最新修订')}
                    </button>
                  </div>
                  <div className="cloud-tabs">
                    <button aria-pressed={panel === 'revisions'} onClick={() => setPanel('revisions')}>
                      <History size={15} />{ui(' 修订历史')}
                    </button>
                    {selected.role === 'owner' && (
                      <button
                        aria-pressed={panel === 'access'}
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await readAccess(selected.id)
                            setPanel('access')
                          })
                        }
                      >
                        <Users size={15} />{ui(' 成员与分享')}
                      </button>
                    )}
                  </div>
                  {panel === 'revisions' && (
                    <>
                      {conflict && <p className="cloud-conflict">{ui('冲突副本已保留 · 修订 ')}{conflict.seq}</p>}
                      {submissions.length > 0 && (
                        <ul className="cloud-rows" aria-label={ui('待提交云端修订')}>
                          {submissions.map((item) => (
                            <li key={item.id}>
                              <div>
                                <strong>{ui(item.label || (item.action === 'restore' ? '恢复历史修订' : '待提交修订'))}</strong>
                                <small>{formatDateTime(item.updated)}</small>
                              </div>
                              <button disabled={busy || selected.role === 'viewer'}
                                onClick={() => void run(() => retry(item))}>{ui('重试提交')}</button>
                              {item.action === 'revisions' && <button onClick={() =>
                                downloadBlob(new Blob([JSON.stringify(item.document)], { type: 'application/json' }),
                                  item.document.name + '.json')}>{ui('下载待提交工程')}</button>}
                            </li>
                          ))}
                        </ul>
                      )}
                      {drafts.length > 0 && (
                        <ul className="cloud-rows" aria-label={ui('本机工作副本')}>
                          {drafts.map((draft) => (
                            <li key={draft.id}>
                              <div>
                                <strong>{ui('本机工作副本')}</strong>
                                <small>{formatDateTime(draft.updated)}</small>
                              </div>
                              <button disabled={busy || selected.role === 'viewer'} onClick={() => void run(() => openDraft(draft))}>
                                {ui('恢复本机修改')}
                              </button>
                              <button onClick={() =>
                                downloadBlob(new Blob([JSON.stringify(draft.document)], { type: 'application/json' }),
                                  draft.document.name + '.json')}>{ui('下载本机副本')}</button>
                              <button
                                disabled={busy}
                                onClick={() =>
                                  void run(async () => {
                                    if (!window.confirm(ui('删除这份本机工作副本？'))) return
                                    await storeCloudDraft(draft, true)
                                    await readDetail(draft.project)
                                  })
                                }
                              >
                                {ui('删除副本')}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {merging && merge && (
                        <div className="cloud-comparison" aria-label={ui('合并预览')}>
                          <strong>
                            {ui('合并预览 · 修订 ')}{merging.local.revision.seq} → {merging.head.revision.seq}
                          </strong>
                          {merge.changed.length > 0 && (
                            <ul>
                              {merge.changed.map((change) => (
                                <li key={JSON.stringify(change.path)}>
                                  {mergePath(change.path, language)} · {previewValue(change.before)} →{' '}
                                  {previewValue(change.after)}
                                </li>
                              ))}
                            </ul>
                          )}
                          {merge.issues.map((issue) => (
                            <fieldset key={issue.id}>
                              <legend>{mergePath(issue.path, language)}</legend>
                              <button
                                disabled={busy}
                                onClick={() => choose({ ...choices, [issue.id]: 'local' })}
                              >
                                {ui('保留工作副本 · ')}{previewValue(issue.local)}
                              </button>
                              <button
                                disabled={busy}
                                onClick={() => choose({ ...choices, [issue.id]: 'remote' })}
                              >
                                {ui('保留最新 · ')}{previewValue(issue.remote)}
                              </button>
                            </fieldset>
                          ))}
                          {Object.keys(choices).length > 0 && (
                            <button disabled={busy} onClick={() => choose({})}>
                              {ui('重选冲突项')}
                            </button>
                          )}
                          {reviewed?.error && <p role="alert">{ui('合并预览 · ')}{ui(reviewed.error)}</p>}
                          <button
                            disabled={busy || !reviewed?.document}
                            onClick={() => void run(submitMerge)}
                          >
                            {ui('提交合并修订')}
                          </button>
                          <button disabled={busy} onClick={() => setMerging(undefined)}>
                            {ui('关闭预览')}
                          </button>
                        </div>
                      )}
                      {comparison && (
                        <div className="cloud-comparison">
                          <strong>
                            {ui('修订 ')}{comparison.from} → {comparison.to}
                          </strong>
                          {comparison.items.length ? (
                            <ul>
                              {comparison.items.map((item, i) => (
                                <li key={i}>{describeDifference(item, language)}</li>
                              ))}
                            </ul>
                          ) : (
                            <p>{ui('未发现工程内容变化。')}</p>
                          )}
                        </div>
                      )}
                      <ul className="cloud-rows">
                        {detail.revisions.map((r) => (
                          <li key={r.id}>
                            <div>
                              <strong>
                                {ui('修订 ')}{r.seq} · {ui(r.label)}
                              </strong>
                              <small>
                                {r.author} · {formatDateTime(r.created)}
                                {ui(r.id === selected.head ? ' · 最新' : '')}
                                {ui(r.kind === 'conflict'
                                  ? ' · 冲突副本'
                                  : r.kind === 'restore'
                                    ? ' · 由历史恢复'
                                    : '')}
                              </small>
                            </div>
                            <button
                              disabled={busy}
                              onClick={() => void run(() => openRevision(selected.id, r.id))}
                            >
                              {ui(selected.role === 'viewer' ? '查看' : '打开')}
                            </button>
                            {r.id !== selected.head && (
                              <button disabled={busy} onClick={() => void run(() => compare(r))}>
                                {ui('与最新比较')}
                              </button>
                            )}
                            {r.kind === 'conflict' &&
                              r.base &&
                              r.id !== selected.head &&
                              selected.role !== 'viewer' && (
                                <button disabled={busy} onClick={() => void run(() => previewMerge(r))}>
                                  {ui('预览合并')}
                                </button>
                              )}
                            {r.id !== selected.head && selected.role !== 'viewer' && (
                              <button disabled={busy} onClick={() => void run(() => restore(r))}>
                                {ui('恢复此修订')}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {panel === 'access' && (
                    <>
                      <form
                        className="cloud-member"
                        onSubmit={(e) => {
                          e.preventDefault()
                          void run(async () => {
                            await cloudApi(path + '/members', {
                              method: 'POST',
                              body: { username: member, role },
                            })
                            setMember('')
                            await readAccess(selected.id)
                          })
                        }}
                      >
                        <input
                          aria-label={ui('成员账号')}
                          placeholder={ui('已注册的账号')}
                          value={member}
                          required
                          onChange={(e) => setMember(e.target.value)}
                        />
                        <select
                          aria-label={ui('成员权限')}
                          value={role}
                          onChange={(e) => setRole(e.target.value === 'viewer' ? 'viewer' : 'editor')}
                        >
                          <option value="editor">{ui('可编辑')}</option>
                          <option value="viewer">{ui('只读')}</option>
                        </select>
                        <button className="primary" disabled={busy}>
                          {ui('设置权限')}
                        </button>
                      </form>
                      <ul className="cloud-rows">
                        {members.map((m) => (
                          <li key={m.username}>
                            <div>
                              <strong>{m.username}</strong>
                              <small>{ui(roleText[m.role])}</small>
                            </div>
                            <button
                              disabled={busy}
                              onClick={() =>
                                void run(async () => {
                                  await cloudApi(path + '/members/' + encodeURIComponent(m.username), {
                                    method: 'DELETE',
                                  })
                                  await readAccess(selected.id)
                                })
                              }
                            >
                              {ui('移除成员')}
                            </button>
                          </li>
                        ))}
                      </ul>
                      <div className="cloud-heading">
                        <h2>{ui('只读分享')}</h2>
                        <button
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              const share = await cloudApi<{ token: string }>(path + '/shares', {
                                method: 'POST',
                                body: {},
                              })
                              const link = new URL(location.pathname, location.origin)
                              link.searchParams.set('lang', currentLanguage())
                              link.hash = 'share=' + share.token
                              setShareLink(link.href)
                              await readAccess(selected.id)
                            })
                          }
                        >
                          {ui('分享最新修订')}
                        </button>
                      </div>
                      <p>{ui('链接固定指向创建时的修订。持有链接的人可查看并下载该修订。')}</p>
                      {shareLink && (
                        <div className="cloud-link">
                          <input
                            aria-label={ui('只读分享链接')}
                            readOnly
                            value={shareLink}
                            onFocus={(e) => e.currentTarget.select()}
                          />
                          <button
                            title={ui('复制分享链接')}
                            onClick={() =>
                              void run(async () => {
                                if (!navigator.clipboard) throw Error('请选中链接后手动复制')
                                await navigator.clipboard.writeText(shareLink)
                                setNotice('分享链接已复制')
                              })
                            }
                          >
                            <Copy size={15} />
                          </button>
                        </div>
                      )}
                      <ul className="cloud-rows">
                        {shares.map((s) => (
                          <li key={s.id}>
                            <div>
                              <strong>{ui('修订 ')}{s.seq}</strong>
                              <small>{formatDateTime(s.created)}</small>
                            </div>
                            <button
                              disabled={busy}
                              onClick={() =>
                                void run(async () => {
                                  await cloudApi(path + '/shares/' + s.id, { method: 'DELETE' })
                                  setShareLink('')
                                  await readAccess(selected.id)
                                })
                              }
                            >
                              {ui('撤销链接')}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
