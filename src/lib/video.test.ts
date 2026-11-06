import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameTimes, outSize, formatBytes } from './video.ts';

test('frameTimes samples the trim range at fps', () => {
  const t = frameTimes(0.5, 2.5, 10);
  assert.equal(t.length, 20);
  assert.equal(t[0], 0.5);
  assert.ok(Math.abs(t[19] - 2.4) < 1e-9);
  assert.equal(frameTimes(1, 1, 15).length, 1); // empty range still gives one frame
});

test('outSize keeps the aspect ratio', () => {
  assert.deepEqual(outSize(640, 360, 320), { w: 320, h: 180 });
  assert.deepEqual(outSize(1080, 1920, 101), { w: 101, h: 180 });
  assert.deepEqual(outSize(1000, 1, 10), { w: 10, h: 1 });
});

test('formatBytes', () => {
  assert.equal(formatBytes(1500), '2 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3.0 MB');
});
