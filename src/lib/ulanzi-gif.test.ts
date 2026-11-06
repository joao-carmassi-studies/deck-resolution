import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toWebsafe, resample, upscaleNearest, encodeForUlanzi, estimateFit, LEVELS, WEBSAFE } from './ulanzi-gif.ts';
import { decodeGif } from './gif.ts';

const noise = (w: number, h: number, seed: number) => {
	const d = new Uint8ClampedArray(w * h * 4);
	for (let i = 0; i < d.length; i++) d[i] = (i * 2654435761 + seed * 97) % 256;
	for (let i = 3; i < d.length; i += 4) d[i] = 255;
	return d;
};

test('toWebsafe only outputs palette levels and blacks out transparency', () => {
	const src = noise(16, 8, 1);
	src[3] = 0; // first pixel transparent
	for (const strength of [0, 0.5, 1]) {
		const out = toWebsafe(src, 16, strength);
		for (let i = 0; i < out.length; i += 4) {
			for (let c = 0; c < 3; c++) assert.ok(LEVELS.includes(out[i + c]));
			assert.equal(out[i + 3], 255);
		}
		assert.deepEqual([...out.slice(0, 3)], [0, 0, 0]);
	}
	assert.equal(WEBSAFE.length, 216);
});

test('resample picks the frame on screen at each tick', () => {
	const d = [100, 100, 100, 100, 100]; // 10 fps source, 500 ms
	assert.deepEqual(resample(d, 10, 0, 500), [0, 1, 2, 3, 4]);
	assert.deepEqual(resample(d, 5, 0, 500), [0, 2, 4]);
	assert.deepEqual(resample(d, 20, 200, 400), [2, 2, 3, 3]);
	assert.deepEqual(resample(d, 10, 450, 460), [4]); // window shorter than a frame
});

test('encodeForUlanzi fits the budget and round-trips exact palette colors', async () => {
	const w = 64, h = 32;
	const frames = Array.from({ length: 20 }, (_, i) => ({ data: toWebsafe(noise(w, h, i), w, 1), delay: 100 }));
	const { bytes, kept, total } = await encodeForUlanzi(frames, w, h, undefined, 12_000);
	assert.ok(bytes.length <= 12_000, `size ${bytes.length}`);
	assert.ok(kept < total && kept >= 1);
	const out = decodeGif(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
	assert.equal(out.frames.length, kept);
	assert.equal(out.frames.reduce((a, f) => a + f.delay, 0), kept * 100); // cut off the end, same speed
	// kept frames are the first ones: pixels must match exactly
	assert.deepEqual(out.frames[0].data, frames[0].data);
});

test('toWebsafe leaves web-safe frames unchanged at any strength', () => {
	const ws = toWebsafe(noise(16, 8, 3), 16, 1);
	for (const strength of [0, 0.5, 1]) assert.deepEqual(toWebsafe(ws, 16, strength), ws);
});

test('estimateFit predicts what encodeForUlanzi keeps', async () => {
	const w = 64, h = 32;
	const frames = Array.from({ length: 40 }, (_, i) => ({ data: toWebsafe(noise(w, h, i), w, 1), delay: 100 }));
	const fit = estimateFit([0, 13, 26].map((i) => frames[i].data), w, h, 20_000);
	const { kept } = await encodeForUlanzi(frames, w, h, undefined, 20_000);
	assert.ok(Math.abs(fit - kept) <= 2, `estimate ${fit}, kept ${kept}`);
	const flat = new Uint8ClampedArray(w * h * 4).fill(255);
	assert.ok(estimateFit([flat], w, h, 20_000) > fit);
});


test('upscaleNearest turns each pixel into a block', () => {
	const px = (r: number) => [r, 0, 0, 255];
	const src = new Uint8ClampedArray([...px(1), ...px(2), ...px(3), ...px(4)]); // 2x2
	const out = upscaleNearest(src, 2, 2, 4, 2);
	assert.deepEqual([...out].filter((_, i) => i % 4 === 0), [1, 1, 2, 2, 3, 3, 4, 4]);
});
