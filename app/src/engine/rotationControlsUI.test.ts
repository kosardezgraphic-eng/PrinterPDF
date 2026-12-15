// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PageItem,
  PageOverlayImage,
  PageOverlayNumbering,
  PageOverlayShape,
  PageOverlayText,
  SourceDocument,
} from '@shared/models';
import { SidebarPages } from '../components/SidebarPages';
import { PreviewWorkspace } from '../components/PreviewWorkspace';
import { ToolPanel } from '../components/ToolPanel';
import { ShapeControlPanel } from '../components/ShapeControlPanel';
import { ImageControlPanel } from '../components/ImageControlPanel';
import { TextControlPanel } from '../components/TextControlPanel';
import { NumberingControlPanel } from '../components/NumberingControlPanel';
import { LithographyWorkspace } from '../components/LithographyWorkspace';
import { computeImpositionSheets } from './layoutEngine';
import { createDefaultLithoColorSettings, createDefaultLithoPresets } from './lithographyColor';
import * as lithographyPreflight from './lithographyPreflight';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';

const makeDoc = (id = 'doc1'): SourceDocument => ({
  id,
  name: `${id}.pdf`,
  filePath: '',
  fileSize: 100,
  fileType: 'pdf',
  mimeType: 'application/pdf',
  pageCount: 2,
  createdAt: '',
});

const makePage = (id = 'p1', isHighlighted = true): PageItem => ({
  id,
  documentId: 'doc1',
  documentName: 'doc1.pdf',
  sourcePageNumber: 1,
  widthMm: 100,
  heightMm: 150,
  rotation: 0,
  selectedForPrint: true,
  isHighlighted,
  isBlankPage: false,
  colorProfile: 'color',
  inkCoveragePercent: 0,
  thumbnailDataUrl: 'data:image/png;base64,AA==',
});

const baseLayout = {
  ...DEFAULT_LAYOUT,
  paperSize: 'Custom' as const,
  customWidthMm: 220,
  customHeightMm: 300,
  rows: 1,
  cols: 2,
  duplexMode: 'none' as const,
  marginMode: 'custom' as const,
  marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
  horizontalGutterMm: 10,
  verticalGutterMm: 0,
  autoRotateToFit: false,
  showCellBorders: false,
  rulerGuides: [],
  cellOverrides: {},
};

const makeImageOverlay = (): PageOverlayImage => ({
  id: 'img-1',
  kind: 'image',
  target: 'sheet',
  targetScope: 'all',
  targetPageIds: [],
  targetSheetIndex: 1,
  xPercent: 10,
  yPercent: 10,
  widthPercent: 25,
  heightPercent: 20,
  opacity: 1,
  rotation: 0,
  src: 'data:image/png;base64,AA==',
  name: 'logo',
  naturalWidth: 200,
  naturalHeight: 100,
  fit: 'fill',
  lockAspect: true,
});

const makeShapeOverlay = (): PageOverlayShape => ({
  id: 'shp-1',
  kind: 'shape',
  type: 'rectangle',
  target: 'sheet',
  targetScope: 'all',
  targetPageIds: [],
  targetSheetIndex: 1,
  xPercent: 15,
  yPercent: 15,
  widthPercent: 25,
  heightPercent: 20,
  opacity: 1,
  rotation: 0,
  fillColor: 'transparent',
  strokeColor: '#000000',
  strokeWidth: 1,
  strokeStyle: 'solid',
  borderRadius: 0,
  lockAspect: false,
});

const makeTextOverlay = (): PageOverlayText => ({
  id: 'txt-1',
  kind: 'text',
  target: 'sheet',
  targetScope: 'all',
  targetPageIds: [],
  targetSheetIndex: 1,
  xPercent: 20,
  yPercent: 20,
  widthPercent: 30,
  heightPercent: 12,
  opacity: 1,
  rotation: 0,
  text: 'Label',
  fontSize: 16,
  fontFamily: 'Inter',
  color: '#000000',
  bold: false,
  italic: false,
  underline: false,
  align: 'center',
});

const makeNumberingOverlay = (): PageOverlayNumbering => ({
  id: 'num-1',
  kind: 'numbering',
  enabled: true,
  target: 'sheet',
  targetScope: 'all',
  targetPageIds: [],
  targetSheetIndex: 1,
  xPercent: 25,
  yPercent: 25,
  widthPercent: 20,
  heightPercent: 10,
  opacity: 1,
  rotation: 0,
  fontSize: 14,
  fontFamily: 'Inter',
  color: '#000000',
  bold: false,
  italic: false,
  format: 'english',
  template: '{page}',
  startOffset: 1,
  padZeros: 0,
  customScript: '',
});

let root: Root;
let host: HTMLDivElement;

function dispatchContextMenu(el: Element) {
  const ev = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: 40,
    clientY: 60,
  });
  act(() => {
    el.dispatchEvent(ev);
  });
  expect(ev.defaultPrevented).toBe(true);
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useAppStore.setState({
    documents: [makeDoc()],
    pages: [makePage('p1', true), makePage('p2', false)],
    bookmarks: [],
    overlays: [],
    selectedOverlayId: null,
    selectedOverlayIds: [],
    textEdit: null,
    settings: { ...DEFAULT_SETTINGS, language: 'en', unit: 'mm' },
    layout: { ...baseLayout },
    activePageId: 'p1',
    activeSheetIndex: 0,
    activeOccurrenceKey: null,
    activeInspectorTool: 'image',
    canvasTool: 'move',
    editScope: 'current',
    viewMode: 'single',
    sidebarTab: 'pages',
    sidebarReveal: null,
    previewPageRequest: null,
    toasts: [],
  } as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('CW 90°, CCW 90° and 180° rotation buttons and context menus', () => {
  it('supports 90° CCW, 90° CW and 180° in SidebarPages toolbar and context menu', () => {
    act(() => {
      root.render(React.createElement(SidebarPages));
    });

    // Toolbar CCW: 0 -> 270
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-sidebar-rotate-ccw-90]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(270);

    // Toolbar 180°: 270 -> 90
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-sidebar-rotate-180]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(90);

    // Toolbar CW: 90 -> 180
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-sidebar-rotate-90]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(180);

    // Context menu CCW, CW, 180°
    const card = host.querySelector<HTMLElement>('[data-page-id="p1"]')!;
    dispatchContextMenu(card);
    act(() => {
      document.body.querySelector<HTMLButtonElement>('[data-page-context-menu] [data-context-action="rotate-ccw"]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(90);

    dispatchContextMenu(card);
    act(() => {
      document.body.querySelector<HTMLButtonElement>('[data-page-context-menu] [data-context-action="rotate-180"]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(270);

    dispatchContextMenu(card);
    act(() => {
      document.body.querySelector<HTMLButtonElement>('[data-page-context-menu] [data-context-action="rotate"]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(0);
  });

  it('supports 90° CW, 90° CCW and 180° in PageCanvasCell context menu, PreviewWorkspace align bar and sheet menu', () => {
    const firstCell = computeImpositionSheets(useAppStore.getState().pages, useAppStore.getState().layout)[0].cells[0];
    act(() => {
      useAppStore.setState({ activeOccurrenceKey: firstCell.occurrenceKey! } as never);
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(PreviewWorkspace, { onCursorMoveMm: () => {} }),
          React.createElement(ToolPanel)
        )
      );
    });

    // Studio contextual align bar buttons
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-studio-rotate-ccw-90]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(270);

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-studio-rotate-180]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(90);

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-studio-rotate-90]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(180);

    // CanvasTransformControls panel buttons inside ToolPanel
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-panel-rotate-ccw-90]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(90);

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-panel-rotate-180]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(270);

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-panel-rotate-90]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(0);

    // Cell right-click menu
    const cellEl = host.querySelector<HTMLElement>('[data-canvas-page-id="p1"]')!;
    dispatchContextMenu(cellEl);
    act(() => {
      document.body.querySelector<HTMLButtonElement>('[data-layer-menu] [data-context-action="rotate-page-ccw"]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(270);

    dispatchContextMenu(cellEl);
    act(() => {
      document.body.querySelector<HTMLButtonElement>('[data-layer-menu] [data-context-action="rotate-page-180"]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(90);

    dispatchContextMenu(cellEl);
    act(() => {
      document.body.querySelector<HTMLButtonElement>('[data-layer-menu] [data-context-action="rotate-page"]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(180);

    // Sheet right-click menu (and verify page-setup stays last)
    const sheetEl = host.querySelector<HTMLElement>('[data-sheet-canvas-index="0"]')!;
    dispatchContextMenu(sheetEl);
    const sheetMenuActions = Array.from(
      document.body.querySelectorAll('[data-sheet-context-menu] [data-context-action]')
    ).map((el) => el.getAttribute('data-context-action'));
    expect(sheetMenuActions).toContain('rotate-sheet-cw');
    expect(sheetMenuActions).toContain('rotate-sheet-ccw');
    expect(sheetMenuActions).toContain('rotate-sheet-180');
    expect(sheetMenuActions[sheetMenuActions.length - 1]).toBe('page-setup');

    act(() => {
      document.body.querySelector<HTMLButtonElement>('[data-sheet-context-menu] [data-context-action="rotate-sheet-180"]')!.click();
    });
    expect(useAppStore.getState().pages[0].rotation).toBe(0);
    expect(useAppStore.getState().pages[1].rotation).toBe(180);
  });

  it('supports 90° CW, 90° CCW and 180° in overlay right-click context menu for images, shapes, text and numbering', () => {
    const img = makeImageOverlay();
    const shp = makeShapeOverlay();
    const txt = makeTextOverlay();
    const num = makeNumberingOverlay();

    act(() => {
      useAppStore.setState({ overlays: [img, shp, txt, num], selectedOverlayId: img.id } as never);
      root.render(React.createElement(PreviewWorkspace, { onCursorMoveMm: () => {} }));
    });

    for (const id of [img.id, shp.id, txt.id, num.id]) {
      const overlayEl = host.querySelector<HTMLElement>(`[data-overlay-id="${id}"]`)!;
      expect(overlayEl).toBeTruthy();

      dispatchContextMenu(overlayEl);
      act(() => {
        document.body.querySelector<HTMLButtonElement>('[data-image-context-menu] [data-context-action="overlay-rotate-ccw"]')!.click();
      });
      expect(useAppStore.getState().overlays.find((o) => o.id === id)!.rotation).toBe(270);

      dispatchContextMenu(overlayEl);
      act(() => {
        document.body.querySelector<HTMLButtonElement>('[data-image-context-menu] [data-context-action="overlay-rotate-180"]')!.click();
      });
      expect(useAppStore.getState().overlays.find((o) => o.id === id)!.rotation).toBe(90);

      dispatchContextMenu(overlayEl);
      act(() => {
        document.body.querySelector<HTMLButtonElement>('[data-image-context-menu] [data-context-action="overlay-rotate-cw"]')!.click();
      });
      expect(useAppStore.getState().overlays.find((o) => o.id === id)!.rotation).toBe(180);
    }

    // Studio contextual bar for selected overlay
    act(() => {
      useAppStore.setState({ selectedOverlayId: shp.id } as never);
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-studio-rotate-ccw-90]')!.click();
    });
    expect(useAppStore.getState().overlays.find((o) => o.id === shp.id)!.rotation).toBe(90);

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-studio-rotate-180]')!.click();
    });
    expect(useAppStore.getState().overlays.find((o) => o.id === shp.id)!.rotation).toBe(270);
  });

  it('supports 90° CW, 90° CCW and 180° in ShapeControlPanel, ImageControlPanel, TextControlPanel and NumberingControlPanel', () => {
    const img = makeImageOverlay();
    const shp = makeShapeOverlay();
    const txt = makeTextOverlay();
    const num = makeNumberingOverlay();

    act(() => {
      useAppStore.setState({ overlays: [img, shp, txt, num], selectedOverlayId: img.id } as never);
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(ImageControlPanel),
          React.createElement(ShapeControlPanel),
          React.createElement(TextControlPanel),
          React.createElement(NumberingControlPanel)
        )
      );
    });

    const cases: Array<{ id: string; prefix: string }> = [
      { id: img.id, prefix: 'image' },
      { id: shp.id, prefix: 'shape' },
      { id: txt.id, prefix: 'text' },
      { id: num.id, prefix: 'numbering' },
    ];

    for (const c of cases) {
      act(() => {
        useAppStore.setState({ selectedOverlayId: c.id } as never);
      });
      act(() => {
        host.querySelector<HTMLButtonElement>(`[data-${c.prefix}-rotate-ccw-90]`)!.click();
      });
      expect(useAppStore.getState().overlays.find((o) => o.id === c.id)!.rotation).toBe(270);

      act(() => {
        host.querySelector<HTMLButtonElement>(`[data-${c.prefix}-rotate-180]`)!.click();
      });
      expect(useAppStore.getState().overlays.find((o) => o.id === c.id)!.rotation).toBe(90);

      act(() => {
        host.querySelector<HTMLButtonElement>(`[data-${c.prefix}-rotate-90]`)!.click();
      });
      expect(useAppStore.getState().overlays.find((o) => o.id === c.id)!.rotation).toBe(180);
    }
  });

  it('supports 90° CCW, 90° CW and 180° in LithographyWorkspace toolbar', async () => {
    vi.spyOn(lithographyPreflight, 'renderPdfPageToRgba').mockResolvedValue({
      width: 24,
      height: 36,
      rgba: new Uint8ClampedArray(24 * 36 * 4).fill(210),
    });

    const job = {
      id: 'job-rot-1',
      fileName: 'rot-test.pdf',
      sourceFormat: 'PDF' as const,
      fileSizeBytes: 1024,
      sourceBytes: new Uint8Array([37, 80, 68, 70]),
      status: 'done' as const,
      addedAt: new Date().toISOString(),
      metadata: {
        fileName: 'rot-test.pdf',
        sourceFormat: 'PDF' as const,
        pdfVersion: '1.7',
        pageCount: 1,
        fileSizeBytes: 1024,
        colorSpaces: ['DeviceCMYK'],
        overallColorMode: 'CMYK' as const,
        detectedSpots: [],
        hasAnyTransparency: false,
        hasAnyOverprint: false,
        unembeddedFonts: [],
        embeddedFontsCount: 1,
        pages: [
          {
            pageNumber: 1,
            widthMm: 100,
            heightMm: 150,
            mediaBoxMm: { x: 0, y: 0, width: 100, height: 150 },
            trimBoxMm: { x: 3, y: 3, width: 94, height: 144 },
            bleedBoxMm: { x: 0, y: 0, width: 100, height: 150 },
            hasExplicitTrimBox: true,
            hasExplicitBleedBox: true,
            hasMinBleed3Mm: true,
            minBleedMm: 3,
            colorSpaces: ['DeviceCMYK'],
            imageCount: 1,
            minEffectiveDpi: 300,
            lowResImages: [],
            hairlineCount: 0,
            hasRgbOrLab: false,
            hasTransparency: false,
            hasSuspiciousOverprint: false,
            estimatedMaxTacPercent: 200,
            tacExceedAreaPercent: 0,
            textColorSummary: '100% K',
          },
        ],
      },
    };

    useAppStore.setState({
      appMode: 'lithography',
      lithoJobs: [job],
      lithoSelectedJobId: job.id,
      lithoSelectedPageNumber: 1,
      lithoColorSettings: createDefaultLithoColorSettings(),
      lithoTacThreshold: 300,
      lithoPresets: createDefaultLithoPresets(),
      lithoActivePresetId: 'preset-fogra39-coated',
      lithoLastExportFiles: [],
    });

    await act(async () => {
      root.render(React.createElement(LithographyWorkspace));
    });

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-litho-rotate-ccw-90]')!.click();
    });
    expect(useAppStore.getState().lithoExportSettings.formPlacement?.rotationDeg).toBe(-90);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-litho-rotate-180]')!.click();
    });
    expect(useAppStore.getState().lithoExportSettings.formPlacement?.rotationDeg).toBe(90);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-litho-rotate-90]')!.click();
    });
    expect(useAppStore.getState().lithoExportSettings.formPlacement?.rotationDeg).toBe(180);
  });
});
