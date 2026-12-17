// End-to-end region editor checks (US-004). Usage:
//   npm run build && npx next start -p 3108   (in another terminal)
//   PLAYWRIGHT_MODULE=/path/to/node_modules/playwright/index.js node tests/e2e/regions.e2e.mjs
// Env: BASE_URL (default http://127.0.0.1:3108), SHOTS (screenshot folder, optional).
// Uses the built-in sample (1100 × 650) only; no credentials, no network.
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const chromium = pw.chromium ?? pw.default.chromium
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3108'
const SHOTS = process.env.SHOTS
const WIDTHS = [1440, 768, 390, 360]
const W = 1100, H = 650
const REQUESTED = {x: 54, y: 418, width: 213, height: 76}
if (SHOTS) mkdirSync(SHOTS, {recursive: true})

const results = []
const browser = await chromium.launch()
try {
  for (const width of WIDTHS) {
    const context = await browser.newContext({
      viewport: {width, height: width < 500 ? 800 : 900},
      reducedMotion: 'reduce',
      hasTouch: true,
    })
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    const requests = [], consoleErrors = []
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()))
    page.on('pageerror', (e) => consoleErrors.push(String(e)))
    await page.goto(BASE, {waitUntil: 'networkidle'})
    await page.locator('canvas').waitFor()
    page.on('request', (r) => requests.push(`${r.method()} ${r.url()}`))
    await page.evaluate(() => { document.querySelector('details').open = true })

    const shot = (name) => SHOTS && page.screenshot({path: join(SHOTS, `${width}-${name}.png`), fullPage: true})
    const check = async (name, fn) => {
      try { await fn(); results.push([width, name, 'pass']) }
      catch (e) { results.push([width, name, 'FAIL ' + e.message.split('\n')[0]]); await shot('fail-' + name.replace(/\W+/g, '-')) }
    }
    const canvas = page.locator('canvas[aria-label="Screenshot comparison"]')
    const allowed = page.locator('#region-allowed')
    const exclusion = (i) => page.locator(`#region-ex-${i}`)
    const stage = async () => { await canvas.scrollIntoViewIfNeeded(); return canvas.boundingBox() }
    // Mirror of toImagePoint, used to compute expectations from the live layout.
    const toImg = (b, cx, cy) => [Math.round((cx - b.x) * W / b.width), Math.round((cy - b.y) * H / b.height)]
    const toCss = (b, ix, iy) => [b.x + ix * b.width / W, b.y + iy * b.height / H]
    const fields = async (legend) => {
      const g = page.getByRole('group', {name: legend, exact: true})
      const v = {}
      for (const k of ['x', 'y', 'width', 'height']) v[k] = Number(await g.getByLabel(k, {exact: true}).inputValue())
      return v
    }
    const setFields = async (legend, r) => {
      const g = page.getByRole('group', {name: legend, exact: true})
      for (const k of ['x', 'y', 'width', 'height']) await g.getByLabel(k, {exact: true}).fill(String(r[k]))
      await page.locator('h2').click()
    }
    const near = (a, e, msg) => {
      for (const k of Object.keys(e)) assert.ok(Math.abs(a[k] - e[k]) <= 1, `${msg} ${k}: got ${JSON.stringify(a)}, want ${JSON.stringify(e)}`)
    }
    const outside = async () => Number((await page.locator('.warning strong').textContent()).replace(/,/g, ''))
    // Overlay box must sit exactly where the stored pixels land on the canvas.
    const assertAligned = async (loc, r, label) => {
      const b = await canvas.boundingBox(), o = await loc.boundingBox()
      const [x, y] = toCss(b, r.x, r.y)
      for (const [got, want, k] of [[o.x, x, 'left'], [o.y, y, 'top'], [o.width, r.width * b.width / W, 'width'], [o.height, r.height * b.height / H, 'height']])
        assert.ok(Math.abs(got - want) <= 1.01, `${label} ${k} ${got.toFixed(2)} vs ${want.toFixed(2)} at stage ${b.width.toFixed(1)} px`)
    }
    const reset = async () => {
      await page.getByRole('button', {name: 'Reset'}).click()
      await page.evaluate(() => { document.querySelector('details').open = true })
      assert.deepEqual(await fields('Allowed region'), REQUESTED)
      assert.equal(await page.locator('.region.exclude').count(), 0)
    }
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: points.map(([x, y], id) => ({x, y, id}))})

    await check('sample shows the allowed box aligned to actual pixels', async () => {
      assert.deepEqual(await fields('Allowed region'), REQUESTED)
      await stage()
      await assertAligned(allowed, REQUESTED, 'allowed')
      assert.match(await allowed.getAttribute('aria-label'), /Allowed region, x 54, y 418, 213 × 76 px/)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(overflow <= 0, 'horizontal overflow ' + overflow)
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.region')).transitionDuration), '0s', 'reduced motion')
      await shot('sample')
    })

    await check('mouse: move the allowed box', async () => {
      const b = await stage()
      const [cx, cy] = toCss(b, REQUESTED.x + REQUESTED.width / 2, REQUESTED.y + REQUESTED.height / 2)
      const s = toImg(b, cx, cy), e = toImg(b, cx + 40, cy - 30)
      await page.mouse.move(cx, cy); await page.mouse.down()
      await page.mouse.move(cx + 20, cy - 15, {steps: 3}); await page.mouse.move(cx + 40, cy - 30, {steps: 3})
      await page.mouse.up()
      const want = {...REQUESTED, x: REQUESTED.x + e[0] - s[0], y: REQUESTED.y + e[1] - s[1]}
      near(await fields('Allowed region'), want, 'moved')
      assert.equal((await fields('Allowed region')).width, 213, 'size kept')
      await assertAligned(allowed, await fields('Allowed region'), 'moved box')
      assert.equal(await allowed.evaluate((el) => el === document.activeElement), true, 'focused after pointer edit')
    })

    await check('mouse: resize from the bottom-right handle', async () => {
      const b = await stage(), r = await fields('Allowed region')
      const [hx, hy] = toCss(b, r.x + r.width, r.y + r.height)
      await page.mouse.move(hx, hy); await page.mouse.down()
      await page.mouse.move(hx + 30, hy + 20, {steps: 4}); await page.mouse.up()
      const s = toImg(b, hx, hy), e = toImg(b, hx + 30, hy + 20)
      near(await fields('Allowed region'), {...r, width: r.width + e[0] - s[0], height: r.height + e[1] - s[1]}, 'resized')
      const after = await fields('Allowed region')
      assert.equal(after.x, r.x); assert.equal(after.y, r.y)
    })

    await check('mouse: drag past the image edge clamps inside', async () => {
      const b = await stage(), r = await fields('Allowed region')
      const [cx, cy] = toCss(b, r.x + r.width / 2, r.y + r.height / 2)
      await page.mouse.move(cx, cy); await page.mouse.down()
      await page.mouse.move(cx + 3000, cy + 3000, {steps: 4}); await page.mouse.up()
      const c = await fields('Allowed region')
      assert.deepEqual(c, {x: W - r.width, y: H - r.height, width: r.width, height: r.height})
    })

    await check('mouse: Escape mid-drag restores the box', async () => {
      const b = await stage(), r = await fields('Allowed region')
      const [cx, cy] = toCss(b, r.x + r.width / 2, r.y + r.height / 2)
      await page.mouse.move(cx, cy); await page.mouse.down()
      await page.mouse.move(cx - 60, cy - 60, {steps: 3})
      await page.keyboard.press('Escape')
      await page.mouse.move(cx - 80, cy - 80); await page.mouse.up()
      assert.deepEqual(await fields('Allowed region'), r)
      await assertAligned(allowed, r, 'restored')
    })

    await check('mouse: draw an exclusion over the shifted navigation', async () => {
      await reset()
      const before = await outside()
      assert.ok(before > 0, 'sample has outside changes')
      await page.getByRole('button', {name: 'Add exclusion'}).click()
      assert.equal(await page.getByRole('button', {name: 'Cancel drawing'}).count(), 1)
      const b = await stage()
      const [x1, y1] = toCss(b, 440, 22), [x2, y2] = toCss(b, 880, 80)
      await page.mouse.move(x2, y2); await page.mouse.down()
      await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, {steps: 3}); await page.mouse.move(x1, y1, {steps: 3})
      assert.equal(await page.locator('.region.draft').count(), 1, 'live draft while dragging')
      await page.mouse.up()
      const [ax, ay] = toImg(b, x1, y1), [bx, by] = toImg(b, x2, y2)
      near(await fields('Exclusion 1'), {x: ax, y: ay, width: bx - ax, height: by - ay}, 'drawn')
      await assertAligned(exclusion(0), await fields('Exclusion 1'), 'exclusion')
      assert.equal(await outside(), 0, 'navigation shift is ignored')
      assert.ok(Number((await page.locator('.readout.ignored strong').textContent()).replace(/,/g, '')) > 0, 'ignored count shown')
      assert.equal(await page.getByRole('button', {name: 'Add exclusion'}).count(), 1, 'draw mode ends')
      await shot('exclusion')
    })

    await check('draw mode: a tap or flat line creates nothing', async () => {
      await page.getByRole('button', {name: 'Add exclusion'}).click()
      const b = await stage()
      const [x, y] = toCss(b, 600, 300)
      await page.mouse.click(x, y)
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 80, y); await page.mouse.up()
      assert.equal(await page.locator('.region.exclude:not(.draft)').count(), 1, 'still one exclusion')
      assert.match(await page.locator('[aria-live="polite"]').textContent(), /Drag to draw a box/)
      assert.equal(await page.getByRole('button', {name: 'Cancel drawing'}).count(), 1, 'still drawing')
      await page.getByRole('button', {name: 'Cancel drawing'}).click()
      assert.equal(await page.locator('.regions[data-drawing]').count(), 0)
    })

    await check('touch: draw, move and resize with real touch events, page does not scroll', async () => {
      await reset()
      await page.getByRole('button', {name: 'Add exclusion'}).click()
      let b = await stage()
      const scroll0 = await page.evaluate(() => scrollY)
      const [x1, y1] = toCss(b, 600, 160), [x2, y2] = toCss(b, 900, 360)
      await touch('touchStart', [[x1, y1]])
      for (let i = 1; i <= 5; i++) await touch('touchMove', [[x1 + (x2 - x1) * i / 5, y1 + (y2 - y1) * i / 5]])
      await touch('touchEnd', [])
      const [ax, ay] = toImg(b, x1, y1), [bx, by] = toImg(b, x2, y2)
      const drawn = await fields('Exclusion 1')
      near(drawn, {x: ax, y: ay, width: bx - ax, height: by - ay}, 'touch drawn')
      const b0 = b
      b = await stage()
      assert.ok(Math.abs(b.y - b0.y) < 1 && Math.abs(b.x - b0.x) < 1, `image stays put after adding a box (${b0.y} -> ${b.y})`)
      // Move with one finger.
      const [cx, cy] = toCss(b, drawn.x + drawn.width / 2, drawn.y + drawn.height / 2)
      await touch('touchStart', [[cx, cy]])
      for (let i = 1; i <= 4; i++) await touch('touchMove', [[cx - 10 * i, cy + 8 * i]])
      await touch('touchEnd', [])
      const s = toImg(b, cx, cy), e = toImg(b, cx - 40, cy + 32)
      const moved = await fields('Exclusion 1')
      near(moved, {...drawn, x: drawn.x + e[0] - s[0], y: drawn.y + e[1] - s[1]}, 'touch moved')
      // Resize from the top-left handle.
      const [hx, hy] = toCss(b, moved.x, moved.y)
      await touch('touchStart', [[hx, hy]])
      for (let i = 1; i <= 3; i++) await touch('touchMove', [[hx + 6 * i, hy + 6 * i]])
      await touch('touchEnd', [])
      const r = await fields('Exclusion 1')
      const d = toImg(b, hx + 18, hy + 18), o = toImg(b, hx, hy)
      near(r, {x: moved.x + d[0] - o[0], y: moved.y + d[1] - o[1], width: moved.width - (d[0] - o[0]), height: moved.height - (d[1] - o[1])}, 'touch resized')
      assert.equal(await page.evaluate(() => scrollY), scroll0, 'no scroll while editing')
      await shot('touch')
    })

    await check('touch: second finger is ignored and touchcancel reverts', async () => {
      const b = await stage(), r = await fields('Exclusion 1')
      const [cx, cy] = toCss(b, r.x + r.width / 2, r.y + r.height / 2)
      await touch('touchStart', [[cx, cy]])
      await touch('touchStart', [[cx, cy], [cx + 5, cy + 5]])
      await touch('touchMove', [[cx, cy], [cx + 90, cy + 40]])
      await touch('touchMove', [[cx, cy], [cx + 120, cy + 60]])
      await touch('touchEnd', [])
      assert.deepEqual(await fields('Exclusion 1'), r, 'second finger did not move the box')
      await touch('touchStart', [[cx, cy]])
      await touch('touchMove', [[cx + 30, cy + 30]])
      await touch('touchCancel', [])
      assert.deepEqual(await fields('Exclusion 1'), r, 'cancelled touch restored the box')
      await assertAligned(exclusion(0), r, 'after cancel')
    })

    await check('keyboard: Tab to a box, move, resize and delete', async () => {
      await reset()
      await page.getByRole('button', {name: 'Reset'}).focus()
      let hit = false
      for (let i = 0; i < 30 && !hit; i++) {
        await page.keyboard.press('Tab')
        hit = await allowed.evaluate((el) => el === document.activeElement)
      }
      assert.ok(hit, 'allowed box reachable by Tab')
      assert.notEqual(await allowed.evaluate((el) => getComputedStyle(el).outlineStyle), 'none', 'visible focus')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('Shift+ArrowDown')
      await page.keyboard.press('Alt+ArrowRight')
      await page.keyboard.press('Alt+Shift+ArrowUp')
      assert.deepEqual(await fields('Allowed region'), {x: 55, y: 428, width: 214, height: 66})
      await assertAligned(allowed, {x: 55, y: 428, width: 214, height: 66}, 'keyboard')
      assert.match(await page.locator('[aria-live="polite"]').textContent(), /Allowed region: x 55, y 428, 214 × 66 px/)
      await page.keyboard.press('Delete')
      assert.equal(await allowed.count(), 0, 'allowed box cleared')
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'draw-allowed', 'focus moves to draw button')
      assert.match(await page.getByRole('group', {name: 'Allowed region'}).textContent(), /Not set/)
    })

    await check('keyboard: create via Enter, Escape cancels drawing', async () => {
      await reset()
      const add = page.getByRole('button', {name: 'Add exclusion'})
      await add.focus(); await page.keyboard.press('Enter')
      assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('regions')), true, 'drawing surface focused')
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('.region.exclude').count(), 0, 'Escape creates nothing')
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'add-exclusion', 'focus returns')
      await page.keyboard.press('Enter'); await page.keyboard.press('Enter')
      assert.deepEqual(await fields('Exclusion 1'), {x: 413, y: 244, width: 275, height: 163})
      assert.equal(await exclusion(0).evaluate((el) => el === document.activeElement), true, 'new box focused')
      await page.keyboard.press('Shift+ArrowLeft')
      assert.equal((await fields('Exclusion 1')).x, 403)
      await page.keyboard.press('Backspace')
      assert.equal(await page.locator('.region.exclude').count(), 0)
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'add-exclusion')
    })

    await check('exclusion limit is enforced with a clear message', async () => {
      const add = page.locator('#add-exclusion')
      for (let i = 0; i < 12; i++) { await add.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter') }
      assert.equal(await page.locator('.region.exclude').count(), 12)
      await add.click()
      await page.locator('.alert.error').waitFor()
      assert.match(await page.locator('.alert.error span').textContent(), /up to 12 exclusions/)
      assert.equal(await page.locator('.regions[data-drawing]').count(), 0, 'no draw mode at the limit')
      await page.getByRole('button', {name: 'Remove exclusion 12'}).click()
      assert.equal(await page.locator('.region.exclude').count(), 11)
      await page.getByRole('button', {name: 'Dismiss error'}).click()
    })

    await check('numeric fields clamp bad input and stay in sync', async () => {
      await reset()
      const g = page.getByRole('group', {name: 'Allowed region', exact: true})
      await g.getByLabel('x', {exact: true}).fill('99999')
      assert.deepEqual(await fields('Allowed region'), {...REQUESTED, x: 1099, width: 1})
      await g.getByLabel('x', {exact: true}).fill('')
      assert.equal(await g.getByLabel('x', {exact: true}).inputValue(), '', 'empty while typing')
      await page.locator('h2').click()
      assert.equal((await fields('Allowed region')).x, 1099, 'blank input ignored, resynced on blur')
      await g.getByLabel('x', {exact: true}).fill('-40')
      assert.equal((await fields('Allowed region')).x, 0)
      await setFields('Allowed region', {x: 700, y: 120, width: 300, height: 200})
      assert.deepEqual(await fields('Allowed region'), {x: 700, y: 120, width: 300, height: 200})
      await stage()
      await assertAligned(allowed, {x: 700, y: 120, width: 300, height: 200}, 'typed box')
    })

    await check('stored pixels and alignment survive viewport resizes', async () => {
      await page.locator('#add-exclusion').focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter')
      const a = await fields('Allowed region'), x = await fields('Exclusion 1')
      const sizes = [[1440, 900], [768, 1000], [390, 800], [360, 740], [1024, 700], [width, width < 500 ? 800 : 900]]
      for (const [vw, vh] of sizes) {
        await page.setViewportSize({width: vw, height: vh})
        await page.waitForTimeout(50)
        await stage()
        assert.deepEqual(await fields('Allowed region'), a, `allowed at ${vw}`)
        assert.deepEqual(await fields('Exclusion 1'), x, `exclusion at ${vw}`)
        await assertAligned(allowed, a, `allowed at ${vw}`)
        await assertAligned(exclusion(0), x, `exclusion at ${vw}`)
      }
      // After resizing, a pointer drag still maps through the new scale.
      await page.setViewportSize({width: 520, height: 800})
      const b = await stage()
      const [cx, cy] = toCss(b, a.x + a.width / 2, a.y + a.height / 2)
      await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx - 25, cy + 10, {steps: 3}); await page.mouse.up()
      const s = toImg(b, cx, cy), e = toImg(b, cx - 25, cy + 10)
      near(await fields('Allowed region'), {...a, x: a.x + e[0] - s[0], y: a.y + e[1] - s[1]}, 'drag after resize')
      await page.setViewportSize({width, height: width < 500 ? 800 : 900})
      await shot('resized')
    })

    await check('views keep regions; export includes them without errors', async () => {
      for (const v of ['Before', 'After', 'Diff', 'Split']) {
        await page.getByRole('button', {name: v, exact: true}).click()
        assert.equal(await allowed.count(), 1, `allowed visible in ${v}`)
      }
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', {name: /Export .* PNG/}).click(),
      ])
      assert.match(download.suggestedFilename(), /^onechange-Split\.png$/)
      await shot('views')
    })

    await check('no requests and no console errors', async () => {
      const unexpected = requests.filter((r) => !/\/_next\/static\/|favicon/.test(r) || !r.startsWith('GET ') || !r.includes(new URL(BASE).host))
      assert.deepEqual(unexpected, [], 'unexpected requests')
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
