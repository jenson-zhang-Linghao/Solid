import { runRibTest } from './rib-fixture.mjs'
import assert from 'node:assert/strict'
await runRibTest(
  'recess',
  async ({
    page,
    ready,
    tree,
    sample,
    inspect,
    edit,
    field,
    mode,
    open,
    accept,
    state,
    invalid,
    shot,
    row,
    pi,
    tan,
    inset,
    click,
  }) => {
    const box = (b = 8, depth = 17) => {
      const k = tan(10),
        q = inset(10, 3.5) - b * k
      const block = (w, d, h) => h * (w * d + (w + d) * k * h + (4 * (k * h) ** 2) / 3)
      return (
        block(116, 74, 40) -
        block(116 - 2 * q, 74 - 2 * q, 40 - b) -
        2 * pi * (36 * (b - 4) + 81 * 4) +
        50 * (74 - 2 * q + 10 * k) +
        4 * pi * (49 * 22 - 9 * depth)
      )
    }
    const strip = (r) => 1.5 * Math.sqrt(r * r - 2.25) + r * r * Math.asin(1.5 / r)
    const cap = (shaft = 6, depth = 22, head = 10) => {
      const delta = head - shaft
      const hole = shaft ** 2 * depth + delta ** 2 * (shaft + delta / 3)
      return (
        pi * (46 ** 2 * 28 - 42 ** 2 * 24 - 6 * 3.5 ** 2 * 4 + 169 * 18 - hole) +
        6 * 14 * (strip(42) - strip(13))
      )
    }
    const form = edit.getByRole('combobox', { name: '孔口类型' })
    const diagnosticsReachable = async () => {
      const confirm = mode('确定')
      const before = await confirm.boundingBox()
      assert.ok(before, '确认按钮应可见')
      const lastResult = edit.locator('.cut-inspector > div').filter({ hasText: '净体积变化' })
      await lastResult.scrollIntoViewIfNeeded()
      assert.ok(
        await lastResult.evaluate((el) => {
          const area = el.closest('.fields').getBoundingClientRect()
          const row = el.getBoundingClientRect()
          return row.top >= area.top - 1 && row.bottom <= area.bottom + 1
        }),
        '沉孔面板的最后一项诊断应可滚动至可见区域',
      )
      assert.deepEqual(await confirm.boundingBox(), before, '滚动参数时应保持确认按钮的位置')
    }
    const orbit = async (dx, dy) => {
      await page.mouse.move(950, 380)
      await page.mouse.down()
      await page.mouse.move(950 + dx, 380 + dy, { steps: 5 })
      await page.mouse.up()
      await page.keyboard.press('f')
      await page.mouse.move(1000, 185)
    }
    await sample('柱形沉孔电器盒示例')
    const file = await inspect(box() - 4 * pi * (5.5 ** 2 - 9) * 5, 'recess-case')
    assert.doesNotMatch(file.toString(), /CONICAL_SURFACE/)
    await open('四角沉孔柱')
    await row('最小柱壁厚度', '1.5 mm')
    await row('孔底余厚', '13 mm')
    await orbit(-8, 54)
    await shot('recess-case')
    await diagnosticsReachable()
    await invalid('沉孔直径', 14, '柱外径')
    await invalid('沉孔直径', 6, '孔径')
    await field('沉孔直径').fill('11')
    await invalid('沉孔深度', 17, '总深度')
    await field('沉孔深度').fill('5')
    await field('盲孔深度').fill('25')
    await row('孔底余厚', '5 mm')
    await mode('沿柱剖视').click()
    await row('孔底余厚', '5 mm')
    await orbit(45, -68)
    await shot('recess-section')
    await form.selectOption('3')
    await edit.getByText('2.5 mm', { exact: true }).waitFor()
    await form.selectOption('2')
    assert.equal(await field('沉孔深度').inputValue(), '5')
    await mode('贯穿底板').click()
    await edit.getByText('30 mm', { exact: true }).waitFor()
    await accept()
    await inspect(box(8, 30) - 4 * pi * (5.5 ** 2 - 9) * 5)
    await page.reload()
    await ready()
    await open('四角沉孔柱')
    assert.equal(await form.inputValue(), '2')
    await mode('盲孔').click()
    assert.equal(await field('盲孔深度').inputValue(), '25')
    await form.selectOption('1')
    await row('柱壁厚度', '4 mm')
    await accept()
    await inspect(box(8, 25))
    console.log('四角柱、壁厚、盲孔与贯穿、切换并恢复尺寸、刷新通过')
    await sample('锥形沉孔圆盖示例')
    const cone = await inspect(cap(), 'recess-cap')
    assert.match(cone.toString(), /CONICAL_SURFACE/)
    await open('中心沉孔柱')
    await row('最小柱壁厚度', '3 mm')
    await edit.getByText('4 mm', { exact: true }).waitFor()
    await orbit(-8, 58)
    await shot('recess-cap')
    await diagnosticsReachable()
    await mode('沿柱剖视').click()
    await row('最小柱壁厚度', '3 mm')
    await orbit(56, -77)
    await shot('recess-cone')
    await field('沉孔直径').fill('22')
    await field('孔径').fill('10')
    await mode('盲孔').click()
    await row('最小柱壁厚度', '2 mm')
    await invalid('盲孔深度', 6, '总深度')
    await field('盲孔深度').fill('12')
    await row('孔底余厚', '10 mm')
    await accept()
    await inspect(cap(5, 12, 11))
    await open('连接中心柱的径向筋')
    await row('筋底长度', '29 mm')
    await mode('取消').click()
    await ready()
    console.log('锥深联动、精确圆锥面、盲孔和径向筋连接通过')
    await sample('四角安装柱电器盒示例')
    await open('四角安装柱')
    assert.equal(await form.inputValue(), '1')
    await form.selectOption('2')
    await field('沉孔直径').fill('11')
    await field('沉孔深度').fill('5')
    await accept()
    await inspect(box() - 4 * pi * (5.5 ** 2 - 9) * 5)
    await page.keyboard.press('Control+z')
    await ready()
    await page.getByTitle('已保存到本机', { exact: true }).waitFor()
    assert.equal((await state()).features.at(-1).p.form, undefined)
    const side = await state()
    side.features = side.features.filter((f) => [1, 3, 15].includes(f.id))
    const [stock, shell, post] = side.features
    stock.p.plane = shell.p.plane = 2
    shell.face.sign = -1
    Object.assign(stock.p, { x: 10, y: -8, offset: 7 })
    Object.assign(post.p, { layout: 1, x: 5, y: -3, head: 11, recess: 5, form: 3 })
    post.name = '侧向锥形柱'
    await page.locator('input[type=file]').setInputFiles({
      name: 'side.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(side)),
    })
    await tree.getByText(post.name, { exact: true }).waitFor()
    await ready()
    await inspect(116 * 74 * 40 - 109 * 67 * 32 + pi * (49 * 22 - 9 * 17 - 2.5 ** 2 * (3 + 2.5 / 3)))
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: '圆盖.step', mimeType: 'model/step', buffer: cone })
    await click('导入为零件')
    await page.locator('.step-dialog').waitFor({ state: 'hidden' })
    await ready()
    await inspect(cap())
    console.log('面板诊断可滚动、确认按钮保持可见，旧版工程、撤销、侧向负开口和 STEP 再导出通过')
  },
)
