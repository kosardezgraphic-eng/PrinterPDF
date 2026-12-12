/** PDF page rasterization and sampled color analysis, executed in a dedicated worker. */
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

import {
  clampPdfPageSizePt,
  normalizePdfRotation,
  sanitizePdfBytes,
} from './pdfHelpers';

if (
  (typeof process === 'undefined' || !process.versions?.node) &&
  !pdfjsLib.GlobalWorkerOptions.workerSrc
) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export interface RealPdfPageAnalysis {
  pageNumber: number;
  widthMm: number;
  heightMm: number;
  rotation: 0 | 90 | 180 | 270;
  colorProfile: 'color' | 'grayscale' | 'blank';
  inkCoveragePercent: number;
  extractedTextLines: string[];
  thumbnailDataUrl: string;
}

/** Estimate ink coverage and color at thumbnail resolution (not a separations measurement). */
export function analyzeRgbaPixels(rgba: Uint8ClampedArray): {
  colorProfile: 'color' | 'grayscale' | 'blank'; inkCoveragePercent: number;
} {
  const total = Math.floor(rgba.length / 4);
  let nonWhite = 0, colored = 0, ink = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    const r = rgba[i] * a + 255 * (1 - a);
    const g = rgba[i + 1] * a + 255 * (1 - a);
    const b = rgba[i + 2] * a + 255 * (1 - a);
    const darkness = (255 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) / 255;
    ink += darkness;
    if (darkness > 0.04) {
      nonWhite++;
      if (Math.max(r, g, b) - Math.min(r, g, b) > 14) colored++;
    }
  }
  const coverage = total ? Math.round(ink / total * 10000) / 100 : 0;
  return {
    colorProfile: nonWhite === 0 ? 'blank' : colored > 0 ? 'color' : 'grayscale',
    inkCoveragePercent: coverage,
  };
}

// Bundle PDF.js' standard fonts with the worker so it does not rely on network access.
const standardFonts = import.meta.glob<string>(
  '../../../node_modules/pdfjs-dist/standard_fonts/*.{ttf,pfb}',
  {
    eager: true,
    query: '?url&inline',
    import: 'default',
  }
);

const standardFontByteCache = new Map<string, Uint8Array>();

export class BundledStandardFontFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const cleanName = String(filename || '').trim();
    const cached = standardFontByteCache.get(cleanName);
    if (cached) return cached.slice();

    const entries = Object.entries(standardFonts);
    const lower = cleanName.toLowerCase();
    const entry =
      entries.find(([name]) => name.endsWith(`/${cleanName}`)) ||
      entries.find(([name]) => name.toLowerCase().endsWith(`/${lower}`)) ||
      entries.find(([name]) => name.endsWith('/LiberationSans-Regular.ttf')) ||
      entries.find(([name]) => name.endsWith('/FoxitSerif.pfb')) ||
      entries[0];

    if (!entry) {
      throw new Error(`PDF standard font unavailable: ${filename}`);
    }
    const response = await fetch(entry[1]);
    if (!response.ok) {
      throw new Error(`Failed to load PDF standard font: ${filename}`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    standardFontByteCache.set(cleanName, bytes);
    return bytes.slice();
  }
}

const bundledCmaps = import.meta.glob<string>(
  '../../../node_modules/pdfjs-dist/cmaps/*.bcmap',
  {
    eager: false,
    query: '?url&inline',
    import: 'default',
  }
);

const cmapByteCache = new Map<string, Uint8Array>();

export class BundledCMapReaderFactory {
  async fetch({ name }: { name: string }): Promise<{ cMapData: Uint8Array; isCompressed: boolean }> {
    const cleanName = String(name || '').trim();
    const cached = cmapByteCache.get(cleanName);
    if (cached) return { cMapData: cached.slice(), isCompressed: true };
    const filename = `${cleanName}.bcmap`;
    const lowerFilename = filename.toLowerCase();
    const entries = Object.entries(bundledCmaps);
    const entry =
      entries.find(([key]) => key.endsWith(`/${filename}`)) ||
      entries.find(([key]) => key.toLowerCase().endsWith(`/${lowerFilename}`));
    if (!entry) {
      throw new Error(`PDF CMap unavailable: ${filename}`);
    }
    const loaderOrUrl = entry[1];
    const url = typeof loaderOrUrl === 'function' ? await loaderOrUrl() : loaderOrUrl;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch PDF CMap: ${filename}`);
    }
    const data = new Uint8Array(await response.arrayBuffer());
    cmapByteCache.set(cleanName, data);
    return { cMapData: data.slice(), isCompressed: true };
  }
}

function isUserPasswordLockedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { name?: string; code?: number; message?: string };
  if (anyErr.name === 'PasswordException' && anyErr.code === 2) return true;
  const msg = String(anyErr.message || '').toLowerCase();
  return msg.includes('incorrect password') || msg.includes('password required');
}

function createBlankFallbackCanvas(width: number, height: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(Math.max(1, width), Math.max(1, height));
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

async function encodeOffscreenCanvasPng(canvas: OffscreenCanvas): Promise<Uint8Array> {
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

/** PDF.js also creates temporary canvases for images and masks. Workers have no document. */
class WorkerCanvasFactory {
  create(width: number, height: number) {
    const w = Math.max(1, Math.min(8192, Math.ceil(Number.isFinite(width) && width > 0 ? width : 1)));
    const h = Math.max(1, Math.min(8192, Math.ceil(Number.isFinite(height) && height > 0 ? height : 1)));
    const canvas = new OffscreenCanvas(w, h);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not create a temporary PDF canvas');
    return { canvas, context };
  }
  reset(pair: { canvas: OffscreenCanvas }, width: number, height: number) {
    const w = Math.max(1, Math.min(8192, Math.ceil(Number.isFinite(width) && width > 0 ? width : 1)));
    const h = Math.max(1, Math.min(8192, Math.ceil(Number.isFinite(height) && height > 0 ? height : 1)));
    pair.canvas.width = w;
    pair.canvas.height = h;
  }
  destroy(pair: { canvas: OffscreenCanvas | null; context: OffscreenCanvasRenderingContext2D | null }) {
    if (pair.canvas) { pair.canvas.width = 0; pair.canvas.height = 0; }
    pair.canvas = null; pair.context = null;
  }
}

type PdfDocumentProxy = Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>;
type PdfPageProxy = Awaited<ReturnType<PdfDocumentProxy['getPage']>>;
type PdfRenderTask = ReturnType<PdfPageProxy['render']>;
type PdfLoadingTask = ReturnType<typeof pdfjsLib.getDocument>;

async function openPdfDocumentWithRecovery(
  rawBytes: Uint8Array,
  options?: { disableFontFace?: boolean; useSystemFonts?: boolean }
): Promise<{ task: PdfLoadingTask; pdf: PdfDocumentProxy }> {
  const cleanBytes = sanitizePdfBytes(rawBytes);
  const hasCmaps = typeof fetch === 'function' && Object.keys(bundledCmaps).length > 0;
  const hasFonts = typeof fetch === 'function' && Object.keys(standardFonts).length > 0;

  const tryOpen = async (bytes: Uint8Array, withCmap: boolean) => {
    const task = pdfjsLib.getDocument({
      data: new Uint8Array(bytes),
      password: '',
      useSystemFonts: options?.useSystemFonts ?? false,
      isEvalSupported: false,
      disableFontFace: options?.disableFontFace ?? true,
      verbosity: 0,
      stopAtErrors: false,
      CanvasFactory: WorkerCanvasFactory as never,
      ...(hasFonts ? { StandardFontDataFactory: BundledStandardFontFactory as never } : {}),
      ...(withCmap && hasCmaps ? { CMapReaderFactory: BundledCMapReaderFactory as never } : {}),
    });
    try {
      const pdf = await task.promise;
      return { task, pdf };
    } catch (err) {
      await task.destroy().catch(() => undefined);
      throw err;
    }
  };

  try {
    return await tryOpen(cleanBytes, true);
  } catch (primaryErr) {
    if (isUserPasswordLockedError(primaryErr)) {
      throw primaryErr;
    }
    // Retry without CMapReaderFactory in case running inside restricted offline/test fetch environment
    if (hasCmaps) {
      try {
        return await tryOpen(cleanBytes, false);
      } catch (noCmapErr) {
        if (isUserPasswordLockedError(noCmapErr)) throw noCmapErr;
      }
    }
    // Attempt structural PDF repair via pdf-lib (fixes corrupt XRef tables, object streams, trailers)
    try {
      const { PDFDocument } = await import('pdf-lib');
      const repairedDoc = await PDFDocument.load(cleanBytes, {
        ignoreEncryption: true,
        updateMetadata: false,
        throwOnInvalidObject: false,
      });
      if (repairedDoc.getPageCount() > 0) {
        const repairedBytes = await repairedDoc.save({ useObjectStreams: false });
        try {
          return await tryOpen(repairedBytes, true);
        } catch {
          return await tryOpen(repairedBytes, false);
        }
      }
    } catch {
      // Fall through to throw original diagnostic error
    }
    throw primaryErr;
  }
}

export interface VectorRenderRequest {
  /** The document the bytes were opened under; previews ask per page, not per file. */
  docId: string;
  /** One-based page number inside the source PDF. */
  pageNumber: number;
  /** Box the cell will paint into, in device pixels. The page is fitted inside it. */
  width: number;
  height: number;
  /** Lets `cancel` reach exactly this render, even when the same page is requested twice. */
  taskId: string;
}

export interface VectorRenderResult {
  taskId: string;
  docId: string;
  pageNumber: number;
  width: number;
  height: number;
  /** Preferred: transferred to the caller without a copy. */
  bitmap?: ImageBitmap;
  /** Fallback for environments without `createImageBitmap` (and for tests in Node). */
  png?: Uint8Array;
}

export class PdfVectorPreviewer {
  private readonly documents = new Map<string, { pdf: PdfDocumentProxy; tasks: Map<string, PdfRenderTask> }>();
  private readonly canceled = new Set<string>();
  /**
   * How many parsed files a preview session may hold. A parsed PDF keeps its object tree alive, and a
   * desk of thirty files does not need thirty of them: pages outside this window are simply re-opened
   * (a parse, not a re-import) when they come back into view.
   */
  private readonly maxOpenDocuments: number;

  constructor(maxOpenDocuments = 4) {
    this.maxOpenDocuments = Math.max(1, Math.floor(maxOpenDocuments));
  }

  /** Opens (or reuses) a document. The bytes are cloned by `postMessage`, never moved. */
  async open(docId: string, bytes: Uint8Array): Promise<number> {
    const existing = this.documents.get(docId);
    if (existing) {
      // Touch: re-opened documents go to the back of the eviction order.
      this.documents.delete(docId);
      this.documents.set(docId, existing);
      return existing.pdf.numPages;
    }
    const { pdf } = await openPdfDocumentWithRecovery(bytes, {
      useSystemFonts: false,
      disableFontFace: true,
    });
    this.documents.set(docId, { pdf, tasks: new Map() });
    while (this.documents.size > this.maxOpenDocuments) {
      const oldestId = this.documents.keys().next().value as string | undefined;
      if (oldestId === undefined) break;
      this.close(oldestId);
    }
    return pdf.numPages;
  }

  /** The parsed documents, oldest first — what the eviction order looks like right now. */
  get openDocuments(): string[] {
    return [...this.documents.keys()];
  }

  isOpen(docId: string): boolean {
    return this.documents.has(docId);
  }

  /** Returns null when the caller cancelled while the page was being painted. */
  async render(request: VectorRenderRequest): Promise<VectorRenderResult | null> {
    const { docId, pageNumber, width, height, taskId } = request;
    const entry = this.documents.get(docId);
    if (!entry) throw new Error(`No preview document is open for ${docId}`);
    if (typeof OffscreenCanvas === 'undefined') throw new Error('OffscreenCanvas is required for crisp PDF preview rendering');
    const page = await entry.pdf.getPage(pageNumber);
    try {
      const rawBase = page.getViewport({ scale: 1, rotation: 0 });
      const { widthPt, heightPt } = clampPdfPageSizePt(rawBase.width, rawBase.height);
      const safeReqW = Math.max(1, Math.min(4096, Number.isFinite(width) && width > 0 ? width : 320));
      const safeReqH = Math.max(1, Math.min(4096, Number.isFinite(height) && height > 0 ? height : 480));
      const scale = Math.min(safeReqW / widthPt, safeReqH / heightPt);
      if (!(scale > 0) || !Number.isFinite(scale)) throw new Error('A crisp preview needs a page with positive dimensions');
      const viewport = page.getViewport({ scale, rotation: 0 });
      const canvasWidth = Math.max(1, Math.min(4096, Math.floor(viewport.width) || 1));
      const canvasHeight = Math.max(1, Math.min(4096, Math.floor(viewport.height) || 1));
      const canvas = new OffscreenCanvas(canvasWidth, canvasHeight);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Could not create a 2D canvas for the crisp preview');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvasWidth, canvasHeight);
      const renderTask = page.render({ canvasContext: context as unknown as CanvasRenderingContext2D, viewport });
      entry.tasks.set(taskId, renderTask);
      try {
        await renderTask.promise;
      } catch (error) {
        if (this.canceled.has(taskId)) return null;
        // Keep partial white-paper fallback instead of crashing preview on corrupt stream operator
      } finally {
        entry.tasks.delete(taskId);
        this.canceled.delete(taskId);
      }
      const shared = { taskId, docId, pageNumber, width: canvasWidth, height: canvasHeight };
      const transfer = (canvas as { transferToImageBitmap?: () => ImageBitmap }).transferToImageBitmap;
      if (typeof transfer === 'function') {
        return { ...shared, bitmap: transfer.call(canvas) };
      }
      if (typeof createImageBitmap === 'function') {
        return { ...shared, bitmap: await createImageBitmap(canvas) };
      }
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      return { ...shared, png: new Uint8Array(await blob.arrayBuffer()) };
    } finally {
      page.cleanup();
    }
  }

  /** Stops a render that is no longer looked at. Unknown ids are fine: the result would be dropped. */
  cancel(taskId: string): void {
    if (!taskId) return;
    this.canceled.add(taskId);
    for (const entry of this.documents.values()) {
      const task = entry.tasks.get(taskId);
      if (!task) continue;
      try { task.cancel(); } catch { /* a finished task has nothing to cancel */ }
      return;
    }
    // Never started (still queued): forget the flag so the id can be reused.
    queueMicrotask(() => this.canceled.delete(taskId));
  }

  close(docId: string): void {
    const entry = this.documents.get(docId);
    if (!entry) return;
    for (const task of entry.tasks.values()) { try { task.cancel(); } catch { /* already done */ } }
    entry.tasks.clear();
    this.documents.delete(docId);
    void entry.pdf.destroy().catch(() => undefined);
  }

  closeAll(): void {
    for (const docId of [...this.documents.keys()]) this.close(docId);
  }
}

export async function renderAndAnalyzePdfPages(
  pdfBytes: Uint8Array,
  _docName: string,
  onPageProgress?: (pageNumber: number, totalPages: number) => void
): Promise<RealPdfPageAnalysis[]> {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('OffscreenCanvas is required for PDF rendering in the worker');
  }
  const { task, pdf } = await openPdfDocumentWithRecovery(pdfBytes, {
    useSystemFonts: false,
    disableFontFace: true,
  });
  try {
    const results: RealPdfPageAnalysis[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      let page: PdfPageProxy | null = null;
      try {
        page = await pdf.getPage(number);
        const rawViewport = page.getViewport({ scale: 1, rotation: 0 });
        const { widthPt, heightPt } = clampPdfPageSizePt(rawViewport.width, rawViewport.height);
        // Limit both dimensions to avoid allocating enormous canvases for extreme aspect ratios.
        const scale = Math.min(320 / widthPt, 480 / heightPt);
        const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
        const renderViewport = page.getViewport({ scale: safeScale, rotation: 0 });
        const canvasW = Math.max(1, Math.min(640, Math.ceil(Number.isFinite(renderViewport.width) && renderViewport.width > 0 ? renderViewport.width : 320)));
        const canvasH = Math.max(1, Math.min(960, Math.ceil(Number.isFinite(renderViewport.height) && renderViewport.height > 0 ? renderViewport.height : 480)));
        const canvas = createBlankFallbackCanvas(canvasW, canvasH);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Could not create a 2D canvas for PDF rendering');

        try {
          await page.render({ canvasContext: context as unknown as CanvasRenderingContext2D, viewport: renderViewport }).promise;
        } catch {
          // Recover cleanly per page: keep whatever vector/image ops rendered on white paper
        }

        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const analysis = analyzeRgbaPixels(pixels.data);
        const png = await encodeOffscreenCanvasPng(canvas);
        let binary = '';
        for (let i = 0; i < png.length; i += 0x8000) binary += String.fromCharCode(...png.subarray(i, i + 0x8000));

        let lines: string[] = [];
        try {
          const text = await page.getTextContent();
          lines = text.items
            .filter((item): item is typeof item & { str: string } => 'str' in item)
            .map((item) => item.str)
            .filter(Boolean);
        } catch {
          lines = [];
        }

        const angle = normalizePdfRotation(page.rotate);
        results.push({
          pageNumber: number,
          widthMm: widthPt * 25.4 / 72,
          heightMm: heightPt * 25.4 / 72,
          rotation: angle,
          ...analysis,
          extractedTextLines: lines,
          thumbnailDataUrl: `data:image/png;base64,${btoa(binary)}`,
        });
      } catch {
        // Recover cleanly when a single page dictionary in a multi-page PDF is corrupt
        const fallbackCanvas = createBlankFallbackCanvas(210, 297);
        const png = await encodeOffscreenCanvasPng(fallbackCanvas);
        let binary = '';
        for (let i = 0; i < png.length; i += 0x8000) binary += String.fromCharCode(...png.subarray(i, i + 0x8000));
        results.push({
          pageNumber: number,
          widthMm: 210,
          heightMm: 297,
          rotation: 0,
          colorProfile: 'blank',
          inkCoveragePercent: 0,
          extractedTextLines: [],
          thumbnailDataUrl: `data:image/png;base64,${btoa(binary)}`,
        });
      } finally {
        page?.cleanup();
        onPageProgress?.(number, pdf.numPages);
      }
    }
    return results;
  } finally { await task.destroy().catch(() => undefined); }
}


/** The worker's one preview session: shared by every page the operator scrolls past. */
export const vectorPreviewer = new PdfVectorPreviewer();
