import test from 'node:test'
import assert from 'node:assert/strict'
import {compare} from '../src/core/compare.ts'
import {
  toImagePoint, toPercentBox, clampRect, fromPoints, moveRect, resizeRect,
  keyEdit, defaultRect, sameRect, describeRect, HANDLES, MAX_EXCLUSIONS,
} from '../src/core/regions.ts'

const img = {width: 1100, height: 650}

test('CSS pointer positions map to actual pixels at any scale and DPR-independent', () => {
  // Same relative position on a desktop stage, a phone stage and a 1:1 stage.
  const stages = [
    {left: 0, top: 0, width: 1100, height: 650},
    {left: 312.5, top: 140.25, width: 880, height: 520},
    {left: 14, top: 401.5, width: 332, height: 332 * 650 / 1100},
  ]
  for (const s of stages) {
    const px = (ix) => s.left + (ix / img.width) * s.width
    const py = (iy) => s.top + (iy / img.height) * s.height
    assert.deepEqual(toImagePoint(px(54), py(418), s, img), [54, 418], JSON.stringify(s))
    assert.deepEqual(toImagePoint(px(1100), py(650), s, img), [1100, 650])
    assert.deepEqual(toImagePoint(px(0), py(0), s, img), [0, 0])
  }
  // Outside the stage clamps to the image edge instead of producing negatives.
  assert.deepEqual(toImagePoint(-50, -9, stages[1], img), [0, 0])
  assert.deepEqual(toImagePoint(99999, 99999, stages[1], img), [1100, 650])
})

test('pointer mapping rejects a collapsed stage and bad input', () => {
  assert.throws(() => toImagePoint(1, 1, {left: 0, top: 0, width: 0, height: 10}, img), RangeError)
  assert.throws(() => toImagePoint(NaN, 1, {left: 0, top: 0, width: 10, height: 10}, img), RangeError)
  assert.throws(() => toImagePoint(1, 1, {left: 0, top: 0, width: 10, height: 10}, {width: 0, height: 5}), RangeError)
  assert.throws(() => toImagePoint(1, 1, {left: 0, top: 0, width: 10, height: 10}, {width: 1.5, height: 5}), RangeError)
})

test('stored pixels survive many resizes: percent placement round-trips exactly', () => {
  let r = {x: 54, y: 418, width: 213, height: 76}
  for (const cssWidth of [1100, 975, 768, 390, 332, 1440, 333.33]) {
    const s = {left: 7, top: 3, width: cssWidth, height: cssWidth * img.height / img.width}
    const p = toPercentBox(r, img)
    // Read the overlay corners back through the pointer mapping.
    const a = toImagePoint(s.left + p.left / 100 * s.width, s.top + p.top / 100 * s.height, s, img)
    const b = toImagePoint(s.left + (p.left + p.width) / 100 * s.width, s.top + (p.top + p.height) / 100 * s.height, s, img)
    r = fromPoints(a, b, img)
  }
  assert.deepEqual(r, {x: 54, y: 418, width: 213, height: 76})
})

test('clampRect keeps boxes inside the image with a 1 px minimum', () => {
  assert.deepEqual(clampRect({x: -5, y: -5, width: 20, height: 20}, img), {x: 0, y: 0, width: 20, height: 20})
  assert.deepEqual(clampRect({x: 1099, y: 649, width: 50, height: 50}, img), {x: 1099, y: 649, width: 1, height: 1})
  assert.deepEqual(clampRect({x: 2000, y: 10.6, width: 0, height: -3}, img), {x: 1099, y: 11, width: 1, height: 1})
  assert.deepEqual(clampRect({x: NaN, y: Infinity, width: NaN, height: 5}, img), {x: 0, y: 0, width: 1, height: 5})
  assert.throws(() => clampRect({x: 0, y: 0, width: 1, height: 1}, {width: -1, height: 1}), RangeError)
})

test('drawing from two points in any direction; zero-area taps are rejected', () => {
  assert.deepEqual(fromPoints([300, 200], [100, 50], img), {x: 100, y: 50, width: 200, height: 150})
  assert.equal(fromPoints([10, 10], [10, 90], img), undefined)
  assert.equal(fromPoints([10, 10], [90, 10], img), undefined)
  assert.equal(fromPoints([10, 10], [10, 10], img), undefined)
})

test('move keeps size and stops at every edge', () => {
  const r = {x: 100, y: 100, width: 200, height: 100}
  assert.deepEqual(moveRect(r, 15, -20, img), {x: 115, y: 80, width: 200, height: 100})
  assert.deepEqual(moveRect(r, -500, -500, img), {x: 0, y: 0, width: 200, height: 100})
  assert.deepEqual(moveRect(r, 5000, 5000, img), {x: 900, y: 550, width: 200, height: 100})
})

test('resize from every handle, flipping past the opposite edge, never below 1 px', () => {
  const r = {x: 100, y: 100, width: 200, height: 100}
  assert.deepEqual(HANDLES.length, 8)
  assert.deepEqual(resizeRect(r, 'se', 10, 20, img), {x: 100, y: 100, width: 210, height: 120})
  assert.deepEqual(resizeRect(r, 'nw', 10, 20, img), {x: 110, y: 120, width: 190, height: 80})
  assert.deepEqual(resizeRect(r, 'n', 999, -30, img), {x: 100, y: 70, width: 200, height: 130})
  assert.deepEqual(resizeRect(r, 'e', -250, 0, img), {x: 50, y: 100, width: 50, height: 100})
  assert.deepEqual(resizeRect(r, 'w', 200, 0, img), {x: 300, y: 100, width: 1, height: 100})
  assert.deepEqual(resizeRect(r, 'sw', -5000, 5000, img), {x: 0, y: 100, width: 300, height: 550})
  assert.deepEqual(resizeRect(r, 'ne', 5000, -5000, img), {x: 100, y: 0, width: 1000, height: 200})
  const corner = resizeRect({x: 1090, y: 640, width: 10, height: 10}, 'w', 50, 0, img)
  assert.ok(corner.x + corner.width <= 1100 && corner.width >= 1, JSON.stringify(corner))
})

test('keyboard: arrows move, Shift steps 10, Alt resizes, other keys are left alone', () => {
  const r = {x: 100, y: 100, width: 200, height: 100}
  assert.deepEqual(keyEdit(r, {key: 'ArrowRight'}, img), {x: 101, y: 100, width: 200, height: 100})
  assert.deepEqual(keyEdit(r, {key: 'ArrowUp', shiftKey: true}, img), {x: 100, y: 90, width: 200, height: 100})
  assert.deepEqual(keyEdit(r, {key: 'ArrowRight', altKey: true}, img), {x: 100, y: 100, width: 201, height: 100})
  assert.deepEqual(keyEdit(r, {key: 'ArrowUp', altKey: true, shiftKey: true}, img), {x: 100, y: 100, width: 200, height: 90})
  assert.deepEqual(keyEdit({x: 0, y: 0, width: 1, height: 1}, {key: 'ArrowLeft', altKey: true}, img), {x: 0, y: 0, width: 1, height: 1})
  assert.deepEqual(keyEdit({x: 0, y: 0, width: 5, height: 5}, {key: 'ArrowLeft'}, img), {x: 0, y: 0, width: 5, height: 5})
  for (const e of [{key: 'Tab'}, {key: 'a'}, {key: 'ArrowLeft', ctrlKey: true}, {key: 'ArrowLeft', metaKey: true}])
    assert.equal(keyEdit(r, e, img), undefined)
})

test('helpers: default box, equality and description', () => {
  assert.deepEqual(defaultRect(img), {x: 413, y: 244, width: 275, height: 163})
  assert.deepEqual(defaultRect({width: 1, height: 1}), {x: 0, y: 0, width: 1, height: 1})
  assert.ok(sameRect({x: 1, y: 2, width: 3, height: 4}, {x: 1, y: 2, width: 3, height: 4}))
  assert.ok(!sameRect({x: 1, y: 2, width: 3, height: 4}, undefined))
  assert.equal(describeRect({x: 1, y: 2, width: 3, height: 4}), 'x 1, y 2, 3 × 4 px')
  assert.ok(MAX_EXCLUSIONS >= 4)
})

// 4 × 2 frame: every pixel changes in the after frame.
const f = (v) => ({width: 4, height: 2, data: Uint8ClampedArray.from(Array.from({length: 8}, () => [v, 0, 0, 255]).flat())})

test('exclusions remove dynamic areas from inside, outside and the mask', () => {
  const r = compare(f(0), f(200), {x: 0, y: 0, width: 1, height: 2}, 0, [{x: 3, y: 0, width: 1, height: 2}])
  assert.deepEqual(r, {inside: 2, outside: 4, ignored: 2, mask: Uint8Array.from([0, 1, 1, 0, 0, 1, 1, 0])})
  // Exclusions win over the allowed box where they overlap; overlaps count once.
  const o = compare(f(0), f(200), {x: 0, y: 0, width: 2, height: 2}, 0, [{x: 1, y: 0, width: 2, height: 1}, {x: 2, y: 0, width: 1, height: 2}])
  // Union of exclusions is (1,0), (2,0), (2,1); allowed keeps (0,0), (0,1), (1,1).
  assert.deepEqual([o.inside, o.outside, o.ignored], [3, 2, 3])
  // Unchanged pixels in an exclusion are not counted as ignored.
  assert.equal(compare(f(0), f(0), undefined, 0, [{x: 0, y: 0, width: 4, height: 2}]).ignored, 0)
})

test('invalid exclusions are rejected', () => {
  for (const bad of [{x: -1, y: 0, width: 1, height: 1}, {x: 3, y: 0, width: 2, height: 1}, {x: 0, y: 0, width: 0, height: 1}, {x: 0.5, y: 0, width: 1, height: 1}, null])
    assert.throws(() => compare(f(0), f(1), undefined, 0, [bad]), RangeError, JSON.stringify(bad))
  assert.throws(() => compare(f(0), f(1), undefined, 0, 'x'), RangeError)
})
