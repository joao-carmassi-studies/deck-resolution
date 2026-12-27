import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameTime, formatBytes } from './video.ts';

test('frameTime steps from the start and stays inside the video', () => {
  assert.equal(frameTime(0, 0.5, 100, 10), 0.5);
  assert.equal(frameTime(5, 0.5, 100, 10), 1);
  assert.equal(frameTime(50, 9, 100, 10), 9.99);
  assert.equal(frameTime(1, 0, 100, 0.005), 0);
});

test('formatBytes', () => {
  assert.equal(formatBytes(1500), '2 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3.0 MB');
});
