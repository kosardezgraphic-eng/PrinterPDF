// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { PDFDocument, rgb } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { BookmarkItem, PageItem, SourceDocument } from '@shared/models';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';
import { Ribbon } from '../components/Ribbon';
import { SidebarPages } from '../components/SidebarPages';
import { PreviewWorkspace } from '../components/PreviewWorkspace';
import { computeImpositionSheets } from './layoutEngine';
import { resolvePageEffects } from './effectsPipeline';
import { exportImposedPdf } from './pdfService';
import { getDefaultPageNumberSettings, getDefaultWatermarkSettings } from './watermarkEngine';

const ptToMm = 25.4 / 72;

const makePage = (
  id: string,
  docId: string,
  highlighted = false,
  bookmarkId?: string
): PageItem => ({
  id,
  documentId: docId,
  documentName: `${docId}.pdf`,
  sourcePageNumber: 1,
  widthMm: 100 * ptToMm,
  heightMm: 100 * ptToMm,
  rotation: 0,
  selectedForPrint: true,
  isHighlighted: highlighted,
  isBlankPage: false,
  colorProfile: 'color',
  inkCoveragePercent: 20,
  bookmarkId,
  thumbnailDataUrl:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
});

const makeDoc = (id: string): SourceDocument => ({
  id,
  name: `${id}.pdf`,
  filePath: '',
  fileSize: 1024,
  fileType: 'pdf',
  mimeType: 'application/pdf',
  pageCount: 2,
  createdAt: '',
});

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

class TestOffscreenCanvas {
  private canvas;
  constructor(width: number, height: number) {
    this.canvas = createCanvas(width, height);
  }
  get width() {
    return this.canvas.width;
  }
  set width(value: number) {
    this.canvas.width = value;
  }
  get height() {
    return this.canvas.height;
  }
  set height(value: number) {
    this.canvas.height = value;
  }
  getContext() {
    return this.canvas.getContext('2d');
  }
  async convertToBlob() {
    return new Blob([new Uint8Array(await this.canvas.encode('png'))], { type: 'image/png' });
  }
}

async function renderPdfPage(bytes: Uint8Array, pageNumber = 1) {
  (globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = await import(
    'pdfjs-dist/legacy/build/pdf.worker.mjs'
  );
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    CanvasFactory: NodeTestCanvasFactory as never,
  });
  try {
    const pdf = await task.promise;
    const pdfPage = await pdf.getPage(pageNumber);
    const viewport = pdfPage.getViewport({ scale: 1 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    await pdfPage.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport }).promise;
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    await task.destroy();
  }
}

function pixelRgb(image: { data: Uint8ClampedArray; width: number }, x: number, y: number) {
  return Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 3));
}

function dispatchDrag(
  target: Element,
  type: string,
  data: {
    effectAllowed: string;
    dropEffect: string;
    setData: (type: string, value: string) => void;
    getData: (type: string) => string;
  }
) {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 20, clientY: 20 });
  Object.defineProperty(ev, 'dataTransfer', { value: data });
  act(() => {
    target.dispatchEvent(ev);
  });
  return ev;
}

describe('Selected-thumbnail-first scoping, independent step-and-repeat cells, and bookmark DnD', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
      configurable: true,
      value: vi.fn(),
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('defaults effects scope to all images and allows switching to selected thumbnails for per-page edits', async () => {
    expect(DEFAULT_EFFECTS.scope).toBe('all');

    const p1 = makePage('p1', 'd1', true);
    const p2 = makePage('p2', 'd1', false);

    useAppStore.setState({
      documents: [makeDoc('d1')],
      pages: [p1, p2],
      bookmarks: [],
      activePageId: 'p1',
      activeRibbonTab: 'effects',
      ribbonCollapsed: false,
      effects: { ...DEFAULT_EFFECTS, scope: 'selected' },
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      layout: {
        ...DEFAULT_LAYOUT,
        paperSize: 'Custom',
        customWidthMm: 200 * ptToMm,
        customHeightMm: 100 * ptToMm,
        rows: 1,
        cols: 2,
        placementMode: 'sequential',
      },
      sidebarTab: 'pages',
    });

    await act(async () => {
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(Ribbon, {
            panelMode: true,
            onOpenWatermarkPanel: () => undefined,
            onOpenBookletPanel: () => undefined,
          }),
          React.createElement(SidebarPages)
        )
      );
    });

    // Click Invert while only p1 is selected -> ONLY p1 gets inverted; p2 stays uninverted
    const invertBtn = host.querySelector<HTMLButtonElement>('[data-effects-invert-toggle]')!;
    expect(invertBtn).toBeTruthy();
    await act(async () => {
      invertBtn.click();
    });

    let state = useAppStore.getState();
    expect(state.effects.invert).toBe(false);
    expect(resolvePageEffects(state.pages[0], state.effects).effectiveInvert).toBe(true);
    expect(resolvePageEffects(state.pages[1], state.effects).effectiveInvert).toBe(false);

    // Select thumbnail p2 in Sidebar -> p1 keeps invert, p2 shows uninverted and toggling Grayscale edits ONLY p2
    const p2Card = host.querySelector<HTMLElement>('[data-page-id="p2"]')!;
    await act(async () => {
      p2Card.click();
    });
    expect(host.querySelector('[data-effects-invert-toggle]')?.getAttribute('aria-pressed')).toBe('false');

    const grayscaleCheckbox = host.querySelector<HTMLInputElement>('[data-effects-grayscale]')!;
    await act(async () => {
      grayscaleCheckbox.click();
    });

    state = useAppStore.getState();
    expect(resolvePageEffects(state.pages[0], state.effects).effectiveInvert).toBe(true);
    expect(resolvePageEffects(state.pages[0], state.effects).effectiveGrayscale).toBe(false);
    expect(resolvePageEffects(state.pages[1], state.effects).effectiveInvert).toBe(false);
    expect(resolvePageEffects(state.pages[1], state.effects).effectiveGrayscale).toBe(true);

    // Explicitly switch to Apply to All -> toggling Invert affects both when global flag flips
    const scopeSelect = host.querySelector<HTMLSelectElement>('[data-effects-scope-select]')!;
    await act(async () => {
      scopeSelect.value = 'all';
      scopeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(useAppStore.getState().effects.scope).toBe('all');
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-effects-invert-toggle]')!.click();
    });
    expect(useAppStore.getState().effects.invert).toBe(true);
  });

  it('edits repeated cells independently in step-and-repeat ("دولی") for crop, rotation, effects, and PDF export', async () => {
    const src = await PDFDocument.create();
    // Red left half, Blue right half on a 100x100 square page
    const srcPage = src.addPage([100, 100]);
    srcPage.drawRectangle({ x: 0, y: 0, width: 50, height: 100, color: rgb(1, 0, 0) });
    srcPage.drawRectangle({ x: 50, y: 0, width: 50, height: 100, color: rgb(0, 0, 1) });
    const rawBytes = await src.save();

    const doc: SourceDocument = { ...makeDoc('d-rep'), rawBytes, pageCount: 1 };
    const page = makePage('p1', 'd-rep', true);

    useAppStore.setState({
      documents: [doc],
      pages: [page],
      bookmarks: [],
      activePageId: 'p1',
      activeRibbonTab: 'effects',
      ribbonCollapsed: false,
      editScope: 'current',
      activeOccurrenceKey: null,
      cropDrafts: {},
      cellCropDrafts: {},
      effects: { ...DEFAULT_EFFECTS, scope: 'selected' },
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      canvasTool: 'move',
      viewMode: 'single',
      activeSheetIndex: 0,
      layout: {
        ...DEFAULT_LAYOUT,
        paperSize: 'Custom',
        orientation: 'landscape',
        customWidthMm: 200 * ptToMm,
        customHeightMm: 100 * ptToMm,
        rows: 1,
        cols: 2,
        placementMode: 'step-and-repeat',
        sheetOrder: 'ltr',
        duplexMode: 'none',
        autoRotateToFit: false,
        showCellBorders: false,
        marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
        horizontalGutterMm: 0,
        verticalGutterMm: 0,
      },
    });

    await act(async () => {
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(Ribbon, {
            panelMode: true,
            onOpenWatermarkPanel: () => undefined,
            onOpenBookletPanel: () => undefined,
          }),
          React.createElement(PreviewWorkspace, { onCursorMoveMm: () => undefined })
        )
      );
    });

    // GlobalScopeBar in PreviewWorkspace toolbar is active in single-cell ('current') mode
    const scopeBar = host.querySelector('[data-global-scope-bar]');
    expect(scopeBar).toBeTruthy();
    expect(scopeBar?.getAttribute('data-active-scope')).toBe('current');
    expect(scopeBar?.querySelector('[data-scope-option="current"]')?.getAttribute('aria-checked')).toBe('true');

    // Click the 2nd repeated cell on canvas -> sets activeOccurrenceKey to 2nd cell
    const repeatedNodes = host.querySelectorAll('[data-canvas-page-id="p1"]');
    expect(repeatedNodes).toHaveLength(2);
    const secondContent = repeatedNodes[1].querySelector<HTMLElement>('[data-page-content]')!;
    await act(async () => {
      secondContent.click();
    });

    const occ2 = useAppStore.getState().activeOccurrenceKey!;
    expect(occ2).toBeTruthy();
    const initialSheets = computeImpositionSheets(useAppStore.getState().pages, useAppStore.getState().layout);
    const occ1 = initialSheets[0].cells[0].occurrenceKey!;
    expect(occ2).not.toBe(occ1);

    // Apply Invert via Ribbon -> since step-and-repeat + editScope === 'current', ONLY cell 2 is inverted!
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-effects-invert-toggle]')!.click();
    });
    // Also rotate ONLY cell 2 by 90° and crop ONLY cell 2 to left half (crop right 0.5)
    act(() => {
      useAppStore.getState().rotateCell('p1', occ2, 90);
      useAppStore.getState().applyCellCrop('p1', occ2, { top: 0, right: 0.5, bottom: 0, left: 0 });
    });

    const afterState = useAppStore.getState();
    const afterSheets = computeImpositionSheets(afterState.pages, afterState.layout);
    expect(afterSheets[0].cells[0].cellEffects?.invert).toBeUndefined();
    expect(afterSheets[0].cells[1].cellEffects?.invert).toBe(true);
    expect(afterSheets[0].cells[0].cellRotationDelta ?? 0).toBe(0);
    expect(afterSheets[0].cells[1].cellRotationDelta).toBe(90);
    expect(afterSheets[0].cells[0].cropBoxMm).toBeUndefined();
    expect(afterSheets[0].cells[1].cropBoxMm?.right).toBeCloseTo(50 * ptToMm, 1);

    // Export imposed PDF and verify pixel colors differ per repeated cell!
    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas);
    vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
      const img = await loadImage(Buffer.from(await blob.arrayBuffer()));
      return Object.assign(img, { close: () => {} });
    });

    const pdfBytes = await exportImposedPdf({
      documents: afterState.documents,
      pages: afterState.pages,
      layout: afterState.layout,
      effects: afterState.effects,
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      userName: 'test',
    });
    const rendered = await renderPdfPage(pdfBytes, 1);
    // Cell 1 (x=0..100): untouched red left half (255,0,0) and blue right half (0,0,255)
    expect(pixelRgb(rendered, 25, 50)).toEqual([255, 0, 0]);
    expect(pixelRgb(rendered, 75, 50)).toEqual([0, 0, 255]);
    // Cell 2 (x=100..200): cropped to red half AND inverted -> Cyan (0, 255, 255)!
    expect(pixelRgb(rendered, 150, 50)).toEqual([0, 255, 255]);

    // Switching GlobalScopeBar to Selected affects all repeats via page override
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-global-scope-bar] [data-scope-option="selected"]')!.click();
    });
    expect(useAppStore.getState().editScope).toBe('selected');

    // Resetting ONLY cell 2 preserves nothing extra on cell 1
    act(() => {
      useAppStore.getState().resetCellGeometry('p1', occ2);
    });
    expect(useAppStore.getState().layout.cellOverrides?.[occ2]?.cropBoxMm).toBeUndefined();
    expect(useAppStore.getState().layout.cellOverrides?.[occ2]?.rotationDelta).toBeUndefined();
  });

  it('transfers single and multi-selected thumbnails between bookmarks via drag-and-drop with Undo/Redo', async () => {
    const d1 = makeDoc('d1');
    const d2 = makeDoc('d2');
    const pages: PageItem[] = [
      makePage('p1', 'd1', true, 'bm-1'),
      makePage('p2', 'd1', false, 'bm-1'),
      makePage('p3', 'd2', false, 'bm-2'),
      makePage('p4', 'd2', false, 'bm-2'),
    ];
    const bookmarks: BookmarkItem[] = [
      {
        id: 'bm-1',
        documentId: 'd1',
        documentIds: ['d1'],
        pageIds: ['p1', 'p2'],
        title: 'فصل اول',
        level: 0,
        pageIndex: 0,
        targetPageId: 'p1',
        itemCount: 2,
      },
      {
        id: 'bm-2',
        documentId: 'd2',
        documentIds: ['d2'],
        pageIds: ['p3', 'p4'],
        title: 'فصل دوم',
        level: 0,
        pageIndex: 2,
        targetPageId: 'p3',
        itemCount: 2,
      },
    ];

    useAppStore.setState({
      documents: [d1, d2],
      pages,
      bookmarks,
      sidebarTab: 'pages',
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      layout: { ...DEFAULT_LAYOUT },
    });

    await act(async () => {
      root.render(React.createElement(SidebarPages));
    });

    const storePayload: Record<string, string> = {};
    const transfer = {
      effectAllowed: 'none',
      dropEffect: 'none',
      setData: (type: string, val: string) => {
        storePayload[type] = val;
      },
      getData: (type: string) => storePayload[type] ?? '',
    };

    // Multi-select p1 and p2 via Ctrl-click
    const cardP1 = host.querySelector<HTMLElement>('[data-page-id="p1"]')!;
    const cardP2 = host.querySelector<HTMLElement>('[data-page-id="p2"]')!;
    await act(async () => {
      cardP2.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    });
    expect(
      useAppStore
        .getState()
        .pages.filter((p) => p.isHighlighted)
        .map((p) => p.id)
    ).toEqual(['p1', 'p2']);

    // Start dragging p1 (carries [p1, p2] together) and drop onto bm-2 card in Bookmarks panel
    dispatchDrag(cardP1, 'dragstart', transfer);

    const quickDropBm2 = host.querySelector<HTMLElement>('[data-quick-bookmark-drop="bm-2"]');
    expect(quickDropBm2).toBeTruthy();

    const bm2Card = host.querySelector<HTMLElement>('[data-bookmark-id="bm-2"]')!;
    expect(bm2Card).toBeTruthy();

    dispatchDrag(bm2Card, 'dragover', transfer);
    expect(bm2Card.getAttribute('data-bookmark-drop-active')).toBe('true');

    dispatchDrag(bm2Card, 'drop', transfer);

    let after = useAppStore.getState();
    expect(after.pages.find((p) => p.id === 'p1')?.bookmarkId).toBe('bm-2');
    expect(after.pages.find((p) => p.id === 'p2')?.bookmarkId).toBe('bm-2');
    // Original source document link stays intact for high-res rendering & export
    expect(after.pages.find((p) => p.id === 'p1')?.documentId).toBe('d1');
    const updatedBm1 = after.bookmarks.find((b) => b.id === 'bm-1')!;
    const updatedBm2 = after.bookmarks.find((b) => b.id === 'bm-2')!;
    expect(updatedBm1.itemCount).toBe(0);
    expect(updatedBm1.pageIds).toEqual([]);
    expect(updatedBm2.itemCount).toBe(4);
    expect(updatedBm2.pageIds).toEqual(['p3', 'p4', 'p1', 'p2']);

    // Sidebar Pages tab now renders all 4 thumbnails inside bm-2 group!
    const bm2Group = host.querySelector<HTMLElement>('[data-document-group="bm-2"]')!;
    expect(bm2Group.querySelectorAll('[data-page-id]')).toHaveLength(4);

    // Undo restores both pages back to bm-1, Redo transfers them back to bm-2
    act(() => useAppStore.getState().undo());
    after = useAppStore.getState();
    expect(after.pages.find((p) => p.id === 'p1')?.bookmarkId).toBe('bm-1');
    expect(after.bookmarks.find((b) => b.id === 'bm-1')?.itemCount).toBe(2);
    expect(after.bookmarks.find((b) => b.id === 'bm-2')?.itemCount).toBe(2);

    act(() => useAppStore.getState().redo());
    after = useAppStore.getState();
    expect(after.pages.find((p) => p.id === 'p1')?.bookmarkId).toBe('bm-2');
    expect(after.bookmarks.find((b) => b.id === 'bm-2')?.itemCount).toBe(4);
  });

  it('keeps duplicated/array/blank pages inside the same group without splitting and allows dragging between groups in Pages tab', async () => {
    const d1 = makeDoc('d1');
    const d2 = makeDoc('d2');
    const p1 = makePage('p1', 'd1', true, 'bm-1');
    const p2 = makePage('p2', 'd2', false, 'bm-2');
    const bookmarks: BookmarkItem[] = [
      {
        id: 'bm-1',
        documentId: 'd1',
        documentIds: ['d1'],
        pageIds: ['p1'],
        title: 'Group 1',
        level: 0,
        pageIndex: 0,
        targetPageId: 'p1',
        itemCount: 1,
      },
      {
        id: 'bm-2',
        documentId: 'd2',
        documentIds: ['d2'],
        pageIds: ['p2'],
        title: 'Group 2',
        level: 0,
        pageIndex: 1,
        targetPageId: 'p2',
        itemCount: 1,
      },
    ];

    useAppStore.setState({
      documents: [d1, d2],
      pages: [p1, p2],
      bookmarks,
      sidebarTab: 'pages',
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      layout: { ...DEFAULT_LAYOUT },
    });

    await act(async () => {
      root.render(React.createElement(SidebarPages));
    });

    // Duplicating or making an array must keep ALL copies in bm-1 (still 2 document groups total, NOT 3)
    act(() => {
      useAppStore.getState().makePagesArray(['p1'], 3);
    });
    expect(host.querySelectorAll('[data-document-group]')).toHaveLength(2);
    const bm1Group = host.querySelector<HTMLElement>('[data-document-group="bm-1"]')!;
    expect(bm1Group.querySelectorAll('[data-page-id]')).toHaveLength(3);

    // Group + duplicate button adds another copy inside the same group
    const dupLastBtn = bm1Group.querySelector<HTMLButtonElement>('[data-group-duplicate-last]')!;
    expect(dupLastBtn).toBeTruthy();
    await act(async () => {
      dupLastBtn.click();
    });
    expect(bm1Group.querySelectorAll('[data-page-id]')).toHaveLength(4);
    expect(host.querySelectorAll('[data-document-group]')).toHaveLength(2);

    // Highlight p1 and drag it directly onto bm-2 group container in Pages tab
    const storePayload: Record<string, string> = {};
    const transfer = {
      effectAllowed: 'none',
      dropEffect: 'none',
      setData: (type: string, val: string) => {
        storePayload[type] = val;
      },
      getData: (type: string) => storePayload[type] ?? '',
    };
    const cardP1 = bm1Group.querySelector<HTMLElement>('[data-page-id="p1"]')!;
    await act(async () => {
      cardP1.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    dispatchDrag(cardP1, 'dragstart', transfer);

    const bm2Group = host.querySelector<HTMLElement>('[data-document-group="bm-2"]')!;
    dispatchDrag(bm2Group, 'dragover', transfer);
    expect(bm2Group.getAttribute('data-group-drop-active')).toBe('true');
    dispatchDrag(bm2Group, 'drop', transfer);

    expect(useAppStore.getState().pages.find((p) => p.id === 'p1')?.bookmarkId).toBe('bm-2');
    expect(host.querySelector('[data-document-group="bm-1"]')!.querySelectorAll('[data-page-id]')).toHaveLength(3);
    expect(host.querySelector('[data-document-group="bm-2"]')!.querySelectorAll('[data-page-id]')).toHaveLength(2);
  });
});
