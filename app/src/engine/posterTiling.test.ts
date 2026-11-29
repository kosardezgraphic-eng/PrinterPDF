import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, Path2D } from '@napi-rs/canvas';
import { PDFDocument, rgb } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { LayoutSettings, PageItem, SourceDocument } from '@shared/models';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT } from '../store/useAppStore';
import { computeImpositionSheets } from './layoutEngine';
import {
  computePosterImpositionSheets,
  computePosterMasterSheets,
  computePosterPagePlan,
  DEFAULT_POSTER_SETTINGS,
  posterOccurrenceKey,
} from './posterTiling';
import { exportImposedPdf } from './pdfService';
import { getDefaultPageNumberSettings, getDefaultWatermarkSettings } from './watermarkEngine';

const MM_TO_PT = 72 / 25.4;

function makePage(overrides: Partial<PageItem> = {}): PageItem {
  return {
    id: 'poster-p1',
    documentId: 'poster-doc1',
    documentName: 'big-plan.pdf',
    sourcePageNumber: 1,
    widthMm: 210,
    heightMm: 297,
    rotation: 0,
    selectedForPrint: true,
    isHighlighted: true,
    isBlankPage: false,
    colorProfile: 'color',
    inkCoveragePercent: 25,
    ...overrides,
  };
}

class NodeTestCanvasFactory {
  create(width: number, height: number) {
    const canvas = createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
    return { canvas, context: canvas.getContext('2d') };
  }
  reset(pair: { canvas: ReturnType<typeof createCanvas> }, width: number, height: number) {
    pair.canvas.width = Math.max(1, Math.ceil(width));
    pair.canvas.height = Math.max(1, Math.ceil(height));
  }
  destroy(pair: { canvas: unknown; context: unknown }) {
    pair.canvas = null;
    pair.context = null;
  }
}

class NodeStandardFontDataFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const filePath = path.resolve(process.cwd(), 'node_modules/pdfjs-dist/standard_fonts', filename);
    return new Uint8Array(await fs.promises.readFile(filePath));
  }
}

async function renderPdfPage(bytes: Uint8Array, pageNum: number) {
  (globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = await import(
    'pdfjs-dist/legacy/build/pdf.worker.mjs'
  );
  const prevPath2D = globalThis.Path2D;
  globalThis.Path2D = Path2D as unknown as typeof globalThis.Path2D;
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    StandardFontDataFactory: NodeStandardFontDataFactory as never,
    CanvasFactory: NodeTestCanvasFactory as never,
  });
  try {
    const pdf = await task.promise;
    const pdfPage = await pdf.getPage(pageNum);
    const viewport = pdfPage.getViewport({ scale: 1 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    await pdfPage.render({
      canvasContext: ctx as unknown as CanvasRenderingContext2D,
      viewport,
    }).promise;
    return {
      pageCount: pdf.numPages,
      widthPt: viewport.width,
      heightPt: viewport.height,
      image: ctx.getImageData(0, 0, canvas.width, canvas.height),
    };
  } finally {
    globalThis.Path2D = prevPath2D;
    await task.destroy();
  }
}

function rgbAt(image: { data: Uint8ClampedArray; width: number }, x: number, y: number) {
  const ix = Math.max(0, Math.min(image.width - 1, Math.round(x)));
  const iy = Math.max(0, Math.min(Math.floor(image.data.length / 4 / image.width) - 1, Math.round(y)));
  const off = (iy * image.width + ix) * 4;
  return [image.data[off], image.data[off + 1], image.data[off + 2]];
}

describe('posterTiling engine', () => {
  it('computes A1 poster on A4 sheets cleanly with borderless and margined setups', () => {
    const page = makePage({ widthMm: 210, heightMm: 297 });

    const borderlessLayout: LayoutSettings = {
      ...DEFAULT_LAYOUT,
      paperSize: 'A4',
      orientation: 'portrait',
      marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
      poster: {
        ...DEFAULT_POSTER_SETTINGS,
        enabled: true,
        sizingMode: 'paper',
        targetPaperSize: 'A1',
        targetOrientation: 'portrait',
        overlapMm: 10,
      },
    };
    const borderlessPlan = computePosterPagePlan(page, borderlessLayout);
    // A1 (594x841) across A4 (210x297, step 200x287): 1 + ceil((594-210)/200)=3 cols, 1 + ceil((841-297)/287)=3 rows
    expect(borderlessPlan.cols).toBe(3);
    expect(borderlessPlan.rows).toBe(3);
    expect(borderlessPlan.totalTiles).toBe(9);
    // A4 (210x297) scaled proportionally to fit A1 (594x841): 594 / 210 * 297 = 840.0857 mm
    expect(borderlessPlan.assembledWidthMm).toBeCloseTo(594, 3);
    expect(borderlessPlan.assembledHeightMm).toBeCloseTo(297 * (594 / 210), 3);

    const marginedLayout: LayoutSettings = {
      ...borderlessLayout,
      marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
    };
    const marginedPlan = computePosterPagePlan(page, marginedLayout);
    // Printable A4 is 190x277, step 180x267 -> 4 cols x 4 rows = 16 tiles
    expect(marginedPlan.cols).toBe(4);
    expect(marginedPlan.rows).toBe(4);
    expect(marginedPlan.totalTiles).toBe(16);
  });

  it('supports grid mode (rows x cols) and scale % mode accurately', () => {
    const page = makePage({ widthMm: 200, heightMm: 100 });

    const gridLayout: LayoutSettings = {
      ...DEFAULT_LAYOUT,
      paperSize: 'A4',
      orientation: 'portrait',
      marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
      poster: {
        ...DEFAULT_POSTER_SETTINGS,
        enabled: true,
        sizingMode: 'grid',
        rows: 2,
        cols: 3,
        overlapMm: 10,
      },
    };
    const gridPlan = computePosterPagePlan(page, gridLayout);
    expect(gridPlan.rows).toBe(2);
    expect(gridPlan.cols).toBe(3);
    expect(gridPlan.totalTiles).toBe(6);
    expect(gridPlan.assembledWidthMm / gridPlan.assembledHeightMm).toBeCloseTo(2, 4);

    const scaleLayout: LayoutSettings = {
      ...gridLayout,
      poster: {
        ...DEFAULT_POSTER_SETTINGS,
        enabled: true,
        sizingMode: 'scale',
        scalePercent: 300,
        overlapMm: 10,
      },
    };
    const scalePlan = computePosterPagePlan(page, scaleLayout);
    expect(scalePlan.assembledWidthMm).toBeCloseTo(600, 3);
    expect(scalePlan.assembledHeightMm).toBeCloseTo(300, 3);
    // Printable 190x277, step 180x267 -> width 600 needs 4 cols, height 300 needs 2 rows
    expect(scalePlan.cols).toBe(4);
    expect(scalePlan.rows).toBe(2);
  });

  it('maintains exact seam continuity and overlap parity across adjacent tiles', () => {
    const page = makePage({ widthMm: 210, heightMm: 297 });
    const layout: LayoutSettings = {
      ...DEFAULT_LAYOUT,
      paperSize: 'A4',
      orientation: 'portrait',
      marginsMm: { top: 8, right: 8, bottom: 8, left: 8 },
      poster: {
        ...DEFAULT_POSTER_SETTINGS,
        enabled: true,
        sizingMode: 'grid',
        rows: 2,
        cols: 3,
        overlapMm: 12,
      },
    };

    const sheets = computeImpositionSheets([page], layout);
    expect(sheets).toHaveLength(6);

    const cellAt = (row: number, col: number) =>
      sheets.find(
        (s) => s.cells[0]?.posterTile?.row === row && s.cells[0]?.posterTile?.col === col
      )!.cells[0];

    const c11 = cellAt(1, 1);
    const c12 = cellAt(1, 2);
    const c21 = cellAt(2, 1);

    const printableW = c11.clipBoxMm!.width;
    const printableH = c11.clipBoxMm!.height;
    const stepX = printableW - 12;
    const stepY = printableH - 12;

    // A point inside the right overlap strip of tile (1, 1) at printable offset `printableW - 6`
    // must correspond to printable offset `6` (= 12 - 6) on tile (1, 2)
    const posterXOnC11 = (c11.clipBoxMm!.x + printableW - 6) - c11.contentXMm;
    const posterXOnC12 = (c12.clipBoxMm!.x + 6) - c12.contentXMm;
    expect(posterXOnC11).toBeCloseTo(posterXOnC12, 5);
    expect(c11.contentXMm - c12.contentXMm).toBeCloseTo(stepX, 5);

    // Same vertical continuity between tile (1, 1) bottom overlap strip and tile (2, 1) top strip
    const posterYOnC11 = (c11.clipBoxMm!.y + printableH - 5) - c11.contentYMm;
    const posterYOnC21 = (c21.clipBoxMm!.y + 7) - c21.contentYMm;
    expect(posterYOnC11).toBeCloseTo(posterYOnC21, 5);
    expect(c11.contentYMm - c21.contentYMm).toBeCloseTo(stepY, 5);

    // Check overlap edge flags
    expect(c11.posterTile?.overlapEdgesMm).toEqual({ top: 0, right: 12, bottom: 12, left: 0 });
    expect(c12.posterTile?.overlapEdgesMm).toEqual({ top: 0, right: 12, bottom: 12, left: 12 });
    expect(cellAt(2, 3).posterTile?.overlapEdgesMm).toEqual({ top: 12, right: 0, bottom: 0, left: 12 });
  });

  it('uses cropped and 90-degree rotated source dimensions in poster calculations', () => {
    const croppedRotated = makePage({
      widthMm: 200,
      heightMm: 400,
      rotation: 90,
      overrides: {
        cropBoxMm: { left: 20, right: 30, top: 50, bottom: 50 },
      },
    });
    // Cropped unrotated: width = 150, height = 300; rotated 90° => sourceW = 300, sourceH = 150
    const plan = computePosterPagePlan(croppedRotated, {
      ...DEFAULT_LAYOUT,
      poster: { ...DEFAULT_POSTER_SETTINGS, enabled: true, sizingMode: 'scale', scalePercent: 200 },
    });
    expect(plan.sourceWidthMm).toBeCloseTo(300, 3);
    expect(plan.sourceHeightMm).toBeCloseTo(150, 3);
    expect(plan.assembledWidthMm).toBeCloseTo(600, 3);
    expect(plan.assembledHeightMm).toBeCloseTo(300, 3);
  });

  it('exports multi-sheet clipped poster PDF tiles with distinct puzzle quadrants and overlap parity', async () => {
    // Source PDF: 200x200pt square with 4 bright solid quadrants:
    // Top-left: Red, Top-right: Blue, Bottom-left: Yellow, Bottom-right: Green
    const srcPdf = await PDFDocument.create();
    const srcPage = srcPdf.addPage([200, 200]);
    srcPage.drawRectangle({ x: 0, y: 100, width: 100, height: 100, color: rgb(1, 0, 0) }); // TL red
    srcPage.drawRectangle({ x: 100, y: 100, width: 100, height: 100, color: rgb(0, 0, 1) }); // TR blue
    srcPage.drawRectangle({ x: 0, y: 0, width: 100, height: 100, color: rgb(1, 1, 0) }); // BL yellow
    srcPage.drawRectangle({ x: 100, y: 0, width: 100, height: 100, color: rgb(0, 0.8, 0) }); // BR green

    const doc: SourceDocument = {
      id: 'poster-src',
      name: 'quad.pdf',
      filePath: '',
      fileSize: 1024,
      fileType: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 1,
      createdAt: '2026-01-01T00:00:00Z',
      rawBytes: await srcPdf.save(),
    };
    const page = makePage({
      id: 'quad-p1',
      documentId: 'poster-src',
      widthMm: 200,
      heightMm: 200,
    });

    const layout: LayoutSettings = {
      ...DEFAULT_LAYOUT,
      paperSize: 'A4',
      orientation: 'portrait',
      marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
      duplexMode: 'long-edge', // poster mode must automatically disable duplex
      poster: {
        ...DEFAULT_POSTER_SETTINGS,
        enabled: true,
        sizingMode: 'grid',
        rows: 2,
        cols: 2,
        overlapMm: 10,
        showCutMarks: true,
        showTileLabels: true,
      },
    };

    const sheets = computePosterImpositionSheets([page], layout);
    expect(sheets).toHaveLength(4);

    const outBytes = await exportImposedPdf({
      documents: [doc],
      pages: [page],
      layout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      userName: 'poster-test',
    });

    const tile1 = await renderPdfPage(outBytes, 1); // R1-C1 (top-left: Red)
    const tile2 = await renderPdfPage(outBytes, 2); // R1-C2 (top-right: Blue)
    const tile3 = await renderPdfPage(outBytes, 3); // R2-C1 (bottom-left: Yellow)
    const tile4 = await renderPdfPage(outBytes, 4); // R2-C2 (bottom-right: Green)

    expect(tile1.pageCount).toBe(4);
    expect(tile1.widthPt).toBeCloseTo(210 * MM_TO_PT, 0);
    expect(tile1.heightPt).toBeCloseTo(297 * MM_TO_PT, 0);

    // Center of printable area on each tile
    const cx = tile1.image.width / 2;
    const cy = tile1.image.height / 2;

    const p1 = rgbAt(tile1.image, cx, cy); // Red
    expect(p1[0]).toBeGreaterThan(220);
    expect(p1[1]).toBeLessThan(30);
    expect(p1[2]).toBeLessThan(30);

    const p2 = rgbAt(tile2.image, cx, cy); // Blue
    expect(p2[2]).toBeGreaterThan(220);
    expect(p2[0]).toBeLessThan(30);

    const p3 = rgbAt(tile3.image, cx, cy); // Yellow
    expect(p3[0]).toBeGreaterThan(220);
    expect(p3[1]).toBeGreaterThan(220);
    expect(p3[2]).toBeLessThan(30);

    const p4 = rgbAt(tile4.image, cx, cy); // Green
    expect(p4[1]).toBeGreaterThan(170);
    expect(p4[0]).toBeLessThan(30);
    expect(p4[2]).toBeLessThan(30);

    // Outside printable margin on tile1 (e.g. left 4mm = white paper outside clipBox)
    const outsideMarginPx = Math.round(4 * MM_TO_PT);
    const marginPixel = rgbAt(tile1.image, outsideMarginPx, cy);
    expect(marginPixel[0]).toBeGreaterThan(240);
    expect(marginPixel[1]).toBeGreaterThan(240);
    expect(marginPixel[2]).toBeGreaterThan(240);

    // Overlap seam continuity in pixels:
    // Source 200x200 scales into 370x370mm (seam at poster X=185mm = sheet1 X 195mm, sheet2 X 15mm)
    // Sheet1 printable right edge is at 200mm (overlap strip 190..200mm): 192mm is Red, 198mm is Blue.
    // Sheet2 printable left edge is at 10mm (overlap strip 10..20mm): 12mm is Red, 18mm is Blue.
    const s1Red = rgbAt(tile1.image, Math.round(192 * MM_TO_PT), cy);
    const s1Blue = rgbAt(tile1.image, Math.round(198 * MM_TO_PT), cy);
    const s2Red = rgbAt(tile2.image, Math.round(12 * MM_TO_PT), cy);
    const s2Blue = rgbAt(tile2.image, Math.round(18 * MM_TO_PT), cy);
    expect(s1Red[0]).toBeGreaterThan(200);
    expect(s1Red[2]).toBeLessThan(40);
    expect(s1Blue[2]).toBeGreaterThan(200);
    expect(s1Blue[0]).toBeLessThan(40);
    expect(s2Red[0]).toBeGreaterThan(200);
    expect(s2Red[2]).toBeLessThan(40);
    expect(s2Blue[2]).toBeGreaterThan(200);
    expect(s2Blue[0]).toBeLessThan(40);
  });

  it('generates unified Master Poster sheet matching puzzle grid dimensions and shared occurrenceKey', () => {
    const page = makePage({ id: 'master-p1', widthMm: 210, heightMm: 297 });
    const layout: LayoutSettings = {
      ...DEFAULT_LAYOUT,
      paperSize: 'A4',
      orientation: 'portrait',
      marginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      poster: {
        ...DEFAULT_POSTER_SETTINGS,
        enabled: true,
        sizingMode: 'grid',
        rows: 2,
        cols: 3,
        overlapMm: 10,
      },
    };

    const plan = computePosterPagePlan(page, layout);
    const masterSheets = computePosterMasterSheets([page], layout);
    const tileSheets = computePosterImpositionSheets([page], layout);

    expect(masterSheets).toHaveLength(1);
    const master = masterSheets[0];
    expect(master.widthMm).toBeCloseTo(plan.gridWidthMm, 4);
    expect(master.heightMm).toBeCloseTo(plan.gridHeightMm, 4);
    expect(master.marginsMm).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(master.cells).toHaveLength(1);

    const masterCell = master.cells[0];
    expect(masterCell.allowOverflow).toBe(true);
    expect(masterCell.occurrenceKey).toBe(posterOccurrenceKey(page.id));
    expect(masterCell.posterMaster?.rows).toBe(2);
    expect(masterCell.posterMaster?.cols).toBe(3);
    expect(masterCell.posterMaster?.overlapMm).toBe(10);
    expect(tileSheets.every((s) => s.cells[0]?.occurrenceKey === masterCell.occurrenceKey)).toBe(true);
  });

  it('propagates Master Poster Canvas move, resize, and rotation transforms identically to exported PDF tiles', async () => {
    // 200x200pt Red top-left / Blue top-right / Yellow bottom-left / Green bottom-right
    const srcPdf = await PDFDocument.create();
    const srcPage = srcPdf.addPage([200, 200]);
    srcPage.drawRectangle({ x: 0, y: 100, width: 100, height: 100, color: rgb(1, 0, 0) }); // TL red
    srcPage.drawRectangle({ x: 100, y: 100, width: 100, height: 100, color: rgb(0, 0, 1) }); // TR blue
    srcPage.drawRectangle({ x: 0, y: 0, width: 100, height: 100, color: rgb(1, 1, 0) }); // BL yellow
    srcPage.drawRectangle({ x: 100, y: 0, width: 100, height: 100, color: rgb(0, 0.8, 0) }); // BR green

    const doc: SourceDocument = {
      id: 'moved-poster-src',
      name: 'moved-quad.pdf',
      filePath: '',
      fileSize: 1024,
      fileType: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 1,
      createdAt: '2026-01-01T00:00:00Z',
      rawBytes: await srcPdf.save(),
    };
    const page = makePage({
      id: 'moved-quad-p1',
      documentId: 'moved-poster-src',
      widthMm: 200,
      heightMm: 200,
    });
    const occKey = posterOccurrenceKey(page.id);

    // Move artwork strongly right (+0.25 of gridWidth) and shrink to 50% size on the 2x2 poster sheet
    const movedLayout: LayoutSettings = {
      ...DEFAULT_LAYOUT,
      paperSize: 'A4',
      orientation: 'portrait',
      marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
      poster: {
        ...DEFAULT_POSTER_SETTINGS,
        enabled: true,
        sizingMode: 'grid',
        rows: 2,
        cols: 2,
        overlapMm: 10,
        showCutMarks: false,
        showTileLabels: false,
      },
      cellOverrides: {
        [occKey]: {
          pageId: page.id,
          transform: {
            x: 0.25,
            y: 0,
            scaleX: 0.5,
            scaleY: 0.5,
            rotationDeg: 0,
          },
        },
      },
    };

    const masterCell = computePosterMasterSheets([page], movedLayout)[0].cells[0];
    const tileSheets = computePosterImpositionSheets([page], movedLayout);
    // Tile (1, 1) center is inside left column; shifted right +0.25 leaves left column empty white,
    // while right column tile (1, 2) / (2, 2) holds the moved artwork!
    expect(tileSheets[0].cells[0].contentWidthMm).toBeCloseTo(masterCell.contentWidthMm, 4);
    expect(tileSheets[0].cells[0].contentXMm).toBeCloseTo(10 + masterCell.contentXMm, 4);

    const movedBytes = await exportImposedPdf({
      documents: [doc],
      pages: [page],
      layout: movedLayout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      userName: 'poster-transform-test',
    });

    const tile11 = await renderPdfPage(movedBytes, 1); // R1-C1
    const tile12 = await renderPdfPage(movedBytes, 2); // R1-C2
    const cx = tile11.image.width / 2;
    const cy = tile11.image.height / 2;

    // Tile R1-C1 center has no artwork because artwork moved +0.25 rightward and shrunk 50%
    const leftEmpty = rgbAt(tile11.image, cx, cy);
    expect(leftEmpty[0]).toBeGreaterThan(240);
    expect(leftEmpty[1]).toBeGreaterThan(240);
    expect(leftEmpty[2]).toBeGreaterThan(240);

    // Tile R1-C2 receives the moved artwork center area
    const rightColContentX = Math.round((10 + 95) * MM_TO_PT);
    const rightTileMidSample = rgbAt(tile12.image, rightColContentX, Math.round(250 * MM_TO_PT));
    // Artwork placed there should be non-white (colored quadrant)
    expect(Math.min(rightTileMidSample[0], rightTileMidSample[1], rightTileMidSample[2])).toBeLessThan(60);

    // Also verify 180-degree rotation flips TL Red to bottom-right and BR Green to top-left cleanly in PDF export
    const rotatedLayout: LayoutSettings = {
      ...movedLayout,
      cellOverrides: {
        [occKey]: {
          pageId: page.id,
          transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 180 },
        },
      },
    };
    const rotBytes = await exportImposedPdf({
      documents: [doc],
      pages: [page],
      layout: rotatedLayout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      userName: 'poster-rotation-test',
    });
    const rotTile1 = await renderPdfPage(rotBytes, 1); // R1-C1 now receives bottom-right (Green) after 180° rotation!
    const rotP1 = rgbAt(rotTile1.image, cx, cy);
    expect(rotP1[1]).toBeGreaterThan(170);
    expect(rotP1[0]).toBeLessThan(40);
    expect(rotP1[2]).toBeLessThan(40);
  });
});
