// Release journey (US-006): sample → import → mark → compare → export, on
// desktop and emulated mobile, with the network switched off after the first
// page load and every request, network API call and socket recorded.
//
// Usage:
//   npm run build && npx next start -p 3108 -H 127.0.0.1   (in another terminal)
//   PLAYWRIGHT_MODULE=/path/to/node_modules/playwright/index.mjs node tests/e2e/release.e2e.mjs
// Or run every browser suite at once with `npm run e2e` (see README).
// Env: BASE_URL (default http://127.0.0.1:3108), SHOTS (screenshot folder,
// optional), WIDTHS (default 1440,768,390,360).
//
// Fixtures are original, generated here as PNG files, and need no credentials.
// Expected numbers come from the same core module the app uses, run in Node.
import assert from 'node:assert/strict'
import {mkdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {deflateSync, inflateSync, crc32} from 'node:zlib'
import {analyze} from '../../src/core/analyze.ts'

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const chromium = pw.chromium ?? pw.default.chromium
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3108'
const HOST = new URL(BASE).host
const SHOTS = process.env.SHOTS
const WIDTHS = (process.env.WIDTHS || '1440,768,390,360').split(',').map(Number)
const ORANGE = [255, 108, 68], GREEN = [19, 184, 105]
if (SHOTS) mkdirSync(SHOTS, {recursive: true})

// --- PNG encode/decode -------------------------------------------------------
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
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); type = d[9] }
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

// --- Original fixture: "Larder", a recipe app screen -------------------------
// Intended edit: the save button turns from blue to green.
// Unexpected edit: a sidebar bar drops 4 px.
// Dynamic area: a clock in the top bar.
// Near-identical band: a 6-level brightness change that a tolerance of 12 hides.
const W = 900, H = 560
const BUTTON = {x: 60, y: 300, width: 180, height: 48}
const TARGET = {x: 40, y: 280, width: 220, height: 88} // what the tester marks as allowed
const CLOCK = {x: 760, y: 20, width: 100, height: 24}
const CLOCK_EXCLUSION = {x: 750, y: 12, width: 120, height: 40}
const BAR = {x: 600, y: 200, width: 200, height: 12}, DROP = 4
const BAND = {x: 40, y: 460, width: 300, height: 40}
const inR = (x, y, r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
function larder(after, w = W, h = H) {
  return (x, y) => {
    if (inR(x, y, BUTTON)) return after ? [22, 163, 74, 255] : [37, 99, 235, 255]
    if (inR(x, y, CLOCK)) return after ? [226, 232, 240, 255] : [148, 163, 184, 255]
    if (y < 64) return inR(x, y, {x: 24, y: 20, width: 96, height: 24}) ? [34, 197, 94, 255] : [30, 41, 59, 255]
    if (inR(x, y, after ? {...BAR, y: BAR.y + DROP} : BAR)) return [51, 65, 85, 255]
    if (inR(x, y, BAND)) return after ? [254, 255, 255, 255] : [248, 250, 252, 255]
    if (x >= w - 4 || y >= h - 4) return [203, 213, 225, 255]
    return [248, 250, 252, 255]
  }
}
function frame(w, h, paint) {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 4)
  return {width: w, height: h, data}
}
const FX = {
  before: encodePng(W, H, larder(false)),
  after: encodePng(W, H, larder(true)),
  wide: encodePng(W + 1, H, larder(true, W + 1, H)),
}
const FRAMES = {before: frame(W, H, larder(false)), after: frame(W, H, larder(true))}
// A larger pair (just over 1 MP) that the app hands to a background worker.
const BW = 1250, BH = 820, BIG_CHANGE = {x: 1000, y: 600, width: 90, height: 30}
const bigPaint = (after) => (x, y) => after && inR(x, y, BIG_CHANGE) ? [220, 38, 38, 255] : larder(false, BW, BH)(x, y)
const BIG = [
  {name: 'larder-large-before.png', mimeType: 'image/png', buffer: encodePng(BW, BH, bigPaint(false))},
  {name: 'larder-large-after.png', mimeType: 'image/png', buffer: encodePng(BW, BH, bigPaint(true))},
]
const expected = (allowed, exclusions, tolerance = 12) =>
  analyze(FRAMES.before, FRAMES.after, {allowed, exclusions, tolerance, gap: 16, minPixels: 1}, () => 0)
// Sanity: the fixture behaves as described before the browser is involved.
{
  const e = expected(TARGET, [CLOCK_EXCLUSION])
  assert.deepEqual([e.inside, e.outside, e.ignored], [BUTTON.width * BUTTON.height, 2 * DROP * BAR.width, CLOCK.width * CLOCK.height])
  assert.deepEqual(e.groups.map((g) => [g.x, g.y, g.width, g.height, g.pixels]), [[600, 200, 200, 16, 1600]])
  assert.equal(expected(TARGET, [CLOCK_EXCLUSION], 0).outside, 1600 + BAND.width * BAND.height)
}

// --- Network-API tripwire, installed before any page script runs --------------
function tripwire() {
  const calls = (window.__net = [])
  const log = (kind, d = {}) => calls.push({kind, ...d})
  const f = window.fetch
  window.fetch = function (input, init) {
    log('fetch', {url: String(input?.url ?? input), method: String(init?.method ?? input?.method ?? 'GET').toUpperCase(), body: !!init?.body})
    return f.apply(this, arguments)
  }
  const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (method, url) { this.__req = {method: String(method).toUpperCase(), url: String(url)}; return open.apply(this, arguments) }
  XMLHttpRequest.prototype.send = function (body) { log('xhr', {...this.__req, body: body != null}); return send.apply(this, arguments) }
  const beacon = navigator.sendBeacon?.bind(navigator)
  if (beacon) navigator.sendBeacon = (url, data) => { log('beacon', {url: String(url), method: 'POST', body: data != null}); return beacon(url, data) }
  for (const name of ['WebSocket', 'EventSource', 'RTCPeerConnection']) {
    const Orig = window[name]
    if (Orig) window[name] = new Proxy(Orig, {construct(t, args) { log(name, {url: String(args[0] ?? ''), method: name, body: false}); return Reflect.construct(t, args) }})
  }
  const submit = HTMLFormElement.prototype.submit
  HTMLFormElement.prototype.submit = function () { log('form', {url: this.action, method: this.method, body: true}); return submit.apply(this, arguments) }
}

// --- Run ---------------------------------------------------------------------
const results = [], notes = []
const browser = await chromium.launch()
try {
  for (const width of WIDTHS) {
    const mobile = width < 500
    const context = await browser.newContext({
      viewport: {width, height: mobile ? 800 : 900},
      deviceScaleFactor: mobile ? 2 : 1,
      isMobile: mobile,
      hasTouch: true,
      reducedMotion: 'reduce',
    })
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: BASE})
    await context.addInitScript(tripwire)
    const requests = [], sockets = [], consoleErrors = []
    context.on('request', (r) => requests.push({method: r.method(), url: r.url(), body: r.postDataBuffer()?.length ?? 0, type: r.resourceType()}))
    const page = await context.newPage()
    page.on('websocket', (s) => sockets.push(s.url()))
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()))
    page.on('pageerror', (e) => consoleErrors.push(String(e)))
    const cdp = await context.newCDPSession(page)
    await page.goto(BASE, {waitUntil: 'networkidle'})
    await page.locator('canvas').waitFor()

    const shot = (name) => SHOTS && page.screenshot({path: join(SHOTS, `${width}-${name}.png`), fullPage: true})
    let failed = false
    const check = async (name, fn) => {
      if (failed) { results.push([width, name, 'SKIP (earlier step failed)']); return }
      try { await fn(); results.push([width, name, 'pass']) }
      catch (e) { failed = true; results.push([width, name, 'FAIL ' + String(e?.message ?? e).split('\n').slice(0, 4).join(' | ')]); await shot('fail-' + name.replace(/\W+/g, '-')).catch(() => {}) }
    }
    const until = async (fn, msg, timeout = 10000) => {
      const end = Date.now() + timeout
      let last
      while (Date.now() < end) { try { last = await fn(); if (last) return last } catch (e) { last = e.message } await page.waitForTimeout(50) }
      throw new Error(`${msg} (last: ${JSON.stringify(last)})`)
    }
    const num = (s) => Number(String(s).replace(/[^\d]/g, ''))
    const readout = async () => ({
      inside: num(await page.locator('.readout').first().locator('strong').textContent()),
      outside: num(await page.locator('.warning strong').textContent()),
      ignored: (await page.locator('.readout.ignored').count()) ? num(await page.locator('.readout.ignored strong').textContent()) : 0,
    })
    const engine = () => page.locator('.engine').evaluate((e) => ({status: e.dataset.status, engine: e.dataset.engine, text: e.textContent}))
    const done = () => until(async () => { const e = await engine(); return e.status === 'done' && e }, 'comparison finished', 20000)
    const groups = () => page.locator('.group-list button').evaluateAll((bs) => bs.map((b) =>
      b.getAttribute('aria-label').match(/Group \d+: x (\d+), y (\d+), (\d+) by (\d+) pixels, (\d+) changed/).slice(1).map(Number)))
    const slots = () => page.locator('.slot-value').allTextContents()
    const alertText = () => page.locator('.alert.error').textContent()
    const press = async (name, key = 'Enter') => { await page.getByRole('button', {name, exact: true}).focus(); await page.keyboard.press(key) }
    const fields = async (legend) => {
      const g = page.getByRole('group', {name: legend, exact: true})
      const v = {}
      for (const k of ['x', 'y', 'width', 'height']) v[k] = Number(await g.getByLabel(k, {exact: true}).inputValue())
      return v
    }
    const openCoords = async () => {
      if (await page.locator('details').evaluate((d) => d.open)) return
      await page.locator('summary').focus()
      await page.keyboard.press('Enter')
      await until(() => page.locator('details').evaluate((d) => d.open), 'coordinates open')
    }
    const canvas = page.locator('canvas[aria-label="Screenshot comparison"]')
    const stage = async () => { await canvas.scrollIntoViewIfNeeded(); return canvas.boundingBox() }
    const toCss = (b, ix, iy) => [b.x + ix * b.width / W, b.y + iy * b.height / H]
    const toImg = (b, cx, cy) => [Math.round((cx - b.x) * W / b.width), Math.round((cy - b.y) * H / b.height)]
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: points.map(([x, y], id) => ({x, y, id}))})
    const fixtures = async () => {
      await page.evaluate((fx) => {
        const file = (name, b64, type = 'image/png') => new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, {type})
        window.__fx = {
          after: file('larder-after.png', fx.after),
          wide: file('larder-after-wide.png', fx.wide),
          notes: new File(['Shopping list: oats, lemons'], 'notes.txt', {type: 'text/plain'}),
        }
      }, {after: FX.after.toString('base64'), wide: FX.wide.toString('base64')})
    }
    const drop = (name) => page.evaluate((n) => {
      const dt = new DataTransfer()
      dt.items.add(window.__fx[n])
      window.dispatchEvent(new DragEvent('dragenter', {dataTransfer: dt, bubbles: true}))
      window.dispatchEvent(new DragEvent('dragover', {dataTransfer: dt, bubbles: true, cancelable: true}))
      document.querySelector('.stage').dispatchEvent(new DragEvent('drop', {dataTransfer: dt, bubbles: true, cancelable: true}))
    }, name)

    await check('sample: compares on load, layout and reduced motion', async () => {
      const e = await done()
      assert.equal(e.engine, 'main')
      assert.ok((await readout()).outside > 0, 'sample has outside changes')
      assert.ok((await groups()).length >= 1, 'sample lists outside groups')
      assert.deepEqual(await slots(), ['Sample image', 'Sample image'])
      const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])
      assert.ok(sw <= cw, `horizontal scroll: ${sw} > ${cw}`)
      const s = await page.locator('.stage').boundingBox(), a = await page.locator('aside').boundingBox()
      if (width >= 921) assert.ok(a.x >= s.x + s.width - 1 && a.y < s.y + s.height, 'panel beside the canvas on desktop')
      else assert.ok(a.y >= s.y + s.height - 1, 'panel below the canvas on compact screens')
      assert.equal(await page.locator('button.import').evaluate((b) => getComputedStyle(b).transitionDuration), '0s', 'reduced motion')
      await shot('1-sample')
      // From here on the browser is offline: nothing below may need the network.
      await context.setOffline(true)
      assert.equal(await page.evaluate(() => navigator.onLine), false)
    })

    await check('sample: views and split slider by keyboard', async () => {
      await press('Diff')
      assert.equal(await page.getByRole('button', {name: 'Diff', exact: true}).getAttribute('aria-pressed'), 'true')
      assert.match(await page.locator('.caption').textContent(), /Orange = outside changes/)
      await press('Split')
      const slider = page.getByRole('slider', {name: 'Before and after split'})
      await slider.focus()
      const v0 = Number(await slider.inputValue())
      await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight')
      assert.equal(Number(await slider.inputValue()), v0 + 2)
      await page.keyboard.press('Home')
      assert.equal(Number(await slider.inputValue()), 0)
    })

    await check('import: picker before, then rejected after files keep it', async () => {
      await fixtures()
      await page.getByTestId('picker').setInputFiles({name: 'larder-before.png', mimeType: 'image/png', buffer: FX.before})
      await until(async () => (await slots())[0].startsWith('larder-before.png · 900 × 560'), 'before slot ready')
      assert.match((await slots())[1], /Waiting/)
      assert.match(await page.locator('button.import').textContent(), /Add after/)
      await drop('wide')
      await until(async () => /Size mismatch\. Before is 900 × 560 px, after is 901 × 560 px/.test(await alertText()), 'mismatch error')
      assert.ok((await slots())[0].startsWith('larder-before.png'), 'before kept after mismatch')
      await shot('2-mismatch')
      await page.getByRole('button', {name: 'Dismiss error'}).click()
      await drop('notes')
      await until(async () => /Only PNG and WebP screenshots are supported/.test(await alertText()), 'type error')
      assert.ok((await slots())[0].startsWith('larder-before.png'), 'before kept after wrong type')
      await page.getByRole('button', {name: 'Dismiss error'}).focus()
      await page.keyboard.press('Enter')
      assert.equal(await page.locator('.alert.error').count(), 0, 'error dismissed by keyboard')
    })

    await check('import: dropped after image completes the pair', async () => {
      await drop('after')
      await until(async () => (await slots())[1].startsWith('larder-after.png · 900 × 560'), 'after slot ready')
      assert.match(await page.locator('.toolbar').textContent(), /CUSTOM/)
      assert.match(await page.locator('.caption span').first().textContent(), /900 × 560 px/)
      await done()
      const want = expected(undefined, [])
      await until(async () => (await readout()).outside === want.outside, 'unmarked counts')
      assert.deepEqual(await readout(), {inside: 0, outside: want.outside, ignored: 0})
      assert.equal(want.outside, 8640 + 2400 + 1600, 'every change is outside until marked')
    })

    let allowed
    await check(`mark: draw the allowed region by ${mobile ? 'touch' : 'mouse'}`, async () => {
      await press('Draw allowed region')
      assert.equal(await page.locator('.regions').evaluate((el) => el === document.activeElement), true, 'drawing surface focused')
      const b = await stage()
      const [x1, y1] = toCss(b, TARGET.x, TARGET.y), [x2, y2] = toCss(b, TARGET.x + TARGET.width, TARGET.y + TARGET.height)
      const a = toImg(b, x1, y1), z = toImg(b, x2, y2)
      if (mobile) {
        await touch('touchStart', [[x1, y1]])
        for (let i = 1; i <= 6; i++) await touch('touchMove', [[x1 + (x2 - x1) * i / 6, y1 + (y2 - y1) * i / 6]])
        await touch('touchEnd', [])
      } else {
        await page.mouse.move(x1, y1); await page.mouse.down()
        await page.mouse.move(x2, y2, {steps: 6}); await page.mouse.up()
      }
      await page.locator('#region-allowed').waitFor()
      await openCoords()
      allowed = await fields('Allowed region')
      const want = {x: a[0], y: a[1], width: z[0] - a[0], height: z[1] - a[1]}
      for (const k of Object.keys(want)) assert.ok(Math.abs(allowed[k] - want[k]) <= 1, `allowed ${k}: ${JSON.stringify(allowed)} vs ${JSON.stringify(want)}`)
      assert.ok(allowed.x <= BUTTON.x && allowed.y <= BUTTON.y && allowed.x + allowed.width >= BUTTON.x + BUTTON.width && allowed.y + allowed.height >= BUTTON.y + BUTTON.height, 'allowed region covers the button')
      notes.push(`${width}: drew allowed ${JSON.stringify(allowed)} at ${(W / b.width).toFixed(2)} image px per CSS px`)
    })

    await check('mark: add a clock exclusion by keyboard', async () => {
      await press('Add exclusion')
      assert.equal(await page.locator('.regions').evaluate((el) => el === document.activeElement), true, 'drawing surface focused')
      await page.keyboard.press('Enter')
      const ex = page.locator('#region-ex-0')
      await ex.waitFor()
      assert.equal(await ex.evaluate((el) => el === document.activeElement), true, 'new exclusion focused')
      const placed = await fields('Exclusion 1')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('Shift+ArrowDown')
      assert.deepEqual(await fields('Exclusion 1'), {...placed, x: placed.x + 1, y: placed.y + 10}, 'arrow keys move it')
      const g = page.getByRole('group', {name: 'Exclusion 1', exact: true})
      for (const k of ['width', 'height', 'x', 'y']) {
        const input = g.getByLabel(k, {exact: true})
        await input.focus()
        await page.keyboard.press('ControlOrMeta+A')
        await page.keyboard.type(String(CLOCK_EXCLUSION[k]))
      }
      await page.keyboard.press('Tab')
      assert.deepEqual(await fields('Exclusion 1'), CLOCK_EXCLUSION)
      await until(async () => (await readout()).ignored === CLOCK.width * CLOCK.height, 'clock ignored')
      await shot('3-marked')
    })

    await check('compare: counts and groups match the core analysis', async () => {
      await done()
      const want = expected(allowed, [CLOCK_EXCLUSION])
      assert.deepEqual(await readout(), {inside: want.inside, outside: want.outside, ignored: want.ignored})
      assert.deepEqual([want.inside, want.outside, want.ignored], [8640, 1600, 2400])
      assert.deepEqual(await groups(), want.groups.map((g) => [g.x, g.y, g.width, g.height, g.pixels]))
      assert.deepEqual(await groups(), [[600, 200, 200, 16, 1600]])
    })

    await check('compare: tolerance 0 exposes the near-identical band', async () => {
      const t = page.getByRole('slider', {name: 'Tolerance', exact: true})
      await t.focus()
      await page.keyboard.press('Home')
      const want0 = expected(allowed, [CLOCK_EXCLUSION], 0)
      await until(async () => (await readout()).outside === want0.outside, 'tolerance 0 counts')
      assert.equal(want0.outside, 1600 + 12000)
      for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight')
      assert.equal(Number(await t.inputValue()), 12)
      await until(async () => (await readout()).outside === 1600, 'tolerance 12 hides the band again')
    })

    await check('export: annotated PNG and correction prompt', async () => {
      await press('Diff')
      await done()
      const [d] = await Promise.all([page.waitForEvent('download'), press('Export annotated diff PNG')])
      assert.equal(d.suggestedFilename(), 'onechange-Diff.png')
      const png = decodePng(readFileSync(await d.path()))
      assert.deepEqual([png.width, png.height], [W, H], 'exported at screenshot size')
      assert.deepEqual(png.px(BAR.x + 50, BAR.y + 1), ORANGE, 'outside change painted')
      assert.deepEqual(png.px(BAR.x + 50, BAR.y + BAR.height + 1), ORANGE, 'outside change painted (lower edge)')
      assert.notDeepEqual(png.px(BUTTON.x + 90, BUTTON.y + 24), ORANGE, 'allowed change not painted')
      assert.notDeepEqual(png.px(CLOCK.x + 50, CLOCK.y + 12), ORANGE, 'excluded change not painted')
      assert.notDeepEqual(png.px(BAND.x + 100, BAND.y + 20), ORANGE, 'below-tolerance band not painted')
      assert.ok(png.px(allowed.x, allowed.y + (allowed.height >> 1)).every((v, i) => Math.abs(v - GREEN[i]) <= 3), 'allowed box drawn green')
      assert.match(await page.locator('[aria-live="polite"]').textContent(), /Annotated PNG saved, 900 × 560 px, with 1 outside group marked/)
      const prompt = await page.locator('#prompt').inputValue()
      assert.match(prompt, /both 900 × 560 px/)
      assert.ok(prompt.includes(`Intended change area: x ${allowed.x}, y ${allowed.y}, ${allowed.width} × ${allowed.height} px`))
      assert.match(prompt, /- Exclusion 1: x 750, y 12, 120 × 40 px/)
      assert.match(prompt, /^1\. x 600, y 200, 200 × 16 px \(right edge x 800, bottom edge y 216\), 1,600 changed pixels$/m)
      await press('Copy prompt')
      await until(async () => (await page.locator('button.copy').textContent()).includes('Copied'), 'copied')
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), prompt)
      await shot('4-exported')
    })

    await check('offline: a larger pair still compares with the same result', async () => {
      await page.getByTestId('picker').setInputFiles(BIG)
      await until(async () => (await slots())[1].startsWith('larder-large-after.png · 1250 × 820'), 'large pair loaded', 20000)
      const e = await until(async () => { const e = await engine(); return e.status === 'done' && (await groups()).length === 1 && e }, 'large pair compared', 30000)
      assert.deepEqual(await groups(), [[BIG_CHANGE.x, BIG_CHANGE.y, BIG_CHANGE.width, BIG_CHANGE.height, BIG_CHANGE.width * BIG_CHANGE.height]])
      const note = (await page.locator('.engine-note').count()) ? await page.locator('.engine-note').textContent() : ''
      if (e.engine === 'main') assert.match(note, /main thread/, 'fallback explains itself')
      notes.push(`${width}: offline large pair ran on ${e.engine}${note ? ` (${note})` : ''}`)
    })

    await check('reset returns to the sample', async () => {
      await press('Reset')
      await until(async () => (await slots()).join() === 'Sample image,Sample image', 'sample slots')
      await done()
      assert.match(await page.locator('.toolbar').textContent(), /SAMPLE/)
      await context.setOffline(false)
    })

    await check('controls: touch targets and visible keyboard focus', async () => {
      const sel = 'button.import, .intake-actions button, .tabs button, button.reset, #draw-allowed, #add-exclusion, button.primary, button.copy, .group-list button'
      const small = await page.locator(sel).evaluateAll((bs) => bs.map((b) => [b.textContent.trim(), Math.round(b.getBoundingClientRect().height)]).filter(([, h]) => h < (matchMedia('(pointer: coarse)').matches ? 44 : 32)))
      assert.deepEqual(small, [], 'targets too small: ' + JSON.stringify(small))
      await page.locator('h2').click()
      await page.getByRole('button', {name: 'Reset'}).focus()
      await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab')
      const outline = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return [document.activeElement.textContent.trim(), s.outlineStyle, s.outlineWidth] })
      assert.ok(outline[1] !== 'none' && parseFloat(outline[2]) >= 2, 'focus outline ' + JSON.stringify(outline))
      await shot('5-panel')
    })

    await check('no screenshot uploads: requests, network APIs and sockets', async () => {
      const bad = requests.filter((r) => !(r.method === 'GET' && r.body === 0 && (
        r.url === `http://${HOST}/` || r.url.startsWith(`http://${HOST}/_next/static/`) || r.url.startsWith(`http://${HOST}/favicon`) ||
        r.url.startsWith(`blob:http://${HOST}/`) || r.url.startsWith('data:'))))
      assert.deepEqual(bad, [], 'unexpected requests')
      assert.ok(requests.every((r) => r.url.length < 300 && !/iVBOR|base64/.test(r.url)), 'no image data in URLs')
      assert.deepEqual(sockets, [], 'websockets')
      const calls = await page.evaluate(() => window.__net)
      const badCalls = calls.filter((c) => c.body || c.method !== 'GET' || !(c.url.startsWith('/') || c.url.includes(`//${HOST}/`) || c.url.startsWith('blob:')))
      assert.deepEqual(badCalls, [], 'network API calls')
      const errors = consoleErrors.filter((t) => !/ERR_INTERNET_DISCONNECTED/.test(t))
      assert.deepEqual(errors, [], 'console errors')
      notes.push(`${width}: ${requests.length} requests, all GET same-origin; ${calls.length} network API calls; ${consoleErrors.length - errors.length} offline console errors`)
    })
    await context.close()
  }
} finally {
  await browser.close()
}
for (const [w, name, status] of results) console.log(`${String(w).padStart(4)}  ${status.padEnd(4)}  ${name}`)
console.log('\nNotes:\n' + notes.map((n) => '  ' + n).join('\n'))
const failures = results.filter((r) => r[2] !== 'pass')
console.log(`\n${results.length - failures.length}/${results.length} checks passed`)
process.exit(failures.length ? 1 : 0)
