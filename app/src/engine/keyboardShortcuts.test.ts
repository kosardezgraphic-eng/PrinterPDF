import { describe, expect, it, vi } from 'vitest';
import type { LayoutSettings, PageItem } from '@shared/models';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT } from '../store/useAppStore';
import { handleStudioShortcutKey, type ShortcutKeyLike } from './keyboardShortcuts';
import { computeImpositionSheets } from './layoutEngine';
import { IDENTITY_TRANSFORM } from './pageGeometry';
import { PREVIEW_PX_PER_MM } from './viewNavigation';

function makePage(id: string, isHighlighted = false): PageItem {
  return {
    id,
    documentId: 'doc-1',
    documentName: 'doc.pdf',
    sourcePageNumber: 1,
    widthMm: 100,
    heightMm: 150,
    rotation: 0,
    selectedForPrint: true,
    isHighlighted,
    isBlankPage: false,
    colorProfile: 'color',
    inkCoveragePercent: 20,
    thumbnailDataUrl: '',
  };
}

function makeKey(overrides: Partial<ShortcutKeyLike>): ShortcutKeyLike {
  return {
    key: '',
    code: '',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    target: null,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...overrides,
  };
}

function createMockState(overrides: Record<string, unknown> = {}) {
  const pages = [makePage('p1', true), makePage('p2', false), makePage('p3', false)];
  const state = {
    pages,
    documents: [],
    overlays: [],
    activePageId: 'p1',
    activeOccurrenceKey: null,
    editScope: 'selected',
    canvasTool: 'move',
    eraseTool: 'off',
    activeInspectorTool: 'layout',
    inspectorCollapsed: false,
    selectedOverlayId: null as string | null,
    selectedOverlayIds: [] as string[],
    layout: { ...DEFAULT_LAYOUT, placementMode: 'sequential', rows: 1, cols: 2, mirrorPrint: false } as LayoutSettings,
    effects: { ...DEFAULT_EFFECTS, scope: 'all', grayscale: false },
    printers: [],
    selectedPrinterName: '',
    zoomPercent: 100,
    quickPrintCopies: 2,
    snapToGridEnabled: false,
    showRulers: false,
    snapEnabled: false,
    showShortcutsModal: false,
    setEraseTool: vi.fn((eraseTool: string) => { state.eraseTool = eraseTool; }),
    setCanvasTool: vi.fn((canvasTool: string) => { state.canvasTool = canvasTool; }),
    setActiveInspectorTool: vi.fn((tool: string) => { state.activeInspectorTool = tool; }),
    addTextOverlay: vi.fn(),
    addShapeOverlay: vi.fn(),
    rotatePages: vi.fn(),
    rotateCell: vi.fn(),
    updateLayout: vi.fn((patch: Record<string, unknown>) => { state.layout = { ...state.layout, ...patch }; }),
    updateEffects: vi.fn(),
    applyEffectsToCell: vi.fn(),
    applyEffectsToPages: vi.fn(),
    toggleMirrorPrint: vi.fn(),
    updatePrinterProfile: vi.fn(async () => undefined),
    setQuickPrintCopies: vi.fn((copies: number) => { state.quickPrintCopies = copies; }),
    openPdfPreviewModal: vi.fn(async () => undefined),
    requestPreviewPage: vi.fn(),
    focusPageFromPreview: vi.fn(),
    applyCellTransform: vi.fn(),
    applyPageGeometry: vi.fn(),
    insertBlankPagesAfter: vi.fn(),
    exportMergedOrImposedPdf: vi.fn(async () => undefined),
    undo: vi.fn(),
    redo: vi.fn(),
    setModalState: vi.fn(),
    silentPrintNow: vi.fn(async () => undefined),
    savePspProject: vi.fn(),
    savePspProjectAs: vi.fn(),
    duplicatePages: vi.fn(),
    selectAllForPrint: vi.fn(),
    toggleGlobalInvert: vi.fn(),
    triggerFitPage: vi.fn(),
    setSnapToGridEnabled: vi.fn(),
    setShowRulers: vi.fn(),
    setSnapEnabled: vi.fn(),
    spendEraseKey: vi.fn(() => false),
    removeOverlays: vi.fn(),
    removeOverlay: vi.fn(),
    deletePages: vi.fn(),
    ...overrides,
  };
  return state;
}

describe('handleStudioShortcutKey', () => {
  it('switches studio tools and toggles crop / perspective / measure / eraser', () => {
    const state = createMockState();

    // C -> crop, second C -> move
    let e = makeKey({ key: 'c', code: 'KeyC' });
    expect(handleStudioShortcutKey(e, state as never)).toBe(true);
    expect(state.canvasTool).toBe('crop');
    expect(state.activeInspectorTool).toBe('crop');

    e = makeKey({ key: 'ز', code: 'KeyC' }); // Persian layout fallback
    expect(handleStudioShortcutKey(e, state as never)).toBe(true);
    expect(state.canvasTool).toBe('move');

    // P -> perspective-crop, second P -> move
    expect(handleStudioShortcutKey(makeKey({ key: 'p', code: 'KeyP' }), state as never)).toBe(true);
    expect(state.canvasTool).toBe('perspective-crop');
    expect(handleStudioShortcutKey(makeKey({ key: 'p', code: 'KeyP' }), state as never)).toBe(true);
    expect(state.canvasTool).toBe('move');

    // L -> layout
    expect(handleStudioShortcutKey(makeKey({ key: 'l', code: 'KeyL' }), state as never)).toBe(true);
    expect(state.activeInspectorTool).toBe('layout');

    // V -> select & move
    state.canvasTool = 'crop';
    state.eraseTool = 'brush';
    expect(handleStudioShortcutKey(makeKey({ key: 'v', code: 'KeyV' }), state as never)).toBe(true);
    expect(state.canvasTool).toBe('move');
    expect(state.eraseTool).toBe('off');

    // E -> eraser toggle
    expect(handleStudioShortcutKey(makeKey({ key: 'e', code: 'KeyE' }), state as never)).toBe(true);
    expect(state.eraseTool).toBe('brush');
    expect(state.activeInspectorTool).toBe('eraser');
    expect(handleStudioShortcutKey(makeKey({ key: 'e', code: 'KeyE' }), state as never)).toBe(true);
    expect(state.eraseTool).toBe('off');

    // T -> text (adds text overlay when none exists)
    expect(handleStudioShortcutKey(makeKey({ key: 't', code: 'KeyT' }), state as never)).toBe(true);
    expect(state.addTextOverlay).toHaveBeenCalledTimes(1);
    expect(state.activeInspectorTool).toBe('text');

    // S -> shapes (adds rectangle overlay when none exists)
    expect(handleStudioShortcutKey(makeKey({ key: 's', code: 'KeyS' }), state as never)).toBe(true);
    expect(state.addShapeOverlay).toHaveBeenCalledWith('rectangle');
    expect(state.activeInspectorTool).toBe('shape');

    // W -> watermark, F -> effects
    expect(handleStudioShortcutKey(makeKey({ key: 'w', code: 'KeyW' }), state as never)).toBe(true);
    expect(state.activeInspectorTool).toBe('watermark');
    expect(handleStudioShortcutKey(makeKey({ key: 'f', code: 'KeyF' }), state as never)).toBe(true);
    expect(state.activeInspectorTool).toBe('effects');

    // M -> measure toggle
    expect(handleStudioShortcutKey(makeKey({ key: 'm', code: 'KeyM' }), state as never)).toBe(true);
    expect(state.canvasTool).toBe('measure');
    expect(handleStudioShortcutKey(makeKey({ key: 'm', code: 'KeyM' }), state as never)).toBe(true);
    expect(state.canvasTool).toBe('move');
  });

  it('rotates with Ctrl+Arrow keys (Right=CCW, Left=CW, Down=180)', () => {
    const state = createMockState();

    expect(handleStudioShortcutKey(makeKey({ key: 'ArrowRight', ctrlKey: true }), state as never)).toBe(true);
    expect(state.rotatePages).toHaveBeenLastCalledWith(['p1'], 270);

    expect(handleStudioShortcutKey(makeKey({ key: 'ArrowLeft', ctrlKey: true }), state as never)).toBe(true);
    expect(state.rotatePages).toHaveBeenLastCalledWith(['p1'], 90);

    expect(handleStudioShortcutKey(makeKey({ key: 'ArrowDown', ctrlKey: true }), state as never)).toBe(true);
    expect(state.rotatePages).toHaveBeenLastCalledWith(['p1'], 180);
  });

  it('switches grid placement mode with Ctrl+R (repeat) and Ctrl+L (sequential)', () => {
    const state = createMockState();

    expect(handleStudioShortcutKey(makeKey({ key: 'r', code: 'KeyR', ctrlKey: true }), state as never)).toBe(true);
    expect(state.updateLayout).toHaveBeenLastCalledWith({ placementMode: 'step-and-repeat' });
    expect(state.rotatePages).not.toHaveBeenCalled();

    expect(handleStudioShortcutKey(makeKey({ key: 'l', code: 'KeyL', ctrlKey: true }), state as never)).toBe(true);
    expect(state.updateLayout).toHaveBeenLastCalledWith({ placementMode: 'sequential' });
  });

  it('navigates Home/End to first/last page and opens PDF preview on Ctrl+Alt+P', () => {
    const state = createMockState();

    expect(handleStudioShortcutKey(makeKey({ key: 'Home' }), state as never)).toBe(true);
    expect(state.requestPreviewPage).toHaveBeenLastCalledWith('p1');
    expect(state.focusPageFromPreview).toHaveBeenLastCalledWith('p1');

    expect(handleStudioShortcutKey(makeKey({ key: 'End' }), state as never)).toBe(true);
    expect(state.requestPreviewPage).toHaveBeenLastCalledWith('p3');
    expect(state.focusPageFromPreview).toHaveBeenLastCalledWith('p3');

    expect(
      handleStudioShortcutKey(makeKey({ key: 'ح', code: 'KeyP', ctrlKey: true, altKey: true }), state as never)
    ).toBe(true);
    expect(state.openPdfPreviewModal).toHaveBeenCalledTimes(1);
  });

  it('handles grayscale, mirror, orientation, duplex, and print copies shortcuts', () => {
    const state = createMockState();

    expect(handleStudioShortcutKey(makeKey({ key: 'g', code: 'KeyG' }), state as never)).toBe(true);
    expect(state.updateEffects).toHaveBeenCalledWith({ grayscale: true }, true);

    expect(handleStudioShortcutKey(makeKey({ key: 'i', code: 'KeyI' }), state as never)).toBe(true);
    expect(state.toggleMirrorPrint).toHaveBeenCalledTimes(1);

    // / toggles portrait/landscape via layout when no printer selected
    const initialOrientation = state.layout.orientation;
    expect(handleStudioShortcutKey(makeKey({ key: '/', code: 'Slash' }), state as never)).toBe(true);
    expect(state.updateLayout).toHaveBeenLastCalledWith({
      orientation: initialOrientation === 'portrait' ? 'landscape' : 'portrait',
    });

    // 1 / 2 / 3 duplex modes
    expect(handleStudioShortcutKey(makeKey({ key: '1', code: 'Digit1' }), state as never)).toBe(true);
    expect(state.updateLayout).toHaveBeenLastCalledWith({ duplexMode: 'none' });
    expect(handleStudioShortcutKey(makeKey({ key: '2', code: 'Digit2' }), state as never)).toBe(true);
    expect(state.updateLayout).toHaveBeenLastCalledWith({ duplexMode: 'long-edge' });
    expect(handleStudioShortcutKey(makeKey({ key: '3', code: 'Digit3' }), state as never)).toBe(true);
    expect(state.updateLayout).toHaveBeenLastCalledWith({ duplexMode: 'short-edge' });

    // + / - adjust quickPrintCopies
    expect(handleStudioShortcutKey(makeKey({ key: '+', code: 'Equal', shiftKey: true }), state as never)).toBe(true);
    expect(state.setQuickPrintCopies).toHaveBeenLastCalledWith(3);
    expect(handleStudioShortcutKey(makeKey({ key: '-', code: 'Minus' }), state as never)).toBe(true);
    expect(state.setQuickPrintCopies).toHaveBeenLastCalledWith(2);

    // Numpad support
    expect(handleStudioShortcutKey(makeKey({ key: '+', code: 'NumpadAdd' }), state as never)).toBe(true);
    expect(state.setQuickPrintCopies).toHaveBeenLastCalledWith(3);
    expect(handleStudioShortcutKey(makeKey({ key: '-', code: 'NumpadSubtract' }), state as never)).toBe(true);
    expect(state.setQuickPrintCopies).toHaveBeenLastCalledWith(2);
  });

  it('nudges selected image pixel-by-pixel with arrow keys in move mode', () => {
    const state = createMockState({ zoomPercent: 100 });
    const sheets = computeImpositionSheets(state.pages, state.layout);
    const cell = sheets.flatMap((s) => s.cells).find((c) => c.page?.id === 'p1')!;
    const expectedStepX = 1 / Math.max(1, cell.cellWidthMm * PREVIEW_PX_PER_MM);
    const expectedStepY10 = 10 / Math.max(1, cell.cellHeightMm * PREVIEW_PX_PER_MM);

    expect(handleStudioShortcutKey(makeKey({ key: 'ArrowRight' }), state as never)).toBe(true);
    expect(state.applyPageGeometry).toHaveBeenLastCalledWith('p1', 'selected', {
      kind: 'transform',
      transform: { ...IDENTITY_TRANSFORM, x: expectedStepX, y: 0 },
    });

    expect(handleStudioShortcutKey(makeKey({ key: 'ArrowDown', shiftKey: true }), state as never)).toBe(true);
    expect(state.applyPageGeometry).toHaveBeenLastCalledWith('p1', 'selected', {
      kind: 'transform',
      transform: { ...IDENTITY_TRANSFORM, x: 0, y: expectedStepY10 },
    });

    // Sheet coordinates stay unflipped when mirrorPrint only mirrors image content
    state.layout = { ...state.layout, mirrorPrint: true };
    expect(handleStudioShortcutKey(makeKey({ key: 'ArrowRight' }), state as never)).toBe(true);
    expect(state.applyPageGeometry).toHaveBeenLastCalledWith('p1', 'selected', {
      kind: 'transform',
      transform: { ...IDENTITY_TRANSFORM, x: expectedStepX, y: 0 },
    });

    // Does not nudge when an overlay is selected or not in move mode
    state.applyPageGeometry.mockClear();
    state.selectedOverlayId = 'ov-1';
    expect(handleStudioShortcutKey(makeKey({ key: 'ArrowRight' }), state as never)).toBe(false);
    expect(state.applyPageGeometry).not.toHaveBeenCalled();

    state.selectedOverlayId = null;
    state.canvasTool = 'crop';
    expect(handleStudioShortcutKey(makeKey({ key: 'ArrowRight' }), state as never)).toBe(false);
    expect(state.applyPageGeometry).not.toHaveBeenCalled();
  });

  it('ignores single-key shortcuts while composing or on form SELECT/INPUT elements', () => {
    const state = createMockState();
    expect(handleStudioShortcutKey(makeKey({ key: 'c', code: 'KeyC', isComposing: true }), state as never)).toBe(false);
    expect(handleStudioShortcutKey(makeKey({ key: 'c', code: 'KeyC', target: { tagName: 'INPUT' } as unknown as EventTarget }), state as never)).toBe(false);
    expect(handleStudioShortcutKey(makeKey({ key: '1', code: 'Digit1', target: { tagName: 'SELECT' } as unknown as EventTarget }), state as never)).toBe(false);
    expect(state.setCanvasTool).not.toHaveBeenCalled();
    expect(state.updateLayout).not.toHaveBeenCalled();
  });
});
