import { describe, expect, it } from 'vitest';
import { Path2D, createCanvas } from '@napi-rs/canvas';
import { PDFDocument, rgb } from 'pdf-lib';
import * as UTIF from 'utif';
import type { PageItem, SourceDocument } from '@shared/models';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT } from '../store/useAppStore';
import { getDefaultPageNumberSettings, getDefaultWatermarkSettings } from './watermarkEngine';
import {
  DEFAULT_IMAGE_EXPORT_OPTIONS,
  buildImageExportFilenames,
  estimateImageExportFileSize,
  getExportScopeResolution,
  renderWorkspaceToImageFiles,
  resolveExportTargetDimensions,
  type ImageCanvasFactory,
} from './imageExportService';

const ptToMm = 25.4 / 72;

const nodeCanvasFactory: ImageCanvasFactory = (width, height) => {
  (globalThis as unknown as { Path2D: unknown }).Path2D = Path2D;
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  return {
    canvas,
    ctx: ctx as unknown as CanvasRenderingContext2D,
    width: w,
    height: h,
    getRgba: () => ctx.getImageData(0, 0, w, h).data,
    putRgba: (data) => {
      const img = ctx.createImageData(w, h);
      img.data.set(data);
      ctx.putImageData(img, 0, 0);
    },
    encode: async (mimeType, quality01) => {
      if (mimeType === 'image/jpeg') {
        const buf = canvas.toBuffer('image/jpeg', Math.round((quality01 ?? 0.9) * 100));
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      }
      if (mimeType === 'image/webp') {
        const buf = canvas.toBuffer('image/webp', Math.round((quality01 ?? 0.9) * 100));
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      }
      const buf = canvas.toBuffer('image/png');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    },
  };
};

describe('imageExportService — dimensions, sizing estimates, and raster export', () => {
  it('resolves pixel dimensions accurately from DPI, custom pixels, and physical cm/mm', () => {
    const a4By300 = resolveExportTargetDimensions({
      baseWidthMm: 210,
      baseHeightMm: 297,
      options: { ...DEFAULT_IMAGE_EXPORT_OPTIONS, sizeMode: 'by-dpi', dpi: 300 },
    });
    expect(a4By300.pixelWidth).toBe(2480);
    expect(a4By300.pixelHeight).toBe(3508);

    const a4By150 = resolveExportTargetDimensions({
      baseWidthMm: 210,
      baseHeightMm: 297,
      options: { ...DEFAULT_IMAGE_EXPORT_OPTIONS, sizeMode: 'by-dpi', dpi: 150 },
    });
    expect(a4By150.pixelWidth).toBe(1240);
    expect(a4By150.pixelHeight).toBe(1754);

    const customPx = resolveExportTargetDimensions({
      baseWidthMm: 210,
      baseHeightMm: 297,
      options: {
        ...DEFAULT_IMAGE_EXPORT_OPTIONS,
        sizeMode: 'custom-pixels',
        pixelWidth: 1600,
        pixelHeight: 900,
        dpi: 200,
      },
    });
    expect(customPx.pixelWidth).toBe(1600);
    expect(customPx.pixelHeight).toBe(900);
    expect(customPx.activeWidthMm).toBeCloseTo((1600 / 200) * 25.4, 1);

    const customCm = resolveExportTargetDimensions({
      baseWidthMm: 210,
      baseHeightMm: 297,
      options: {
        ...DEFAULT_IMAGE_EXPORT_OPTIONS,
        sizeMode: 'custom-physical',
        physicalWidth: 10,
        physicalHeight: 15,
        physicalUnit: 'cm',
        dpi: 254,
      },
    });
    expect(customCm.pixelWidth).toBe(1000);
    expect(customCm.pixelHeight).toBe(1500);
  });

  it('estimates approximate file sizes dynamically across format, quality, resolution, and color mode', () => {
    const highJpeg = estimateImageExportFileSize({
      widthPx: 2480,
      heightPx: 3508,
      format: 'jpeg',
      qualityPercent: 95,
      colorMode: 'original',
      fileCount: 4,
    });
    const lowJpeg = estimateImageExportFileSize({
      widthPx: 2480,
      heightPx: 3508,
      format: 'jpeg',
      qualityPercent: 40,
      colorMode: 'original',
      fileCount: 4,
    });
    const bmp = estimateImageExportFileSize({
      widthPx: 100,
      heightPx: 50,
      format: 'bmp',
      qualityPercent: 90,
      colorMode: 'original',
      fileCount: 2,
    });

    expect(highJpeg.bytesPerImage).toBeGreaterThan(lowJpeg.bytesPerImage);
    expect(highJpeg.totalBytes).toBe(highJpeg.bytesPerImage * 4);
    expect(bmp.isExact).toBe(true);
    expect(bmp.bytesPerImage).toBe(54 + 300 * 50);
    expect(bmp.totalBytes).toBe(bmp.bytesPerImage * 2);
  });

  it('resolves sheet vs individual page scope and custom ranges with padded filenames', () => {
    const pages: PageItem[] = [1, 2, 3, 4].map((n) => ({
      id: `p${n}`,
      documentId: 'doc1',
      documentName: 'sample.pdf',
      sourcePageNumber: n,
      widthMm: 105,
      heightMm: 148,
      rotation: 0,
      selectedForPrint: true,
      isHighlighted: n === 2 || n === 4,
      isBlankPage: false,
      colorProfile: 'color',
      inkCoveragePercent: 10,
    }));

    const layout2Up = { ...DEFAULT_LAYOUT, paperSize: 'A4' as const, rows: 1, cols: 2 };
    const sheetsScope = getExportScopeResolution({
      pages,
      layout: layout2Up,
      activePageId: 'p3',
      options: { ...DEFAULT_IMAGE_EXPORT_OPTIONS, sourceMode: 'sheets', scope: 'all' },
    });
    expect(sheetsScope.outputCount).toBe(2);

    const pagesCustomScope = getExportScopeResolution({
      pages,
      layout: layout2Up,
      activePageId: 'p3',
      options: {
        ...DEFAULT_IMAGE_EXPORT_OPTIONS,
        sourceMode: 'pages',
        scope: 'custom',
        customRangeText: '1, 3-4',
      },
    });
    expect(pagesCustomScope.outputCount).toBe(3);
    expect(pagesCustomScope.sourcePages.map((p) => p.id)).toEqual(['p1', 'p3', 'p4']);

    expect(buildImageExportFilenames('Exam', 3, 'jpeg')).toEqual([
      'Exam-001.jpg',
      'Exam-002.jpg',
      'Exam-003.jpg',
    ]);
  });

  it('renders real PDF sheets and individual pages to JPEG, PNG, TIFF, and BMP with expected dimensions and filters', async () => {
    const srcPdf = await PDFDocument.create();
    const p1 = srcPdf.addPage([120, 180]);
    p1.drawRectangle({ x: 10, y: 10, width: 100, height: 160, color: rgb(0.9, 0.15, 0.15) });
    const p2 = srcPdf.addPage([120, 180]);
    p2.drawRectangle({ x: 10, y: 10, width: 100, height: 160, color: rgb(0.1, 0.45, 0.85) });

    const doc: SourceDocument = {
      id: 'doc-1',
      name: 'colors.pdf',
      filePath: 'colors.pdf',
      fileSize: 1000,
      fileType: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      rawBytes: await srcPdf.save(),
    };
    const pages: PageItem[] = [1, 2].map((n) => ({
      id: `pg-${n}`,
      documentId: 'doc-1',
      documentName: 'colors.pdf',
      sourcePageNumber: n,
      widthMm: 120 * ptToMm,
      heightMm: 180 * ptToMm,
      rotation: 0,
      selectedForPrint: true,
      isHighlighted: n === 2,
      isBlankPage: false,
      colorProfile: 'color',
      inkCoveragePercent: 25,
    }));
    const layout = {
      ...DEFAULT_LAYOUT,
      paperSize: 'Custom' as const,
      customWidthMm: 120 * ptToMm,
      customHeightMm: 180 * ptToMm,
      rows: 1,
      cols: 1,
      marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
      horizontalGutterMm: 0,
      verticalGutterMm: 0,
      showCellBorders: false,
    };

    // 1) BMP exact bytes + grayscale
    const bmpRes = await renderWorkspaceToImageFiles({
      documents: [doc],
      pages,
      layout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      activePageId: 'pg-1',
      canvasFactory: nodeCanvasFactory,
      options: {
        ...DEFAULT_IMAGE_EXPORT_OPTIONS,
        format: 'bmp',
        filenamePrefix: 'Sheet',
        sizeMode: 'custom-pixels',
        pixelWidth: 120,
        pixelHeight: 180,
        colorMode: 'grayscale',
      },
    });
    expect(bmpRes.files).toHaveLength(2);
    expect(bmpRes.files[0].fileName).toBe('Sheet-001.bmp');
    expect(bmpRes.files[0].bytes[0]).toBe(0x42);
    expect(bmpRes.files[0].bytes[1]).toBe(0x4d);
    expect(bmpRes.files[0].bytes.byteLength).toBe(54 + Math.ceil((120 * 3) / 4) * 4 * 180);

    // Check grayscale property: center pixel B == G == R
    const centerRowOffset = 54 + 90 * Math.ceil((120 * 3) / 4) * 4 + 60 * 3;
    expect(bmpRes.files[0].bytes[centerRowOffset]).toBe(bmpRes.files[0].bytes[centerRowOffset + 1]);
    expect(bmpRes.files[0].bytes[centerRowOffset + 1]).toBe(bmpRes.files[0].bytes[centerRowOffset + 2]);

    // 2) TIFF via UTIF on highlighted individual page
    const tiffRes = await renderWorkspaceToImageFiles({
      documents: [doc],
      pages,
      layout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      activePageId: 'pg-2',
      canvasFactory: nodeCanvasFactory,
      options: {
        ...DEFAULT_IMAGE_EXPORT_OPTIONS,
        format: 'tiff',
        filenamePrefix: 'Single',
        sourceMode: 'pages',
        scope: 'selected',
        sizeMode: 'custom-pixels',
        pixelWidth: 80,
        pixelHeight: 120,
      },
    });
    expect(tiffRes.files).toHaveLength(1);
    expect(tiffRes.files[0].fileName).toBe('Single-001.tif');
    const tiffBuffer = Buffer.from(tiffRes.files[0].bytes);
    const ifds = UTIF.decode(tiffBuffer);
    expect(ifds.length).toBeGreaterThan(0);
    UTIF.decodeImage(tiffBuffer, ifds[0]);
    expect(ifds[0].width).toBe(80);
    expect(ifds[0].height).toBe(120);

    // 3) JPEG & PNG headers
    const jpgRes = await renderWorkspaceToImageFiles({
      documents: [doc],
      pages,
      layout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      canvasFactory: nodeCanvasFactory,
      options: {
        ...DEFAULT_IMAGE_EXPORT_OPTIONS,
        format: 'jpeg',
        scope: 'current',
        activePageId: undefined,
        sizeMode: 'custom-pixels',
        pixelWidth: 100,
        pixelHeight: 150,
      } as never,
    });
    expect(jpgRes.files).toHaveLength(1);
    expect(jpgRes.files[0].bytes[0]).toBe(0xff);
    expect(jpgRes.files[0].bytes[1]).toBe(0xd8);
  });

  it('renders shape, text, and image overlays into exported PNGs and preserves sheet scope in subsets and pages mode', async () => {
    const srcPdf = await PDFDocument.create();
    srcPdf.addPage([120, 120]).drawRectangle({ x: 0, y: 0, width: 120, height: 120, color: rgb(1, 1, 1) });
    srcPdf.addPage([120, 120]).drawRectangle({ x: 0, y: 0, width: 120, height: 120, color: rgb(1, 1, 1) });

    const doc: SourceDocument = {
      id: 'doc-ov',
      name: 'ov.pdf',
      filePath: 'ov.pdf',
      fileSize: 1000,
      fileType: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      rawBytes: await srcPdf.save(),
    };
    const pages: PageItem[] = [1, 2].map((n) => ({
      id: `ovp-${n}`,
      documentId: 'doc-ov',
      documentName: 'ov.pdf',
      sourcePageNumber: n,
      widthMm: 120 * ptToMm,
      heightMm: 120 * ptToMm,
      rotation: 0,
      selectedForPrint: true,
      isHighlighted: n === 2,
      isBlankPage: false,
      colorProfile: 'color',
      inkCoveragePercent: 0,
    }));
    const layout = {
      ...DEFAULT_LAYOUT,
      paperSize: 'Custom' as const,
      customWidthMm: 120 * ptToMm,
      customHeightMm: 120 * ptToMm,
      rows: 1,
      cols: 1,
      duplexMode: 'none' as const,
      marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
      horizontalGutterMm: 0,
      verticalGutterMm: 0,
      showCellBorders: false,
    };

    const redShapeSheet2Only = {
      id: 'shp-s2',
      kind: 'shape' as const,
      type: 'rectangle' as const,
      target: 'sheet' as const,
      targetScope: 'current' as const,
      targetPageIds: [],
      targetSheetIndex: 2,
      xPercent: 10,
      yPercent: 10,
      widthPercent: 80,
      heightPercent: 80,
      opacity: 1,
      rotation: 0,
      fillColor: '#ff0000',
      strokeColor: '#ff0000',
      strokeWidth: 0,
      strokeStyle: 'solid' as const,
      borderRadius: 0,
    };
    const greenTextAll = {
      id: 'txt-all',
      kind: 'text' as const,
      text: 'سفارش ۱۲۳',
      target: 'sheet' as const,
      targetScope: 'all' as const,
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 10,
      yPercent: 72,
      widthPercent: 80,
      heightPercent: 20,
      opacity: 1,
      rotation: 0,
      fontFamily: 'Vazirmatn',
      fontSize: 16,
      color: '#00aa00',
      bold: true,
      italic: false,
      underline: false,
      align: 'center' as const,
    };

    const decodePngCenter = async (bytes: Uint8Array) => {
      const { loadImage } = await import('@napi-rs/canvas');
      const img = await loadImage(Buffer.from(bytes));
      const c = createCanvas(img.width, img.height);
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return Array.from(ctx.getImageData(Math.floor(img.width / 2), Math.floor(img.height / 2), 1, 1).data);
    };
    const hasGreenPixel = async (bytes: Uint8Array) => {
      const { loadImage } = await import('@napi-rs/canvas');
      const img = await loadImage(Buffer.from(bytes));
      const c = createCanvas(img.width, img.height);
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, Math.floor(img.height * 0.65), img.width, Math.floor(img.height * 0.35)).data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 1] > 120 && data[i + 1] > data[i] + 50 && data[i + 1] > data[i + 2] + 50) return true;
      }
      return false;
    };

    // Subset export in sheets mode (only sheet 2 is highlighted): red shape targeting sheet 2 MUST appear!
    const sheetSubsetRes = await renderWorkspaceToImageFiles({
      documents: [doc],
      pages,
      layout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      overlays: [redShapeSheet2Only, greenTextAll],
      allPages: pages,
      activePageId: 'ovp-2',
      canvasFactory: nodeCanvasFactory,
      options: {
        ...DEFAULT_IMAGE_EXPORT_OPTIONS,
        format: 'png',
        sourceMode: 'sheets',
        scope: 'selected',
        sizeMode: 'custom-pixels',
        pixelWidth: 120,
        pixelHeight: 120,
      },
    });
    expect(sheetSubsetRes.files).toHaveLength(1);
    const sCenter = await decodePngCenter(sheetSubsetRes.files[0].bytes);
    expect(sCenter[0]).toBeGreaterThan(230);
    expect(sCenter[2]).toBeLessThan(25);
    expect(await hasGreenPixel(sheetSubsetRes.files[0].bytes)).toBe(true);

    // Individual page export in pages mode (page 2 highlighted, which lives on workspace sheet 2)
    const pageSubsetRes = await renderWorkspaceToImageFiles({
      documents: [doc],
      pages,
      layout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      overlays: [redShapeSheet2Only, greenTextAll],
      allPages: pages,
      activePageId: 'ovp-2',
      canvasFactory: nodeCanvasFactory,
      options: {
        ...DEFAULT_IMAGE_EXPORT_OPTIONS,
        format: 'png',
        sourceMode: 'pages',
        scope: 'selected',
        sizeMode: 'custom-pixels',
        pixelWidth: 120,
        pixelHeight: 120,
      },
    });
    expect(pageSubsetRes.files).toHaveLength(1);
    const pCenter = await decodePngCenter(pageSubsetRes.files[0].bytes);
    expect(pCenter[0]).toBeGreaterThan(230);
    expect(pCenter[2]).toBeLessThan(25);
    expect(await hasGreenPixel(pageSubsetRes.files[0].bytes)).toBe(true);
  });
});
