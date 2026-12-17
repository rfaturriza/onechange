#!/usr/bin/env node
// Runs every browser suite in tests/e2e against a local production server.
//
//   npm run build
//   PLAYWRIGHT_MODULE=/path/to/node_modules/playwright/index.mjs npm run e2e
//   npm run e2e -- release export        (only the named suites)
//
// Env: PORT (default 3108), SHOTS (screenshot folder), PLAYWRIGHT_MODULE
// (path to Playwright's index.mjs when it is not installed in this project).
// The server listens on 127.0.0.1 only. No credentials and no outside network.
import {spawn} from 'node:child_process'
import {existsSync, readdirSync} from 'node:fs'
import {get} from 'node:http'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.PORT || 3108)
const base = `http://127.0.0.1:${port}`
const all = readdirSync(join(root, 'tests/e2e')).filter((f) => f.endsWith('.e2e.mjs')).map((f) => f.replace('.e2e.mjs', '')).sort()
const wanted = process.argv.slice(2)
const unknown = wanted.filter((s) => !all.includes(s))
const fail = (message) => { console.error(`e2e: ${message}`); process.exit(2) }

if (unknown.length) fail(`unknown suite ${unknown.join(', ')}. Available: ${all.join(', ')}.`)
try {
  await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
} catch {
  fail('Playwright is not available. Install it (npm i -D playwright && npx playwright install chromium) or set PLAYWRIGHT_MODULE to its index.mjs.')
}
if (!existsSync(join(root, '.next/BUILD_ID'))) fail('No production build found. Run npm run build first.')

const next = join(root, 'node_modules/.bin/next')
const server = spawn(next, ['start', '-p', String(port), '-H', '127.0.0.1'], {cwd: root, stdio: ['ignore', 'pipe', 'pipe']})
let serverLog = ''
server.stdout.on('data', (d) => (serverLog += d))
server.stderr.on('data', (d) => (serverLog += d))
const stop = () => { if (server.exitCode === null) server.kill('SIGTERM') }
process.on('exit', stop)
process.on('SIGINT', () => { stop(); process.exit(130) })

const ping = () => new Promise((resolve) => get(base, (r) => { r.resume(); resolve(r.statusCode === 200) }).on('error', () => resolve(false)))
const deadline = Date.now() + 20000
while (!(await ping())) {
  if (server.exitCode !== null || Date.now() > deadline) { stop(); fail(`the server did not start on ${base}.\n${serverLog}`) }
  await new Promise((r) => setTimeout(r, 200))
}

const summary = []
for (const suite of wanted.length ? wanted : all) {
  console.log(`\n=== ${suite} ===`)
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, [join(root, 'tests/e2e', `${suite}.e2e.mjs`)], {
      cwd: root,
      stdio: 'inherit',
      env: {...process.env, BASE_URL: base, ...(process.env.SHOTS ? {SHOTS: join(process.env.SHOTS, suite)} : {})},
    })
    child.on('exit', (c) => resolve(c ?? 1))
  })
  summary.push([suite, code])
}
stop()
console.log('\n' + summary.map(([s, c]) => `${c === 0 ? 'pass' : 'FAIL'}  ${s}`).join('\n'))
process.exit(summary.some(([, c]) => c !== 0) ? 1 : 0)
