export type TrimAsk = {
	total: number; // length of the source, seconds
	maxFps: number;
	fit: number; // frames that fit the budget; Infinity = no limit
	start: number;
	dur: number; // Infinity = the whole rest
	fps: number;
	lock: 'fps' | 'dur'; // which of the two is kept when both don't fit
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const floor1 = (n: number) => Math.floor(n * 10) / 10;

/** Last start (in 0.1 s steps, like the controls) that still leaves something to export. */
export const maxStart = (total: number) => Math.max(0, Math.floor(total * 10 - 1) / 10);

/**
 * What is really exported for what the user asked. Always computed from the request, never
 * from the previous result, so a tighter spot (start near the end) leaves nothing behind.
 */
export function fitTrim({ total, maxFps, fit, start, dur, fps, lock }: TrimAsk) {
	const s = clamp(Math.round(start * 10) / 10, 0, maxStart(total));
	const room = lock === 'fps' ? floor1(fit / fps) : fit; // 1 fps is the floor
	const d = Math.min(total - s, Math.max(0.1, Math.min(dur, room)));
	return { start: s, dur: d, fps: lock === 'fps' ? fps : clamp(floor1(fit / d), 1, Math.min(fps, maxFps)) };
}
