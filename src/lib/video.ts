/** Timestamps (seconds) of each GIF frame in [start, end) sampled at fps. Always at least one frame. */
export function frameTimes(start: number, end: number, fps: number) {
  const n = Math.max(1, Math.round((end - start) * fps));
  return Array.from({ length: n }, (_, i) => start + i / fps);
}

/** Output size for a given width, keeping the source aspect ratio. */
export function outSize(srcW: number, srcH: number, width: number) {
  const w = Math.max(1, Math.round(width));
  return { w, h: Math.max(1, Math.round((srcH * w) / srcW)) };
}

export function formatBytes(n: number) {
  return n < 1024 * 1024 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}
