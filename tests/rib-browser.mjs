import { runRibTest } from './rib-fixture.mjs'
import assert from 'node:assert/strict'
await runRibTest(
  'rib',
  async ({
    page,
    t,
    click,
    state,
    shot,
    ready,
    sample,
    inspect,
    edit,
    tree,
    value,
    accept,
    pi,
    tan,
    inset,
    housing,
    field,
    mode,
    open,
    section,
    invalid,
    row,
    fmt,
    diagram,
  }) => {
    const tray = (t = 3, h = 20) =>
      32 * (144 * 94 - (4 - pi) * 100) -
      28 * (138 * 88 - (4 - pi) * 49) +
      138 * 3 * 20 +
      88 * (3 * 20 + t * h) -
      3 * (3 * 20 + t * Math.min(20, h))
    const instrument = (a = 10, t = 3.5, b = 8) => {
      const k = tan(a),
        q = inset(a, t) - b * k
      return (
        housing(a, t, b) +
        (b ? 2 * 3 * 19 * (74 - 2 * q + 19 * k) + 2.5 * 12 * (116 - 2 * q + 12 * k - 6) : 0)
      )
    }
    await sample('分格托盘示例')
    const trayStep = await inspect(tray(), 'ribbed-tray')
    await open('右侧隔筋')
    await row('筋顶长度', '88 mm')
    await shot('ribbed-tray')
    await invalid('筋高', 29, '筋高')
    await value('筋高', 16)
    await invalid('中心偏移', -23, '左侧隔筋')
    await invalid('中心偏移', 66, '内圆角')
    await value('中心偏移', 27)
    await value('筋厚', 4)
    await accept()
    await inspect(tray(4, 16))
    await page.keyboard.press('Control+z')
    await ready()
    await inspect(tray())
    console.log('分格托盘、交叉筋体积、干涉与撤销通过')
    await sample('加强筋仪表盒示例')
    await inspect(instrument(), 'ribbed-case')
    await open('横向加强筋')
    const width = 116 - 2 * inset(10, 3.5) + 16 * tan(10)
    await row('筋顶长度', fmt(width + 24 * tan(10)))
    await shot('ribbed-case')
    await section('ribbed-section')
    await mode('正视开口').click()
    assert.equal(await mode('沿筋剖视').getAttribute('aria-pressed'), 'false')
    await row('筋顶长度', fmt(width + 24 * tan(10)))
    const svg = edit.getByRole('img', { name: '加强筋在内底面上的布置' })
    const rect = await svg.boundingBox()
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height * 0.32)
    await page.mouse.down()
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height * 0.49, { steps: 4 })
    await page.mouse.up()
    assert.ok(Math.abs(Number(await field('中心偏移').inputValue())) < 2)
    await edit.locator('.error').filter({ hasText: '孔或切口' }).waitFor()
    assert.ok((await svg.locator('path[stroke="#da3030"]').count()) >= 2)
    await mode('居中').click()
    assert.equal(await field('中心偏移').inputValue(), '0')
    await edit.locator('.error').filter({ hasText: '孔或切口' }).waitFor()
    assert.ok(await edit.locator('.primary').isDisabled())
    await shot('ribbed-interference')
    await mode('纵向').click()
    await invalid('中心偏移', 44, '干涉')
    await mode('取消').click()
    await ready()
    await open('外壁拔模')
    await field('拔模角度').fill('15')
    await accept()
    await inspect(instrument(15))
    await open('斜壁抽壳')
    await field('底厚').fill('11')
    await field('法向壁厚').fill('4')
    await accept()
    await inspect(instrument(15, 4, 11))
    await open('斜壁抽壳')
    await mode('双端开口').click()
    await edit.locator('.shell-affected summary').filter({ hasText: '联动停用 10 项' }).click()
    await edit.getByText('横向加强筋', { exact: true }).waitFor()
    await accept()
    await inspect(instrument(15, 4, 0))
    await page.reload()
    await ready()
    assert.equal(await tree.getByText('联动停用', { exact: true }).count(), 10)
    await open('斜壁抽壳')
    await mode('单端开口').click()
    await accept()
    await inspect(instrument(15, 4, 11))
    console.log('斜壁贴合、孔位与安装柱干涉、切换开口、刷新恢复通过')
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: '分格托盘.step', mimeType: 'model/step', buffer: trayStep })
    await click('导入为零件')
    await page.locator('.step-dialog').waitFor({ state: 'hidden' })
    await ready()
    assert.equal((await state()).features[0].kind, 'stepBase')
    await inspect(tray())
    console.log('分格托盘重新导入为单实体并再次导出通过')

    await sample('新建零件')
    const ribbon = (txt) => page.locator('.ribbon').getByText(txt, { exact: true }).click()
    await ribbon('拉伸凸台')
    await value('宽度', 100)
    await value('深度', 80)
    await value('高度', 40)
    await accept()

    await ribbon('加强筋')
    await t('加强筋需要单端开口的壳体，请先抽壳').waitFor()
    await ribbon('抽壳')
    await field('壁厚').fill('4')
    await accept()
    await ribbon('加强筋')
    await field('筋高').fill('17')
    await field('筋厚').fill('4')
    await field('中心偏移').fill('8')
    await accept()
    await page.keyboard.press('Space')
    await click('上视视图')
    await page.waitForTimeout(180)
    const view = await page.locator('.viewport').boundingBox()
    await page.getByTitle('只选择面').click()
    await page.mouse.click(view.x + view.width / 2, view.y + view.height * 0.56)
    await page.locator('.selection').getByText('加强筋', { exact: true }).click()
    assert.notEqual(await field('中心偏移').inputValue(), '0')
    await mode('纵向').click()
    await field('筋高').fill('12')
    await field('筋厚').fill('3')
    await field('中心偏移').fill('-10')
    await accept()
    await inspect(100 * 80 * 40 - 92 * 72 * 36 + 92 * 4 * 17 + (72 - 4) * 12 * 3)
    console.log('空白工程创建、修改方向、垂直相交和 STEP 通过')
    const side = await state()
    Object.assign(side.features[0].p, { x: 12, y: -6, offset: -9 })
    const shell = side.features.find((f) => f.kind === 'shell')
    shell.face.sign = -1
    shell.p.plane = 2
    side.features.at(-1).name = '侧开口纵筋'
    await page.locator('input[type=file]').setInputFiles({
      name: '侧开口.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(side)),
    })
    await open('侧开口纵筋')
    await row('筋底长度', '32 mm')
    await row('距开口', '84 mm')
    await mode('正视开口').click()
    await mode('取消').click()
    await ready()
    await inspect(100 * 80 * 40 - 72 * 32 * 96 + 72 * 4 * 17 + (32 - 4) * 12 * 3)
    console.log('偏心壳体、负向侧面开口、工程导入及精确体积通过')
  },
)
