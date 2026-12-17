import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {analyze, createHandler, prefersWorker, WORKER_MIN_PIXELS} from '../src/core/analyze.ts'
import {LIMITS} from '../src/core/image-import.ts'

const W = 120, H = 80
const blank = () => ({width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(255)})
const paint = (f, x, y, w, h, rgba = [0, 0, 0, 255]) => {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) f.data.set(rgba, (j * W + i) * 4)
  return f
}
// Before: blank. After: an intended edit at (10,10), a far change at (90,60),
// a dynamic area at (60,5) and a faint change at (40,40).
const before = blank()
const after = paint(paint(paint(paint(blank(), 10, 10, 8, 4), 90, 60, 6, 3), 60, 5, 4, 4), 40, 40, 2, 2, [250, 250, 250, 255])
const params = {allowed: {x: 8, y: 8, width: 14, height: 8}, tolerance: 0, exclusions: [{x: 58, y: 3, width: 8, height: 8}], gap: 8, minPixels: 1}
const boxes = (r) => r.groups.map(({x, y, width, height, pixels}) => [x, y, width, height, pixels])

test('groups only outside changes: inside and excluded pixels never reach the overlay', () => {
  const r = analyze(before, after, params)
  assert.equal(r.inside, 32)
  assert.equal(r.ignored, 16)
  assert.equal(r.outside, 22)
  assert.deepEqual(boxes(r), [[90, 60, 6, 3, 18], [40, 40, 2, 2, 4]])
  assert.equal(r.mask.reduce((s, v) => s + v, 0), r.outside)
  for (let y = 10; y < 14; y++) for (let x = 10; x < 18; x++) assert.equal(r.mask[y * W + x], 0, 'inside painted')
  for (let y = 5; y < 9; y++) for (let x = 60; x < 64; x++) assert.equal(r.mask[y * W + x], 0, 'exclusion painted')
  assert.equal(r.width, W)
  assert.ok(Number.isInteger(r.ms) && r.ms >= 0)
})

test('tolerance tunes which changes are grouped', () => {
  assert.deepEqual(boxes(analyze(before, after, {...params, tolerance: 5})), [[90, 60, 6, 3, 18]])
  const all = analyze(before, after, {...params, tolerance: 255})
  assert.deepEqual([all.inside, all.outside, all.ignored, all.groups.length], [0, 0, 0, 0])
})

test('without an allowed region every change is outside', () => {
  const r = analyze(before, after, {...params, allowed: undefined, exclusions: []})
  assert.equal(r.inside, 0)
  assert.equal(r.outside, 32 + 18 + 16 + 4)
  assert.equal(r.groups.length, 4)
})

test('worker policy: larger comparisons use the worker, within import limits', () => {
  assert.equal(WORKER_MIN_PIXELS, 1_000_000)
  assert.equal(prefersWorker(1100, 650), false)
  assert.equal(prefersWorker(1000, 1000), true)
  assert.equal(prefersWorker(1600, 1000), true)
  assert.ok(WORKER_MIN_PIXELS < LIMITS.maxPixels)
})

const framesMsg = (pairId, b = before, a = after) => ({
  type: 'frames', pairId, width: W, height: H,
  before: b.data.slice().buffer, after: a.data.slice().buffer,
})

test('worker handler: frames once, then parameter-only requests with transferable masks', () => {
  const handle = createHandler(() => 0)
  assert.equal(handle(framesMsg(1)), undefined)
  const r1 = handle({type: 'compare', pairId: 1, requestId: 1, params})
  assert.equal(r1.response.type, 'result')
  assert.equal(r1.response.requestId, 1)
  assert.deepEqual(r1.response.result, analyze(before, after, params, () => 0))
  assert.deepEqual(r1.transfer, [r1.response.result.mask.buffer])
  const r2 = handle({type: 'compare', pairId: 1, requestId: 2, params: {...params, tolerance: 5}})
  assert.equal(r2.response.result.groups.length, 1, 'frames are reused')
  // structured clone round trip, as postMessage does
  assert.deepEqual(structuredClone(r2.response, {transfer: r2.transfer}).result.groups, r2.response.result.groups)
})

test('worker handler failure paths return errors instead of throwing', () => {
  const handle = createHandler()
  const err = (reply) => (assert.equal(reply.response.type, 'error'), reply.response.message)
  assert.match(err(handle({type: 'compare', pairId: 1, requestId: 1, params})), /no images/)
  handle(framesMsg(2))
  assert.match(err(handle({type: 'compare', pairId: 1, requestId: 3, params})), /no images/, 'stale pair')
  assert.match(err(handle({type: 'compare', pairId: 2, requestId: 4, params: {...params, tolerance: 999}})), /tolerance/i)
  assert.match(err(handle({type: 'compare', pairId: 2, requestId: 5, params: {...params, allowed: {x: 500, y: 0, width: 1, height: 1}}})), /region/i)
  assert.match(err(handle({type: 'compare', pairId: 2, requestId: 6, params: {...params, gap: 0}})), /merge distance/i)
  handle({...framesMsg(3), after: new ArrayBuffer(8)})
  assert.match(err(handle({type: 'compare', pairId: 3, requestId: 7, params})), /matching RGBA/)
  handle({...framesMsg(4), before: 'nope'})
  assert.match(err(handle({type: 'compare', pairId: 4, requestId: 8, params})), /buffers/)
  assert.match(err(handle({type: 'bogus'})), /Unknown/)
  assert.match(err(handle(undefined)), /Unknown/)
  // A good pair after failures works again.
  handle(framesMsg(5))
  assert.equal(handle({type: 'compare', pairId: 5, requestId: 9, params}).response.type, 'result')
})

test('client wiring: worker is created from a module URL and handled in the hook', () => {
  const hook = readFileSync('src/app/useComparison.ts', 'utf8')
  assert.match(hook, /new Worker\(new URL\("\.\/compare\.worker\.ts", import\.meta\.url\)\)/)
  assert.match(hook, /prefersWorker\(/)
  assert.match(hook, /onerror/)
  const worker = readFileSync('src/app/compare.worker.ts', 'utf8')
  assert.match(worker, /createHandler\(\)/)
  const demo = readFileSync('src/app/Demo.tsx', 'utf8')
  assert.doesNotMatch(demo, /from "\.\.\/core\/compare"/, 'comparison goes through the hook')
  assert.doesNotMatch(demo, /strokeRect\(457/, 'no hard-coded sample outline')
})
