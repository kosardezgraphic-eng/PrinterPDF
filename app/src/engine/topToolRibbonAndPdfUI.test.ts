// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageItem, SourceDocument } from '@shared/models';
import { TopToolRibbon } from '../components/TopToolRibbon';
import { QuickBar } from '../components/QuickBar';
import { ToolPanel } from '../components/ToolPanel';
import { ModalsAndToasts } from '../components/Modals';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';

const page: PageItem = {
  id: 'p1',
  documentId: 'd1',
  documentName: 'doc.pdf',
  sourcePageNumber: 1,
  widthMm: 210,
  heightMm: 297,
  rotation: 0,
  selectedForPrint: true,
  isHighlighted: true,
  isBlankPage: false,
  colorProfile: 'color',
  inkCoveragePercent: 12,
  thumbnailDataUrl: 'data:image/png;base64,AA==',
};

const doc: SourceDocument = {
  id: 'd1',
  name: 'doc.pdf',
  filePath: '',
  fileSize: 1024,
  fileType: 'pdf',
  mimeType: 'application/pdf',
  pageCount: 1,
  createdAt: '2026-01-01T00:00:00Z',
};

let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useAppStore.setState({
    pages: [page],
    documents: [doc],
    activePageId: 'p1',
    overlays: [],
    selectedOverlayId: null,
    effects: { ...DEFAULT_EFFECTS },
    layout: { ...DEFAULT_LAYOUT },
    settings: { ...DEFAULT_SETTINGS, language: 'en', theme: 'light' },
    activeInspectorTool: 'layout',
    inspectorCollapsed: false,
    eraseTool: 'off',
    canvasTool: 'move',
    pdfPreviewModal: null,
    pdfExportOptions: { imageHandling: 'preserve', compression: 'lossless' },
  });
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  container.remove();
});

describe('TopToolRibbon & ToolPanel routing', () => {
  it('renders Reset, preset menu, all tool icons, PDF export controls, and switches ToolPanel dynamically', () => {
    const root = createRoot(container);
    act(() => {
      root.render(
        React.createElement(
          'div',
          null,
          React.createElement(TopToolRibbon),
          React.createElement(ToolPanel)
        )
      );
    });

    const filePanel = container.querySelector('[data-ribbon-category-panel="file"]')!;
    expect(filePanel.querySelector('[data-ribbon-action="reset"]')).not.toBeNull();
    expect(filePanel.querySelector('[data-preset-menu-trigger]')).not.toBeNull();
    expect(filePanel.querySelector('[data-ribbon-action="open-project"]')).not.toBeNull();
    expect(container.querySelector('[data-snap-toggle]')).not.toBeNull();
    expect(container.querySelector('[data-smart-guides-toggle]')).not.toBeNull();
    const pdfGroup = filePanel.querySelector('[data-ribbon-pdf-export-group]')!;
    expect(pdfGroup).not.toBeNull();
    expect(pdfGroup.querySelector('[data-ribbon-action="save-as-pdf"]')).not.toBeNull();
    expect(pdfGroup.querySelector('[data-ribbon-action="view-pdf"]')).not.toBeNull();
    expect(pdfGroup.querySelector('[data-pdf-image-handling]')).not.toBeNull();
    expect(pdfGroup.querySelector('[data-pdf-compression]')).not.toBeNull();

    const clickTool = (selector: string) => {
      const btn = container.querySelector<HTMLButtonElement>(selector);
      expect(btn).not.toBeNull();
      act(() => btn!.click());
    };

    clickTool('[data-ribbon-tool="margins"]');
    expect(useAppStore.getState().activeInspectorTool).toBe('margins');
    expect(container.querySelector('[data-cross-margin-widget]')).not.toBeNull();

    clickTool('[data-ribbon-tool="custom-layout"]');
    expect(useAppStore.getState().activeInspectorTool).toBe('layout');
    expect(container.querySelector('[data-tool-panel]')?.getAttribute('data-active-inspector')).toBe('layout');

    clickTool('[data-ribbon-tool="watermark"]');
    expect(useAppStore.getState().activeInspectorTool).toBe('watermark');
    expect(container.querySelector('[data-watermark-control-panel]')).not.toBeNull();

    clickTool('[data-ribbon-tool="booklet"]');
    expect(useAppStore.getState().activeInspectorTool).toBe('booklet');
    expect(container.querySelector('[data-booklet-control-panel]')).not.toBeNull();

    clickTool('[data-ribbon-tool="eraser"]');
    expect(useAppStore.getState().activeInspectorTool).toBe('eraser');
    expect(useAppStore.getState().eraseTool).toBe('brush');
    expect(container.querySelector('[data-eraser-control-panel]')).not.toBeNull();

    // 'file' is deliberately absent: the ribbon used to carry a File tool tile that opened the same document
    // buttons that sit in the row above it, so it was removed rather than fixed.
    for (const tool of ['effects', 'crop', 'pdf', 'batch', 'printers', 'view', 'margins'] as const) {
      const ribbonKey = tool;
      clickTool(`[data-ribbon-tool="${ribbonKey}"]`);
      expect(useAppStore.getState().activeInspectorTool).toBe(tool);
      expect(container.querySelector('[data-tool-panel]')?.getAttribute('data-active-inspector')).toBe(tool);
    }
    expect(container.querySelector('[data-ribbon-tool="file"]')).toBeNull();
    // The other half of that tile's row is real work rather than a second copy of the document buttons.
    expect(container.querySelector('[data-ribbon-quick="save-project"]')).not.toBeNull();
    expect(container.querySelector('[data-ribbon-quick="diagnostics"]')).not.toBeNull();

    // Verify 4 category tabs + Quick-Access strip + Save As button exist; legacy 'file' tool tile stays absent
    expect(container.querySelector('[data-ribbon-tool="file"]')).toBeNull();
    expect(container.querySelector('[data-ribbon-quick="save-project"]')).not.toBeNull();
    expect(container.querySelector('[data-ribbon-quick="diagnostics"]')).not.toBeNull();
    expect(container.querySelector('[data-ribbon-action="save-as"]')).not.toBeNull();
    expect(container.querySelector('[data-ribbon-quick-access]')).not.toBeNull();

    for (const cat of ['file', 'layout', 'tools', 'view'] as const) {
      const tabBtn = container.querySelector<HTMLButtonElement>(`[data-ribbon-category="${cat}"]`)!;
      expect(tabBtn).not.toBeNull();
      const tabIcon = tabBtn.querySelector(`[data-ribbon-tab-icon="${cat}"]`);
      expect(tabIcon).not.toBeNull();
      expect(tabIcon?.tagName.toLowerCase()).toBe('svg');
      act(() => tabBtn.click());
      expect(tabBtn.getAttribute('aria-selected')).toBe('true');
      expect(tabBtn.getAttribute('data-ribbon-tab-theme')).toBe(cat);
      const panelShell = container.querySelector('[data-ribbon-panel-shell]')!;
      expect(panelShell.getAttribute('data-ribbon-active-theme')).toBe(cat);
      const activePanel = container.querySelector<HTMLElement>(`[data-ribbon-category-panel="${cat}"]`)!;
      expect(activePanel.getAttribute('data-ribbon-panel-theme')).toBe(cat);
      expect(activePanel.classList.contains('hidden')).toBe(false);
      for (const other of (['file', 'layout', 'tools', 'view'] as const).filter((c) => c !== cat)) {
        const otherPanel = container.querySelector<HTMLElement>(`[data-ribbon-category-panel="${other}"]`)!;
        expect(otherPanel.classList.contains('hidden')).toBe(true);
      }
    }

    // Every button inside the 4 category panels renders both an icon SVG and a visible text label
    const panelButtons = container.querySelectorAll<HTMLButtonElement>(
      '[data-ribbon-category-panel] button[data-ribbon-tool], [data-ribbon-category-panel] button[data-ribbon-action], [data-ribbon-category-panel] button[data-ribbon-quick], [data-ribbon-category-panel] button[data-snap-toggle], [data-ribbon-category-panel] button[data-smart-guides-toggle], [data-ribbon-category-panel] button[data-snap-grid-toggle]'
    );
    expect(panelButtons.length).toBeGreaterThanOrEqual(30);
    for (const btn of Array.from(panelButtons)) {
      if (btn.getAttribute('data-ribbon-action') === 'duplicate-array-menu') continue;
      expect(btn.querySelector('svg')).not.toBeNull();
      expect((btn.textContent ?? '').trim().length).toBeGreaterThan(0);
    }

    act(() => root.unmount());
  });

  it('renders QuickBar with separate application and printer rows, opens Save As modal, and omits legacy Merge button', () => {
    const root = createRoot(container);
    act(() => {
      root.render(
        React.createElement(
          'div',
          null,
          React.createElement(QuickBar),
          React.createElement(TopToolRibbon),
          React.createElement(ModalsAndToasts)
        )
      );
    });
    expect(container.querySelector('[data-quick-merge]')).toBeNull();

    const appRow = container.querySelector('[data-quickbar-app-row]')!;
    const printerRow = container.querySelector('[data-quickbar-printer-row]')!;
    expect(appRow).not.toBeNull();
    expect(printerRow).not.toBeNull();
    expect(appRow.querySelector('[data-app-mode-switcher]')).not.toBeNull();
    expect(appRow.querySelector('[data-quick-undo]')).not.toBeNull();
    expect(printerRow.querySelector('[data-quick-print]')).not.toBeNull();
    expect(printerRow.querySelector('[data-full-print-dialog]')).not.toBeNull();
    expect(printerRow.querySelector('[data-counter-trigger]')).not.toBeNull();

    // Print Now and Quick Print must sit right BEFORE the printer selector dropdown
    const printerGroup = printerRow.querySelector('[data-printer-selector-group]')!;
    const printNowBtn = printerRow.querySelector('[data-full-print-dialog]')!;
    const quickPrintBtn = printerRow.querySelector('[data-quick-print]')!;
    expect(printerGroup).not.toBeNull();
    expect(printNowBtn.nextElementSibling).toBe(quickPrintBtn);
    expect(quickPrintBtn.nextElementSibling).toBe(printerGroup);

    // Direct visual adjustment tools + Reset exist in Quick section (compact) and update state
    const quickStrip = container.querySelector('[data-ribbon-quick-access]')!;
    expect(quickStrip).not.toBeNull();
    const quickResetBtn = quickStrip.querySelector<HTMLButtonElement>('[data-ribbon-quick="reset"]')!;
    const quickGrayBtn = quickStrip.querySelector<HTMLButtonElement>('[data-ribbon-quick="grayscale"]')!;
    const quickBlackTextBtn = quickStrip.querySelector<HTMLButtonElement>('[data-ribbon-quick="black-text"]')!;
    const quickBwBtn = quickStrip.querySelector<HTMLButtonElement>('[data-ribbon-quick="bw-threshold"]')!;
    const quickBrightnessInput = quickStrip.querySelector<HTMLInputElement>('[data-ribbon-quick-slider="brightness"]')!;
    const quickContrastInput = quickStrip.querySelector<HTMLInputElement>('[data-ribbon-quick-slider="contrast"]')!;
    const quickGammaInput = quickStrip.querySelector<HTMLInputElement>('[data-ribbon-quick-slider="gamma"]')!;
    expect(quickResetBtn).not.toBeNull();
    expect(quickGrayBtn).not.toBeNull();
    expect(quickBlackTextBtn).not.toBeNull();
    expect(quickBwBtn).not.toBeNull();
    expect(quickBrightnessInput).not.toBeNull();
    expect(quickContrastInput).not.toBeNull();
    expect(quickGammaInput).not.toBeNull();

    act(() => {
      quickGrayBtn.click();
      quickBlackTextBtn.click();
      quickBwBtn.click();
    });
    expect(useAppStore.getState().pages[0].overrides?.grayscale).toBe(true);
    expect(useAppStore.getState().pages[0].overrides?.blackText).toBe(true);
    expect(useAppStore.getState().pages[0].overrides?.threshold).toBe(true);
    expect(quickStrip.querySelector<HTMLInputElement>('[data-ribbon-quick-slider="threshold"]')).not.toBeNull();

    // Adjustment controls live in Quick strip and are no longer duplicated inside the Tools tab panel
    const toolsPanel = container.querySelector('[data-ribbon-category-panel="tools"]')!;
    expect(toolsPanel.querySelector('[data-ribbon-tool="grayscale"]')).toBeNull();
    expect(toolsPanel.querySelector('[data-ribbon-tool="black-text"]')).toBeNull();
    expect(toolsPanel.querySelector('[data-ribbon-tool="bw-threshold"]')).toBeNull();
    expect(toolsPanel.querySelector('[data-ribbon-effect-brightness]')).toBeNull();
    expect(toolsPanel.querySelector('[data-ribbon-effect-contrast]')).toBeNull();
    expect(toolsPanel.querySelector('[data-ribbon-effect-gamma]')).toBeNull();

    // Open Save As modal from File tab -> switches format to .prsp and saves with custom name
    const fileTab = container.querySelector<HTMLButtonElement>('[data-ribbon-category="file"]')!;
    act(() => fileTab.click());
    const saveAsBtn = container.querySelector<HTMLButtonElement>('[data-ribbon-action="save-as"]')!;
    act(() => saveAsBtn.click());
    expect(useAppStore.getState().showSaveAsModal).toBe(true);
    expect(container.querySelector('[data-save-as-modal]')).not.toBeNull();
    expect(container.querySelector('[data-save-as-filename]')).not.toBeNull();

    act(() => {
      useAppStore.getState().setModalState('saveAs', false);
      root.unmount();
    });
  });

  it('updates pdfExportOptions from the PDF dropdowns in TopToolRibbon', () => {
    const root = createRoot(container);
    act(() => {
      root.render(React.createElement(TopToolRibbon));
    });

    const imgSelect = container.querySelector<HTMLSelectElement>('[data-pdf-image-handling]')!;
    const compSelect = container.querySelector<HTMLSelectElement>('[data-pdf-compression]')!;

    act(() => {
      imgSelect.value = 'downsample-300';
      imgSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    act(() => {
      compSelect.value = 'compact';
      compSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(useAppStore.getState().pdfExportOptions).toEqual({
      imageHandling: 'downsample-300',
      compression: 'compact',
    });

    act(() => root.unmount());
  });

  it('opens and closes the in-app PDF preview modal without calling window.open', () => {
    const openSpy = vi.spyOn(window, 'open');
    const origRevoke = URL.revokeObjectURL;
    const revokeSpy = vi.fn();
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeSpy });

    const root = createRoot(container);
    act(() => {
      useAppStore.setState({
        pdfPreviewModal: {
          url: 'blob:http://localhost/mock-pdf',
          fileName: 'PrintStudio-Preview.pdf',
          pageCount: 3,
          byteLength: 20480,
        },
      });
      root.render(React.createElement(ModalsAndToasts));
    });

    const modal = container.querySelector('[data-pdf-preview-modal]');
    const frame = container.querySelector<HTMLIFrameElement>('[data-pdf-preview-frame]');
    expect(modal).not.toBeNull();
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute('src')).toBe('blob:http://localhost/mock-pdf');
    expect(openSpy).not.toHaveBeenCalled();

    // Closing via Escape
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(useAppStore.getState().pdfPreviewModal).toBeNull();
    expect(container.querySelector('[data-pdf-preview-modal]')).toBeNull();

    // Re-open and close via close button
    act(() => {
      useAppStore.setState({
        pdfPreviewModal: {
          url: 'blob:http://localhost/mock-pdf-2',
          fileName: 'PrintStudio-Preview-2.pdf',
          pageCount: 1,
          byteLength: 4096,
        },
      });
    });
    const closeBtn = container.querySelector<HTMLButtonElement>('[data-pdf-preview-close]');
    expect(closeBtn).not.toBeNull();
    act(() => closeBtn!.click());
    expect(useAppStore.getState().pdfPreviewModal).toBeNull();

    openSpy.mockRestore();
    if (origRevoke) {
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: origRevoke });
    } else {
      delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
    }
    act(() => root.unmount());
  });

  it('displays live exportProgress percentages in QuickBar SavePDF and TopToolRibbon buttons', () => {
    const root = createRoot(container);
    act(() => {
      useAppStore.setState({ isExportingPdf: true, isGeneratingPdfPreview: false, exportProgress: 42 });
      root.render(
        React.createElement(
          'div',
          null,
          React.createElement(QuickBar),
          React.createElement(TopToolRibbon)
        )
      );
    });

    expect(container.textContent).toContain('SavePDF 42%');
    expect(container.querySelector('[data-ribbon-action="save-as-pdf"]')?.textContent).toContain('42%');

    act(() => {
      useAppStore.setState({ isExportingPdf: true, isGeneratingPdfPreview: true, exportProgress: 76 });
    });
    expect(container.querySelector('[data-ribbon-action="view-pdf"]')?.textContent).toContain('76%');

    act(() => {
      useAppStore.setState({ isExportingPdf: false, isGeneratingPdfPreview: false, exportProgress: 0 });
      root.unmount();
    });
  });

  it('opens Studio PDF preview via openPdfPreviewModal without re-parsing pdfBytes when sheetCount metadata is emitted', async () => {
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(() => 'blob:http://localhost/studio-preview-fast'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    try {
      const blankPage: PageItem = {
        ...page,
        id: 'blank-1',
        sourcePageNumber: 0,
        isBlankPage: true,
      };
      useAppStore.setState({
        documents: [],
        pages: [blankPage, { ...blankPage, id: 'blank-2' }],
        layout: { ...DEFAULT_LAYOUT, rows: 1, cols: 1, duplexMode: 'none' },
        pdfPreviewModal: null,
      });

      await useAppStore.getState().openPdfPreviewModal();
      const modalState = useAppStore.getState().pdfPreviewModal;
      expect(modalState).not.toBeNull();
      expect(modalState?.url).toBe('blob:http://localhost/studio-preview-fast');
      expect(modalState?.pageCount).toBe(2);
      expect((modalState?.byteLength ?? 0) > 0).toBe(true);
    } finally {
      if (origCreateObjectUrl) {
        Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: origCreateObjectUrl });
      } else {
        delete (URL as { createObjectURL?: unknown }).createObjectURL;
      }
      if (origRevokeObjectUrl) {
        Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: origRevokeObjectUrl });
      } else {
        delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
      }
    }
  });
});
