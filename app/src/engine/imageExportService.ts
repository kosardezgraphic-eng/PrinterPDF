/**
 * PrintStudio Pro — Export Pages / Sheets as Raster Images Engine
 * Supports JPEG, PNG, WebP, TIFF (UTIF), and 24-bit BMP with editable
 * DPI / pixel / physical (cm/mm) dimensions, color modes, scope/range,
 * live file-size estimation, and crisp Canvas / PDF rasterization.
 */

import type {
  EffectsSettings,
  ImageExportColorMode,
  ImageExportFormat,
  ImageExportOptions,
  ImageExportWriteEntry,
  LayoutSettings,
  PageItem,
  PageNumberSettings,
  PageOverlay,
  SourceDocument,
  WatermarkSettings,
} from '@shared/models';
import { computeImpositionSheets, getSheetDimensionsMm, stripTrailingEmptyDuplexSides } from './layoutEngine';
import { buildSheetScopeOverrides, type SheetScopeOverride } from './overlayPlacements';
import { clampPdfPageSizePt, parsePageRangeText, sanitizePdfBytes } from './pdfHelpers';
import { BundledCMapReaderFactory, BundledStandardFontFactory } from './pdfRealRenderer';
import { exportImposedPdf, loadPdfJsLib } from './pdfService';

export const MM_PER_INCH = 25.4;
export const MAX_EXPORT_PIXEL_SIDE = 8192;
export const MAX_EXPORT_TOTAL_PIXELS = 48_000_000;

export const IMAGE_FORMAT_EXTENSION: Record<ImageExportFormat, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
  tiff: 'tif',
  bmp: 'bmp',
};

export const IMAGE_FORMAT_MIME: Record<ImageExportFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  tiff: 'image/tiff',
  bmp: 'image/bmp',
};

export const IMAGE_EXPORT_DPI_PRESETS = [72, 96, 150, 200, 300, 600] as const;

export const DEFAULT_IMAGE_EXPORT_OPTIONS: ImageExportOptions = {
  format: 'jpeg',
  qualityPercent: 90,
  overwriteMode: 'ask',
  filenamePrefix: '',
  sourceMode: 'sheets',
  scope: 'all',
  customRangeText: '',
  sizeMode: 'by-dpi',
  dpi: 300,
  pixelWidth: 2480,
  pixelHeight: 3508,
  physicalWidth: 21,
  physicalHeight: 29.7,
  physicalUnit: 'cm',
  lockAspectRatio: true,
  colorMode: 'original',
  highQuality: true,
  openFolderAfterExport: false,
};

export interface ImageCanvasSurface {
  canvas: unknown;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  getRgba: () => Uint8ClampedArray;
  putRgba: (data: Uint8ClampedArray) => void;
  encode: (mimeType: string, quality01?: number) => Promise<Uint8Array>;
  dispose?: () => void;
}

export type ImageCanvasFactory = (width: number, height: number) => ImageCanvasSurface;

export interface ResolvedImageTargetDimensions {
  activeWidthMm: number;
  activeHeightMm: number;
  pixelWidth: number;
  pixelHeight: number;
  effectiveDpi: number;
  wasClamped: boolean;
}

export interface EstimatedImageSizeSummary {
  bytesPerImage: number;
  totalBytes: number;
  formattedPerImage: string;
  formattedTotal: string;
  isExact: boolean;
}

export interface ImageExportScopeResolution {
  sourcePages: PageItem[];
  sheetIndicesOneBased: number[];
  totalAvailableItems: number;
  outputCount: number;
}

function clampFinite(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function getOrientedPageDimensionsMm(page: PageItem): { widthMm: number; heightMm: number } {
  const crop = page.overrides?.cropBoxMm;
  const croppedW = Math.max(1, page.widthMm - (crop ? crop.left + crop.right : 0));
  const croppedH = Math.max(1, page.heightMm - (crop ? crop.top + crop.bottom : 0));
  if (page.rotation === 90 || page.rotation === 270) {
    return { widthMm: croppedH, heightMm: croppedW };
  }
  return { widthMm: croppedW, heightMm: croppedH };
}

export function computeActiveSourceSizeMm(params: {
  pages: PageItem[];
  layout: LayoutSettings;
  activePageId?: string | null;
  sourceMode: ImageExportOptions['sourceMode'];
}): { widthMm: number; heightMm: number } {
  const { pages, layout, activePageId, sourceMode } = params;
  if (sourceMode === 'pages') {
    const activePage =
      (activePageId ? pages.find((p) => p.id === activePageId) : undefined) ??
      pages.find((p) => p.selectedForPrint) ??
      pages[0];
    if (activePage) {
      return getOrientedPageDimensionsMm(activePage);
    }
  }
  const sheet = getSheetDimensionsMm(layout);
  return {
    widthMm: Math.max(1, sheet.widthMm || 210),
    heightMm: Math.max(1, sheet.heightMm || 297),
  };
}

export function resolveExportTargetDimensions(params: {
  baseWidthMm: number;
  baseHeightMm: number;
  options: ImageExportOptions;
}): ResolvedImageTargetDimensions {
  const baseW = clampFinite(params.baseWidthMm, 5, 5000, 210);
  const baseH = clampFinite(params.baseHeightMm, 5, 5000, 297);
  const opts = params.options;
  const dpi = Math.round(clampFinite(opts.dpi, 36, 1200, 300));

  let activeWidthMm = baseW;
  let activeHeightMm = baseH;
  let rawPixelW = Math.round((baseW / MM_PER_INCH) * dpi);
  let rawPixelH = Math.round((baseH / MM_PER_INCH) * dpi);

  if (opts.sizeMode === 'custom-pixels') {
    rawPixelW = Math.round(clampFinite(opts.pixelWidth, 16, 16384, rawPixelW));
    rawPixelH = Math.round(clampFinite(opts.pixelHeight, 16, 16384, rawPixelH));
    activeWidthMm = (rawPixelW / dpi) * MM_PER_INCH;
    activeHeightMm = (rawPixelH / dpi) * MM_PER_INCH;
  } else if (opts.sizeMode === 'custom-physical') {
    const unitToMm = opts.physicalUnit === 'mm' ? 1 : 10;
    activeWidthMm = clampFinite(opts.physicalWidth * unitToMm, 5, 5000, baseW);
    activeHeightMm = clampFinite(opts.physicalHeight * unitToMm, 5, 5000, baseH);
    rawPixelW = Math.round((activeWidthMm / MM_PER_INCH) * dpi);
    rawPixelH = Math.round((activeHeightMm / MM_PER_INCH) * dpi);
  }

  let pixelWidth = Math.max(1, rawPixelW);
  let pixelHeight = Math.max(1, rawPixelH);
  let wasClamped = false;

  if (pixelWidth > MAX_EXPORT_PIXEL_SIDE || pixelHeight > MAX_EXPORT_PIXEL_SIDE) {
    const scale = Math.min(
      MAX_EXPORT_PIXEL_SIDE / pixelWidth,
      MAX_EXPORT_PIXEL_SIDE / pixelHeight
    );
    pixelWidth = Math.max(1, Math.round(pixelWidth * scale));
    pixelHeight = Math.max(1, Math.round(pixelHeight * scale));
    wasClamped = true;
  }

  const totalPixels = pixelWidth * pixelHeight;
  if (totalPixels > MAX_EXPORT_TOTAL_PIXELS) {
    const scale = Math.sqrt(MAX_EXPORT_TOTAL_PIXELS / totalPixels);
    pixelWidth = Math.max(1, Math.round(pixelWidth * scale));
    pixelHeight = Math.max(1, Math.round(pixelHeight * scale));
    wasClamped = true;
  }

  return {
    activeWidthMm: Number(activeWidthMm.toFixed(2)),
    activeHeightMm: Number(activeHeightMm.toFixed(2)),
    pixelWidth,
    pixelHeight,
    effectiveDpi: dpi,
    wasClamped,
  };
}

export function getExportScopeResolution(params: {
  pages: PageItem[];
  layout: LayoutSettings;
  activePageId?: string | null;
  options: ImageExportOptions;
}): ImageExportScopeResolution {
  const { pages, layout, activePageId, options } = params;
  const printable = pages.filter((p) => p.selectedForPrint);
  const highlighted = pages.filter((p) => p.isHighlighted);

  if (options.sourceMode === 'pages') {
    let chosen: PageItem[] = printable;
    if (options.scope === 'selected') {
      chosen = highlighted;
    } else if (options.scope === 'current') {
      const current =
        (activePageId ? pages.find((p) => p.id === activePageId) : undefined) ??
        printable[0] ??
        pages[0];
      chosen = current ? [current] : [];
    } else if (options.scope === 'custom') {
      const indices = parsePageRangeText(options.customRangeText || '', printable.length);
      chosen = indices
        .map((oneBased) => printable[oneBased - 1])
        .filter((item): item is PageItem => Boolean(item));
    }
    return {
      sourcePages: chosen,
      sheetIndicesOneBased: chosen.map((_, i) => i + 1),
      totalAvailableItems: printable.length,
      outputCount: chosen.length,
    };
  }

  // Sheets mode: imposed N-Up / booklet / poster output sheets
  const basePages =
    options.scope === 'selected'
      ? highlighted.map((p) => (p.selectedForPrint ? p : { ...p, selectedForPrint: true }))
      : printable;
  const computedSheets = computeImpositionSheets(basePages, layout);
  const totalSheets = computedSheets.length;

  if (totalSheets === 0) {
    return {
      sourcePages: basePages,
      sheetIndicesOneBased: [],
      totalAvailableItems: 0,
      outputCount: 0,
    };
  }

  if (options.scope === 'current') {
    let activeSheetNo = 1;
    if (activePageId) {
      const foundIdx = computedSheets.findIndex((sheet) =>
        sheet.cells.some((cell) => cell.page?.id === activePageId)
      );
      if (foundIdx >= 0) activeSheetNo = foundIdx + 1;
    }
    return {
      sourcePages: basePages,
      sheetIndicesOneBased: [activeSheetNo],
      totalAvailableItems: totalSheets,
      outputCount: 1,
    };
  }

  if (options.scope === 'custom') {
    const indices = parsePageRangeText(options.customRangeText || '', totalSheets);
    return {
      sourcePages: basePages,
      sheetIndicesOneBased: indices,
      totalAvailableItems: totalSheets,
      outputCount: indices.length,
    };
  }

  return {
    sourcePages: basePages,
    sheetIndicesOneBased: computedSheets.map((_, i) => i + 1),
    totalAvailableItems: totalSheets,
    outputCount: totalSheets,
  };
}

export function sanitizeImageFilenamePrefix(rawPrefix: string, fallback = 'PrintStudio-Page'): string {
  const cleaned = String(rawPrefix || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\.+$/g, '')
    .trim();
  return cleaned || fallback;
}

export function buildImageExportFilenames(
  prefix: string,
  count: number,
  format: ImageExportFormat
): string[] {
  const safePrefix = sanitizeImageFilenamePrefix(prefix);
  const ext = IMAGE_FORMAT_EXTENSION[format] || 'jpg';
  const safeCount = Math.max(0, Math.floor(count));
  const padWidth = Math.max(3, String(safeCount).length);
  const out: string[] = [];
  for (let i = 1; i <= safeCount; i++) {
    out.push(`${safePrefix}-${String(i).padStart(padWidth, '0')}.${ext}`);
  }
  return out;
}

export function formatFileSizeHuman(bytes: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(bytes) ? bytes : 0));
  if (safe < 1024) return `${safe} B`;
  const kb = safe / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1).replace(/\.0$/, '')} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1).replace(/\.0$/, '')} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function estimateImageExportFileSize(params: {
  widthPx: number;
  heightPx: number;
  format: ImageExportFormat;
  qualityPercent: number;
  colorMode: ImageExportColorMode;
  fileCount: number;
}): EstimatedImageSizeSummary {
  const w = Math.max(1, Math.round(params.widthPx));
  const h = Math.max(1, Math.round(params.heightPx));
  const pixels = w * h;
  const q = clampFinite(params.qualityPercent, 10, 100, 90);
  const colorFactor =
    params.colorMode === 'bw' ? 0.42 : params.colorMode === 'grayscale' ? 0.68 : 1;

  let bytesPerImage = 0;
  let isExact = false;

  switch (params.format) {
    case 'bmp': {
      const rowStride = Math.ceil((w * 3) / 4) * 4;
      bytesPerImage = 54 + rowStride * h;
      isExact = true;
      break;
    }
    case 'tiff': {
      // UTIF.encodeImage emits uncompressed 32-bit RGBA scanlines + ~160B IFD header
      bytesPerImage = 160 + pixels * 4;
      isExact = true;
      break;
    }
    case 'png': {
      const pngRatio =
        params.colorMode === 'bw' ? 0.08 : params.colorMode === 'grayscale' ? 0.2 : 0.34;
      bytesPerImage = Math.max(4096, Math.round(pixels * pngRatio));
      break;
    }
    case 'webp': {
      const qualityCurve = 0.03 + Math.pow(q / 100, 2.15) * 0.145;
      bytesPerImage = Math.max(2048, Math.round(pixels * qualityCurve * colorFactor));
      break;
    }
    case 'jpeg':
    default: {
      const qualityCurve = 0.04 + Math.pow(q / 100, 2.2) * 0.195;
      bytesPerImage = Math.max(3072, Math.round(pixels * qualityCurve * colorFactor));
      break;
    }
  }

  const safeCount = Math.max(0, Math.floor(params.fileCount));
  const totalBytes = bytesPerImage * safeCount;
  return {
    bytesPerImage,
    totalBytes,
    formattedPerImage: formatFileSizeHuman(bytesPerImage),
    formattedTotal: formatFileSizeHuman(totalBytes),
    isExact,
  };
}

export function applyColorFilterToRgba(
  rgba: Uint8ClampedArray,
  colorMode: ImageExportColorMode
): void {
  if (colorMode === 'original') return;
  const isBw = colorMode === 'bw';
  for (let i = 0; i < rgba.length; i += 4) {
    const lum = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    const val = isBw ? (lum >= 145 ? 255 : 0) : lum;
    rgba[i] = val;
    rgba[i + 1] = val;
    rgba[i + 2] = val;
  }
}

export function encodeRgbaToBmp24(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const rowStride = Math.ceil((w * 3) / 4) * 4;
  const pixelArraySize = rowStride * h;
  const fileSize = 54 + pixelArraySize;
  const buffer = new ArrayBuffer(fileSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // BITMAPFILEHEADER (14 bytes)
  view.setUint8(0, 0x42); // 'B'
  view.setUint8(1, 0x4d); // 'M'
  view.setUint32(2, fileSize, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, 0, true);
  view.setUint32(10, 54, true);

  // BITMAPINFOHEADER (40 bytes)
  view.setUint32(14, 40, true);
  view.setInt32(18, w, true);
  view.setInt32(22, h, true); // positive = bottom-up rows
  view.setUint16(26, 1, true); // planes
  view.setUint16(28, 24, true); // 24-bit BGR
  view.setUint32(30, 0, true); // BI_RGB
  view.setUint32(34, pixelArraySize, true);
  view.setInt32(38, 2835, true); // ~72 DPI X
  view.setInt32(42, 2835, true); // ~72 DPI Y
  view.setUint32(46, 0, true);
  view.setUint32(50, 0, true);

  for (let y = 0; y < h; y++) {
    const srcRow = (h - 1 - y) * w * 4;
    const dstRow = 54 + y * rowStride;
    for (let x = 0; x < w; x++) {
      const si = srcRow + x * 4;
      const di = dstRow + x * 3;
      const alpha = rgba[si + 3] / 255;
      const r = Math.round(rgba[si] * alpha + 255 * (1 - alpha));
      const g = Math.round(rgba[si + 1] * alpha + 255 * (1 - alpha));
      const b = Math.round(rgba[si + 2] * alpha + 255 * (1 - alpha));
      bytes[di] = b;
      bytes[di + 1] = g;
      bytes[di + 2] = r;
    }
  }

  return bytes;
}

export async function encodeRgbaToTiff(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): Promise<Uint8Array> {
  const utifMod = await import('utif');
  const UTIF = (utifMod as unknown as { default?: typeof utifMod }).default ?? utifMod;
  const rgbaView = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  const tiffBuffer = UTIF.encodeImage(rgbaView, Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)));
  return new Uint8Array(tiffBuffer);
}

function defaultBrowserCanvasFactory(width: number, height: number): ImageCanvasSurface {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      return {
        canvas,
        ctx,
        width: w,
        height: h,
        getRgba: () => ctx.getImageData(0, 0, w, h).data,
        putRgba: (data) => {
          const imgData = new ImageData(new Uint8ClampedArray(data), w, h);
          ctx.putImageData(imgData, 0, 0);
        },
        encode: async (mimeType, quality01) => {
          const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
              (b) => (b ? resolve(b) : reject(new Error(`Image encoding failed for ${mimeType}`))),
              mimeType,
              quality01
            );
          });
          return new Uint8Array(await blob.arrayBuffer());
        },
        dispose: () => {
          canvas.width = 0;
          canvas.height = 0;
        },
      };
    }
  }

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      return {
        canvas,
        ctx: ctx as unknown as CanvasRenderingContext2D,
        width: w,
        height: h,
        getRgba: () => ctx.getImageData(0, 0, w, h).data,
        putRgba: (data) => {
          const imgData = new ImageData(new Uint8ClampedArray(data), w, h);
          ctx.putImageData(imgData, 0, 0);
        },
        encode: async (mimeType, quality01) => {
          const blob = await canvas.convertToBlob({
            type: mimeType,
            ...(quality01 !== undefined ? { quality: quality01 } : {}),
          });
          return new Uint8Array(await blob.arrayBuffer());
        },
        dispose: () => {
          canvas.width = 0;
          canvas.height = 0;
        },
      };
    }
  }

  throw new Error('Canvas 2D rendering surface is unavailable in this environment');
}

function buildIndividualPageLayout(baseLayout: LayoutSettings, page: PageItem): LayoutSettings {
  const { widthMm, heightMm } = getOrientedPageDimensionsMm(page);
  const isLandscape = widthMm > heightMm;
  return {
    ...baseLayout,
    paperSize: 'Custom',
    customWidthMm: Math.min(widthMm, heightMm),
    customHeightMm: Math.max(widthMm, heightMm),
    orientation: isLandscape ? 'landscape' : 'portrait',
    rows: 1,
    cols: 1,
    placementMode: 'sequential',
    duplexMode: 'none',
    marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
    horizontalGutterMm: 0,
    verticalGutterMm: 0,
    autoRotateToFit: false,
    showCellBorders: false,
    showCropMarks: false,
    booklet: baseLayout.booklet ? { ...baseLayout.booklet, enabled: false } : undefined,
    poster: baseLayout.poster ? { ...baseLayout.poster, enabled: false } : undefined,
    customCells: undefined,
  };
}

function yieldExportTurn(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function renderWorkspaceToImageFiles(params: {
  documents: SourceDocument[];
  pages: PageItem[];
  layout: LayoutSettings;
  effects: EffectsSettings;
  watermark: WatermarkSettings;
  pageNumbering: PageNumberSettings;
  overlays?: PageOverlay[];
  userName?: string;
  activePageId?: string | null;
  options: ImageExportOptions;
  canvasFactory?: ImageCanvasFactory;
  onProgress?: (percent: number, rendered: number, total: number) => void;
  shouldCancel?: () => boolean;
}): Promise<{
  files: ImageExportWriteEntry[];
  actualTotalBytes: number;
  averageBytesPerImage: number;
  resolvedDimensions: ResolvedImageTargetDimensions;
}> {
  const {
    documents,
    pages,
    layout,
    effects,
    watermark,
    pageNumbering,
    overlays = [],
    userName = 'PrintStudio',
    activePageId = null,
    options,
    canvasFactory = defaultBrowserCanvasFactory,
    onProgress,
    shouldCancel,
  } = params;

  const scopeResolution = getExportScopeResolution({
    pages,
    layout,
    activePageId,
    options,
  });

  if (scopeResolution.outputCount === 0) {
    throw new Error('هیچ صفحه‌ای برای خروجی تصویر یافت نشد');
  }

  const baseSizeMm = computeActiveSourceSizeMm({
    pages,
    layout,
    activePageId,
    sourceMode: options.sourceMode,
  });

  const baseResolvedDimensions = resolveExportTargetDimensions({
    baseWidthMm: baseSizeMm.widthMm,
    baseHeightMm: baseSizeMm.heightMm,
    options,
  });

  const pdfBuffersToRender: Array<{ pdfBytes: Uint8Array; sheetIndices: number[]; pageForSize?: PageItem }> = [];

  onProgress?.(5, 0, scopeResolution.outputCount);

  if (options.sourceMode === 'sheets') {
    const sheetContextOverrides =
      options.scope === 'selected'
        ? buildSheetScopeOverrides(pages, scopeResolution.sourcePages, layout)
        : undefined;
    const imposedPdfBytes = await exportImposedPdf({
      documents,
      pages: scopeResolution.sourcePages,
      layout,
      effects,
      watermark,
      pageNumbering,
      overlays,
      allPages: pages,
      sheetContextOverrides,
      userName,
      onProgress: (pct) => {
        onProgress?.(Math.min(45, Math.round(pct * 0.45)), 0, scopeResolution.outputCount);
      },
    });
    pdfBuffersToRender.push({
      pdfBytes: imposedPdfBytes,
      sheetIndices: scopeResolution.sheetIndicesOneBased,
    });
  } else {
    const effectiveDuplex = layout.booklet?.enabled
      ? layout.booklet.duplexMode
      : layout.poster?.enabled
        ? 'none'
        : layout.duplexMode;
    const workspaceSheets = stripTrailingEmptyDuplexSides(
      computeImpositionSheets(pages, layout),
      effectiveDuplex
    );
    const totalWorkspaceSheets = Math.max(1, workspaceSheets.length);
    const sheetContextByPageId = new Map<string, SheetScopeOverride>();
    for (const s of workspaceSheets) {
      const sheetPageIds = s.cells.flatMap((c) => (c.page ? [c.page.id] : []));
      const info: SheetScopeOverride = {
        sheetIndex: s.sideIndex,
        totalSheets: totalWorkspaceSheets,
        sheetPageIds,
      };
      for (const id of sheetPageIds) {
        if (!sheetContextByPageId.has(id)) sheetContextByPageId.set(id, info);
      }
    }
    const pageIndexById = new Map(pages.map((p, idx) => [p.id, idx + 1]));
    const totalPagesCount = scopeResolution.sourcePages.length;
    for (let i = 0; i < totalPagesCount; i++) {
      if (shouldCancel?.()) throw new Error('IMAGE_EXPORT_CANCELED');
      const targetPage = scopeResolution.sourcePages[i];
      const pageForExport = targetPage.selectedForPrint
        ? targetPage
        : { ...targetPage, selectedForPrint: true };
      const singleLayout = buildIndividualPageLayout(layout, pageForExport);
      const sheetOverride: SheetScopeOverride = sheetContextByPageId.get(targetPage.id) ?? {
        sheetIndex: pageIndexById.get(targetPage.id) ?? i + 1,
        totalSheets: Math.max(1, pages.length),
        sheetPageIds: [targetPage.id],
      };
      const singlePdf = await exportImposedPdf({
        documents,
        pages: [pageForExport],
        layout: singleLayout,
        effects,
        watermark,
        pageNumbering,
        overlays,
        allPages: pages,
        sheetContextOverrides: [sheetOverride],
        userName,
      });
      pdfBuffersToRender.push({
        pdfBytes: singlePdf,
        sheetIndices: [1],
        pageForSize: targetPage,
      });
      onProgress?.(
        Math.min(45, Math.round(((i + 1) / Math.max(1, totalPagesCount)) * 40) + 5),
        0,
        scopeResolution.outputCount
      );
    }
  }

  const filenames = buildImageExportFilenames(
    options.filenamePrefix,
    scopeResolution.outputCount,
    options.format
  );
  const pdfjsLib = await loadPdfJsLib();
  const canFetch = typeof fetch === 'function';
  const quality01 = clampFinite(options.qualityPercent / 100, 0.1, 1, 0.9);
  const mimeType = IMAGE_FORMAT_MIME[options.format];

  const files: ImageExportWriteEntry[] = [];
  let outputIndex = 0;
  let actualTotalBytes = 0;

  for (const job of pdfBuffersToRender) {
    if (shouldCancel?.()) throw new Error('IMAGE_EXPORT_CANCELED');
    const cleanBytes = sanitizePdfBytes(job.pdfBytes);
    const openDoc = async (withCmap: boolean) => {
      const task = pdfjsLib.getDocument({
        data: new Uint8Array(cleanBytes),
        password: '',
        useSystemFonts: true,
        isEvalSupported: false,
        verbosity: 0,
        stopAtErrors: false,
        ...(canFetch ? { StandardFontDataFactory: BundledStandardFontFactory as never } : {}),
        ...(canFetch && withCmap ? { CMapReaderFactory: BundledCMapReaderFactory as never } : {}),
      });
      try {
        const pdf = await task.promise;
        return { task, pdf };
      } catch (err) {
        await task.destroy().catch(() => undefined);
        throw err;
      }
    };

    let opened;
    try {
      opened = await openDoc(true);
    } catch {
      opened = await openDoc(false);
    }

    const { task, pdf } = opened;
    try {
      for (const sheetNo of job.sheetIndices) {
        if (shouldCancel?.()) throw new Error('IMAGE_EXPORT_CANCELED');
        if (sheetNo < 1 || sheetNo > pdf.numPages) continue;

        const pdfPage = await pdf.getPage(sheetNo);
        try {
          const perPageDims =
            options.sourceMode === 'pages' && job.pageForSize && options.sizeMode === 'by-dpi'
              ? resolveExportTargetDimensions({
                  baseWidthMm: getOrientedPageDimensionsMm(job.pageForSize).widthMm,
                  baseHeightMm: getOrientedPageDimensionsMm(job.pageForSize).heightMm,
                  options,
                })
              : baseResolvedDimensions;

          const targetW = perPageDims.pixelWidth;
          const targetH = perPageDims.pixelHeight;

          const rawViewport = pdfPage.getViewport({ scale: 1 });
          const safeBase = clampPdfPageSizePt(rawViewport.width, rawViewport.height);
          const scaleX = targetW / Math.max(1, safeBase.widthPt);
          const scaleY = targetH / Math.max(1, safeBase.heightPt);

          let renderedSurface: ImageCanvasSurface;
          const aspectDiff = Math.abs(scaleX - scaleY) / Math.max(scaleX, scaleY);

          if (aspectDiff < 0.004) {
            // Matching aspect ratio: render directly onto exact target canvas
            const viewport = pdfPage.getViewport({ scale: Math.min(scaleX, scaleY) });
            renderedSurface = canvasFactory(targetW, targetH);
            renderedSurface.ctx.fillStyle = '#ffffff';
            renderedSurface.ctx.fillRect(0, 0, targetW, targetH);
            renderedSurface.ctx.imageSmoothingEnabled = options.highQuality;
            renderedSurface.ctx.imageSmoothingQuality = options.highQuality ? 'high' : 'low';
            await pdfPage.render({
              canvasContext: renderedSurface.ctx,
              viewport,
            }).promise;
          } else {
            // Explicit unlocked aspect ratio / custom dimensions: render at matched resolution then resample to exact pixels
            const renderScale = Math.max(scaleX, scaleY);
            const viewport = pdfPage.getViewport({ scale: renderScale });
            const srcW = Math.max(1, Math.round(viewport.width));
            const srcH = Math.max(1, Math.round(viewport.height));
            const tempSurface = canvasFactory(srcW, srcH);
            try {
              tempSurface.ctx.fillStyle = '#ffffff';
              tempSurface.ctx.fillRect(0, 0, srcW, srcH);
              await pdfPage.render({
                canvasContext: tempSurface.ctx,
                viewport,
              }).promise;
              renderedSurface = canvasFactory(targetW, targetH);
              renderedSurface.ctx.fillStyle = '#ffffff';
              renderedSurface.ctx.fillRect(0, 0, targetW, targetH);
              renderedSurface.ctx.imageSmoothingEnabled = options.highQuality;
              renderedSurface.ctx.imageSmoothingQuality = options.highQuality ? 'high' : 'low';
              renderedSurface.ctx.drawImage(
                tempSurface.canvas as CanvasImageSource,
                0,
                0,
                srcW,
                srcH,
                0,
                0,
                targetW,
                targetH
              );
            } finally {
              tempSurface.dispose?.();
            }
          }

          try {
            if (options.colorMode !== 'original') {
              const rgba = renderedSurface.getRgba();
              applyColorFilterToRgba(rgba, options.colorMode);
              renderedSurface.putRgba(rgba);
            }

            let outBytes: Uint8Array;
            if (options.format === 'bmp') {
              outBytes = encodeRgbaToBmp24(renderedSurface.getRgba(), targetW, targetH);
            } else if (options.format === 'tiff') {
              outBytes = await encodeRgbaToTiff(renderedSurface.getRgba(), targetW, targetH);
            } else if (options.format === 'png') {
              outBytes = await renderedSurface.encode(mimeType);
            } else {
              outBytes = await renderedSurface.encode(mimeType, quality01);
            }

            const fileName = filenames[outputIndex] || `image-${outputIndex + 1}.${IMAGE_FORMAT_EXTENSION[options.format]}`;
            files.push({ fileName, bytes: outBytes });
            actualTotalBytes += outBytes.byteLength;
            outputIndex += 1;

            const pct = Math.min(
              99,
              45 + Math.round((outputIndex / Math.max(1, scopeResolution.outputCount)) * 54)
            );
            onProgress?.(pct, outputIndex, scopeResolution.outputCount);
          } finally {
            renderedSurface.dispose?.();
          }
        } finally {
          pdfPage.cleanup();
        }
        await yieldExportTurn();
      }
    } finally {
      await task.destroy().catch(() => undefined);
    }
  }

  onProgress?.(100, files.length, scopeResolution.outputCount);
  return {
    files,
    actualTotalBytes,
    averageBytesPerImage: files.length > 0 ? Math.round(actualTotalBytes / files.length) : 0,
    resolvedDimensions: baseResolvedDimensions,
  };
}
