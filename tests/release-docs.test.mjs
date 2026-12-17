// Release documentation checks (US-006). Keeps README, CONTRIBUTING and LICENSE
// in step with the code: commands, limits, suites and the required sections.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {LIMITS, formatBytes} from '../src/core/image-import.ts'
import {WORKER_MIN_PIXELS} from '../src/core/analyze.ts'

const read = (f) => readFileSync(f, 'utf8')
const readme = read('README.md'), contributing = read('CONTRIBUTING.md'), license = read('LICENSE')
const pkg = JSON.parse(read('package.json'))

const headings = (md) => [...md.matchAll(/^#{2,3} (.+)$/gm)].map((m) => m[1].trim())
// Returns required headings (case-insensitive prefixes) that the document lacks.
function missingSections(md, required) {
  const have = headings(md).map((h) => h.toLowerCase())
  return required.filter((r) => !have.some((h) => h.startsWith(r.toLowerCase())))
}
// Returns npm scripts that the document never shows how to run.
function undocumentedScripts(md, scripts) {
  return Object.keys(scripts).filter((s) => !md.includes(s === 'test' ? '`npm test`' : `\`npm run ${s}\``))
}

const README_SECTIONS = ['Quick start', 'Commands', 'Privacy', 'Offline use and limitations', 'Getting consistent screenshots', 'False positives', 'Contributing', 'License']
const CONTRIBUTING_SECTIONS = ['Ground rules', 'Setup', 'Before you open a pull request', 'Code layout', 'UI and accessibility', 'Reporting a problem', 'License']

test('helpers catch missing sections and undocumented scripts', () => {
  const broken = '# X\n\n## Quick start\n\nRun `npm run dev`.\n\n## Commands\n'
  assert.deepEqual(missingSections(broken, ['Quick start', 'Commands', 'Offline use']), ['Offline use'])
  assert.deepEqual(undocumentedScripts(broken, {dev: 'next dev', build: 'next build', test: 'node --test'}), ['build', 'test'])
  assert.deepEqual(missingSections('', ['Anything']), ['Anything'])
})

test('README has every release section and documents every npm script', () => {
  assert.deepEqual(missingSections(readme, README_SECTIONS), [])
  assert.deepEqual(undocumentedScripts(readme, pkg.scripts), [])
  assert.match(readme, new RegExp(`Node\\.js ${pkg.engines.node.replace(/\D/g, '')}`))
})

test('README limits and thresholds match the code', () => {
  assert.ok(readme.includes(`up to ${formatBytes(LIMITS.maxBytes)}, ${LIMITS.maxPixels / 1e6} MP and ${LIMITS.maxSide} px per side`), 'import limits')
  assert.equal(WORKER_MIN_PIXELS, 1_000_000)
  assert.match(readme, /Pairs of 1 megapixel or more run in a\s+background worker/)
  assert.match(readme, /default 12 of 255/)
  const demo = read('src/app/Demo.tsx')
  assert.match(demo, /useState\(12\)/, 'default tolerance in the UI is still 12')
})

test('README covers offline limits, consistency and false positives', () => {
  for (const phrase of [/First load needs the server/, /No offline reload/, /worker cannot start/, /Nothing is saved/, /demo\.html/,
    /device pixel ratio/, /lossless WebP/, /exclusions?/, /Anti-aliasing/, /compression noise/, /never guesses why/, /Tolerance\*\* to 0/])
    assert.match(readme, phrase)
})

test('README names every browser suite, all four widths and the no-upload checks', () => {
  const suites = readdirSync('tests/e2e').filter((f) => f.endsWith('.e2e.mjs')).map((f) => f.replace('.e2e.mjs', ''))
  assert.ok(suites.includes('release'))
  for (const s of suites) assert.ok(readme.includes(s), `suite ${s} documented`)
  assert.match(readme, /1440, 768, 390 and 360 CSS px/)
  assert.match(readme, /tests\/e2e\/release\.e2e\.mjs/)
  assert.match(readme, /goes offline after the first\s+page load/)
})

test('CONTRIBUTING has the guide sections and the project rules', () => {
  assert.deepEqual(missingSections(contributing, CONTRIBUTING_SECTIONS), [])
  for (const phrase of [/npm run verify/, /npm run e2e/, /Original examples only/, /prefers-reduced-motion/, /keyboard alone/, /44 px/, /MASTER\.md/, /pages\/demo\.md/])
    assert.match(contributing, phrase)
})

test('LICENSE is the MIT text and is linked in the docs', () => {
  const clauses = [
    /^MIT License\n\nCopyright \(c\) 2026 OneChange contributors\n/,
    /Permission is hereby granted, free of charge, to any person obtaining a copy/,
    /The above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software\./,
    /THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND/,
  ]
  for (const c of clauses) assert.match(license, c)
  assert.match(readme, /\]\(LICENSE\)/)
  assert.match(contributing, /\]\(LICENSE\)/)
})

test('e2e runner fails clearly without a suite or without Playwright', () => {
  const run = (args, env = {}) => spawnSync(process.execPath, ['scripts/e2e.mjs', ...args], {encoding: 'utf8', env: {...process.env, ...env}})
  const unknown = run(['no-such-suite'])
  assert.equal(unknown.status, 2)
  assert.match(unknown.stderr, /unknown suite no-such-suite\. Available: .*release/)
  const noPw = run(['release'], {PLAYWRIGHT_MODULE: '/nonexistent/playwright/index.mjs'})
  assert.equal(noPw.status, 2)
  assert.match(noPw.stderr, /Playwright is not available/)
})
