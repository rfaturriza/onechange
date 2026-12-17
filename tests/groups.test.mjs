import test from 'node:test'
import assert from 'node:assert/strict'
import {groupChanges, GAP, MAX_GROUPS} from '../src/core/groups.ts'

// Mask helper: list of [x, y, w, h] filled boxes.
const maskOf = (w, h, boxes) => {
  const m = new Uint8Array(w * h)
  for (const [x, y, bw, bh] of boxes) for (let j = y; j < y + bh; j++) m.fill(1, j * w + x, j * w + x + bw)
  return m
}
const strip = (g) => g.groups.map(({x, y, width, height, pixels}) => [x, y, width, height, pixels])

test('empty mask has no groups', () => {
  assert.deepEqual(groupChanges(new Uint8Array(12), 4, 3), {groups: [], hidden: {groups: 0, pixels: 0}, truncated: {groups: 0, pixels: 0}})
})

test('exact boxes, largest first, ids follow output order', () => {
  const g = groupChanges(maskOf(100, 60, [[2, 3, 4, 2], [60, 40, 10, 5]]), 100, 60, {gap: 4})
  assert.deepEqual(strip(g), [[60, 40, 10, 5, 50], [2, 3, 4, 2, 8]])
  assert.deepEqual(g.groups.map((x) => x.id), [1, 2])
})

test('pixels up to gap apart always merge; 2 × gap apart never do', () => {
  for (const gap of [2, 5, 16]) {
    for (let offset = 0; offset < 40; offset++) {
      // Two single pixels on one row, `gap` apart, starting at every cell phase.
      const near = groupChanges(maskOf(200, 3, [[offset, 1, 1, 1], [offset + gap, 1, 1, 1]]), 200, 3, {gap})
      assert.equal(near.groups.length, 1, `gap ${gap} offset ${offset} near`)
      assert.deepEqual(strip(near)[0], [offset, 1, gap + 1, 1, 2])
      const far = groupChanges(maskOf(200, 3, [[offset, 1, 1, 1], [offset + 2 * gap, 1, 1, 1]]), 200, 3, {gap})
      assert.equal(far.groups.length, 2, `gap ${gap} offset ${offset} far`)
    }
  }
})

test('diagonal neighbours and chains merge into one box', () => {
  const g = groupChanges(maskOf(64, 64, [[0, 0, 2, 2], [5, 5, 2, 2], [10, 10, 2, 2]]), 64, 64, {gap: 4})
  assert.deepEqual(strip(g), [[0, 0, 12, 12, 12]])
  // Vertical neighbours too.
  assert.equal(groupChanges(maskOf(10, 50, [[3, 0, 1, 1], [3, 4, 1, 1]]), 10, 50, {gap: 4}).groups.length, 1)
})

test('changes on image edges and odd sizes are measured exactly', () => {
  const g = groupChanges(maskOf(7, 5, [[6, 4, 1, 1], [0, 0, 1, 1]]), 7, 5, {gap: 2})
  assert.deepEqual(strip(g), [[0, 0, 1, 1, 1], [6, 4, 1, 1, 1]])
  const whole = groupChanges(new Uint8Array(35).fill(1), 7, 5, {gap: 3})
  assert.deepEqual(strip(whole), [[0, 0, 7, 5, 35]])
})

test('minimum size hides small groups but counts them', () => {
  const g = groupChanges(maskOf(100, 100, [[0, 0, 1, 1], [50, 50, 1, 2], [80, 10, 5, 5]]), 100, 100, {gap: 4, minPixels: 3})
  assert.deepEqual(strip(g), [[80, 10, 5, 5, 25]])
  assert.deepEqual(g.hidden, {groups: 2, pixels: 3})
})

test('group list is capped and the rest are counted', () => {
  const boxes = []
  for (let i = 0; i < 30; i++) boxes.push([(i % 10) * 20, Math.floor(i / 10) * 20, 1 + (i % 3), 1])
  const g = groupChanges(maskOf(200, 60, boxes), 200, 60, {gap: 4, maxGroups: 10})
  assert.equal(g.groups.length, 10)
  assert.equal(g.truncated.groups, 20)
  const total = boxes.reduce((s, b) => s + b[2], 0)
  assert.equal(g.groups.reduce((s, x) => s + x.pixels, 0) + g.truncated.pixels, total)
  assert.ok(g.groups.every((x, i, a) => !i || a[i - 1].pixels >= x.pixels), 'sorted by size')
  assert.equal(MAX_GROUPS, 200)
})

test('defaults match the UI starting values', () => {
  const m = maskOf(100, 10, [[0, 0, 1, 1], [GAP.initial, 0, 1, 1]])
  assert.equal(groupChanges(m, 100, 10).groups.length, 1)
})

test('rejects bad masks and options', () => {
  assert.throws(() => groupChanges(new Uint8Array(5), 2, 2), RangeError)
  assert.throws(() => groupChanges([1, 0, 0, 1], 2, 2), RangeError)
  assert.throws(() => groupChanges(new Uint8Array(0), 0, 0), RangeError)
  for (const gap of [0, -1, 1.5, NaN]) assert.throws(() => groupChanges(new Uint8Array(4), 2, 2, {gap}), RangeError)
  for (const minPixels of [0, 2.5]) assert.throws(() => groupChanges(new Uint8Array(4), 2, 2, {minPixels}), RangeError)
  assert.throws(() => groupChanges(new Uint8Array(4), 2, 2, {maxGroups: -1}), RangeError)
})

test('a 6 MP mask groups in reasonable time', () => {
  const w = 3000, h = 2000
  const m = maskOf(w, h, [[10, 10, 400, 30], [2500, 1900, 50, 50], [1500, 900, 3, 3]])
  const t = performance.now()
  const g = groupChanges(m, w, h, {gap: GAP.min})
  assert.deepEqual(strip(g), [[10, 10, 400, 30, 12000], [2500, 1900, 50, 50, 2500], [1500, 900, 3, 3, 9]])
  assert.ok(performance.now() - t < 3000, 'took too long')
})
