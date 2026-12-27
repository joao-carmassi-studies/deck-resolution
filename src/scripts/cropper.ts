import { fitCrop, clampRect, centerH, centerV, type Rect } from '../lib/crop.ts';
import { createGifWriter, decodeGif } from '../lib/gif.ts';
import { stash, unstash } from '../lib/stash.ts';
import { formatBytes, frameTime, openVideo, seek, type Clip } from '../lib/video.ts';
import { encodeForUlanzi, estimateFit } from '../lib/ulanzi-gif.ts';
import { ulanziMode, keptMessage, ulanziFrame, scheduleEstimate, type UlanziMode } from './ulanzi-mode.ts';
import { selection, scale, setTrimSource, setFit, onTrimChange } from './gif-trim.ts';
import { transcode } from './transcode.ts';

type Source = {
	name: string;
	type: string;
	width: number;
	height: number;
	animated: boolean; // GIF or video: exported as a GIF
	frames: { img: HTMLCanvasElement; delay: number }[]; // empty for a video
	clip?: Clip;
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const fileInput = $<HTMLInputElement>('file');
const drop = $('drop');
const stage = $<HTMLCanvasElement>('stage');
const out = $<HTMLCanvasElement>('out');
const outW = $<HTMLInputElement>('outW');
const outH = $<HTMLInputElement>('outH');
const zoom = $<HTMLInputElement>('zoom');
const zoomOut = $<HTMLOutputElement>('zoomOut');
const pos = $<HTMLOutputElement>('pos');
const dl = $<HTMLButtonElement>('download');
const cancelBtn = $<HTMLButtonElement>('cancel');
const warn = $('warn');
const status = $('status');
const sctx = stage.getContext('2d')!;
const octx = out.getContext('2d')!;

let src: Source | null = null;
let crop: Rect = { x: 0, y: 0, w: 1, h: 1 };
let frame = 0;
let step = 0; // position in selection().indices while previewing a GIF
let timer = 0;
let job: AbortController | null = null; // the export under way

// While a field is empty or mid-edit, keep the last valid size instead of jumping to 1px.
function readSize(input: HTMLInputElement, fallback: number) {
	const n = Math.round(Number(input.value));
	return n >= 1 ? Math.min(4096, n) : fallback;
}
const size = () => ({ w: readSize(outW, out.width), h: readSize(outH, out.height) });

function canvasFrom(img: CanvasImageSource | ImageData, w: number, h: number) {
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	const ctx = c.getContext('2d')!;
	if (img instanceof ImageData) ctx.putImageData(img, 0, 0);
	else ctx.drawImage(img, 0, 0);
	return c;
}

// lg: in crop.astro, where the stage card takes the window's free height
const fillsWindow = matchMedia('(min-width: 64rem)');

/** Scales the stage to fill the panel (up or down); below lg, max 70% of the window height. */
function layout() {
	if (!src) return;
	const maxH = fillsWindow.matches ? drop.clientHeight - 24 : innerHeight * 0.7;
	const s = Math.min((drop.clientWidth - 24) / src.width, maxH / src.height);
	stage.style.width = `${src.width * s}px`;
	stage.style.height = `${src.height * s}px`;
	// upscaled pixels stay sharp so 1px nudges are visible
	stage.style.imageRendering = s >= 2 ? 'pixelated' : 'auto';
}

function draw() {
	if (!src) return;
	// a video between pictures would paint nothing: keep the last one, 'seeked' draws again
	if (src.clip && src.clip.live.readyState < 2) return;
	const img = src.clip ? src.clip.live : src.frames[frame].img;
	const { w, h } = size();

	sctx.clearRect(0, 0, stage.width, stage.height);
	sctx.drawImage(img, 0, 0);
	sctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
	sctx.beginPath();
	sctx.rect(0, 0, stage.width, stage.height);
	sctx.rect(crop.x, crop.y, crop.w, crop.h);
	sctx.fill('evenodd');
	// stroke ~2 screen pixels wide whatever the image is scaled to
	const px = stage.width / (stage.clientWidth || stage.width);
	sctx.lineWidth = 2 * px;
	sctx.strokeStyle = '#c6f24e'; // the data hue: the crop is what gets exported
	sctx.strokeRect(crop.x + px, crop.y + px, crop.w - 2 * px, crop.h - 2 * px);

	// rule-of-thirds guides to help compose the crop
	sctx.lineWidth = px;
	sctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
	sctx.beginPath();
	for (const f of [1 / 3, 2 / 3]) {
		const x = crop.x + crop.w * f;
		const y = crop.y + crop.h * f;
		sctx.moveTo(x, crop.y);
		sctx.lineTo(x, crop.y + crop.h);
		sctx.moveTo(crop.x, y);
		sctx.lineTo(crop.x + crop.w, y);
	}
	sctx.stroke();

	if (out.width !== w || out.height !== h) {
		out.width = w;
		out.height = h;
	}
	octx.clearRect(0, 0, w, h);
	octx.imageSmoothingQuality = 'high';
	const paint = () => octx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h);
	const mode = ulanziMode();
	// preview what the key will really show
	if (src.animated && !mode.original) octx.putImageData(new ImageData(ulanziFrame(octx, w, h, paint, mode, scale()), w, h), 0, 0);
	else paint();

	pos.value = `x ${crop.x} · y ${crop.y} · ${crop.w}×${crop.h}`;
}

let queue: Promise<unknown> = Promise.resolve();
/** Estimates and exports take turns: both seek the same offscreen video. */
function exclusive<T>(run: () => Promise<T>) {
	const p = queue.then(run);
	queue = p.catch(() => {});
	return p;
}

function newContext(w: number, h: number) {
	const ctx = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', {
		willReadFrequently: true,
	})!;
	ctx.imageSmoothingQuality = 'high';
	return ctx;
}

type Output = { crop: Rect; w: number; h: number; mode: UlanziMode; scale: number };
const output = (): Output => ({ crop: { ...crop }, ...size(), mode: ulanziMode(), scale: scale() });

/** One frame of the GIF to export. `at` is a time in seconds for a video, a frame index for a GIF. */
async function render(s: Source, ctx: CanvasRenderingContext2D, at: number, o: Output) {
	if (s.clip) await seek(s.clip.seeker, at);
	const img = s.clip ? s.clip.seeker : s.frames[at].img;
	const { crop: r, w, h } = o;
	return ulanziFrame(ctx, w, h, () => ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, w, h), o.mode, o.scale);
}

/**
 * How many frames fit the Ulanzi limit, from 3 frames sampled between the trim start and
 * the end of the GIF (6 s later at most in a video, which can be much longer than the clip).
 */
async function measure(s: Source, o: Output) {
	const { indices, start } = selection();
	const first = s.clip ? start : indices[0];
	const last = s.clip ? Math.min(s.clip.duration, start + 6) : s.frames.length - 1;
	const middle = s.clip ? (first + last) / 2 : (first + last) >> 1;
	const ctx = newContext(o.w, o.h);
	const samples = [];
	for (const at of new Set([first, middle, last])) {
		samples.push(await render(s, ctx, s.clip ? frameTime(0, at, 0, s.clip.duration) : at, o));
	}
	return estimateFit(samples, o.w, o.h);
}

let estimateId = 0;
/** Something the estimate depends on changed: drop the one under way and make another. */
function reestimate() {
	estimateId++;
	scheduleEstimate(estimate);
}

/** Tells the trim controls how many frames fit the Ulanzi limit. */
async function estimate() {
	const s = src;
	const id = estimateId;
	const { original } = ulanziMode();
	if (s?.animated && original) setFit(Infinity);
	showWarnings();
	if (!s?.animated || original) return;
	try {
		const fit = await exclusive(async () => (id === estimateId ? measure(s, output()) : 0));
		if (id === estimateId) setFit(fit);
	} catch (err) {
		if (id === estimateId) console.error(err);
	}
}

/** With the original colours nothing limits the GIF, so say when it gets heavy. */
function showWarnings() {
	const warns = [];
	if (src?.animated && ulanziMode().original) {
		const { w, h } = size();
		if (selection().indices.length > 300) warns.push('Muitos frames: vai demorar e pesar. Encurte o trecho ou baixe o fps.');
		if (w * h > 640 * 480) warns.push('Resolução alta: o GIF vai pesar. Reduza a largura.');
	}
	warn.textContent = warns.join(' ');
	warn.hidden = !warns.length;
}

let cue = false; // the start moved during a seek: go there once it ends
function showStart({ live, duration }: Clip) {
	cue = live.seeking;
	if (!cue) live.currentTime = frameTime(0, selection().start, 0, duration);
}

/** Keeps the live video looping inside the chosen stretch and paints it. */
function follow(clip: Clip) {
	const { live } = clip;
	if (job || live.seeking) return; // paused for an export, or 'seeked' will paint
	const { start, end } = selection();
	if (live.currentTime >= end || live.currentTime < start - 0.1) showStart(clip);
	else draw();
	if (live.paused) live.play().catch(() => {});
}

function play() {
	clearTimeout(timer);
	if (!src || (!src.clip && src.frames.length < 2)) return;
	const { delay } = selection();
	// browsers play delays under 20ms as 100ms, so preview the same way
	timer = window.setTimeout(() => {
		if (!src) return;
		if (src.clip) follow(src.clip);
		else {
			const { indices } = selection();
			step = (step + 1) % indices.length;
			frame = indices[step];
			draw();
		}
		play();
	}, delay < 20 ? 100 : delay);
}

function setCrop(r: Rect) {
	if (!src) return;
	crop = clampRect(r, src.width, src.height);
	draw();
	reestimate();
}

/** Output height that gives a ratio button's proportion at width `w`. */
function ratioHeight(b: HTMLButtonElement, w: number) {
	const [rw, rh] = b.dataset.ratio === 'src' ? [src?.width ?? 1, src?.height ?? 1] : b.dataset.ratio!.split(':').map(Number);
	return Math.min(4096, Math.max(1, Math.round((w * rh) / rw)));
}

/** Marks the preset and ratio buttons that match the output size. */
function syncPressed() {
	const { w, h } = size();
	document.querySelectorAll<HTMLButtonElement>('[data-size]').forEach((b) => {
		b.setAttribute('aria-pressed', String(b.dataset.size === `${w}x${h}`));
	});
	document.querySelectorAll<HTMLButtonElement>('[data-ratio]').forEach((b) => {
		b.setAttribute('aria-pressed', String(ratioHeight(b, w) === h));
	});
}

/** Re-fits the crop to the current ratio and zoom, keeping its center. */
function refit() {
	syncPressed();
	if (!src) return;
	const { w, h } = size();
	crop = fitCrop(src.width, src.height, w / h, Number(zoom.value) / 100, crop.x + crop.w / 2, crop.y + crop.h / 2);
	draw();
	reestimate();
}

let loadId = 0;

async function load(file: File, save = true) {
	const id = ++loadId;
	const tell = (s: string) => {
		if (id === loadId) status.textContent = s;
	};
	job?.abort(); // stop a GIF in progress for the previous file
	tell('Carregando…');
	let failed = 'Não foi possível abrir esse arquivo.';
	try {
		let next: Source;
		let converted = false;
		if (file.type === 'image/gif') {
			const g = decodeGif(await file.arrayBuffer());
			if (!g.frames.length) throw new Error('GIF sem frames');
			next = {
				name: file.name,
				type: file.type,
				width: g.width,
				height: g.height,
				animated: true,
				frames: g.frames.map((f) => ({
					img: canvasFrom(new ImageData(f.data as Uint8ClampedArray<ArrayBuffer>, g.width, g.height), g.width, g.height),
					delay: f.delay,
				})),
			};
		} else if (file.type.startsWith('image/')) {
			const bmp = await createImageBitmap(file);
			next = {
				name: file.name,
				type: file.type,
				width: bmp.width,
				height: bmp.height,
				animated: false,
				frames: [{ img: canvasFrom(bmp, bmp.width, bmp.height), delay: 0 }],
			};
			bmp.close();
		} else {
			// anything else is a video: a dropped .mkv may come without a type
			let clip: Clip;
			try {
				clip = await openVideo(file);
			} catch {
				if (id !== loadId) return;
				failed = 'Não foi possível converter esse vídeo.';
				file = await transcode(file, tell);
				converted = true;
				if (id !== loadId) return;
				clip = await openVideo(file);
			}
			const { videoWidth: width, videoHeight: height } = clip.live;
			next = { name: file.name, type: file.type, width, height, animated: true, frames: [], clip };
		}
		if (id !== loadId) return next.clip?.close(); // a newer file was opened meanwhile

		job?.abort(); // an export of the previous file may have started while this one opened
		src?.clip?.close();
		src = next;
		const { clip } = next;
		frame = step = 0;
		cue = false;
		if (clip) {
			// the trim controls see a video as a list of 30 fps frames
			setTrimSource(new Array(Math.max(2, Math.floor(clip.duration * 30))).fill(1000 / 30), true);
			clip.live.addEventListener('seeked', () => {
				draw();
				if (cue) showStart(clip);
			});
		} else setTrimSource(next.animated ? next.frames.map((f) => f.delay) : null);
		stage.width = next.width;
		stage.height = next.height;
		$('empty').hidden = true;
		stage.hidden = false;
		$('hint').hidden = false;
		$('change').hidden = false;
		$('colors').hidden = !next.animated;
		document.querySelector<HTMLElement>('[data-ratio="src"]')!.hidden = false;
		syncPressed();
		dl.disabled = false;
		layout();
		const { w, h } = size();
		crop = fitCrop(next.width, next.height, w / h, Number(zoom.value) / 100);
		draw();
		play();
		reestimate();
		// a converted file is what gets saved, so coming back skips the slow ffmpeg step
		if (save) stash(clip ? 'video' : 'image', file);
		const secs = clip?.duration.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
		tell(
			`Original ${next.width}×${next.height}` +
				(clip ? `, ${secs} s${converted ? ' (convertido)' : ''}` : next.animated ? `, ${next.frames.length} frames` : ''),
		);
	} catch (err) {
		console.error(err);
		tell(failed);
	}
}

/** Lets the page paint and take clicks. Not setTimeout: a background tab slows it to one per second. */
function tick() {
	return new Promise<void>((resolve) => {
		const { port1, port2 } = new MessageChannel();
		port1.onmessage = () => {
			port1.close();
			resolve();
		};
		port2.postMessage(0);
	});
}

/** Makes the GIF of the chosen stretch; rejects when `signal` aborts. */
async function makeGif(s: Source, o: Output, signal: AbortSignal) {
	const { original } = o.mode;
	signal.throwIfAborted(); // cancelled, or another file opened, while waiting for its turn
	const fit = original ? Infinity : await measure(s, o);
	signal.throwIfAborted();
	setFit(fit); // fresh limit for this crop and options, so the selection fits
	const { indices, fps, delay, start } = selection();
	const n = indices.length;
	const ctx = newContext(o.w, o.h);
	// original colours: written one by one, as nothing limits how many there are
	const writer = createGifWriter(o.w, o.h);
	const frames: { data: Uint8ClampedArray; delay: number }[] = [];
	for (let k = 0; k < n; k++) {
		const data = await render(s, ctx, s.clip ? frameTime(k, start, delay, s.clip.duration) : indices[k], o);
		signal.throwIfAborted();
		if (original) writer.add(data, delay);
		else frames.push({ data, delay });
		status.textContent = `${original ? 'Gerando GIF' : 'Lendo quadros'}… ${k + 1}/${n}`;
		if (!s.clip) await tick(); // a video's seek already lets the page paint
	}
	signal.throwIfAborted();
	if (original) return { bytes: writer.finish(), note: keptMessage(n, n, fps) };
	const res = await encodeForUlanzi(frames, o.w, o.h, async (i, total, pass) => {
		status.textContent = `Gerando GIF${pass > 1 ? ' (cortando para caber)' : ''}… ${i}/${total}`;
		await tick();
		signal.throwIfAborted();
	});
	return { bytes: res.bytes, note: keptMessage(res.kept, n, fps) };
}

async function download() {
	if (!src || job) return;
	const s = src;
	const o = output(); // the crop may move while a long GIF encodes
	const { crop: r, w, h } = o;
	const id = loadId;
	const { signal } = (job = new AbortController());
	dl.disabled = true;
	try {
		const name = `${s.name.replace(/\.[^.]+$/, '')}-${w}x${h}`;
		let blob: Blob;
		let ext: string;
		let note = '';
		if (s.animated) {
			cancelBtn.hidden = false;
			s.clip?.live.pause(); // follow() resumes it
			status.textContent = 'Gerando GIF…';
			const gif = await exclusive(() => makeGif(s, o, signal));
			blob = new Blob([gif.bytes as BlobPart], { type: 'image/gif' });
			ext = 'gif';
			note = `, ${gif.note}`;
		} else {
			const ctx = newContext(w, h);
			ctx.drawImage(s.frames[0].img, r.x, r.y, r.w, r.h, 0, 0, w, h);
			const type = s.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
			blob = await new Promise<Blob>((res, rej) =>
				ctx.canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob falhou'))), type, 0.92),
			);
			ext = type === 'image/jpeg' ? 'jpg' : 'png';
		}

		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `${name}.${ext}`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
		if (id === loadId && s === src) status.textContent = `Pronto: ${a.download} (${formatBytes(blob.size)}${note})`;
	} catch (err) {
		if (!signal.aborted) console.error(err);
		// when another file is being opened, the status line is already about that one
		if (id === loadId && s === src) status.textContent = signal.aborted ? 'Cancelado.' : 'Erro ao gerar o arquivo.';
	} finally {
		job = null;
		cancelBtn.hidden = true;
		dl.disabled = false;
	}
}

// --- file in ---
fileInput.addEventListener('change', () => {
	const f = fileInput.files?.[0];
	if (f) load(f);
	fileInput.value = ''; // picking the same file again still fires change
});
drop.addEventListener('dragover', (e) => {
	e.preventDefault();
	drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
	e.preventDefault();
	drop.classList.remove('over');
	const f = e.dataTransfer?.files[0];
	if (f) load(f);
});

// --- drag the crop ---
let dragStart: { x: number; y: number; crop: Rect } | null = null;
function toImage(e: PointerEvent) {
	const b = stage.getBoundingClientRect();
	return { x: ((e.clientX - b.left) * stage.width) / b.width, y: ((e.clientY - b.top) * stage.height) / b.height };
}
stage.addEventListener('pointerdown', (e) => {
	if (!src) return;
	stage.setPointerCapture(e.pointerId);
	stage.focus();
	const p = toImage(e);
	const inside = p.x >= crop.x && p.x <= crop.x + crop.w && p.y >= crop.y && p.y <= crop.y + crop.h;
	// clicking outside the crop jumps it there, then the drag continues from that spot
	if (!inside) setCrop({ ...crop, x: p.x - crop.w / 2, y: p.y - crop.h / 2 });
	dragStart = { ...p, crop };
});
stage.addEventListener('pointermove', (e) => {
	if (!dragStart) return;
	const p = toImage(e);
	setCrop({ ...dragStart.crop, x: dragStart.crop.x + p.x - dragStart.x, y: dragStart.crop.y + p.y - dragStart.y });
});
const endDrag = () => (dragStart = null);
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);

// --- pixel nudges ---
const nudge = (dx: number, dy: number, big: boolean) => {
	const step = big ? 10 : 1;
	setCrop({ ...crop, x: crop.x + dx * step, y: crop.y + dy * step });
};
document.querySelectorAll<HTMLButtonElement>('[data-dx]').forEach((b) =>
	b.addEventListener('click', (e) => nudge(Number(b.dataset.dx), Number(b.dataset.dy), e.shiftKey)),
);
const keys: Record<string, [number, number]> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1],
};
stage.addEventListener('keydown', (e) => {
	const k = keys[e.key];
	if (!k) return;
	e.preventDefault();
	nudge(k[0], k[1], e.shiftKey);
});

$('centerH').addEventListener('click', () => src && setCrop(centerH(crop, src.width)));
$('centerV').addEventListener('click', () => src && setCrop(centerV(crop, src.height)));

// --- output size, ratio and zoom ---
outW.addEventListener('input', refit);
outH.addEventListener('input', refit);
document.querySelectorAll<HTMLButtonElement>('[data-size]').forEach((b) =>
	b.addEventListener('click', () => {
		[outW.value, outH.value] = b.dataset.size!.split('x');
		refit();
	}),
);
document.querySelectorAll<HTMLButtonElement>('[data-ratio]').forEach((b) =>
	b.addEventListener('click', () => {
		outH.value = String(ratioHeight(b, size().w));
		refit();
	}),
);
$('swap').addEventListener('click', () => {
	[outW.value, outH.value] = [outH.value, outW.value];
	refit();
});
zoom.addEventListener('input', () => {
	zoomOut.value = `${zoom.value}%`;
	refit();
});

dl.addEventListener('click', download);
cancelBtn.addEventListener('click', () => job?.abort());
// colour options bubble up from the "Cores" box
$('ulanzi').addEventListener('change', () => {
	draw();
	reestimate();
});
window.addEventListener('resize', () => {
	layout();
	draw();
});

syncPressed();
// reopen the last file; opening an image drops the saved video, so a video here is the most recent
unstash('video')
	.then((f) => f ?? unstash('image'))
	.then((f) => f && !loadId && load(f, false));
onTrimChange(() => {
	step = 0;
	if (src?.clip) showStart(src.clip);
	else frame = selection().indices[0];
	draw();
	reestimate();
});
