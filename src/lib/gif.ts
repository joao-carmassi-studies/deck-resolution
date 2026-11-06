import { parseGIF, decompressFrames } from 'gifuct-js';
import { GIFEncoder, quantize, applyPalette } from 'gifenc/dist/gifenc.esm.js'; // the ESM build directly: node can't read named exports from the CJS main

export type RgbaFrame = { data: Uint8ClampedArray; delay: number };

/**
 * Decodes a GIF into full-size RGBA frames. GIF frames are often partial
 * patches over the previous one, so they are composited here using each
 * frame's disposal method.
 */
export function decodeGif(buf: ArrayBuffer) {
  const gif = parseGIF(buf);
  const { width, height } = gif.lsd;
  const screen = new Uint8ClampedArray(width * height * 4);
  const frames: RgbaFrame[] = [];

  for (const f of decompressFrames(gif, true)) {
    const { top, left, width: fw, height: fh } = f.dims;
    const saved = f.disposalType === 3 ? screen.slice() : null;

    for (let y = 0; y < fh; y++) {
      const sy = top + y;
      if (sy < 0 || sy >= height) continue;
      for (let x = 0; x < fw; x++) {
        const sx = left + x;
        if (sx < 0 || sx >= width) continue;
        const s = (y * fw + x) * 4;
        if (f.patch[s + 3] === 0) continue; // transparent pixel keeps what is below
        const d = (sy * width + sx) * 4;
        screen[d] = f.patch[s];
        screen[d + 1] = f.patch[s + 1];
        screen[d + 2] = f.patch[s + 2];
        screen[d + 3] = 255;
      }
    }

    frames.push({ data: screen.slice(), delay: f.delay });

    if (f.disposalType === 2) {
      for (let y = Math.max(0, top); y < Math.min(height, top + fh); y++) {
        const row = y * width;
        screen.fill(0, (row + Math.max(0, left)) * 4, (row + Math.min(width, left + fw)) * 4);
      }
    } else if (saved) {
      screen.set(saved);
    }
  }

  return { width, height, frames };
}

/**
 * Encodes full RGBA frames one by one, so the caller can yield between frames.
 * With `fixedPalette`, frames must already use only those colors (no transparency).
 */
export function createGifWriter(width: number, height: number, fixedPalette?: number[][]) {
  const enc = GIFEncoder();
  return {
    add(data: Uint8ClampedArray, delay: number) {
      if (fixedPalette) {
        enc.writeFrame(applyPalette(data, fixedPalette, 'rgb565'), width, height, {
          palette: fixedPalette,
          delay,
          dispose: 2,
        });
        return;
      }
      let hasAlpha = false;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] < 128) { hasAlpha = true; break; }
      }
      // rgba4444 keeps transparency but bins colors coarser, so only use it when needed
      const format = hasAlpha ? 'rgba4444' : 'rgb565';
      const palette = quantize(data, 256, { format, oneBitAlpha: hasAlpha });
      const index = applyPalette(data, palette, format);
      const ti = hasAlpha ? palette.findIndex((c) => c[3] === 0) : -1;
      enc.writeFrame(index, width, height, {
        palette,
        delay,
        transparent: ti >= 0,
        transparentIndex: Math.max(0, ti),
        // every frame is a full image, so clearing first is always right and stops
        // transparent pixels from showing the previous frame
        dispose: 2,
      });
    },
    finish() {
      enc.finish();
      return enc.bytes();
    },
  };
}

