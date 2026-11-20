import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { strToU8, zipSync } from 'fflate'
import { backTemplate, cardStyles, frontTemplate } from '../src/anki/template.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version
const manifest = {
  manifest_version: 3,
  name: 'Glean2Anki',
  version,
  description: '收录英文网页词句并导出到 Anki。',
  permissions: ['storage', 'contextMenus'],
  host_permissions: ['https://dictionary-api.eliaschen.dev/*', 'https://dict.youdao.com/*',
    'https://edge.microsoft.com/*', 'https://clients5.google.com/*'],
  content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" },
  action: { default_title: '打开词本' },
  content_scripts: [{ matches: ['https://*/*', 'http://*/*'], css: ['translation.css'], js: ['content.js'] }],
}

const chromeDir = join(root, 'dist', 'chrome')
const orionDir = join(root, 'dist', 'orion')
const templateDir = join(root, 'dist', 'anki-template')
await Promise.all([chromeDir, orionDir, templateDir].map((directory) => mkdir(directory, { recursive: true })))

await build({
  absWorkingDir: root,
  entryPoints: { content: 'src/content.ts', background: 'src/background.ts', library: 'src/library.ts' },
  bundle: true,
  outdir: chromeDir,
  format: 'iife',
  target: ['chrome109', 'safari17'],
  loader: { '.css': 'text' },
  legalComments: 'inline',
})

const staticAssets = {
  'library.html': 'src/library.html',
  'library.css': 'src/library.css',
  'translation.css': 'src/translation.css',
  'sql-wasm-browser.wasm': 'node_modules/sql.js/dist/sql-wasm-browser.wasm',
  'LICENSE-sql.js.txt': 'node_modules/sql.js/LICENSE',
  'LICENSE-fflate.txt': 'node_modules/fflate/LICENSE',
}
const assets = ['content.js', 'background.js', 'library.js', ...Object.keys(staticAssets)]
await Promise.all(Object.entries(staticAssets).map(([name, path]) => copyFile(join(root, path), join(chromeDir, name))))

const chromeManifest = {
  ...manifest,
  permissions: [...manifest.permissions, 'sidePanel'],
  background: { service_worker: 'background.js' },
  side_panel: { default_path: 'library.html' },
  minimum_chrome_version: '114',
}
const orionManifest = {
  ...manifest,
  background: { scripts: ['background.js'], service_worker: 'background.js', preferred_environment: ['document', 'service_worker'] },
  action: { ...manifest.action, default_popup: 'launcher.html' },
}
const orionJson = JSON.stringify(orionManifest, null, 2) + '\n'
const launcher = await readFile(join(root, 'src', 'launcher.html'))
const archive = { 'manifest.json': strToU8(orionJson), 'launcher.html': launcher }

await Promise.all([
  writeFile(join(chromeDir, 'manifest.json'), JSON.stringify(chromeManifest, null, 2) + '\n'),
  writeFile(join(orionDir, 'manifest.json'), orionJson),
  writeFile(join(orionDir, 'launcher.html'), launcher),
  writeFile(join(templateDir, '正面.html'), frontTemplate + '\n'),
  writeFile(join(templateDir, '背面.html'), backTemplate + '\n'),
  writeFile(join(templateDir, '样式.css'), cardStyles + '\n'),
  ...assets.map(async (name) => {
    const bytes = await readFile(join(chromeDir, name))
    archive[name] = bytes
    await writeFile(join(orionDir, name), bytes)
  }),
])
await writeFile(join(root, 'dist', 'glean2anki-orion.zip'), zipSync(archive))
