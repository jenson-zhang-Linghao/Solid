import { runRibTest } from './rib-fixture.mjs'
import assert from 'node:assert/strict'
await runRibTest(
  'hub',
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
    fmt,
  }) => {
    // Integrate lengths along the thickness direction and height, separately from the B-Rep.
    function web(r, inner, h, k = 0) {
      let result = 0
      const n = 400
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const y = 3 * ((j + 0.5) / n - 0.5)
          result += Math.sqrt((r + (k * h * (i + 0.5)) / n) ** 2 - y * y) - Math.sqrt(inner * inner - y * y)
        }
      return (result * 3 * h) / (n * n)
    }
    const cap = (r = 13, depth = 22, n = 6, h = 14) =>
      pi * (46 ** 2 * 28 - 42 ** 2 * 24 - 6 * 3.5 ** 2 * 4 + r * r * 18 - 36 * depth) + n * web(42, r, h)
    const dish = (angle = 10, n = 8) => {
      const k = tan(angle),
        r = 50 + 6 * k - inset(angle, 4)
      const cone = (radius, h) => pi * h * (radius ** 2 + radius * h * k + (h * k) ** 2 / 3)
      return cone(50, 32) - cone(r, 26) + pi * (144 * 22 - 25 * 24 - 25 * 6) + n * web(r, 12, 18, k)
    }
    const attached = edit.getByRole('combobox', { name: '筋内端' })
    const post = '中心安装柱',
      rib = '连接中心柱的径向筋'
    const treeItem = (name) => tree.getByText(name, { exact: true })
    const tilt = async () => {
      await page.mouse.move(990, 370)
      await page.mouse.down()
      await page.mouse.move(982, 440, { steps: 6 })
      await page.mouse.up()
      await page.keyboard.press('f')
      await page.mouse.move(993, 187)
    }
    const fits = async () =>
      assert.ok(
        await edit.locator('.fields').evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
        '参数和报告应完整显示',
      )
    await sample('柱筋联动圆盖示例')
    const file = await inspect(cap(), 'hub-cap')
    await open(rib)
    await row('筋底长度', '29 mm')
    assert.equal(await attached.inputValue(), '8')
    await tilt()
    await shot('hub-cap')
    await fits()
    await mode('沿筋剖视').click()
    await row('筋顶长度', '29 mm')
    await page.mouse.move(900, 455)
    await page.mouse.down()
    await page.mouse.move(1010, 382, { steps: 7 })
    await page.mouse.up()
    await page.keyboard.press('f')
    await page.mouse.move(1000, 185)
    await shot('hub-rib-section')
    await mode('沿筋剖视').click()
    await row('筋顶长度', '29 mm')
    await invalid('筋高', 19, '柱高')
    await field('筋高').fill('14')
    await attached.selectOption('')
    await row('筋底长度', '25 mm')
    assert.equal(await field('内端半径').inputValue(), '17')
    await accept()
    assert.equal((await state()).features.at(-1).postId, undefined)
    await open(rib)
    await field('内端半径').fill('')
    await attached.selectOption('8')
    await row('筋底长度', '29 mm')
    await accept()
    await open(post)
    await invalid('横向偏移', 1, '居中')
    await mode('居中').click()
    await field('柱外径').fill('32')
    await mode('盲孔').click()
    await row('孔底余厚', '10 mm')
    await edit.getByText('已连 6 根筋 · 柱高 ≥ 14 mm').waitFor()
    await tilt()
    await shot('hub-edit')
    await accept()
    await inspect(cap(16, 12))
    await page.reload()
    await ready()
    await open(rib)
    await row('筋底长度', '26 mm')
    await mode('取消').click()
    await ready()
    await treeItem(post).click()
    await page.getByTitle('压缩特征', { exact: true }).click()
    await tree.getByText('联动停用', { exact: true }).waitFor()
    await treeItem(post).click()
    await page.getByTitle('解除压缩', { exact: true }).click()
    await tree.getByText('联动停用', { exact: true }).waitFor({ state: 'hidden' })
    await ready()
    await inspect(cap(16, 12))
    console.log('圆盖的解除关联、重新连接、改柱径和孔深、刷新与压缩恢复通过')
    await sample('盲孔柱锥形盘示例')
    const cone = await inspect(dish(), 'hub-dish')
    assert.match(cone.toString(), /CONICAL_SURFACE/)
    await open('连接盲孔柱的扇区筋')
    await row('筋底长度', fmt(50 + 6 * tan(10) - inset(10, 4) - 12) + ' mm')
    await tilt()
    await shot('hub-dish')
    await fits()
    await mode('正视开口').click()
    await mode('全部恢复').click()
    await edit
      .locator('.error')
      .filter({ hasText: /第 5 位.*偏心安装孔/ })
      .waitFor()
    assert.equal(await edit.locator('.rib-slots .conflict').count(), 1)
    await shot('hub-conflict')
    await mode('跳过冲突').click()
    await mode('位置 1').click()
    await accept()
    await open('锥度拔模')
    await field('拔模角度').fill('15')
    await accept()
    await inspect(dish(15, 7))
    console.log('扇区阵列、避孔、变锥度、盲孔底板和圆锥面通过')
    await sample('柱筋联动圆盖示例')
    const doc = await state()
    doc.features.pop()
    await page.locator('input[type=file]').setInputFiles({
      name: 'cap.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(doc)),
    })
    await treeItem(rib).waitFor({ state: 'hidden' })
    await ready()
    await treeItem(post).click()
    await page.locator('.ribbon').getByText('加强筋', { exact: true }).click()
    await row('筋底长度', '29 mm')
    assert.equal(await attached.inputValue(), '8')
    await accept()
    await inspect(cap(13, 22, 1, 12))
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'hub.step', mimeType: 'model/step', buffer: file })
    await click('导入为零件')
    await page.locator('.step-dialog').waitFor({ state: 'hidden' })
    await ready()
    await inspect(cap())
    console.log('选中中心柱创建单筋、圆盖 STEP 导入及再导出通过')
  },
)
