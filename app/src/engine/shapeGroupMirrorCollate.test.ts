// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream, rgb } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PageItem,
  PageOverlayShape,
  PrinterInfo,
  PrintJobRequest,
  SourceDocument,
} from '@shared/models';
import {
  computeOverlayGroupBounds,
  resolveGroupMoveUpdates,
  resolveGroupResizeUpdates,
  resolveMultiOverlayAlignUpdates,
} from './alignEngine';
import { buildCollatedSheetIndices, exportImposedPdf } from './pdfService';
import { getDefaultPageNumberSettings, getDefaultWatermarkSettings } from './watermarkEngine';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';
import { ShapeControlPanel } from '../components/ShapeControlPanel';
import { PreviewWorkspace } from '../components/PreviewWorkspace';
import { TopToolRibbon } from '../components/TopToolRibbon';
import { QuickBar } from '../components/QuickBar';
import { ModalsAndToasts } from '../components/Modals';

const basePage = (id = 'p1', num = 1): PageItem => ({
  id,
  documentId: 'doc-1',
  documentName: 'sample.pdf',
  sourcePageNumber: num,
  widthMm: 200,
  heightMm: 300,
  rotation: 0,
  selectedForPrint: true,
  isHighlighted: true,
  isBlankPage: false,
  colorProfile: 'color',
  inkCoveragePercent: 10,
});

const makeShape = (
  id: string,
  xPercent: number,
  yPercent: number,
  widthPercent = 20,
  heightPercent = 10,
  over: Partial<PageOverlayShape> = {}
): PageOverlayShape => ({
  id,
  kind: 'shape',
  type: 'rectangle',
  target: 'page',
  targetScope: 'current',
  targetPageIds: ['p1'],
  targetSheetIndex: 1,
  xPercent,
  yPercent,
  widthPercent,
  heightPercent,
  opacity: 1,
  rotation: 0,
  fillColor: '#0ea5e9',
  strokeColor: '#000000',
  strokeWidth: 1,
  strokeStyle: 'solid',
  borderRadius: 0,
  ...over,
});

const samplePrinter: PrinterInfo = {
  name: 'PrintStudio Transfer Printer',
  driverName: 'PS Driver',
  portName: 'USB001',
  isDefault: true,
  isNetwork: false,
  isVirtual: false,
  status: 'Ready',
  jobsInQueue: 0,
  capabilities: {
    supportedPapers: ['A4'],
    paperOptions: [{ id: 'A4', name: 'A4', widthMm: 210, heightMm: 297 }],
    supportedTrays: ['Auto Select'],
    supportedDpi: [600],
    supportedMediaTypes: ['Plain Paper'],
    supportedQualities: ['normal'],
    supportsColor: true,
    supportsDuplex: true,
    supportsCollate: true,
    supportsBorderless: false,
    supportsStaple: false,
    maxCopies: 99,
  },
  activeProfile: {
    printerName: 'PrintStudio Transfer Printer',
    paperSize: 'A4',
    paperName: 'A4',
    paperWidthMm: 210,
    paperHeightMm: 297,
    orientation: 'portrait',
    duplexMode: 'none',
    tray: 'Auto Select',
    dpi: 600,
    mediaType: 'Plain Paper',
    quality: 'normal',
    colorMode: 'color',
    collate: true,
    borderless: false,
  },
};

function pointerEvent(
  type: string,
  clientX: number,
  clientY: number,
  opts: { shiftKey?: boolean; ctrlKey?: boolean } = {}
): MouseEvent {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    button: 0,
    shiftKey: Boolean(opts.shiftKey),
    ctrlKey: Boolean(opts.ctrlKey),
  });
  Object.defineProperties(ev, {
    pointerId: { value: 1 },
    pointerType: { value: 'mouse' },
  });
  return ev;
}

describe('Shape Multi-Align, Shape Grouping, Mirror Print, and Copies + Collate', () => {
  let root: Root;
  let host: HTMLDivElement;
  const initialStore = useAppStore.getState();

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
      configurable: true,
      value: vi.fn(),
    });
    if (!globalThis.requestAnimationFrame) {
      globalThis.requestAnimationFrame = (cb) => window.setTimeout(() => cb(performance.now()), 0);
      globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
    }
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    useAppStore.setState({
      appMode: 'studio',
      documents: [],
      pages: [basePage('p1', 1)],
      overlays: [],
      selectedOverlayId: null,
      selectedOverlayIds: [],
      textEdit: null,
      printers: [samplePrinter],
      selectedPrinterName: samplePrinter.name,
      quickPrintCopies: 1,
      quickPrintCollate: true,
      pendingDuplexPrint: null,
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      layout: {
        ...DEFAULT_LAYOUT,
        paperSize: 'Custom',
        customWidthMm: 200,
        customHeightMm: 300,
        rows: 1,
        cols: 1,
        duplexMode: 'none',
        marginMode: 'custom',
        marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
        horizontalGutterMm: 0,
        verticalGutterMm: 0,
        autoRotateToFit: false,
        showCellBorders: false,
        rulerGuides: [],
        mirrorPrint: false,
      },
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      activePageId: 'p1',
      activeSheetIndex: 0,
      viewMode: 'single',
      canvasTool: 'move',
      showPrintModal: false,
      toasts: [],
      submitPrintJob: initialStore.submitPrintJob,
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    useAppStore.setState({
      overlays: [],
      selectedOverlayId: null,
      selectedOverlayIds: [],
      submitPrintJob: initialStore.submitPrintJob,
    });
  });

  it('alignEngine computes union bounds, 6-direction multi-overlay alignments, group move, and group resize', () => {
    const s1 = makeShape('s1', 10, 20, 20, 10);
    const s2 = makeShape('s2', 50, 40, 30, 20);

    const bounds = computeOverlayGroupBounds([s1, s2]);
    expect(bounds).toEqual({ xPercent: 10, yPercent: 20, widthPercent: 70, heightPercent: 40 });

    const leftAligned = resolveMultiOverlayAlignUpdates(undefined, [s1, s2], 'left');
    expect(leftAligned.find((u) => u.id === 's1')?.patch.xPercent).toBe(10);
    expect(leftAligned.find((u) => u.id === 's2')?.patch.xPercent).toBe(10);

    const rightAligned = resolveMultiOverlayAlignUpdates(undefined, [s1, s2], 'right');
    // union right = 80 -> s1 (w=20) moves to x=60, s2 (w=30) stays at x=50
    expect(rightAligned.find((u) => u.id === 's1')?.patch.xPercent).toBe(60);
    expect(rightAligned.find((u) => u.id === 's2')?.patch.xPercent).toBe(50);

    const hCenter = resolveMultiOverlayAlignUpdates(undefined, [s1, s2], 'hcenter');
    // union center = 45 -> s1 moves to 35, s2 moves to 30
    expect(hCenter.find((u) => u.id === 's1')?.patch.xPercent).toBe(35);
    expect(hCenter.find((u) => u.id === 's2')?.patch.xPercent).toBe(30);

    const topAligned = resolveMultiOverlayAlignUpdates(undefined, [s1, s2], 'top');
    expect(topAligned.every((u) => u.patch.yPercent === 20)).toBe(true);

    const vMiddle = resolveMultiOverlayAlignUpdates(undefined, [s1, s2], 'vcenter');
    // union vertical center = 40 -> s1 (h=10) moves to 35, s2 (h=20) moves to 30
    expect(vMiddle.find((u) => u.id === 's1')?.patch.yPercent).toBe(35);
    expect(vMiddle.find((u) => u.id === 's2')?.patch.yPercent).toBe(30);

    const bottomAligned = resolveMultiOverlayAlignUpdates(undefined, [s1, s2], 'bottom');
    // union bottom = 60 -> s1 (h=10) moves to 50, s2 (h=20) moves to 40
    expect(bottomAligned.find((u) => u.id === 's1')?.patch.yPercent).toBe(50);
    expect(bottomAligned.find((u) => u.id === 's2')?.patch.yPercent).toBe(40);

    const moved = resolveGroupMoveUpdates([s1, s2], 5, -5);
    expect(moved[0]?.patch).toEqual({ xPercent: 15, yPercent: 15 });
    expect(moved[1]?.patch).toEqual({ xPercent: 55, yPercent: 35 });

    const resized = resolveGroupResizeUpdates(
      [s1, s2],
      bounds!,
      { xPercent: 10, yPercent: 20, widthPercent: 140, heightPercent: 80 }
    );
    // Double group size from anchor (10,20): s1 stays at (10,20) with 40x20, s2 moves to (90,60) with 60x40
    expect(resized.find((r) => r.id === 's1')?.patch).toEqual({
      xPercent: 10,
      yPercent: 20,
      widthPercent: 40,
      heightPercent: 20,
    });
    expect(resized.find((r) => r.id === 's2')?.patch).toEqual({
      xPercent: 90,
      yPercent: 60,
      widthPercent: 60,
      heightPercent: 40,
    });
  });

  it('provides Multi-Shape Alignment Toolbar and Grouping controls inside ShapeControlPanel', () => {
    const s1 = makeShape('s1', 10, 10, 20, 10);
    const s2 = makeShape('s2', 60, 40, 20, 20);
    useAppStore.setState({
      overlays: [s1, s2],
      selectedOverlayId: 's1',
      selectedOverlayIds: ['s1'],
    });

    act(() => root.render(React.createElement(ShapeControlPanel)));

    // Initially only 1 shape is selected -> multi-align buttons disabled
    const alignLeftBtn = host.querySelector<HTMLButtonElement>('[data-shape-multi-align="left"]')!;
    const groupBtn = host.querySelector<HTMLButtonElement>('[data-shape-group]')!;
    expect(alignLeftBtn.disabled).toBe(true);
    expect(groupBtn.disabled).toBe(true);

    // Check second shape layer to multi-select both
    const check2 = host.querySelector<HTMLInputElement>('[data-shape-layer-check="s2"]')!;
    act(() => check2.click());
    expect(useAppStore.getState().selectedOverlayIds).toEqual(['s1', 's2']);
    expect(alignLeftBtn.disabled).toBe(false);
    expect(groupBtn.disabled).toBe(false);

    // Align Right via panel toolbar -> both align right edges to 80% (60% xPercent)
    act(() => host.querySelector<HTMLButtonElement>('[data-shape-multi-align="right"]')!.click());
    let current = useAppStore.getState().overlays as PageOverlayShape[];
    expect(current.find((s) => s.id === 's1')?.xPercent).toBeCloseTo(60, 2);
    expect(current.find((s) => s.id === 's2')?.xPercent).toBeCloseTo(60, 2);

    // Undo restores previous alignment atomically
    act(() => useAppStore.getState().undo());
    current = useAppStore.getState().overlays as PageOverlayShape[];
    expect(current.find((s) => s.id === 's1')?.xPercent).toBeCloseTo(10, 2);

    // Align V-Middle -> s1 moves to 30% ((10..60 center=35) - 10/2)
    act(() => host.querySelector<HTMLButtonElement>('[data-shape-multi-align="vcenter"]')!.click());
    current = useAppStore.getState().overlays as PageOverlayShape[];
    expect(current.find((s) => s.id === 's1')?.yPercent).toBeCloseTo(30, 2);
    expect(current.find((s) => s.id === 's2')?.yPercent).toBeCloseTo(25, 2);

    // Group selected shapes
    act(() => groupBtn.click());
    current = useAppStore.getState().overlays as PageOverlayShape[];
    const g1 = current.find((s) => s.id === 's1')?.groupId;
    const g2 = current.find((s) => s.id === 's2')?.groupId;
    expect(g1).toBeTruthy();
    expect(g1).toBe(g2);

    // Selecting single shape ID via selectOverlay automatically selects the whole group
    act(() => useAppStore.getState().selectOverlay('s1'));
    expect(useAppStore.getState().selectedOverlayIds.sort()).toEqual(['s1', 's2']);

    // Ungroup clears groupId
    act(() => host.querySelector<HTMLButtonElement>('[data-shape-ungroup]')!.click());
    current = useAppStore.getState().overlays as PageOverlayShape[];
    expect(current.find((s) => s.id === 's1')?.groupId).toBeUndefined();
    expect(current.find((s) => s.id === 's2')?.groupId).toBeUndefined();
  });

  it('moves and resizes grouped shapes together as one unit on the preview canvas', () => {
    const s1 = makeShape('s1', 10, 10, 20, 10, { groupId: 'grp-1' });
    const s2 = makeShape('s2', 30, 20, 20, 20, { groupId: 'grp-1' });
    useAppStore.setState({
      overlays: [s1, s2],
      selectedOverlayId: 's1',
      selectedOverlayIds: ['s1', 's2'],
    });

    act(() => root.render(React.createElement(PreviewWorkspace, { onCursorMoveMm: () => {} })));

    const sheetCanvas = host.querySelector<HTMLElement>('[data-sheet-canvas-index="0"]')!;
    const canvasW = parseFloat(sheetCanvas.style.width) || 200;
    const canvasH = parseFloat(sheetCanvas.style.height) || 300;
    vi.spyOn(sheetCanvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: canvasW,
      bottom: canvasH,
      width: canvasW,
      height: canvasH,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const groupBox = host.querySelector<HTMLElement>('[data-overlay-group-box]')!;
    expect(groupBox).toBeTruthy();
    expect(groupBox.getAttribute('data-group-id')).toBe('grp-1');

    // Drag s1 by 10% of sheet width and 10% of sheet height -> BOTH s1 and s2 move!
    const el1 = host.querySelector<HTMLElement>('[data-overlay-id="s1"]')!;
    vi.spyOn(el1, 'getBoundingClientRect').mockReturnValue({
      left: canvasW * 0.1,
      top: canvasH * 0.1,
      right: canvasW * 0.3,
      bottom: canvasH * 0.2,
      width: canvasW * 0.2,
      height: canvasH * 0.1,
      x: canvasW * 0.1,
      y: canvasH * 0.1,
      toJSON: () => ({}),
    } as DOMRect);

    act(() => el1.dispatchEvent(pointerEvent('pointerdown', 20, 20)));
    act(() => el1.dispatchEvent(pointerEvent('pointermove', 20 + canvasW * 0.1, 20 + canvasH * 0.1)));
    act(() => el1.dispatchEvent(pointerEvent('pointerup', 20 + canvasW * 0.1, 20 + canvasH * 0.1)));

    let moved = useAppStore.getState().overlays as PageOverlayShape[];
    expect(moved.find((s) => s.id === 's1')?.xPercent).toBeCloseTo(20, 1);
    expect(moved.find((s) => s.id === 's2')?.xPercent).toBeCloseTo(40, 1);
    expect(moved.find((s) => s.id === 's1')?.yPercent).toBeCloseTo(20, 1);
    expect(moved.find((s) => s.id === 's2')?.yPercent).toBeCloseTo(30, 1);

    // Resize via group SE handle -> widens union by +50% and stretches both children proportionally
    const seHandle = host.querySelector<HTMLButtonElement>('[data-group-resize="se"]')!;
    expect(seHandle).toBeTruthy();
    // Union was x:20..60 (w=40), y:20..50 (h=30). Drag +20% width & +15% height => 1.5x scale
    act(() => seHandle.dispatchEvent(pointerEvent('pointerdown', canvasW * 0.6, canvasH * 0.5)));
    act(() => seHandle.dispatchEvent(pointerEvent('pointermove', canvasW * 0.8, canvasH * 0.65)));
    act(() => seHandle.dispatchEvent(pointerEvent('pointerup', canvasW * 0.8, canvasH * 0.65)));

    moved = useAppStore.getState().overlays as PageOverlayShape[];
    expect(moved.find((s) => s.id === 's1')?.widthPercent).toBeGreaterThan(25);
    expect(moved.find((s) => s.id === 's2')?.widthPercent).toBeGreaterThan(25);
  });

  it('toggles Mirror Print across ribbon, live preview, PrintModal, and writes mirrored PDF graphics stream', async () => {
    act(() =>
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(TopToolRibbon),
          React.createElement(PreviewWorkspace, { onCursorMoveMm: () => {} })
        )
      )
    );

    expect(useAppStore.getState().layout.mirrorPrint).toBe(false);
    expect(host.querySelector('[data-mirror-preview]')?.getAttribute('data-mirror-preview')).toBe('false');

    const mirrorRibbonBtn = host.querySelector<HTMLButtonElement>('[data-ribbon-tool="mirror-print"]')!;
    expect(mirrorRibbonBtn).toBeTruthy();
    act(() => mirrorRibbonBtn.click());

    expect(useAppStore.getState().layout.mirrorPrint).toBe(true);
    const mirrorLayer = host.querySelector<HTMLElement>('[data-mirror-preview="true"]')!;
    expect(mirrorLayer).toBeTruthy();
    expect(mirrorLayer.style.transform).toBe('scaleX(-1)');
    expect(host.querySelector('[data-sheet-mirror-badge]')).toBeTruthy();

    // Verify exported PDF contains horizontal mirror transformation matrix (-1 0 0 1 widthPt 0 cm)
    const src = await PDFDocument.create();
    const p = src.addPage([200, 300]);
    p.drawRectangle({ x: 20, y: 20, width: 60, height: 60, color: rgb(0.1, 0.2, 0.8) });
    const srcBytes = await src.save();
    const doc = {
      id: 'doc-1',
      name: 'transfer.pdf',
      fileType: 'pdf',
      pageCount: 1,
      rawBytes: srcBytes,
    } as unknown as SourceDocument;

    const outBytes = await exportImposedPdf({
      documents: [doc],
      pages: [
        {
          ...basePage('p1', 1),
          widthMm: (200 * 25.4) / 72,
          heightMm: (300 * 25.4) / 72,
        },
      ],
      layout: { ...useAppStore.getState().layout, mirrorPrint: true },
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: getDefaultWatermarkSettings(),
      pageNumbering: getDefaultPageNumberSettings(),
      overlays: [],
      userName: 'test',
    });

    const loaded = await PDFDocument.load(outBytes);
    const contents = loaded.getPage(0).node.Contents();
    const decodeObj = (refOrObj: unknown): string => {
      const obj = loaded.context.lookup(refOrObj as never);
      if (obj instanceof PDFRawStream) {
        return new TextDecoder().decode(decodePDFRawStream(obj).decode());
      }
      if (obj instanceof PDFArray) {
        return Array.from({ length: obj.size() }, (_, i) => decodeObj(obj.get(i))).join('\n');
      }
      return '';
    };
    const decoded = decodeObj(contents);
    expect(decoded).toContain('-1 0 0 1 ');
    expect(decoded).toContain(' cm');
  });

  it('builds collated and uncollated sheet sequences in QuickBar, PrintModal, and exported multi-copy PDFs', async () => {
    expect(buildCollatedSheetIndices(3, 2, true)).toEqual([0, 1, 2, 0, 1, 2]);
    expect(buildCollatedSheetIndices(3, 2, false)).toEqual([0, 0, 1, 1, 2, 2]);

    // Build a 2-page PDF and verify copy collation in exportImposedPdf
    const src = await PDFDocument.create();
    const p1 = src.addPage([200, 300]);
    p1.drawText('SHEET ONE', { x: 20, y: 200, size: 18 });
    const p2 = src.addPage([200, 300]);
    p2.drawText('SHEET TWO', { x: 20, y: 200, size: 18 });
    const srcBytes = await src.save();
    const doc = {
      id: 'doc-1',
      name: 'multi.pdf',
      fileType: 'pdf',
      pageCount: 2,
      rawBytes: srcBytes,
    } as unknown as SourceDocument;
    const twoPages = [basePage('p1', 1), basePage('p2', 2)];
    const baseExportOpts = useAppStore.getState().pdfExportOptions;

    const collatedPdf = await PDFDocument.load(
      await exportImposedPdf({
        documents: [doc],
        pages: twoPages,
        layout: useAppStore.getState().layout,
        effects: { ...DEFAULT_EFFECTS, enabled: false },
        watermark: getDefaultWatermarkSettings(),
        pageNumbering: getDefaultPageNumberSettings(),
        overlays: [],
        userName: 'test',
        exportOptions: { ...baseExportOpts, copies: 2, collate: true },
      })
    );
    expect(collatedPdf.getPageCount()).toBe(4);

    const uncollatedPdf = await PDFDocument.load(
      await exportImposedPdf({
        documents: [doc],
        pages: twoPages,
        layout: useAppStore.getState().layout,
        effects: { ...DEFAULT_EFFECTS, enabled: false },
        watermark: getDefaultWatermarkSettings(),
        pageNumbering: getDefaultPageNumberSettings(),
        overlays: [],
        userName: 'test',
        exportOptions: { ...baseExportOpts, copies: 2, collate: false },
      })
    );
    expect(uncollatedPdf.getPageCount()).toBe(4);

    // Compare serialized page content streams: collated repeats [A, B, A, B], uncollated repeats [A, A, B, B]
    const streamOf = (pdf: PDFDocument, idx: number) => {
      const decodeEntry = (refOrObj: unknown): string => {
        const obj = pdf.context.lookup(refOrObj as never);
        if (obj instanceof PDFRawStream) {
          return new TextDecoder().decode(decodePDFRawStream(obj).decode());
        }
        if (obj instanceof PDFArray) {
          return Array.from({ length: obj.size() }, (_, i) => decodeEntry(obj.get(i))).join('\n');
        }
        return '';
      };
      return decodeEntry(pdf.getPage(idx).node.Contents());
    };
    expect(streamOf(collatedPdf, 0)).toContain('/EmbeddedPdfPage-');
    expect(streamOf(collatedPdf, 0)).toBe(streamOf(collatedPdf, 2));
    expect(streamOf(collatedPdf, 1)).toBe(streamOf(collatedPdf, 3));
    expect(streamOf(collatedPdf, 0)).not.toBe(streamOf(collatedPdf, 1));
    expect(streamOf(uncollatedPdf, 0)).toBe(streamOf(uncollatedPdf, 1));
    expect(streamOf(uncollatedPdf, 2)).toBe(streamOf(uncollatedPdf, 3));
    expect(streamOf(uncollatedPdf, 0)).not.toBe(streamOf(uncollatedPdf, 2));

    // Verify QuickBar & PrintModal UI dispatch exact copies, collate, and mirrorPrint payload
    const submitSpy = vi.fn<(req: PrintJobRequest) => Promise<void>>(async () => {});
    useAppStore.setState({
      documents: [doc],
      pages: twoPages,
      submitPrintJob: submitSpy,
      showPrintModal: true,
      quickPrintCopies: 3,
      quickPrintCollate: true,
    });

    act(() =>
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(QuickBar),
          React.createElement(ModalsAndToasts)
        )
      )
    );

    const collateBtn = host.querySelector<HTMLButtonElement>('[data-quick-collate-toggle]')!;
    expect(collateBtn).toBeTruthy();
    act(() => collateBtn.click());
    expect(useAppStore.getState().quickPrintCollate).toBe(false);

    // Toggle Uncollated and Mirror inside PrintModal and submit
    act(() => host.querySelector<HTMLButtonElement>('[data-print-collate-mode="uncollated"]')!.click());
    act(() => host.querySelector<HTMLInputElement>('[data-print-mirror-toggle]')!.click());

    const printNowBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Silent Print') || b.textContent?.includes('Direct Spooler')
    )!;
    await act(async () => {
      printNowBtn.click();
      await Promise.resolve();
    });

    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(submitSpy.mock.calls[0]?.[0]).toMatchObject({
      copies: 3,
      collate: false,
      mirrorPrint: true,
    });
  });
});
