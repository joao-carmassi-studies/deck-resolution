// Drives src/components/GifTrim.astro: start, duration and fps of the GIF to export.
// The Ulanzi takes about `fit` frames, so duration × fps ≤ fit: raising one lowers the
// other, and the clip always plays at real speed (what doesn't fit is left out, not sped up).
import { resample } from '../lib/ulanzi-gif.ts';

const wrap = document.getElementById('trim')!;
const startIn = document.getElementById('trimStart') as HTMLInputElement;
const durIn = document.getElementById('trimDur') as HTMLInputElement;
const fpsIn = document.getElementById('trimFps') as HTMLInputElement;
const out = document.getElementById('trimOut') as HTMLOutputElement;
const fpsOut = document.getElementById('trimFpsOut') as HTMLOutputElement;
const info = document.getElementById('trimInfo')!;
const bar = document.getElementById('trimBar')!;
const scaleIn = document.getElementById('trimScale')!; // radios; their change events bubble here

/** Resolution the GIF is converted at, blown back up to the key size as big pixels. */
export const scale = () => Number(scaleIn.querySelector<HTMLInputElement>(':checked')?.value ?? 1);

let delays: number[] = [];
let total = 0; // ms
let ownFps = 1;
let fit = Infinity; // frames that fit the Ulanzi limit, from the page's estimate
let lock: 'fps' | 'dur' = 'dur'; // the value the user set last; the other one follows

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const num = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const start = () => clamp((Number(startIn.value) || 0) * 1000, 0, total);

/** Source frame for each output frame, the fps, and the delay of every output frame. */
export function selection() {
	const fps = Number(fpsIn.value);
	if (delays.length < 2) return { indices: [0], fps, delay: 1000 / fps };
	const s = start();
	const end = clamp(s + (Number(durIn.value) || 0) * 1000, s, total);
	return { indices: resample(delays, fps, s, end), fps, delay: 1000 / fps };
}

/** Recomputes the value the user didn't set last, so the selection fits. */
function link() {
	const left = (total - start()) / 1000; // seconds available after the start
	if (lock === 'fps') {
		durIn.value = (Math.floor(Math.min(left, fit / Number(fpsIn.value)) * 10) / 10 || 0.1).toFixed(1);
	} else {
		const dur = clamp(Number(durIn.value) || left, 0.1, Math.min(left, fit)); // 1 fps is the floor
		durIn.value = dur.toFixed(1);
		fpsIn.value = String(clamp(Math.floor((fit / dur) * 10) / 10, 1, ownFps));
	}
	show();
}

function show() {
	const { indices, fps } = selection();
	fpsOut.value = `${num(fps)} fps`;
	out.value = `${num(indices.length / fps)} s, ${indices.length} frames`;
	if (total) {
		const pct = (ms: number) => `${(ms / total) * 100}%`;
		bar.style.left = pct(start());
		bar.style.width = pct(Math.min(total - start(), (indices.length / fps) * 1000));
	}
	const secs = total / 1000;
	const whole = fit / secs;
	info.textContent = Number.isFinite(fit)
		? `Original: ${num(secs)} s a ${ownFps} fps. ` +
			(whole >= ownFps ? 'Cabe inteiro no fps original.' : `Para caber inteiro: ~${num(whole)} fps.`)
		: '';
}

/** Resets to the whole GIF; pass null for a still image (hides the controls). */
export function setTrimSource(d: number[] | null) {
	delays = d ?? [];
	total = delays.reduce((a, b) => a + b, 0);
	wrap.hidden = delays.length < 2;
	fit = Infinity;
	lock = 'dur';
	// above the source's own fps frames would only repeat; 50 fps is the most a GIF plays reliably
	ownFps = clamp(Math.round((delays.length * 1000) / (total || 1)), 1, 50);
	fpsIn.max = String(ownFps);
	fpsIn.value = String(ownFps);
	startIn.value = '0';
	startIn.max = durIn.max = (total / 1000).toFixed(1);
	durIn.value = (total / 1000).toFixed(1);
	show();
}

/** The page's estimate of how many frames fit; keeps what the user set last and adjusts the other. */
export function setFit(frames: number) {
	if (frames === fit) return;
	fit = frames;
	link();
}

startIn.addEventListener('input', link);
fpsIn.addEventListener('input', () => {
	lock = 'fps';
	link();
});
// on change, not input: typing "1" on the way to "12" shouldn't clamp the fps yet
durIn.addEventListener('change', () => {
	lock = 'dur';
	link();
});

export function onTrimChange(fn: () => void) {
	scaleIn.addEventListener('change', fn);
	startIn.addEventListener('input', fn);
	fpsIn.addEventListener('input', fn);
	durIn.addEventListener('change', fn);
}
