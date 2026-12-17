import test from 'node:test'
import assert from 'node:assert/strict'
import {correctionPrompt, box, PROMPT_GROUPS} from '../src/core/prompt.ts'

const g = (id, x, y, width, height, pixels) => ({id, x, y, width, height, pixels})
const base = {
  width: 1100, height: 650,
  allowed: {x: 54, y: 418, width: 213, height: 76},
  exclusions: [],
  tolerance: 12, gap: 16, minPixels: 1,
  inside: 9876, outside: 3000, ignored: 0,
  groups: [g(1, 470, 41, 120, 21, 2000), g(2, 640, 41, 90, 21, 1000)],
  hidden: {groups: 0, pixels: 0},
  truncated: {groups: 0, pixels: 0},
}
// Words that would describe or explain content rather than measure it.
const CAUSAL = /\b(because|likely|probably|perhaps|maybe|seems?|appears?|looks like|due to|caused by|shift(ed)?|mov(e|ed)|colou?r|font|text|navigation|nav|menu|button|header|padding|margin|layout|css|style)\b/i

test('lists measured coordinates for every group and the allowed area', () => {
  const p = correctionPrompt(base)
  assert.match(p, /both 1100 × 650 px/)
  assert.match(p, /Intended change area: x 54, y 418, 213 × 76 px \(right edge x 267, bottom edge y 494\)\. 9,876 pixels changed inside it\./)
  assert.match(p, /^1\. x 470, y 41, 120 × 21 px \(right edge x 590, bottom edge y 62\), 2,000 changed pixels$/m)
  assert.match(p, /^2\. x 640, y 41, 90 × 21 px .*1,000 changed pixels$/m)
  assert.match(p, /3,000 pixels changed outside the intended change area, in 2 groups:/)
  assert.match(p, /more than 12 of 255/)
  assert.match(p, /up to 16 px apart/)
  assert.match(p, /top-left corner/)
  assert.match(p, /exclusive/)
})

test('never infers a cause, in any state', () => {
  const variants = [
    base,
    {...base, allowed: undefined, inside: 0},
    {...base, outside: 0, groups: []},
    {...base, allowed: undefined, inside: 0, outside: 0, groups: []},
    {...base, exclusions: [{x: 900, y: 20, width: 120, height: 40}], ignored: 77},
    {...base, minPixels: 20, hidden: {groups: 4, pixels: 31}},
    {...base, truncated: {groups: 9, pixels: 120}},
  ]
  for (const v of variants) {
    const p = correctionPrompt(v)
    assert.doesNotMatch(p, CAUSAL, p)
    assert.match(p, v.outside ? /do not say what caused/ : /No pixels changed/)
  }
})

test('no outside changes says so plainly', () => {
  const p = correctionPrompt({...base, outside: 0, groups: []})
  assert.match(p, /No pixels changed outside the intended change area at this tolerance/)
  assert.doesNotMatch(p, /^1\./m)
  assert.match(correctionPrompt({...base, allowed: undefined, outside: 0, groups: []}), /No intended change area was marked[\s\S]*No pixels changed at this tolerance\./)
})

test('without an allowed area every change is listed as outside', () => {
  const p = correctionPrompt({...base, allowed: undefined, inside: 0})
  assert.match(p, /No intended change area was marked/)
  assert.match(p, /3,000 pixels changed in total, in 2 groups/)
  assert.doesNotMatch(p, /inside its area/)
})

test('exclusions, hidden groups and long lists are summarised with counts', () => {
  const p = correctionPrompt({...base, exclusions: [{x: 900, y: 20, width: 120, height: 40}], ignored: 77, minPixels: 20, hidden: {groups: 1, pixels: 5}})
  assert.match(p, /Ignored dynamic areas \(77 changed pixels not counted\):\n- Exclusion 1: x 900, y 20, 120 × 40 px/)
  assert.match(p, /Groups under 20 pixels are not listed\./)
  assert.match(p, /1 smaller group with 5 changed pixels in total is below the minimum size/)
  assert.match(p, /in 3 groups:/, 'hidden groups still count towards the total')

  const many = Array.from({length: 40}, (_, i) => g(i + 1, i * 10, 0, 2, 2, 40 - i))
  const outside = many.reduce((s, x) => s + x.pixels, 0) + 50
  const long = correctionPrompt({...base, outside, groups: many, truncated: {groups: 5, pixels: 50}})
  assert.equal(PROMPT_GROUPS, 30)
  assert.match(long, /^30\. /m)
  assert.doesNotMatch(long, /^31\. /m)
  const rest = many.slice(30).reduce((s, x) => s + x.pixels, 0) + 50
  assert.match(long, new RegExp(`… and 15 more groups with ${rest} changed pixels in total\\.`))
  assert.match(long, /in 45 groups:/)
})

test('singular wording and deterministic output', () => {
  const p = correctionPrompt({...base, inside: 1, outside: 1, groups: [g(1, 0, 0, 1, 1, 1)]})
  assert.match(p, /1 pixel changed inside it/)
  assert.match(p, /1 pixel changed outside the intended change area, in 1 group:/)
  assert.match(p, /1 changed pixel$/m)
  assert.equal(correctionPrompt(base), correctionPrompt(structuredClone(base)))
  assert.equal(box({x: 1, y: 2, width: 3, height: 4}), 'x 1, y 2, 3 × 4 px (right edge x 4, bottom edge y 6)')
})
