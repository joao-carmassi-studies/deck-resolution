export function formatBytes(n: number) {
  return n < 1024 * 1024 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Second of the video GIF frame `k` shows; kept just before the end, where there is still a picture. */
export function frameTime(k: number, start: number, delay: number, duration: number) {
  return Math.max(0, Math.min(start + (k * delay) / 1000, duration - 0.01));
}

/** An open video: `live` plays for the preview, `seeker` only jumps around, so neither disturbs the other. */
export type Clip = { live: HTMLVideoElement; seeker: HTMLVideoElement; duration: number; close: () => void };

/** Waits for a media event; rejects if the video fails or is closed meanwhile. */
function once(el: HTMLVideoElement, name: string) {
  return new Promise<void>((resolve, reject) => {
    const off = new AbortController();
    const on = (type: string, fn: () => void) =>
      el.addEventListener(type, () => { off.abort(); fn(); }, { signal: off.signal });
    on(name, resolve);
    on('error', () => reject(el.error));
    on('emptied', () => reject(new Error('vídeo fechado')));
  });
}

/** Moves to `t` seconds and waits for its picture. One call at a time per element. */
export async function seek(el: HTMLVideoElement, t: number) {
  if (el.error || !el.readyState) throw el.error ?? new Error('vídeo fechado'); // 'seeked' would never come
  el.currentTime = t;
  do await once(el, 'seeked');
  while (el.seeking); // that was an earlier seek ending
}

async function prepare(el: HTMLVideoElement, url: string) {
  el.muted = true;
  el.playsInline = true;
  el.preload = 'auto';
  el.src = url;
  await once(el, 'loadedmetadata');
  if (!el.videoWidth) throw new Error('vídeo sem imagem');
  // MediaRecorder WebMs report Infinity until the end has been seen
  if (!Number.isFinite(el.duration)) {
    el.currentTime = 1e101;
    while (!Number.isFinite(el.duration)) await once(el, 'durationchange');
  }
  await seek(el, 0);
}

/** Opens a video file; rejects if the browser can't play it. Call close() when done with it. */
export async function openVideo(file: File): Promise<Clip> {
  const url = URL.createObjectURL(file);
  const live = document.createElement('video');
  const seeker = document.createElement('video');
  const close = () => {
    for (const el of [live, seeker]) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    URL.revokeObjectURL(url);
  };
  try {
    await Promise.all([prepare(live, url), prepare(seeker, url)]);
  } catch (err) {
    close();
    throw err;
  }
  return { live, seeker, duration: live.duration, close };
}
