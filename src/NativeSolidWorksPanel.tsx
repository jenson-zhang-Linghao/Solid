import { currentLanguage, formatMessage, ui } from './i18n'
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import {
  Boxes,
  ChevronDown,
  ChevronRight,
  Download,
  FileBox,
  FileText,
  FolderOpen,
  LoaderCircle,
} from 'lucide-react'
import { StepViewer } from './StepViewer'
import { downloadBlob } from './drawingPdf'
import { fromBase64, toBase64 } from './imported'
import { editableNativeAssembly, nativeAssemblySelection, type NativeAssembly } from './nativeAssembly'
import type { Assembly } from './assembly'
import type { Shape } from './model'
import { newPart, type Part } from './project'
import {
  nativeLimits,
  nativePackageName,
  nativeType,
  readNativeDocument,
  type NativeComponent,
  type NativeDefinition,
  type NativeDocument,
} from './nativeSolidWorks'
import './nativeSolidWorks.css'

const endpoint = '/api/native-solidworks'
const publicDemo = import.meta.env.MODE === 'demo'
const componentStates = { resolved: '已解析', hidden: '隐藏', suppressed: '已压缩', missing: '缺失引用' }
const fileTypes = { sldprt: '零件', sldasm: '装配体', slddrw: '工程图' }
const acceptNative = '.sldprt,.sldasm,.slddrw'
const format = (n: number) => n.toLocaleString(currentLanguage(), { maximumFractionDigits: 4 })
const stem = (file: string) => file.replace(/\.(sldprt|sldasm|slddrw)$/i, '')
const detail = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)
const emptyPart = newPart()
const emptyShape: Shape = {
  pos: new Float32Array(),
  index: new Uint32Array(),
  ids: new Int32Array(),
  volume: 0,
  area: 0,
  solids: 0,
}
async function openPackage(file: File) {
  if (!file.size || file.size > nativeLimits.package) throw Error('请选择 50 MB 以内的交换包。')
  try {
    return readNativeDocument(JSON.parse(await file.text()))
  } catch (error) {
    if (error instanceof SyntaxError) throw Error('交换包不是有效的 JSON 文件。')
    throw error
  }
}

function FilePicker({
  label,
  accessibleName = label,
  selection,
  ...input
}: Pick<ComponentProps<'input'>, 'accept' | 'disabled' | 'multiple' | 'onChange'> & {
  label: string
  accessibleName?: string
  selection?: string
}) {
  return (
    <label className="native-picker">
      <span>{ui(label)}</span>
      <span className="native-picker-control">
        <span>{ui(input.multiple ? '选择多个文件' : '选择文件')}</span>
        {selection && <span className="native-filename">{selection}</span>}
        <input {...input} type="file" aria-label={ui(accessibleName)} />
      </span>
    </label>
  )
}

export function NativeSolidWorksPanel({
  initial,
  onImport,
  onAssembly,
  close,
}: {
  initial?: File
  onImport: (p: Part) => void
  onAssembly: (doc: Assembly, notice: string) => void
  close: () => void
}) {
  const [root, setRoot] = useState<File | undefined>(() =>
    initial && nativeType(initial.name) ? initial : undefined,
  )
  const [dependencies, setDependencies] = useState<File[]>([])
  const [available, setAvailable] = useState<boolean | undefined>(publicDemo ? false : undefined)
  const [document, setDocument] = useState<NativeDocument>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    const status = new AbortController()
    if (!publicDemo) {
      fetch(endpoint, { signal: status.signal })
        .then(async (response) => {
          setAvailable(response.ok && (await response.json()).available === true)
        })
        .catch(() => {
          if (!status.signal.aborted) setAvailable(false)
        })
    }
    let closed = false
    if (initial && nativePackageName(initial.name)) {
      setBusy(true)
      openPackage(initial)
        .then((value) => {
          if (!closed) setDocument(value)
        })
        .catch((e) => {
          if (!closed) setError(detail(e, '无法读取交换包。'))
        })
        .finally(() => {
          if (!closed) setBusy(false)
        })
    }
    return () => {
      closed = true
      status.abort()
      active.current?.abort()
    }
  }, [initial])
  async function convert() {
    if (!root || !available || busy) return
    const files = [root, ...dependencies]
    if (
      files.length > nativeLimits.files ||
      files.reduce((bytes, file) => bytes + file.size, 0) > nativeLimits.input
    ) {
      setError('主文件与依赖合计最多 256 个文件、160 MB。')
      return
    }
    if (files.some((file) => !nativeType(file.name) || !file.size)) {
      setError('请选择有效的 SLDPRT、SLDASM 或 SLDDRW 文件。')
      return
    }
    if (new Set(files.map((file) => file.name.normalize('NFC').toLowerCase())).size !== files.length) {
      setError('主文件和依赖文件名须唯一。请先在 SolidWorks 中使用 Pack and Go。')
      return
    }
    const form = new FormData()
    form.append('root', root.name)
    for (const file of files) form.append('files', file)
    const controller = new AbortController()
    active.current = controller
    setError('')
    setBusy(true)
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'X-Solid-Client': 'workspace' },
        body: form,
        signal: controller.signal,
      })
      const result = await response.json().catch(() => {
        throw Error('桌面桥接器返回了无效的交换包。')
      })
      if (!response.ok) throw Error(result.error || '桌面桥接转换失败。')
      const next = readNativeDocument(result)
      if (next.source.file !== root.name) throw Error('桌面桥接器返回了其他文件的结果。')
      setDocument(next)
    } catch (e) {
      if (!controller.signal.aborted) setError(detail(e, '桌面桥接转换失败。'))
    } finally {
      if (!controller.signal.aborted) setBusy(false)
      if (active.current === controller) active.current = undefined
    }
  }
  if (document)
    return (
      <ImportedNative
        key={document.source.file}
        document={document}
        close={close}
        another={() => {
          setDocument(undefined)
          setRoot(undefined)
          setDependencies([])
          setError('')
        }}
        onImport={onImport}
        onAssembly={onAssembly}
      />
    )
  return (
    <div className="native-start">
      <section>
        <h3>
          <FolderOpen />
          {ui('原生文件')}
        </h3>
        <p>
          {ui(available === undefined
            ? '正在检测本机桌面桥接器…'
            : available
              ? '本机 Windows 桥接器已启用。装配或工程图可同时选择所需的引用零件。'
              : '本机桌面桥接器未启用。可在安装了 SolidWorks 的 Windows 电脑生成交换包，再在此打开。')}
        </p>
        <FilePicker
          label="主文件"
          accessibleName="SolidWorks 主文件"
          selection={root?.name}
          accept={acceptNative}
          disabled={busy}
          onChange={(e) => {
            setRoot(e.target.files?.[0])
            setDependencies([])
            setError('')
          }}
        />
        {root && nativeType(root.name) !== 'sldprt' && (
          <FilePicker
            label="依赖零件与子装配"
            accessibleName="SolidWorks 依赖"
            selection={dependencies.length ? formatMessage('已选择 {0} 个文件', dependencies.length) : undefined}
            multiple
            accept=".sldprt,.sldasm"
            disabled={busy}
            onChange={(e) => {
              setDependencies(Array.from(e.target.files ?? []))
              setError('')
            }}
          />
        )}
        <button className="primary" disabled={!available || !root || busy} onClick={convert}>
          {busy ? <LoaderCircle className="native-spin" size={17} /> : <FileBox size={17} />}
          {ui(busy ? '正在读取…' : '导入原生文件')}
        </button>
      </section>
      <section>
        <h3>
          <FileBox />
          {ui('SolidWorks 交换包')}
        </h3>
        <p>{ui('打开从本机桥接器保存的交换包。几何、装配层级和图纸均在浏览器中读取。')}</p>
        <FilePicker
          label="交换包"
          accessibleName="SolidWorks 交换包"
          accept=".solidworks.json,.json"
          disabled={busy}
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!file) return
            setError('')
            setBusy(true)
            try {
              setDocument(await openPackage(file))
            } catch (error) {
              setError(detail(error, '无法读取交换包。'))
            } finally {
              setBusy(false)
            }
          }}
        />
      </section>
      {error && (
        <p className="native-error" role="alert">
          {ui(error)}
        </p>
      )}
    </div>
  )
}

function ImportedNative({
  document,
  onImport,
  onAssembly,
  another,
  close,
}: {
  document: NativeDocument
  onImport: (p: Part) => void
  onAssembly: (doc: Assembly, notice: string) => void
  another: () => void
  close: () => void
}) {
  const { source, type, warnings } = document
  const [definitions, setDefinitions] = useState<NativeDefinition[]>(() =>
    document.type === 'sldasm' ? (document.definitions ?? []) : [],
  )
  const stepFile = useMemo(
    () =>
      'step' in document && document.step
        ? new File([fromBase64(document.step)], stem(source.file) + '.step', { type: 'model/step' })
        : undefined,
    [document, source.file],
  )
  return (
    <div className="native-document">
      <header className="native-header">
        <div>
          <strong>
            <span>{ui(fileTypes[type])}</span>
            {source.file}
          </strong>
          {(source.configuration || source.version) && (
            <small>
              {[
                source.configuration && formatMessage('配置 {0}', source.configuration),
                source.version && 'SolidWorks ' + source.version,
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          )}
        </div>
        <div className="native-actions">
          <button onClick={another}>
            <FolderOpen size={16} />
            {ui('另选文件')}
          </button>
          {stepFile && (
            <button onClick={() => downloadBlob(stepFile, stepFile.name)}>
              <Download size={16} />
              {ui('下载精确 STEP')}
            </button>
          )}
          <button
            className="primary"
            onClick={() =>
              downloadBlob(
                new Blob(
                  [
                    JSON.stringify(
                      type === 'sldasm' && definitions.length ? { ...document, definitions } : document,
                    ),
                  ],
                  { type: 'application/json' },
                ),
                stem(source.file) + '.solidworks.json',
              )
            }
          >
            <Download size={16} />
            {ui('保存交换包')}
          </button>
        </div>
      </header>
      {!!warnings.length && (
        <div className="native-warnings" role="status">
          {warnings.map((warning, i) => (
            <p key={i}>{ui(warning)}</p>
          ))}
        </div>
      )}
      {type === 'sldasm' && (
        <EditableAssembly
          document={document}
          definitions={definitions}
          setDefinitions={setDefinitions}
          onAssembly={onAssembly}
        />
      )}
      {type === 'slddrw' ? (
        <NativeDrawing document={document} />
      ) : (
        <div className={type === 'sldasm' ? 'native-assembly' : 'native-part'}>
          {type === 'sldasm' && <ComponentTree components={document.components} />}
          <div className="native-geometry">
            {stepFile ? (
              <StepViewer
                file={stepFile}
                part={emptyPart}
                shape={emptyShape}
                allowOpen
                previewOnly={type === 'sldasm'}
                embedded
                close={close}
                onImport={(p) => onImport({ ...p, name: p.name.slice(0, 120), nativeSource: source })}
              />
            ) : (
              <p className="native-empty">{ui('此交换包包含装配层级。可在补齐缺失引用后重新导出几何。')}</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
function EditableAssembly({
  document,
  definitions,
  setDefinitions,
  onAssembly,
}: {
  document: NativeAssembly
  definitions: NativeDefinition[]
  setDefinitions: (definitions: NativeDefinition[]) => void
  onAssembly: (doc: Assembly, notice: string) => void
}) {
  const plan = useMemo(() => nativeAssemblySelection(document, definitions), [document, definitions])
  const [selected, select] = useState(0)
  const [repeat, setRepeat] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const target = plan.gaps.find((node) => node.id === selected) ?? plan.gaps[0]
  const peers =
    target?.file &&
    plan.gaps.filter((node) => node.file === target.file && node.configuration === target.configuration)
  const paths = useMemo(() => {
    const result = new Map<number, string>()
    for (const node of document.components)
      result.set(node.id, [result.get(node.parent), node.name].filter(Boolean).join(' / '))
    return result
  }, [document])
  useEffect(() => () => controller.current?.abort(), [])
  async function bind(file: File) {
    if (!target) return
    setError('')
    setBusy(true)
    try {
      if (!/\.ste?p$/i.test(file.name) || !file.size || file.size > nativeLimits.step)
        throw Error('请选择 20 MB 以内的单个组件 STEP')
      const instances = (repeat && peers ? peers : [target]).map((node) => node.id)
      const next = [...definitions, { instances, step: toBase64(new Uint8Array(await file.arrayBuffer())) }]
      const packageData = { ...document, definitions: next }
      if (new Blob([JSON.stringify(packageData)]).size > nativeLimits.package)
        throw Error('补齐后的交换包超过 50 MB')
      readNativeDocument(packageData)
      setDefinitions(next)
      setStatus('已绑定 ' + instances.length + ' 个实例')
    } catch (e) {
      setError(detail(e, '无法读取组件 STEP'))
    } finally {
      setBusy(false)
    }
  }
  async function convert() {
    const task = new AbortController()
    controller.current = task
    setBusy(true)
    setError('')
    try {
      const { assembly, notice } = await editableNativeAssembly(document, definitions, task.signal, setStatus)
      if (!task.signal.aborted) onAssembly(assembly, notice)
    } catch (e) {
      if (!task.signal.aborted) setError(detail(e, '无法转入可编辑装配'))
    } finally {
      if (!task.signal.aborted) {
        setStatus('')
        setBusy(false)
      }
    }
  }
  return (
    <details className="native-editable">
      <summary>
        {ui('可编辑装配 · ')}{plan.parts.length - plan.gaps.length} / {plan.parts.length}{ui(' 个实例已绑定 STEP')}
      </summary>
      {target && (
        <>
          <p>{ui('选择当前配置在组件自身坐标系导出的 STEP。')}</p>
          <div className="native-actions">
            <label>
              {ui('待绑定实例')}
              <select
                value={target.id}
                onChange={(e) => {
                  select(Number(e.target.value))
                  setRepeat(false)
                }}
                disabled={busy}
              >
                {plan.gaps.map((node) => (
                  <option key={node.id} value={node.id}>
                    {paths.get(node.id)}
                    {node.configuration && ' · ' + node.configuration}
                  </option>
                ))}
              </select>
            </label>
            <FilePicker
              label="组件 STEP"
              accept=".step,.stp"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void bind(file)
              }}
            />
          </div>
          {peers && peers.length > 1 && (
            <label className="native-repeat">
              <input
                type="checkbox"
                checked={repeat}
                disabled={busy}
                onChange={(e) => setRepeat(e.target.checked)}
              />
              {ui('同时绑定文件名与配置相同的 ')}{peers.length}{ui(' 个实例')}
            </label>
          )}
        </>
      )}
      <div className="native-actions">
        <button
          className="primary"
          disabled={busy || !!plan.gaps.length || !plan.parts.length}
          onClick={convert}
        >
          <Boxes size={16} />
          {ui('转入可编辑装配')}
        </button>
        {definitions.length > 0 && (
          <button
            disabled={busy}
            onClick={() => {
              setDefinitions(definitions.slice(0, -1))
              setError('')
              setStatus('')
            }}
          >
            {ui('撤销最后一项 STEP 绑定')}
          </button>
        )}
      </div>
      {status && <p role="status">{ui(status)}</p>}
      {error && (
        <p className="native-error" role="alert">
          {ui(error)}
        </p>
      )}
    </details>
  )
}
function ComponentTree({ components }: { components: NativeComponent[] }) {
  const [selected, select] = useState(0)
  const [expanded, expand] = useState<number[]>([])
  const children = useMemo(() => {
    const result = new Map<number, NativeComponent[]>()
    for (const node of components) {
      const group = result.get(node.parent) ?? []
      group.push(node)
      result.set(node.parent, group)
    }
    return result
  }, [components])
  const current = components.find((node) => node.id === selected)
  function branch(parent: number) {
    return (
      <ul>
        {children.get(parent)?.map((node) => {
          const nested = children.has(node.id)
          const open = expanded.includes(node.id)
          return (
            <li key={node.id}>
              <div className="native-node">
                {nested ? (
                  <button
                    aria-label={formatMessage(open ? '折叠 {0}' : '展开 {0}', node.name)}
                    aria-expanded={open}
                    onClick={() =>
                      expand((old) => (open ? old.filter((id) => id !== node.id) : [...old, node.id]))
                    }
                  >
                    {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                ) : (
                  <span className="native-node-indent" />
                )}
                <button title={node.name} aria-pressed={selected === node.id} onClick={() => select(node.id)}>
                  {node.kind === 'assembly' ? <Boxes size={15} /> : <FileBox size={15} />}
                  <span>{node.name}</span>
                  {node.state !== 'resolved' && <small>{ui(componentStates[node.state])}</small>}
                </button>
              </div>
              {open && branch(node.id)}
            </li>
          )
        })}
      </ul>
    )
  }
  return (
    <aside className="native-sidebar">
      <h3>
        <Boxes size={17} />
        {ui('装配层级 ')}<small>{components.length}{ui(' 个组件')}</small>
      </h3>
      <nav className="native-tree" aria-label={ui('SolidWorks 装配层级')}>
        {branch(0)}
      </nav>
      {current && (
        <dl className="native-details">
          <dt>{ui('文件')}</dt>
          <dd>{current.file || ui('嵌入组件')}</dd>
          <dt>{ui('配置')}</dt>
          <dd>{current.configuration || '—'}</dd>
          <dt>{ui('状态')}</dt>
          <dd>{ui(componentStates[current.state])}</dd>
          {current.transform && (
            <>
              <dt>{ui('根装配坐标')}</dt>
              <dd>{current.transform.slice(9, 12).map(format).join(' / ')} mm</dd>
            </>
          )}
        </dl>
      )}
    </aside>
  )
}
function NativeDrawing({ document }: { document: Extract<NativeDocument, { type: 'slddrw' }> }) {
  const [page, setPage] = useState(0)
  const [pdf, setPdf] = useState('')
  const sheet = document.sheets[page]
  const name = stem(document.source.file) + '.pdf'
  const blob = useMemo(
    () => new Blob([fromBase64(document.pdf)], { type: 'application/pdf' }),
    [document.pdf],
  )
  useEffect(() => {
    const url = URL.createObjectURL(blob)
    setPdf(url)
    return () => URL.revokeObjectURL(url)
  }, [blob])
  return (
    <div className="native-drawing">
      <aside className="native-sidebar">
        <h3>
          <FileText size={17} />
          {ui('图纸 ')}<small>{document.sheets.length}{ui(' 张')}</small>
        </h3>
        <div className="native-sheets" role="group" aria-label={ui('工程图图纸')}>
          {document.sheets.map((s, i) => (
            <button key={s.name} aria-pressed={i === page} onClick={() => setPage(i)}>
              <FileText size={15} />
              {s.name}
            </button>
          ))}
        </div>
        <dl className="native-details">
          <dt>{ui('纸张')}</dt>
          <dd>
            {format(sheet.width)} × {format(sheet.height)} mm
          </dd>
          <dt>{ui('比例')}</dt>
          <dd>{sheet.scale.map(format).join('∶')}</dd>
        </dl>
        <DimensionText dimensions={sheet.dimensions} />
        {sheet.views.length > 0 && (
          <ul className="native-views" aria-label={ui('当前图纸视图')}>
            {sheet.views.map((view, i) => (
              <li key={i}>
                <strong>{view.name}</strong>
                <span>
                  {[view.model, view.configuration, formatMessage('比例 {0}', format(view.scale))].filter(Boolean).join(' · ')}
                </span>
                <DimensionText dimensions={view.dimensions} />
              </li>
            ))}
          </ul>
        )}
      </aside>
      <section className="native-pdf">
        <div className="native-actions">
          {pdf && (
            <a href={pdf + '#page=' + (page + 1)} target="_blank" rel="noopener noreferrer">
              {ui('在新标签打开 PDF')}
            </a>
          )}
          <button onClick={() => downloadBlob(blob, name)}>
            <Download size={16} />
            {ui('下载工程图 PDF')}
          </button>
        </div>
        {pdf && <iframe title={ui('SolidWorks 工程图 PDF')} src={pdf + '#page=' + (page + 1)} />}
      </section>
    </div>
  )
}

function DimensionText({ dimensions }: { dimensions?: string[][] }) {
  const [open, show] = useState(false)
  if (!dimensions?.length) return null
  return (
    <details className="native-dimensions" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>{formatMessage('尺寸文字（{0}）', dimensions.length)}</summary>
      {open && (
        <ul aria-label={ui('原尺寸文字')}>
          {dimensions.map(
            ([value, upper, lower, other, otherUpper, otherLower, prefix, suffix, top, bottom], i) => (
              <li key={i}>
                {[prefix, value, upper, lower, suffix, other, otherUpper, otherLower, top, bottom]
                  .filter(Boolean)
                  .join(' ')}
              </li>
            ),
          )}
        </ul>
      )}
    </details>
  )
}
