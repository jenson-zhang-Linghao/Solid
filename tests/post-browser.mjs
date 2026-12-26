import { runRibTest } from './rib-fixture.mjs'
import assert from 'node:assert/strict'
await runRibTest(
  'post',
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
    value,
    t,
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
    const cap = (depth = 22) => {
      const strip = 1.5 * Math.sqrt(42 ** 2 - 1.5 ** 2) + 42 ** 2 * Math.asin(1.5 / 42) - 3 * 17
      return pi * (46 ** 2 * 28 - 42 ** 2 * 24 - 6 * 3.5 ** 2 * 4 + 169 * 18 - 36 * depth) + 6 * strip * 14
    }
    const tilt = async () => {
      await page.mouse.move(990, 366)
      await page.mouse.down()
      await page.mouse.move(984, 423, { steps: 6 })
      await page.mouse.up()
      await page.keyboard.press('f')
      await page.mouse.move(999, 187)
    }
    await sample('四角安装柱电器盒示例')
    const file = await inspect(box(), 'post-case')
    await open('四角安装柱')
    await row('孔底余厚', '13 mm')
    await tilt()
    await shot('post-case')
    await invalid('孔径', 14, '柱外径')
    await field('孔径').fill('6')
    await invalid('横向边距', 5, '内壁')
    await field('横向边距').fill('11.5')
    await invalid('盲孔深度', 30, '盲孔深度')
    await field('盲孔深度').fill('25')
    await row('孔底余厚', '5 mm')
    await mode('沿柱剖视').click()
    await row('孔底余厚', '5 mm')
    await shot('post-section')
    await accept()
    await inspect(box(8, 25))
    await open('斜壁抽壳')
    await field('底厚').fill('10')
    await accept()
    await open('四角安装柱')
    await row('孔底余厚', '7 mm')
    await mode('贯穿底板').click()
    await edit.getByText('32 mm', { exact: true }).waitFor()
    await accept()
    await inspect(box(10, 32))
    await page.reload()
    await ready()
    await open('斜壁抽壳')
    await mode('双端开口').click()
    await accept()
    assert.equal(await tree.getByText('联动停用', { exact: true }).count(), 4)
    await open('斜壁抽壳')
    await mode('单端开口').click()
    await accept()
    await inspect(box(10, 32))
    await open('四角安装柱')
    await mode('盲孔').click()
    assert.equal(await field('盲孔深度').inputValue(), '25')
    await mode('取消').click()
    await ready()
    console.log('四角定位、盲孔进入底板、贯穿随底厚变化、重开和开口恢复通过')
    await sample('中心柱圆盖示例')
    await inspect(cap(), 'post-cap')
    await open('中心安装柱')
    await row('柱壁厚度', '7 mm')
    await tilt()
    await shot('post-cap')
    await mode('正视开口').click()
    await field('孔径').fill('6')
    await field('柱外径').fill('12')
    await row('柱壁厚度', '3 mm')
    const svg = edit.getByRole('img', { name: '安装柱在内底面上的布置' })
    const r = await svg.boundingBox()
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    await page.mouse.down()
    await page.mouse.move(r.x + r.width / 2 + 0.295 * r.height, r.y + r.height / 2, { steps: 4 })
    await page.mouse.up()
    await edit.locator('.error').filter({ hasText: '安装孔' }).waitFor()
    assert.ok(await edit.locator('.primary').isDisabled())
    await shot('post-conflict')
    await mode('居中').click()
    await invalid('柱外径', 36, '径向加强筋')
    await field('柱外径').fill('26')
    await field('孔径').fill('12')
    await mode('盲孔').click()
    await row('孔底余厚', '10 mm')
    await accept()
    await inspect(cap(12))
    await page.keyboard.press('Control+z')
    await ready()
    await inspect(cap())
    console.log('圆盖中心柱、拖动、孔位和径向筋干涉、撤销通过')
    await sample('新建零件')
    const ribbon = (txt) => page.locator('.ribbon').getByText(txt, { exact: true }).click()
    await ribbon('安装柱')
    await t('安装柱需要单端开口的壳体，请先抽壳').waitFor()
    await ribbon('拉伸凸台')
    await value('宽度', 100)
    await value('深度', 80)
    await value('高度', 40)
    await accept()
    await ribbon('抽壳')
    await field('壁厚').fill('4')
    await accept()
    await page.keyboard.press('Space')
    await click('上视视图')
    await page.waitForTimeout(180)
    const view = await page.locator('.viewport').boundingBox()
    await page.getByTitle('只选择面').click()
    await page.mouse.click(view.x + view.width * 0.56, view.y + view.height * 0.55)
    await page.locator('.selection').getByText('安装柱', { exact: true }).click()
    assert.notEqual(await field('横向偏移').inputValue(), '0')
    await mode('四角联动').click()
    await field('横向边距').fill('12')
    await mode('边距相等').click()
    await accept()
    assert.equal((await state()).features.at(-1).p.y, 12)
    await inspect(100 * 80 * 40 - 92 * 72 * 36 + 4 * pi * (36 * 14 - 6.25 * 10))
    const side = await state()
    const [stock, shell, post] = side.features
    Object.assign(stock.p, { x: 12, y: -6, offset: -9 })
    shell.p.plane = 2
    shell.face.sign = -1
    post.name = '侧向安装柱'
    post.through = true
    Object.assign(post.p, { layout: 1, x: 4, y: -3 })
    await page.locator('input[type=file]').setInputFiles({
      name: 'side.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(side)),
    })
    await tree.getByText(post.name, { exact: true }).waitFor()
    await ready()
    await inspect(100 * 80 * 40 - 72 * 32 * 96 + pi * (36 * 14 - 6.25 * 18))
    console.log('侧向负开口、偏心柱贯穿孔通过')
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: '电器盒.step', mimeType: 'model/step', buffer: file })
    await click('导入为零件')
    await page.locator('.step-dialog').waitFor({ state: 'hidden' })
    await ready()
    await inspect(box())
    console.log('空白工程选面新建、四角联动、STEP 导入再导出通过')
  },
)
