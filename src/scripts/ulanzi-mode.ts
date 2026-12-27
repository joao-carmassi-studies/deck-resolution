// GIF color options (src/components/UlanziMode.astro). The choice is remembered; storage is a
// convenience, so failures are ignored.
import { toWebsafe, upscaleNearest } from '../lib/ulanzi-gif.ts';

// palette and dither are radio groups named after their ids
const smooth = document.getElementById('ulanziSmooth') as HTMLInputElement;
const picked = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)!.value;
const pick = (name: string, value?: string) => {
	const r = document.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
	if (r) r.checked = true;
};

// not the older 'ulanziMode' key: the video page wrote "original" there without anyone choosing it
const KEY = 'gifColors';
type Saved = { strength?: string; smooth?: boolean; palette?: string };
function saved(): Saved {
	try {
		return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
	} catch {
		return {};
	}
}

/** Shows only what applies to the chosen palette. */
function sync() {
	const { original } = ulanziMode();
	for (const id of ['ulanziOpts', 'ulanziNote', 'trimScale']) document.getElementById(id)!.hidden = original;
	document.getElementById('originalNote')!.hidden = !original;
	document.getElementById('ulanziCount')!.textContent = original ? 'até 256 por quadro' : '216, as do Ulanzi';
}

const s = saved();
pick('ulanziDither', s.strength);
pick('ulanziPalette', s.palette);
smooth.checked = !!s.smooth;
sync();
document.getElementById('ulanzi')!.addEventListener('change', () => {
	sync();
	try {
		localStorage.setItem(
			KEY,
			JSON.stringify({ strength: picked('ulanziDither'), smooth: smooth.checked, palette: picked('ulanziPalette') }),
		);
	} catch {}
});

export type UlanziMode = { original: boolean; strength: number; smooth: boolean };

export function ulanziMode(): UlanziMode {
	return {
		original: picked('ulanziPalette') === 'original',
		strength: Number(picked('ulanziDither')),
		smooth: smooth.checked,
	};
}

/**
 * Clears the canvas, runs `paint` (with a light blur when "Suavizar" is on: smoother
 * areas compress better, so more frames fit) and returns the web-safe pixels;
 * with `original` the pixels are returned untouched. `scale` < 1 converts at that
 * resolution and blows it back up as big pixels (more frames fit, looks pixelated).
 */
export function ulanziFrame(
	ctx: CanvasRenderingContext2D,
	w: number,
	h: number,
	paint: () => void,
	mode: UlanziMode,
	scale = 1,
) {
	ctx.clearRect(0, 0, w, h);
	ctx.filter = mode.smooth && !mode.original ? 'blur(1px)' : 'none';
	paint();
	ctx.filter = 'none';
	if (mode.original) return ctx.getImageData(0, 0, w, h).data;
	if (scale >= 1) return toWebsafe(ctx.getImageData(0, 0, w, h).data, w, mode.strength);
	const sw = Math.max(1, Math.round(w * scale));
	const sh = Math.max(1, Math.round(h * scale));
	const small = smallCanvas(sw, sh);
	small.clearRect(0, 0, sw, sh);
	small.drawImage(ctx.canvas, 0, 0, w, h, 0, 0, sw, sh);
	return upscaleNearest(toWebsafe(small.getImageData(0, 0, sw, sh).data, sw, mode.strength), sw, sh, w, h);
}

let small: CanvasRenderingContext2D | null = null;
function smallCanvas(w: number, h: number) {
	small ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
	if (small.canvas.width !== w || small.canvas.height !== h) Object.assign(small.canvas, { width: w, height: h });
	small.imageSmoothingQuality = 'high';
	return small;
}

const num = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

let estimateTimer = 0;
/** Runs `fn` once things stop changing, so dragging the crop stays smooth. */
export function scheduleEstimate(fn: () => void) {
	clearTimeout(estimateTimer);
	estimateTimer = window.setTimeout(fn, 250);
}

/** Status line for a finished GIF. */
export function keptMessage(kept: number, total: number, fps: number) {
	return kept >= total
		? `${kept} frames, ${num(kept / fps)} s a ${num(fps)} fps`
		: `cortado para ${num(kept / fps)} s (${kept} de ${total} frames) para caber no Ulanzi`;
}
