import type { Part } from './project'
import type { Assembly } from './assembly'

export type CloudUser = { id: string; username: string }
export type CloudRole = 'owner' | 'editor' | 'viewer'
export type CloudProject = {
  id: string
  name: string
  owner: string
  role: CloudRole
  head: string
  updated: number
  documentKind: 'part' | 'assembly'
  actor?: string
}
export type CloudRevision = {
  id: string
  seq: number
  base: string | null
  restoredFrom: string | null
  kind: 'save' | 'restore' | 'conflict'
  label: string
  author: string
  created: number
}
export type CloudTarget = { project: CloudProject; revision: CloudRevision }
export type CloudDocument = Part | Assembly
export type CloudPartSnapshot = CloudTarget & { part: Part }
export type CloudAssemblySnapshot = CloudTarget & { assembly: Assembly }
export type CloudSnapshot = (CloudPartSnapshot | CloudAssemblySnapshot) & { draft?: CloudDraft }
export type CloudDraft = {
  id: string
  project: string
  actor: string
  base: string
  updated: number
  document: CloudDocument
  stamp?: string
}
export type CloudSubmissionData = { project: string; actor: string; base: string; label: string } & (
  { action: 'revisions'; document: CloudDocument } | { action: 'restore'; revision: string }
)
export type CloudSubmission = CloudSubmissionData & { id: string; key: string; updated: number }
export type CloudWrite = CloudTarget & { conflict?: boolean }
export type CloudMember = { username: string; role: 'editor' | 'viewer' }
export type CloudShare = { id: string; seq: number; created: number }
export const isAssembly = (doc: CloudDocument): doc is Assembly =>
  'kind' in doc && doc.kind === 'solid-assembly'
export const cloudDocument = (snapshot: CloudSnapshot) =>
  'assembly' in snapshot ? snapshot.assembly : snapshot.part
export const cloudPayload = (doc: CloudDocument) => (isAssembly(doc) ? { assembly: doc } : { part: doc })

export class CloudError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export async function cloudApi<T>(
  path: string,
  options: { method?: 'POST' | 'DELETE'; body?: unknown; share?: string; signal?: AbortSignal } = {},
): Promise<T> {
  const headers = new Headers({ Accept: 'application/json' })
  if (options.method) headers.set('X-Solid-Client', 'workspace')
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  if (options.share) headers.set('Authorization', 'Bearer ' + options.share)
  const response = await fetch('/api/cloud' + path, {
    method: options.method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    credentials: options.share ? 'omit' : 'same-origin',
    cache: 'no-store',
    signal: options.signal,
  })
  const content = response.headers.get('Content-Type') ?? ''
  if (!content.includes('application/json')) throw new CloudError('在线工程服务未启用', response.status)
  const result = await response.json()
  if (!response.ok && !(response.status === 409 && result.conflict))
    throw new CloudError(result.error ?? '在线工程请求失败，请重试', response.status)
  return result as T
}

export const cloudProjectPath = (id: string) => '/projects/' + id
export const cloudRevisionPath = (id: string, revision = 'head') =>
  cloudProjectPath(id) + '/revisions/' + revision
