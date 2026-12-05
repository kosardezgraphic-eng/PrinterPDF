/**
 * Perspective Crop & Planar Homography Rectification Engine
 * Allows placing 4 arbitrary corners on a skewed/tilted document (raster image or PDF page)
 * and rectifying it via exact projective homography + bilinear resampling into a flat document.
 */
import type { DetectedDocumentBoundaries, PageItem, PageRotation, SourceDocument } from '@shared/models';
import {
  decodeImageBytesToRgba,
  detectRawScanBoundaries,
  toDetectedDocumentBoundaries,
} from './scanBoundaryDetector';
import { decodeUniversalImageToPages, encodeRgbaToPngBytesUniversal } from './universalImageDecoder';
import {
  PERSPECTIVE_ASPECT_OPTIONS,
  DEFAULT_PERSPECTIVE_QUAD,
  clonePerspectiveQuad,
  clampPoint01,
  orderCornersClockwise,
  isDefaultPerspectiveQuad,
  isConvexQuad,
  displayPointToSource,
  sourcePointToDisplay,
  displayQuadToSourceQuad,
  solveUnitSquareToQuadHomography,
  evaluateHomography,
  type NormalizedPoint,
  type PerspectiveCornerKey,
  type PerspectiveQuad,
  type PerspectiveAspectPreset,
  type PerspectiveAspectOption,
  type ProjectiveHomography,
} from './perspectiveMath';
export {
  PERSPECTIVE_ASPECT_OPTIONS,
  DEFAULT_PERSPECTIVE_QUAD,
  clonePerspectiveQuad,
  clampPoint01,
  orderCornersClockwise,
  isDefaultPerspectiveQuad,
  isConvexQuad,
  displayPointToSource,
  sourcePointToDisplay,
  displayQuadToSourceQuad,
  solveUnitSquareToQuadHomography,
  evaluateHomography,
  type NormalizedPoint,
  type PerspectiveCornerKey,
  type PerspectiveQuad,
  type PerspectiveAspectPreset,
  type PerspectiveAspectOption,
  type ProjectiveHomography,
};

/**
 * Estimates physical rectified dimensions (pixels & mm) from a quad on a source image.
 */
export function computePerspectiveOutputDimensions(params: {
  sourceWidthPx: number;
  sourceHeightPx: number;
  sourceWidthMm: number;
  sourceHeightMm: number;
  sourceQuad: PerspectiveQuad;
  aspectPreset?: PerspectiveAspectPreset;
  customRatioW?: number;
  customRatioH?: number;
  maxSidePx?: number;
}): { widthPx: number; heightPx: number; widthMm: number; heightMm: number } {
  const {
    sourceWidthPx,
    sourceHeightPx,
    sourceWidthMm,
    sourceHeightMm,
    sourceQuad,
    aspectPreset = 'auto',
    customRatioW,
    customRatioH,
    maxSidePx = 2400,
  } = params;

  const toPx = (p: NormalizedPoint) => ({ x: p.x * sourceWidthPx, y: p.y * sourceHeightPx });
  const toMm = (p: NormalizedPoint) => ({ x: p.x * sourceWidthMm, y: p.y * sourceHeightMm });

  const pTl = toPx(sourceQuad.tl);
  const pTr = toPx(sourceQuad.tr);
  const pBr = toPx(sourceQuad.br);
  const pBl = toPx(sourceQuad.bl);

  const pxTop = Math.hypot(pTr.x - pTl.x, pTr.y - pTl.y);
  const pxBottom = Math.hypot(pBr.x - pBl.x, pBr.y - pBl.y);
  const pxLeft = Math.hypot(pBl.x - pTl.x, pBl.y - pTl.y);
  const pxRight = Math.hypot(pBr.x - pTr.x, pBr.y - pTr.y);

  const mTl = toMm(sourceQuad.tl);
  const mTr = toMm(sourceQuad.tr);
  const mBr = toMm(sourceQuad.br);
  const mBl = toMm(sourceQuad.bl);

  const mmTop = Math.hypot(mTr.x - mTl.x, mTr.y - mTl.y);
  const mmBottom = Math.hypot(mBr.x - mBl.x, mBr.y - mBl.y);
  const mmLeft = Math.hypot(mBl.x - mTl.x, mBl.y - mTl.y);
  const mmRight = Math.hypot(mBr.x - mTr.x, mBr.y - mTr.y);

  const rawWidthPx = Math.max(8, Math.max(pxTop, pxBottom));
  const rawHeightPx = Math.max(8, Math.max(pxLeft, pxRight));
  const rawWidthMm = Math.max(5, (mmTop + mmBottom) * 0.5);
  const rawHeightMm = Math.max(5, (mmLeft + mmRight) * 0.5);

  const option = PERSPECTIVE_ASPECT_OPTIONS.find((o) => o.id === aspectPreset);
  let targetRatio = rawWidthMm / rawHeightMm;
  let widthMm = rawWidthMm;
  let heightMm = rawHeightMm;

  if (aspectPreset === 'custom' && customRatioW && customRatioH && customRatioW > 0 && customRatioH > 0) {
    targetRatio = customRatioW / customRatioH;
    // Keep major dimension in mm unless both are explicit realistic page sizes >= 10mm
    if (customRatioW >= 10 && customRatioH >= 10) {
      widthMm = customRatioW;
      heightMm = customRatioH;
    } else if (targetRatio >= 1) {
      widthMm = rawWidthMm;
      heightMm = Math.max(5, rawWidthMm / targetRatio);
    } else {
      heightMm = rawHeightMm;
      widthMm = Math.max(5, rawHeightMm * targetRatio);
    }
  } else if (option?.fixedMm) {
    widthMm = option.fixedMm.widthMm;
    heightMm = option.fixedMm.heightMm;
    targetRatio = widthMm / heightMm;
  } else if (option?.ratio) {
    targetRatio = option.ratio;
    if (targetRatio >= 1) {
      widthMm = rawWidthMm;
      heightMm = Math.max(5, rawWidthMm / targetRatio);
    } else {
      heightMm = rawHeightMm;
      widthMm = Math.max(5, rawHeightMm * targetRatio);
    }
  }

  let outW = Math.round(rawWidthPx);
  let outH = Math.round(outW / Math.max(0.05, Math.min(20, targetRatio)));
  if (outH < rawHeightPx && targetRatio < 1) {
    outH = Math.round(rawHeightPx);
    outW = Math.round(outH * targetRatio);
  }
  const scaleDown = Math.min(1, maxSidePx / Math.max(1, outW, outH));
  return {
    widthPx: Math.max(8, Math.round(outW * scaleDown)),
    heightPx: Math.max(8, Math.round(outH * scaleDown)),
    widthMm: Math.round(widthMm * 100) / 100,
    heightMm: Math.round(heightMm * 100) / 100,
  };
}

/**
 * Pure bilinear projective warp on flat RGBA byte buffers.
 * `sourceQuad` is in normalized [0..1] unrotated source coordinates.
 */
export function warpPerspectiveRgba(params: {
  srcRgba: Uint8ClampedArray | Uint8Array;
  srcWidth: number;
  srcHeight: number;
  dstWidth: number;
  dstHeight: number;
  sourceQuad: PerspectiveQuad;
  fillRgba?: [number, number, number, number];
}): Uint8ClampedArray {
  const {
    srcRgba,
    srcWidth,
    srcHeight,
    dstWidth,
    dstHeight,
    sourceQuad,
    fillRgba = [255, 255, 255, 255],
  } = params;

  const pixelQuad: PerspectiveQuad = {
    tl: { x: sourceQuad.tl.x * (srcWidth - 1), y: sourceQuad.tl.y * (srcHeight - 1) },
    tr: { x: sourceQuad.tr.x * (srcWidth - 1), y: sourceQuad.tr.y * (srcHeight - 1) },
    br: { x: sourceQuad.br.x * (srcWidth - 1), y: sourceQuad.br.y * (srcHeight - 1) },
    bl: { x: sourceQuad.bl.x * (srcWidth - 1), y: sourceQuad.bl.y * (srcHeight - 1) },
  };
  const H = solveUnitSquareToQuadHomography(pixelQuad);

  const out = new Uint8ClampedArray(dstWidth * dstHeight * 4);
  const invW = dstWidth > 1 ? 1 / (dstWidth - 1) : 0;
  const invH = dstHeight > 1 ? 1 / (dstHeight - 1) : 0;

  for (let dy = 0; dy < dstHeight; dy++) {
    const v = dy * invH;
    const rowBase = dy * dstWidth * 4;
    const bU = H.b * v + H.c;
    const eU = H.e * v + H.f;
    const hV = H.h * v + 1;

    for (let dx = 0; dx < dstWidth; dx++) {
      const u = dx * invW;
      const w = H.g * u + hV;
      const outIdx = rowBase + dx * 4;
      if (Math.abs(w) < 1e-12) {
        out[outIdx] = fillRgba[0];
        out[outIdx + 1] = fillRgba[1];
        out[outIdx + 2] = fillRgba[2];
        out[outIdx + 3] = fillRgba[3];
        continue;
      }

      const sx = (H.a * u + bU) / w;
      const sy = (H.d * u + eU) / w;

      if (sx < -0.5 || sx > srcWidth - 0.5 || sy < -0.5 || sy > srcHeight - 0.5) {
        out[outIdx] = fillRgba[0];
        out[outIdx + 1] = fillRgba[1];
        out[outIdx + 2] = fillRgba[2];
        out[outIdx + 3] = fillRgba[3];
        continue;
      }

      const clampedX = Math.max(0, Math.min(srcWidth - 1, sx));
      const clampedY = Math.max(0, Math.min(srcHeight - 1, sy));
      const x0 = Math.floor(clampedX);
      const y0 = Math.floor(clampedY);
      const x1 = Math.min(srcWidth - 1, x0 + 1);
      const y1 = Math.min(srcHeight - 1, y0 + 1);
      const fx = clampedX - x0;
      const fy = clampedY - y0;
      const fx1 = 1 - fx;
      const fy1 = 1 - fy;

      const i00 = (y0 * srcWidth + x0) * 4;
      const i10 = (y0 * srcWidth + x1) * 4;
      const i01 = (y1 * srcWidth + x0) * 4;
      const i11 = (y1 * srcWidth + x1) * 4;

      const w00 = fx1 * fy1;
      const w10 = fx * fy1;
      const w01 = fx1 * fy;
      const w11 = fx * fy;

      out[outIdx] = Math.round(
        srcRgba[i00] * w00 + srcRgba[i10] * w10 + srcRgba[i01] * w01 + srcRgba[i11] * w11
      );
      out[outIdx + 1] = Math.round(
        srcRgba[i00 + 1] * w00 +
          srcRgba[i10 + 1] * w10 +
          srcRgba[i01 + 1] * w01 +
          srcRgba[i11 + 1] * w11
      );
      out[outIdx + 2] = Math.round(
        srcRgba[i00 + 2] * w00 +
          srcRgba[i10 + 2] * w10 +
          srcRgba[i01 + 2] * w01 +
          srcRgba[i11 + 2] * w11
      );
      out[outIdx + 3] = Math.round(
        srcRgba[i00 + 3] * w00 +
          srcRgba[i10 + 3] * w10 +
          srcRgba[i01 + 3] * w01 +
          srcRgba[i11 + 3] * w11
      );
    }
  }

  return out;
}

async function decodePngBytesToRgba(
  bytes: Uint8Array,
  mimeType = 'image/png'
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  return decodeImageBytesToRgba(bytes, mimeType);
}

async function decodeDataUrlToRgba(
  dataUrl: string
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  const mimeMatch = /^data:([^;,]+)/i.exec(dataUrl);
  const mimeType = mimeMatch?.[1] || 'image/png';
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return decodeImageBytesToRgba(bytes, mimeType);
}

async function renderSourcePageToRgba(
  page: PageItem,
  sourceDoc: SourceDocument | undefined
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  if (sourceDoc?.fileType === 'image' && sourceDoc.rawBytes?.length) {
    const pages = await decodeUniversalImageToPages(
      sourceDoc.rawBytes,
      sourceDoc.name,
      sourceDoc.mimeType
    );
    const target = pages[Math.max(0, Math.min(pages.length - 1, page.sourcePageNumber - 1))] ?? pages[0];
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
        const pdfPage = await pdf.getPage(page.sourcePageNumber);
        try {
          const baseVp = pdfPage.getViewport({ scale: 1, rotation: 0 });
          const scale = Math.min(3, Math.max(1.5, 2000 / Math.max(1, baseVp.width, baseVp.height)));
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
      // Fallback to thumbnail if PDF rasterization unavailable in headless environment
    }
  }

  if (page.thumbnailDataUrl) {
    return decodeDataUrlToRgba(page.thumbnailDataUrl);
  }

  throw new Error('تصویر یا محتوای صفحه برای برش پرسپکتیو در دسترس نیست.');
}

function uint8ToDataUrlPng(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return `data:image/png;base64,${btoa(binary)}`;
}

/**
 * Full page perspective rectification pipeline:
 * Decodes source raster or renders PDF page, applies exact projective homography warp
 * from `displayQuad` (taking `effectiveRotation` into account), encodes output PNG & thumbnail,
 * and returns new physical dimensions in mm.
 */
export async function rectifyPagePerspective(params: {
  page: PageItem;
  sourceDoc: SourceDocument | undefined;
  displayQuad: PerspectiveQuad;
  effectiveRotation: PageRotation;
  aspectPreset?: PerspectiveAspectPreset;
  customRatioW?: number;
  customRatioH?: number;
}): Promise<{
  pngBytes: Uint8Array;
  thumbnailDataUrl: string;
  widthPx: number;
  heightPx: number;
  widthMm: number;
  heightMm: number;
}> {
  const {
    page,
    sourceDoc,
    displayQuad,
    effectiveRotation,
    aspectPreset = 'auto',
    customRatioW,
    customRatioH,
  } = params;

  if (!isConvexQuad(displayQuad)) {
    throw new Error('چهار نقطه انتخاب‌شده باید یک چهارضلعی محدب و معتبر بسازند.');
  }

  const decoded = await renderSourcePageToRgba(page, sourceDoc);
  const sourceQuad = displayQuadToSourceQuad(displayQuad, effectiveRotation);
  const dims = computePerspectiveOutputDimensions({
    sourceWidthPx: decoded.width,
    sourceHeightPx: decoded.height,
    sourceWidthMm: page.widthMm,
    sourceHeightMm: page.heightMm,
    sourceQuad,
    aspectPreset,
    customRatioW,
    customRatioH,
  });

  const warpedRgba = warpPerspectiveRgba({
    srcRgba: decoded.rgba,
    srcWidth: decoded.width,
    srcHeight: decoded.height,
    dstWidth: dims.widthPx,
    dstHeight: dims.heightPx,
    sourceQuad,
  });

  const pngBytes = await encodeRgbaToPngBytesUniversal(warpedRgba, dims.widthPx, dims.heightPx);

  // Build lightweight thumbnail (max 480px)
  const thumbScale = Math.min(1, 480 / Math.max(1, dims.widthPx, dims.heightPx));
  let thumbnailDataUrl: string;
  if (thumbScale < 0.99) {
    const tw = Math.max(4, Math.round(dims.widthPx * thumbScale));
    const th = Math.max(4, Math.round(dims.heightPx * thumbScale));
    const thumbRgba = warpPerspectiveRgba({
      srcRgba: warpedRgba,
      srcWidth: dims.widthPx,
      srcHeight: dims.heightPx,
      dstWidth: tw,
      dstHeight: th,
      sourceQuad: DEFAULT_PERSPECTIVE_QUAD,
    });
    const thumbBytes = await encodeRgbaToPngBytesUniversal(thumbRgba, tw, th);
    thumbnailDataUrl = uint8ToDataUrlPng(thumbBytes);
  } else {
    thumbnailDataUrl = uint8ToDataUrlPng(pngBytes);
  }

  return {
    pngBytes,
    thumbnailDataUrl,
    widthPx: dims.widthPx,
    heightPx: dims.heightPx,
    widthMm: dims.widthMm,
    heightMm: dims.heightMm,
  };
}

export interface AutoDetectQuadResult {
  found: boolean;
  quad: PerspectiveQuad;
  confidence: number;
  detectedBoundaries?: DetectedDocumentBoundaries;
}

// orderCornersClockwise re-exported from ./perspectiveMath above.

/**
 * Fast, 100% offline 4-corner sheet/document detector on RGBA pixels.
 * Delegates to the dedicated offline scan boundary CV utility.
 */
export function detectDocumentQuadOffline(params: {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}): AutoDetectQuadResult {
  const detected = detectRawScanBoundaries(params);
  return {
    found: detected.found,
    quad: clonePerspectiveQuad(detected.quad),
    confidence: detected.confidence,
    detectedBoundaries: toDetectedDocumentBoundaries(detected),
  };
}

/**
 * Runs offline 4-corner detection for a Studio PageItem and transforms the detected corners
 * into display-rotated quad space ready for interactive editing in PageCanvasCell.
 */
export async function autoDetectPagePerspectiveQuad(params: {
  page: PageItem;
  sourceDoc: SourceDocument | undefined;
  effectiveRotation: PageRotation;
}): Promise<AutoDetectQuadResult> {
  const { page, sourceDoc, effectiveRotation } = params;
  const decoded = await renderSourcePageToRgba(page, sourceDoc);
  const detected = detectDocumentQuadOffline({
    rgba: decoded.rgba,
    width: decoded.width,
    height: decoded.height,
  });
  if (!detected.found) {
    return detected;
  }
  const rotatedPts = [
    sourcePointToDisplay(detected.quad.tl, effectiveRotation),
    sourcePointToDisplay(detected.quad.tr, effectiveRotation),
    sourcePointToDisplay(detected.quad.br, effectiveRotation),
    sourcePointToDisplay(detected.quad.bl, effectiveRotation),
  ];
  const orderedDisplay = orderCornersClockwise(rotatedPts);
  if (!isConvexQuad(orderedDisplay, 0.06)) {
    return { found: false, quad: clonePerspectiveQuad(DEFAULT_PERSPECTIVE_QUAD), confidence: 0 };
  }
  return {
    found: true,
    quad: orderedDisplay,
    confidence: detected.confidence,
    detectedBoundaries: detected.detectedBoundaries,
  };
}
