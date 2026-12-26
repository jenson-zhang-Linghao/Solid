import { runRibTest } from './rib-fixture.mjs'
import assert from 'node:assert/strict'
await runRibTest(
  'radial',
  async ({
    page,
    ready,
    sample,
    inspect,
    edit,
    field,
    mode,
    tree,
    open,
    accept,
    state,
    invalid,
    shot,
    row,
    section,
    pi,
    tan,
    inset,
    click,
  }) => {
    // Independently integrate chord lengths with midpoint slices across the thickness.
    const volume = (r, k, h, inner, t) => {
      let sum = 0
      const n = 240
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const y = t * ((j + 0.5) / n - 0.5),
            R = r + (k * h * (i + 0.5)) / n
          sum += Math.sqrt(R * R - y * y) - inner
        }
      return (sum * h * t) / (n * n)
    }
    const cap = (wall = 4, n = 6, h = 14, inner = 17) =>
      pi * (46 ** 2 * 28 - (46 - wall) ** 2 * (28 - wall) - 6 * 3.5 ** 2 * wall + (14 ** 2 - 8 ** 2) * 10) +
      n * volume(46 - wall, 0, h, inner, 3)
    const dish = (a = 10, n = 8) => {
      const k = tan(a),
        r = 50 + 6 * k - inset(a, 4)
      const cone = (r, h) => pi * h * (r * r + r * h * k + (h * h * k * k) / 3)
      return cone(50, 32) - cone(r, 26) - pi * 6 * (9 ** 2 + 5 ** 2) + n * volume(r, k, 18, 16, 3)
    }
    await sample('六筋圆筒盖示例')
    const file = await inspect(cap(), 'radial-cap')
    await open('径向加强筋')
    await row('筋底长度', '25 mm')
    await page.mouse.move(1050, 360)
    await page.mouse.down()
    await page.mouse.move(1040, 429, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.press('f')
    await page.mouse.move(999, 188)
    await shot('radial-cap')
    await invalid('内端半径', 13, '座柱')
    await field('内端半径').fill('17')
    await invalid('筋高', 25, '筋高')
    await field('筋高').fill('14')
    const svg = edit.getByRole('img', { name: '径向筋布置' })
    const r = await svg.boundingBox()
    await page.mouse.move(r.x + r.width * 0.88, r.y + r.height * 0.28)
    await page.mouse.down()
    await page.mouse.move(r.x + r.width * 0.9, r.y + r.height / 2, { steps: 4 })
    await page.mouse.up()
    assert.equal(await field('起始角').inputValue(), '0')
    await edit.locator('.error').filter({ hasText: '安装孔' }).waitFor()
    assert.equal(await edit.locator('.rib-slots .conflict').count(), 6)
    await field('起始角').fill('30')
    await mode('位置 2').click()
    await accept()
    await inspect(cap(4, 5))
    await page.keyboard.press('Control+z')
    await ready()
    await open('端面抽壳')
    await field('壁厚').fill('5')
    await accept()
    await inspect(cap(5))
    console.log('整圈阵列、拖动起始角、安装孔和座柱干涉、跳过位置、撤销和改壁厚通过')
    await sample('扇区筋锥形盘示例')
    const cone = await inspect(dish(), 'radial-dish')
    assert.match(cone.toString(), /CONICAL_SURFACE/)
    await open('扇区加强筋')
    await mode('正视开口').click()
    await row('距开口', '8 mm')
    assert.ok(
      await edit.locator('.fields').evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
      '九个位置和体积报告应完整显示',
    )
    await shot('radial-dish')
    await mode('全部恢复').click()
    await edit
      .locator('.error')
      .filter({ hasText: /第 5 位.*偏心安装孔/ })
      .waitFor()
    await shot('radial-conflict')
    await mode('跳过冲突').click()
    await row('距开口', '8 mm')
    await mode('位置 1').click()
    await accept()
    await page.reload()
    await ready()
    assert.deepEqual((await state()).features.at(-1).arcPattern.skip, [1, 5])
    await open('锥度拔模')
    await field('拔模角度').fill('15')
    await accept()
    await inspect(dish(15, 7))
    await open('锥面抽壳')
    await mode('双端开口').click()
    await accept()
    assert.equal(await tree.getByText('联动停用', { exact: true }).count(), 3)
    await open('锥面抽壳')
    await mode('单端开口').click()
    await accept()
    await inspect(dish(15, 7))
    console.log('扇区首尾、偏心孔、跳过、锥度联动、重开及双端切换通过')
    await sample('圆筒盖示例')
    const ribbon = (txt) => page.locator('.ribbon').getByText(txt, { exact: true }).click()
    await ribbon('加强筋')
    await field('内端半径').fill('17')
    await field('起始角').fill('30')
    await accept()
    await inspect(cap(4, 1, 12))
    const name = (await state()).features.at(-1).name
    await tree.getByText(name, { exact: true }).click()
    await ribbon('圆周阵列')
    await field('筋高').fill('14')
    await accept()
    await inspect(cap())
    await open(name)
    await section('radial-section')
    await mode('取消').click()
    await ready()
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: '六筋圆筒盖.step', mimeType: 'model/step', buffer: file })
    await click('导入为零件')
    await page.locator('.step-dialog').waitFor({ state: 'hidden' })
    await ready()
    await inspect(cap())
    console.log('旧工程新建单筋、转圆周阵列、剖视、STEP 导入再导出通过')
  },
)
