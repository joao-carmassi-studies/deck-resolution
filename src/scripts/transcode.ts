// Converts videos the browser can't play, with ffmpeg in WebAssembly (downloaded on first use).
import type { FFmpeg } from '@ffmpeg/ffmpeg';

type Say = (text: string) => void;
let ffmpeg: Promise<FFmpeg> | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function getFFmpeg(say: Say) {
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
export function transcode(file: File, say: Say): Promise<File> {
	say('O navegador não abre esse formato. Carregando conversor (~31 MB)…');
	// one at a time: conversions share ffmpeg's file names and progress events
	const run = queue.then(() => convert(file, say));
	queue = run.catch(() => {});
	return run;
}

async function convert(file: File, say: Say) {
	const ff = await (ffmpeg ??= getFFmpeg(say).catch((e) => {
		ffmpeg = null;
		throw e;
	}));
	const onProgress = ({ progress }: { progress: number }) =>
		say(`Convertendo vídeo… ${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`);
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
