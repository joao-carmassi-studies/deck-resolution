// Ulanzi D200 deck layout in "deck pixels": one key = 196px, keys separated by a gap.
// Config from Ulanzi Studio: 5x3 with LargeItem {"3_2":[2,1]} (col 3, row 2 spans 2 columns).

import type { Rect } from './crop.ts';

export const KEY = 196;
export const COLS = 5;
export const ROWS = 3;
// 458 = 2*196 + 66, so the wide key image implies a ~66px gap
export const DEFAULT_GAP = 66;

export type Key = { id: string; col: number; row: number; wide: boolean; outW: number; outH: number };

export const KEYS: Key[] = [];
for (let row = 0; row < ROWS; row++) {
  for (let col = 0; col < COLS; col++) {
    if (row === 2 && col === 4) continue; // covered by the wide key
    const wide = row === 2 && col === 3;
    KEYS.push({ id: `${col}_${row}`, col, row, wide, outW: wide ? 458 : KEY, outH: KEY });
  }
}

/** Where a key sits on the deck canvas. */
export function keyRect(k: Key, gap: number): Rect {
  return { x: k.col * (KEY + gap), y: k.row * (KEY + gap), w: k.wide ? 2 * KEY + gap : KEY, h: KEY };
}

/** Bounding box of the given keys on the deck canvas, gaps included. */
export function bbox(keys: Key[], gap: number): Rect {
  const rs = keys.map((k) => keyRect(k, gap));
  const x = Math.min(...rs.map((r) => r.x));
  const y = Math.min(...rs.map((r) => r.y));
  return {
    x,
    y,
    w: Math.max(...rs.map((r) => r.x + r.w)) - x,
    h: Math.max(...rs.map((r) => r.y + r.h)) - y,
  };
}

/** Source-image rect for one key, when `crop` (source pixels) is stretched over `box` (deck pixels). */
export function sourceRect(k: Key, box: Rect, crop: Rect, gap: number): Rect {
  const r = keyRect(k, gap);
  const sx = crop.w / box.w;
  const sy = crop.h / box.h;
  return { x: crop.x + (r.x - box.x) * sx, y: crop.y + (r.y - box.y) * sy, w: r.w * sx, h: r.h * sy };
}

/** File name that tells which key it goes on: linha/coluna, 1-based. */
export const fileName = (base: string, k: Key, ext: string) =>
  `${base}-${k.wide ? 'larga' : `l${k.row + 1}-c${k.col + 1}`}.${ext}`;
