import { runRibTest } from './rib-fixture.mjs'
import assert from 'node:assert/strict'

await runRibTest(
  'ribpattern',
  async ({
    page,
    click,
    ready,
    tree,
    edit,
    field,
    mode,
    accept,
    sample,
    open,
    value,
    shot,
    inspect,
    state,
    row,
    pi,
    tan,
    inset,
    housing,
    invalid,
  }) => {
    const tray = (w = 144, n = 4) =>
      32 * (w * 94 - (4 - pi) * 100) - 28 * ((w - 6) * 88 - (4 - pi) * 49) + 40 * (2 * (w - 6) + n * 84)
    const instrument = (a = 10, n = 5) => {
      const k = tan(a),
        q = inset(a, 3.5) - 8 * k
      return housing(a) + n * 3 * 19 * (74 - 2 * q + 19 * k) + 2.5 * 12 * (116 - 2 * q + 12 * k - n * 3)
    }
    const pos = (i) => mode('位置 ' + i)
    await sample('十五格零件盘示例')
    const file = await inspect(tray(), 'pattern-tray')
    await open('纵向均分筋')
    await row('整组新增体积', '13.44 cm³')
    await edit.getByText('净宽 26 mm').waitFor()
    await shot('pattern-tray')
    await invalid('位置数', 33, '位置数')
    await field('位置数').fill('5')
    await pos(3).click()
    await accept()
    await page.reload()
    await ready()
    assert.deepEqual((await state()).features.at(-1).ribPattern.skip, [3])
    await open('纵向均分筋')
    await mode('全部恢复').click()
    await accept()
    await inspect(tray(144, 5))
    await page.keyboard.press('Control+z')
    await ready()
    await tree.getByText('托盘毛坯', { exact: true }).dblclick()
    await value('宽度', 174)
    await accept()
    await open('纵向均分筋')
    await edit.getByText('净宽 26.333 mm').waitFor()
    await mode('首根定位').click()
    await field('首根偏移').fill('-60')
    await field('中心间距').fill('30')
    await accept()
    await inspect(tray(174, 4))
    console.log('等分、修改数量、跳过、重开、撤销、改宽和首根定位通过')
    await sample('避孔阵列仪表盒示例')
    await inspect(instrument(), 'pattern-case')
    await open('纵向避孔筋')
    await mode('正视开口').click()
    await row('整组新增体积', 'cm³')
    const panel = edit.locator('.fields')
    assert.ok(await panel.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), '参数应在面板内完整显示')
    await shot('pattern-case')
    await mode('全部恢复').click()
    await edit
      .locator('.error')
      .filter({ hasText: /第 2 位.*沉孔/ })
      .waitFor()
    assert.equal(await edit.locator('.rib-slots button.conflict').count(), 2)
    assert.ok(await edit.locator('.primary').isDisabled())
    await shot('pattern-conflict')
    await mode('跳过冲突').click()
    await row('整组新增体积', 'cm³')
    assert.equal(await edit.locator('.rib-slots .skipped').count(), 2)
    await mode('全部恢复').click()
    await pos(2).click()
    await edit
      .locator('.error')
      .filter({ hasText: /第 6 位.*镜像/ })
      .waitFor()
    await pos(6).click()
    await pos(4).click()
    await accept()
    await inspect(instrument(10, 4))
    await open('外壁拔模')
    await field('拔模角度').fill('15')
    await accept()
    await inspect(instrument(15, 4))
    await open('斜壁抽壳')
    await mode('双端开口').click()
    await accept()
    await page.reload()
    await ready()
    assert.equal(await tree.getByText('联动停用', { exact: true }).count(), 9)
    await open('斜壁抽壳')
    await mode('单端开口').click()
    await accept()
    await inspect(instrument(15, 4))
    console.log('沉孔和镜像避让、斜壁贴合、开口联动恢复通过')
    await sample('分格托盘示例')
    await tree.getByText('横向隔筋', { exact: true }).click()
    await page.locator('.ribbon').getByText('线性阵列', { exact: true }).click()
    await mode('自动均分').click()
    await field('位置数').fill('2')
    await accept()
    const p = await state()
    assert.equal(p.features.length, 6)
    assert.equal(p.features[3].ribPattern.mode, 'equal')
    await open('横向隔筋')
    await mode('单根').click()
    await accept()
    assert.equal((await state()).features[3].ribPattern, undefined)
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: '零件盘.step', mimeType: 'model/step', buffer: file })
    await click('导入为零件')
    await page.locator('.step-dialog').waitFor({ state: 'hidden' })
    await ready()
    await inspect(tray())
    console.log('旧工程单根转阵列、切回单根、STEP 导入并再导出通过')
  },
)
