import { readFile } from 'node:fs/promises'

export const originalStep = await readFile(new URL('../examples/adapter.step', import.meta.url))
export function examplePdf() {
  const content = (message) => 'BT /F1 18 Tf 35 600 Td (' + message + ') Tj ET\n'
  const stream = (message) =>
    '<< /Length ' + content(message).length + ' >>\nstream\n' + content(message) + 'endstream'
  const page = (media, source) =>
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
    media +
    '] /Resources << /Font << /F1 5 0 R >> >> /Contents ' +
    source +
    ' 0 R >>'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    page('842 595', 6),
    page('1191 842', 7),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream('Front view - 22 mm'),
    stream('Section A-A'),
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = ['0000000000 65535 f \n']
  for (const [i, object] of objects.entries()) {
    offsets.push(String(pdf.length).padStart(10, '0') + ' 00000 n \n')
    pdf += i + 1 + ' 0 obj\n' + object + '\nendobj\n'
  }
  const index = pdf.length
  return Buffer.from(
    pdf +
      'xref\n0 ' +
      offsets.length +
      '\n' +
      offsets.join('') +
      'trailer\n<< /Size ' +
      offsets.length +
      ' /Root 1 0 R >>\nstartxref\n' +
      index +
      '\n%%EOF\n',
  )
}

export function fixture(name) {
  const type = name.toLowerCase().split('.').at(-1)
  const source = { file: name, configuration: type === 'slddrw' ? '' : '默认', version: 'fixture' }
  const base = { format: 'solid-native-solidworks', schemaVersion: 1, type, source }
  if (type === 'sldprt') return { ...base, warnings: [], step: originalStep.toString('base64') }
  if (type === 'sldasm')
    return {
      ...base,
      warnings: ['有 1 个装配引用不可用。层级已保留。'],
      step: originalStep.toString('base64'),
      components: [
        {
          id: 1,
          parent: 0,
          kind: 'assembly',
          file: '连接座.sldasm',
          name: '连接座-1',
          configuration: '默认',
          state: 'resolved',
        },
        {
          id: 2,
          parent: 1,
          kind: 'part',
          file: '轴销.sldprt',
          name: '轴销-2',
          configuration: '加长',
          state: 'resolved',
          transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 135, -6, 22, 1],
        },
        {
          id: 3,
          parent: 1,
          kind: 'part',
          file: '定位板.sldprt',
          name: '定位板-1',
          configuration: '默认',
          state: 'missing',
        },
      ],
    }
  if (type === 'slddrw')
    return {
      ...base,
      warnings: [],
      pdf: examplePdf().toString('base64'),
      sheets: [
        {
          name: '总图',
          width: 297,
          height: 210,
          scale: [1, 2],
          views: [
            {
              name: '主视图',
              model: '连接座.SLDASM',
              configuration: '默认',
              scale: 0.5,
              outline: [14, 22, 194, 110],
            },
          ],
        },
        {
          name: '详图',
          width: 420,
          height: 297,
          scale: [2, 1],
          views: [
            {
              name: '剖视 A-A',
              model: '轴销.sldprt',
              configuration: '加长',
              scale: 2,
              outline: [12, 34, 116, 126],
              dimensions: [['22', '+0.20', '-0.10', '', '', '', 'Ø', ' mm', '', '']],
            },
          ],
        },
      ],
    }
  throw Error('Unexpected test fixture ' + name)
}
