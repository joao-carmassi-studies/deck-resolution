// Run with: npm test (runs every src/lib/*.test.ts)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCrop, clampRect, centerH, centerV } from './crop.ts';
import { decodeGif, createGifWriter } from './gif.ts';

test('fitCrop keeps ratio and stays inside the image', () => {
  const r = fitCrop(400, 200, 1, 1);
  assert.deepEqual(r, { x: 100, y: 0, w: 200, h: 200 });
  const wide = fitCrop(400, 200, 16 / 9, 0.5, 0, 0);
  assert.equal(wide.x, 0);
  assert.equal(wide.y, 0);
  assert.ok(Math.abs(wide.w / wide.h - 16 / 9) < 0.02);
});

test('clampRect and center', () => {
  assert.deepEqual(clampRect({ x: 390, y: -5, w: 50, h: 50 }, 400, 200), { x: 350, y: 0, w: 50, h: 50 });
  const r = { x: 0, y: 0, w: 100, h: 50 };
  assert.equal(centerH(r, 400).x, 150);
  assert.equal(centerV(r, 200).y, 75);
});

test('gif round trip keeps frames, delays and transparency', () => {
  const w = 4, h = 2;
  const red = new Uint8ClampedArray(w * h * 4);
  const blue = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    red.set([255, 0, 0, 255], i * 4);
    blue.set(i === 0 ? [0, 0, 0, 0] : [0, 0, 255, 255], i * 4);
  }
  const writer = createGifWriter(w, h);
  writer.add(red, 100);
  writer.add(blue, 250);
  const bytes = writer.finish();

  const out = decodeGif(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  assert.equal(out.width, w);
  assert.equal(out.frames.length, 2);
  assert.deepEqual(out.frames.map((f) => f.delay), [100, 250]);
  assert.deepEqual([...out.frames[0].data.slice(0, 4)], [255, 0, 0, 255]);
  // pixel 0 of frame 2 is transparent: disposal must have cleared the red below it
  assert.equal(out.frames[1].data[3], 0);
  assert.deepEqual([...out.frames[1].data.slice(4, 8)], [0, 0, 255, 255]);
});
