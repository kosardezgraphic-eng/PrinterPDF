/**
 * PrintStudio Pro — Multi-Image Horizontal & Vertical Merge Engine
 *
 * Renders each selected page along with ALL of its edits (perspective/deskewed source,
 * crop, rotation, flips, visual effects, opacity, eraser holes & paint strokes, and
 * page-targeted overlays) at high resolution and stitches them seamlessly (zero gap)
 * either side-by-side (horizontal) or stacked (vertical) into a single unified PNG image.
 */

import type {
  EffectsSettings,
  EraseShape,
  OverlayTarget,
  PageItem,
  PageOverlay,
  PageOverlayImage,
  PageRotation,
  SourceDocument,
} from '@shared/models';
import { sanitizeEraseShapes } from '@shared/models';
import {
  applyEffectsToRgbaBuffer,
  isPageInEffectScope,
  shouldApplyEffectsToPage,
} from './effectsPipeline';
import { applyEraseToContext, eraseParts, eraseShapeParts } from './imageErase';
import { pageCropFractions, ZERO_INSETS, type Insets } from './pageGeometry';
import { MM_PER_PT } from './shapes';
import { matchesOverlayScope, renderOverlaysOnCanvas, type OverlayContext } from './overlayRenderUtils';
import { decodeImageBytesToRgba } from './scanBoundaryDetector';
import {
  decodeUniversalImageToPages,
  encodeRgbaToPngBytesUniversal,
} from './universalImageDecoder';

export type MergeDirection = 'horizontal' | 'vertical';
export type MergeCrossAxisMode = 'keep-size' | 'match-edge';
export type MergeAlignment = 'start' | 'center' | 'end';

export interface MergeEditedPagesParams {
  pages: PageItem[];
  allPages?: PageItem[];
  documents: SourceDocument[];
  effects: EffectsSettings;
  overlays?: PageOverlay[];
  cropDrafts?: Record<string, Insets>;
  direction: MergeDirection;
  crossAxisMode?: MergeCrossAxisMode;
  align?: MergeAlignment;
  backgroundColor?: string;
  /**
   * `'bake-all'` (default): bakes every effective visual effect directly into the output PNG.
   * `'preserve-uniform-global'`: when global `effects.enabled && effects.scope === 'all'` is active,
   * leaves the uniform global tone/color filter unbaked so the workspace preview doesn't double-apply it.
   */
  effectsMode?: 'bake-all' | 'preserve-uniform-global';
}

export interface MergeEditedPagesResult {
  pngBytes: Uint8Array;
  thumbnailDataUrl: string;
  widthPx: number;
  heightPx: number;
  widthMm: number;
  heightMm: number;
  colorProfile: 'color' | 'grayscale';
  inkCoveragePercent: number;
  /** True when per-page or scoped effects were baked into pixels relative to live workspace settings. */
  bakedInvertOverride?: boolean;
}

const MAX_MERGED_SIDE_PX = 4800;
const MAX_MERGED_PIXELS = 20_000_000;
const MAX_TILE_SIDE_PX = 3600;

function parseHexColor(hex: string | undefined, fallback: [number, number, number] = [255, 255, 255]): [number, number, number] {
  if (!hex) return fallback;
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  return fallback;
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mimeType: string } {
  const mimeMatch = /^data:([^;,]+)/i.exec(dataUrl);
  const mimeType = mimeMatch?.[1] || 'image/png';
  const comma = dataUrl.indexOf(',');
  const raw = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const isBase64 = comma >= 0 && /;base64/i.test(dataUrl.slice(0, comma));
  if (isBase64) {
    const bin = atob(raw);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { bytes, mimeType };
  }
  const decoded = decodeURIComponent(raw);
  const encoded = new TextEncoder().encode(decoded);
  return { bytes: encoded, mimeType };
}

function uint8ToDataUrlPng(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.length)));
  }
  const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return `data:image/png;base64,${b64}`;
}

function createSolidWhiteRgba(widthMm: number, heightMm: number): {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
} {
  const targetPxPerMm = Math.min(6, Math.max(2, 600 / Math.max(1, widthMm, heightMm)));
  const width = Math.max(16, Math.round(widthMm * targetPxPerMm));
  const height = Math.max(16, Math.round(heightMm * targetPxPerMm));
  const rgba = new Uint8ClampedArray(width * height * 4);
  rgba.fill(255);
  return { width, height, rgba };
}

async function decodePageSourceToRgba(
  page: PageItem,
  sourceDoc: SourceDocument | undefined
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  if (page.isBlankPage && page.sourcePageNumber === 0) {
    return createSolidWhiteRgba(page.widthMm, page.heightMm);
  }

  if (sourceDoc?.fileType === 'image' && sourceDoc.rawBytes?.length) {
    const decodedPages = await decodeUniversalImageToPages(
      sourceDoc.rawBytes,
      sourceDoc.name,
      sourceDoc.mimeType
    );
    const target =
      decodedPages[Math.max(0, Math.min(decodedPages.length - 1, page.sourcePageNumber - 1))] ??
      decodedPages[0];
    if (target?.bytes?.length) {
      return decodeImageBytesToRgba(target.bytes, target.mimeType);
    }
  }

  if (sourceDoc?.fileType === 'pdf' && sourceDoc.rawBytes?.length && page.sourcePageNumber > 0) {
    try {
      const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const task = pdfjsLib.getDocument({
        data: new Uint8Array(sourceDoc.rawBytes),
        useSystemFonts: false,
        isEvalSupported: false,
        disableFontFace: true,
      });
      const pdf = await task.promise;
      try {
        const pdfPage = await pdf.getPage(Math.max(1, Math.min(pdf.numPages, page.sourcePageNumber)));
        try {
          const baseVp = pdfPage.getViewport({ scale: 1, rotation: 0 });
          const scale = Math.min(3, Math.max(1.5, 1800 / Math.max(1, baseVp.width, baseVp.height)));
          const vp = pdfPage.getViewport({ scale, rotation: 0 });
          const w = Math.max(1, Math.round(vp.width));
          const h = Math.max(1, Math.round(vp.height));
          if (typeof OffscreenCanvas !== 'undefined') {
            const canvas = new OffscreenCanvas(w, h);
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, w, h);
              await pdfPage.render({
                canvasContext: ctx as unknown as CanvasRenderingContext2D,
                viewport: vp,
              }).promise;
              return { width: w, height: h, rgba: ctx.getImageData(0, 0, w, h).data };
            }
          } else if (typeof document !== 'undefined') {
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, w, h);
              await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
              return { width: w, height: h, rgba: ctx.getImageData(0, 0, w, h).data };
            }
          }
        } finally {
          pdfPage.cleanup?.();
        }
      } finally {
        await pdf.destroy();
      }
    } catch {
      // Fallback to thumbnail below
    }
  }

  if (page.thumbnailDataUrl) {
    try {
      const { bytes, mimeType } = dataUrlToBytes(page.thumbnailDataUrl);
      return await decodeImageBytesToRgba(bytes, mimeType);
    } catch {
      // Fallback to solid white tile below if thumbnail is unreadable
    }
  }

  return createSolidWhiteRgba(page.widthMm, page.heightMm);
}

function cropRgbaBuffer(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  crop: Insets
): { width: number; height: number; rgba: Uint8ClampedArray } {
  const sx = Math.max(0, Math.min(srcW - 1, Math.round(crop.left * srcW)));
  const sy = Math.max(0, Math.min(srcH - 1, Math.round(crop.top * srcH)));
  const sw = Math.max(1, Math.min(srcW - sx, Math.round((1 - crop.left - crop.right) * srcW)));
  const sh = Math.max(1, Math.min(srcH - sy, Math.round((1 - crop.top - crop.bottom) * srcH)));

  if (sx === 0 && sy === 0 && sw === srcW && sh === srcH) {
    return { width: srcW, height: srcH, rgba: new Uint8ClampedArray(src) };
  }

  const out = new Uint8ClampedArray(sw * sh * 4);
  for (let y = 0; y < sh; y++) {
    const srcStart = ((sy + y) * srcW + sx) * 4;
    out.set(src.subarray(srcStart, srcStart + sw * 4), y * sw * 4);
  }
  return { width: sw, height: sh, rgba: out };
}

function rotateRgbaOrthogonal(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  rotation: PageRotation
): { width: number; height: number; rgba: Uint8ClampedArray } {
  if (rotation === 0) return { width: w, height: h, rgba: src };
  const out = new Uint8ClampedArray(src.length);
  const outW = rotation === 90 || rotation === 270 ? h : w;
  const outH = rotation === 90 || rotation === 270 ? w : h;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let dx = x;
      let dy = y;
      if (rotation === 90) {
        dx = h - 1 - y;
        dy = x;
      } else if (rotation === 180) {
        dx = w - 1 - x;
        dy = h - 1 - y;
      } else if (rotation === 270) {
        dx = y;
        dy = w - 1 - x;
      }
      const si = (y * w + x) * 4;
      const di = (dy * outW + dx) * 4;
      out[di] = src[si];
      out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2];
      out[di + 3] = src[si + 3];
    }
  }
  return { width: outW, height: outH, rgba: out };
}

function flipRgbaBuffer(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  flipH: boolean,
  flipV: boolean
): Uint8ClampedArray {
  if (!flipH && !flipV) return src;
  const out = new Uint8ClampedArray(src.length);
  for (let y = 0; y < h; y++) {
    const sy = flipV ? h - 1 - y : y;
    for (let x = 0; x < w; x++) {
      const sx = flipH ? w - 1 - x : x;
      const si = (sy * w + sx) * 4;
      const di = (y * w + x) * 4;
      out[di] = src[si];
      out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2];
      out[di + 3] = src[si + 3];
    }
  }
  return out;
}

function rotateRgbaArbitrary(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  angleDeg: number
): Uint8ClampedArray {
  if (Math.abs(angleDeg) < 0.05) return src;
  const rad = (-angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const out = new Uint8ClampedArray(src.length);
  // Pre-fill white so clipped rotation corners look like paper
  for (let i = 0; i < out.length; i += 4) {
    out[i] = 255;
    out[i + 1] = 255;
    out[i + 2] = 255;
    out[i + 3] = 255;
  }

  for (let y = 0; y < h; y++) {
    const dy = y - cy;
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const sx = cos * dx - sin * dy + cx;
      const sy = sin * dx + cos * dy + cy;
      if (sx < 0 || sx > w - 1 || sy < 0 || sy > h - 1) continue;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(w - 1, x0 + 1);
      const y1 = Math.min(h - 1, y0 + 1);
      const tx = sx - x0;
      const ty = sy - y0;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const i00 = (y0 * w + x0) * 4;
      const i10 = (y0 * w + x1) * 4;
      const i01 = (y1 * w + x0) * 4;
      const i11 = (y1 * w + x1) * 4;
      const di = (y * w + x) * 4;
      out[di] = Math.round(src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11);
      out[di + 1] = Math.round(src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11);
      out[di + 2] = Math.round(src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11);
      out[di + 3] = Math.round(src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11);
    }
  }
  return out;
}

function applyOpacityOverWhite(rgba: Uint8ClampedArray, opacity: number): void {
  const a = Math.max(0.05, Math.min(1, opacity));
  for (let i = 0; i < rgba.length; i += 4) {
    const srcA = (rgba[i + 3] / 255) * a;
    rgba[i] = Math.round(rgba[i] * srcA + 255 * (1 - srcA));
    rgba[i + 1] = Math.round(rgba[i + 1] * srcA + 255 * (1 - srcA));
    rgba[i + 2] = Math.round(rgba[i + 2] * srcA + 255 * (1 - srcA));
    rgba[i + 3] = 255;
  }
}

/**
 * Pure-JS fallback rasterizer for `EraseShape[]` when Canvas 2D is not available (e.g. Node/jsdom tests).
 */
function applyErasePureJs(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  shapes: EraseShape[],
  widthMm: number,
  heightMm: number
): void {
  const clean = sanitizeEraseShapes(shapes);
  if (!clean.length) return;
  const box = { width, height, widthMm, heightMm };

  const stampPixel = (px: number, py: number, color: [number, number, number] | null) => {
    if (px < 0 || px >= width || py < 0 || py >= height) return;
    const idx = (py * width + px) * 4;
    if (color === null) {
      rgba[idx + 3] = 0;
    } else {
      rgba[idx] = color[0];
      rgba[idx + 1] = color[1];
      rgba[idx + 2] = color[2];
      rgba[idx + 3] = 255;
    }
  };

  const fillEllipse = (cx: number, cy: number, rx: number, ry: number, color: [number, number, number] | null) => {
    const safeRx = Math.max(0.5, rx);
    const safeRy = Math.max(0.5, ry);
    const x0 = Math.max(0, Math.floor(cx - safeRx));
    const x1 = Math.min(width - 1, Math.ceil(cx + safeRx));
    const y0 = Math.max(0, Math.floor(cy - safeRy));
    const y1 = Math.min(height - 1, Math.ceil(cy + safeRy));
    for (let y = y0; y <= y1; y++) {
      const ny = (y + 0.5 - cy) / safeRy;
      for (let x = x0; x <= x1; x++) {
        const nx = (x + 0.5 - cx) / safeRx;
        if (nx * nx + ny * ny <= 1.0) {
          stampPixel(x, y, color);
        }
      }
    }
  };

  for (const shape of clean) {
    const paint = shape.color ? parseHexColor(shape.color) : null;
    const parts = eraseShapeParts(shape, box);
    for (const r of parts.rects) {
      const x0 = Math.max(0, Math.floor(r.x));
      const x1 = Math.min(width - 1, Math.ceil(r.x + r.width) - 1);
      const y0 = Math.max(0, Math.floor(r.y));
      const y1 = Math.min(height - 1, Math.ceil(r.y + r.height) - 1);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          stampPixel(x, y, paint);
        }
      }
    }
    for (const h of parts.holes) {
      fillEllipse(h.cx, h.cy, h.rx, h.ry, paint);
    }
    const allParts = eraseParts([shape], box);
    for (const stroke of allParts.strokes) {
      const radius = Math.max(0.5, stroke.width / 2);
      for (let i = 0; i + 1 < stroke.xs.length; i++) {
        const ax = stroke.xs[i]!;
        const ay = stroke.ys[i]!;
        const bx = stroke.xs[i + 1]!;
        const by = stroke.ys[i + 1]!;
        const dist = Math.hypot(bx - ax, by - ay);
        const steps = Math.max(1, Math.ceil(dist / Math.max(1, radius * 0.35)));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          fillEllipse(ax + (bx - ax) * t, ay + (by - ay) * t, radius, radius, paint);
        }
      }
    }
  }
}

async function createCanvas2D(width: number, height: number): Promise<{
  ctx: CanvasRenderingContext2D;
  readRgba: () => Uint8ClampedArray;
  dispose: () => void;
} | null> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));

  if (typeof document !== 'undefined') {
    try {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (ctx) {
        return {
          ctx,
          readRgba: () => ctx.getImageData(0, 0, w, h).data,
          dispose: () => {
            c.width = 0;
            c.height = 0;
          },
        };
      }
    } catch {
      // ignore
    }
  }

  if (typeof OffscreenCanvas !== 'undefined') {
    try {
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext('2d');
      if (ctx) {
        const c2d = ctx as unknown as CanvasRenderingContext2D;
        return {
          ctx: c2d,
          readRgba: () => c2d.getImageData(0, 0, w, h).data,
          dispose: () => {
            c.width = 0;
            c.height = 0;
          },
        };
      }
    } catch {
      // ignore
    }
  }

  // Headless Node fallback via @napi-rs/canvas (used during Vitest tests for text/shape overlays)
  if (typeof process !== 'undefined' && process.versions?.node) {
    try {
      const napiPkg = ['@napi-rs', 'canvas'].join('/');
      const mod = (await import(/* @vite-ignore */ napiPkg)) as {
        createCanvas: (cw: number, ch: number) => {
          getContext: (t: '2d') => CanvasRenderingContext2D;
        };
      };
      const c = mod.createCanvas(w, h);
      const ctx = c.getContext('2d');
      return {
        ctx,
        readRgba: () => ctx.getImageData(0, 0, w, h).data,
        dispose: () => {},
      };
    } catch {
      // Pure JS path handles pixel operations
    }
  }

  return null;
}

function compositeTileOverWhite(rgba: Uint8ClampedArray): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a === 255) continue;
    if (a === 0) {
      rgba[i] = 255;
      rgba[i + 1] = 255;
      rgba[i + 2] = 255;
      rgba[i + 3] = 255;
    } else {
      const alpha = a / 255;
      rgba[i] = Math.round(rgba[i] * alpha + 255 * (1 - alpha));
      rgba[i + 1] = Math.round(rgba[i + 1] * alpha + 255 * (1 - alpha));
      rgba[i + 2] = Math.round(rgba[i + 2] * alpha + 255 * (1 - alpha));
      rgba[i + 3] = 255;
    }
  }
}

function blitResampledRgba(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dst: Uint8ClampedArray,
  dstW: number,
  dstH: number,
  dx: number,
  dy: number,
  targetW: number,
  targetH: number
): void {
  if (srcW === targetW && srcH === targetH) {
    for (let y = 0; y < targetH; y++) {
      const outY = dy + y;
      if (outY < 0 || outY >= dstH) continue;
      for (let x = 0; x < targetW; x++) {
        const outX = dx + x;
        if (outX < 0 || outX >= dstW) continue;
        const si = (y * srcW + x) * 4;
        const di = (outY * dstW + outX) * 4;
        const sa = src[si + 3] / 255;
        if (sa >= 0.999) {
          dst[di] = src[si];
          dst[di + 1] = src[si + 1];
          dst[di + 2] = src[si + 2];
          dst[di + 3] = 255;
        } else if (sa > 0.001) {
          dst[di] = Math.round(src[si] * sa + dst[di] * (1 - sa));
          dst[di + 1] = Math.round(src[si + 1] * sa + dst[di + 1] * (1 - sa));
          dst[di + 2] = Math.round(src[si + 2] * sa + dst[di + 2] * (1 - sa));
          dst[di + 3] = 255;
        }
      }
    }
    return;
  }

  for (let y = 0; y < targetH; y++) {
    const outY = dy + y;
    if (outY < 0 || outY >= dstH) continue;
    const sy = ((y + 0.5) / targetH) * srcH - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
    const y1 = Math.min(srcH - 1, y0 + 1);
    const ty = Math.max(0, sy - y0);

    for (let x = 0; x < targetW; x++) {
      const outX = dx + x;
      if (outX < 0 || outX >= dstW) continue;
      const sx = ((x + 0.5) / targetW) * srcW - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const x1 = Math.min(srcW - 1, x0 + 1);
      const tx = Math.max(0, sx - x0);

      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const r = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
      const g = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
      const b = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
      const a = (src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11) / 255;

      const di = (outY * dstW + outX) * 4;
      if (a >= 0.999) {
        dst[di] = Math.round(r);
        dst[di + 1] = Math.round(g);
        dst[di + 2] = Math.round(b);
        dst[di + 3] = 255;
      } else if (a > 0.001) {
        dst[di] = Math.round(r * a + dst[di] * (1 - a));
        dst[di + 1] = Math.round(g * a + dst[di + 1] * (1 - a));
        dst[di + 2] = Math.round(b * a + dst[di + 2] * (1 - a));
        dst[di + 3] = 255;
      }
    }
  }
}

async function paintPageImageOverlayRgba(
  overlay: PageOverlayImage,
  tileRgba: Uint8ClampedArray,
  tileW: number,
  tileH: number,
  tileWidthMm: number,
  tileHeightMm: number
): Promise<void> {
  if (!overlay.src) return;
  try {
    const { bytes, mimeType } = dataUrlToBytes(overlay.src);
    const decoded = await decodeImageBytesToRgba(bytes, mimeType);
    let imgRgba = decoded.rgba;
    const imgW = decoded.width;
    const imgH = decoded.height;

    if (overlay.flipHorizontal || overlay.flipVertical) {
      imgRgba = flipRgbaBuffer(imgRgba, imgW, imgH, Boolean(overlay.flipHorizontal), Boolean(overlay.flipVertical));
    }
    if (overlay.invert) {
      const inv = new Uint8ClampedArray(imgRgba.length);
      for (let i = 0; i < imgRgba.length; i += 4) {
        inv[i] = 255 - imgRgba[i];
        inv[i + 1] = 255 - imgRgba[i + 1];
        inv[i + 2] = 255 - imgRgba[i + 2];
        inv[i + 3] = imgRgba[i + 3];
      }
      imgRgba = inv;
    }

    const boxX = (overlay.xPercent / 100) * tileW;
    const boxY = (overlay.yPercent / 100) * tileH;
    const boxW = Math.max(1, Math.round((overlay.widthPercent / 100) * tileW));
    const boxH = Math.max(1, Math.round((overlay.heightPercent / 100) * tileH));
    const boxWMm = Math.max(0.1, (overlay.widthPercent / 100) * tileWidthMm);
    const boxHMm = Math.max(0.1, (overlay.heightPercent / 100) * tileHeightMm);

    let drawW = boxW;
    let drawH = boxH;
    let offsetX = 0;
    let offsetY = 0;
    if (overlay.fit === 'contain' && imgW > 0 && imgH > 0) {
      const aspect = imgW / imgH;
      const boxAspect = boxW / boxH;
      if (aspect > boxAspect) {
        drawW = boxW;
        drawH = Math.max(1, Math.round(boxW / aspect));
        offsetY = Math.round((boxH - drawH) / 2);
      } else {
        drawH = boxH;
        drawW = Math.max(1, Math.round(boxH * aspect));
        offsetX = Math.round((boxW - drawW) / 2);
      }
    }

    const fitted = new Uint8ClampedArray(drawW * drawH * 4);
    for (let i = 0; i < fitted.length; i += 4) {
      fitted[i + 3] = 0;
    }
    // Nearest/bilinear into transparent buffer
    for (let y = 0; y < drawH; y++) {
      const sy = ((y + 0.5) / drawH) * imgH - 0.5;
      const y0 = Math.max(0, Math.min(imgH - 1, Math.floor(sy)));
      const y1 = Math.min(imgH - 1, y0 + 1);
      const ty = Math.max(0, sy - y0);
      for (let x = 0; x < drawW; x++) {
        const sx = ((x + 0.5) / drawW) * imgW - 0.5;
        const x0 = Math.max(0, Math.min(imgW - 1, Math.floor(sx)));
        const x1 = Math.min(imgW - 1, x0 + 1);
        const tx = Math.max(0, sx - x0);
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const i00 = (y0 * imgW + x0) * 4;
        const i10 = (y0 * imgW + x1) * 4;
        const i01 = (y1 * imgW + x0) * 4;
        const i11 = (y1 * imgW + x1) * 4;
        const di = (y * drawW + x) * 4;
        fitted[di] = Math.round(imgRgba[i00] * w00 + imgRgba[i10] * w10 + imgRgba[i01] * w01 + imgRgba[i11] * w11);
        fitted[di + 1] = Math.round(imgRgba[i00 + 1] * w00 + imgRgba[i10 + 1] * w10 + imgRgba[i01 + 1] * w01 + imgRgba[i11 + 1] * w11);
        fitted[di + 2] = Math.round(imgRgba[i00 + 2] * w00 + imgRgba[i10 + 2] * w10 + imgRgba[i01 + 2] * w01 + imgRgba[i11 + 2] * w11);
        fitted[di + 3] = Math.round(imgRgba[i00 + 3] * w00 + imgRgba[i10 + 3] * w10 + imgRgba[i01 + 3] * w01 + imgRgba[i11 + 3] * w11);
      }
    }

    if (overlay.erase?.length) {
      applyErasePureJs(
        fitted,
        drawW,
        drawH,
        overlay.erase,
        (drawW / Math.max(1, boxW)) * boxWMm,
        (drawH / Math.max(1, boxH)) * boxHMm
      );
    }

    const alphaScale = Math.max(0.05, Math.min(1, overlay.opacity));
    const cx = boxX + boxW / 2;
    const cy = boxY + boxH / 2;
    const rad = (overlay.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    // Alpha-blend rotated image overlay into tileRgba
    const halfDiag = Math.ceil(Math.hypot(drawW, drawH) / 2) + 2;
    const minY = Math.max(0, Math.floor(cy - halfDiag));
    const maxY = Math.min(tileH - 1, Math.ceil(cy + halfDiag));
    const minX = Math.max(0, Math.floor(cx - halfDiag));
    const maxX = Math.min(tileW - 1, Math.ceil(cx + halfDiag));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const lx = dx * cos + dy * sin + boxW / 2 - offsetX;
        const ly = -dx * sin + dy * cos + boxH / 2 - offsetY;
        const ix = Math.floor(lx);
        const iy = Math.floor(ly);
        if (ix < 0 || ix >= drawW || iy < 0 || iy >= drawH) continue;
        const si = (iy * drawW + ix) * 4;
        const sa = (fitted[si + 3] / 255) * alphaScale;
        if (sa <= 0.001) continue;
        const di = (y * tileW + x) * 4;
        tileRgba[di] = Math.round(fitted[si] * sa + tileRgba[di] * (1 - sa));
        tileRgba[di + 1] = Math.round(fitted[si + 1] * sa + tileRgba[di + 1] * (1 - sa));
        tileRgba[di + 2] = Math.round(fitted[si + 2] * sa + tileRgba[di + 2] * (1 - sa));
        tileRgba[di + 3] = 255;
      }
    }
  } catch {
    // Ignore unreadable overlay image data rather than failing whole merge
  }
}

function analyzeColorAndInk(rgba: Uint8ClampedArray, width: number, height: number): {
  colorProfile: 'color' | 'grayscale';
  inkCoveragePercent: number;
} {
  const totalPixels = Math.max(1, width * height);
  const step = Math.max(1, Math.floor(totalPixels / 12000));
  let sampled = 0;
  let colorPixels = 0;
  let inkPixels = 0;

  for (let p = 0; p < totalPixels; p += step) {
    const i = p * 4;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const a = rgba[i + 3];
    sampled++;
    if (a > 10) {
      if (Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b)) > 8) {
        colorPixels++;
      }
      if (Math.min(r, g, b) < 245) {
        inkPixels++;
      }
    }
  }

  return {
    colorProfile: colorPixels > Math.max(1, sampled * 0.002) ? 'color' : 'grayscale',
    inkCoveragePercent: Math.round((inkPixels / Math.max(1, sampled)) * 100),
  };
}

interface PreparedTile {
  pxW: number;
  pxH: number;
  mmW: number;
  mmH: number;
  nativePxPerMm: number;
  rgba: Uint8ClampedArray;
}

async function buildEditedPageTile(params: {
  page: PageItem;
  pageIndex1Based: number;
  totalPages: number;
  sourceDoc: SourceDocument | undefined;
  effects: EffectsSettings;
  overlays: PageOverlay[];
  cropOverride?: Insets;
  effectsMode: 'bake-all' | 'preserve-uniform-global';
}): Promise<PreparedTile> {
  const { page, pageIndex1Based, totalPages, sourceDoc, effects, overlays, cropOverride, effectsMode } = params;
  const decoded = await decodePageSourceToRgba(page, sourceDoc);

  // 1. Crop (supporting uncommitted cropDrafts when invoked directly from Crop mode)
  const crop: Insets = cropOverride ?? pageCropFractions(page) ?? ZERO_INSETS;
  const cropped = cropRgbaBuffer(decoded.rgba, decoded.width, decoded.height, crop);
  const unrotMmW = Math.max(0.1, page.widthMm * (1 - crop.left - crop.right));
  const unrotMmH = Math.max(0.1, page.heightMm * (1 - crop.top - crop.bottom));

  // 2. Discrete page rotation (0 | 90 | 180 | 270)
  const rotated = rotateRgbaOrthogonal(cropped.rgba, cropped.width, cropped.height, page.rotation);
  const ninety = page.rotation === 90 || page.rotation === 270;
  let mmW = ninety ? unrotMmH : unrotMmW;
  let mmH = ninety ? unrotMmW : unrotMmH;
  let pxW = rotated.width;
  let pxH = rotated.height;
  let rgba = rotated.rgba;

  // Cap overly huge individual tile before expensive pixel loops
  if (Math.max(pxW, pxH) > MAX_TILE_SIDE_PX) {
    const downScale = MAX_TILE_SIDE_PX / Math.max(pxW, pxH);
    const nw = Math.max(1, Math.round(pxW * downScale));
    const nh = Math.max(1, Math.round(pxH * downScale));
    const down = new Uint8ClampedArray(nw * nh * 4);
    blitResampledRgba(rgba, pxW, pxH, down, nw, nh, 0, 0, nw, nh);
    rgba = down;
    pxW = nw;
    pxH = nh;
  }

  // 3. Per-page transform flip/scale/free rotation if present
  const transform = page.overrides?.transform;
  if (transform) {
    const flipH = (transform.scaleX ?? 1) < 0;
    const flipV = (transform.scaleY ?? 1) < 0;
    if (flipH || flipV) {
      rgba = flipRgbaBuffer(rgba, pxW, pxH, flipH, flipV);
    }
    if (Math.abs(transform.rotationDeg ?? 0) > 0.05) {
      rgba = rotateRgbaArbitrary(rgba, pxW, pxH, transform.rotationDeg ?? 0);
    }
    const sxAbs = Math.abs(transform.scaleX ?? 1);
    const syAbs = Math.abs(transform.scaleY ?? 1);
    if (Number.isFinite(sxAbs) && sxAbs > 0.05 && Math.abs(sxAbs - 1) > 1e-3) {
      mmW = Math.max(0.1, mmW * sxAbs);
    }
    if (Number.isFinite(syAbs) && syAbs > 0.05 && Math.abs(syAbs - 1) > 1e-3) {
      mmH = Math.max(0.1, mmH * syAbs);
    }
  }

  // 4. Visual effects (ShadowBalance / Brightness / Contrast / Gamma / Grayscale / BlackText / B&W / Invert)
  if (effectsMode === 'preserve-uniform-global' && effects.enabled && effects.scope === 'all') {
    const resolved = shouldApplyEffectsToPage(page, effects);
    const globalInvert = Boolean(effects.invert);
    const globalGray = Boolean(effects.grayscale || effects.blackAndWhite);
    const globalBw = Boolean(effects.blackAndWhite);
    const hasPerPageShadow = Boolean(page.overrides?.shadowBalance);
    const hasPerPageTone =
      page.overrides?.brightness !== undefined ||
      page.overrides?.contrast !== undefined ||
      page.overrides?.gamma !== undefined ||
      page.overrides?.blackText !== undefined ||
      page.overrides?.thresholdValue !== undefined;
    const needsPerPageDiff =
      resolved.effectiveInvert !== globalInvert ||
      resolved.effectiveGrayscale !== globalGray ||
      resolved.effectiveBlackAndWhite !== globalBw ||
      hasPerPageShadow ||
      hasPerPageTone;

    if (needsPerPageDiff) {
      const deltaEffects: EffectsSettings = {
        ...effects,
        enabled: true,
        scope: 'all',
        brightness: 0,
        contrast: 0,
        gamma: 1,
        blackText: false,
        grayscale: !globalGray && resolved.effectiveGrayscale,
        blackAndWhite: !globalBw && resolved.effectiveBlackAndWhite,
        invert: resolved.effectiveInvert !== globalInvert,
        shadowBalance: undefined,
      };
      rgba = applyEffectsToRgbaBuffer(
        rgba,
        deltaEffects,
        {
          ...(hasPerPageShadow ? { shadowBalance: page.overrides?.shadowBalance } : {}),
          ...(page.overrides?.brightness !== undefined ? { brightness: page.overrides.brightness } : {}),
          ...(page.overrides?.contrast !== undefined ? { contrast: page.overrides.contrast } : {}),
          ...(page.overrides?.gamma !== undefined ? { gamma: page.overrides.gamma } : {}),
          ...(page.overrides?.blackText !== undefined ? { blackText: page.overrides.blackText } : {}),
          ...(page.overrides?.thresholdValue !== undefined ? { thresholdValue: page.overrides.thresholdValue } : {}),
        },
        true,
        pxW,
        pxH
      );
    }
  } else {
    const scopeMatch = isPageInEffectScope(page, effects);
    rgba = applyEffectsToRgbaBuffer(rgba, effects, page.overrides, scopeMatch, pxW, pxH);
  }

  // 5. Per-page opacity
  if (
    typeof page.overrides?.opacity === 'number' &&
    Number.isFinite(page.overrides.opacity) &&
    page.overrides.opacity < 0.999
  ) {
    applyOpacityOverWhite(rgba, page.overrides.opacity);
  }

  // 6. Eraser strokes / marquee holes & paint strokes
  if (page.erase?.length) {
    const c2d = await createCanvas2D(pxW, pxH);
    if (c2d) {
      try {
        const imgData = c2d.ctx.createImageData(pxW, pxH);
        imgData.data.set(rgba);
        c2d.ctx.putImageData(imgData, 0, 0);
        applyEraseToContext(c2d.ctx, page.erase, {
          width: pxW,
          height: pxH,
          widthMm: mmW,
          heightMm: mmH,
        });
        rgba = new Uint8ClampedArray(c2d.readRgba());
      } finally {
        c2d.dispose();
      }
    } else {
      applyErasePureJs(rgba, pxW, pxH, page.erase, mmW, mmH);
    }
    // Flatten erased holes over white paper background so merged output has clean paper backing
    compositeTileOverWhite(rgba);
  } else {
    compositeTileOverWhite(rgba);
  }

  // 7. Page-targeted overlays (shapes, text, numbering, image overlays)
  const overlayContext: OverlayContext = {
    pageIndex: pageIndex1Based,
    total: totalPages,
    pageId: page.id,
    documentId: page.documentId,
    sheetIndex: 1,
    sheetPageIds: [page.id],
  };
  const pageOverlays = overlays.filter(
    (o) =>
      o.target === ('page' as OverlayTarget) &&
      matchesOverlayScope(o, overlayContext) &&
      (o.kind !== 'numbering' || o.enabled)
  );

  if (pageOverlays.length > 0) {
    const vectorOverlays = pageOverlays.filter((o) => o.kind !== 'image');
    if (vectorOverlays.length > 0) {
      const c2d = await createCanvas2D(pxW, pxH);
      if (c2d) {
        try {
          const imgData = c2d.ctx.createImageData(pxW, pxH);
          imgData.data.set(rgba);
          c2d.ctx.putImageData(imgData, 0, 0);
          const avgPxPerMm = (pxW / mmW + pxH / mmH) / 2;
          renderOverlaysOnCanvas(
            c2d.ctx,
            vectorOverlays,
            {
              x: 0,
              y: 0,
              width: pxW,
              height: pxH,
              pixelsPerPoint: avgPxPerMm * MM_PER_PT,
            },
            overlayContext
          );
          rgba = new Uint8ClampedArray(c2d.readRgba());
        } finally {
          c2d.dispose();
        }
      }
    }

    const imageOverlays = pageOverlays.filter((o): o is PageOverlayImage => o.kind === 'image');
    for (const imgOv of imageOverlays) {
      await paintPageImageOverlayRgba(imgOv, rgba, pxW, pxH, mmW, mmH);
    }
  }

  const nativePxPerMm = Math.max(pxW / mmW, pxH / mmH);
  return { pxW, pxH, mmW, mmH, nativePxPerMm, rgba };
}

/**
 * Stitches two or more edited pages seamlessly (`gap = 0`) either horizontally
 * (side-by-side) or vertically (top-to-bottom) into a single lossless PNG image.
 */
export async function mergeEditedPagesToSingleImage(
  params: MergeEditedPagesParams
): Promise<MergeEditedPagesResult> {
  const {
    pages,
    allPages = pages,
    documents,
    effects,
    overlays = [],
    cropDrafts = {},
    direction,
    crossAxisMode = 'keep-size',
    align = 'center',
    backgroundColor = '#ffffff',
    effectsMode = 'bake-all',
  } = params;

  if (pages.length < 2) {
    throw new Error('برای ادغام حداقل دو تصویر باید انتخاب شده باشد.');
  }

  const docById = new Map(documents.map((d) => [d.id, d]));
  const totalPages = Math.max(1, allPages.length);
  const pageIndexMap = new Map(allPages.map((p, idx) => [p.id, idx + 1]));

  const tiles: PreparedTile[] = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const tile = await buildEditedPageTile({
      page: p,
      pageIndex1Based: pageIndexMap.get(p.id) ?? i + 1,
      totalPages,
      sourceDoc: docById.get(p.documentId),
      effects,
      overlays,
      cropOverride: cropDrafts[p.id],
      effectsMode,
    });
    tiles.push(tile);
  }

  // Compute physical millimeter dimensions of each tile after optional cross-axis matching
  let placedMm: { mmW: number; mmH: number }[];
  if (crossAxisMode === 'match-edge') {
    if (direction === 'horizontal') {
      const refH = Math.max(...tiles.map((t) => t.mmH));
      placedMm = tiles.map((t) => {
        const s = refH / Math.max(0.1, t.mmH);
        return { mmW: t.mmW * s, mmH: refH };
      });
    } else {
      const refW = Math.max(...tiles.map((t) => t.mmW));
      placedMm = tiles.map((t) => {
        const s = refW / Math.max(0.1, t.mmW);
        return { mmW: refW, mmH: t.mmH * s };
      });
    }
  } else {
    placedMm = tiles.map((t) => ({ mmW: t.mmW, mmH: t.mmH }));
  }

  const totalWidthMm =
    direction === 'horizontal'
      ? placedMm.reduce((acc, m) => acc + m.mmW, 0)
      : Math.max(...placedMm.map((m) => m.mmW));
  const totalHeightMm =
    direction === 'horizontal'
      ? Math.max(...placedMm.map((m) => m.mmH))
      : placedMm.reduce((acc, m) => acc + m.mmH, 0);

  // Choose highest native resolution among inputs without exceeding safe memory/canvas caps
  let pxPerMm = Math.min(24, Math.max(0.1, ...tiles.map((t) => t.nativePxPerMm)));
  const maxDimMm = Math.max(0.1, totalWidthMm, totalHeightMm);
  if (maxDimMm * pxPerMm > MAX_MERGED_SIDE_PX) {
    pxPerMm = MAX_MERGED_SIDE_PX / maxDimMm;
  }
  const areaMm2 = Math.max(0.01, totalWidthMm * totalHeightMm);
  if (areaMm2 * pxPerMm * pxPerMm > MAX_MERGED_PIXELS) {
    pxPerMm = Math.sqrt(MAX_MERGED_PIXELS / areaMm2);
  }
  pxPerMm = Math.max(0.05, pxPerMm);

  const placementsPx = placedMm.map((m) => ({
    w: Math.max(1, Math.round(m.mmW * pxPerMm)),
    h: Math.max(1, Math.round(m.mmH * pxPerMm)),
  }));

  const outWidthPx =
    direction === 'horizontal'
      ? placementsPx.reduce((acc, p) => acc + p.w, 0)
      : Math.max(...placementsPx.map((p) => p.w));
  const outHeightPx =
    direction === 'horizontal'
      ? Math.max(...placementsPx.map((p) => p.h))
      : placementsPx.reduce((acc, p) => acc + p.h, 0);

  const [bgR, bgG, bgB] = parseHexColor(backgroundColor, [255, 255, 255]);
  const outRgba = new Uint8ClampedArray(outWidthPx * outHeightPx * 4);
  for (let i = 0; i < outRgba.length; i += 4) {
    outRgba[i] = bgR;
    outRgba[i + 1] = bgG;
    outRgba[i + 2] = bgB;
    outRgba[i + 3] = 255;
  }

  let cursor = 0;
  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    const target = placementsPx[i];
    let dx = 0;
    let dy = 0;
    if (direction === 'horizontal') {
      dx = cursor;
      cursor += target.w;
      const slack = outHeightPx - target.h;
      dy = align === 'start' ? 0 : align === 'end' ? slack : Math.round(slack / 2);
    } else {
      dy = cursor;
      cursor += target.h;
      const slack = outWidthPx - target.w;
      dx = align === 'start' ? 0 : align === 'end' ? slack : Math.round(slack / 2);
    }
    blitResampledRgba(
      tile.rgba,
      tile.pxW,
      tile.pxH,
      outRgba,
      outWidthPx,
      outHeightPx,
      dx,
      dy,
      target.w,
      target.h
    );
  }

  const pngBytes = await encodeRgbaToPngBytesUniversal(outRgba, outWidthPx, outHeightPx);

  // Build lightweight thumbnail (max 480px)
  const thumbScale = Math.min(1, 480 / Math.max(1, outWidthPx, outHeightPx));
  let thumbnailDataUrl: string;
  if (thumbScale < 0.99 && Math.max(outWidthPx, outHeightPx) > 480) {
    const tw = Math.max(2, Math.round(outWidthPx * thumbScale));
    const th = Math.max(2, Math.round(outHeightPx * thumbScale));
    const thumbRgba = new Uint8ClampedArray(tw * th * 4);
    blitResampledRgba(outRgba, outWidthPx, outHeightPx, thumbRgba, tw, th, 0, 0, tw, th);
    const thumbBytes = await encodeRgbaToPngBytesUniversal(thumbRgba, tw, th);
    thumbnailDataUrl = uint8ToDataUrlPng(thumbBytes);
  } else {
    thumbnailDataUrl = uint8ToDataUrlPng(pngBytes);
  }

  const stats = analyzeColorAndInk(outRgba, outWidthPx, outHeightPx);

  return {
    pngBytes,
    thumbnailDataUrl,
    widthPx: outWidthPx,
    heightPx: outHeightPx,
    widthMm: Math.round(totalWidthMm * 100) / 100,
    heightMm: Math.round(totalHeightMm * 100) / 100,
    colorProfile: stats.colorProfile,
    inkCoveragePercent: stats.inkCoveragePercent,
  };
}
