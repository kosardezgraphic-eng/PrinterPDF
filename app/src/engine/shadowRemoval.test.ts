// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { PageItem, SourceDocument } from '@shared/models';
import {
  analyzePageIllumination,
  balanceDocumentIlluminationRgba,
  DEFAULT_SHADOW_BALANCE,
} from './shadowRemoval';
import {
  applyEffectsToRgbaBuffer,
  resolvePageEffects,
  resolvePageShadowBalance,
} from './effectsPipeline';
import { exportImposedPdf } from './pdfService';
import { mergeEditedPagesToSingleImage } from './imageMerge';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT, useAppStore } from '../store/useAppStore';
import { getDefaultPageNumberSettings, getDefaultWatermarkSettings } from './watermarkEngine';

function createShadowedDocumentRgba(width = 160, height = 120): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      // Smooth mobile-camera shadow gradient: dark blue-gray shadow on left (x -> 0), bright warm light on right (x -> width)
      const t = x / Math.max(1, width - 1);
      const smoothRamp = 1 / (1 + Math.exp(-(t - 0.45) * 9));
      const bgR = Math.round(72 + smoothRamp * 172);
      const bgG = Math.round(78 + smoothRamp * 165);
      const bgB = Math.round(92 + smoothRamp * 146);

      // Horizontal dark text bars in both shadowed region (left) and bright region (right)
      const isLeftText = x >= 16 && x <= 56 && ((y >= 24 && y <= 29) || (y >= 52 && y <= 57));
      const isRightText = x >= 104 && x <= 144 && ((y >= 24 && y <= 29) || (y >= 52 && y <= 57));
      // Vivid red stamp in bottom right
      const dx = x - 122;
      const dy = y - 92;
      const isRedStamp = dx * dx + dy * dy <= 10 * 10;

      if (isLeftText || isRightText) {
        // Ink darkens local paper proportionally (ambient scatter keeps shadow ink around ~28-35)
        rgba[idx] = Math.round(bgR * 0.25);
        rgba[idx + 1] = Math.round(bgG * 0.25);
        rgba[idx + 2] = Math.round(bgB * 0.25);
      } else if (isRedStamp) {
        rgba[idx] = 205;
        rgba[idx + 1] = 32;
        rgba[idx + 2] = 36;
      } else {
        rgba[idx] = bgR;
        rgba[idx + 1] = bgG;
        rgba[idx + 2] = bgB;
      }
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

function sampleLum(rgba: Uint8ClampedArray, width: number, x: number, y: number): number {
  const i = (y * width + x) * 4;
  return 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
}

function encodeRgbaToPngBytes(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(rgba);
  ctx.putImageData(imgData, 0, 0);
  return new Uint8Array(canvas.toBuffer('image/png'));
}

describe('Shadow removal and spatial illumination balancing', () => {
  it('detects uneven lighting and balances shadowed paper while keeping ink dark and stamps colorful', () => {
    const w = 160;
    const h = 120;
    const raw = createShadowedDocumentRgba(w, h);

    // Raw shadowed vs bright paper gap is large (> 140 luminance levels)
    const rawShadowPaper = sampleLum(raw, w, 20, 40);
    const rawBrightPaper = sampleLum(raw, w, 138, 40);
    expect(rawShadowPaper).toBeLessThan(95);
    expect(rawBrightPaper).toBeGreaterThan(225);
    expect(rawBrightPaper - rawShadowPaper).toBeGreaterThan(135);

    const analysis = analyzePageIllumination(raw, w, h);
    expect(analysis.hasUnevenLighting).toBe(true);
    expect(analysis.shadowSeverity).toBeGreaterThan(0.5);
    expect(analysis.recommended.enabled).toBe(true);
    expect(analysis.recommended.auto).toBe(true);
    expect(analysis.recommended.strength).toBeGreaterThanOrEqual(65);

    const balanced = balanceDocumentIlluminationRgba(raw, w, h, analysis.recommended);
    const balShadowPaper = sampleLum(balanced, w, 20, 40);
    const balBrightPaper = sampleLum(balanced, w, 138, 40);
    const balShadowText = sampleLum(balanced, w, 36, 26);
    const balBrightText = sampleLum(balanced, w, 124, 26);

    // Shadowed background lifts close to bright paper background
    expect(balShadowPaper).toBeGreaterThan(200);
    expect(balBrightPaper).toBeGreaterThan(220);
    expect(Math.abs(balBrightPaper - balShadowPaper)).toBeLessThan(35);

    // Ink stays crisp and readable on BOTH shadowed and bright halves
    expect(balShadowPaper - balShadowText).toBeGreaterThan(115);
    expect(balBrightPaper - balBrightText).toBeGreaterThan(130);

    // Red stamp keeps vivid red hue instead of washing out to gray
    const stampIdx = (92 * w + 122) * 4;
    expect(balanced[stampIdx]).toBeGreaterThan(balanced[stampIdx + 1] + 55);
    expect(balanced[stampIdx]).toBeGreaterThan(balanced[stampIdx + 2] + 55);
  });

  it('respects editable strength, whitePoint, and textClarity parameters', () => {
    const w = 160;
    const h = 120;
    const raw = createShadowedDocumentRgba(w, h);

    const mild = balanceDocumentIlluminationRgba(raw, w, h, {
      enabled: true,
      strength: 30,
      radius: 14,
      whitePoint: 50,
      textClarity: 10,
    });
    const strong = balanceDocumentIlluminationRgba(raw, w, h, {
      enabled: true,
      strength: 95,
      radius: 14,
      whitePoint: 95,
      textClarity: 60,
    });

    const mildShadowPaper = sampleLum(mild, w, 20, 40);
    const strongShadowPaper = sampleLum(strong, w, 20, 40);
    expect(strongShadowPaper).toBeGreaterThan(mildShadowPaper);
    expect(strongShadowPaper).toBeGreaterThan(225);
  });

  it('integrates with resolvePageEffects, applyEffectsToRgbaBuffer, and per-page overrides', () => {
    const w = 160;
    const h = 120;
    const raw = createShadowedDocumentRgba(w, h);

    const page: PageItem = {
      id: 'p1',
      documentId: 'doc1',
      documentName: 'scan.png',
      sourcePageNumber: 1,
      widthMm: 160,
      heightMm: 120,
      rotation: 0,
      selectedForPrint: true,
      isHighlighted: true,
      isBlankPage: false,
      colorProfile: 'color',
      inkCoveragePercent: 25,
    };

    expect(resolvePageEffects(page, DEFAULT_EFFECTS).hasPixelEffects).toBe(false);

    const withGlobalShadow = {
      ...DEFAULT_EFFECTS,
      enabled: true,
      shadowBalance: { ...DEFAULT_SHADOW_BALANCE, enabled: true, strength: 85 },
    };
    const resolved = resolvePageEffects(page, withGlobalShadow);
    expect(resolved.hasPixelEffects).toBe(true);
    expect(resolved.shadowBalance.enabled).toBe(true);

    const out = applyEffectsToRgbaBuffer(raw, withGlobalShadow, page.overrides, true, w, h);
    expect(sampleLum(out, w, 20, 40)).toBeGreaterThan(195);

    // Per-page override disables shadow removal on a single clean page while keeping global active elsewhere
    const overriddenPage: PageItem = {
      ...page,
      overrides: { shadowBalance: { enabled: false } },
    };
    expect(resolvePageShadowBalance(overriddenPage, withGlobalShadow).enabled).toBe(false);
    const untouched = applyEffectsToRgbaBuffer(
      raw,
      withGlobalShadow,
      overriddenPage.overrides,
      true,
      w,
      h
    );
    expect(sampleLum(untouched, w, 20, 40)).toBeLessThan(95);
  });

  it('bakes balanced illumination into exported PDFs and merged images', async () => {
    const w = 120;
    const h = 90;
    const raw = createShadowedDocumentRgba(w, h);
    const pngBytes = encodeRgbaToPngBytes(raw, w, h);
    const doc: SourceDocument = {
      id: 'img-scan',
      name: 'phone-scan.png',
      filePath: 'phone-scan.png',
      fileSize: pngBytes.byteLength,
      fileType: 'image',
      mimeType: 'image/png',
      pageCount: 1,
      createdAt: '',
      rawBytes: pngBytes,
    };
    const page: PageItem = {
      id: 'p-scan',
      documentId: 'img-scan',
      documentName: 'phone-scan.png',
      sourcePageNumber: 1,
      widthMm: 120,
      heightMm: 90,
      rotation: 0,
      selectedForPrint: true,
      isHighlighted: true,
      isBlankPage: false,
      colorProfile: 'color',
      inkCoveragePercent: 20,
    };
    const effects = {
      ...DEFAULT_EFFECTS,
      enabled: true,
      shadowBalance: {
        ...DEFAULT_SHADOW_BALANCE,
        enabled: true,
        strength: 85,
        whitePoint: 80,
      },
    };

    // Export PDF path succeeds cleanly with rasterized balanced scan
    const prevOffscreen = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
    const prevCreateBitmap = (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
    (globalThis as { OffscreenCanvas: unknown }).OffscreenCanvas = class {
      private canvas;
      constructor(width: number, height: number) {
        this.canvas = createCanvas(width, height);
      }
      get width() { return this.canvas.width; }
      set width(v: number) { this.canvas.width = v; }
      get height() { return this.canvas.height; }
      set height(v: number) { this.canvas.height = v; }
      getContext() { return this.canvas.getContext('2d'); }
      async convertToBlob() {
        return new Blob([new Uint8Array(await this.canvas.encode('png'))], { type: 'image/png' });
      }
    };
    (globalThis as { createImageBitmap: unknown }).createImageBitmap = async (blob: Blob) => {
      const ab = await blob.arrayBuffer();
      const img = await loadImage(Buffer.from(ab));
      return Object.assign(img, { close: () => undefined });
    };
    try {
      const pdfBytes = await exportImposedPdf({
        pages: [page],
        documents: [doc],
        layout: {
          ...DEFAULT_LAYOUT,
          rows: 1,
          cols: 1,
          paperSize: 'Custom',
          customWidthMm: 120,
          customHeightMm: 90,
          marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
        },
        effects,
        watermark: getDefaultWatermarkSettings(),
        pageNumbering: getDefaultPageNumberSettings(),
        overlays: [],
        userName: 'Tester',
      });
      expect(pdfBytes.byteLength).toBeGreaterThan(500);
    } finally {
      (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = prevOffscreen;
      (globalThis as { createImageBitmap?: unknown }).createImageBitmap = prevCreateBitmap;
    }

    // Image merge path bakes balanced illumination directly into the merged PNG
    const merged = await mergeEditedPagesToSingleImage({
      pages: [page, { ...page, id: 'p-scan-2' }],
      allPages: [page, { ...page, id: 'p-scan-2' }],
      documents: [doc],
      effects,
      overlays: [],
      direction: 'horizontal',
      effectsMode: 'bake-all',
    });
    const decodedMerged = await loadImage(Buffer.from(merged.pngBytes));
    const canvas = createCanvas(decodedMerged.width, decodedMerged.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(decodedMerged, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    // Leftmost tile's originally dark shadow background (~x=15, y=35) is now bright & balanced
    expect(sampleLum(data, canvas.width, 15, 35)).toBeGreaterThan(190);
  });
});

describe('Store auto-balance & editing actions', () => {
  beforeEach(() => {
    const w = 120;
    const h = 90;
    const raw = createShadowedDocumentRgba(w, h);
    const pngBytes = encodeRgbaToPngBytes(raw, w, h);
    useAppStore.setState({
      documents: [
        {
          id: 'doc-scan',
          name: 'scan.png',
          filePath: 'scan.png',
          fileSize: pngBytes.byteLength,
          fileType: 'image',
          mimeType: 'image/png',
          pageCount: 1,
          createdAt: '',
          rawBytes: pngBytes,
        },
      ],
      pages: [
        {
          id: 'p1',
          documentId: 'doc-scan',
          documentName: 'scan.png',
          sourcePageNumber: 1,
          widthMm: 120,
          heightMm: 90,
          rotation: 0,
          selectedForPrint: true,
          isHighlighted: true,
          isBlankPage: false,
          colorProfile: 'color',
          inkCoveragePercent: 20,
        },
      ],
      effects: { ...DEFAULT_EFFECTS, shadowBalance: { ...DEFAULT_SHADOW_BALANCE } },
      activePageId: 'p1',
      toasts: [],
    });
  });

  it('autoBalanceShadowLighting analyzes page lighting, updates store with undo/redo, and supports manual edits', async () => {
    await useAppStore.getState().autoBalanceShadowLighting();

    const afterAuto = useAppStore.getState();
    expect(afterAuto.effects.shadowBalance?.enabled).toBe(true);
    expect(afterAuto.effects.shadowBalance?.auto).toBe(true);
    expect(afterAuto.effects.shadowBalance?.strength).toBeGreaterThanOrEqual(65);
    expect(afterAuto.canUndo).toBe(true);
    expect(afterAuto.toasts.length).toBeGreaterThan(0);

    // User manually tweaks parameters
    useAppStore.getState().updateShadowBalance({ auto: false, strength: 60, whitePoint: 90 }, true);
    expect(useAppStore.getState().effects.shadowBalance?.auto).toBe(false);
    expect(useAppStore.getState().effects.shadowBalance?.strength).toBe(60);
    expect(useAppStore.getState().effects.shadowBalance?.whitePoint).toBe(90);

    // Per-page customization & clearing
    useAppStore.getState().setPageShadowBalance('p1', { strength: 92 }, true);
    expect(useAppStore.getState().pages[0].overrides?.shadowBalance?.strength).toBe(92);

    useAppStore.getState().setPageShadowBalance('p1', null, true);
    expect(useAppStore.getState().pages[0].overrides?.shadowBalance).toBeUndefined();

    // Undo restores previous state step by step
    useAppStore.getState().undo();
    expect(useAppStore.getState().pages[0].overrides?.shadowBalance?.strength).toBe(92);

    useAppStore.getState().resetEffects();
    expect(useAppStore.getState().effects.shadowBalance?.enabled).toBe(false);
  });
});
