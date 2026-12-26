import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { access, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { test } from 'node:test'
import { createNativeSolidWorks } from '../server/native-solidworks.mjs'
import { readNativeDocument } from '../src/nativeSolidWorks.ts'
import { fixture } from './native-solidworks-fixture.mjs'

test('portable packages retain valid native document categories and reject malformed metadata', () => {
  for (const name of ['部件.SLDPRT', '组件.sldasm', '图纸.slddrw']) {
    const value = fixture(name)
    assert.deepEqual(readNativeDocument(JSON.parse(JSON.stringify(value))), value)
  }
  const corrupt = fixture('组件.sldasm')
  corrupt.components[0].parent = 2
  assert.throws(() => readNativeDocument(corrupt), /装配层级/)
  const editable = fixture('可编辑.sldasm')
  const component = { instances: [2], step: editable.step }
  const withDefinition = { ...editable, definitions: [component] }
  assert.deepEqual(readNativeDocument(withDefinition), withDefinition)
  assert.throws(() => readNativeDocument({ ...editable, definitions: [component, component] }), /组件 STEP/)
  assert.throws(() => readNativeDocument({ ...editable, definitions: [{ ...component, instances: [1] }] }), /组件 STEP/)
  const doc = fixture('图纸.slddrw')
  assert.throws(() => readNativeDocument({ ...doc, sheets: [doc.sheets[0], doc.sheets[0]] }), /图纸/)
  assert.throws(
    () => readNativeDocument({ ...doc, pdf: Buffer.from('not a PDF document').toString('base64') }),
    /PDF/,
  )
  assert.throws(
    () => readNativeDocument({ ...doc, source: { ...doc.source, file: '../图纸.slddrw' } }),
    /来源/,
  )
  const part = fixture('部件.sldprt')
  assert.throws(() => readNativeDocument({ ...part, step: part.step.replace('=', 'A') + '=' }), /精确几何/)
})

test('loopback route stages native names, requires same origin, validates response, and cleans up', async (t) => {
  const interrupted = Promise.withResolvers()
  const stage = Promise.withResolvers()
  let work,
    conversions = 0
  const bridge = createNativeSolidWorks({
    convert: async (input, output) => {
      conversions++
      work = dirname(input)
      const name = basename(input)
      if (name === '中断.sldprt') {
        stage.resolve()
        await interrupted.promise
      }
      if (name === '主组件.SLDASM') {
        assert.deepEqual((await readdir(work)).sort(), ['主组件.SLDASM', '轴销.sldprt'].sort())
        assert.equal(await readFile(input, 'utf8'), 'main document placeholder')
        assert.equal(await readFile(work + '/轴销.sldprt', 'utf8'), 'dependency placeholder')
      }
      await writeFile(output, JSON.stringify(fixture(name === '错名.sldprt' ? '其他.sldprt' : name)), {
        flag: 'wx',
      })
    },
  })
  const server = createServer((req, res) => bridge.handle(req, res, () => res.writeHead(404).end()))
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    interrupted.resolve()
    await new Promise((resolve) => server.close(resolve))
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const url = origin + '/api/native-solidworks'
  const post = (root, names, from = origin) => {
    const body = new FormData()
    body.append('root', root)
    names.forEach((name, i) =>
      body.append(
        'files',
        new File([i === 0 ? 'main document placeholder' : 'dependency placeholder'], name),
      ),
    )
    return fetch(url, { method: 'POST', headers: { Origin: from, 'X-Solid-Client': 'workspace' }, body })
  }
  assert.deepEqual(await (await fetch(url)).json(), { available: true })
  assert.equal((await post('主组件.SLDASM', ['主组件.SLDASM'], 'http://127.0.0.1:50')).status, 403)
  assert.equal((await post('主组件.SLDASM', ['主组件.sldasm', '主组件.SLDASM'])).status, 400)
  assert.equal((await post('主组件.SLDASM', ['轴销.sldprt'])).status, 400)
  const response = await post('主组件.SLDASM', ['主组件.SLDASM', '轴销.sldprt'])
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), fixture('主组件.SLDASM'))

  const wait = post('中断.sldprt', ['中断.sldprt'])
  await stage.promise
  assert.equal((await post('零件.sldprt', ['零件.sldprt'])).status, 409)
  interrupted.resolve()
  assert.equal((await wait).status, 200)
  let fail
  for (let i = 0; i < 8; i++) {
    fail = await post('错名.sldprt', ['错名.sldprt'])
    if (fail.status !== 409) break
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  assert.equal(fail.status, 502)
  assert.equal(conversions, 3)
  assert.ok(work)
  await assert.rejects(access(work))
})
