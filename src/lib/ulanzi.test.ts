import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS, keyRect, bbox, sourceRect, fileName } from './ulanzi.ts';

const key = (id: string) => KEYS.find((k) => k.id === id)!;

test('layout has 13 square keys and one wide key', () => {
  assert.equal(KEYS.length, 14);
  const wide = KEYS.filter((k) => k.wide);
  assert.deepEqual(wide.map((k) => k.id), ['3_2']);
  assert.equal(KEYS.some((k) => k.id === '4_2'), false);
});

test('wide key rect and output size', () => {
  const k = key('3_2');
  assert.deepEqual(keyRect(k, 66), { x: 786, y: 524, w: 458, h: 196 });
  assert.deepEqual([k.outW, k.outH], [458, 196]);
  assert.deepEqual([key('0_0').outW, key('0_0').outH], [196, 196]);
});

test('bbox of the 3 right columns', () => {
  const right = KEYS.filter((k) => k.col >= 2);
  assert.equal(right.length, 8);
  assert.deepEqual(bbox(right, 66), { x: 524, y: 0, w: 720, h: 720 });
});

test('source rect follows a scaled crop', () => {
  const right = KEYS.filter((k) => k.col >= 2);
  const box = bbox(right, 66);
  const crop = { x: 100, y: 50, w: 360, h: 360 }; // half the box size
  assert.deepEqual(sourceRect(key('4_0'), box, crop, 66), { x: 362, y: 50, w: 98, h: 98 });
  assert.deepEqual(sourceRect(key('3_2'), box, crop, 66), { x: 231, y: 312, w: 229, h: 98 });
});

test('gap changes move keys and the box', () => {
  assert.deepEqual(keyRect(key('3_2'), 0), { x: 588, y: 392, w: 392, h: 196 });
  assert.deepEqual(bbox(KEYS, 0), { x: 0, y: 0, w: 980, h: 588 });
  assert.deepEqual(bbox(KEYS, 100), { x: 0, y: 0, w: 1380, h: 788 });
});

test('file names', () => {
  assert.equal(fileName('foto', key('2_0'), 'png'), 'foto-l1-c3.png');
  assert.equal(fileName('anim', key('3_2'), 'gif'), 'anim-larga.gif');
});
