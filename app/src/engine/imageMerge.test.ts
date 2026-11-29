import { describe, expect, it } from 'vitest';
import type {
  EffectsSettings,
  PageItem,
  PageOverlay,
  SourceDocument,
} from '@shared/models';
import { mergeEditedPagesToSingleImage } from './imageMerge';
import { encodeRgbaToPngBytesUniversal } from './universalImageDecoder';
import { decodeImageBytesToRgba } from './scanBoundaryDetector';

const DEFAULT_FX: EffectsSettings = {
  enabled: false,
  scope: 'all',
  brightness: 0,
  contrast: 0,
  gamma: 1,
  sharpness: 0,
  invert: false,
  invertPdfStrategy: 'raster',
  grayscale: false,
  blackAndWhite: false,
  threshold: 128,
  blackText: false,
};

async function makeSolidPng(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number
): Promise<Uint8Array> {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  }
  return encodeRgbaToPngBytesUniversal(rgba, width, height);
}

async function makeSplitPng(
  width: number,
  height: number,
  split: 'horizontal' | 'vertical',
  c1: [number, number, number],
  c2: [number, number, number]
): Promise<Uint8Array> {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const firstHalf = split === 'horizontal' ? x < width / 2 : y < height / 2;
      const [r, g, b] = firstHalf ? c1 : c2;
      const i = (y * width + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }
  return encodeRgbaToPngBytesUniversal(rgba, width, height);
}

function samplePixel(rgba: Uint8ClampedArray, w: number, x: number, y: number): [number, number, number, number] {
  const i = (y * w + x) * 4;
  return [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]];
}

describe('imageMerge engine', () => {
  it('merges two images horizontally edge-to-edge with zero gap', async () => {
    const redBytes = await makeSolidPng(40, 20, 220, 20, 30);
    const blueBytes = await makeSolidPng(40, 20, 20, 40, 230);

    const docs: SourceDocument[] = [
      { id: 'd1', name: 'red.png', filePath: '', fileSize: redBytes.length, fileType: 'image', mimeType: 'image/png', pageCount: 1, createdAt: '', rawBytes: redBytes },
      { id: 'd2', name: 'blue.png', filePath: '', fileSize: blueBytes.length, fileType: 'image', mimeType: 'image/png', pageCount: 1, createdAt: '', rawBytes: blueBytes },
    ];
    const pages: PageItem[] = [
      { id: 'p1', documentId: 'd1', documentName: 'red.png', sourcePageNumber: 1, widthMm: 40, heightMm: 20, rotation: 0, selectedForPrint: true, isHighlighted: true, isBlankPage: false, colorProfile: 'color', inkCoveragePercent: 100 },
      { id: 'p2', documentId: 'd2', documentName: 'blue.png', sourcePageNumber: 1, widthMm: 40, heightMm: 20, rotation: 0, selectedForPrint: true, isHighlighted: true, isBlankPage: false, colorProfile: 'color', inkCoveragePercent: 100 },
    ];

    const res = await mergeEditedPagesToSingleImage({
      pages,
      documents: docs,
      effects: DEFAULT_FX,
      direction: 'horizontal',
    });

    expect(res.widthMm).toBeCloseTo(80, 1);
    expect(res.heightMm).toBeCloseTo(20, 1);
    expect(res.widthPx).toBe(80);
    expect(res.heightPx).toBe(20);

    const decoded = await decodeImageBytesToRgba(res.pngBytes, 'image/png');
    expect(decoded.width).toBe(80);
    expect(decoded.height).toBe(20);

    // Check left side (red), exact seam boundary (px 39 -> red, px 40 -> blue), right side (blue)
    expect(samplePixel(decoded.rgba, 80, 10, 10)).toEqual([220, 20, 30, 255]);
    expect(samplePixel(decoded.rgba, 80, 39, 10)).toEqual([220, 20, 30, 255]);
    expect(samplePixel(decoded.rgba, 80, 40, 10)).toEqual([20, 40, 230, 255]);
    expect(samplePixel(decoded.rgba, 80, 70, 10)).toEqual([20, 40, 230, 255]);
  });

  it('merges two images vertically edge-to-edge with zero gap', async () => {
    const topBytes = await makeSolidPng(40, 20, 30, 180, 50);
    const botBytes = await makeSolidPng(40, 20, 240, 200, 10);

    const docs: SourceDocument[] = [
      { id: 'd1', name: 'top.png', filePath: '', fileSize: topBytes.length, fileType: 'image', mimeType: 'image/png', pageCount: 1, createdAt: '', rawBytes: topBytes },
      { id: 'd2', name: 'bot.png', filePath: '', fileSize: botBytes.length, fileType: 'image', mimeType: 'image/png', pageCount: 1, createdAt: '', rawBytes: botBytes },
    ];
    const pages: PageItem[] = [
      { id: 'p1', documentId: 'd1', documentName: 'top.png', sourcePageNumber: 1, widthMm: 40, heightMm: 20, rotation: 0, selectedForPrint: true, isHighlighted: true, isBlankPage: false, colorProfile: 'color', inkCoveragePercent: 100 },
      { id: 'p2', documentId: 'd2', documentName: 'bot.png', sourcePageNumber: 1, widthMm: 40, heightMm: 20, rotation: 0, selectedForPrint: true, isHighlighted: true, isBlankPage: false, colorProfile: 'color', inkCoveragePercent: 100 },
    ];

    const res = await mergeEditedPagesToSingleImage({
      pages,
      documents: docs,
      effects: DEFAULT_FX,
      direction: 'vertical',
    });

    expect(res.widthMm).toBeCloseTo(40, 1);
    expect(res.heightMm).toBeCloseTo(40, 1);
    const decoded = await decodeImageBytesToRgba(res.pngBytes, 'image/png');
    expect(samplePixel(decoded.rgba, 40, 20, 19)).toEqual([30, 180, 50, 255]);
    expect(samplePixel(decoded.rgba, 40, 20, 20)).toEqual([240, 200, 10, 255]);
  });

  it('preserves crops, rotations, color invert/grayscale, erase strokes, and page overlays', async () => {
    // p1: split left=black(0,0,0), right=white(255,255,255), cropped to keep ONLY right half, then inverted -> becomes pure BLACK!
    const split1 = await makeSplitPng(40, 20, 'horizontal', [0, 0, 0], [255, 255, 255]);
    // p2: split top=green(0,255,0), bottom=red(255,0,0), rotated 90° CW -> left=red, right=green, plus painted cyan region over all
    const split2 = await makeSplitPng(20, 40, 'vertical', [0, 255, 0], [255, 0, 0]);
    const stampBytes = await makeSolidPng(10, 10, 255, 255, 0);
    const stampB64 = Buffer.from(stampBytes).toString('base64');

    const docs: SourceDocument[] = [
      { id: 'd1', name: 's1.png', filePath: '', fileSize: split1.length, fileType: 'image', mimeType: 'image/png', pageCount: 1, createdAt: '', rawBytes: split1 },
      { id: 'd2', name: 's2.png', filePath: '', fileSize: split2.length, fileType: 'image', mimeType: 'image/png', pageCount: 1, createdAt: '', rawBytes: split2 },
    ];

    const pages: PageItem[] = [
      {
        id: 'p1',
        documentId: 'd1',
        documentName: 's1.png',
        sourcePageNumber: 1,
        widthMm: 40,
        heightMm: 20,
        rotation: 0,
        selectedForPrint: true,
        isHighlighted: true,
        isBlankPage: false,
        colorProfile: 'color',
        inkCoveragePercent: 50,
        overrides: {
          cropBoxMm: { top: 0, right: 0, bottom: 0, left: 20 }, // keeps right white half -> 20x20mm
          invert: true, // inverts white -> pure black (0,0,0)
        },
      },
      {
        id: 'p2',
        documentId: 'd2',
        documentName: 's2.png',
        sourcePageNumber: 1,
        widthMm: 20,
        heightMm: 40,
        rotation: 90, // swaps 20x40 -> 40x20mm (top green becomes right green, bottom red becomes left red)
        selectedForPrint: true,
        isHighlighted: true,
        isBlankPage: false,
        colorProfile: 'color',
        inkCoveragePercent: 100,
        // Paint bottom edge with magenta brush/region
        erase: [{ mode: 'region', x: 0, y: 75, width: 100, height: 25, color: '#ff00ff' }],
      },
    ];

    // Yellow image overlay centered on upper-right of p2
    const overlays: PageOverlay[] = [
      {
        id: 'ov-img',
        kind: 'image',
        target: 'page',
        targetScope: 'current',
        targetPageIds: ['p2'],
        targetSheetIndex: 1,
        xPercent: 50,
        yPercent: 0,
        widthPercent: 50,
        heightPercent: 50,
        opacity: 1,
        rotation: 0,
        src: `data:image/png;base64,${stampB64}`,
        name: 'stamp.png',
        naturalWidth: 10,
        naturalHeight: 10,
        fit: 'fill',
      },
    ];

    const res = await mergeEditedPagesToSingleImage({
      pages,
      documents: docs,
      effects: DEFAULT_FX,
      overlays,
      direction: 'horizontal',
    });

    // p1 cropped (20x20) + p2 rotated 90 (40x20) -> 60x20mm total
    expect(res.widthMm).toBeCloseTo(60, 1);
    expect(res.heightMm).toBeCloseTo(20, 1);
    const decoded = await decodeImageBytesToRgba(res.pngBytes, 'image/png');
    expect(decoded.width).toBe(60);
    expect(decoded.height).toBe(20);

    // p1 region [0..19, 0..19] was white right-half inverted -> pure black
    expect(samplePixel(decoded.rgba, 60, 10, 10)).toEqual([0, 0, 0, 255]);
    // p2 left-upper [20..39, 0..9] came from rotated bottom half -> red
    expect(samplePixel(decoded.rgba, 60, 25, 5)).toEqual([255, 0, 0, 255]);
    // p2 right-upper [40..59, 0..9] has the yellow page-targeted overlay stamp
    expect(samplePixel(decoded.rgba, 60, 50, 5)).toEqual([255, 255, 0, 255]);
    // p2 bottom strip [20..59, 15..19] has the painted #ff00ff erase stroke
    expect(samplePixel(decoded.rgba, 60, 30, 17)).toEqual([255, 0, 255, 255]);
  });

  it('scales proportionally to match touching edge when crossAxisMode is match-edge', async () => {
    const smallBytes = await makeSolidPng(20, 10, 100, 150, 200);
    const tallBytes = await makeSolidPng(20, 40, 200, 100, 50);

    const docs: SourceDocument[] = [
      { id: 'd1', name: 'small.png', filePath: '', fileSize: smallBytes.length, fileType: 'image', mimeType: 'image/png', pageCount: 1, createdAt: '', rawBytes: smallBytes },
      { id: 'd2', name: 'tall.png', filePath: '', fileSize: tallBytes.length, fileType: 'image', mimeType: 'image/png', pageCount: 1, createdAt: '', rawBytes: tallBytes },
    ];
    const pages: PageItem[] = [
      { id: 'p1', documentId: 'd1', documentName: 'small.png', sourcePageNumber: 1, widthMm: 20, heightMm: 10, rotation: 0, selectedForPrint: true, isHighlighted: true, isBlankPage: false, colorProfile: 'color', inkCoveragePercent: 100 },
      { id: 'p2', documentId: 'd2', documentName: 'tall.png', sourcePageNumber: 1, widthMm: 20, heightMm: 40, rotation: 0, selectedForPrint: true, isHighlighted: true, isBlankPage: false, colorProfile: 'color', inkCoveragePercent: 100 },
    ];

    const res = await mergeEditedPagesToSingleImage({
      pages,
      documents: docs,
      effects: DEFAULT_FX,
      direction: 'horizontal',
      crossAxisMode: 'match-edge',
    });

    // p1 (20x10) scaled 4x proportionally -> 80x40mm + p2 (20x40mm) = 100x40mm
    expect(res.widthMm).toBeCloseTo(100, 1);
    expect(res.heightMm).toBeCloseTo(40, 1);
  });
});
