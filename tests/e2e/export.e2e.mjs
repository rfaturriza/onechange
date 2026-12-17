// End-to-end overlay and export checks (US-005). Usage:
//   npm run build && npx next start -p 3108   (in another terminal)
//   PLAYWRIGHT_MODULE=/path/to/node_modules/playwright/index.mjs node tests/e2e/export.e2e.mjs
// Env: BASE_URL (default http://127.0.0.1:3108), SHOTS (screenshot folder, optional).
// Uses the built-in sample plus generated 1600 × 1000 PNG fixtures. No credentials, no network.
import assert from 'node:assert/strict'
import {mkdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {deflateSync, inflateSync, crc32} from 'node:zlib'

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const chromium = pw.chromium ?? pw.default.chromium
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3108'
const SHOTS = process.env.SHOTS
const WIDTHS = (process.env.WIDTHS || '1440,768,390,360').split(',').map(Number)
const REQUESTED = {x: 54, y: 418, width: 213, height: 76}
const ORANGE = [255, 108, 68], OUTLINE = [255, 121, 84], ACTIVE = [253, 224, 71], GREEN = [19, 184, 105]
const CAUSAL = /\b(because|likely|probably|perhaps|maybe|seems?|appears?|looks like|due to|caused by|shift(ed)?|mov(e|ed)|colou?r|font|text|navigation|nav|menu|button|header|padding|margin|layout|css|style)\b/i
if (SHOTS) mkdirSync(SHOTS, {recursive: true})

// --- PNG fixtures -----------------------------------------------------------
function encodePng(w, h, paint) {
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(paint(x, y), y * (w * 4 + 1) + 1 + x * 4)
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
function decodePng(buf) {
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'PNG signature')
  let p = 8, w, h, type, idat = []
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), t = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len)
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); assert.equal(d[8], 8); type = d[9]; assert.equal(d[12], 0) }
    if (t === 'IDAT') idat.push(d)
    p += 12 + len
  }
  const bpp = type === 6 ? 4 : type === 2 ? 3 : assert.fail('color type ' + type)
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(w * h * 4), prev = Buffer.alloc(stride), cur = Buffer.alloc(stride)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c)
      cur[i] = (line[i] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]) & 255
    }
    for (let x = 0; x < w; x++) out.set([cur[x * bpp], cur[x * bpp + 1], cur[x * bpp + 2], bpp === 4 ? cur[x * bpp + 3] : 255], (y * w + x) * 4)
    cur.copy(prev)
  }
  return {width: w, height: h, px: (x, y) => [...out.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)]}
}
const BW = 1600, BH = 1000
const inBox = (x, y, [bx, by, bw, bh]) => x >= bx && x < bx + bw && y >= by && y < by + bh
const CHANGE_A = [1200, 100, 150, 40], CHANGE_B = [300, 700, 60, 60]
const bigBefore = encodePng(BW, BH, (x, y) => inBox(x, y, [200, 200, 400, 300]) ? [30, 41, 59, 255] : [241, 245, 249, 255])
const bigAfter = encodePng(BW, BH, (x, y) =>
  inBox(x, y, CHANGE_A) ? [220, 38, 38, 255] : inBox(x, y, CHANGE_B) ? [37, 99, 235, 255] : inBox(x, y, [200, 200, 400, 300]) ? [30, 41, 59, 255] : [241, 245, 249, 255])
const files = [
  {name: 'large-before.png', mimeType: 'image/png', buffer: bigBefore},
  {name: 'large-after.png', mimeType: 'image/png', buffer: bigAfter},
]

const near = (got, want, tol = 3, label = '') =>
  assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= tol), `${label} ${got} vs ${want}`)
const differs = (got, want, label) => assert.ok(got.some((v, i) => Math.abs(v - want[i]) > 6), `${label} unexpectedly ${got}`)

const results = []
const browser = await chromium.launch()
try {
  for (const width of WIDTHS) {
    const context = await browser.newContext({viewport: {width, height: width < 500 ? 800 : 900}, reducedMotion: 'reduce'})
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: BASE})
    const requests = [], consoleErrors = [], workers = []
    const watch = (page) => {
      page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()))
      page.on('pageerror', (e) => consoleErrors.push(String(e)))
      page.on('request', (r) => requests.push(`${r.method()} ${r.url()}`))
      page.on('worker', (w) => workers.push(w.url()))
    }
    const page = await context.newPage()
    watch(page)
    await page.goto(BASE, {waitUntil: 'networkidle'})
    await page.locator('canvas').waitFor()

    const shot = (name, p = page) => SHOTS && p.screenshot({path: join(SHOTS, `${width}-${name}.png`), fullPage: true})
    const check = async (name, fn) => {
      try { await fn(); results.push([width, name, 'pass']) }
      catch (e) { results.push([width, name, 'FAIL ' + String(e?.message ?? e?.stack ?? JSON.stringify(e) ?? e).split('\n').slice(0, 6).join(' | ')]); await shot('fail-' + name.replace(/\W+/g, '-')).catch(() => {}) }
    }
    const until = async (fn, msg, p = page, timeout = 8000) => {
      const end = Date.now() + timeout
      let last
      while (Date.now() < end) { try { last = await fn(p); if (last) return last } catch (e) { last = e.message } await p.waitForTimeout(50) }
      throw new Error(`${msg} (last: ${JSON.stringify(last)})`)
    }
    const num = (s) => Number(String(s).replace(/[^\d]/g, ''))
    const groupCount = (p = page) => p.locator('[data-testid="group-count"]').textContent().then(num)
    const outside = (p = page) => p.locator('.warning strong').textContent().then(num)
    const engine = (p = page) => p.locator('.engine').evaluate((e) => ({status: e.dataset.status, engine: e.dataset.engine, text: e.textContent}))
    const promptText = (p = page) => p.locator('#prompt').inputValue()
    const groupBoxes = (p = page) => p.locator('.group-list button').evaluateAll((bs) => bs.map((b) => {
      const m = b.getAttribute('aria-label').match(/Group (\d+): x (\d+), y (\d+), (\d+) by (\d+) pixels, (\d+) changed/)
      return m.slice(1).map(Number)
    }))
    const canvasPx = (x, y, p = page) => p.evaluate(([x, y]) => [...document.querySelector('canvas[aria-label="Screenshot comparison"]').getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3), [x, y])
    const countOrange = (r, p = page) => p.evaluate(([r, o]) => {
      const d = document.querySelector('canvas[aria-label="Screenshot comparison"]').getContext('2d').getImageData(r.x, r.y, r.width, r.height).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (d[i] === o[0] && d[i + 1] === o[1] && d[i + 2] === o[2]) n++
      return n
    }, [r, ORANGE])
    const slider = (name, p = page) => p.getByRole('slider', {name, exact: true})
    const setSlider = async (name, value, p = page) => {
      const s = slider(name, p)
      await s.focus()
      const min = Number(await s.getAttribute('min')), max = Number(await s.getAttribute('max'))
      if (value === max) await p.keyboard.press('End')
      else {
        await p.keyboard.press('Home')
        for (let v = min; v < value; v++) await p.keyboard.press('ArrowRight')
      }
      assert.equal(Number(await s.inputValue()), value, `${name} slider`)
    }
    const view = (name, p = page) => p.getByRole('button', {name, exact: true}).click()
    const download = async (p = page) => {
      const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', {name: /Export annotated .* PNG/}).click()])
      const path = await d.path()
      return {name: d.suggestedFilename(), png: decodePng(readFileSync(path))}
    }

    await check('sample compares on the main thread and groups outside changes', async () => {
      const e = await until(async () => { const e = await engine(); return e.status === 'done' && e }, 'sample compared')
      assert.equal(e.engine, 'main')
      assert.match(e.text, /Compared on the main thread · \d+ ms/)
      assert.ok(await outside() > 0)
      const boxes = await groupBoxes()
      assert.ok(boxes.length >= 1, 'has groups')
      assert.equal(await groupCount(), boxes.length)
      // Every group sits in the top bar of the sample, outside the allowed button area.
      for (const [, x, y, w, h] of boxes) assert.ok(y + h <= REQUESTED.y || y >= REQUESTED.y + REQUESTED.height || x >= REQUESTED.x + REQUESTED.width || x + w <= REQUESTED.x, 'group overlaps allowed region')
      assert.equal(boxes.reduce((s, b) => s + b[5], 0), await outside(), 'groups account for every outside pixel')
    })

    await check('overlay paints only outside differences and outlines groups', async () => {
      await view('Diff')
      const [[, gx, gy, gw, gh]] = await groupBoxes()
      assert.equal(await countOrange(REQUESTED), 0, 'nothing painted inside the allowed region')
      differs(await canvasPx(REQUESTED.x + 106, REQUESTED.y + 38), ORANGE, 'changed button pixel')
      assert.ok(await countOrange({x: gx, y: gy, width: gw, height: gh}) > 0, 'group pixels painted')
      near(await canvasPx(gx - 3, gy + (gh >> 1)), OUTLINE, 3, 'outline left of group')
      assert.equal(await countOrange({x: 0, y: 0, width: 1100, height: 650}) <= await outside(), true)
      await shot('diff')
    })

    await check('tolerance tunes the result, from none to everything', async () => {
      await setSlider('Tolerance', 255)
      await until(async () => (await outside()) === 0 && (await groupCount()) === 0, 'tolerance 255 clears outside')
      assert.match(await promptText(), /No pixels changed outside the intended change area at this tolerance/)
      assert.match(await page.locator('.groups').textContent(), /No changes outside the region/)
      await setSlider('Tolerance', 0)
      const at0 = await until(async () => { const o = await outside(); return o > 0 && o }, 'tolerance 0')
      await setSlider('Tolerance', 12)
      assert.ok(at0 >= await outside(), 'lower tolerance finds at least as many changes')
    })

    await check('merge distance and minimum size change grouping', async () => {
      await setSlider('Merge distance', 64)
      const wide = await groupCount()
      await setSlider('Merge distance', 2)
      const narrow = await until(async () => { const n = await groupCount(); return n !== wide && n }, 'merge distance 2 regroups')
      assert.ok(narrow > wide, `${narrow} > ${wide}`)
      assert.match(await promptText(), /up to 2 px apart/)
      await setSlider('Minimum group size', 500)
      await until(async () => (await groupCount()) < narrow, 'minimum size hides groups')
      assert.match(await page.getByTestId('unlisted').textContent(), /smaller groups? \([\d,]+ px\) not listed/)
      assert.match(await promptText(), /below the minimum size and not listed/)
      assert.match(await promptText(), /Groups under 500 pixels are not listed/)
      await setSlider('Minimum group size', 1)
      await setSlider('Merge distance', 16)
      assert.equal(await page.getByTestId('unlisted').count(), 0)
    })

    await check('group list highlights a group by mouse and keyboard', async () => {
      await view('Split')
      const first = page.locator('.group-list button').first()
      await first.click()
      assert.equal(await first.getAttribute('aria-pressed'), 'true')
      assert.equal(await page.getByRole('button', {name: 'Diff', exact: true}).getAttribute('aria-pressed'), 'true')
      const [[, gx, gy, , gh]] = await groupBoxes()
      near(await canvasPx(gx - 5, gy + (gh >> 1)), ACTIVE, 3, 'active outline')
      await first.focus()
      await page.keyboard.press('Enter')
      assert.equal(await first.getAttribute('aria-pressed'), 'false')
      near(await canvasPx(gx - 3, gy + (gh >> 1)), OUTLINE, 3, 'normal outline again')
      await page.keyboard.press('Space')
      assert.equal(await first.getAttribute('aria-pressed'), 'true')
      await shot('active-group')
      await page.keyboard.press('Space')
    })

    await check('prompt lists measured coordinates and no causes', async () => {
      const text = await promptText()
      const boxes = await groupBoxes()
      for (const [id, x, y, w, h, n] of boxes)
        assert.ok(text.includes(`${id}. x ${x}, y ${y}, ${w} × ${h} px (right edge x ${x + w}, bottom edge y ${y + h}), ${n.toLocaleString('en-US')} changed pixel`), `group ${id} in prompt`)
      assert.ok(text.includes(`Intended change area: x ${REQUESTED.x}, y ${REQUESTED.y}, ${REQUESTED.width} × ${REQUESTED.height} px`))
      assert.match(text, /both 1100 × 650 px/)
      assert.doesNotMatch(text, CAUSAL)
      assert.match(text, /do not say what caused/)
    })

    await check('copy prompt works by keyboard and matches the text box', async () => {
      const copy = page.getByRole('button', {name: 'Copy prompt'})
      await copy.focus()
      await page.keyboard.press('Enter')
      await until(async () => (await page.locator('button.copy').textContent()).includes('Copied'), 'copied state')
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await promptText())
    })

    await check('blocked clipboard leaves the prompt selected with an explanation', async () => {
      await page.evaluate(() => { window.__write = navigator.clipboard.writeText; navigator.clipboard.writeText = () => Promise.reject(new DOMException('denied', 'NotAllowedError')) })
      try {
        await setSlider('Tolerance', 13) // new result resets the copied state
        await page.getByRole('button', {name: 'Copy prompt'}).click()
        await until(async () => (await page.locator('.alert.error').textContent()).includes('blocked copying'), 'copy error')
        const sel = await page.locator('#prompt').evaluate((t) => [document.activeElement === t, t.selectionStart, t.selectionEnd, t.value.length])
        assert.deepEqual(sel, [true, 0, sel[3], sel[3]], 'prompt focused and fully selected')
        await shot('copy-blocked')
        await page.getByRole('button', {name: 'Dismiss error'}).click()
      } finally {
        await page.evaluate(() => { navigator.clipboard.writeText = window.__write })
      }
      await setSlider('Tolerance', 12)
    })

    await check('export: annotated PNG at actual size with regions and groups', async () => {
      await view('Diff')
      const {name, png} = await download()
      assert.equal(name, 'onechange-Diff.png')
      assert.deepEqual([png.width, png.height], [1100, 650])
      const [[, gx, gy, gw, gh]] = await groupBoxes()
      near(png.px(gx - 3, gy + (gh >> 1)), OUTLINE, 3, 'group outline in PNG')
      near(png.px(REQUESTED.x, REQUESTED.y + 38), GREEN, 3, 'allowed box in PNG')
      differs(png.px(REQUESTED.x + 106, REQUESTED.y + 38), ORANGE, 'inside pixel in PNG')
      let orange = 0
      for (let y = gy; y < gy + gh; y++) for (let x = gx; x < gx + gw; x++) if (png.px(x, y).every((v, i) => v === ORANGE[i])) orange++
      assert.ok(orange > 0, 'outside pixels in PNG')
      assert.match(await page.locator('[aria-live="polite"]').first().textContent(), /Annotated PNG saved, 1100 × 650 px/)
      // Other views export with the same annotations.
      await view('Split')
      const split = await download()
      assert.equal(split.name, 'onechange-Split.png')
      near(split.png.px(gx - 3, gy + (gh >> 1)), OUTLINE, 3, 'group outline in split PNG')
    })

    await check('export failure shows a clear error', async () => {
      await page.evaluate(() => { window.__toBlob = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function (cb) { setTimeout(() => cb(null)) } })
      try {
        await page.getByRole('button', {name: /Export annotated .* PNG/}).click()
        await until(async () => (await page.locator('.alert.error').textContent()).includes('could not be created'), 'export error')
      } finally {
        await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = window.__toBlob })
      }
      await page.getByRole('button', {name: 'Dismiss error'}).click()
      assert.ok(await page.getByRole('button', {name: /Export annotated .* PNG/}).isEnabled())
    })

    await check('larger comparison runs in a background worker', async () => {
      await page.getByTestId('picker').setInputFiles(files)
      const e = await until(async () => { const e = await engine(); return e.status === 'done' && e.engine === 'worker' && e }, 'worker result', page, 20000)
      assert.match(e.text, /Compared in a background worker · \d+ ms/)
      assert.ok(workers.some((u) => u.includes('/_next/static/')), 'worker started from a local chunk')
      assert.deepEqual((await groupBoxes()).map((b) => b.slice(1)), [[...CHANGE_A, 6000], [...CHANGE_B, 3600]])
      const text = await promptText()
      assert.match(text, /both 1600 × 1000 px/)
      assert.match(text, /No intended change area was marked/)
      assert.match(text, /^1\. x 1200, y 100, 150 × 40 px \(right edge x 1350, bottom edge y 140\), 6,000 changed pixels$/m)
      assert.match(text, /^2\. x 300, y 700, 60 × 60 px \(right edge x 360, bottom edge y 760\), 3,600 changed pixels$/m)
      await shot('worker')
    })

    await check('worker: allowed region, latest request wins, export', async () => {
      await page.evaluate(() => { document.querySelector('details').open = true })
      const fs = page.locator('fieldset', {has: page.locator('legend', {hasText: 'Allowed region'})}).locator('input')
      for (const [i, v] of [290, 690, 80, 80].entries()) await fs.nth(i).fill(String(v))
      await until(async () => (await groupCount()) === 1 && (await engine()).status === 'done', 'region applied')
      assert.equal(num(await page.locator('.readout').first().locator('strong').textContent()), 3600)
      assert.match(await promptText(), /Intended change area: x 290, y 690, 80 × 80 px \(right edge x 370, bottom edge y 770\)\. 3,600 pixels changed inside it\./)
      // Fire many requests without waiting; only the last one may be shown.
      await slider('Merge distance').focus()
      for (const k of ['End', 'Home', 'End', 'Home', 'ArrowRight', 'ArrowRight', 'ArrowRight']) await page.keyboard.press(k)
      await until(async () => /up to 5 px apart/.test(await promptText()) && (await engine()).status === 'done', 'latest request shown')
      await page.waitForTimeout(300)
      assert.match(await promptText(), /up to 5 px apart/, 'no stale result replaced it')
      assert.equal((await engine()).engine, 'worker')
      await view('Diff')
      const {png} = await download()
      assert.deepEqual([png.width, png.height], [BW, BH])
      near(png.px(CHANGE_A[0] - 3, CHANGE_A[1] + 20), OUTLINE, 3, 'worker group outline in PNG')
      near(png.px(CHANGE_A[0] + 5, CHANGE_A[1] + 5), ORANGE, 0, 'worker outside pixel in PNG')
      differs(png.px(CHANGE_B[0] + 30, CHANGE_B[1] + 30), ORANGE, 'inside pixel in worker PNG')
      near(png.px(290, 730), GREEN, 3, 'allowed box in worker PNG')
    })

    await check('worker unavailable: falls back to the main thread with a reason', async () => {
      const p = await context.newPage()
      watch(p)
      await p.addInitScript(() => { window.Worker = function () { throw new Error('blocked by test') } })
      await p.goto(BASE, {waitUntil: 'networkidle'})
      await p.getByTestId('picker').setInputFiles(files)
      await until(async () => { const e = await engine(p); return e.status === 'done' && e.engine === 'main' && (await groupCount(p)) === 2 }, 'main-thread fallback', p, 20000)
      assert.match(await p.locator('.engine-note').textContent(), /could not start a background worker, so this comparison ran on the main thread/)
      assert.deepEqual((await groupBoxes(p)).map((b) => b.slice(1)), [[...CHANGE_A, 6000], [...CHANGE_B, 3600]])
      await shot('fallback', p)
      await p.close()
    })

    await check('worker crash: same result on the main thread', async () => {
      const p = await context.newPage()
      watch(p)
      await p.addInitScript(() => {
        window.Worker = class { constructor() { this.onerror = null; this.onmessage = null }
          postMessage(m) { if (m.type === 'compare') setTimeout(() => this.onerror?.(new ErrorEvent('error', {message: 'crash', cancelable: true})), 20) }
          terminate() {} }
      })
      await p.goto(BASE, {waitUntil: 'networkidle'})
      await p.getByTestId('picker').setInputFiles(files)
      await until(async () => { const e = await engine(p); return e.status === 'done' && e.engine === 'main' && (await groupCount(p)) === 2 }, 'crash fallback', p, 20000)
      assert.match(await p.locator('.engine-note').textContent(), /background worker stopped/)
      assert.deepEqual((await groupBoxes(p)).map((b) => b.slice(1)), [[...CHANGE_A, 6000], [...CHANGE_B, 3600]])
      await p.close()
    })

    await check('layout: no horizontal scroll, controls reachable', async () => {
      await page.getByRole('button', {name: 'Reset'}).click()
      await until(async () => (await engine()).engine === 'main', 'back to sample')
      const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])
      assert.ok(sw <= cw, `scrollWidth ${sw} > ${cw}`)
      for (const name of ['Merge distance', 'Minimum group size', 'Tolerance']) assert.ok(await slider(name).isVisible())
      const sizes = await page.locator('.group-list button, button.copy, button.primary').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().height))
      assert.ok(sizes.every((h) => h >= 44), `touch targets ${sizes}`)
      await view('Diff')
      await page.locator('.group-list button').first().click()
      await shot('panel')
    })

    await check('no uploads or outside requests, no console errors', async () => {
      const host = new URL(BASE).host
      // Allowed: the page document itself (loaded by this test), local static
      // chunks (including the worker) and same-origin blob downloads.
      const unexpected = requests.filter((r) => !(r.startsWith('GET ') && (r === `GET http://${host}/` || r.includes(`//${host}/_next/static/`) || r.includes(`//${host}/favicon`) || r.startsWith(`GET blob:http://${host}/`))))
      assert.deepEqual(unexpected, [], 'unexpected requests ' + JSON.stringify(unexpected))
      assert.deepEqual(consoleErrors, [], 'console errors ' + JSON.stringify(consoleErrors).slice(0, 600))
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
