// Crop math in source-image pixels. All rects are whole pixels so nudges move exactly 1px.

export type Rect = { x: number; y: number; w: number; h: number };

/** Largest rect with this ratio (w / h) that fits inside the image. */
export function maxSize(imgW: number, imgH: number, ratio: number) {
  const w = Math.min(imgW, imgH * ratio);
  return { w, h: w / ratio };
}

/** Keeps the rect inside the image. */
export function clampRect(r: Rect, imgW: number, imgH: number): Rect {
  const w = Math.min(Math.max(1, r.w), imgW);
  const h = Math.min(Math.max(1, r.h), imgH);
  return {
    w,
    h,
    x: Math.min(Math.max(0, Math.round(r.x)), imgW - w),
    y: Math.min(Math.max(0, Math.round(r.y)), imgH - h),
  };
}

/**
 * Rect with the given ratio, sized to `scale` (0..1] of the largest fit,
 * centered on (cx, cy) when possible.
 */
export function fitCrop(
  imgW: number,
  imgH: number,
  ratio: number,
  scale: number,
  cx = imgW / 2,
  cy = imgH / 2,
): Rect {
  const max = maxSize(imgW, imgH, ratio);
  const w = Math.max(1, Math.round(max.w * scale));
  const h = Math.max(1, Math.min(imgH, Math.round(w / ratio)));
  return clampRect({ x: cx - w / 2, y: cy - h / 2, w, h }, imgW, imgH);
}

export const centerH = (r: Rect, imgW: number): Rect => ({ ...r, x: Math.round((imgW - r.w) / 2) });
export const centerV = (r: Rect, imgH: number): Rect => ({ ...r, y: Math.round((imgH - r.h) / 2) });
