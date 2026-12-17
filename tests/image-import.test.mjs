import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'
import {deflateSync, crc32} from 'node:zlib'
import {
  LIMITS, HEADER_BYTES, ImportError, sniffImage, inspectHeader,
  checkFileSize, checkDimensions, checkPair, checkCount, formatBytes,
} from '../src/core/image-import.ts'

// Minimal real PNG encoder for local fixtures (RGBA, no filter).
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])), 8 + data.length)
  return out
}
function png(width, height) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  const raw = Buffer.alloc((width * 4 + 1) * height)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ])
}
function riff(fourcc, body) {
  const b = Buffer.alloc(12 + 8 + body.length)
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WEBP', 8)
  b.write(fourcc, 12); b.writeUInt32LE(body.length, 16); body.copy(b, 20)
  return b
}
const vp8 = (w, h) => {
  const body = Buffer.alloc(10)
  body.set([0x9d, 0x01, 0x2a], 3); body.writeUInt16LE(w, 6); body.writeUInt16LE(h, 8)
  return riff('VP8 ', body)
}
const vp8l = (w, h) => {
  const body = Buffer.alloc(5)
  body[0] = 0x2f
  body.writeUInt32LE(((w - 1) | ((h - 1) << 14)) >>> 0, 1)
  return riff('VP8L', body)
}
const vp8x = (w, h) => {
  const body = Buffer.alloc(10)
  body.writeUIntLE(w - 1, 4, 3); body.writeUIntLE(h - 1, 7, 3)
  return riff('VP8X', body)
}
const head = (buf) => new Uint8Array(buf.subarray(0, HEADER_BYTES))
const code = (c) => (e) => e instanceof ImportError && e.code === c

test('reads PNG and every WebP header variant from bytes', () => {
  assert.deepEqual(sniffImage(head(png(390, 844))), {format: 'png', width: 390, height: 844})
  assert.deepEqual(sniffImage(head(vp8(1440, 900))), {format: 'webp', width: 1440, height: 900})
  assert.deepEqual(sniffImage(head(vp8l(768, 1024))), {format: 'webp', width: 768, height: 1024})
  assert.deepEqual(sniffImage(head(vp8x(6000, 1000))), {format: 'webp', width: 6000, height: 1000})
  assert.equal(sniffImage(head(vp8l(16384, 1))).width, 16384)
})

test('format comes from content, not name or MIME', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array(28).fill(0)])
  const gif = new TextEncoder().encode('GIF89a' + '\0'.repeat(26))
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')
  for (const bytes of [jpeg, gif, svg, new Uint8Array(0)]) assert.throws(() => sniffImage(bytes), code('type'))
})

test('rejects damaged, truncated and zero-size headers', () => {
  const p = png(10, 10)
  assert.throws(() => sniffImage(head(p).slice(0, 20)), code('header'))
  const badIhdr = Buffer.from(p); badIhdr.write('IHDX', 12)
  assert.throws(() => sniffImage(head(badIhdr)), code('header'))
  assert.throws(() => sniffImage(head(png(0, 10))), code('header'))
  const badVp8 = vp8(10, 10); badVp8[23] = 0
  assert.throws(() => sniffImage(head(badVp8)), code('header'))
  const badVp8l = vp8l(10, 10); badVp8l[20] = 0
  assert.throws(() => sniffImage(head(badVp8l)), code('header'))
  assert.throws(() => sniffImage(head(riff('ALPH', Buffer.alloc(10)))), code('header'))
  assert.throws(() => sniffImage(head(vp8(0, 5))), code('header'))
})

test('memory guard: byte, side and pixel limits run before decoding', () => {
  checkFileSize(LIMITS.maxBytes)
  assert.throws(() => checkFileSize(LIMITS.maxBytes + 1),
    (e) => code('bytes')(e) && e.message === 'The file is 8.1 MB. The limit is 8 MB per image.')
  assert.throws(() => checkFileSize(0), code('empty'))
  assert.throws(() => checkFileSize(-1), code('empty'))
  checkDimensions(LIMITS.maxSide, 1000)
  checkDimensions(3000, 2000)
  assert.throws(() => checkDimensions(LIMITS.maxSide + 1, 1), code('side'))
  assert.throws(() => checkDimensions(1, LIMITS.maxSide + 1), code('side'))
  assert.throws(() => checkDimensions(3000, 2001), code('pixels'))
  // Header claims a huge canvas in a tiny file: rejected without decoding.
  const bomb = png(5000, 5000)
  assert.ok(bomb.length < 200_000)
  assert.throws(() => inspectHeader(bomb.length, head(bomb)), code('pixels'))
  assert.throws(() => inspectHeader(100, head(vp8x(16_000_000, 1))), code('side'))
  assert.deepEqual(inspectHeader(1000, head(vp8(1280, 720))), {format: 'webp', width: 1280, height: 720})
  assert.throws(() => inspectHeader(LIMITS.maxBytes + 1, head(png(1, 1))), code('bytes'))
})

test('pair and count checks explain the problem', () => {
  checkPair({width: 1280, height: 720}, {width: 1280, height: 720})
  assert.throws(() => checkPair({width: 1280, height: 720}, {width: 1279, height: 720}),
    (e) => code('mismatch')(e) && /1280 × 720.*1279 × 720/.test(e.message))
  assert.throws(() => checkPair({width: 10, height: 10}, {width: 10, height: 11}), code('mismatch'))
  checkCount(1); checkCount(2)
  assert.throws(() => checkCount(0), code('count'))
  assert.throws(() => checkCount(3), code('count'))
  assert.equal(formatBytes(LIMITS.maxBytes), '8 MB')
  assert.equal(formatBytes(1536), '1.5 KB')
})

test('client source never sends data over the network', () => {
  const files = []
  const walk = (dir) => readdirSync(dir, {withFileTypes: true}).forEach((d) =>
    d.isDirectory() ? walk(join(dir, d.name)) : /\.(tsx?|m?js)$/.test(d.name) && files.push(join(dir, d.name)))
  walk('src')
  assert.ok(files.some((f) => f.endsWith('decode.ts')))
  const banned = /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|RTCPeerConnection|<form\b|\baction=|serviceWorker/
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), banned, f)
})
