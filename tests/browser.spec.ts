import { expect, test, chromium, type BrowserContext, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempDisposable, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { AddressInfo } from 'node:net'
import { unzipSync } from 'fflate'
import initSqlJs from 'sql.js'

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
  await page.getByRole('button', { name: '查词', exact: true }).click()
  await page.getByRole('button', { name: '收录', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('已收录')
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

test('保留跨行内标签的完整长原句，并只突出实际选择的词', async () => {
  const beginning = 'The blankets wind around and around him, trapping his limbs further and nearly stuffing themselves in his mouth, before he manages to get his head free and notices the '
  const ending = ' still folded under the largest book on the table that he had dragged into the narrow hallway the night before.'
  const sample = ' wind around and around him, trapping his limbs further and nearly stuffing themselves in his mouth, before he manages to get his head free.'
  await withReader(`<title>Reading sample</title><p>First sentence. ${beginning}<a href="#"><strong id="word">blankets</strong></a>${ending} Final sentence.</p><p>The <b id="sample">blankets</b>${sample}</p><p id="fragment">fragment</p>`, async (page, library) => {
    await selectText(page, '#word')
    await save(page)
    await library.locator('summary').filter({ hasText: /^blankets$/ }).click()
    await expect(library.locator('mark')).toHaveText('blankets')
    await expect(library.locator('mark').locator('..')).toHaveText(`${beginning}blankets${ending}`)
    await expect(library.getByRole('link', { name: 'Reading sample' })).toHaveAttribute('href', page.url())

    await selectText(page, '#sample')
    await save(page)
    const entry = library.locator('details').filter({ hasText: `The blankets${sample}` })
    await entry.locator('summary').click()
    await expect(entry.locator('p')).toHaveText(`The blankets${sample}`)

    await selectText(page, '#fragment')
    await save(page)
    await expect(library.getByText('fragment', { exact: true })).toBeVisible()
  })
})

test('把称谓缩写和后面的文本保留在同一个原句中', async () => {
  await withReader('<p>The meeting can start. Dr. <span id="name">Smith</span> presents the report on Friday. Bring an extra copy.</p>', async (page, library) => {
    await selectText(page, '#name')
    await save(page)
    await library.locator('summary').filter({ hasText: /^Smith$/ }).click()
    await expect(library.locator('mark').locator('..')).toHaveText('Dr. Smith presents the report on Friday.')
  })
})

async function downloadPackage(library: Page, label: string) {
  const downloadEvent = library.waitForEvent('download')
  await library.getByRole('button', { name: label, exact: true }).click()
  await expect(library.getByText(/^已生成 \d+ 条记录。$/)).toBeVisible()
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

test('按日期导出 Anki 牌组包，重复导出保持笔记标识', async () => {
  await withReader('<p>Pick the <span id="word">blanket</span>.</p><p>Take the <span id="second">blanket</span>.</p>', async (page, library, context) => {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    for (const [day, selector] of [[1, '#word'], [2, '#second']] as const) {
      await worker.evaluate((timestamp) => { Date.now = () => timestamp }, new Date(2026, 5, day, 12).getTime())
      await selectText(page, selector)
      await save(page)
    }
    await library.getByRole('checkbox', { name: '2026-06-01' }).check()
    const selected = await downloadPackage(library, '导出所选日期')
    const all = await downloadPackage(library, '导出全部')
    expect(selected.name).toMatch(/\.apkg$/)
    const selectedNotes = await packageNotes(selected.file)
    const allNotes = await packageNotes(all.file)
    expect(selectedNotes).toHaveLength(1)
    expect(allNotes.map((note) => note.fields[0])).toEqual(['blanket', 'blanket'])
    expect(new Set(allNotes.map((note) => note.guid)).size).toBe(2)
    expect(allNotes.map((note) => note.guid)).toContain(selectedNotes[0].guid)
    verifyInAnki('dates', selected.file, all.file)
  })
})

test('Anki 卡片按义项展示释义和例句，并保留原句词形', async () => {
  await withReader('<title>Reading &amp; notes</title><p>The <span id="word">blankets</span> covered the table.</p><p>Try <span id="fallback">otherword</span> now.</p>', async (page, library, context) => {
    await context.route('**/api/dictionary/en-cn/blankets', (route) => route.fulfill({ json: blanketEntry }))
    await selectText(page, '#word')
    await save(page)
    await selectText(page, '#fallback')
    await save(page)
    await expect(library.locator('summary').filter({ hasText: /^otherword$/ })).toBeVisible()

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

test('Anki 牌组包携带可离线点播的英美音频，重导保留模板口音', async () => {
  await withReader('<p>The <span id="word">blankets</span> were folded.</p><p>Two <span id="second">blankets</span> were missing.</p>', async (page, library, context) => {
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
      await route.fulfill({ body: mp3Silence(type === '2' ? 10 : 15), contentType: 'audio/mpeg' })
    })
    await selectText(page, '#word')
    await save(page)
    await expect(library.locator('summary')).toHaveCount(1)
    const missing = await downloadPackage(library, '导出全部')
    available = true
    const first = await downloadPackage(library, '导出全部')

    await selectText(page, '#second')
    await save(page)
    await expect(library.locator('summary')).toHaveCount(2)
    available = false
    await library.reload()
    const next = await downloadPackage(library, '导出全部')
    const files = unzipSync(await readFile(next.file))
    const media = JSON.parse(Buffer.from(files.media).toString('utf8')) as Record<string, string>
    expect(accents.sort()).toEqual(['1', '2'])
    expect(Object.values(media)).toHaveLength(2)
    expect(Object.values(media)).toEqual(expect.arrayContaining([expect.stringMatching(/-us\.mp3$/), expect.stringMatching(/-uk\.mp3$/)]))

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
          const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }))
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
    await page.getByRole('button', { name: '查词' }).click()
    await expect(page.getByRole('heading', { name: 'detect', exact: true })).toBeVisible()
    await expect(page.getByText('察觉')).toBeVisible()
    await expect(page.getByText('探测')).toBeVisible()
    expect(queries).toEqual(['detected'])
    await page.getByRole('button', { name: '收录', exact: true }).click()
    await expect(library.locator('summary').filter({ hasText: /^detect$/ })).toBeVisible()

    await selectText(page, '#missing')
    await page.getByRole('button', { name: '查词' }).click()
    const status = page.getByRole('status')
    await expect(status).toHaveText(/查询间隔|未找到/)
    if ((await status.textContent())?.includes('查询间隔')) {
      await expect(async () => {
        await page.getByRole('button', { name: '重试查词' }).click()
        await expect(status).toHaveText(/未找到/, { timeout: 1000 })
      }).toPass({ intervals: [3200], timeout: 6500 })
    }
    await page.getByRole('button', { name: '收录', exact: true }).click()
    await expect(library.locator('summary').filter({ hasText: /^unfamiliar$/ })).toBeVisible()
    expect(queries).toContain('unfamiliar')
  })
})

test('词典连接中断时仍能保存选区和原句', async () => {
  await withReader('<p>Try the <span id="word">blanket</span>.</p>', async (page, library, context) => {
    await context.route('**/api/dictionary/en-cn/blanket', (route) => route.abort())
    await selectText(page, '#word')
    await page.getByRole('button', { name: '查词', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('查词失败，可先收录。')
    await page.getByRole('button', { name: '收录', exact: true }).click()
    await library.locator('summary').filter({ hasText: /^blanket$/ }).click()
    await expect(library.locator('mark').locator('..')).toHaveText('Try the blanket.')
  })
})

test('Orion 安装包包含独立词本入口，触控流程可下载 Anki 牌组包', async () => {
  const archive = unzipSync(await readFile('dist/glean2anki-orion.zip'))
  const manifest = JSON.parse(Buffer.from(archive['manifest.json']).toString('utf8'))
  expect(manifest.permissions).not.toContain('sidePanel')
  expect(archive[manifest.action.default_popup]).toBeDefined()
  expect(archive['sql-wasm-browser.wasm']).toBeDefined()
  await withReader('<meta name="viewport" content="width=device-width, initial-scale=1"><p>Pick the <span id="word">blanket</span>.</p>', async (page, library, context) => {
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
    await expect(page.getByRole('status')).toHaveText('已收录')
    await independent.bringToFront()
    await expect(independent.locator('summary')).toHaveText('blanket')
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
    await save(page)
    await context.close()
    context = undefined

    const reopened = await launch(profile.path)
    context = reopened.context
    const reopenedLibrary = await context.newPage()
    await reopenedLibrary.goto(`${reopened.baseUrl}/library.html`)
    await expect(reopenedLibrary.getByRole('heading', { name: /^\d{4}-\d\d-\d\d$/ })).toHaveCount(1)
    await expect(reopenedLibrary.locator('summary').filter({ hasText: /^blanket$/ })).toHaveCount(2)
    await expect(reopenedLibrary.locator('summary').filter({ hasText: /^sit down$/ })).toBeVisible()
  } finally {
    await context?.close()
    await new Promise<void>((done) => server.close(() => done()))
  }
})
