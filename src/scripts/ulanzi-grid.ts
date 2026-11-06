import { zipSync } from 'fflate';
import { fitCrop, clampRect, centerH, centerV, type Rect } from '../lib/crop.ts';
import { decodeGif } from '../lib/gif.ts';
import { stash, unstash } from '../lib/stash.ts';
import { encodeForUlanzi, estimateFit, ulanziGifSize } from '../lib/ulanzi-gif.ts';
import { ulanziMode, keptMessage, ulanziFrame, scheduleEstimate } from './ulanzi-mode.ts';
import { selection, scale, setTrimSource, setFit, onTrimChange } from './gif-trim.ts';
import { KEYS, KEY, COLS, bbox, sourceRect, fileName, type Key } from '../lib/ulanzi.ts';

type Source = {
	name: string;
	width: number;
	height: number;
	isGif: boolean;
	frames: { img: HTMLCanvasElement; delay: number }[];
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const fileInput = $<HTMLInputElement>('file');
const drop = $('drop');
const stage = $<HTMLCanvasElement>('stage');
const deck = $('deck');
const deckFit = $('deckFit'); // holds --g, which sizes the deck mock and its gaps
const gapInput = $<HTMLInputElement>('gap');
const zoom = $<HTMLInputElement>('zoom');
const pos = $<HTMLOutputElement>('pos');
const dl = $<HTMLButtonElement>('download');
const status = $('status');
const sctx = stage.getContext('2d')!;

const buttons = new Map(
	KEYS.map((k) => [k.id, deck.querySelector<HTMLButtonElement>(`[data-key="${k.id}"]`)!] as const),
);
const kctx = new Map(KEYS.map((k) => [k.id, buttons.get(k.id)!.querySelector('canvas')!.getContext('2d')!] as const));

let src: Source | null = null;
let crop: Rect = { x: 0, y: 0, w: 1, h: 1 };
let frame = 0;
let step = 0; // position in selection().indices while previewing a GIF
let timer = 0;

const gap = () => Number(gapInput.value);
const selected = () => KEYS.filter((k) => buttons.get(k.id)!.getAttribute('aria-pressed') === 'true');

function canvasFrom(img: CanvasImageSource | ImageData, w: number, h: number) {
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	const ctx = c.getContext('2d')!;
	if (img instanceof ImageData) ctx.putImageData(img, 0, 0);
	else ctx.drawImage(img, 0, 0);
	return c;
}

// lg: where the stage card takes the window's free height
const fillsWindow = matchMedia('(min-width: 64rem)');

/** Scales the stage to fill the panel (up or down); below lg, max 70% of the window height. */
function layout() {
	if (!src) return;
	const maxH = fillsWindow.matches ? drop.clientHeight - 24 : innerHeight * 0.7;
	const s = Math.min((drop.clientWidth - 24) / src.width, maxH / src.height);
	stage.style.width = `${src.width * s}px`;
	stage.style.height = `${src.height * s}px`;
	stage.style.imageRendering = s >= 2 ? 'pixelated' : 'auto';
}

function draw() {
	if (!src) return;
	const img = src.frames[frame].img;
	const sel = selected();
	const g = gap();
	const box = sel.length ? bbox(sel, g) : null;

	sctx.clearRect(0, 0, stage.width, stage.height);
	sctx.drawImage(img, 0, 0);
	// darken everything except the parts that become keys, so the cut-away gaps are visible
	sctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
	sctx.beginPath();
	sctx.rect(0, 0, stage.width, stage.height);
	if (box) for (const k of sel) {
		const r = sourceRect(k, box, crop, g);
		sctx.rect(r.x, r.y, r.w, r.h);
	}
	sctx.fill('evenodd');
	if (box) {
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
	}

	const mode = ulanziMode();
	for (const k of KEYS) {
		const ctx = kctx.get(k.id)!;
		ctx.clearRect(0, 0, k.outW, k.outH);
		if (!box || !sel.includes(k)) continue;
		const r = sourceRect(k, box, crop, g);
		ctx.imageSmoothingQuality = 'high';
		const paint = () => ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, k.outW, k.outH);
		// preview what the key will really show
		if (src.isGif) ctx.putImageData(new ImageData(ulanziFrame(ctx, k.outW, k.outH, paint, mode, scale()), k.outW, k.outH), 0, 0);
		else paint();
	}

	pos.value = box ? `x ${crop.x} · y ${crop.y} · ${crop.w}×${crop.h}` : '–';
	dl.disabled = !box;
}

/** Marks the preset that matches the chosen keys and counts them on the download button. */
function syncPressed() {
	const sel = selected();
	document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
		const pick = presets[b.dataset.preset!];
		b.setAttribute('aria-pressed', String(KEYS.every((k) => pick(k) === sel.includes(k))));
	});
	const n = sel.length;
	dl.textContent = !src ? 'Baixar ZIP' : n ? `Baixar ZIP · ${n} ${n === 1 ? 'tecla' : 'teclas'}` : 'Escolha ao menos uma tecla';
}

/**
 * Tells the trim controls how many frames fit for the worst key (each key is its own GIF
 * with its own limit), from 2 frames per key sampled between the trim start and the end.
 */
function estimate() {
	const mode = ulanziMode();
	const sel = selected();
	if (!src?.isGif || !sel.length) return;
	const s = src;
	const g = gap();
	const box = bbox(sel, g);
	const first = selection().indices[0];
	const last = s.frames.length - 1;
	let fewest = Infinity;
	for (const k of sel) {
		const sr = sourceRect(k, box, crop, g);
		const { w, h } = ulanziGifSize(k.wide);
		const ctx = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', {
			willReadFrequently: true,
		})!;
		ctx.imageSmoothingQuality = 'high';
		const samples = [...new Set([first, (first + last) >> 1])].map((i) =>
			ulanziFrame(ctx, w, h, () => ctx.drawImage(s.frames[i].img, sr.x, sr.y, sr.w, sr.h, 0, 0, w, h), mode, scale()),
		);
		fewest = Math.min(fewest, estimateFit(samples, w, h));
	}
	setFit(fewest);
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

/** Re-fits the crop to the selection's shape and the zoom, keeping its center. */
function refit() {
	syncPressed();
	const sel = selected();
	if (src && sel.length) {
		const box = bbox(sel, gap());
		crop = fitCrop(src.width, src.height, box.w / box.h, Number(zoom.value) / 100, crop.x + crop.w / 2, crop.y + crop.h / 2);
	}
	draw();
	scheduleEstimate(estimate);
}

function setGap() {
	const g = gap();
	$<HTMLOutputElement>('gapOut').value = `${g} px`;
	deckFit.style.setProperty('--g', String(g / (COLS * KEY + (COLS - 1) * g)));
	refit();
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
		deck.classList.add('has-img');
		layout();
		crop = { x: 0, y: 0, w: next.width, h: next.height }; // refit centers on this
		refit();
		play();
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
	// snapshot: the crop or selection may change while GIFs encode
	const r = { ...crop };
	const g = gap();
	const sel = selected();
	if (!sel.length) return;
	const box = bbox(sel, g);
	const base = s.name.replace(/\.[^.]+$/, '');
	dl.disabled = true;
	try {
		const files: Record<string, Uint8Array> = {};
		const mode = ulanziMode();
		if (s.isGif) estimate(); // fresh limit for this crop and options, so the selection fits
		const { indices, fps, delay } = selection();
		const gifs: { k: Key; w: number; h: number; frames: { data: Uint8ClampedArray; delay: number }[]; kept: number }[] = [];
		for (const [n, k] of sel.entries()) {
			const sr = sourceRect(k, box, r, g);
			const { w, h } = s.isGif ? ulanziGifSize(k.wide) : { w: k.outW, h: k.outH };
			const c = document.createElement('canvas');
			c.width = w;
			c.height = h;
			const ctx = c.getContext('2d', { willReadFrequently: true })!;
			ctx.imageSmoothingQuality = 'high';
			const paint = (img: HTMLCanvasElement) => {
				ctx.clearRect(0, 0, w, h);
				ctx.drawImage(img, sr.x, sr.y, sr.w, sr.h, 0, 0, w, h);
			};

			if (s.isGif) {
				const frames = indices.map((i) => ({ data: ulanziFrame(ctx, w, h, () => paint(s.frames[i].img), mode, scale()), delay }));
				const res = await encodeForUlanzi(frames, w, h, async (i, total, pass) => {
					status.textContent = `Gerando GIFs… tecla ${n + 1}/${sel.length}, frame ${i}/${total}${pass > 1 ? ' (cortando para caber)' : ''}`;
					await new Promise((tick) => setTimeout(tick));
				});
				files[fileName(base, k, 'gif')] = res.bytes;
				gifs.push({ k, w, h, frames, kept: res.kept });
			} else {
				paint(s.frames[0].img);
				const blob = await new Promise<Blob>((res, rej) =>
					c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob falhou'))), 'image/png'),
				);
				files[fileName(base, k, 'png')] = new Uint8Array(await blob.arrayBuffer());
			}
		}

		// keys showing one image must end on the same frame, so cut all to the shortest
		const fewest = Math.min(...gifs.map((x) => x.kept));
		for (const x of gifs.filter((x) => x.kept > fewest)) {
			status.textContent = `Igualando a duração… tecla ${x.k.id}`;
			files[fileName(base, x.k, 'gif')] = (await encodeForUlanzi(x.frames.slice(0, fewest), x.w, x.h)).bytes;
		}

		// PNG and GIF are already compressed, so just store them
		const zip = new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(zip);
		a.download = `${base}-ulanzi.zip`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
		const note = gifs.length ? `, ${keptMessage(fewest, indices.length, fps)}` : '';
		status.textContent = `Pronto: ${a.download} (${sel.length} ${sel.length === 1 ? 'arquivo' : 'arquivos'}, ${Math.ceil(zip.size / 1024)} KB${note})`;
	} catch (err) {
		console.error(err);
		status.textContent = 'Erro ao gerar os arquivos.';
	} finally {
		dl.disabled = !selected().length;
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

// --- key selection ---
const select = (pick: (k: Key) => boolean) => {
	for (const k of KEYS) buttons.get(k.id)!.setAttribute('aria-pressed', String(pick(k)));
	refit();
};
for (const k of KEYS) {
	const b = buttons.get(k.id)!;
	b.addEventListener('click', () => {
		b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
		refit();
	});
}
const presets: Record<string, (k: Key) => boolean> = {
	all: () => true,
	none: () => false,
	right3: (k) => k.col >= 2,
	top: (k) => k.row === 0,
	wide: (k) => k.wide,
};
document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
	b.addEventListener('click', () => select(presets[b.dataset.preset!])),
);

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
const arrows: Record<string, [number, number]> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1],
};
stage.addEventListener('keydown', (e) => {
	const k = arrows[e.key];
	if (!k) return;
	e.preventDefault();
	nudge(k[0], k[1], e.shiftKey);
});

$('centerH').addEventListener('click', () => src && setCrop(centerH(crop, src.width)));
$('centerV').addEventListener('click', () => src && setCrop(centerV(crop, src.height)));

gapInput.addEventListener('input', setGap);
zoom.addEventListener('input', () => {
	$<HTMLOutputElement>('zoomOut').value = `${zoom.value}%`;
	refit();
});

dl.addEventListener('click', download);
window.addEventListener('resize', () => {
	layout();
	draw();
});

// reopen the last image/GIF from another page
unstash('image').then((f) => f && !src && load(f, false));
onTrimChange(() => {
	step = 0;
	frame = selection().indices[0];
	draw();
	scheduleEstimate(estimate);
});
