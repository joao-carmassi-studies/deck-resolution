import { fitCrop, clampRect, centerH, centerV, type Rect } from '../lib/crop.ts';
import { decodeGif } from '../lib/gif.ts';
import { stash, unstash } from '../lib/stash.ts';
import { encodeForUlanzi, estimateFit } from '../lib/ulanzi-gif.ts';
import { ulanziMode, keptMessage, ulanziFrame, scheduleEstimate } from './ulanzi-mode.ts';
import { selection, scale, setTrimSource, setFit, onTrimChange } from './gif-trim.ts';

type Source = {
	name: string;
	type: string;
	width: number;
	height: number;
	isGif: boolean;
	frames: { img: HTMLCanvasElement; delay: number }[];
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
const status = $('status');
const sctx = stage.getContext('2d')!;
const octx = out.getContext('2d')!;

let src: Source | null = null;
let crop: Rect = { x: 0, y: 0, w: 1, h: 1 };
let frame = 0;
let step = 0; // position in selection().indices while previewing a GIF
let timer = 0;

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
	const img = src.frames[frame].img;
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
	if (src.isGif) octx.putImageData(new ImageData(ulanziFrame(octx, w, h, paint, mode, scale()), w, h), 0, 0);
	else paint();

	pos.value = `x ${crop.x} · y ${crop.y} · ${crop.w}×${crop.h}`;
}

/**
 * Tells the trim controls how many frames fit the Ulanzi limit, from 3 frames sampled
 * between the trim start and the end of the GIF.
 */
function estimate() {
	if (!src?.isGif) return;
	const mode = ulanziMode();
	const s = src;
	const first = selection().indices[0];
	const last = s.frames.length - 1;
	const { w, h } = size();
	const ctx = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', {
		willReadFrequently: true,
	})!;
	ctx.imageSmoothingQuality = 'high';
	const samples = [...new Set([first, (first + last) >> 1, last])].map((i) =>
		ulanziFrame(ctx, w, h, () => ctx.drawImage(s.frames[i].img, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h), mode, scale()),
	);
	setFit(estimateFit(samples, w, h));
}

function play() {
	clearTimeout(timer);
	if (!src || src.frames.length < 2) return;
	const { indices, delay } = selection();
	// browsers play delays under 20ms as 100ms, so preview the same way
	timer = window.setTimeout(() => {
		if (!src) return;
		step = (step + 1) % indices.length;
		frame = indices[step];
		draw();
		play();
	}, delay < 20 ? 100 : delay);
}

function setCrop(r: Rect) {
	if (!src) return;
	crop = clampRect(r, src.width, src.height);
	draw();
	scheduleEstimate(estimate);
}

/** Marks the preset and ratio buttons that match the output size. */
function syncPressed() {
	const { w, h } = size();
	document.querySelectorAll<HTMLButtonElement>('[data-size]').forEach((b) => {
		b.setAttribute('aria-pressed', String(b.dataset.size === `${w}x${h}`));
	});
	document.querySelectorAll<HTMLButtonElement>('[data-ratio]').forEach((b) => {
		const [rw, rh] = b.dataset.ratio!.split(':').map(Number);
		b.setAttribute('aria-pressed', String(Math.round((w * rh) / rw) === h)); // same rounding as the click
	});
}

/** Re-fits the crop to the current ratio and zoom, keeping its center. */
function refit() {
	syncPressed();
	if (!src) return;
	const { w, h } = size();
	crop = fitCrop(src.width, src.height, w / h, Number(zoom.value) / 100, crop.x + crop.w / 2, crop.y + crop.h / 2);
	draw();
	scheduleEstimate(estimate);
}

async function load(file: File, save = true) {
	status.textContent = 'Carregando…';
	try {
		let next: Source;
		if (file.type === 'image/gif') {
			const g = decodeGif(await file.arrayBuffer());
			if (!g.frames.length) throw new Error('GIF sem frames');
			next = {
				name: file.name,
				type: file.type,
				width: g.width,
				height: g.height,
				isGif: true,
				frames: g.frames.map((f) => ({
					img: canvasFrom(new ImageData(f.data as Uint8ClampedArray<ArrayBuffer>, g.width, g.height), g.width, g.height),
					delay: f.delay,
				})),
			};
		} else {
			const bmp = await createImageBitmap(file);
			next = {
				name: file.name,
				type: file.type,
				width: bmp.width,
				height: bmp.height,
				isGif: false,
				frames: [{ img: canvasFrom(bmp, bmp.width, bmp.height), delay: 0 }],
			};
			bmp.close();
		}

		src = next;
		frame = step = 0;
		setTrimSource(next.isGif ? next.frames.map((f) => f.delay) : null);
		stage.width = next.width;
		stage.height = next.height;
		$('empty').hidden = true;
		stage.hidden = false;
		$('hint').hidden = false;
		$('change').hidden = false;
		dl.disabled = false;
		layout();
		const { w, h } = size();
		crop = fitCrop(next.width, next.height, w / h, Number(zoom.value) / 100);
		draw();
		play();
		scheduleEstimate(estimate);
		if (save) stash('image', file);
		status.textContent = next.isGif
			? `Original ${next.width}×${next.height}, ${next.frames.length} frames`
			: `Original ${next.width}×${next.height}`;
	} catch (err) {
		console.error(err);
		status.textContent = 'Não foi possível abrir esse arquivo.';
	}
}

async function download() {
	if (!src) return;
	const s = src;
	const r = { ...crop }; // the crop may move while a long GIF encodes
	const { w, h } = size();
	dl.disabled = true;
	try {
		const c = document.createElement('canvas');
		c.width = w;
		c.height = h;
		const ctx = c.getContext('2d', { willReadFrequently: true })!;
		ctx.imageSmoothingQuality = 'high';
		const name = `${s.name.replace(/\.[^.]+$/, '')}-${w}x${h}`;
		let blob: Blob;
		let ext: string;
		let note = '';
		if (s.isGif) {
			const mode = ulanziMode();
			estimate(); // fresh limit for this crop and options, so the selection fits
			const { indices, fps, delay } = selection();
			const frames = indices.map((i) => ({
				data: ulanziFrame(ctx, w, h, () => ctx.drawImage(s.frames[i].img, r.x, r.y, r.w, r.h, 0, 0, w, h), mode, scale()),
				delay,
			}));
			const res = await encodeForUlanzi(frames, w, h, async (i, n, pass) => {
				status.textContent = `Gerando GIF${pass > 1 ? ' (cortando para caber)' : ''}… ${i}/${n}`;
				await new Promise((tick) => setTimeout(tick));
			});
			blob = new Blob([res.bytes as BlobPart], { type: 'image/gif' });
			ext = 'gif';
			note = `, ${keptMessage(res.kept, indices.length, fps)}`;
		} else {
			ctx.drawImage(s.frames[0].img, r.x, r.y, r.w, r.h, 0, 0, w, h);
			const type = s.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
			blob = await new Promise<Blob>((res, rej) =>
				c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob falhou'))), type, 0.92),
			);
			ext = type === 'image/jpeg' ? 'jpg' : 'png';
		}

		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `${name}.${ext}`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
		status.textContent = `Pronto: ${a.download} (${Math.ceil(blob.size / 1024)} KB${note})`;
	} catch (err) {
		console.error(err);
		status.textContent = 'Erro ao gerar o arquivo.';
	} finally {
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
		const [rw, rh] = b.dataset.ratio!.split(':').map(Number);
		outH.value = String(Math.max(1, Math.round((size().w * rh) / rw)));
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
window.addEventListener('resize', () => {
	layout();
	draw();
});

syncPressed();
// reopen the last image/GIF from another page
unstash('image').then((f) => f && !src && load(f, false));
onTrimChange(() => {
	step = 0;
	frame = selection().indices[0];
	draw();
	scheduleEstimate(estimate);
});
