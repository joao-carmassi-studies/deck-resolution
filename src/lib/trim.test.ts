import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitTrim, maxStart, type TrimAsk } from './trim.ts';

const ask: TrimAsk = { total: 10, maxFps: 30, fit: 45, start: 0, dur: Infinity, fps: 15, lock: 'fps' };

test('with the fps kept, the duration follows from the budget', () => {
	assert.deepEqual(fitTrim(ask), { start: 0, dur: 3, fps: 15 });
	assert.equal(fitTrim({ ...ask, fps: 5 }).dur, 9);
	assert.equal(fitTrim({ ...ask, dur: 2 }).dur, 2); // never longer than asked
});

test('with the duration kept, the fps follows from the budget', () => {
	assert.deepEqual(fitTrim({ ...ask, lock: 'dur', fps: 30 }), { start: 0, dur: 10, fps: 4.5 });
	assert.deepEqual(fitTrim({ ...ask, lock: 'dur', total: 600 }), { start: 0, dur: 45, fps: 1 });
});

test('start at the end leaves 0.1 s, and moving back restores the duration', () => {
	const end = fitTrim({ ...ask, start: 99 });
	assert.equal(end.start, 9.9);
	assert.ok(Math.abs(end.dur - 0.1) < 1e-9);
	assert.equal(fitTrim({ ...ask, start: 0 }).dur, 3);
});

test('no limit: the whole rest at the fps asked', () => {
	for (const lock of ['fps', 'dur'] as const) {
		assert.deepEqual(fitTrim({ ...ask, lock, fit: Infinity, start: 4 }), { start: 4, dur: 6, fps: 15 });
	}
});

test('sources shorter than one step stay inside their length', () => {
	assert.equal(maxStart(0.04), 0);
	assert.deepEqual(fitTrim({ ...ask, total: 0.04, start: 1 }), { start: 0, dur: 0.04, fps: 15 });
});
