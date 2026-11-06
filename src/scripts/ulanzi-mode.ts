// GIF color options. They are set on the video page (src/components/UlanziMode.astro) and
// remembered, so Recortar and Grade export with the same choice; storage is a convenience,
// so failures are ignored.
import { toWebsafe, upscaleNearest } from '../lib/ulanzi-gif.ts';

// present only on the video page; palette and dither are radio groups named after their ids
const smooth = document.getElementById('ulanziSmooth') as HTMLInputElement | null;
const picked = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)!.value;
const pick = (name: string, value: string) => {
	const r = document.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
	if (r) r.checked = true;
};

type Saved = { strength?: string; smooth?: boolean; palette?: string };
function saved(): Saved {
	try {
		return JSON.parse(localStorage.getItem('ulanziMode') ?? '{}') ?? {};
	} catch {
		return {};
	}
}

if (smooth) {
	const s = saved();
	if (s.strength !== undefined) pick('ulanziDither', s.strength);
	smooth.checked = !!s.smooth;
	if (s.palette) pick('ulanziPalette', s.palette);
	const sync = () => {
		const palette = picked('ulanziPalette');
		const original = palette === 'original';
		document.getElementById('ulanziOpts')!.hidden = original;
		document.getElementById('ulanziNote')!.hidden = original;
		const count = document.getElementById('ulanziCount');
		if (count) count.textContent = original ? 'até 256 por quadro' : '216, as do Ulanzi';
		try {
			localStorage.setItem(
				'ulanziMode',
				JSON.stringify({ strength: picked('ulanziDither'), smooth: smooth.checked, palette }),
			);
		} catch {}
	};
	sync();
	document.getElementById('ulanzi')!.addEventListener('change', sync);
}

export type UlanziMode = { original: boolean; strength: number; smooth: boolean };

export function ulanziMode(): UlanziMode {
	if (smooth) {
		return {
			original: picked('ulanziPalette') === 'original',
			strength: Number(picked('ulanziDither')),
			smooth: smooth.checked,
		};
	}
	// Recortar and Grade always output the Ulanzi palette. "Original" (or nothing chosen yet)
	// becomes plain rounding, which is exactly what the Ulanzi would do to the GIF itself.
	const s = saved();
	if (s.palette !== 'ulanzi') return { original: false, strength: 0, smooth: false };
	return { original: false, strength: Number(s.strength ?? 0.5), smooth: !!s.smooth };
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
