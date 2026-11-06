// GIFs for the Ulanzi: Ulanzi Studio re-encodes every GIF with the fixed 216-color
// web-safe palette and no dithering (colors band badly), as full frames at the key's
// size. Measured on the user's D200X (wide key):
// - frames already on the web-safe palette come through pixel-identical;
// - its file size matches ours (full frames, same palette) within ~2%;
// - if its file is over 600 KiB it drops frames until it is under 512 KiB; otherwise
//   it keeps every frame (612827 B kept all, ~618 KB lost frames, 557437 B of video kept all);
// - what counts is its own file: our file's size, padding or frame-diff tricks don't matter,
//   and there is no frame count or fps limit (150 frames at 20 ms arrived intact).
// So: dither to the web-safe palette ourselves and keep under the budget.
import { createGifWriter } from './gif.ts';

export const LEVELS = [0, 51, 102, 153, 204, 255];
export const WEBSAFE = LEVELS.flatMap((r) => LEVELS.flatMap((g) => LEVELS.map((b) => [r, g, b])));
// 585 KiB of ours lands at most ~2% higher on Ulanzi's side, under its 600 KiB trigger
export const ULANZI_BUDGET = 585 * 1024;

// Ulanzi stores wide-key GIFs at 460x200 (not the 458x196 of PNGs); sending that size
// avoids a resample that would add off-palette colors.
// shortcut: square-key GIF size not measured yet, assumed 196x196
export const ulanziGifSize = (wide: boolean) => (wide ? { w: 460, h: 200 } : { w: 196, h: 196 });

// 8x8 ordered-dither thresholds: a fixed pattern compresses far better than error diffusion
const BAYER = [
	0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54,
	22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29,
	53, 21,
];

/**
 * Maps RGBA to the web-safe palette. `strength` 0 = plain rounding (banding),
 * 1 = full ordered dither (truest colors, bigger file). Transparent pixels become black,
 * like an empty key.
 */
export function toWebsafe(rgba: Uint8ClampedArray, width: number, strength: number) {
	const out = new Uint8ClampedArray(rgba.length);
	for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
		const t = rgba[i + 3] < 128 ? null : ((BAYER[((p / width) & 7) * 8 + ((p % width) & 7)] + 0.5) / 64 - 0.5) * 51 * strength;
		for (let c = 0; c < 3; c++) {
			out[i + c] = t === null ? 0 : Math.min(5, Math.max(0, Math.round((rgba[i + c] + t) / 51))) * 51;
		}
		out[i + 3] = 255;
	}
	return out;
}

/**
 * Source frames to show at `fps`, from `startMs` up to `endMs`: frame k is whatever the
 * source shows at startMs + k/fps. Never empty.
 */
export function resample(delays: number[], fps: number, startMs: number, endMs: number) {
	const step = 1000 / fps;
	const out: number[] = [];
	let i = 0;
	let frameEnd = delays[0] ?? 0;
	for (let t = startMs; t < endMs || !out.length; t += step) {
		while (i < delays.length - 1 && frameEnd <= t) frameEnd += delays[++i];
		out.push(i);
		if (i === delays.length - 1 && frameEnd <= t) break; // past the end of the source
	}
	return out;
}

type Frame = { data: Uint8ClampedArray; delay: number };

/**
 * Encodes web-safe frames; if the file is over the budget (the estimate is approximate)
 * it cuts frames off the end, so speed and fps stay as chosen.
 * `onFrame` runs after each encoded frame so the page can show progress and yield.
 */
export async function encodeForUlanzi(
	frames: Frame[],
	width: number,
	height: number,
	onFrame: (done: number, total: number, pass: number) => Promise<void> | void = () => {},
	budget = ULANZI_BUDGET,
) {
	let keep = frames.length;
	for (let pass = 1; ; pass++) {
		const writer = createGifWriter(width, height, WEBSAFE);
		for (let i = 0; i < keep; i++) {
			writer.add(frames[i].data, frames[i].delay);
			await onFrame(i + 1, keep, pass);
		}
		const bytes = writer.finish();
		if (bytes.length <= budget || keep === 1) return { bytes, kept: keep, total: frames.length };
		// size grows about linearly with frame count; 3% under to avoid an extra pass
		keep = Math.max(1, Math.min(keep - 1, Math.floor(((keep * budget) / bytes.length) * 0.97)));
	}
}

/**
 * How many frames fit the budget, judged from a few sample frames (already web-safe).
 * Ulanzi writes full frames, so size grows about linearly with the frame count.
 */
export function estimateFit(samples: Uint8ClampedArray[], width: number, height: number, budget = ULANZI_BUDGET) {
	const size = (list: Uint8ClampedArray[]) => {
		const writer = createGifWriter(width, height, WEBSAFE);
		for (const s of list) writer.add(s, 100);
		return writer.finish().length;
	};
	// encoding the samples once and twice cancels out the header and palette
	const one = size(samples);
	const perFrame = Math.max(1, (size([...samples, ...samples]) - one) / samples.length);
	return Math.max(1, Math.floor((budget - (one - perFrame * samples.length)) / perFrame));
}

/**
 * Nearest-neighbor resize of RGBA pixels: blows a low-res frame back up to the key size
 * as big square pixels, which compress better, so more frames fit.
 */
export function upscaleNearest(src: Uint8ClampedArray, sw: number, sh: number, w: number, h: number) {
	const out = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++) {
		const row = Math.floor((y * sh) / h) * sw;
		for (let x = 0; x < w; x++) {
			const s = (row + Math.floor((x * sw) / w)) * 4;
			out.set(src.subarray(s, s + 4), (y * w + x) * 4);
		}
	}
	return out;
}
