// Drives src/components/GifTrim.astro: start, duration and fps of the GIF to export.
// The Ulanzi takes about `fit` frames, so duration × fps ≤ fit: raising one lowers the
// other, and the clip always plays at real speed (what doesn't fit is left out, not sped up).
import { fitTrim, maxStart } from '../lib/trim.ts';
import { resample } from '../lib/ulanzi-gif.ts';

const wrap = document.getElementById('trim')!;
const posIn = document.getElementById('trimPos') as HTMLInputElement; // the start, as a slider
const posOut = document.getElementById('trimPosOut') as HTMLOutputElement;
const endOut = document.getElementById('trimEnd') as HTMLOutputElement;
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
let total = 0; // seconds
let ownFps = 1;
let isVideo = false;
let fit = Infinity; // frames that fit the Ulanzi limit, from the page's estimate
let lock: 'fps' | 'dur' = 'dur'; // the value the user set last; the other one follows
let ask = { start: 0, dur: Infinity, fps: 1 }; // what the user asked for
let now = { start: 0, dur: 0, fps: 1 }; // what of it fits

const num = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
// always one decimal, so the text doesn't jump while dragging
const sec = (n: number) => `${n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;

/** Source frame for each output frame, the fps, the delay of every output frame, and the stretch in seconds. */
export function selection() {
	const { start, dur, fps } = now;
	const end = Math.min(total, start + dur);
	const indices = delays.length < 2 ? [0] : resample(delays, fps, start * 1000, end * 1000);
	return { indices, fps, delay: 1000 / fps, start, end };
}

/** Recomputes from what the user asked for, so the selection fits. */
function link() {
	now = fitTrim({ ...ask, total, maxFps: ownFps, fit, lock });
	const { indices, fps, start, end } = selection();
	durIn.value = now.dur.toFixed(1);
	fpsIn.value = String(fps);
	fpsOut.value = `${num(fps)} fps`;
	out.value = `${num(indices.length / fps)} s, ${indices.length} frames`;
	posIn.value = String(start);
	posOut.value = sec(start);
	endOut.value = sec(end);
	posIn.setAttribute('aria-valuetext', `${sec(start)}, termina em ${sec(end)}`);
	if (total) {
		bar.style.left = `${(start / total) * 100}%`;
		bar.style.width = `${((end - start) / total) * 100}%`;
	}
	const whole = fit / total;
	// a video's real fps is unknown: ownFps is only the most we take from it
	const original = `Original: ${num(total)} s`;
	if (fit === Infinity) info.textContent = `${original}.`;
	else {
		info.textContent =
			`${original}${isVideo ? '' : ` a ${ownFps} fps`}. ` +
			(whole >= ownFps
				? `Cabe inteiro${isVideo ? '' : ' no fps original'}.`
				: whole >= 1
					? `Para caber inteiro: ~${num(whole)} fps.`
					: 'Não cabe inteiro.');
	}
}

/**
 * Resets the controls for a new source; pass null for a still image (hides them).
 * A GIF starts whole; a `video` starts at 15 fps, with as much of it as fits.
 */
export function setTrimSource(d: number[] | null, video = false) {
	delays = d ?? [];
	const ms = delays.reduce((a, b) => a + b, 0);
	total = ms / 1000;
	wrap.hidden = delays.length < 2;
	fit = Infinity;
	isVideo = video;
	lock = video ? 'fps' : 'dur';
	// above the source's own fps frames would only repeat; 50 fps is the most a GIF plays reliably
	ownFps = Math.min(50, Math.max(1, Math.round((delays.length * 1000) / (ms || 1))));
	ask = { start: 0, dur: Infinity, fps: video ? Math.min(15, ownFps) : ownFps };
	fpsIn.max = String(ownFps);
	posIn.max = String(total); // the bar's scale, so the thumb stays on the stretch's left end
	startIn.value = '0';
	startIn.max = String(maxStart(total));
	durIn.max = total.toFixed(1);
	link();
}

/** The page's estimate of how many frames fit; keeps what the user set last and adjusts the other. */
export function setFit(frames: number) {
	if (frames === fit) return;
	fit = frames;
	link();
}

posIn.addEventListener('input', () => {
	ask.start = Number(posIn.value);
	link(); // also pulls the thumb back from the very end, where nothing would be left
	startIn.value = String(now.start);
});
startIn.addEventListener('input', () => {
	ask.start = Number(startIn.value) || 0;
	link();
});
// only once done typing: rewriting the field on input would fight the keyboard
startIn.addEventListener('change', () => (startIn.value = String(now.start)));
fpsIn.addEventListener('input', () => {
	lock = 'fps';
	ask.fps = Number(fpsIn.value);
	link();
});
// on change, not input: typing "1" on the way to "12" shouldn't clamp the fps yet
durIn.addEventListener('change', () => {
	lock = 'dur';
	ask.dur = Number(durIn.value) || Infinity; // emptied: the whole rest
	link();
});

/** `fn` runs after the values above are updated (these listeners are added after them). */
export function onTrimChange(fn: () => void) {
	scaleIn.addEventListener('change', fn);
	posIn.addEventListener('input', fn);
	startIn.addEventListener('input', fn);
	fpsIn.addEventListener('input', fn);
	durIn.addEventListener('change', fn);
}
