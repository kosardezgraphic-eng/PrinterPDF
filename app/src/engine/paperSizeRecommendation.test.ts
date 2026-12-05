// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PageItem, PrinterInfo, SourceDocument } from '@shared/models';
import {
  detectPdfPaperRecommendation,
  findDriverPaperOptionForPreset,
  recommendPaperSizeForDimensions,
} from './paperSizeRecommendation';
import { ModalsAndToasts } from '../components/Modals';
import { PageSetupModal } from '../components/PageSetupModal';
import { QuickBar } from '../components/QuickBar';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';

function makeDoc(overrides: Partial<SourceDocument> = {}): SourceDocument {
  return {
    id: 'doc-pdf-1',
    name: 'sample.pdf',
    filePath: '',
    fileSize: 4096,
    fileType: 'pdf',
    mimeType: 'application/pdf',
    pageCount: 1,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makePage(overrides: Partial<PageItem> = {}): PageItem {
  return {
    id: 'page-1',
    documentId: 'doc-pdf-1',
    documentName: 'sample.pdf',
    sourcePageNumber: 1,
    widthMm: 215.9,
    heightMm: 279.4,
    rotation: 0,
    selectedForPrint: true,
    isHighlighted: true,
    isBlankPage: false,
    colorProfile: 'color',
    inkCoveragePercent: 18,
    thumbnailDataUrl: 'data:image/png;base64,AA==',
    ...overrides,
  };
}

const mockPrinter: PrinterInfo = {
  name: 'Office LaserJet',
  driverName: 'PCL6',
  portName: 'USB001',
  isDefault: true,
  isNetwork: false,
  isVirtual: false,
  status: 'Ready',
  jobsInQueue: 0,
  capabilities: {
    supportedPapers: ['A4', 'A3', 'A5', 'Letter', 'Legal'],
    paperOptions: [
      { id: 'A4', name: 'ISO A4', widthMm: 210, heightMm: 297 },
      { id: 'A3', name: 'ISO A3', widthMm: 297, heightMm: 420 },
      { id: 'A5', name: 'A5', widthMm: 148, heightMm: 210 },
      { id: 'Letter', name: 'US Letter', widthMm: 215.9, heightMm: 279.4 },
      { id: 'Legal', name: 'US Legal', widthMm: 215.9, heightMm: 355.6 },
    ],
    supportedTrays: ['Auto Select', 'Tray 1'],
    supportedMediaTypes: ['Plain Paper'],
    supportedDpi: [600],
    supportsDuplex: true,
    supportsColor: true,
    supportsCollate: true,
    supportsBorderless: false,
    maxCopies: 99,
  },
  activeProfile: {
    printerName: 'Office LaserJet',
    paperSize: 'A4',
    paperName: 'ISO A4',
    paperWidthMm: 210,
    paperHeightMm: 297,
    tray: 'Auto Select',
    mediaType: 'Plain Paper',
    duplexMode: 'none',
    orientation: 'portrait',
    colorMode: 'color',
    dpi: 600,
    quality: 'normal',
    collate: true,
  },
};

describe('PDF page size detection & closest standard paper recommendation', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    useAppStore.setState({
      documents: [],
      pages: [],
      layout: { ...DEFAULT_LAYOUT, paperSize: 'A4', orientation: 'portrait' },
      effects: { ...DEFAULT_EFFECTS },
      settings: { ...DEFAULT_SETTINGS, language: 'en', theme: 'light' },
      printers: [mockPrinter],
      selectedPrinterName: mockPrinter.name,
      showPrintModal: false,
      showPageSetupModal: false,
      pageSetupInitialTab: 'paper',
    });
  });

  afterEach(() => {
    container.remove();
  });

  it('matches exact, rotated, and non-standard PDF dimensions to the closest standard preset', () => {
    const letter = recommendPaperSizeForDimensions(215.9, 279.4);
    expect(letter.paperSize).toBe('Letter');
    expect(letter.orientation).toBe('portrait');
    expect(letter.isExactMatch).toBe(true);

    // Near A5 trimmed brochure (150 × 212 mm -> closest is A5 148 × 210 mm)
    const nearA5 = recommendPaperSizeForDimensions(150, 212);
    expect(nearA5.paperSize).toBe('A5');
    expect(nearA5.isExactMatch).toBe(true);

    // Custom poster slightly larger than A3 (310 × 440 mm -> closest is A3 297 × 420 mm)
    const customPoster = recommendPaperSizeForDimensions(440, 310);
    expect(customPoster.paperSize).toBe('A3');
    expect(customPoster.orientation).toBe('landscape');
    expect(customPoster.isExactMatch).toBe(false);
    expect(customPoster.deltaMm).toBeGreaterThan(2);
  });

  it('detects rotated PDF pages and dominant size in mixed PDFs, ignoring pure image imports', () => {
    // Only non-PDF images -> returns null
    const imgDoc = makeDoc({ id: 'img-1', name: 'photo.jpg', fileType: 'image', mimeType: 'image/jpeg' });
    const imgPage = makePage({ documentId: 'img-1', documentName: 'photo.jpg', widthMm: 100, heightMm: 150 });
    expect(detectPdfPaperRecommendation([imgDoc], [imgPage])).toBeNull();

    // PDF with portrait box (297 × 420 mm) rotated 90 deg -> displayed Landscape A3
    const a3Doc = makeDoc({ id: 'd-a3', name: 'plan.pdf' });
    const a3RotatedPage = makePage({
      id: 'p-a3',
      documentId: 'd-a3',
      documentName: 'plan.pdf',
      widthMm: 297,
      heightMm: 420,
      rotation: 90,
    });
    const recA3 = detectPdfPaperRecommendation([a3Doc], [a3RotatedPage])!;
    expect(recA3.paperSize).toBe('A3');
    expect(recA3.orientation).toBe('landscape');
    expect(recA3.detectedWidthMm).toBe(420);
    expect(recA3.detectedHeightMm).toBe(297);

    // Mixed PDF (2 US Legal portrait pages + 1 A4 page -> recommends US Legal)
    const mixedDoc = makeDoc({ id: 'd-mix', name: 'contract.pdf', pageCount: 3 });
    const mixedPages = [
      makePage({ id: 'm1', documentId: 'd-mix', documentName: 'contract.pdf', widthMm: 210, heightMm: 297, isHighlighted: false }),
      makePage({ id: 'm2', documentId: 'd-mix', documentName: 'contract.pdf', widthMm: 215.9, heightMm: 355.6, isHighlighted: false }),
      makePage({ id: 'm3', documentId: 'd-mix', documentName: 'contract.pdf', widthMm: 215.9, heightMm: 355.6, isHighlighted: false }),
    ];
    const recMix = detectPdfPaperRecommendation([mixedDoc], mixedPages)!;
    expect(recMix.paperSize).toBe('Legal');
    expect(recMix.matchingPageCount).toBe(2);
    expect(recMix.pdfPageCount).toBe(3);
    expect(recMix.hasMixedSizes).toBe(true);

    // Matches driver paper name via alias/id
    const matchedDriver = findDriverPaperOptionForPreset('Letter', mockPrinter.capabilities.paperOptions!);
    expect(matchedDriver?.name).toBe('US Letter');
  });

  it('displays PDF paper recommendation in Print Modal, Page Setup, and QuickBar and applies it in one click', () => {
    const letterDoc = makeDoc({ id: 'd-letter', name: 'report.pdf' });
    const letterPage = makePage({
      id: 'p-letter',
      documentId: 'd-letter',
      documentName: 'report.pdf',
      widthMm: 279.4,
      heightMm: 215.9,
      rotation: 0,
    });

    useAppStore.setState({
      documents: [letterDoc],
      pages: [letterPage],
      showPrintModal: true,
    });

    const root = createRoot(container);
    act(() => {
      root.render(
        React.createElement(
          'div',
          null,
          React.createElement(QuickBar),
          React.createElement(ModalsAndToasts),
          React.createElement(PageSetupModal)
        )
      );
    });

    // QuickBar shows compact Apply Letter button & Print Modal shows recommendation banner
    expect(container.querySelector('[data-quickbar-recommended-paper]')).not.toBeNull();
    const recBox = container.querySelector('[data-pdf-paper-recommendation]')!;
    expect(recBox).not.toBeNull();
    expect(recBox.textContent).toContain('US Letter');
    expect(recBox.textContent).toContain('Landscape');

    // Click Apply in Print Modal
    const applyBtn = recBox.querySelector<HTMLButtonElement>('[data-apply-recommended-paper]')!;
    expect(applyBtn).not.toBeNull();
    act(() => applyBtn.click());

    const stateAfterApply = useAppStore.getState();
    expect(stateAfterApply.layout.paperSize).toBe('Letter');
    expect(stateAfterApply.layout.orientation).toBe('landscape');
    expect(stateAfterApply.printers[0].activeProfile.paperName).toBe('US Letter');
    expect(container.querySelector('[data-pdf-paper-matched]')).not.toBeNull();
    expect(container.querySelector('[data-quickbar-recommended-paper]')).toBeNull();

    // Reset to A4 Portrait and verify PageSetupModal Paper tab recommendation + Apply
    act(() => {
      useAppStore.setState({
        showPrintModal: false,
        showPageSetupModal: true,
        pageSetupInitialTab: 'paper',
        layout: { ...DEFAULT_LAYOUT, paperSize: 'A4', orientation: 'portrait' },
        printers: [mockPrinter],
      });
    });

    const setupModal = container.querySelector('[data-page-setup-modal]')!;
    expect(setupModal).not.toBeNull();
    const setupRec = setupModal.querySelector('[data-pdf-paper-recommendation]')!;
    expect(setupRec).not.toBeNull();
    const setupApply = setupRec.querySelector<HTMLButtonElement>('[data-apply-recommended-paper]')!;
    expect(setupApply).not.toBeNull();
    act(() => setupApply.click());

    expect(setupModal.querySelector<HTMLSelectElement>('[data-page-setup-paper]')?.value).toBe('US Letter');
    expect(setupModal.querySelector('[data-pdf-paper-matched]')).not.toBeNull();

    act(() => root.unmount());
  });
});
