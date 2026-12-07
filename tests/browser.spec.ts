import { expect, test, chromium, type BrowserContext, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempDisposable, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { AddressInfo } from 'node:net'
import { unzipSync } from 'fflate'
import initSqlJs from 'sql.js'
import type { Entry } from '../src/entries'

const blanketEntry = {
  word: 'blanket',
  pronunciation: [{ lang: 'uk', pron: '/ˈblæŋ.kɪt/' }, { lang: 'us', pron: '/ˈblæŋ.kət/' }],
  verbs: [{ type: 'Plural', text: 'blankets' }],
  definition: [
    { pos: 'noun', text: 'A thick cover for warmth.', translation: '毯子', example: [
      { text: 'Leave out the untranslated fourth example.' },
      { text: 'Use the blue blanket.', translation: '用蓝毯子。' },
      { text: 'Fold the blanket.', translation: '把毯子叠好。' },
      { text: 'Take a blanket.', translation: '拿条毯子。' },
    ] },
    { pos: 'noun', text: 'A layer that covers something.', translation: '覆盖层', example: [
      { text: 'A blanket of snow covered the fields.' },
    ] },
  ],
}

async function launch(profile: string, target: 'chrome' | 'orion' = 'chrome') {
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chrome',
    args: ['--enable-unsafe-extension-debugging'],
    ignoreDefaultArgs: ['--disable-extensions'],
    ...(target === 'orion' ? { hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } } : {}),
  })
  try {
    const session = await context.browser()!.newBrowserCDPSession()
    const { id } = await session.send('Extensions.loadUnpacked', { path: resolve('dist', target) })
    await session.detach()
    await context.route('https://dictionary-api.eliaschen.dev/**', (route) => route.fulfill({ status: 404 }))
    await context.route('https://dict.youdao.com/**', (route) => route.fulfill({ status: 404 }))
    return { context, baseUrl: `chrome-extension://${id}` }
  } catch (error) {
    await context.close()
    throw error
  }
}

async function selectText(page: Page, selector: string, start = 0, end?: number) {
  await page.locator(selector).evaluate((element, { start, end }) => {
    const text = element.firstChild as Text
    const range = document.createRange()
    range.setStart(text, start)
    range.setEnd(text, end ?? text.length)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  }, { start, end })
}

async function save(page: Page) {
  await page.getByRole('button', { name: /^(查词|翻译选区)$/ }).click()
  await page.getByRole('button', { name: '收录', exact: true }).click()
  await expect(page.getByRole('button', { name: '已收录', exact: true })).toBeDisabled()
}

async function withReader(html: string, run: (page: Page, library: Page, context: BrowserContext) => Promise<void>, target: 'chrome' | 'orion' = 'chrome') {
  await using profile = await mkdtempDisposable(join(tmpdir(), 'glean2anki-browser-'))
  const server = createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(html)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  let context: BrowserContext | undefined

  try {
    const browser = await launch(profile.path, target)
    context = browser.context
    const library = await context.newPage()
    await library.goto(`${browser.baseUrl}/library.html`)
    const page = await context.newPage()
    await page.goto(url)
    await run(page, library, context)
  } finally {
    await context?.close()
    await new Promise<void>((done) => server.close(() => done()))
  }
}

test('鼠标划词后在选区右上方显示圆形查词按钮，贴近窗口边缘时仍可点击', async () => {
  await withReader('<p style="margin-top:120px">Closed for <span id="word">maintenance</span>.</p><span id="edge" style="position:fixed;top:4px;right:4px">blanket</span>', async (page, _library, context) => {
    await context.route('**/api/dictionary/en-cn/maintenance', (route) => route.fulfill({ json: {
      word: 'maintenance', definition: [{ pos: 'noun', text: 'Keeping something in good condition.', translation: '维护' }],
    } }))
    const word = (await page.locator('#word').boundingBox())!
    const middle = word.y + word.height / 2
    await page.mouse.move(word.x + 1, middle)
    await page.mouse.down()
    await page.mouse.move(word.x + word.width - 1, middle, { steps: 10 })
    await page.mouse.up()

    const bubble = page.getByRole('button', { name: '查词', exact: true })
    await expect(bubble).toBeVisible()
    const selected = await page.evaluate(() => getSelection()!.getRangeAt(0).getBoundingClientRect().toJSON())
    const above = (await bubble.boundingBox())!
    expect(above.x).toBeGreaterThan(selected.right)
    expect(above.y + above.height).toBeLessThan(selected.top)
    expect(above.width).toBe(above.height)
    expect(above.width).toBe(24)
    await expect(bubble).toHaveCSS('border-radius', '50%')
    const glyph = (await bubble.locator('svg').boundingBox())!
    expect(glyph.width).toBeLessThan(above.width)
    expect(glyph.x + glyph.width / 2).toBeCloseTo(above.x + above.width / 2, 0)
    expect(glyph.y + glyph.height / 2).toBeCloseTo(above.y + above.height / 2, 0)
    await bubble.hover()
    await expect(bubble).toHaveCSS('background-color', 'rgb(15, 118, 110)')
    await expect(bubble.locator('svg')).toHaveCSS('stroke', 'rgb(255, 255, 255)')

    await bubble.click()
    await expect(page.getByText('维护', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')

    await selectText(page, '#edge')
    await expect(bubble).toBeVisible()
    const fallback = (await bubble.boundingBox())!
    const edge = (await page.locator('#edge').boundingBox())!
    expect(fallback.y).toBeGreaterThan(edge.y + edge.height)
    expect(fallback.x + fallback.width).toBeLessThan(page.viewportSize()!.width)
    await bubble.click()
    await expect(page.getByRole('heading', { name: 'blanket' })).toBeVisible()
  })
})

test('保留跨行内标签的完整长原句，并只突出实际选择的词', async () => {
  const beginning = 'The blankets wind around and around him, trapping his limbs further and nearly stuffing themselves in his mouth, before he manages to get his head free and notices the '
  const ending = ' still folded under the largest book on the table that he had dragged into the narrow hallway the night before.'
  const sample = ' wind around and around him, trapping his limbs further and nearly stuffing themselves in his mouth, before he manages to get his head free.'
  await withReader(`<title>Reading sample</title><p>First sentence. ${beginning}<a href="#"><strong id="word">blankets</strong></a>${ending} Final sentence.</p><p><b id="sample">The</b> blankets${sample}</p><p id="fragment">fragment</p>`, async (page, library) => {
    await selectText(page, '#word')
    await save(page)
    await expect(library.locator('mark')).toBeVisible()
    await expect(library.locator('mark')).toHaveText('blankets')
    await expect(library.locator('mark').locator('..')).toHaveText(`${beginning}blankets${ending}`)
    await expect(library.getByRole('link', { name: 'Reading sample' })).toHaveAttribute('href', page.url())

    await selectText(page, '#sample')
    await save(page)
    const entry = library.getByRole('listitem').filter({ has: library.getByRole('heading', { name: 'The', exact: true }) })
    await expect(entry.locator('p')).toHaveText(`The blankets${sample}`)
    await expect(entry.locator('p')).toBeVisible()

    await selectText(page, '#fragment')
    await save(page)
    await expect(library.getByText('fragment', { exact: true })).toBeVisible()
  })
})

test('把称谓缩写和后面的文本保留在同一个原句中', async () => {
  await withReader('<p>The meeting can start. Dr. <span id="name">Smith</span> presents the report on Friday. Bring an extra copy.</p>', async (page, library) => {
    await selectText(page, '#name')
    await save(page)
    await expect(library.locator('mark').locator('..')).toHaveText('Dr. Smith presents the report on Friday.')
  })
})

async function downloadPackage(library: Page, label: string) {
  const downloadEvent = library.waitForEvent('download')
  await library.getByRole('button', { name: label, exact: true }).click()
  const download = await downloadEvent
  return { file: await download.path(), name: download.suggestedFilename() }
}

async function packageNotes(path: string) {
  const files = unzipSync(await readFile(path))
  const { Database } = await initSqlJs()
  const database = new Database(files['collection.anki2'])
  try {
    return database.exec('SELECT guid, flds FROM notes ORDER BY id')[0].values.map(([guid, fields]) => ({
      guid: String(guid), fields: String(fields).split('\x1f'),
    }))
  } finally {
    database.close()
  }
}

function verifyInAnki(scenario: string, ...packages: string[]) {
  const python = process.env.GLEAN2ANKI_ANKI_PYTHON
  if (python) execFileSync(python, ['-B', 'tests/verify_anki.py', scenario, ...packages], { stdio: 'inherit' })
}

async function addHistoricalDuplicate(library: Page, date: string) {
  await library.evaluate(async (date) => {
    const values = await chrome.storage.local.get(null)
    const saved = Object.entries(values).find(([key]) => key.startsWith('entry:'))?.[1] as Entry
    const id = crypto.randomUUID()
    const dictionary = saved.dictionary && { ...saved.dictionary, word: saved.dictionary.headword, headword: undefined }
    await chrome.storage.local.set({ [`entry:${id}`]: { ...saved, id, date, dictionary } })
  }, date)
}

test('按日期导出 Anki 牌组包，重复导出保持笔记标识', async () => {
  await withReader('<p>Pick the <span id="word">blanket</span>.</p>', async (page, library, context) => {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    await worker.evaluate((timestamp) => { Date.now = () => timestamp }, new Date(2026, 5, 1, 12).getTime())
    await selectText(page, '#word')
    await save(page)
    await addHistoricalDuplicate(library, '2026-06-02')
    const firstDay = library.locator('.date-group').filter({ has: library.getByRole('heading', { name: '2026-06-01' }) })
    const secondDay = library.locator('.date-group').filter({ has: library.getByRole('heading', { name: '2026-06-02' }) })
    const firstCard = firstDay.getByRole('heading', { name: 'blanket' })
    const secondCard = secondDay.getByRole('heading', { name: 'blanket' })
    await expect(firstCard).toBeVisible()
    await expect(secondCard).toBeVisible()
    await library.getByRole('button', { name: '收起全部 2026-06-01' }).click()
    await expect(firstCard).toBeHidden()
    await expect(secondCard).toBeVisible()
    const selected = await downloadPackage(library, '导出 2026-06-01')
    const search = library.getByRole('searchbox', { name: '搜索词本' })
    await search.fill('BLANKET')
    await expect(firstCard).toBeVisible()
    await expect(secondCard).toBeVisible()
    await search.fill('no matching entry')
    await expect(library.getByText('未找到匹配的收录。')).toBeVisible()
    await expect(secondCard).toHaveCount(0)
    const all = await downloadPackage(library, '导出全部')
    await search.clear()
    await expect(firstCard).toBeHidden()
    expect(selected.name).toMatch(/\.apkg$/)
    const selectedNotes = await packageNotes(selected.file)
    const allNotes = await packageNotes(all.file)
    expect(selectedNotes).toHaveLength(1)
    expect(allNotes.map((note) => note.fields[0])).toEqual(['blanket', 'blanket'])
    expect(new Set(allNotes.map((note) => note.guid)).size).toBe(2)
    expect(allNotes.map((note) => note.guid)).toContain(selectedNotes[0].guid)
    await library.getByRole('button', { name: '展开全部 2026-06-01' }).click()
    await expect(firstCard).toBeVisible()
    await expect(secondCard).toBeVisible()
    await expect(library.getByRole('link', { name: '下载牌组包' })).toHaveCount(0)
    await expect(library.getByText(/^已生成 \d+ 条记录。$/)).toHaveCount(0)
    verifyInAnki('dates', selected.file, all.file)
  })
})

test('切回词本时，首次点击即可展开或收起日期记录', async () => {
  await withReader('<p>Pick the <span id="word">blanket</span>.</p>', async (page, library) => {
    await selectText(page, '#word')
    await save(page)

    const cards = library.getByRole('heading', { name: 'blanket', exact: true })
    await expect(cards).toHaveCount(1)
    for (const label of ['收起全部', '展开全部']) {
      const button = library.getByRole('button', { name: new RegExp(label) })
      await expect(button).toBeVisible()
      const bounds = (await button.boundingBox())!
      await library.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      await library.mouse.down()
      await library.evaluate(async () => {
        window.dispatchEvent(new Event('focus'))
        // 等焦点触发的存储读取完成后再松开鼠标。
        await chrome.storage.local.get(null)
      })
      await library.mouse.up()
      if (label === '收起全部') {
        await expect(cards).toHaveCount(0)
        const heading = await library.getByRole('heading', { name: /^\d{4}-\d{2}-\d{2}（1）$/ }).textContent()
        const date = heading?.split('（')[0]
        await addHistoricalDuplicate(library, date!)
        await expect(library.locator('.entry-card')).toHaveCount(2)
        await expect(cards).toHaveCount(0)
      } else {
        await expect(cards).toHaveCount(2)
      }
    }
  })
})

test('选择一个义项，缩略状态标出中译，词本支持改选并继续导出全部义项', async () => {
  await withReader('<p>Pick the <span id="word">blanket</span>.</p>', async (page, library, context) => {
    await context.route('**/api/dictionary/en-cn/blanket', (route) => route.fulfill({ json: blanketEntry }))
    await selectText(page, '#word')
    await page.getByRole('button', { name: '查词', exact: true }).click()
    const panel = page.getByRole('region', { name: '查词结果' })
    await expect(panel.getByText('毯子', { exact: true })).toBeVisible()
    await expect(panel.getByText('覆盖层', { exact: true })).toBeVisible()
    await expect(panel.getByText('A layer that covers something.')).toBeHidden()
    const compactFirst = panel.getByRole('radio', { name: 'noun 毯子', exact: true })
    const compactSecond = panel.getByRole('radio', { name: 'noun 覆盖层', exact: true })
    await expect(compactFirst).toBeChecked()
    await panel.getByText('覆盖层', { exact: true }).click()
    await expect(compactSecond).toBeChecked()
    await expect(compactFirst).not.toBeChecked()
    await expect(panel).toHaveCSS('opacity', '1')
    const compactBounds = (await panel.boundingBox())!
    await panel.getByRole('button', { name: '详情' }).click()
    await expect(panel).toHaveCSS('width', '420px')
    const detailBounds = (await panel.boundingBox())!
    expect({ x: detailBounds.x, y: detailBounds.y }).toEqual({ x: compactBounds.x, y: compactBounds.y })
    const first = panel.getByRole('radio', { name: /A thick cover/ })
    const second = panel.getByRole('radio', { name: /A layer/ })
    await expect(second).toBeChecked()
    await panel.getByText(/A thick cover for warmth/).click()
    await expect(first).toBeChecked()
    await expect(second).not.toBeChecked()
    await panel.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(compactFirst).toBeChecked()
    await expect(panel.getByText('A layer that covers something.')).toBeHidden()
    await panel.getByText('覆盖层', { exact: true }).click()
    await panel.getByRole('button', { name: '收录', exact: true }).click()
    const record = library.locator('#entries li').filter({ hasText: 'blanket' })
    const summary = record.locator('.sense-summary')
    await expect(summary.getByText('noun', { exact: true })).toBeVisible()
    await expect(summary.getByText('覆盖层', { exact: true })).toBeVisible()
    const changeSense = record.getByRole('button', { name: '更换义项' })
    const chooser = record.getByRole('group', { name: '选择与原句匹配的释义' })
    await changeSense.click()
    await expect(chooser.getByRole('button', { name: /noun A layer/, pressed: true })).toBeVisible()
    await record.getByRole('button', { name: '收起义项' }).click()
    await expect(chooser).toBeHidden()
    await changeSense.click()
    await chooser.getByRole('button', { name: /noun A thick cover/, pressed: false }).click()
    await expect(chooser).toBeHidden()
    await expect(changeSense).toBeEnabled()
    await expect(library.getByRole('dialog')).toBeHidden()
    await expect(summary.getByText('毯子', { exact: true })).toBeVisible()
    await library.reload()
    await expect(summary.getByText('毯子', { exact: true })).toBeVisible()
    const exported = await downloadPackage(library, '导出全部')
    const [note] = await packageNotes(exported.file)
    expect(note.fields[2]).toContain('A thick cover for warmth.')
    expect(note.fields[2]).toContain('A layer that covers something.')
  })
})

test('网页只高亮划选的位置，刷新后恢复并显示改选后的释义预览', async () => {
  await withReader('<p>Pick the <span id="other">blanket</span>.</p><p>Later that day.</p><p>Pick the <span id="word">blanket</span>.</p>', async (page, library, context) => {
    await context.route('**/api/dictionary/en-cn/blanket', (route) => route.fulfill({ json: blanketEntry }))
    await selectText(page, '#word')
    await save(page)
    await page.getByRole('button', { name: '关闭查词卡片' }).click()
    const highlight = page.getByRole('button', { name: '查看释义 blanket' })
    await expect(highlight).toHaveCount(1)
    const word = (await page.locator('#word').boundingBox())!
    expect((await highlight.boundingBox())!.y).toBeCloseTo(word.y, 0)

    await page.reload()
    await expect(highlight).toHaveCount(1)
    await page.evaluate(() => { location.hash = 'reading' })
    await expect(highlight).toHaveCount(1)
    expect((await highlight.boundingBox())!.y).toBeCloseTo(word.y, 0)
    const preview = page.getByRole('region', { name: '释义预览' })
    await page.locator('#other').click()
    await expect(preview).toBeHidden()
    await page.locator('#word').click()
    await expect(preview.getByText('A thick cover for warmth.', { exact: false })).toBeVisible()
    const remove = preview.getByRole('button', { name: '删除 blanket' })
    await expect(remove).toBeVisible()

    await library.getByRole('button', { name: '更换义项' }).click()
    await library.getByRole('button', { name: /noun A layer/ }).click()
    await expect(preview.getByText('覆盖层', { exact: true })).toBeVisible()

    const heading = (await preview.getByRole('heading').boundingBox())!
    await page.mouse.move(heading.x + 15, heading.y + 8)
    await page.mouse.down()
    await page.mouse.move(heading.x + 85, heading.y + 48, { steps: 5 })
    await page.mouse.up()
    expect((await preview.boundingBox())!.x).toBeGreaterThan(heading.x + 30)
    await page.mouse.click(900, 20)
    await expect(preview).toBeHidden()

    await page.locator('#word').click()
    await expect(preview).toBeVisible()
    await page.mouse.move(900, 20)
    await expect(preview).toBeHidden({ timeout: 6500 })

    await page.locator('#word').click()
    await remove.click()
    await expect(preview).toBeHidden()
    await expect(highlight).toHaveCount(0)
    await expect(library.getByRole('heading', { name: '暂无收录' })).toBeVisible()
  })
})

test('高亮设置即时更新当前网页，返回词本恢复滚动位置', async () => {
  await withReader('<p>Pick the <span id="word">blanket</span>.</p>', async (page, library) => {
    await library.setViewportSize({ width: 360, height: 520 })
    await selectText(page, '#word')
    await save(page)
    await page.getByRole('button', { name: '关闭查词卡片' }).click()
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    const marker = page.getByRole('button', { name: '查看释义 blanket' })
    await expect(marker).toHaveCSS('background-color', /^rgba\(247, 202, 69,/)
    await page.locator('#word').click()
    const preview = page.getByRole('region', { name: '释义预览' })
    await expect(preview).toBeVisible()

    await library.evaluate(() => chrome.storage.local.set(Object.fromEntries(Array.from({ length: 20 }, (_, index) => [
      `entry:sample-${index}`,
      { id: `sample-${index}`, selection: `Sample ${index}`, date: '2026-11-01', createdAt: index },
    ]))))
    const records = library.getByRole('region', { name: '收录记录' })
    await expect(records.getByRole('heading', { name: 'Sample 19' })).toBeVisible()
    const originalScroll = await records.evaluate((element) => {
      element.scrollTop = 200
      return element.scrollTop
    })
    expect(originalScroll).toBeGreaterThan(0)
    await library.getByRole('button', { name: '设置' }).click()
    await expect(records).toBeHidden()
    const switcher = library.getByRole('switch', { name: '高亮词汇' })
    const highlighter = library.getByRole('group', { name: '高亮颜色' })
    const blue = highlighter.getByRole('radio', { name: '蓝', exact: true })
    await expect(switcher).toBeChecked()
    await expect(highlighter.getByRole('radio', { name: '琥珀' })).toBeChecked()
    await blue.check()
    await expect(marker).toHaveCSS('background-color', /^rgba\(50, 153, 237,/)
    await switcher.uncheck()
    await expect(marker).toHaveCount(0)
    await expect(preview).toBeHidden()
    await page.locator('#word').click()
    await expect(preview).toBeHidden()

    await library.getByRole('button', { name: '返回' }).click()
    await expect(records).toBeVisible()
    expect(await records.evaluate((element) => element.scrollTop)).toBe(originalScroll)
    await library.reload()
    await library.getByRole('button', { name: '设置' }).click()
    await expect(switcher).not.toBeChecked()
    await expect(blue).toBeChecked()
    await switcher.check()
    await expect(marker).toHaveCSS('background-color', /^rgba\(50, 153, 237,/)
  })
})

test('Ctrl 点击可翻译可聚焦页面区域中的标题，链接仍打开新标签页', async () => {
  await withReader(`<main tabindex="-1"><section tabindex="0">
    <h3>Add <strong id="heading-word">collaborators</strong> to this repository</h3>
    <p>Read the <a href="#details" id="link">repository details</a>.</p>
  </section></main>`, async (page, library, context) => {
    await context.route('https://edge.microsoft.com/translate/translatetext?**', (route) =>
      route.fulfill({ json: [{ translations: [{ text: '向此仓库添加协作者' }] }] }))
    await library.getByRole('button', { name: '设置' }).click()
    await library.getByRole('switch', { name: '段落翻译' }).check()
    const heading = page.locator('h3')
    await page.locator('#heading-word').hover()
    await expect(heading).toHaveCSS('outline-style', 'dashed')
    await page.locator('#heading-word').click({ modifiers: ['Control'] })
    await expect(page.locator('h3 + glean2anki-translation')).toHaveText('向此仓库添加协作者')

    const opened = context.waitForEvent('page')
    await page.locator('#link').click({ modifiers: ['Control'] })
    await expect(await opened).toHaveURL(/#details$/)
    await expect(heading).toHaveCSS('outline-style', 'none')
    await expect(page.locator('glean2anki-translation')).toHaveCount(1)
  })
})

test('全文和段落共用双语译文，切换服务后仍能从原文收录', async () => {
  await withReader(`<main>
    <p id="first" style="color: #283451">Pick the <span id="word">blanket</span>.</p>
    <p id="second">This is the next paragraph.<span class="wupage-translation">其他扩展的译文</span></p>
    <nav><p>Open the navigation menu.</p></nav>
    <div style="height: 1400px"></div>
    <p id="last">Read the last paragraph.</p>
  </main>`, async (page, library, context) => {
    const edgeTexts: string[] = []
    await context.route('https://edge.microsoft.com/translate/translatetext?**', (route) => {
      const texts = route.request().postDataJSON() as string[]
      edgeTexts.push(...texts)
      return route.fulfill({ json: texts.map((_, index) => ({ translations: [{ text: `Edge 译文 ${index}` }] })) })
    })
    await context.route('https://clients5.google.com/translate_a/t?**', (route) => {
      const texts = new URL(route.request().url()).searchParams.getAll('q')
      return route.fulfill({ json: texts.map(() => 'Google 译文') })
    })
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    await worker.evaluate(() => chrome.contextMenus.update('translate-page', { enabled: true }))
    const toggle = async () => {
      await page.bringToFront()
      return library.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true })
        return chrome.tabs.sendMessage(tab.id!, { action: 'toggle-page-translation' })
      })
    }
    const first = page.locator('#first + glean2anki-translation')
    const last = page.locator('#last + glean2anki-translation')
    await library.getByRole('button', { name: '设置' }).click()
    const provider = library.getByRole('combobox', { name: '翻译服务' })
    const paragraph = library.getByRole('switch', { name: '段落翻译' })
    const learning = library.getByRole('switch', { name: '学习模式' })
    const colors = library.getByRole('group', { name: '翻译颜色' })
    const defaultColor = colors.getByRole('radio', { name: '默认', exact: true })
    const blue = colors.getByRole('radio', { name: '蓝', exact: true })
    await expect(provider).toHaveValue('edge')
    await expect(paragraph).not.toBeChecked()
    await expect(learning).not.toBeChecked()
    await paragraph.check()

    expect(await toggle()).toBe(true)
    await expect(first).toHaveText(/Edge 译文/)
    await expect(defaultColor).toBeChecked()
    await expect(first).toHaveCSS('color', 'rgb(40, 52, 81)')
    await blue.check()
    await expect(first).toHaveCSS('color', 'rgb(66, 108, 147)')
    await expect(page.locator('#first')).toHaveCSS('color', 'rgb(40, 52, 81)')
    await expect(first).toHaveCSS('filter', 'none')
    await learning.check()
    await page.mouse.move(0, 0)
    await expect(first).toHaveCSS('filter', 'blur(5px)')
    await first.hover()
    await expect(first).toHaveCSS('filter', 'none')
    await page.mouse.move(0, 0)
    await expect(first).toHaveCSS('filter', 'blur(5px)')
    await expect(page.locator('#second + glean2anki-translation')).toBeVisible()
    expect(edgeTexts).toContain('This is the next paragraph.')
    expect(edgeTexts).not.toContain('Open the navigation menu.')
    expect(edgeTexts).not.toContain('Read the last paragraph.')

    await page.locator('#first').click({ modifiers: ['Control'] })
    await expect(first).toHaveCount(0)
    await page.locator('#last').scrollIntoViewIfNeeded()
    await expect(last).toBeVisible()
    await page.locator('#first').scrollIntoViewIfNeeded()
    await expect(first).toHaveCount(0)
    await page.locator('#first').click({ modifiers: ['Control'] })
    await expect(first).toBeVisible()
    expect(await toggle()).toBe(false)
    await expect(page.locator('glean2anki-translation')).toHaveCount(0)

    await provider.selectOption('google')
    await expect.poll(() => library.evaluate(async () => (await chrome.storage.local.get('setting:translation-provider'))['setting:translation-provider'])).toBe('google')
    await page.locator('#first').click({ modifiers: ['Control'] })
    await expect(first).toHaveText('Google 译文')
    await expect(first).toHaveCSS('color', 'rgb(66, 108, 147)')
    await defaultColor.check()
    await expect(first).toHaveCSS('color', 'rgb(40, 52, 81)')
    await expect(first).toHaveCSS('filter', 'blur(5px)')
    await learning.uncheck()
    await expect(first).toHaveCSS('filter', 'none')
    await selectText(page, '#word')
    await save(page)
    await expect(page.getByRole('button', { name: '查看释义 blanket' })).toBeVisible()
    const source = await library.evaluate(async () => {
      const entry = Object.entries(await chrome.storage.local.get(null)).find(([key]) => key.startsWith('entry:'))?.[1] as Entry
      return entry.sentence?.text
    })
    expect(source).toBe('Pick the blanket.')
  })
})

test('搜索结果的双层翻转保持标题译文正向并排在原文下方', async () => {
  await withReader(`<style>.result { display: flex } .result-order, .result-title { transform: scaleY(-1) }</style>
    <main><div class="result"><span class="result-order"><a href="#result"><h3 class="result-title"><span id="original-title">Meaning of take off in English</span></h3></a></span></div></main>`,
  async (page, _library, context) => {
    await context.route('https://edge.microsoft.com/translate/translatetext?**', (route) =>
      route.fulfill({ json: [{ translations: [{ text: 'take off 的英文含义' }] }] }))
    await page.getByRole('button', { name: '翻译本页' }).click()
    const translation = page.locator('glean2anki-translation')
    await expect(translation).toHaveText('take off 的英文含义')
    expect(await translation.evaluate((element) => {
      let scale = 1
      for (let parent: Element | null = element; parent; parent = parent.parentElement) {
        const transform = getComputedStyle(parent).transform
        if (transform !== 'none') scale *= new DOMMatrixReadOnly(transform).m22
      }
      return scale
    })).toBe(1)
    const original = (await page.locator('#original-title').boundingBox())!
    expect((await translation.boundingBox())!.y).toBeGreaterThan(original.y + original.height)
  })
})

test('桌面悬浮球随拖动换边，快捷设置同步且普通点击切换全文翻译', async () => {
  await withReader('<main><p id="text">Open the window.</p></main>', async (page, library, context) => {
    await context.route('https://edge.microsoft.com/translate/translatetext?**', (route) =>
      route.fulfill({ json: [{ translations: [{ text: '打开窗户。' }] }] }))
    const ball = page.getByRole('button', { name: '翻译本页' })
    const menu = page.getByRole('region', { name: '快捷设置' })
    const dock = page.locator('.translation-ball')
    await expect(ball).toBeVisible()
    await expect(ball.locator('img')).toHaveJSProperty('naturalWidth', 512)
    await expect(dock).toHaveAttribute('data-side', 'right')
    const restingColor = await ball.evaluate((element) => getComputedStyle(element).backgroundColor)
    await ball.hover()
    await expect(ball).toHaveCSS('background-color', restingColor)
    await expect(menu.getByRole('switch')).toHaveCount(3)
    await menu.getByRole('switch', { name: '高亮词汇' }).uncheck()
    await library.getByRole('button', { name: '设置' }).click()
    await expect(library.getByRole('switch', { name: '高亮词汇' })).not.toBeChecked()
    await page.locator('#text').click()
    await expect(menu).toBeHidden()
    await ball.hover()
    await expect(menu).toBeVisible()
    const rect = (await ball.boundingBox())!
    const width = page.viewportSize()!.width
    await page.mouse.move(Math.min(width - 2, rect.x + rect.width / 2), rect.y + rect.height / 2)
    await page.mouse.down()
    await page.mouse.move(70, 200, { steps: 5 })
    await expect(menu).toBeHidden()
    await page.mouse.up()
    await expect(dock).toHaveAttribute('data-side', 'left')
    await expect(ball).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(() => library.evaluate(async () => (await chrome.storage.local.get('setting:floating-ball-position'))['setting:floating-ball-position'])).toMatchObject({ side: 'left' })

    await page.reload()
    await expect(dock).toHaveAttribute('data-side', 'left')
    await ball.click()
    await expect(page.locator('glean2anki-translation')).toHaveText('打开窗户。')
    await page.getByRole('button', { name: '关闭本页翻译' }).click()
    await expect(page.locator('glean2anki-translation')).toHaveCount(0)
    const setting = library.getByRole('switch', { name: '悬浮球' })
    await expect(setting).toBeChecked()
    await setting.uncheck()
    await expect(dock).toBeHidden()
  })
})

test('短语和句子直接翻译，词本和 Anki 保留所收录的译文', async () => {
  await withReader('<p>Please <span id="phrase">Take Off</span> your shoes.</p><p id="colon">Take off commonly refers to:</p><p id="sentence">I can open the window.</p>', async (page, library, context) => {
    const translations: Record<string, string> = {
      'Take Off': '脱下',
      'Take off commonly refers to:': 'Take off 通常指的是：',
      'I can open the window': '我可以打开窗户。',
    }
    const selections: string[] = []
    await context.route('https://clients5.google.com/translate_a/t?**', (route) => {
      const texts = new URL(route.request().url()).searchParams.getAll('q')
      selections.push(...texts)
      return route.fulfill({ json: texts.map((text) => translations[text]) })
    })
    const existingId = '00000000-0000-0000-0000-000000000001'
    await library.evaluate(({ url, id }) => chrome.storage.local.set({
      [`entry:${id}`]: { id, selection: 'Take off commonly refers to:', source: { url }, date: '2026-06-01', createdAt: 1 },
    }), { url: page.url(), id: existingId })
    await library.getByRole('button', { name: '设置' }).click()
    await library.getByRole('combobox', { name: '翻译服务' }).selectOption('google')
    await library.getByRole('switch', { name: '学习模式' }).check()
    await expect(page.locator('html')).toHaveAttribute('data-glean2anki-learning-mode', '')
    await library.getByRole('button', { name: '返回' }).click()
    for (const [selector, text] of [
      ['#phrase', 'Take Off'], ['#colon', 'Take off commonly refers to:'], ['#sentence', 'I can open the window'],
    ]) {
      await selectText(page, selector, 0, text.length)
      const magnifier = page.getByRole('button', { name: '翻译选区', exact: true })
      await expect(magnifier.locator('svg')).toBeVisible()
      await magnifier.click()
      await page.mouse.move(0, 0)
      const card = page.getByRole('region', { name: '选区翻译结果' })
      await expect(card.locator('.selection-translation-text')).toHaveText(translations[text])
      await expect(card.locator('.selection-translation-text')).toHaveCSS('filter', 'none')
      await expect(card.locator('.original')).toHaveText(text)
      await expect(card.getByRole('heading')).toHaveCount(0)
      await expect(card.getByRole('button', { name: '用翻译服务' })).toHaveCount(0)
      await card.getByRole('button', { name: '收录', exact: true }).click()
      await expect(card.getByRole('button', { name: '已收录', exact: true })).toBeDisabled()
      await card.getByRole('button', { name: '关闭查词卡片' }).click()
    }
    expect(selections).toEqual(Object.keys(translations))
    await library.reload()
    for (const [text, translation] of Object.entries(translations)) {
      const card = library.locator('.entry-card').filter({ has: library.getByRole('heading', { name: text, exact: true }) })
      await expect(card.locator('.entry-translation')).toHaveText(translation)
    }
    await expect(library.locator(`[data-entry-id="${existingId}"] .entry-translation`)).toHaveText(translations['Take off commonly refers to:'])
    const exported = await downloadPackage(library, '导出全部')
    const notes = await packageNotes(exported.file)
    expect(notes).toHaveLength(3)
    for (const { fields } of notes) expect(fields[2]).toContain(translations[fields[0]])
  })
})

test('显示英译会更新缩略划词卡，详情仍可单独打开', async () => {
  await withReader('<p>Pick the <span id="first">blanket</span>.</p><p>Use the <span id="second">layer</span>.</p>', async (page, library, context) => {
    await context.route('**/api/dictionary/en-cn/blanket', (route) => route.fulfill({ json: blanketEntry }))
    await context.route('**/api/dictionary/en-cn/layer', (route) => route.fulfill({ json: { ...blanketEntry, word: 'layer' } }))
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    await library.getByRole('button', { name: '设置' }).click()
    const showEnglish = library.getByRole('switch', { name: '显示英译' })
    await expect(showEnglish).not.toBeChecked()
    const card = page.getByRole('region', { name: '查词结果' })
    const magnifier = page.getByRole('button', { name: '查词', exact: true })
    await selectText(page, '#first')
    await expect(magnifier).toBeVisible()
    await expect(card).toBeHidden()
    await magnifier.click()
    const definition = card.getByText('A thick cover for warmth.')
    await expect(card.getByText('毯子', { exact: true })).toBeVisible()
    await expect(definition).toBeHidden()
    await showEnglish.check()
    await expect(definition).toBeVisible()
    await expect(card.getByRole('button', { name: '详情' })).toHaveAttribute('aria-expanded', 'false')
    await worker.evaluate((time) => { Date.now = () => time }, Date.now() + 4000)
    await selectText(page, '#second')
    await magnifier.click()
    await expect(card.getByRole('heading', { name: 'layer' })).toBeVisible()
    await expect(definition).toBeVisible()
    await expect(card.getByRole('button', { name: '详情' })).toHaveAttribute('aria-expanded', 'false')

    await showEnglish.uncheck()
    await expect(definition).toBeHidden()
    await card.getByRole('button', { name: '详情' }).click()
    await expect(definition).toBeVisible()
    await expect(card.getByRole('button', { name: '关闭', exact: true })).toHaveAttribute('aria-expanded', 'true')
    await card.getByRole('button', { name: '关闭查词卡片' }).click()
    await selectText(page, '#first')
    await magnifier.click()
    await expect(card.getByRole('button', { name: '详情' })).toHaveAttribute('aria-expanded', 'false')
    await expect(definition).toBeHidden()
  })
})

test('旧记录显示第一条释义和暂无释义，遇到重复原句时跳过高亮', async () => {
  await withReader('<p>Pick the blanket.</p><p>Pick the blanket.</p><p>Bring the <span id="quilt">quilt</span> along.</p><p>Hold the <span id="cover">cover</span> here.</p>', async (page, library) => {
    await library.evaluate(async (url) => {
      const base = { date: '2026-06-01', createdAt: Date.now(), source: { url, title: 'Reading sample' } }
      const entries: Entry[] = [
        { ...base, id: 'ambiguous', selection: 'blanket', sentence: { text: 'Pick the blanket.', start: 9, end: 16 } },
        { ...base, id: 'quilt', selection: 'quilt', sentence: { text: 'Bring the quilt along.', start: 10, end: 15 },
          dictionary: { headword: 'quilt', phonetics: {}, forms: [], senses: [
            { partOfSpeech: 'noun', grammar: '', definition: 'A warm bed cover.', translation: '被子', examples: [] },
          ] } },
        { ...base, id: 'cover', selection: 'cover', sentence: { text: 'Hold the cover here.', start: 9, end: 14 } },
      ]
      await chrome.storage.local.set(Object.fromEntries(entries.map((entry) => [`entry:${entry.id}`, entry])))
    }, page.url())
    await expect(library.getByText('被子', { exact: true })).toBeVisible()
    await expect(library.getByText('默认义项')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '查看释义 quilt' })).toBeVisible()
    await expect(page.getByRole('button', { name: '查看释义 blanket' })).toHaveCount(0)
    await page.locator('#quilt').click()
    const preview = page.getByRole('region', { name: '释义预览' })
    await expect(preview.getByText('默认义项')).toHaveCount(0)
    await expect(preview.getByText('被子')).toBeVisible()
    await page.locator('#cover').click()
    await expect(preview.getByText('暂无释义')).toBeVisible()
  })
})

test('带临时验证参数的旧条目在正常阅读网址恢复高亮', async () => {
  await withReader('<p>Reader fixture</p>', async (page, library) => {
    const source = 'https://www.ao3-cn.com/works/123'
    await page.route(`${source}*`, (route) => route.fulfill({
      contentType: 'text/html', body: '<p>Pick the blanket.</p>',
    }))
    await library.evaluate(async (url) => {
      const entry: Entry = {
        id: 'previous', selection: 'blanket', date: '2026-11-22', createdAt: 1,
        sentence: { text: 'Pick the blanket.', start: 9, end: 16 },
        anchor: { before: '\u0000', after: '\u0000', occurrence: 0, count: 1 },
        source: { title: 'Reading sample', url: `${url}?__cf_chl_tk=expired-fixture` },
      }
      await chrome.storage.local.set({ 'entry:previous': entry })
    }, source)
    await page.goto(`${source}?view_adult=true`)
    await expect(page.getByRole('button', { name: '查看释义 blanket' })).toBeVisible()
    await expect(library.getByRole('link', { name: 'Reading sample' })).toHaveAttribute('href', source)
  })
})

test('同一网址前后内容更新后仍能恢复唯一原句的高亮', async () => {
  const sentence = '<p>She folded the <span id="word">blanket</span> before packing.</p>'
  await withReader(`<p>Original heading</p>${sentence}<p>Original footer</p>`, async (page, library) => {
    await selectText(page, '#word')
    await save(page)
    const highlight = page.getByRole('button', { name: '查看释义 blanket' })
    await expect(highlight).toBeVisible()

    const url = page.url()
    const body = `<p>Updated heading</p>${sentence}<p>Updated footer</p>`
    await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body }))
    await page.reload()
    await expect(library.getByRole('heading', { name: 'blanket' })).toBeVisible()
    await expect(highlight).toBeVisible()

    await page.locator('#word').evaluate((word) => {
      const duplicate = word.closest('p')!.cloneNode(true) as HTMLParagraphElement
      duplicate.querySelector('#word')!.removeAttribute('id')
      document.body.append(duplicate)
    })
    await expect(highlight).toHaveCount(0)
  })
})

test('跨换行划选的短语能恢复高亮，并从任一行打开释义预览', async () => {
  await withReader('<p id="phrase">sit<br><span id="last">down</span></p>', async (page, _library, context) => {
    await context.route('https://edge.microsoft.com/translate/translatetext?**', (route) =>
      route.fulfill({ json: [{ translations: [{ text: '坐下' }] }] }))
    await page.locator('#phrase').evaluate((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
    })
    await save(page)
    await page.reload()
    await expect(page.getByRole('button', { name: '查看释义 sit down' })).toBeVisible()
    await page.locator('#last').click()
    const preview = page.getByRole('region', { name: '释义预览' })
    await expect(preview.getByRole('heading', { name: 'sit down' })).toBeVisible()
    await expect(preview.getByText('坐下')).toBeVisible()
  })
})

test('高亮随滚动容器裁剪，原选区被移除后不会跳到别处', async () => {
  await withReader('<div id="scroll" style="margin-top:100px;height:25px;overflow:auto"><div id="old">Original <span id="word">blanket</span> is here</div><div style="height:90px">More text</div></div><p id="new">Another section.</p>', async (page) => {
    await selectText(page, '#word')
    await save(page)
    const highlight = page.getByRole('button', { name: '查看释义 blanket' })
    await expect(highlight).toBeVisible()
    await page.locator('#scroll').evaluate((element) => { element.scrollTop = 40 })
    await expect(highlight).toBeHidden()
    await page.locator('#scroll').evaluate((element) => { element.scrollTop = 0 })
    await expect(highlight).toBeVisible()
    await page.evaluate(() => {
      document.querySelector('#old')!.textContent = 'This content was removed.'
      document.querySelector('#new')!.textContent = 'A different section has a blanket'
    })
    await expect(highlight).toHaveCount(0)
  })
})

test('独立查词卡拖动后能换词，英美音标分列且收录按钮固定', async () => {
  await withReader('<div style="margin:100px 0">The <span id="word">blanket</span> is warm.</div><p>Another <span id="next">layer</span> is ready.</p>', async (page, _library, context) => {
    await context.route('**/api/dictionary/en-cn/blanket', (route) => route.fulfill({ json: {
      ...blanketEntry, pronunciation: [{ lang: 'us', pron: '/same/' }, { lang: 'uk', pron: '/same/' }],
      definition: Array.from({ length: 14 }, (_, index) => ({ text: `Definition ${index}`, translation: `释义 ${index}` })),
    } }))
    await context.route('**/api/dictionary/en-cn/layer', (route) => route.fulfill({ json: {
      word: 'layer', pronunciation: [{ lang: 'uk', pron: '/leɪə/' }], definition: [{ text: 'A covering.' }],
    } }))
    const audioRequests: string[] = []
    await context.route('https://dict.youdao.com/dictvoice?**', (route) => {
      const accent = new URL(route.request().url()).searchParams.get('type')!
      audioRequests.push(accent)
      return route.fulfill({ body: accent === '1' ? wavSilence() : Buffer.from('not a recording'), contentType: 'audio/mpeg' })
    })
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    const firstTime = Date.now()
    await worker.evaluate((value) => { Date.now = () => value }, firstTime)
    await selectText(page, '#word')
    await page.getByRole('button', { name: '查词', exact: true }).click()
    await expect(page.getByText('美 /same/')).toBeVisible()
    await expect(page.getByText('英 /same/')).toBeVisible()
    await expect(page.getByText('美 /same/').locator('..').getByRole('button', { name: '播放美' }).locator('svg')).toBeVisible()
    await expect(page.getByText('英 /same/').locator('..').getByRole('button', { name: '播放英' }).locator('svg')).toBeVisible()
    await expect(page.getByRole('button', { name: '播放英' })).toBeEnabled()
    await expect(page.getByRole('button', { name: '播放美' })).toHaveAttribute('title', '发音暂不可用')
    await expect(page.getByRole('button', { name: '播放美' })).toBeDisabled()
    await page.getByRole('button', { name: '播放英' }).click()
    expect([...audioRequests].sort()).toEqual(['1', '2'])
    const panel = page.getByRole('region', { name: '查词结果' })
    await expect(panel).toHaveCSS('opacity', '1')
    const title = (await page.getByRole('heading', { name: 'blanket' }).boundingBox())!
    const initial = (await panel.boundingBox())!
    await page.mouse.move(title.x + 4, title.y + 9)
    await page.mouse.down()
    await page.mouse.move(title.x + 124, title.y + 49, { steps: 8 })
    await page.mouse.up()
    const moved = (await panel.boundingBox())!
    expect(moved.x).toBeGreaterThan(initial.x + 100)
    expect(moved.y).toBeGreaterThan(initial.y + 25)
    const saveButton = page.getByRole('button', { name: '收录', exact: true })
    const beforeScroll = await saveButton.boundingBox()
    await expect(panel.locator('.panel-body')).toHaveCSS('scrollbar-width', 'none')
    await panel.locator('.panel-body').evaluate((element) => { element.scrollTop = element.scrollHeight })
    expect(await saveButton.boundingBox()).toEqual(beforeScroll)
    await page.mouse.click(900, 20)
    await expect(panel).toBeVisible()

    await worker.evaluate((value) => { Date.now = () => value }, firstTime + 4000)
    await selectText(page, '#next')
    await expect(page.getByRole('heading', { name: 'blanket' })).toBeVisible()
    await page.getByRole('button', { name: '查词', exact: true }).click()
    await expect(page.getByText('英 /leɪə/')).toBeVisible()
    await expect(page.getByText(/^美 \//)).toHaveCount(0)
    const updated = (await panel.boundingBox())!
    expect({ x: updated.x, y: updated.y }).toEqual({ x: moved.x, y: moved.y })
    await page.getByRole('button', { name: '关闭查词卡片' }).click()
    await expect(panel).toBeHidden()
  })
})

test('按词头和原句去重，跨页保留首次收录，允许同词异句和同句异词', async () => {
  await withReader('<p>The <span id="first">Blankets</span> were folded.</p><p><span id="verb">Pick</span> the <span id="second">blanket</span>.</p>', async (page, library, context) => {
    await context.route('**/api/dictionary/en-cn/blanket*', (route) => route.fulfill({ json: blanketEntry }))
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    const firstTime = Date.now()
    await worker.evaluate((value) => { Date.now = () => value }, firstTime)
    await selectText(page, '#first')
    await save(page)
    await addHistoricalDuplicate(library, '2026-06-01')

    await worker.evaluate((value) => { Date.now = () => value }, firstTime + 4000)
    await selectText(page, '#second')
    await page.getByRole('button', { name: '查词', exact: true }).click()
    await expect(page.getByRole('button', { name: '收录', exact: true })).toBeEnabled()
    await page.getByRole('button', { name: '收录', exact: true }).click()
    await selectText(page, '#verb')
    await save(page)

    await page.goto(page.url() + '?copy')
    await selectText(page, '#first')
    await page.getByRole('button', { name: '查词', exact: true }).click()
    const saved = page.getByRole('button', { name: '已收录', exact: true })
    await expect(saved).toBeDisabled()
    const deletions = library.getByRole('button', { name: '删除 blanket', exact: true })
    await expect(deletions).toHaveCount(3)
    await deletions.nth(1).click()
    await expect(deletions).toHaveCount(2)
    await expect(saved).toBeDisabled()
    await deletions.last().click()
    await expect(page.getByRole('button', { name: '收录', exact: true })).toBeEnabled()

    const secondTab = await context.newPage()
    await secondTab.goto(library.url())
    const capture = (tab: Page, selection: string, url = 'https://example.test/a', text?: string) =>
      tab.evaluate((capture) => chrome.runtime.sendMessage({ action: 'save', capture }), {
        selection, source: { url, title: '' }, sentence: text ? { text, start: 0, end: selection.length } : undefined,
      })
    const outcomes = await Promise.all([capture(library, 'Race  word'), capture(secondTab, 'race word')])
    expect(outcomes.map((result) => result.outcome).sort()).toEqual(['duplicate', 'saved'])
    expect((await capture(library, 'race word', 'https://example.test/a#section')).outcome).toBe('duplicate')
    expect((await capture(library, 'race word', 'https://example.test/b')).outcome).toBe('saved')
    expect((await capture(library, 'race word', 'https://example.test/a', 'Race word appeared.')).outcome).toBe('saved')
    await expect(library.getByRole('button', { name: /^删除 race\s+word$/i })).toHaveCount(3)
    const words = await library.evaluate(async () => {
      const text = 'They ran and run every day.'
      const first = await chrome.runtime.sendMessage({ action: 'save', capture: {
        selection: 'ran', dictionary: { headword: 'run' }, sentence: { text, start: 5, end: 8 },
      } })
      const second = await chrome.runtime.sendMessage({ action: 'save', capture: {
        selection: 'run', sentence: { text, start: 13, end: 16 },
      } })
      return [first.outcome, second.outcome]
    })
    expect(words).toEqual(['saved', 'saved'])
  })
})

test('词本直接删除一条收录，勾选日期后批量删除需要确认', async () => {
  await withReader('<p id="one">First word</p><p id="two">Second word</p><p id="three">Third word</p><p id="four">Fourth word</p>', async (page, library, context) => {
    await context.route('https://edge.microsoft.com/translate/translatetext?**', (route) =>
      route.fulfill({ json: [{ translations: [{ text: '译文' }] }] }))
    await expect(library.getByRole('heading', { name: '暂无收录' })).toBeVisible()
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    for (const [day, selector] of [[1, '#one'], [1, '#two'], [2, '#three'], [3, '#four']] as const) {
      await worker.evaluate((timestamp) => { Date.now = () => timestamp }, new Date(2026, 5, day, 12).getTime())
      await selectText(page, selector)
      await save(page)
    }
    const confirmation = library.getByRole('dialog')
    await library.getByRole('button', { name: '删除 First word', exact: true }).click()
    await expect(confirmation).toBeHidden()
    await expect(library.getByText('First word', { exact: true })).toHaveCount(0)
    await expect(library.getByText('Second word', { exact: true })).toBeVisible()
    await expect(library.getByRole('button', { name: '删除 2026-06-01', exact: true })).toHaveCount(0)
    await library.getByRole('checkbox', { name: '2026-06-01' }).check()
    await library.getByRole('button', { name: '批量删除' }).click()
    await expect(confirmation).toContainText('2026-06-01 的 1 条')
    await confirmation.getByRole('button', { name: '取消' }).click()
    await expect(library.getByText('Second word', { exact: true })).toBeVisible()
    await library.getByRole('button', { name: '批量删除' }).click()
    await confirmation.getByRole('button', { name: '确认删除' }).click()
    await expect(library.getByRole('heading', { name: '2026-06-01' })).toHaveCount(0)

    await library.getByRole('checkbox', { name: '2026-06-02' }).check()
    await library.getByRole('button', { name: '批量删除' }).click()
    await expect(confirmation).toContainText('2026-06-02 的 1 条')
    await confirmation.getByRole('button', { name: '确认删除' }).click()
    await expect(library.getByText('Third word', { exact: true })).toHaveCount(0)
    await expect(library.getByText('Fourth word', { exact: true })).toBeVisible()
    await library.getByRole('checkbox', { name: '2026-06-03' }).check()
    await library.getByRole('button', { name: '批量删除' }).click()
    await confirmation.getByRole('button', { name: '确认删除' }).click()
    await expect(library.getByRole('heading', { name: '暂无收录' })).toBeVisible()
  })
})

test('Anki 卡片按义项展示释义和例句，并保留原句词形', async () => {
  await withReader('<title>Reading &amp; notes</title><p>The <span id="word">blankets</span> covered the table.</p><p>Try <span id="fallback">otherword</span> now.</p>', async (page, library, context) => {
    await context.route('**/api/dictionary/en-cn/blankets', (route) => route.fulfill({ json: blanketEntry }))
    await selectText(page, '#word')
    await save(page)
    await selectText(page, '#fallback')
    await save(page)
    await expect(library.getByRole('heading', { name: 'otherword', exact: true })).toBeVisible()

    const result = await downloadPackage(library, '导出全部')
    const notes = await packageNotes(result.file)
    const full = notes.find((note) => note.fields[0] === 'blanket')
    expect(full).toBeDefined()
    expect(notes.some((note) => note.fields[0] === 'otherword')).toBe(true)
    const fields = full!.fields.join('\n')
    const example = 'A blanket of snow covered the fields.'
    expect(fields).toContain('<mark>blankets</mark> covered the table.')
    expect(fields).toContain('Reading &amp; notes')
    expect(fields).toContain('ˈblæŋ.kət')
    expect(fields).toContain('覆盖层')
    expect(fields).toContain(example)
    expect(fields).toContain('把毯子叠好。')
    expect(fields).not.toContain('Leave out')
    verifyInAnki('card', result.file)
  })
})

function mp3Silence(frameCount: number) {
  const frame = Buffer.alloc(417)
  frame.set([0xff, 0xfb, 0x90, 0x64])
  return Buffer.concat(Array.from({ length: frameCount }, () => frame))
}

function wavSilence() {
  const wav = Buffer.alloc(44 + 8000)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24)
  wav.writeUInt32LE(32000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)
  return wav
}

test('Anki 牌组包携带可离线点播的英美音频，重导保留模板口音', async () => {
  await withReader('<p>The <span id="word">blankets</span> were folded.</p>', async (page, library, context) => {
    await context.route('**/api/dictionary/en-cn/blankets', (route) => route.fulfill({ json: blanketEntry }))
    const accents: string[] = []
    let available = false
    await context.route('https://dict.youdao.com/dictvoice?**', async (route) => {
      const parameters = new URL(route.request().url()).searchParams
      expect(parameters.get('audio')).toBe('blanket')
      const type = parameters.get('type')!
      if (!available) {
        await route.fulfill({ status: 404 })
        return
      }
      accents.push(type)
      await route.fulfill({ body: type === '1' ? wavSilence() : mp3Silence(10), contentType: 'audio/mpeg' })
    })
    await selectText(page, '#word')
    await save(page)
    await expect(library.getByRole('heading', { name: 'blanket', exact: true })).toHaveCount(1)
    const missing = await downloadPackage(library, '导出全部')
    available = true
    const first = await downloadPackage(library, '导出全部')

    await addHistoricalDuplicate(library, '2026-06-02')
    await expect(library.getByRole('heading', { name: 'blanket', exact: true })).toHaveCount(2)
    available = false
    await library.reload()
    const next = await downloadPackage(library, '导出全部')
    const files = unzipSync(await readFile(next.file))
    const media = JSON.parse(Buffer.from(files.media).toString('utf8')) as Record<string, string>
    expect(accents.sort()).toEqual(['1', '2'])
    expect(Object.values(media)).toHaveLength(2)
    expect(Object.values(media)).toEqual(expect.arrayContaining([expect.stringMatching(/-us\.mp3$/), expect.stringMatching(/-uk\.wav$/)]))

    const { fields } = (await packageNotes(next.file))[0]
    expect(fields.filter((field) => field.startsWith('[sound:'))).toHaveLength(2)
    const controls = fields.find((field) => field.includes('<audio controls'))
    expect(controls).toBeDefined()
    for (const archiveKey of Object.keys(media)) {
      const duration = await library.evaluate(async (bytes) => {
        const context = new OfflineAudioContext(2, 44_100, 44_100)
        const decoded = await context.decodeAudioData(Uint8Array.from(bytes).buffer)
        return decoded.duration
      }, Array.from(files[archiveKey]))
      expect(duration).toBeGreaterThan(0)
    }
    const manual = await library.evaluate(async ({ html, recordings }) => {
      const container = document.createElement('div')
      container.innerHTML = html
      document.body.append(container)
      const played: string[] = []
      try {
        for (const control of container.querySelectorAll('audio')) {
          const name = control.getAttribute('src')!
          const bytes = Uint8Array.from(recordings[name])
          const url = URL.createObjectURL(new Blob([bytes], { type: name.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg' }))
          try {
            control.src = url
            control.muted = true
            await control.play()
            played.push(name)
          } finally {
            control.pause()
            URL.revokeObjectURL(url)
          }
        }
      } finally {
        container.remove()
      }
      return played
    }, { html: controls!, recordings: Object.fromEntries(Object.entries(media).map(([key, name]) => [name, Array.from(files[key])])) })
    expect(manual).toEqual(expect.arrayContaining(Object.values(media)))
    verifyInAnki('audio', missing.file, first.file, next.file)
  })
})

test('Anki 牌组包缺少一个口音时仍包含该词条和另一个口音', async () => {
  await withReader('<p>Pick those <span id="word">blankets</span>.</p>', async (page, library, context) => {
    await context.route('**/api/dictionary/en-cn/blankets', (route) => route.fulfill({ json: blanketEntry }))
    await context.route('https://dict.youdao.com/dictvoice?**', (route) => {
      const request = new URL(route.request().url())
      return request.searchParams.get('type') === '2'
        ? route.fulfill({ status: 404 })
        : route.fulfill({ body: mp3Silence(5), contentType: 'audio/mpeg' })
    })
    await selectText(page, '#word')
    await save(page)
    const result = await downloadPackage(library, '导出全部')
    const [{ fields }] = await packageNotes(result.file)
    expect(fields[0]).toBe('blanket')
    expect(fields.filter((field) => field.startsWith('[sound:'))).toEqual([expect.stringMatching(/-uk\.mp3\]$/)])
    expect(fields.join('')).not.toContain('-us.mp3')
  })
})

test('显示剑桥返回的词头和分开的义项，接口失败仍可收录', async () => {
  await withReader('<p>They <span id="word">detected</span> it. Later they tried to <span id="missing">unfamiliar</span> the signal.</p>', async (page, library, context) => {
    const queries: string[] = []
    const fixture = process.env.GLEAN2ANKI_CAMBRIDGE_FIXTURE
    const knownEntry = fixture ? JSON.parse(await readFile(fixture, 'utf8')) : {
      word: 'detect',
      definition: [
        { pos: 'verb', text: 'To notice a faint sign.', translation: '察觉' },
        { pos: 'verb', text: 'To measure a hidden signal.', translation: '探测' },
      ],
    }
    await context.route('https://dictionary-api.eliaschen.dev/api/dictionary/en-cn/**', async (route) => {
      const query = new URL(route.request().url()).pathname.split('/').at(-1)!
      queries.push(query)
      if (query !== 'detected') {
        await route.fulfill({ status: 404 })
        return
      }
      await route.fulfill({ json: knownEntry })
    })

    await selectText(page, '#word')
    await page.getByRole('button', { name: '查词', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'detect', exact: true })).toBeVisible()
    await expect(page.getByText('察觉')).toBeVisible()
    await expect(page.getByText('探测')).toBeVisible()
    expect(queries).toEqual(['detected'])
    await page.getByRole('button', { name: '收录', exact: true }).click()
    await expect(library.getByRole('heading', { name: 'detect', exact: true })).toBeVisible()

    await selectText(page, '#missing')
    await page.getByRole('button', { name: '查词', exact: true }).click()
    const status = page.getByRole('status')
    await expect(status).toHaveText(/查询间隔|未找到/)
    if ((await status.textContent())?.includes('查询间隔')) {
      await expect(async () => {
        await page.getByRole('button', { name: '重试查词' }).click()
        await expect(status).toHaveText(/未找到/, { timeout: 1000 })
      }).toPass({ intervals: [3200], timeout: 6500 })
    }
    await page.getByRole('button', { name: '收录', exact: true }).click()
    await expect(library.getByRole('heading', { name: 'unfamiliar', exact: true })).toBeVisible()
    expect(queries).toContain('unfamiliar')
  })
})

test('词典连接中断时仍能保存选区和原句', async () => {
  await withReader('<p>Try the <span id="word">blanket</span>.</p>', async (page, library, context) => {
    await context.route('**/api/dictionary/en-cn/blanket', (route) => route.abort())
    let fallbackRequests = 0
    await context.route('https://dict.youdao.com/jsonapi?**', (route) => {
      fallbackRequests++
      return route.fulfill({ status: 404 })
    })
    await selectText(page, '#word')
    await page.getByRole('button', { name: '查词', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('查词失败，可先收录。')
    expect(fallbackRequests).toBe(0)
    await page.getByRole('button', { name: '收录', exact: true }).click()
    await expect(library.locator('mark').locator('..')).toHaveText('Try the blanket.')
  })
})

test('剑桥无词条时使用有道，导出保留各义项的双语例句和可用音标', async () => {
  await withReader('<p>Walk to the <span id="bank">bank</span>.</p><p>Always <span id="debounce">debounce</span> that event.</p>', async (page, library, context) => {
    await context.route('**/api/dictionary/en-cn/debounce', (route) => route.fulfill({ json: { word: 'debounce', definition: [] } }))
    const fallbackQueries: string[] = []
    await context.route('https://dict.youdao.com/jsonapi?**', (route) => {
      const query = new URL(route.request().url()).searchParams.get('q')!
      fallbackQueries.push(query)
      if (query === 'debounce') return route.fulfill({ json: { ec: { word: { phone: 'di\'bauns', trs: [
        { tr: [{ l: { i: ['v. 防抖'] } }] },
      ] } } } })
      return route.fulfill({ json: {
        ec: { word: [{ ukphone: 'bæŋk', usphone: 'bæŋk', wfs: [{ wf: { name: '复数', value: 'banks' } }] }] },
        collins: { collins_entries: [{ headword: 'bank', entries: { entry: [{ tran_entry: [
          { pos_entry: { pos: 'N-COUNT' }, tran: 'A <b>bank</b> handles money &amp; savings. 银行',
            exam_sents: { sent: [{ eng_sent: 'I went to the bank.', chn_sent: '我去了银行。' }] } },
          { pos_entry: { pos: 'N-COUNT' }, tran: 'A raised edge along a river. 河岸',
            exam_sents: { sent: [{ eng_sent: 'We sat on the bank.', chn_sent: '我们坐在河岸上。' }] } },
        ] }] } }] },
      } })
    })

    await selectText(page, '#bank')
    await save(page)
    const card = page.getByRole('region', { name: '查词结果' })
    await expect(card.getByText('银行', { exact: true })).toBeVisible()
    await card.getByRole('button', { name: '详情' }).click()
    await expect(card.getByText('A bank handles money & savings.')).toBeVisible()

    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    await worker.evaluate((time) => { Date.now = () => time }, Date.now() + 4_000)
    await selectText(page, '#debounce')
    await save(page)
    await expect(card.getByText('防抖', { exact: true })).toBeVisible()
    await expect(card.getByText("/di'bauns/", { exact: true })).toBeVisible()
    expect(fallbackQueries).toEqual(['bank', 'debounce'])

    const exported = await downloadPackage(library, '导出全部')
    const notes = await packageNotes(exported.file)
    const bank = notes.find(({ fields }) => fields[0] === 'bank')!.fields
    expect(bank[1]).toContain('美 /bæŋk/')
    expect(bank[3]).toContain('复数 · banks')
    const [finance, river] = bank[2].split('</section>')
    expect(finance).toContain('我去了银行。')
    expect(river).toContain('我们坐在河岸上。')
    const debounce = notes.find(({ fields }) => fields[0] === 'debounce')!.fields
    expect(debounce[1]).toContain('/di&#39;bauns/')
    expect(debounce[2]).toContain('防抖')
    expect(debounce[2]).not.toContain('DEFINITION')
  })
})

test('Orion 安装包包含独立词本入口，触控流程可下载 Anki 牌组包', async () => {
  const archive = unzipSync(await readFile('dist/glean2anki-orion.zip'))
  const manifest = JSON.parse(Buffer.from(archive['manifest.json']).toString('utf8'))
  expect(manifest.permissions).not.toContain('sidePanel')
  expect(archive[manifest.action.default_popup]).toBeDefined()
  expect(archive['sql-wasm-browser.wasm']).toBeDefined()
  await withReader('<meta name="viewport" content="width=device-width, initial-scale=1"><p id="blanket">Pick the <span id="word">blanket</span>.</p><p id="sentence">Open the window.</p>', async (page, library, context) => {
    await context.route('https://edge.microsoft.com/translate/translatetext?**', (route) => {
      const texts: string[] = route.request().postDataJSON()
      return route.fulfill({ json: texts.map((text) => ({
        translations: [{ text: text === 'Open the window.' ? '打开窗户。' : '拿一条毯子。' }],
      })) })
    })
    await library.evaluate(() => chrome.storage.local.set({ 'setting:paragraph-translation': true }))
    await library.getByRole('button', { name: '设置' }).tap()
    const paragraph = library.getByRole('switch', { name: '段落翻译' })
    await expect(paragraph).toBeDisabled()
    await expect(paragraph).not.toBeChecked()

    await page.bringToFront()
    const ball = page.getByRole('button', { name: '翻译本页' })
    const menu = page.getByRole('region', { name: '快捷设置' })
    const rect = (await ball.boundingBox())!
    const touch = await context.newCDPSession(page)
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{
      x: Math.min(page.viewportSize()!.width - 2, rect.x + rect.width / 2), y: rect.y + rect.height / 2,
    }] })
    await expect(menu).toBeVisible()
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await touch.detach()
    await expect(menu.getByRole('switch')).toHaveCount(2)
    await expect(menu.getByRole('switch', { name: '段落翻译' })).toHaveCount(0)
    await expect(ball).toHaveAttribute('aria-pressed', 'false')
    await menu.getByRole('switch', { name: '学习模式' }).tap()
    await expect(menu.getByRole('switch', { name: '学习模式' })).toBeChecked()
    await page.locator('#word').tap()
    await expect(menu).toBeHidden()
    await ball.tap()
    const translation = page.locator('#blanket + glean2anki-translation')
    await expect(translation).toHaveText('拿一条毯子。')
    await expect(translation).toHaveCSS('filter', 'blur(5px)')
    await translation.tap()
    await expect(translation).toHaveCSS('filter', 'none')
    await translation.tap()
    await expect(translation).toHaveCSS('filter', 'blur(5px)')
    await page.getByRole('button', { name: '关闭本页翻译' }).tap()
    await expect(page.locator('glean2anki-translation')).toHaveCount(0)

    await selectText(page, '#sentence')
    await page.getByRole('button', { name: '翻译选区', exact: true }).tap()
    const card = page.getByRole('region', { name: '选区翻译结果' })
    const cardTranslation = card.locator('.selection-translation-text')
    await expect(cardTranslation).toHaveText('打开窗户。')
    await expect(cardTranslation).toHaveCSS('filter', 'none')
    await card.getByRole('button', { name: '关闭查词卡片' }).tap()

    const launcher = await context.newPage()
    await launcher.goto(new URL('launcher.html', library.url()).href)
    const newTab = context.waitForEvent('page')
    await launcher.getByRole('link', { name: '打开词本' }).tap()
    const independent = await newTab
    await expect(independent.getByRole('heading', { name: '词本' })).toBeVisible()

    await page.bringToFront()
    await selectText(page, '#word')
    await page.getByRole('button', { name: '查词', exact: true }).tap()
    await page.getByRole('button', { name: '收录', exact: true }).tap()
    await expect(page.getByRole('button', { name: '已收录', exact: true })).toBeDisabled()
    await independent.bringToFront()
    await expect(independent.getByRole('heading', { name: 'blanket', exact: true })).toBeVisible()
    await independent.getByRole('button', { name: '导出全部' }).tap()
    const link = independent.getByRole('link', { name: '下载牌组包' })
    await expect(link).toBeVisible()
    const downloaded = independent.waitForEvent('download')
    await link.tap()
    const file = await downloaded
    expect(file.suggestedFilename()).toMatch(/\.apkg$/)
    expect((await packageNotes(await file.path()))[0].fields[0]).toBe('blanket')
  }, 'orion')
})

test('主动收录单词和短语，在重开 Chrome 后仍按日期独立显示', async () => {
  await using profile = await mkdtempDisposable(join(tmpdir(), 'glean2anki-browser-'))
  const server = createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end('<title>Reading</title><p>Take a <span id="word">blanket</span> and <span id="phrase">sit down</span> here.</p>')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  let context: BrowserContext | undefined

  try {
    const browser = await launch(profile.path)
    context = browser.context
    await context.route('https://edge.microsoft.com/translate/translatetext?**', (route) =>
      route.fulfill({ json: [{ translations: [{ text: '坐下' }] }] }))
    const library = await context.newPage()
    await library.goto(`${browser.baseUrl}/library.html`)
    expect(await library.evaluate(() => chrome.sidePanel.getPanelBehavior())).toEqual({ openPanelOnActionClick: true })
    const page = await context.newPage()
    await page.goto(url)

    await selectText(page, '#word')
    await expect(library.getByText('暂无收录')).toBeVisible()
    await save(page)
    await selectText(page, '#phrase')
    await save(page)
    await selectText(page, '#word')
    await page.getByRole('button', { name: '查词', exact: true }).click()
    await expect(page.getByRole('button', { name: '已收录', exact: true })).toBeDisabled()
    await context.close()
    context = undefined

    const reopened = await launch(profile.path)
    context = reopened.context
    const reopenedLibrary = await context.newPage()
    await reopenedLibrary.goto(`${reopened.baseUrl}/library.html`)
    await expect(reopenedLibrary.getByRole('heading', { name: /^\d{4}-\d\d-\d\d（2）$/ })).toHaveCount(1)
    await expect(reopenedLibrary.getByRole('heading', { name: 'blanket', exact: true })).toHaveCount(1)
    await expect(reopenedLibrary.getByRole('heading', { name: 'sit down', exact: true })).toBeVisible()
  } finally {
    await context?.close()
    await new Promise<void>((done) => server.close(() => done()))
  }
})
