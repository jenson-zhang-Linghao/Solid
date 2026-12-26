import { previewError } from './projection'
import type { StepBody } from './imported'
import { build, type Shape, type SectionCut } from './model'
import type { Part, ProjectionFailure } from './project'

export type Job = { id: number; part: Part; section: boolean; sectionCut?: SectionCut; baseline?: Part }
export type WorkerJob = Job & { reuseBase?: string }
export type Reply =
  | { id: number; mesh: Shape; original?: number }
  | { id: number; error: string; repairId?: number; repairReference?: ProjectionFailure['reference'] }

// At most one running request and one replacement. Never publish a stale result.
export class Preview {
  private worker?: Worker
  private sentBase?: StepBody
  private serial = 0
  private running?: Job
  private queued?: Job
  private callback?: (reply: Reply) => void
  constructor(
    create = () => new Worker(new URL('./geometry.worker.ts', import.meta.url), { type: 'module' }),
  ) {
    try {
      this.worker = create()
      this.worker.onmessage = (e) => this.receive(e.data)
      this.worker.onerror = (e) => {
        e.preventDefault()
        this.worker?.terminate()
        this.worker = undefined
        const latest = this.queued ?? this.running
        this.queued = undefined
        if (latest) this.send(latest)
      }
    } catch {
      /* Restricted environments can use the already loaded local kernel. */
    }
  }
  request(input: Omit<Job, 'id'>, fn: (reply: Reply) => void) {
    const job = { ...input, id: ++this.serial }
    this.callback = fn
    if (this.running) this.queued = job
    else this.send(job)
  }
  cancel() {
    this.serial++
    this.queued = undefined
    this.callback = undefined
  }
  dispose() {
    this.cancel()
    this.worker?.terminate()
    this.running = undefined
  }
  private send(job: Job) {
    this.running = job
    if (this.worker) {
      // Only one request is in flight at a time. Reuse a verified, immutable
      // import across dimension edits instead of copying its source on each key.
      const base = job.part.features[0]?.imported
      const withoutMesh = (part: Part) =>
        part.meshCopy === undefined ? part : { ...part, meshCopy: undefined }
      let message: WorkerJob = {
        ...job,
        part: withoutMesh(job.part),
        baseline: job.baseline && withoutMesh(job.baseline),
      }
      if (base && base === this.sentBase && Object.isFrozen(base)) {
        const omit = (part: Part) => ({
          ...part,
          features: part.features.map((f) => (f.imported === base ? { ...f, imported: undefined } : f)),
        })
        message = {
          ...message,
          part: omit(message.part),
          baseline: message.baseline && omit(message.baseline),
          reuseBase: base.checksum,
        }
      }
      this.worker.postMessage(message)
      this.sentBase = base
      return
    }
    queueMicrotask(() => {
      if (this.running !== job) return
      try {
        this.receive({
          id: job.id,
          mesh: build(job.part, job.section, job.sectionCut),
          original: job.baseline ? build(job.baseline).volume : undefined,
        })
      } catch (e) {
        this.receive(previewError(job.id, e))
      }
    })
  }
  private receive(reply: Reply) {
    if (reply.id !== this.running?.id) return
    this.running = undefined
    if (this.queued) {
      const next = this.queued
      this.queued = undefined
      this.send(next)
    } else if (reply.id === this.serial) this.callback?.(reply)
  }
}
