import type { FFmpeg } from '@ffmpeg/ffmpeg';
import { frameTimes, outSize, formatBytes } from '../lib/video.ts';
import { stash, unstash } from '../lib/stash.ts';
import { createGifWriter } from '../lib/gif.ts';
import { WEBSAFE } from '../lib/ulanzi-gif.ts';
import { ulanziMode, ulanziFrame } from './ulanzi-mode.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const fileInput = $<HTMLInputElement>('file');
const drop = $('drop');
const video = $<HTMLVideoElement>('video');
const startIn = $<HTMLInputElement>('start');
const endIn = $<HTMLInputElement>('end');
const fpsIn = $<HTMLInputElement>('fps');
const widthIn = $<HTMLInputElement>('width');
const makeBtn = $<HTMLButtonElement>('make');
const cancelBtn = $<HTMLButtonElement>('cancel');
const warn = $('warn');
const status = $('status');
const result = $('result');
const gif = $<HTMLImageElement>('gif');
const dl = $<HTMLAnchorElement>('download');
const well = $('well');
const track = $('track');

let current: File | null = null;
let converted = false; // current source is ffmpeg output, so don't try converting again
let fallbackFor: File | null = null;
let videoUrl = '';
let gifUrl = '';
let cancelled = false;
let ffmpeg: Promise<FFmpeg> | null = null;

const say = (s: string) => (status.textContent = s);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const num = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const duration = () => (Number.isFinite(video.duration) ? video.duration : 0);
const pct = (t: number) => `${duration() ? (t / duration()) * 100 : 0}%`;

function opts() {
	const d = duration();
	const start = clamp(Number(startIn.value) || 0, 0, d);
	const end = clamp(endIn.value === '' ? d : Number(endIn.value), start, d);
	const fps = Number(fpsIn.value);
	const { w, h } = outSize(video.videoWidth || 1, video.videoHeight || 1, clamp(Number(widthIn.value) || 480, 16, 1920));
	return { start, end, fps, w, h, times: frameTimes(start, end, fps) };
}

const quality = $<HTMLCanvasElement>('quality');
const qctx = quality.getContext('2d', { willReadFrequently: true })!;

/** Shows the frame on screen with the chosen size and colors, like the GIF will look. */
function preview() {
	if (!video.videoWidth || !cancelBtn.hidden) return; // skip while a GIF is being made
	const { w, h } = opts();
	if (quality.width !== w || quality.height !== h) Object.assign(quality, { width: w, height: h });
	qctx.imageSmoothingQuality = 'high';
	const data = ulanziFrame(qctx, w, h, () => qctx.drawImage(video, 0, 0, w, h), ulanziMode());
	qctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
	$('qualityWrap').hidden = false;
}

function update() {
	const o = opts();
	preview();
	$<HTMLOutputElement>('fpsOut').value = `${o.fps} fps`;
	$<HTMLOutputElement>('sizeOut').value = `× ${o.h} px`;
	$<HTMLOutputElement>('len').value = `${num(o.end - o.start)} s`;
	$<HTMLOutputElement>('frames').value = `${o.times.length} frames`;
	track.style.setProperty('--s', pct(o.start));
	track.style.setProperty('--e', pct(o.end));
	const warns = [];
	if (o.times.length > 300) warns.push('Muitos frames: vai demorar e pesar. Encurte o trecho ou baixe o fps.');
	if (o.w * o.h > 640 * 480) warns.push('Resolução alta: o GIF vai pesar. Reduza a largura.');
	warn.textContent = warns.join(' ');
	warn.hidden = !warns.length;
}

/** The well shows the GIF or the live preview; whichever is next becomes the primary button. */
function showGif(on: boolean) {
	gif.hidden = !on;
	quality.hidden = on;
	makeBtn.classList.toggle('btn-primary', !on);
	dl.classList.toggle('btn-primary', on);
}
const showResult = (on: boolean) => {
	result.hidden = dl.hidden = !on;
	showGif(on);
};

function onOptions() {
	update();
	// the GIF no longer matches the settings: preview them instead, keep the old GIF downloadable
	if (!gif.hidden) {
		showGif(false);
		say('Opções mudaram: gere de novo para atualizar.');
	}
}

// lg: where the video card takes the window's free height
const fillsWindow = matchMedia('(min-width: 64rem)');

/** Scales the video to fill its well (up or down); below lg, max 60% of the window height. */
function layout() {
	if (!video.videoWidth) return;
	const maxH = fillsWindow.matches ? well.clientHeight - 24 : innerHeight * 0.6;
	const s = Math.min((well.clientWidth - 24) / video.videoWidth, maxH / video.videoHeight);
	video.style.width = `${video.videoWidth * s}px`;
	video.style.height = `${video.videoHeight * s}px`;
}

function load(file: File, isConverted = false, save = true) {
	cancelled = true; // stop a GIF in progress for the previous video
	current = file;
	// a converted file is saved too, so coming back skips the slow ffmpeg step
	if (save) stash('video', file);
	converted = isConverted;
	showResult(false);
	makeBtn.disabled = true;
	say('Carregando…');
	URL.revokeObjectURL(videoUrl);
	videoUrl = URL.createObjectURL(file);
	video.src = videoUrl;
}

async function ready() {
	if (!video.videoWidth) return fallback();
	// MediaRecorder WebMs report Infinity until the end has been seen
	if (!Number.isFinite(video.duration)) {
		await new Promise((r) => {
			video.addEventListener('durationchange', r, { once: true });
			video.currentTime = 1e101;
		});
		video.currentTime = 0;
	}
	const d = video.duration.toFixed(2);
	startIn.value = '0';
	endIn.value = d;
	startIn.max = endIn.max = d;
	$('empty').hidden = true;
	video.hidden = false;
	$('hint').hidden = false;
	$('source').hidden = false;
	widthIn.value = String(Math.min(480, video.videoWidth));
	$('info').textContent =
		`${current?.name ?? ''} · ${video.videoWidth}×${video.videoHeight} · ${num(video.duration)} s` +
		(converted ? ' (convertido)' : '');
	makeBtn.disabled = false;
	say('Prévia do quadro atual, com as cores escolhidas.');
	layout();
	update();
}

async function getFFmpeg() {
	const [{ FFmpeg }, { toBlobURL }] = await Promise.all([import('@ffmpeg/ffmpeg'), import('@ffmpeg/util')]);
	// single-thread core: GitHub Pages can't send COOP/COEP, so no SharedArrayBuffer
	const core = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm';
	const coreURL = await toBlobURL(`${core}/ffmpeg-core.js`, 'text/javascript');
	const wasmURL = await toBlobURL(`${core}/ffmpeg-core.wasm`, 'application/wasm', true, (e) =>
		say(
			e.total > 0
				? `Baixando conversor… ${Math.round((e.received / e.total) * 100)}%`
				: `Baixando conversor… ${(e.received / 1048576).toFixed(0)} de ~31 MB`,
		),
	);
	const ff = new FFmpeg();
	await ff.load({ coreURL, wasmURL });
	return ff;
}

/** Re-encodes a file the browser can't play into a small H.264 MP4 it can. */
async function transcode(file: File) {
	say('O navegador não abre esse formato. Carregando conversor (~31 MB)…');
	const ff = await (ffmpeg ??= getFFmpeg().catch((e) => {
		ffmpeg = null;
		throw e;
	}));
	const onProgress = ({ progress }: { progress: number }) =>
		say(`Convertendo vídeo… ${Math.round(clamp(progress, 0, 1) * 100)}%`);
	ff.on('progress', onProgress);
	const input = `in${file.name.match(/\.[^.]+$/)?.[0] ?? ''}`;
	try {
		say('Convertendo vídeo…');
		await ff.writeFile(input, new Uint8Array(await file.arrayBuffer()));
		// capped at 960px wide (even, for yuv420p) to keep wasm encoding fast; GIFs rarely need more
		const code = await ff.exec([
			'-i', input, '-an', '-vf', "scale='trunc(min(960,iw)/2)*2':-2",
			'-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', 'out.mp4',
		]);
		if (code !== 0) throw new Error(`ffmpeg saiu com código ${code}`);
		const data = (await ff.readFile('out.mp4')) as Uint8Array<ArrayBuffer>;
		return new File([data], file.name, { type: 'video/mp4' }); // keep the name for the download
	} finally {
		ff.off('progress', onProgress);
		await ff.deleteFile(input).catch(() => {});
		await ff.deleteFile('out.mp4').catch(() => {});
	}
}

async function fallback() {
	const src = current;
	if (!src || src === fallbackFor) return; // metadata and error can both land here
	if (converted) return say('Não foi possível abrir esse vídeo.');
	fallbackFor = src;
	try {
		const mp4 = await transcode(src);
		if (current === src) load(mp4, true);
	} catch (err) {
		console.error(err);
		if (current === src) say('Não foi possível converter esse vídeo.');
	}
}

function seek(t: number) {
	const el = video;
	return new Promise<void>((res, rej) => {
		const ok = () => {
			el.removeEventListener('error', fail);
			res();
		};
		const fail = () => {
			el.removeEventListener('seeked', ok);
			rej(el.error);
		};
		el.addEventListener('seeked', ok, { once: true });
		el.addEventListener('error', fail, { once: true });
		el.currentTime = t;
	});
}

async function make() {
	const o = opts();
	const src = current;
	cancelled = false;
	makeBtn.disabled = true;
	cancelBtn.hidden = false;
	// Cancelar takes Baixar's place; a previous GIF comes back with it if this one is cancelled
	showGif(false);
	dl.hidden = true;
	video.pause();
	try {
		const ctx = Object.assign(document.createElement('canvas'), { width: o.w, height: o.h }).getContext('2d', {
			willReadFrequently: true,
		})!;
		ctx.imageSmoothingQuality = 'high';
		const mode = ulanziMode();
		// Ulanzi palette: frames are already web-safe, so one fixed palette for all of them
		const writer = createGifWriter(o.w, o.h, mode.original ? undefined : WEBSAFE);
		for (let i = 0; i < o.times.length; i++) {
			if (cancelled) {
				if (current === src) say('Cancelado.');
				return;
			}
			await seek(o.times[i]); // awaiting the seek also yields, so progress paints and cancel works
			writer.add(ulanziFrame(ctx, o.w, o.h, () => ctx.drawImage(video, 0, 0, o.w, o.h), mode), 1000 / o.fps);
			say(`Gerando GIF… ${i + 1}/${o.times.length}`);
		}
		const bytes = writer.finish();
		const blob = new Blob([bytes as BlobPart], { type: 'image/gif' });
		URL.revokeObjectURL(gifUrl);
		gifUrl = URL.createObjectURL(blob);
		gif.src = dl.href = gifUrl;
		dl.download = `${src!.name.replace(/\.[^.]+$/, '')}-${o.w}x${o.h}.gif`;
		stash('image', new File([blob], dl.download, { type: 'image/gif' })); // opens in Recortar and Grade Ulanzi
		showResult(true);
		say(`Pronto: ${dl.download} (${formatBytes(blob.size)})`);
		video.currentTime = o.start;
	} catch (err) {
		if (cancelled) {
			if (current === src) say('Cancelado.');
		} else {
			console.error(err);
			say('Erro ao gerar o GIF.');
		}
	} finally {
		cancelBtn.hidden = true;
		dl.hidden = result.hidden;
		makeBtn.disabled = current !== src || !video.videoWidth;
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

$('change').addEventListener('click', () => fileInput.click());

video.addEventListener('loadedmetadata', ready);
// follow the video: scrubbing, playing and the first frame; the playhead also shows a GIF's progress
for (const ev of ['loadeddata', 'seeked', 'timeupdate'])
	video.addEventListener(ev, () => {
		track.style.setProperty('--t', pct(video.currentTime));
		preview();
	});
// colour options bubble up from the "Cores" box
$('ulanzi').addEventListener('change', onOptions);
video.addEventListener('error', () => current && fallback());
new ResizeObserver(layout).observe(well);

// --- options ---
for (const el of [startIn, endIn, fpsIn, widthIn]) el.addEventListener('input', onOptions);
$('setStart').addEventListener('click', () => {
	startIn.value = video.currentTime.toFixed(2);
	onOptions();
});
$('setEnd').addEventListener('click', () => {
	endIn.value = video.currentTime.toFixed(2);
	onOptions();
});

// --- drag the ends of the stretch on the timeline ---
let edge: HTMLInputElement | null = null;
const timeAt = (e: PointerEvent) => {
	const b = track.getBoundingClientRect();
	return clamp(((e.clientX - b.left) / b.width) * duration(), 0, duration());
};
function dragTo(e: PointerEvent) {
	if (!edge) return;
	const { start, end } = opts();
	const t = edge === startIn ? Math.min(timeAt(e), end) : Math.max(timeAt(e), start);
	edge.value = t.toFixed(2);
	video.currentTime = t; // show the frame at the cut
	onOptions();
}
track.addEventListener('pointerdown', (e) => {
	if (!duration() || !cancelBtn.hidden) return; // a GIF being made is seeking the video itself
	const { start, end } = opts();
	edge = timeAt(e) < (start + end) / 2 ? startIn : endIn;
	track.setPointerCapture(e.pointerId);
	dragTo(e);
});
track.addEventListener('pointermove', dragTo);
for (const ev of ['pointerup', 'pointercancel']) track.addEventListener(ev, () => (edge = null));
makeBtn.addEventListener('click', make);
cancelBtn.addEventListener('click', () => (cancelled = true));

// reopen the last video when coming back to this page
unstash('video').then((f) => f && !current && load(f, false, false));
