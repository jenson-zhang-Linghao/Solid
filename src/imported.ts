// The original STEP bytes are the precision source. The indexed mesh lets the
// interactive kernel reconstruct the same base synchronously, including offline.
export type StepBody = {
  source: string
  vertices: string
  triangles: string
  volume: number
  faces: number
  checksum: string
}
export function toBase64(bytes: Uint8Array) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 24576)
    text += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)))
  return text
}
export function fromBase64(text: string) {
  const raw = atob(text),
    bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}
// Detect accidental changes to either part of the embedded data.
function checksum(body: Omit<StepBody, 'checksum'>) {
  let code = 2166136261
  for (const data of [body.source, body.vertices, body.triangles, String(body.volume), String(body.faces)]) {
    for (let i = 0; i < data.length; i++) code = Math.imul(code ^ data.charCodeAt(i), 16777619)
    code = Math.imul(code ^ 255, 16777619)
  }
  return (code >>> 0).toString(16)
}
export function packStep(
  file: ArrayBuffer,
  points: Float32Array,
  indices: Uint32Array,
  volume: number,
  faces: number,
): StepBody {
  const raw = {
    source: toBase64(new Uint8Array(file)),
    vertices: toBase64(new Uint8Array(points.buffer, points.byteOffset, points.byteLength)),
    triangles: toBase64(new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength)),
    volume,
    faces,
  }
  return { ...raw, checksum: checksum(raw) }
}
// The strings and scalar metadata are immutable. Check the entire payload once
// per loaded body, including on each fresh transfer to a geometry worker.
const verified = new WeakSet<StepBody>()
export function validateBody(body: StepBody) {
  if (verified.has(body)) return
  if (
    !body ||
    typeof body.source !== 'string' ||
    body.source.length < 16 ||
    body.source.length > 27962028 ||
    typeof body.vertices !== 'string' ||
    !body.vertices.length ||
    body.vertices.length > 9600000 ||
    body.vertices.length % 16 ||
    typeof body.triangles !== 'string' ||
    !body.triangles.length ||
    body.triangles.length > 3200000 ||
    body.triangles.length % 16 ||
    !Number.isFinite(body.volume) ||
    body.volume <= 0 ||
    !Number.isInteger(body.faces) ||
    body.faces < 1 ||
    body.faces > 5000 ||
    body.checksum !== checksum(body)
  )
    throw Error('STEP 基体数据不完整或已损坏')
  verified.add(Object.freeze(body))
}
export function unmesh(body: StepBody) {
  const vertProperties = new Float32Array(fromBase64(body.vertices).buffer)
  const triVerts = new Uint32Array(fromBase64(body.triangles).buffer)
  if (!vertProperties.every(Number.isFinite) || triVerts.some((i) => i >= vertProperties.length / 3))
    throw Error('STEP 基体网格无效')
  return { numProp: 3, vertProperties, triVerts }
}
