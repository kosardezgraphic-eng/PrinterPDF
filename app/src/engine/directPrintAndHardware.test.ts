// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageItem, PrinterInfo, SourceDocument } from '@shared/models';
import {
  buildPrinterDiagnosticsResult,
  isSharpOrLegacyPclPrinter,
  resolveAutoPortraitDuplexPlan,
  resolveCompatiblePrintPaperName,
  sanitizeDriverText,
  sanitizePrinterInfo,
} from '@shared/models';
import {
  buildApplyProfilePowerShellScript,
  buildSafeMinimalWindowsPrintPowerShellScript,
  buildWindowsPrintPowerShellScript,
  matchStandardPaperId,
} from '../../../electron/windowsPrinterFallback';
import { exportImposedPdf, parsePageRangeText, yieldPdfExportTurn } from './pdfService';
import { computeImpositionSheets, getSheetDimensionsMm } from './layoutEngine';
import { ipcBridge } from './ipcBridge';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';
import { QuickBar } from '../components/QuickBar';
import { Ribbon } from '../components/Ribbon';
import { StatusBar } from '../components/StatusBar';
import { ModalsAndToasts } from '../components/Modals';

function makePrinter(overrides?: Partial<PrinterInfo>): PrinterInfo {
  return {
    name: 'SHARP MX-M453U PCL6',
    driverName: 'SHARP MX-M453U PCL6',
    portName: 'USB001',
    isDefault: true,
    isNetwork: false,
    isVirtual: false,
    jobsInQueue: 0,
    status: 'Ready',
    capabilities: {
      supportsColor: false,
      supportsDuplex: true,
      supportedPapers: ['A4', 'A3', 'Custom'],
      paperOptions: [
        { id: 'A4', name: 'A4', widthMm: 210, heightMm: 297, rawKind: 9 },
        { id: 'A3', name: 'A3', widthMm: 297, heightMm: 420, rawKind: 8 },
        { id: 'Custom', name: 'SRA3', widthMm: 320, heightMm: 450, rawKind: 256 },
      ],
      supportedTrays: ['Auto Select', 'Tray 1', 'Tray 2', 'Bypass Tray'],
      supportedMediaTypes: ['Plain Paper', 'Heavy Paper 1', 'Transparency'],
      supportedDpi: [300, 600, 1200],
      supportedQualities: ['draft', 'normal', 'high'],
      supportsCollate: true,
      supportsStaple: true,
      supportedStapleModes: ['None', 'TopLeft', 'DualLeft'],
      supportedHolePunchModes: ['None', '2Hole'],
      supportedFoldModes: ['None'],
      supportedOutputBins: ['Main Tray', 'Finisher Bin'],
      supportsBorderless: false,
      maxCopies: 999,
    },
    activeProfile: {
      printerName: 'SHARP MX-M453U PCL6',
      paperSize: 'A4',
      paperName: 'A4',
      paperWidthMm: 210,
      paperHeightMm: 297,
      tray: 'Tray 1',
      mediaType: 'Plain Paper',
      duplexMode: 'long-edge',
      orientation: 'portrait',
      colorMode: 'monochrome',
      dpi: 600,
      quality: 'normal',
      collate: true,
      staple: 'None',
      holePunch: 'None',
      fold: 'None',
      outputBin: 'Main Tray',
      borderless: false,
    },
    ...overrides,
  };
}

function makeDoc(rawBytes?: Uint8Array): SourceDocument {
  return {
    id: 'doc-1',
    name: 'TestBook.pdf',
    filePath: '',
    fileSize: rawBytes?.byteLength ?? 1024,
    fileType: 'pdf',
    mimeType: 'application/pdf',
    pageCount: 3,
    createdAt: '2026-01-01T00:00:00Z',
    rawBytes,
  };
}

function makePage(num: number): PageItem {
  return {
    id: `page-${num}`,
    documentId: 'doc-1',
    documentName: 'TestBook.pdf',
    sourcePageNumber: num,
    widthMm: 210,
    heightMm: 297,
    rotation: 0,
    selectedForPrint: true,
    isHighlighted: num === 1,
    isBlankPage: false,
    colorProfile: 'grayscale',
    inkCoveragePercent: 12,
    thumbnailDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  };
}

describe('direct print & printer hardware integration', () => {
  beforeEach(async () => {
    const samplePdf = await PDFDocument.create();
    for (let i = 0; i < 3; i++) {
      const p = samplePdf.addPage([595, 842]);
      p.drawText(`Page ${i + 1}`, { x: 40, y: 760, size: 18 });
    }
    const pdfBytes = await samplePdf.save();

    vi.spyOn(ipcBridge, 'getPrinterMargins').mockResolvedValue({
      status: 'available',
      source: 'hardware',
      marginsMm: { top: 4.2, right: 4.2, bottom: 4.2, left: 4.2 },
    });
    vi.spyOn(ipcBridge, 'updatePrinterProfile').mockImplementation(async (name, prof) =>
      makePrinter({ name, activeProfile: prof })
    );
    vi.spyOn(ipcBridge, 'listSpoolerJobs').mockResolvedValue([]);
    useAppStore.setState({
      documents: [makeDoc(pdfBytes)],
      pages: [makePage(1), makePage(2), makePage(3)],
      printers: [makePrinter()],
      selectedPrinterName: 'SHARP MX-M453U PCL6',
      layout: { ...DEFAULT_LAYOUT },
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      toasts: [],
      spoolerJobs: [],
      showPrintModal: false,
      pendingDuplexPrint: null,
      printProgress: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('strips embedded NUL-terminated Windows heap mojibake from paper sizes and trays', () => {
    expect(sanitizeDriverText('A4\u0000븜鴉뷘鴉뷼')).toBe('A4');
    expect(sanitizeDriverText('A2 (Fit To Page)\u0000랠걊鴉랠鴉뇨')).toBe('A2 (Fit To Page)');
    expect(sanitizeDriverText('Auto Select\u0000䍩\uFFFD\u0007')).toBe('Auto Select');

    const dirtyPrinter = makePrinter({
      capabilities: {
        ...makePrinter().capabilities,
        paperOptions: [
          { id: 'A4', name: 'A4\u0000븜鴉뷘', widthMm: 210, heightMm: 297, rawKind: 9 },
          { id: 'A2', name: 'A2 (Fit To Page)\u0000랠걊鴉', widthMm: 420, heightMm: 594, rawKind: 66 },
        ],
        supportedTrays: ['Auto Select\u0000䍩...', 'Tray 1\u0000븜鴉'],
      },
      activeProfile: {
        ...makePrinter().activeProfile,
        paperName: 'A4\u0000븜鴉',
        tray: 'Auto Select\u0000䍩...',
      },
    });
    const clean = sanitizePrinterInfo(dirtyPrinter);
    expect(clean.capabilities.paperOptions?.map((p) => p.name)).toEqual([
      'A4',
      'A2 (Fit To Page)',
    ]);
    expect(clean.capabilities.supportedTrays).toEqual(['Auto Select', 'Tray 1']);
    expect(clean.activeProfile.paperName).toBe('A4');
    expect(clean.activeProfile.tray).toBe('Auto Select');
  });

  it('maps driver paper sizes and exact mm dimensions via matchStandardPaperId', () => {
    expect(matchStandardPaperId(210, 297, 'ISO A4')).toBe('A4');
    expect(matchStandardPaperId(297, 210, 'A4 Landscape')).toBe('A4');
    expect(matchStandardPaperId(420, 297, 'A3')).toBe('A3');
    expect(matchStandardPaperId(215.9, 279.4, 'Letter')).toBe('Letter');
    expect(matchStandardPaperId(320, 450, 'SRA3')).toBe('Custom');
    expect(matchStandardPaperId(undefined, undefined, 'Legal')).toBe('Legal');
  });

  it('parses custom page range expressions cleanly', () => {
    expect(parsePageRangeText('1-2, 3, 2', 5)).toEqual([1, 2, 3]);
    expect(parsePageRangeText('3-1', 5)).toEqual([3, 2, 1]);
    expect(parsePageRangeText('0, 99', 3)).toEqual([]);
  });

  it('syncs layout dimensions and imposed sheet size when selecting a printer or updating paper profile', () => {
    const sra3Printer = makePrinter({
      name: 'Production Press',
      activeProfile: {
        ...makePrinter().activeProfile,
        printerName: 'Production Press',
        paperSize: 'Custom',
        paperName: 'SRA3',
        paperWidthMm: 320,
        paperHeightMm: 450,
        orientation: 'landscape',
        duplexMode: 'short-edge',
      },
    });
    useAppStore.setState({ printers: [makePrinter(), sra3Printer] });
    useAppStore.getState().selectPrinter('Production Press');

    const layout = useAppStore.getState().layout;
    expect(layout.paperSize).toBe('Custom');
    expect(layout.orientation).toBe('landscape');
    expect(layout.duplexMode).toBe('short-edge');
    expect(getSheetDimensionsMm(layout)).toEqual({ widthMm: 450, heightMm: 320 });

    const sheets = computeImpositionSheets(useAppStore.getState().pages, layout);
    expect(sheets[0].widthMm).toBe(450);
    expect(sheets[0].heightMm).toBe(320);
  });

  it('re-applies updated driver paper size on retryPrinters even for the same printer name', async () => {
    const updatedA3 = makePrinter({
      activeProfile: {
        ...makePrinter().activeProfile,
        paperSize: 'A3',
        paperName: 'A3',
        paperWidthMm: 297,
        paperHeightMm: 420,
      },
    });
    vi.spyOn(ipcBridge, 'listPrinters').mockResolvedValue([updatedA3]);

    await useAppStore.getState().retryPrinters();
    const dims = getSheetDimensionsMm(useAppStore.getState().layout);
    expect(useAppStore.getState().layout.paperSize).toBe('A3');
    expect(dims).toEqual({ widthMm: 297, heightMm: 420 });
  });

  it('updates tray, paper size, and sheet dimensions together via updatePrinterProfile', async () => {
    await useAppStore.getState().updatePrinterProfile('SHARP MX-M453U PCL6', {
      tray: 'Bypass Tray',
      paperSize: 'A3',
      paperName: 'A3',
      paperWidthMm: 297,
      paperHeightMm: 420,
    });

    const state = useAppStore.getState();
    const printer = state.printers.find((p) => p.name === 'SHARP MX-M453U PCL6');
    expect(printer?.activeProfile.tray).toBe('Bypass Tray');
    expect(state.layout.paperSize).toBe('A3');
    expect(getSheetDimensionsMm(state.layout)).toEqual({ widthMm: 297, heightMm: 420 });
  });

  it('prompts duplex orientation & front/back visualization on Quick Print when duplex is active, then submits after confirm', async () => {
    const submitSpy = vi.spyOn(ipcBridge, 'submitPrintJob').mockResolvedValue({
      jobId: 42,
      printerName: 'SHARP MX-M453U PCL6',
      documentTitle: 'TestBook.pdf',
      userName: 'operator',
      status: 'Spooling',
      totalPages: 2,
      pagesPrinted: 0,
      sizeBytes: 4096,
      priority: 1,
      submittedAt: new Date().toISOString(),
    });
    vi.spyOn(ipcBridge, 'listSpoolerJobs').mockResolvedValue([
      {
        jobId: 42,
        printerName: 'SHARP MX-M453U PCL6',
        documentTitle: 'TestBook.pdf',
        userName: 'operator',
        status: 'Spooling',
        totalPages: 2,
        pagesPrinted: 0,
        sizeBytes: 4096,
        priority: 1,
        submittedAt: new Date().toISOString(),
      },
    ]);

    // Duplex printer opens confirmation visualization modal instead of printing blindly
    await useAppStore.getState().silentPrintNow();
    expect(submitSpy).not.toHaveBeenCalled();
    expect(useAppStore.getState().pendingDuplexPrint).toBeTruthy();

    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      root.render(React.createElement(ModalsAndToasts));
    });

    expect(container.textContent).toContain('پیش‌نمایش و تعیین جهت چاپ پشت و رو');
    const backPreview = container.querySelector('[data-testid="duplex-back-preview"]');
    expect(backPreview?.getAttribute('data-rotated')).toBe('0');

    // Switch to Short Edge in portrait -> back preview flips 180deg (top-edge flip)
    const shortEdgeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('لبه کوتاه')
    );
    expect(shortEdgeBtn).toBeTruthy();
    act(() => {
      shortEdgeBtn!.click();
    });
    expect(
      container.querySelector('[data-testid="duplex-back-preview"]')?.getAttribute('data-rotated')
    ).toBe('180');

    // Switch orientation to Landscape + Short Edge -> flips horizontally like a book (0deg)
    const landscapeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('افقی')
    );
    act(() => {
      landscapeBtn!.click();
    });
    expect(
      container.querySelector('[data-testid="duplex-back-preview"]')?.getAttribute('data-rotated')
    ).toBe('0');

    // Confirm and print
    const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('تایید جهت و ارسال به پرینتر')
    );
    expect(confirmBtn).toBeTruthy();
    await act(async () => {
      confirmBtn!.click();
      await Promise.resolve();
    });

    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [req, sheetCount, pdfBytes] = submitSpy.mock.calls[0];
    expect(req.printerName).toBe('SHARP MX-M453U PCL6');
    expect(req.orientation).toBe('landscape');
    expect(req.duplexMode).toBe('short-edge');
    expect(req.tray).toBe('Tray 1');
    expect(req.paperSize).toBe('A4');
    expect(sheetCount).toBe(3);
    expect(pdfBytes).toBeInstanceOf(Uint8Array);
    expect((pdfBytes as Uint8Array).byteLength).toBeGreaterThan(100);
    expect((await PDFDocument.load(pdfBytes as Uint8Array)).getPageCount()).toBe(3);

    const nextState = useAppStore.getState();
    expect(nextState.pendingDuplexPrint).toBeNull();
    expect(nextState.spoolerJobs).toHaveLength(1);
    expect(nextState.toasts.at(-1)?.type).toBe('success');

    act(() => root.unmount());
    container.remove();
  });

  it('submits simplex Quick Print directly, shows Print Progress popup, and supports canceling mid-flight', async () => {
    const simplexPrinter = makePrinter({
      activeProfile: { ...makePrinter().activeProfile, duplexMode: 'none' },
    });
    useAppStore.setState({ printers: [simplexPrinter] });

    let resolveSubmit!: (val: Awaited<ReturnType<typeof ipcBridge.submitPrintJob>>) => void;
    const submitSpy = vi.spyOn(ipcBridge, 'submitPrintJob').mockImplementation(
      () =>
        new Promise((res) => {
          resolveSubmit = res;
        })
    );
    const controlSpy = vi.spyOn(ipcBridge, 'controlSpoolerJob').mockResolvedValue([]);

    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      root.render(React.createElement(ModalsAndToasts));
    });

    const printPromise = useAppStore.getState().silentPrintNow();

    // Wait briefly for PDF imposition + progress popup activation
    await vi.waitFor(() => {
      expect(useAppStore.getState().printProgress?.active).toBe(true);
      expect(submitSpy).toHaveBeenCalledTimes(1);
    });

    act(() => {
      root.render(React.createElement(ModalsAndToasts));
    });
    expect(container.textContent).toContain('در حال ارسال و چاپ سند');
    const cancelBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('لغو چاپ')
    );
    expect(cancelBtn).toBeTruthy();

    await act(async () => {
      cancelBtn!.click();
    });

    expect(useAppStore.getState().printProgress).toBeNull();
    expect(useAppStore.getState().toasts.at(-1)?.type).toBe('warning');

    // If spooler responds late after cancel, store cancels the late job on the spooler too
    resolveSubmit({
      jobId: 99,
      printerName: 'SHARP MX-M453U PCL6',
      documentTitle: 'TestBook.pdf',
      userName: 'operator',
      status: 'Spooling',
      totalPages: 2,
      pagesPrinted: 0,
      sizeBytes: 2048,
      priority: 1,
      submittedAt: new Date().toISOString(),
    });
    await printPromise;
    expect(controlSpy).toHaveBeenCalledWith('SHARP MX-M453U PCL6', 99, 'cancel');

    act(() => root.unmount());
    container.remove();
  });

  it('renders QuickBar Tray & Paper Size controls synced with StatusBar and Modals', () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      useAppStore.setState({ showPrintModal: true });
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(QuickBar),
          React.createElement(StatusBar, { cursorPos: null }),
          React.createElement(ModalsAndToasts)
        )
      );
    });

    const traySelect = container.querySelector<HTMLSelectElement>('select[aria-label="سینی کاغذ چاپ فوری"]');
    expect(traySelect).toBeTruthy();
    expect(Array.from(traySelect!.options).map((o) => o.value)).toEqual([
      'Auto Select',
      'Tray 1',
      'Tray 2',
      'Bypass Tray',
    ]);
    expect(traySelect!.value).toBe('Tray 1');

    const paperSelect = container.querySelector<HTMLSelectElement>('select[aria-label="سایز کاغذ پرینتر"]');
    expect(paperSelect).toBeTruthy();
    expect(paperSelect!.options[0].textContent).toContain('210×297 mm');

    expect(container.querySelector('[data-testid="status-tray"]')?.textContent).toContain('Tray 1');

    // Change tray from QuickBar right next to Quick Print
    act(() => {
      traySelect!.value = 'Bypass Tray';
      traySelect!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(useAppStore.getState().printers[0].activeProfile.tray).toBe('Bypass Tray');
    expect(container.querySelector('[data-testid="status-tray"]')?.textContent).toContain('Bypass Tray');

    // Print Modal exposes full hardware settings including unified Windows Driver UI button, Driver Paper Size, and Media Type
    expect(container.querySelector('[data-windows-driver-ui]')).toBeTruthy();
    expect(container.textContent).toContain('درایور ویندوز');
    expect(container.textContent).toContain('سایز کاغذ درایور');
    expect(container.textContent).toContain('جنس کاغذ (Media)');

    act(() => root.unmount());
    container.remove();
  });

  it('unifies duplex mode bidirectionally between sheet settings, booklet, and all printers regardless of supportsDuplex', async () => {
    const printerA = makePrinter({
      name: 'SHARP MX-M453U PCL6',
      capabilities: { ...makePrinter().capabilities, supportsDuplex: true },
      activeProfile: { ...makePrinter().activeProfile, printerName: 'SHARP MX-M453U PCL6', duplexMode: 'long-edge' },
    });
    const printerB = makePrinter({
      name: 'HP LaserJet 527 (No Auto Duplex)',
      isDefault: false,
      capabilities: { ...makePrinter().capabilities, supportsDuplex: false },
      activeProfile: { ...makePrinter().activeProfile, printerName: 'HP LaserJet 527 (No Auto Duplex)', duplexMode: 'none' },
    });

    useAppStore.setState({
      printers: [printerA, printerB],
      selectedPrinterName: printerA.name,
      activeRibbonTab: 'layout',
      showPrintModal: true,
    });

    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(QuickBar),
          React.createElement(Ribbon),
          React.createElement(ModalsAndToasts)
        )
      );
    });

    // Click QuickBar printer preferences button -> opens the selected printer's own driver preferences window
    const openPrefsSpy = vi
      .spyOn(ipcBridge, 'openPrinterPreferences')
      .mockResolvedValueOnce([printerA, printerB]);
    const hwToggle = container.querySelector<HTMLButtonElement>('button[data-open-printer-settings]');
    expect(hwToggle).toBeTruthy();
    await act(async () => {
      hwToggle!.click();
      await Promise.resolve();
    });
    expect(openPrefsSpy).toHaveBeenCalledTimes(1);
    expect(openPrefsSpy).toHaveBeenCalledWith(printerA.name);
    openPrefsSpy.mockRestore();

    // Open app-only Printer Settings inside Settings modal to verify duplex sync across all surfaces
    act(() => {
      useAppStore.getState().openSettingsModal('printers');
    });
    expect(useAppStore.getState().showSettingsModal).toBe(true);
    expect(useAppStore.getState().settingsFocusSection).toBe('printers');
    expect(container.querySelector('[data-settings-printer-anchor]')).toBeTruthy();

    const sheetDuplexSelect = container.querySelector<HTMLSelectElement>('select[aria-label="حالت چاپ دورو شیت"]');
    const hwDuplexSelect = container.querySelector<HTMLSelectElement>('select[aria-label="چاپ دورو سخت‌افزاری"]');
    const modalDuplexSelect = container.querySelector<HTMLSelectElement>('select[aria-label="چاپ دورو (Duplex)"]');
    expect(sheetDuplexSelect).toBeTruthy();
    expect(hwDuplexSelect).toBeTruthy();
    expect(modalDuplexSelect).toBeTruthy();

    // 1. Change duplex in Sheet settings (Ribbon) -> updates hardware in ALL printers & modal & booklet
    act(() => {
      sheetDuplexSelect!.value = 'short-edge';
      sheetDuplexSelect!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    let state = useAppStore.getState();
    expect(state.layout.duplexMode).toBe('short-edge');
    expect(state.layout.booklet?.duplexMode).toBe('short-edge');
    expect(state.printers.every((p) => p.activeProfile.duplexMode === 'short-edge')).toBe(true);
    expect(hwDuplexSelect!.value).toBe('short-edge');
    expect(modalDuplexSelect!.value).toBe('short-edge');

    // 2. Switch to Printer B (where supportsDuplex === false) -> still enabled and unified!
    act(() => {
      useAppStore.getState().selectPrinter(printerB.name);
    });
    expect(hwDuplexSelect!.disabled).toBe(false);
    expect(modalDuplexSelect!.disabled).toBe(false);
    expect(hwDuplexSelect!.value).toBe('short-edge');
    expect(modalDuplexSelect!.value).toBe('short-edge');
    expect(sheetDuplexSelect!.value).toBe('short-edge');

    // 3. Change duplex in Hardware settings while on Printer B -> updates sheet settings, booklet, and Printer A too
    await act(async () => {
      hwDuplexSelect!.value = 'long-edge';
      hwDuplexSelect!.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    state = useAppStore.getState();
    expect(state.layout.duplexMode).toBe('long-edge');
    expect(state.layout.booklet?.duplexMode).toBe('long-edge');
    expect(state.printers.find((p) => p.name === printerB.name)?.activeProfile.duplexMode).toBe('long-edge');
    expect(sheetDuplexSelect!.value).toBe('long-edge');
    expect(modalDuplexSelect!.value).toBe('long-edge');

    // 4. Change duplex to simplex ('none') in Print Dialog -> updates sheet settings and ALL printers
    await act(async () => {
      modalDuplexSelect!.value = 'none';
      modalDuplexSelect!.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    state = useAppStore.getState();
    expect(state.layout.duplexMode).toBe('none');
    expect(state.printers.every((p) => p.activeProfile.duplexMode === 'none')).toBe(true);
    expect(sheetDuplexSelect!.value).toBe('none');
    expect(hwDuplexSelect!.value).toBe('none');

    // 5. Booklet duplex update also propagates to sheet layout & all printers
    act(() => {
      useAppStore.getState().updateLayout({
        booklet: { ...useAppStore.getState().layout.booklet!, enabled: true, duplexMode: 'short-edge' },
      });
    });
    state = useAppStore.getState();
    expect(state.layout.duplexMode).toBe('short-edge');
    expect(state.printers.every((p) => p.activeProfile.duplexMode === 'short-edge')).toBe(true);

    act(() => root.unmount());
    container.remove();
  });

  it('generates C# 5.0 compatible 2-pass DEVMODE + UserPrintTicket PowerShell scripts for profile sync & print', () => {
    const applyScript = buildApplyProfilePowerShellScript('C:\\Temp\\profile.json');
    const printScript = buildWindowsPrintPowerShellScript('C:\\Temp\\dispatch.json');

    for (const script of [applyScript, printScript]) {
      expect(script).toContain('PrintStudioWin32DevMode');
      expect(script).toContain('Sync-PrintStudioUserPrintTicket');
      expect(script).toContain('PRINTER_INFO_9');
      expect(script).toContain('SetPrinter(hPrinter, 9, ref info9, 0)');
      expect(script).toContain('DM_MEDIATYPE');
      expect(script).toContain('DM_DEFAULTSOURCE');
      expect(script).toContain('DM_DUPLEX');
      expect(script).toContain('DM_IN_BUFFER | DM_OUT_BUFFER');

      // Pass 1 (paper size + orientation) must occur before Pass 2 (duplex + tray + media)
      const pass1Idx = script.indexOf('// Pass 1: Paper Size & Orientation');
      const pass2Idx = script.indexOf('// Pass 2: Duplex, Tray, MediaType');
      expect(pass1Idx).toBeGreaterThan(-1);
      expect(pass2Idx).toBeGreaterThan(pass1Idx);

      // Extract embedded C# block to verify strict C# 5.0 compatibility for Windows PowerShell 5.1 Add-Type
      const csStart = script.indexOf("@'\r\n") + 4;
      const csEnd = script.indexOf("\r\n'@", csStart);
      const csBody = script.slice(csStart, csEnd);
      expect(csBody).not.toContain('nameof(');
      expect(csBody).not.toContain('?.');
      expect(csBody).not.toContain('out var ');
      expect(csBody).not.toContain('using var ');
    }

    expect(printScript).toContain('ConfigurePrinterSettingsForPrint');
    expect(printScript).toContain('SetHdevmode');
    expect(printScript).toContain('add_QueryPageSettings');
    expect(printScript).toContain('MergeAndValidatePrintTicket($newTicket, (New-Object System.Printing.PrintTicket))');
  });

  it('syncs sheet paperSize/orientation changes from updateLayout and finishing options from Print Modal to activeProfile', async () => {
    const profileSpy = vi.spyOn(ipcBridge, 'updatePrinterProfile');

    // Standalone updateLayout (e.g. from booklet panel or preset) syncs selected printer activeProfile & IPC
    act(() => {
      useAppStore.getState().updateLayout({ paperSize: 'A3', orientation: 'landscape' });
    });
    await Promise.resolve();

    const updatedPrinter = useAppStore.getState().printers[0];
    expect(updatedPrinter.activeProfile.paperSize).toBe('A3');
    expect(updatedPrinter.activeProfile.orientation).toBe('landscape');
    expect(profileSpy).toHaveBeenCalledWith(
      'SHARP MX-M453U PCL6',
      expect.objectContaining({ paperSize: 'A3', orientation: 'landscape' })
    );

    profileSpy.mockClear();

    // Open Print Modal and change Collate, Staple, Hole Punch, Output Bin -> updates activeProfile immediately
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      useAppStore.setState({ showPrintModal: true });
      root.render(React.createElement(ModalsAndToasts));
    });

    const collateCheckbox = container.querySelector<HTMLInputElement>('input[aria-label="مرتب‌سازی دسته‌ها (Collate)"]');
    const stapleSelect = container.querySelector<HTMLSelectElement>('select[aria-label="منگنه (Staple)"]');
    const punchSelect = container.querySelector<HTMLSelectElement>('select[aria-label="پانچ (Hole Punch)"]');
    const binSelect = container.querySelector<HTMLSelectElement>('select[aria-label="سینی خروجی (Output Bin)"]');
    expect(collateCheckbox).toBeTruthy();
    expect(stapleSelect).toBeTruthy();
    expect(punchSelect).toBeTruthy();
    expect(binSelect).toBeTruthy();

    await act(async () => {
      collateCheckbox!.click();
      stapleSelect!.value = 'TopLeft';
      stapleSelect!.dispatchEvent(new Event('change', { bubbles: true }));
      punchSelect!.value = '2Hole';
      punchSelect!.dispatchEvent(new Event('change', { bubbles: true }));
      binSelect!.value = 'Finisher Bin';
      binSelect!.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    const prof = useAppStore.getState().printers[0].activeProfile;
    expect(prof.collate).toBe(false);
    expect(prof.staple).toBe('TopLeft');
    expect(prof.holePunch).toBe('2Hole');
    expect(prof.outputBin).toBe('Finisher Bin');
    expect(profileSpy).toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
  });

  it('isolates DPI Pass 3 with DEVMODE rollback, XPath quote sanitization, and safe GDI retry for Sharp MX-3140N', () => {
    const printScript = buildWindowsPrintPowerShellScript('C:\\Temp\\sharp-job.json');

    expect(printScript).toContain('Marshal.Copy(new byte[dmBytes], 0, pDev, dmBytes);');
    expect(printScript).toContain('byte[] lastGood = new byte[dmBytes];');
    expect(printScript).toContain('// Pass 3: DPI (isolated so negative DMRES_* drivers cannot invalidate Pass 1/2)');
    expect(printScript).toContain('Marshal.Copy(lastGood, 0, pDev, dmBytes);');
    expect(printScript).toContain("$safeFn = [string]$fn -replace \"'\", \"\"");
    expect(printScript).toContain("$safeFullFn = $fullFn -replace \"'\", \"\"");
    expect(printScript).toContain('function Invoke-PrintDocumentDispatch');
    expect(printScript).toContain('Invoke-PrintDocumentDispatch $false');
    expect(printScript).toContain('Invoke-PrintDocumentDispatch $true');

    const pass2Idx = printScript.indexOf('// Pass 2: Duplex, Tray, MediaType');
    const pass3Idx = printScript.indexOf('// Pass 3: DPI');
    expect(pass2Idx).toBeGreaterThan(-1);
    expect(pass3Idx).toBeGreaterThan(pass2Idx);
    expect(printScript).toContain('actualDmSize >= mtOff + 4');
    expect(printScript).toContain('.GetNewClosure()');
  });

  it('builds a compact safe-GDI fallback script suitable for -EncodedCommand without native DEVMODE or WPF', () => {
    const safeLines = buildSafeMinimalWindowsPrintPowerShellScript('C:\\Users\\KOSARD~1\\AppData\\Local\\Temp\\job.json');
    const safeText = safeLines.join('\r\n');
    const encodedLen = Buffer.from(safeText, 'utf16le').toString('base64').length;

    expect(encodedLen).toBeLessThan(12000);
    expect(safeText).toContain('System.Drawing.Printing.PrintDocument');
    expect(safeText).toContain('__error');
    expect(safeText).toContain('.GetNewClosure()');
    expect(safeText).not.toContain('SetHdevmode');
    expect(safeText).not.toContain('System.Printing');
    expect(safeText).not.toContain('PrintStudioWin32DevMode');
  });

  it('continues yielding and reporting print/export progress via MessageChannel even while window is hidden/minimized', async () => {
    const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });

    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    try {
      await yieldPdfExportTurn();
      // MessageChannel-backed yield must NOT depend on throttled setTimeout timers
      expect(timeoutSpy).not.toHaveBeenCalled();

      timeoutSpy.mockRestore();

      const progressSpy = vi.spyOn(ipcBridge, 'reportTaskProgress');
      const simplexPrinter = makePrinter({
        name: 'SHARP MX-3140N PCL6',
        activeProfile: { ...makePrinter().activeProfile, printerName: 'SHARP MX-3140N PCL6', duplexMode: 'none' },
      });
      useAppStore.setState({ printers: [simplexPrinter], selectedPrinterName: 'SHARP MX-3140N PCL6' });

      const pdfProgress: number[] = [];
      const pdfBytes = await exportImposedPdf({
        documents: useAppStore.getState().documents,
        pages: useAppStore.getState().pages,
        layout: useAppStore.getState().layout,
        effects: useAppStore.getState().effects,
        watermark: useAppStore.getState().watermark,
        pageNumbering: useAppStore.getState().pageNumbering,
        overlays: [],
        allPages: useAppStore.getState().pages,
        userName: 'operator',
        onProgress: (p) => pdfProgress.push(p),
      });
      expect(pdfBytes.byteLength).toBeGreaterThan(100);
      expect(pdfProgress.at(-1)).toBe(100);

      vi.spyOn(ipcBridge, 'submitPrintJob').mockResolvedValue({
        jobId: 3140,
        printerName: 'SHARP MX-3140N PCL6',
        documentTitle: 'TestBook.pdf',
        userName: 'operator',
        status: 'Spooling',
        totalPages: 3,
        pagesPrinted: 0,
        sizeBytes: 8192,
        priority: 1,
        submittedAt: new Date().toISOString(),
      });

      await useAppStore.getState().silentPrintNow();

      expect(useAppStore.getState().printProgress?.stage).toBe('completed');
      expect(useAppStore.getState().printProgress?.spoolerJobId).toBe(3140);
      expect(progressSpy).toHaveBeenCalledWith(expect.objectContaining({ active: true, mode: 'normal' }));
      expect(progressSpy).toHaveBeenCalledWith({ active: true, percent: 100, mode: 'normal' });
    } finally {
      if (originalVisibility) {
        Object.defineProperty(document, 'visibilityState', originalVisibility);
      } else {
        delete (document as unknown as Record<string, unknown>).visibilityState;
      }
    }
  });

  it('preserves retryRequest on intermittent printer errors and completes cleanly when clicking Retry Print', async () => {
    const simplexPrinter = makePrinter({
      name: 'SHARP MX-3140N PCL6',
      activeProfile: { ...makePrinter().activeProfile, printerName: 'SHARP MX-3140N PCL6', duplexMode: 'none' },
    });
    useAppStore.setState({ printers: [simplexPrinter], selectedPrinterName: 'SHARP MX-3140N PCL6' });

    const progressSpy = vi.spyOn(ipcBridge, 'reportTaskProgress');
    const submitSpy = vi
      .spyOn(ipcBridge, 'submitPrintJob')
      .mockRejectedValueOnce(new Error('Sharp MX-3140N spooler busy'))
      .mockResolvedValueOnce({
        jobId: 777,
        printerName: 'SHARP MX-3140N PCL6',
        documentTitle: 'TestBook.pdf',
        userName: 'operator',
        status: 'Spooling',
        totalPages: 3,
        pagesPrinted: 0,
        sizeBytes: 4096,
        priority: 1,
        submittedAt: new Date().toISOString(),
      });

    await useAppStore.getState().silentPrintNow();

    const failedState = useAppStore.getState().printProgress;
    expect(failedState?.stage).toBe('error');
    expect(failedState?.errorMessage).toContain('Sharp MX-3140N spooler busy');
    expect(failedState?.retryRequest?.printerName).toBe('SHARP MX-3140N PCL6');
    expect(progressSpy).toHaveBeenCalledWith(expect.objectContaining({ active: true, mode: 'error' }));

    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      root.render(React.createElement(ModalsAndToasts));
    });

    const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('تلاش مجدد چاپ')
    );
    expect(retryBtn).toBeTruthy();

    await act(async () => {
      retryBtn!.click();
    });

    await vi.waitFor(() => {
      expect(submitSpy).toHaveBeenCalledTimes(2);
      expect(useAppStore.getState().printProgress?.stage).toBe('completed');
    });

    expect(useAppStore.getState().printProgress?.spoolerJobId).toBe(777);

    act(() => root.unmount());
    container.remove();
  });

  it('stores per-printer hardware defaults independently, sets app default printer, and restores them across reload', async () => {
    const sharp = makePrinter({
      name: 'SHARP MX-3140N PCL6',
      isDefault: true,
      activeProfile: {
        ...makePrinter().activeProfile,
        printerName: 'SHARP MX-3140N PCL6',
        paperSize: 'A4',
        tray: 'Tray 1',
        duplexMode: 'long-edge',
        orientation: 'portrait',
        dpi: 600,
      },
    });
    const hp = makePrinter({
      name: 'HP LaserJet Pro',
      isDefault: false,
      activeProfile: {
        ...makePrinter().activeProfile,
        printerName: 'HP LaserJet Pro',
        paperSize: 'A4',
        tray: 'Auto Select',
        duplexMode: 'none',
        orientation: 'portrait',
        dpi: 600,
      },
    });

    vi.spyOn(ipcBridge, 'listPrinters').mockResolvedValue([sharp, hp]);
    vi.spyOn(ipcBridge, 'updatePrinterProfile').mockImplementation(async (name, p) => {
      const base = name === hp.name ? hp : sharp;
      return { ...base, activeProfile: p };
    });
    vi.spyOn(ipcBridge, 'setDefaultPrinter').mockResolvedValue(true);
    let savedSettingsSnapshot: Record<string, unknown> = {};
    vi.spyOn(ipcBridge, 'saveSettings').mockImplementation(async (s) => {
      savedSettingsSnapshot = JSON.parse(JSON.stringify(s));
      return true;
    });

    useAppStore.setState({ printers: [sharp, hp], selectedPrinterName: sharp.name });

    await useAppStore.getState().savePrinterHardwareDefault(sharp.name, {
      paperSize: 'A3',
      paperName: 'A3',
      paperWidthMm: 297,
      paperHeightMm: 420,
      tray: 'Tray 2',
      duplexMode: 'short-edge',
      dpi: 1200,
      autoPortraitDuplex: true,
    });
    await useAppStore.getState().savePrinterHardwareDefault(hp.name, {
      paperSize: 'Letter',
      paperName: 'Letter',
      paperWidthMm: 215.9,
      paperHeightMm: 279.4,
      tray: 'Bypass Tray',
      duplexMode: 'none',
      dpi: 300,
      autoPortraitDuplex: false,
    });
    await useAppStore.getState().setAppDefaultPrinter(hp.name);

    expect(useAppStore.getState().settings.defaultPrinterName).toBe(hp.name);
    expect(useAppStore.getState().selectedPrinterName).toBe(hp.name);

    // Switching back to Sharp loads Sharp's independent saved hardware defaults without mutating HP
    useAppStore.getState().selectPrinter(sharp.name);
    expect(useAppStore.getState().printers.find((p) => p.name === sharp.name)?.activeProfile).toMatchObject({
      paperSize: 'A3',
      tray: 'Tray 2',
      duplexMode: 'short-edge',
      dpi: 1200,
    });
    expect(useAppStore.getState().printers.find((p) => p.name === hp.name)?.activeProfile).toMatchObject({
      paperSize: 'Letter',
      tray: 'Bypass Tray',
      duplexMode: 'none',
      dpi: 300,
    });

    // Simulate fresh startup reading persisted settings & OS printer list
    vi.spyOn(ipcBridge, 'loadSettings').mockResolvedValue(savedSettingsSnapshot);
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS },
      printers: [],
      selectedPrinterName: '',
    });

    await useAppStore.getState().restorePreferences();
    await useAppStore.getState().initializeWorkspace();

    const restored = useAppStore.getState();
    expect(restored.settings.defaultPrinterName).toBe(hp.name);
    expect(restored.selectedPrinterName).toBe(hp.name);
    expect(restored.printers.find((p) => p.name === hp.name)?.isDefault).toBe(true);
    expect(restored.printers.find((p) => p.name === sharp.name)?.isDefault).toBe(false);
    expect(restored.printers.find((p) => p.name === sharp.name)?.activeProfile.paperSize).toBe('A3');
    expect(restored.settings.printerHardwareDefaults?.[sharp.name]?.autoPortraitDuplex).toBe(true);
  });

  it('resolves Auto Portrait-Duplex direction (Vertical/Horizontal) and physically rotates Landscape PDF sheets to Portrait before spooler dispatch', async () => {
    // 1. Plan unit checks
    const portraitUpright = resolveAutoPortraitDuplexPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      requestedDuplex: 'short-edge',
      autoPortraitDuplex: true,
      cellsRotatedLandscape: false,
    });
    expect(portraitUpright).toMatchObject({
      active: true,
      driverOrientation: 'portrait',
      driverDuplexMode: 'long-edge',
      detectedDirection: 'vertical',
      rotateLandscapePdfToPortrait: false,
    });

    const portraitRotatedCells = resolveAutoPortraitDuplexPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      requestedDuplex: 'long-edge',
      autoPortraitDuplex: true,
      cellsRotatedLandscape: true,
    });
    expect(portraitRotatedCells).toMatchObject({
      active: true,
      driverOrientation: 'portrait',
      driverDuplexMode: 'short-edge',
      detectedDirection: 'horizontal',
      rotateLandscapePdfToPortrait: false,
    });

    const landscapeSheet = resolveAutoPortraitDuplexPlan({
      sheetWidthMm: 297,
      sheetHeightMm: 210,
      requestedDuplex: 'long-edge',
      autoPortraitDuplex: true,
    });
    expect(landscapeSheet).toMatchObject({
      active: true,
      driverOrientation: 'portrait',
      driverPaperWidthMm: 210,
      driverPaperHeightMm: 297,
      driverDuplexMode: 'short-edge',
      detectedDirection: 'horizontal',
      rotateLandscapePdfToPortrait: true,
    });

    // 2. Direct exportImposedPdf Landscape -> Portrait physical rotation check
    const landscapeLayout = {
      ...DEFAULT_LAYOUT,
      paperSize: 'A4' as const,
      orientation: 'landscape' as const,
      rows: 1,
      cols: 1,
      duplexMode: 'long-edge' as const,
    };
    const rotatedBytes = await exportImposedPdf({
      documents: useAppStore.getState().documents,
      pages: useAppStore.getState().pages,
      layout: landscapeLayout,
      effects: useAppStore.getState().effects,
      watermark: useAppStore.getState().watermark,
      pageNumbering: useAppStore.getState().pageNumbering,
      overlays: [],
      allPages: useAppStore.getState().pages,
      userName: 'operator',
      forcePortraitSheetOrientation: true,
    });
    const rotatedDoc = await PDFDocument.load(rotatedBytes);
    const p0Size = rotatedDoc.getPage(0).getSize();
    expect(p0Size.height).toBeGreaterThan(p0Size.width);

    // 3. Full submitPrintJob integration check with autoPortraitDuplex enabled for printer
    const sharp = makePrinter({
      name: 'SHARP MX-3140N PCL6',
      activeProfile: {
        ...makePrinter().activeProfile,
        printerName: 'SHARP MX-3140N PCL6',
        orientation: 'landscape',
        duplexMode: 'long-edge',
      },
    });
    useAppStore.setState({
      printers: [sharp],
      selectedPrinterName: sharp.name,
      layout: landscapeLayout,
      settings: {
        ...DEFAULT_SETTINGS,
        printerHardwareDefaults: {
          [sharp.name]: { autoPortraitDuplex: true },
        },
      },
    });

    let dispatchedRequest: Record<string, unknown> | null = null;
    let dispatchedPdfDims: { width: number; height: number } | null = null;
    vi.spyOn(ipcBridge, 'submitPrintJob').mockImplementation(async (req, _totalSheets, bytes) => {
      dispatchedRequest = req as unknown as Record<string, unknown>;
      const sentPdf = await PDFDocument.load(bytes!);
      dispatchedPdfDims = sentPdf.getPage(0).getSize();
      return {
        jobId: 991,
        printerName: req.printerName,
        documentTitle: req.jobTitle,
        userName: 'operator',
        status: 'Spooling',
        totalPages: sentPdf.getPageCount(),
        pagesPrinted: 0,
        sizeBytes: bytes!.byteLength,
        priority: 1,
        submittedAt: new Date().toISOString(),
      };
    });

    await useAppStore.getState().submitPrintJob({
      printerName: sharp.name,
      jobTitle: 'LandscapeDuplexBook',
      copies: 1,
      collate: true,
      pageRangeMode: 'all-selected',
      customRangeText: '1-3',
      oddEvenFilter: 'all',
      reverseOrder: false,
      duplexMode: 'long-edge',
      scaleMode: 'fit',
      dpi: 600,
      colorMode: 'bw',
      tray: 'Tray 1',
      silent: true,
      paperSize: 'A4',
      paperName: 'A4',
      paperWidthMm: 210,
      paperHeightMm: 297,
      orientation: 'landscape',
    });

    expect(dispatchedRequest).toMatchObject({
      orientation: 'portrait',
      duplexMode: 'short-edge',
      autoPortraitDuplex: true,
      autoDetectedDuplexDirection: 'horizontal',
      paperWidthMm: 210,
      paperHeightMm: 297,
    });
    expect(dispatchedPdfDims).not.toBeNull();
    expect(dispatchedPdfDims!.height).toBeGreaterThan(dispatchedPdfDims!.width);
  });

  it('allows configuring per-printer hardware defaults, app default printer, and Auto Portrait-Duplex inside Settings modal UI', async () => {
    const sharp = makePrinter({ name: 'Sharp MX-3140N', isDefault: true });
    const canon = makePrinter({
      name: 'Canon ImageRunner',
      isDefault: false,
      capabilities: { ...makePrinter().capabilities, supportsColor: true },
      activeProfile: {
        ...makePrinter().activeProfile,
        printerName: 'Canon ImageRunner',
        colorMode: 'color',
      },
    });
    vi.spyOn(ipcBridge, 'listPrinters').mockResolvedValue([sharp, canon]);
    vi.spyOn(ipcBridge, 'updatePrinterProfile').mockImplementation(async (name, p) => {
      const base = name === canon.name ? canon : sharp;
      return { ...base, activeProfile: p };
    });
    vi.spyOn(ipcBridge, 'setDefaultPrinter').mockResolvedValue(true);

    useAppStore.setState({
      printers: [sharp, canon],
      selectedPrinterName: sharp.name,
      showSettingsModal: true,
    });

    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      root.render(React.createElement(ModalsAndToasts));
    });

    expect(container.querySelector('[data-settings-printer-hardware-section]')).toBeTruthy();

    // Edit Sharp's Auto Portrait-Duplex checkbox & tray
    const autoPortraitCheckbox = container.querySelector<HTMLInputElement>(
      '[data-settings-auto-portrait-duplex]'
    );
    const traySelect = container.querySelector<HTMLSelectElement>('[data-settings-hw-tray]');
    expect(autoPortraitCheckbox).toBeTruthy();
    expect(traySelect).toBeTruthy();

    await act(async () => {
      autoPortraitCheckbox!.click();
      traySelect!.value = 'Tray 2';
      traySelect!.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    expect(
      useAppStore.getState().settings.printerHardwareDefaults?.[sharp.name]?.autoPortraitDuplex
    ).toBe(true);
    expect(useAppStore.getState().settings.printerHardwareDefaults?.[sharp.name]?.tray).toBe('Tray 2');

    // Switch to Canon in Settings list and designate it as app default printer + set DPI
    const canonRow = container.querySelector<HTMLElement>(
      '[data-settings-printer-item="Canon ImageRunner"]'
    );
    const canonDefaultBtn = container.querySelector<HTMLButtonElement>(
      '[data-settings-set-default-printer="Canon ImageRunner"]'
    );
    expect(canonRow).toBeTruthy();
    expect(canonDefaultBtn).toBeTruthy();

    await act(async () => {
      canonRow!.click();
      await Promise.resolve();
    });
    await act(async () => {
      canonDefaultBtn!.click();
      const dpiSelect = container.querySelector<HTMLSelectElement>('[data-settings-hw-dpi]');
      if (dpiSelect) {
        dpiSelect.value = '1200';
        dpiSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await Promise.resolve();
    });

    expect(useAppStore.getState().settings.defaultPrinterName).toBe('Canon ImageRunner');
    expect(useAppStore.getState().settings.printerHardwareDefaults?.['Canon ImageRunner']?.dpi).toBe(1200);
    // Sharp's independent hardware config stays untouched
    expect(useAppStore.getState().settings.printerHardwareDefaults?.[sharp.name]?.tray).toBe('Tray 2');

    act(() => root.unmount());
    container.remove();
  });

  it('builds structured printer diagnostics, dispatches print jobs directly without pre-flight blocks, and triggers 1-click fixes in UI', async () => {
    const readyDiag = buildPrinterDiagnosticsResult({
      printerName: 'HP M527',
      exists: true,
      status: 'Ready',
      spoolerRunning: true,
      sidecarRunning: true,
      jobsInQueue: 0,
    });
    expect(readyDiag.isReady).toBe(true);
    expect(readyDiag.issues).toEqual([]);

    const offlinePausedDiag = buildPrinterDiagnosticsResult({
      printerName: 'HP M527',
      exists: true,
      isNetwork: true,
      networkReachable: false,
      status: 'Offline',
      spoolerRunning: true,
      sidecarRunning: false,
      jobsInQueue: 3,
      pausedJobsCount: 2,
      errorJobsCount: 1,
    });
    expect(offlinePausedDiag.isReady).toBe(false);
    expect(offlinePausedDiag.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining([
        'PRINTER_OFFLINE',
        'NETWORK_UNREACHABLE',
        'QUEUE_STUCK_JOBS',
        'SIDECAR_DOWN',
      ])
    );

    const probeFailedDiag = buildPrinterDiagnosticsResult({
      printerName: 'SHARP MX-3140N PCL6',
      exists: true,
      status: 'Ready',
      spoolerRunning: true,
      sidecarRunning: true,
      probeFailed: true,
      probeError: 'timeout',
    });
    expect(probeFailedDiag.isReady).toBe(true);
    expect(probeFailedDiag.issues.some((i) => i.severity === 'error')).toBe(false);
    expect(probeFailedDiag.issues.map((i) => i.code)).toContain('DIAGNOSTIC_PROBE_FAILED');

    const wsdNetworkDiag = buildPrinterDiagnosticsResult({
      printerName: 'SHARP MX-3140N PCL6',
      exists: true,
      isNetwork: true,
      networkReachable: false,
      status: 'Ready',
      spoolerRunning: true,
      sidecarRunning: true,
    });
    expect(wsdNetworkDiag.isReady).toBe(true);
    expect(wsdNetworkDiag.issues.find((i) => i.code === 'NETWORK_UNREACHABLE')?.severity).toBe('warning');

    const spoolerStoppedDiag = buildPrinterDiagnosticsResult({
      printerName: 'SHARP MX-3140N PCL6',
      exists: false,
      status: 'Error',
      spoolerRunning: false,
      sidecarRunning: true,
    });
    expect(spoolerStoppedDiag.issues.find((i) => i.code === 'SPOOLER_STOPPED')?.fixAction).toBe(
      'start-spooler'
    );

    const outOfPaperDiag = buildPrinterDiagnosticsResult({
      printerName: 'HP LaserJet MFP M527 PCL 6',
      exists: true,
      status: 'OutOfPaper',
      spoolerRunning: true,
      sidecarRunning: true,
    });
    expect(outOfPaperDiag.isReady).toBe(true);
    expect(outOfPaperDiag.issues.find((i) => i.code === 'PAPER_OUT')?.severity).toBe('warning');

    const sharp = makePrinter({ name: 'HP LaserJet M527' });
    useAppStore.setState({
      printers: [sharp],
      selectedPrinterName: sharp.name,
      quickPrintCopies: 3,
    });

    const diagSpy = vi.spyOn(ipcBridge, 'diagnosePrinter').mockResolvedValue(
      buildPrinterDiagnosticsResult({
        printerName: sharp.name,
        exists: true,
        status: 'Paused',
        spoolerRunning: true,
        sidecarRunning: true,
        jobsInQueue: 2,
        pausedJobsCount: 2,
      })
    );
    const submitSpy = vi.spyOn(ipcBridge, 'submitPrintJob').mockResolvedValue({
      jobId: 505,
      printerName: sharp.name,
      documentTitle: 'DirectSpoolJob',
      userName: 'tester',
      status: 'Printing',
      totalPages: 1,
      pagesPrinted: 0,
      sizeBytes: 1024,
      priority: 1,
      submittedAt: new Date().toISOString(),
    });

    await useAppStore.getState().submitPrintJob({
      printerName: sharp.name,
      jobTitle: 'DirectSpoolJob',
      copies: 3,
      collate: true,
      pageRangeMode: 'all-selected',
      customRangeText: '',
      oddEvenFilter: 'all',
      reverseOrder: false,
      duplexMode: 'none',
      scaleMode: 'fit',
      dpi: 600,
      colorMode: 'bw',
      tray: 'Auto Select',
      silent: true,
      paperSize: 'A4',
    });

    // Print must dispatch directly to Windows Spooler without running a blocking pre-flight diagnostic check
    expect(diagSpy).not.toHaveBeenCalled();
    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().printProgress?.stage).toBe('completed');
    expect(useAppStore.getState().quickPrintCopies).toBe(1);

    // If the spooler submission itself throws, diagnostics + 1-click fix & retry UI appear as recovery
    submitSpy.mockRejectedValueOnce(new Error('Spooler pipe interrupted'));
    await useAppStore.getState().submitPrintJob({
      printerName: sharp.name,
      jobTitle: 'RecoverableFailureJob',
      copies: 2,
      collate: true,
      pageRangeMode: 'all-selected',
      customRangeText: '',
      oddEvenFilter: 'all',
      reverseOrder: false,
      duplexMode: 'none',
      scaleMode: 'fit',
      dpi: 600,
      colorMode: 'bw',
      tray: 'Auto Select',
      silent: true,
      paperSize: 'A4',
    });

    expect(diagSpy).toHaveBeenCalledWith(sharp.name);
    expect(useAppStore.getState().printProgress?.stage).toBe('error');
    expect(useAppStore.getState().printProgress?.diagnostics?.issues.map((i) => i.code)).toContain(
      'PRINTER_PAUSED'
    );

    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      root.render(React.createElement(ModalsAndToasts));
    });

    const fixBtn = container.querySelector<HTMLButtonElement>('[data-print-error-fix="resume-printer"]');
    const forceBtn = container.querySelector<HTMLButtonElement>('[data-print-force-retry]');
    expect(fixBtn).toBeTruthy();
    expect(forceBtn).toBeTruthy();

    diagSpy.mockResolvedValueOnce(
      buildPrinterDiagnosticsResult({
        printerName: sharp.name,
        exists: true,
        status: 'Ready',
        spoolerRunning: true,
        sidecarRunning: true,
        jobsInQueue: 0,
      })
    );
    vi.spyOn(ipcBridge, 'listPrinters').mockResolvedValue([sharp]);
    vi.spyOn(ipcBridge, 'listSpoolerJobs').mockResolvedValue([]);

    await act(async () => {
      fixBtn!.click();
      await Promise.resolve();
    });
    expect(diagSpy).toHaveBeenCalledWith(sharp.name, 'resume-printer');
    expect(useAppStore.getState().printProgress?.diagnostics?.isReady).toBe(true);

    submitSpy.mockResolvedValueOnce({
      jobId: 506,
      printerName: sharp.name,
      documentTitle: 'RecoverableFailureJob',
      userName: 'tester',
      status: 'Printing',
      totalPages: 1,
      pagesPrinted: 0,
      sizeBytes: 1024,
      priority: 1,
      submittedAt: new Date().toISOString(),
    });

    await act(async () => {
      await useAppStore.getState().retryLastPrintJob({ skipReadinessCheck: true });
    });
    expect(submitSpy).toHaveBeenCalledTimes(3);

    act(() => root.unmount());
    container.remove();
  });

  it('prevents stale paperName overrides, avoids A4R aliases, hardens Sharp MX-3140N GDI dispatch, and supports Direct GDI & Swap Duplex Edge toggles', async () => {
    expect(isSharpOrLegacyPclPrinter('SHARP MX-3140N PCL6', 'SHARP UD3 PCL6')).toBe(true);
    expect(isSharpOrLegacyPclPrinter('HP LaserJet Pro M404', 'HP PCL 6')).toBe(false);

    const sharpPaperOptions = [
      { id: 'A4' as const, name: 'A4R', widthMm: 210, heightMm: 297, rawKind: 260 },
      { id: 'A4' as const, name: 'A4', widthMm: 210, heightMm: 297, rawKind: 9 },
      { id: 'A3' as const, name: 'A3', widthMm: 297, heightMm: 420, rawKind: 8 },
      { id: 'Custom' as const, name: 'SRA3', widthMm: 320, heightMm: 450, rawKind: 256 },
    ];

    // Stale "A4" from profile must NEVER override an A3 or Custom job
    expect(
      resolveCompatiblePrintPaperName({
        paperSize: 'A3',
        candidateName: 'A4',
        widthMm: 297,
        heightMm: 420,
        paperOptions: sharpPaperOptions,
      })
    ).toBe('A3');
    expect(
      resolveCompatiblePrintPaperName({
        paperSize: 'Custom',
        candidateName: 'A4',
        widthMm: 320,
        heightMm: 450,
        paperOptions: sharpPaperOptions,
      })
    ).toBe('SRA3');
    // When matching A4 with no explicit name, prefer non-rotated "A4" over "A4R"
    expect(
      resolveCompatiblePrintPaperName({
        paperSize: 'A4',
        widthMm: 210,
        heightMm: 297,
        paperOptions: sharpPaperOptions,
      })
    ).toBe('A4');

    // invertDuplexEdge swaps long-edge <-> short-edge both with and without autoPortraitDuplex
    expect(
      resolveAutoPortraitDuplexPlan({
        sheetWidthMm: 210,
        sheetHeightMm: 297,
        requestedDuplex: 'long-edge',
        autoPortraitDuplex: false,
        invertDuplexEdge: true,
      }).driverDuplexMode
    ).toBe('short-edge');
    expect(
      resolveAutoPortraitDuplexPlan({
        sheetWidthMm: 297,
        sheetHeightMm: 210,
        requestedDuplex: 'long-edge',
        autoPortraitDuplex: true,
        invertDuplexEdge: true,
      })
    ).toMatchObject({
      active: true,
      driverOrientation: 'portrait',
      driverDuplexMode: 'long-edge',
      rotateLandscapePdfToPortrait: true,
    });

    // Windows PowerShell GDI script invariants for Sharp MX-3140N reliability
    const psScript = buildWindowsPrintPowerShellScript('C:\\Temp\\sharp-compat.json');
    expect(psScript).toContain('Marshal.WriteInt16(pDev, pwOff, 0);');
    expect(psScript).toContain('Marshal.WriteInt16(pDev, plOff, 0);');
    expect(psScript).toContain('Marshal.Copy(new byte[64], 0, IntPtr.Add(pDev, fnOff), 64);');
    expect(psScript).toContain('Rotate270FlipNone');
    expect(psScript).toContain('if ($e.PageSettings.Landscape -ne $targetLandscape)');
    expect(psScript).toContain('IsRotatedPaperAlias');
    // Print dispatch must NOT mutate global per-user PRINTER_INFO_9 or call UserPrintTicket Commit
    const dispatchBody = psScript.slice(psScript.indexOf('function Invoke-PrintDocumentDispatch'));
    expect(dispatchBody).not.toContain('Sync-PrintStudioUserPrintTicket $cfg');
    expect(dispatchBody).toContain('        $false');

    // Compact safe-GDI script still fits well under -EncodedCommand limit and rotates mismatched pages
    const safeText = buildSafeMinimalWindowsPrintPowerShellScript('C:\\Temp\\sharp-safe.json').join('\r\n');
    expect(Buffer.from(safeText, 'utf16le').toString('base64').length).toBeLessThan(12000);
    expect(safeText).toContain('Rotate270FlipNone');
    expect(safeText).toContain('if ($e.PageSettings.Landscape -ne $isLand)');

    // Settings UI shows 1-click Sharp safe-mode preset & persists preferDirectGdi / invertDuplexEdge
    const sharp = makePrinter({
      name: 'SHARP MX-3140N PCL6',
      driverName: 'SHARP MX-3140N PCL6',
      isDefault: true,
      capabilities: {
        ...makePrinter().capabilities,
        paperOptions: sharpPaperOptions,
      },
      activeProfile: {
        ...makePrinter().activeProfile,
        printerName: 'SHARP MX-3140N PCL6',
        paperSize: 'A4',
        paperName: 'A4',
        duplexMode: 'long-edge',
      },
    });
    vi.spyOn(ipcBridge, 'listPrinters').mockResolvedValue([sharp]);
    vi.spyOn(ipcBridge, 'updatePrinterProfile').mockImplementation(async (_name, p) => ({
      ...sharp,
      activeProfile: p,
    }));

    useAppStore.setState({
      printers: [sharp],
      selectedPrinterName: sharp.name,
      showSettingsModal: true,
      settings: { ...DEFAULT_SETTINGS, printerHardwareDefaults: {} },
    });

    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      root.render(React.createElement(ModalsAndToasts));
    });

    const presetBtn = container.querySelector<HTMLButtonElement>('[data-settings-apply-compat-preset]');
    expect(presetBtn).toBeTruthy();
    await act(async () => {
      presetBtn!.click();
      await Promise.resolve();
    });

    const invertCheckbox = container.querySelector<HTMLInputElement>('[data-settings-invert-duplex-edge]');
    expect(invertCheckbox).toBeTruthy();
    await act(async () => {
      invertCheckbox!.click();
      await Promise.resolve();
    });

    const savedSharp = useAppStore.getState().settings.printerHardwareDefaults?.[sharp.name];
    expect(savedSharp).toMatchObject({
      autoPortraitDuplex: true,
      preferDirectGdi: true,
      invertDuplexEdge: true,
    });

    // Submitting A3 print job with stale profile.paperName="A4" must resolve paperName="A3" and include flags
    let sentReq: Record<string, unknown> | null = null;
    vi.spyOn(ipcBridge, 'submitPrintJob').mockImplementation(async (req) => {
      sentReq = req as unknown as Record<string, unknown>;
      return {
        jobId: 3141,
        printerName: req.printerName,
        documentTitle: req.jobTitle,
        userName: 'tester',
        status: 'Spooling',
        totalPages: 1,
        pagesPrinted: 0,
        sizeBytes: 1024,
        priority: 1,
        submittedAt: new Date().toISOString(),
      };
    });

    await useAppStore.getState().submitPrintJob({
      printerName: sharp.name,
      jobTitle: 'SharpA3CompatTest',
      copies: 1,
      collate: true,
      pageRangeMode: 'all-selected',
      customRangeText: '',
      oddEvenFilter: 'all',
      reverseOrder: false,
      duplexMode: 'long-edge',
      scaleMode: 'fit',
      dpi: 600,
      colorMode: 'bw',
      tray: 'Tray 1',
      silent: true,
      paperSize: 'A3',
      paperWidthMm: 297,
      paperHeightMm: 420,
      orientation: 'portrait',
    });

    expect(sentReq).toMatchObject({
      paperSize: 'A3',
      paperName: 'A3',
      preferDirectGdi: true,
      invertDuplexEdge: true,
      duplexMode: 'short-edge',
    });

    act(() => root.unmount());
    container.remove();
  });

  it('keeps default printer changes strictly app-only and supports bilingual FeatureSearchBox with icons', async () => {
    const winDefaultSpy = vi.spyOn(ipcBridge, 'setDefaultPrinter').mockResolvedValue(true);
    const printerA = makePrinter({ name: 'Sharp MX-3140N', isDefault: true });
    const printerB = makePrinter({ name: 'HP LaserJet Pro', isDefault: false });
    useAppStore.setState({
      printers: [printerA, printerB],
      selectedPrinterName: printerA.name,
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      showSettingsModal: false,
      settingsFocusSection: null,
    });

    await useAppStore.getState().setAppDefaultPrinter(printerB.name);
    await useAppStore.getState().setDefaultPrinter(printerB.name);
    expect(useAppStore.getState().settings.defaultPrinterName).toBe(printerB.name);
    expect(winDefaultSpy).not.toHaveBeenCalled();

    const { QuickBar } = await import('../components/QuickBar');
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(QuickBar));
    });

    // Feature search input finds Printer Settings in Persian with an icon and opens it on click
    const input = host.querySelector<HTMLInputElement>('[data-feature-search-input]');
    expect(input).toBeTruthy();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'تنظیمات پرینتر');
      input!.dispatchEvent(new Event('input', { bubbles: true }));
      input!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const printerResult = host.querySelector<HTMLButtonElement>('[data-feature-search-result="printer-settings"]');
    expect(printerResult).toBeTruthy();
    expect(printerResult!.querySelector('svg')).toBeTruthy();

    await act(async () => {
      printerResult!.click();
    });

    expect(useAppStore.getState().showSettingsModal).toBe(true);
    expect(useAppStore.getState().settingsFocusSection).toBe('printers');

    act(() => root.unmount());
    host.remove();
  });

  it('applies fresh Windows Driver UI settings immediately without stale saved defaults overwriting them', async () => {
    const stalePrinter = makePrinter({
      name: 'SHARP MX-3140N PCL6',
      activeProfile: {
        ...makePrinter().activeProfile,
        printerName: 'SHARP MX-3140N PCL6',
        paperSize: 'Letter',
        paperName: 'Letter',
        paperWidthMm: 215.9,
        paperHeightMm: 279.4,
        orientation: 'landscape',
        duplexMode: 'none',
      },
    });
    const freshA4Printer = makePrinter({
      name: 'SHARP MX-3140N PCL6',
      capabilities: {
        ...makePrinter().capabilities,
        supportedTrays: ['Auto Select', 'Tray 1'],
        supportedMediaTypes: ['Plain Paper'],
        supportedDpi: [300, 600],
      },
      activeProfile: {
        ...makePrinter().activeProfile,
        printerName: 'SHARP MX-3140N PCL6',
        paperSize: 'A4',
        paperName: 'A4',
        paperWidthMm: 210,
        paperHeightMm: 297,
        orientation: 'portrait',
        duplexMode: 'long-edge',
        tray: 'Bypass Tray OEM',
        mediaType: 'Heavyweight 250g',
        dpi: 1200,
        colorMode: 'monochrome',
        quality: 'high',
        collate: false,
        staple: 'TopLeft',
        outputBin: 'Finisher Tray',
        holePunch: 'TwoHole',
        fold: 'HalfFold',
        borderless: true,
      },
    });

    useAppStore.setState({
      printers: [stalePrinter],
      selectedPrinterName: stalePrinter.name,
      layout: {
        ...DEFAULT_LAYOUT,
        paperSize: 'Letter',
        customWidthMm: 215.9,
        customHeightMm: 279.4,
        orientation: 'landscape',
        duplexMode: 'none',
      },
      settings: {
        ...DEFAULT_SETTINGS,
        printerHardwareDefaults: {
          [stalePrinter.name]: {
            paperSize: 'Letter',
            paperName: 'Letter',
            paperWidthMm: 215.9,
            paperHeightMm: 279.4,
            orientation: 'landscape',
            duplexMode: 'none',
            preferDirectGdi: true,
            invertDuplexEdge: true,
          },
        },
      },
    });

    const spy = vi.spyOn(ipcBridge, 'openPrinterPreferences').mockResolvedValueOnce([freshA4Printer]);
    const saveSpy = vi.spyOn(ipcBridge, 'saveSettings').mockResolvedValueOnce(true);

    await useAppStore.getState().openPrinterPreferences(stalePrinter.name);

    const state = useAppStore.getState();
    const updatedPrinter = state.printers[0];
    expect(state.layout.paperSize).toBe('A4');
    expect(state.layout.orientation).toBe('portrait');
    expect(state.layout.duplexMode).toBe('long-edge');
    expect(state.quickPrintCollate).toBe(false);
    expect(state.openingPrinterPrefsName).toBeNull();
    expect(updatedPrinter.activeProfile.paperSize).toBe('A4');
    expect(updatedPrinter.activeProfile.orientation).toBe('portrait');
    expect(updatedPrinter.activeProfile.tray).toBe('Bypass Tray OEM');
    expect(updatedPrinter.activeProfile.mediaType).toBe('Heavyweight 250g');
    expect(updatedPrinter.activeProfile.dpi).toBe(1200);
    expect(updatedPrinter.activeProfile.colorMode).toBe('monochrome');
    expect(updatedPrinter.activeProfile.quality).toBe('high');
    expect(updatedPrinter.activeProfile.collate).toBe(false);
    expect(updatedPrinter.activeProfile.staple).toBe('TopLeft');
    expect(updatedPrinter.activeProfile.outputBin).toBe('Finisher Tray');
    expect(updatedPrinter.activeProfile.holePunch).toBe('TwoHole');
    expect(updatedPrinter.activeProfile.fold).toBe('HalfFold');
    expect(updatedPrinter.activeProfile.borderless).toBe(true);
    // Unlisted values returned by Windows Driver UI must be injected into capabilities so dropdowns show them.
    expect(updatedPrinter.capabilities.supportedTrays).toContain('Bypass Tray OEM');
    expect(updatedPrinter.capabilities.supportedMediaTypes).toContain('Heavyweight 250g');
    expect(updatedPrinter.capabilities.supportedDpi).toContain(1200);
    expect(updatedPrinter.capabilities.supportedStapleModes).toContain('TopLeft');
    expect(updatedPrinter.capabilities.supportedOutputBins).toContain('Finisher Tray');
    expect(updatedPrinter.capabilities.supportedHolePunchModes).toContain('TwoHole');
    expect(updatedPrinter.capabilities.supportedFoldModes).toContain('HalfFold');
    expect(updatedPrinter.capabilities.supportsBorderless).toBe(true);
    expect(state.settings.printerHardwareDefaults?.[stalePrinter.name]).toEqual({
      preferDirectGdi: true,
      invertDuplexEdge: true,
    });
    expect(saveSpy).toHaveBeenCalled();

    // Selecting the printer again continues keeping the fresh A4 driver settings
    state.selectPrinter(stalePrinter.name);
    expect(useAppStore.getState().layout.paperSize).toBe('A4');
    expect(useAppStore.getState().layout.orientation).toBe('portrait');

    spy.mockRestore();
    saveSpy.mockRestore();
  });

  it('captures OneSided duplex, OutputColor, PageResolution, and borderless reset in PowerShell fallback reader', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'electron/windowsPrinterFallback.ts'),
      'utf8'
    );
    expect(src).toContain('elseif ($utDup -eq "OneSided") { $defDuplex = "Simplex" }');
    expect(src).toContain('$ut.OutputColor');
    expect(src).toContain('$ut.PageResolution');
    expect(src).toContain('elseif ($ut.PageBorderless -eq [System.Printing.PageBorderless]::None) { $defBorderless = $false }');
  });
});


