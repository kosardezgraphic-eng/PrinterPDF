// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageItem, PrinterInfo, SourceDocument } from '@shared/models';
import { DEFAULT_LAYOUT, useAppStore } from '../store/useAppStore';
import { ipcBridge } from './ipcBridge';
import { ModalsAndToasts } from '../components/Modals';
import { PreviewWorkspace } from '../components/PreviewWorkspace';

function makePrinter(paperSize: 'A4' | 'A3' = 'A4'): PrinterInfo {
  const isA3 = paperSize === 'A3';
  return {
    name: 'Studio Printer',
    driverName: 'Studio Printer',
    portName: 'USB001',
    status: 'Ready',
    isDefault: true,
    isNetwork: false,
    isVirtual: false,
    jobsInQueue: 0,
    capabilities: {
      supportsColor: true,
      supportsDuplex: true,
      supportsCollate: true,
      supportedPapers: ['A4', 'A3'],
      paperOptions: [
        { id: 'A4', name: 'ISO A4', widthMm: 210, heightMm: 297, rawKind: 9 },
        { id: 'A3', name: 'ISO A3', widthMm: 297, heightMm: 420, rawKind: 8 },
      ],
      supportedTrays: ['Auto Select', 'Tray 1'],
      supportedMediaTypes: ['Plain Paper'],
      supportedDpi: [300, 600],
      supportedQualities: ['draft', 'normal', 'high'],
      maxCopies: 99,
    },
    activeProfile: {
      printerName: 'Studio Printer',
      paperSize,
      paperName: isA3 ? 'ISO A3' : 'ISO A4',
      paperWidthMm: isA3 ? 297 : 210,
      paperHeightMm: isA3 ? 420 : 297,
      orientation: 'portrait',
      duplexMode: 'short-edge',
      tray: 'Tray 1',
      mediaType: 'Plain Paper',
      colorMode: 'color',
      dpi: 300,
      quality: 'normal',
      collate: true,
    },
  };
}

function makePage(id: string, sourcePageNumber: number): PageItem {
  return {
    id,
    documentId: 'doc-1',
    documentName: 'booklet.pdf',
    sourcePageNumber,
    widthMm: 148,
    heightMm: 210,
    rotation: 0,
    selectedForPrint: true,
    isHighlighted: id === 'p1',
    isBlankPage: false,
    colorProfile: 'color',
    inkCoveragePercent: 25,
    thumbnailDataUrl: '',
  };
}

describe('print speed, progress size label, backdrop watermark, and booklet paper size', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const pdf = await PDFDocument.create();
    for (let i = 0; i < 4; i++) {
      pdf.addPage([420, 595]);
    }
    const rawBytes = await pdf.save();
    const doc: SourceDocument = {
      id: 'doc-1',
      name: 'booklet.pdf',
      filePath: 'booklet.pdf',
      fileSize: rawBytes.byteLength,
      fileType: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 4,
      rawBytes,
      createdAt: new Date().toISOString(),
      collapsed: false,
    };
    useAppStore.setState({
      documents: [doc],
      pages: [makePage('p1', 1), makePage('p2', 2), makePage('p3', 3), makePage('p4', 4)],
      printers: [makePrinter('A4')],
      selectedPrinterName: 'Studio Printer',
      layout: {
        ...DEFAULT_LAYOUT,
        paperSize: 'A3',
        orientation: 'landscape',
        booklet: {
          enabled: true,
          direction: 'rtl',
          signatureSize: 4,
          spineWidthMm: 2,
          creepMm: 0,
          duplexMode: 'short-edge',
          outerMarginMm: 5,
          compensateCreep: false,
        },
      },
      printProgress: null,
      spoolerJobs: [],
      toasts: [],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends booklet job at the exact printer paper size (A4) even if layout paperSize was A3, and finishes without waiting on listSpoolerJobs', async () => {
    const submitSpy = vi.spyOn(ipcBridge, 'submitPrintJob').mockResolvedValue({
      jobId: 77,
      printerName: 'Studio Printer',
      documentTitle: 'booklet.pdf',
      userName: 'operator',
      status: 'Spooling',
      totalPages: 2,
      pagesPrinted: 0,
      sizeBytes: 2048,
      priority: 1,
      submittedAt: new Date().toISOString(),
    });
    // Never-resolving spooler list query must NOT delay completed status
    let resolveList: (() => void) | undefined;
    vi.spyOn(ipcBridge, 'listSpoolerJobs').mockImplementation(
      () =>
        new Promise((res) => {
          resolveList = () => res([]);
        })
    );

    await useAppStore.getState().submitPrintJob({
      printerName: 'Studio Printer',
      jobTitle: 'booklet.pdf',
      copies: 1,
      collate: true,
      pageRangeMode: 'all-selected',
      customRangeText: '',
      oddEvenFilter: 'all',
      reverseOrder: false,
      duplexMode: 'short-edge',
      scaleMode: 'fit',
      dpi: 300,
      colorMode: 'color',
      tray: 'Tray 1',
      silent: true,
      paperSize: 'A4',
      paperName: 'ISO A4',
      paperWidthMm: 210,
      paperHeightMm: 297,
      orientation: 'landscape',
    });

    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [req, _sheetCount, pdfBytes] = submitSpy.mock.calls[0];
    expect(req.paperSize).toBe('A4');
    expect(req.paperName).toBe('ISO A4');
    expect(Math.round(req.paperWidthMm ?? 0)).toBe(210);
    expect(Math.round(req.paperHeightMm ?? 0)).toBe(297);

    // Imposed booklet PDF must also be A4 (297 x 210 mm = ~842 x 595 pt), never A3 (~1191 x 842 pt)
    const pdfDoc = await PDFDocument.load(pdfBytes as Uint8Array);
    const firstSize = pdfDoc.getPage(0).getSize();
    const longMm = (Math.max(firstSize.width, firstSize.height) / 72) * 25.4;
    const shortMm = (Math.min(firstSize.width, firstSize.height) / 72) * 25.4;
    expect(longMm).toBeGreaterThan(295);
    expect(longMm).toBeLessThan(299);
    expect(shortMm).toBeGreaterThan(208);
    expect(shortMm).toBeLessThan(212);

    const progress = useAppStore.getState().printProgress;
    expect(progress?.stage).toBe('completed');
    expect(progress?.paperSize).toBe('ISO A4');
    expect(progress?.paperWidthMm).toBe(210);
    expect(progress?.paperHeightMm).toBe(297);

    resolveList?.();
  });

  it('renders paper size in the Print Progress dialog and large faint watermark behind the sheet', () => {
    useAppStore.setState({
      layout: { ...DEFAULT_LAYOUT, paperSize: 'A4', orientation: 'portrait' },
      printProgress: {
        active: true,
        jobTitle: 'Invoice.pdf',
        printerName: 'Studio Printer',
        stage: 'sending',
        percent: 80,
        currentSheet: 1,
        totalSheets: 2,
        paperSize: 'A4',
        paperWidthMm: 210,
        paperHeightMm: 297,
      },
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      root.render(React.createElement(ModalsAndToasts));
    });
    const sizeLabel = container.querySelector('[data-print-progress-paper-size]');
    expect(sizeLabel?.textContent).toContain('A4');
    expect(sizeLabel?.textContent).toContain('210×297 mm');

    act(() => {
      root.render(React.createElement(PreviewWorkspace));
    });
    const watermark = container.querySelector('[data-paper-size-watermark]');
    expect(watermark).toBeTruthy();
    expect(watermark?.textContent).toContain('A4');
    expect(watermark?.textContent).toContain('210 × 297 mm');

    act(() => root.unmount());
    container.remove();
  });
});
