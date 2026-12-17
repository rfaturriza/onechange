// End-to-end import checks. Usage:
//   npm run build && npx next start -p 3107   (in another terminal)
//   PLAYWRIGHT_MODULE=/path/to/node_modules/playwright/index.js node tests/e2e/import.e2e.mjs
// Env: BASE_URL (default http://127.0.0.1:3107), SHOTS (screenshot folder, optional).
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {deflateSync, crc32} from 'node:zlib'

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const chromium = pw.chromium ?? pw.default.chromium
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3107'
const SHOTS = process.env.SHOTS
const WIDTHS = [1440, 768, 390, 360]
if (SHOTS) mkdirSync(SHOTS, {recursive: true})

// Header-only PNG claiming a large canvas: must be rejected before decoding.
function pngHeader(width, height, extra = 64) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr.set([8, 6, 0, 0, 0], 8)
  const c = Buffer.alloc(25)
  c.writeUInt32BE(13, 0); c.write('IHDR', 4); ihdr.copy(c, 8)
  c.writeUInt32BE(crc32(Buffer.concat([Buffer.from('IHDR'), ihdr])), 21)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), c, deflateSync(Buffer.alloc(extra))])
}

// Original fixture: a small "billing settings" page. The after frame recolors the
// Save button (intended) and nudges the sidebar by 3 px (unintended).
async function installFixtures(page) {
  await page.evaluate(async () => {
    async function make(w, h, type, after) {
      const c = new OffscreenCanvas(w, h), x = c.getContext('2d')
      x.fillStyle = '#f5f7fa'; x.fillRect(0, 0, w, h)
      x.fillStyle = '#1f2a37'; x.fillRect(0, 0, w, 48)
      x.fillStyle = '#ffffff'; x.font = '600 18px sans-serif'; x.fillText('Ledgerly', 16, 31)
      x.fillStyle = '#d9e0ea'; x.fillRect(after ? 3 : 0, 48, 150, h - 48)
      x.fillStyle = '#334155'; x.font = '14px sans-serif'
      ;['Profile', 'Billing', 'Team'].forEach((t, i) => x.fillText(t, (after ? 19 : 16), 84 + i * 30))
      x.fillStyle = '#0f172a'; x.font = '600 22px sans-serif'; x.fillText('Billing settings', 180, 90)
      x.fillStyle = after ? '#16a34a' : '#2563eb'; x.fillRect(180, 300, 140, 40)
      x.fillStyle = '#fff'; x.font = '600 15px sans-serif'; x.fillText('Save changes', 200, 325)
      const blob = await c.convertToBlob({type})
      return new File([blob], `${after ? 'after' : 'before'}-${w}.${type.split('/')[1]}`, {type})
    }
    window.__fx = {
      beforePng: await make(640, 400, 'image/png', false),
      afterPng: await make(640, 400, 'image/png', true),
      beforeWebp: await make(640, 400, 'image/webp', false),
      afterWebp: await make(640, 400, 'image/webp', true),
      widePng: await make(641, 400, 'image/png', true),
    }
    window.__dt = (names) => {
      const dt = new DataTransfer()
      names.forEach((n) => dt.items.add(window.__fx[n]))
      return dt
    }
  })
  const bytes = async (name) => Buffer.from(await page.evaluate(async (n) =>
    [...new Uint8Array(await window.__fx[n].arrayBuffer())], name))
  return {beforePng: await bytes('beforePng'), afterPng: await bytes('afterPng'), widePng: await bytes('widePng')}
}

const drop = async (page, names) => {
  await page.evaluate((n) => {
    const dt = window.__dt(n)
    window.dispatchEvent(new DragEvent('dragenter', {dataTransfer: dt, bubbles: true}))
    window.dispatchEvent(new DragEvent('dragover', {dataTransfer: dt, bubbles: true, cancelable: true}))
  }, names)
  const overlay = await page.locator('.dropzone').waitFor({timeout: 2000}).then(() => true, () => false)
  await page.evaluate((n) => {
    const dt = window.__dt(n)
    document.querySelector('.stage').dispatchEvent(new DragEvent('drop', {dataTransfer: dt, bubbles: true, cancelable: true}))
  }, names)
  return overlay
}
const paste = (page, names) => page.evaluate((n) =>
  document.body.dispatchEvent(new ClipboardEvent('paste', {clipboardData: window.__dt(n), bubbles: true, cancelable: true})), names)

const caption = (page) => page.locator('.caption span').first().textContent()
const slots = (page) => page.locator('.slot-value').allTextContents()
const errorText = (page) => page.locator('.alert.error span').textContent()
async function expectError(page, re) {
  await page.locator('.alert.error').waitFor()
  const t = await errorText(page)
  assert.match(t, re, t)
}

const results = []
const browser = await chromium.launch()
try {
  for (const width of WIDTHS) {
    const context = await browser.newContext({viewport: {width, height: width < 500 ? 800 : 900}, reducedMotion: 'reduce'})
    const page = await context.newPage()
    const requests = []
    const consoleErrors = []
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()))
    page.on('pageerror', (e) => consoleErrors.push(String(e)))
    await page.goto(BASE, {waitUntil: 'networkidle'})
    await page.locator('canvas').waitFor()
    // Track every request made after the initial load: imports must cause none.
    page.on('request', (r) => requests.push(`${r.method()} ${r.url()}`))
    const files = await installFixtures(page)
    const shot = (name) => SHOTS && page.screenshot({path: join(SHOTS, `${width}-${name}.png`), fullPage: true})
    const check = async (name, fn) => {
      try { await fn(); results.push([width, name, 'pass']) }
      catch (e) { results.push([width, name, 'FAIL ' + e.message.split('\n')[0]]); await shot('fail-' + name.replace(/\W+/g, '-')) }
    }
    const reset = async () => { await page.getByRole('button', {name: 'Reset'}).click(); assert.equal(await caption(page), '1100 × 650 px') }

    await check('sample loads without overflow', async () => {
      assert.equal(await caption(page), '1100 × 650 px')
      assert.deepEqual(await slots(page), ['Sample image', 'Sample image'])
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(overflow <= 0, 'horizontal overflow ' + overflow)
      await shot('sample')
    })

    await check('picker imports two PNG files', async () => {
      await page.getByTestId('picker').setInputFiles([
        {name: 'before.png', mimeType: 'image/png', buffer: files.beforePng},
        {name: 'after.png', mimeType: 'image/png', buffer: files.afterPng},
      ])
      await page.locator('.toolbar .mono', {hasText: 'CUSTOM'}).waitFor()
      assert.equal(await caption(page), '640 × 400 px')
      const s = await slots(page)
      assert.match(s[0], /^before\.png · 640 × 400/); assert.match(s[1], /^after\.png · 640 × 400/)
      assert.ok(Number((await page.locator('.warning strong').textContent()).replace(/,/g, '')) > 0)
      await page.getByRole('button', {name: 'Swap'}).click()
      assert.match((await slots(page))[0], /^after\.png/)
      await shot('picker')
    })

    await check('picker one at a time, before then after', async () => {
      await reset()
      await page.getByTestId('picker').setInputFiles({name: 'one.png', mimeType: 'image/png', buffer: files.beforePng})
      await page.getByRole('button', {name: 'Add after'}).waitFor()
      await page.getByTestId('picker').setInputFiles({name: 'two.png', mimeType: 'image/png', buffer: files.afterPng})
      await page.locator('.toolbar .mono', {hasText: 'CUSTOM'}).waitFor()
      assert.deepEqual((await slots(page)).map((t) => t.split(' ')[0]), ['one.png', 'two.png'])
    })

    await check('reset restores sample and clears state', async () => {
      await reset()
      assert.deepEqual(await slots(page), ['Sample image', 'Sample image'])
      assert.equal(await page.locator('.alert.error').count(), 0)
      assert.match(await page.locator('.toolbar .mono').textContent(), /SAMPLE/)
    })

    await check('drop imports two WebP files with overlay', async () => {
      const overlay = await drop(page, ['beforeWebp', 'afterWebp'])
      assert.ok(overlay, 'drop overlay shown on dragenter')
      await page.locator('.toolbar .mono', {hasText: 'CUSTOM'}).waitFor()
      assert.equal(await page.locator('.dropzone').count(), 0)
      const s = await slots(page)
      assert.match(s[0], /^before-640\.webp · 640 × 400/); assert.match(s[1], /^after-640\.webp/)
      await shot('drop')
    })

    await check('reduced motion disables drop overlay animation', async () => {
      await page.evaluate(() => {
        const dt = window.__dt(['beforePng'])
        window.dispatchEvent(new DragEvent('dragenter', {dataTransfer: dt}))
      })
      try {
        const anim = await page.locator('.dropzone').evaluate(el => getComputedStyle(el).animationName)
        assert.equal(anim, 'none')
      } finally {
        await page.evaluate(() => window.dispatchEvent(new DragEvent('dragleave', {dataTransfer: window.__dt(['beforePng'])})))
      }
      await page.waitForFunction(() => !document.querySelector('.dropzone'))
    })

    await check('clipboard paste: before, mismatch rejected, then after', async () => {
      await reset()
      await paste(page, ['beforePng'])
      await page.locator('p.alert', {hasText: 'Before image ready'}).waitFor()
      await paste(page, ['widePng'])
      await expectError(page, /Size mismatch\. Before is 640 × 400 px, after is 641 × 400 px/)
      assert.match((await slots(page))[0], /^before-640\.png/, 'before kept after mismatch')
      await shot('mismatch')
      await paste(page, ['afterPng'])
      await page.locator('.toolbar .mono', {hasText: 'CUSTOM'}).waitFor()
      assert.equal(await page.locator('.alert.error').count(), 0, 'error cleared on success')
      assert.equal(await caption(page), '640 × 400 px')
    })

    await check('dropping mismatched pair rejected, current comparison kept', async () => {
      await drop(page, ['beforePng', 'widePng'])
      await expectError(page, /Size mismatch/)
      assert.equal(await caption(page), '640 × 400 px')
    })

    await check('discard before', async () => {
      await reset()
      await paste(page, ['beforePng'])
      await page.getByRole('button', {name: 'Discard before'}).click()
      assert.deepEqual(await slots(page), ['Sample image', 'Sample image'])
    })

    await check('failure paths show clear errors', async () => {
      await reset()
      const picker = page.getByTestId('picker')
      const cases = [
        [{name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(60).fill(0)])}, /photo\.png: Only PNG and WebP/],
        [{name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello there, not an image at all')}, /notes\.txt: Only PNG and WebP/],
        [{name: 'huge.png', mimeType: 'image/png', buffer: pngHeader(5000, 5000)}, /huge\.png: The image has 25\.0 megapixels\. The limit is 6 MP/],
        [{name: 'tall.png', mimeType: 'image/png', buffer: pngHeader(100, 7000)}, /tall\.png: The image is 100 × 7000 px/],
        [{name: 'big.png', mimeType: 'image/png', buffer: Buffer.concat([pngHeader(10, 10), Buffer.alloc(8 * 1024 * 1024)])}, /big\.png: The file is 8\.1 MB\. The limit is 8 MB/],
        [{name: 'broken.png', mimeType: 'image/png', buffer: pngHeader(20, 20)}, /broken\.png: The browser could not decode/],
        [{name: 'empty.png', mimeType: 'image/png', buffer: Buffer.alloc(0)}, /empty\.png: The file is empty/],
      ]
      for (const [file, re] of cases) {
        await picker.setInputFiles(file)
        await expectError(page, re)
        assert.deepEqual(await slots(page), ['Sample image', 'Sample image'], 'nothing imported for ' + file.name)
      }
      await picker.setInputFiles([1, 2, 3].map((i) => ({name: `s${i}.png`, mimeType: 'image/png', buffer: files.beforePng})))
      await expectError(page, /Received 3 files/)
      await page.evaluate(() => document.body.dispatchEvent(new ClipboardEvent('paste', {clipboardData: (() => { const d = new DataTransfer(); d.setData('text/plain', 'hi'); return d })(), bubbles: true})))
      await expectError(page, /clipboard has no image/)
      await page.evaluate(() => { const d = new DataTransfer(); d.setData('text/uri-list', 'https://example.com/a.png'); window.dispatchEvent(new DragEvent('drop', {dataTransfer: d, cancelable: true})) })
      await expectError(page, /Nothing to import/)
      await shot('error')
    })

    await check('keyboard: dismiss error and reach import controls', async () => {
      await page.getByRole('button', {name: 'Dismiss error'}).focus()
      await page.keyboard.press('Enter')
      assert.equal(await page.locator('.alert.error').count(), 0)
      await page.locator('body').focus()
      await page.evaluate(() => document.activeElement?.blur())
      const seen = []
      for (let i = 0; i < 30; i++) {
        await page.keyboard.press('Tab')
        seen.push(await page.evaluate(() => {
          const el = document.activeElement
          return el && el !== document.body ? `${el.textContent.trim()}|${getComputedStyle(el).outlineStyle}` : ''
        }))
      }
      for (const label of ['Open images', 'Paste', 'Reset']) {
        const hit = seen.find((s) => s.startsWith(label + '|'))
        assert.ok(hit, label + ' reachable by Tab: ' + seen.join(', '))
        assert.notEqual(hit.split('|')[1], 'none', label + ' focus outline visible')
      }
    })

    await check('paste button reads clipboard image', async () => {
      await reset()
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: BASE})
      await page.evaluate(async () => {
        await navigator.clipboard.write([new ClipboardItem({'image/png': window.__fx.beforePng})])
      })
      await page.getByRole('button', {name: 'Paste'}).click()
      await page.locator('p.alert', {hasText: 'Before image ready'}).waitFor()
      assert.match((await slots(page))[0], /^Pasted image · 640 × 400/)
      await page.evaluate(() => navigator.clipboard.writeText('plain words'))
      await page.getByRole('button', {name: 'Paste'}).click()
      await expectError(page, /clipboard has no PNG or WebP image/)
      await shot('paste-button')
    })

    await check('no image data left the page', async () => {
      const external = requests.filter((r) => !r.includes(new URL(BASE).host))
      const writes = requests.filter((r) => !r.startsWith('GET '))
      assert.deepEqual(external, [], 'external requests')
      assert.deepEqual(writes, [], 'non-GET requests')
      assert.deepEqual(requests.filter((r) => !/\/_next\/static\/|favicon/.test(r)), [], 'unexpected requests')
      assert.deepEqual(consoleErrors, [], 'console errors')
    })
    await context.close()
  }
} finally {
  await browser.close()
}
for (const [w, name, status] of results) console.log(`${String(w).padStart(4)}  ${status.padEnd(4)}  ${name}`)
const failed = results.filter((r) => r[2] !== 'pass')
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length ? 1 : 0)
