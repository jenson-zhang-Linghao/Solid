import type { Label, SheetScene } from './drawingScene'

const pt = 72 / 25.4
const f = (n: number) => String(+n.toFixed(5))
const hex = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

function labelMask(label: Label) {
  const resolution = 16
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw Error('浏览器无法绘制 PDF 字体')
  const font = `${label.size * resolution}px Arial, "PingFang SC", "Microsoft YaHei", sans-serif`
  ctx.font = font
  const metrics = ctx.measureText(label.value)
  const ascent = Math.ceil(Math.max(metrics.actualBoundingBoxAscent, label.size * resolution * 0.8)) + 2
  const descent = Math.ceil(Math.max(metrics.actualBoundingBoxDescent, 0)) + 2
  canvas.width = Math.max(1, Math.ceil(metrics.width + 4))
  canvas.height = ascent + descent
  ctx.font = font
  ctx.fillText(label.value, 2, ascent)
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const bytes: string[] = []
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x += 8) {
      let byte = 0
      for (let i = 0; i < 8 && x + i < canvas.width; i++)
        if (data[(y * canvas.width + x + i) * 4 + 3] > 100) byte |= 128 >> i
      bytes.push(hex[byte])
    }
  }
  return { width: canvas.width, height: canvas.height, resolution, descent, data: bytes.join('') + '>' }
}

function drawingPage(scene: SheetScene, page: number, font: number) {
  const stream = (dictionary: string, body: string) =>
    `<< ${dictionary} /Length ${body.length} >>\nstream\n${body}\nendstream`
  const commands = ['1 J 1 j 0 G 0 g']
  const images: string[] = []
  for (const stroke of scene.strokes) {
    if (stroke.points.length < 2) continue
    commands.push(`${f(stroke.width * pt)} w [${stroke.dash?.map((v) => f(v * pt)).join(' ') ?? ''}] 0 d`)
    stroke.points.forEach(([x, y], i) =>
      commands.push(`${f(x * pt)} ${f((scene.height - y) * pt)} ${i ? 'l' : 'm'}`),
    )
    commands.push('S')
  }
  for (const label of scene.labels) {
    const {
      at: [x, y],
      value,
      size,
    } = label
    if (!value) continue
    if (/^[\x20-\x7e\u00b0\u00b1\u00b7\u00d8]+$/.test(value)) {
      const code = [...value].map((ch) => hex[ch.charCodeAt(0)]).join('')
      commands.push(`BT /F1 ${f(size * pt)} Tf ${f(x * pt)} ${f((scene.height - y) * pt)} Td <${code}> Tj ET`)
    } else {
      const mask = labelMask(label)
      const { width, height, resolution, descent, data } = mask
      const name = 'T' + images.length
      images.push(
        stream(
          `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ImageMask true /BitsPerComponent 1 /Decode [1 0] /Filter /ASCIIHexDecode`,
          data,
        ),
      )
      commands.push(
        `q ${f((width * pt) / resolution)} 0 0 ${f((height * pt) / resolution)} ${f((x - 2 / resolution) * pt)} ${f((scene.height - y - descent / resolution) * pt)} cm /${name} Do Q`,
      )
    }
  }
  const xObjects = images.map((_, i) => `/T${i} ${page + 2 + i} 0 R`).join(' ')
  const box = `[0 0 ${f(scene.width * pt)} ${f(scene.height * pt)}]`
  return [
    `<< /Type /Page /Parent 2 0 R /MediaBox ${box} /CropBox ${box} /Resources << /Font << /F1 ${font} 0 R >> /XObject << ${xObjects} >> >> /Contents ${page + 1} 0 R >>`,
    stream('', commands.join('\n')),
    ...images,
  ]
}

export function drawingPdf(input: SheetScene | SheetScene[]) {
  const scenes = Array.isArray(input) ? input : [input]
  if (!scenes.length) throw Error('请选择要导出的图纸')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ]
  const kids: string[] = []
  for (const scene of scenes) {
    const page = objects.length + 1
    kids.push(page + ' 0 R')
    objects.push(...drawingPage(scene, page, 3))
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`
  let pdf = '%PDF-1.7\n'
  const offsets = objects.map((object, i) => {
    const offset = pdf.length
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const start = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
  return new Blob([pdf], { type: 'application/pdf' })
}

export function downloadBlob(file: Blob, filename: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
