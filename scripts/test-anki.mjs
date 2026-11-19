import { spawnSync } from 'node:child_process'

await import('./build.mjs')

const result = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--grep', 'Anki'], {
  stdio: 'inherit',
  env: { ...process.env, GLEAN2ANKI_ANKI_PYTHON: process.env.GLEAN2ANKI_ANKI_PYTHON || 'python' },
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
