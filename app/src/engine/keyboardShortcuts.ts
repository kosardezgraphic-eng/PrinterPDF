import type { DuplexMode } from '@shared/models';
import type { InspectorToolId, useAppStore } from '../store/useAppStore';
import { resolvePageEffects } from './effectsPipeline';
import { cellOccurrenceKey, computeImpositionSheets } from './layoutEngine';
import { IDENTITY_TRANSFORM } from './pageGeometry';
import { PREVIEW_PX_PER_MM } from './viewNavigation';

type AppState = ReturnType<typeof useAppStore.getState>;

export interface ShortcutKeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  target?: EventTarget | null;
  preventDefault: () => void;
  stopPropagation: () => void;
}

export function resolveShortcutLowerKey(e: Pick<ShortcutKeyLike, 'key' | 'code'>): string {
  const rawLowerKey = e.key.toLowerCase();
  if (/^[a-z]$/.test(rawLowerKey)) return rawLowerKey;
  if (e.code && /^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
  return rawLowerKey;
}

export function getShortcutTargetPageIds(state: AppState): string[] {
  const highlighted = state.pages.filter((p) => p.isHighlighted).map((p) => p.id);
  if (highlighted.length > 0) return highlighted;
  if (state.activePageId) return [state.activePageId];
  return state.pages.length > 0 ? [state.pages[0].id] : [];
}

function getActivePrinter(state: AppState) {
  return (
    state.printers.find((p) => p.name === state.selectedPrinterName) ??
    state.printers.find((p) => p.isDefault) ??
    state.printers[0]
  );
}

function selectInspectorTool(state: AppState, tool: InspectorToolId): void {
  if (tool !== 'eraser' && state.eraseTool !== 'off') {
    state.setEraseTool('off');
  }
  if (tool !== 'crop' && (state.canvasTool === 'crop' || state.canvasTool === 'perspective-crop')) {
    state.setCanvasTool('move');
  }
  state.setActiveInspectorTool(tool);
}

function rotateTarget(state: AppState, deltaDeg: 90 | 180 | 270): void {
  if (state.editScope === 'current' && state.layout.placementMode === 'step-and-repeat') {
    const activePage =
      state.pages.find((p) => p.id === state.activePageId && p.isHighlighted) ??
      state.pages.find((p) => p.isHighlighted) ??
      state.pages[0];
    if (activePage && state.activeOccurrenceKey) {
      state.rotateCell(activePage.id, state.activeOccurrenceKey, deltaDeg);
      return;
    }
  }
  const targetIds =
    state.editScope === 'all'
      ? state.pages.map((p) => p.id)
      : state.editScope === 'current' && state.activePageId
        ? [state.activePageId]
        : getShortcutTargetPageIds(state);
  if (targetIds.length > 0) {
    state.rotatePages(targetIds, deltaDeg);
  }
}

function toggleGrayscaleEffect(state: AppState): void {
  const { pages, activePageId, activeOccurrenceKey, effects, editScope, layout } = state;
  const effectTargetPage =
    pages.find((p) => p.id === activePageId) ??
    pages.find((p) => p.isHighlighted) ??
    pages[0];
  const activeScope = effects.scope === 'all' ? 'all' : editScope;
  const isStepAndRepeat = layout.placementMode === 'step-and-repeat';
  const targetOccKey =
    effectTargetPage && isStepAndRepeat
      ? activeOccurrenceKey ?? cellOccurrenceKey(effectTargetPage.id, 'step-and-repeat', 0, 0)
      : null;
  const effectMode: 'cell' | 'selected' | 'all' =
    activeScope === 'all'
      ? 'all'
      : isStepAndRepeat && activeScope === 'current' && targetOccKey
        ? 'cell'
        : 'selected';
  const effectPageIds =
    activeScope === 'current' && !isStepAndRepeat
      ? effectTargetPage
        ? [effectTargetPage.id]
        : []
      : getShortcutTargetPageIds(state);
  const activeCellEffects =
    effectMode === 'cell' && targetOccKey
      ? layout.cellOverrides?.[targetOccKey]?.effects
      : undefined;
  const resolvedFx =
    effectTargetPage && effectMode !== 'all'
      ? resolvePageEffects(effectTargetPage, effects, activeCellEffects)
      : null;
  const nextGrayscale = !(resolvedFx ? resolvedFx.effectiveGrayscale : effects.grayscale);

  if (effectMode === 'all') {
    state.updateEffects({ grayscale: nextGrayscale }, true);
    return;
  }
  if (effectMode === 'cell' && effectTargetPage && targetOccKey) {
    state.applyEffectsToCell(effectTargetPage.id, targetOccKey, { grayscale: nextGrayscale }, true);
    return;
  }
  if (effectPageIds.length > 0) {
    state.applyEffectsToPages(effectPageIds, { grayscale: nextGrayscale }, true);
  }
}

function setDuplexShortcut(state: AppState, duplexMode: DuplexMode): void {
  const printer = getActivePrinter(state);
  if (printer) {
    void state.updatePrinterProfile(printer.name, { duplexMode });
  } else {
    state.updateLayout({ duplexMode });
  }
}

function toggleOrientationShortcut(state: AppState): void {
  const printer = getActivePrinter(state);
  const currentOrientation = printer?.activeProfile.orientation ?? state.layout.orientation;
  const nextOrientation = currentOrientation === 'portrait' ? 'landscape' : 'portrait';
  if (printer) {
    void state.updatePrinterProfile(printer.name, { orientation: nextOrientation });
  } else {
    state.updateLayout({ orientation: nextOrientation });
  }
}

function navigateToBoundaryPage(state: AppState, which: 'first' | 'last'): void {
  if (state.pages.length === 0) return;
  const targetPage = which === 'first' ? state.pages[0] : state.pages[state.pages.length - 1];
  state.requestPreviewPage(targetPage.id);
  state.focusPageFromPreview(targetPage.id);
}

function nudgeActiveImageByPixels(state: AppState, dirX: number, dirY: number, stepPx: number): boolean {
  if (state.canvasTool !== 'move' || state.eraseTool !== 'off') return false;
  if (state.selectedOverlayId || state.selectedOverlayIds.length > 0) return false;
  if (state.pages.length === 0) return false;

  const sheets = computeImpositionSheets(state.pages, state.layout);
  const cells = sheets.flatMap((sheet) => sheet.cells).filter((cell) => Boolean(cell.page));
  const selectedCell =
    (state.activeOccurrenceKey
      ? cells.find((c) => c.occurrenceKey === state.activeOccurrenceKey)
      : undefined) ??
    (state.activePageId ? cells.find((c) => c.page?.id === state.activePageId) : undefined) ??
    cells.find((c) => c.page?.isHighlighted) ??
    cells[0];

  if (!selectedCell?.page) return false;

  const basePxPerMm = PREVIEW_PX_PER_MM * (state.zoomPercent / 100);
  const mirrorSign = state.layout.mirrorPrint ? -1 : 1;
  const dxPx = dirX * mirrorSign * stepPx;
  const dyPx = dirY * stepPx;
  const isCellScoped =
    state.editScope === 'current' &&
    state.layout.placementMode === 'step-and-repeat' &&
    Boolean(selectedCell.occurrenceKey);
  const prev =
    (isCellScoped && selectedCell.occurrenceKey
      ? state.layout.cellOverrides?.[selectedCell.occurrenceKey]?.transform
      : undefined) ??
    selectedCell.page.overrides?.transform ??
    IDENTITY_TRANSFORM;
  const nextTransform = {
    ...prev,
    x: prev.x + dxPx / Math.max(1, selectedCell.cellWidthMm * basePxPerMm),
    y: prev.y + dyPx / Math.max(1, selectedCell.cellHeightMm * basePxPerMm),
  };

  if (isCellScoped && selectedCell.occurrenceKey) {
    state.applyCellTransform(selectedCell.page.id, selectedCell.occurrenceKey, nextTransform);
  } else {
    state.applyPageGeometry(selectedCell.page.id, state.editScope, {
      kind: 'transform',
      transform: nextTransform,
    });
  }
  return true;
}

/**
 * Handles studio-mode keyboard shortcuts (excluding preset chords, F1, Ctrl+W,
 * and text-editing guards which App.tsx runs first). Returns true if handled.
 */
export function handleStudioShortcutKey(e: ShortcutKeyLike, state: AppState): boolean {
  if (e.isComposing) return false;

  const target = e.target as HTMLElement | null;
  const ctrl = e.ctrlKey || e.metaKey;
  const lowerKey = resolveShortcutLowerKey(e);

  if (e.shiftKey && !ctrl && !e.altKey && (e.key === 'Insert' || e.code === 'Insert')) {
    if (target?.tagName === 'SELECT') return false;
    e.preventDefault();
    state.insertBlankPagesAfter(getShortcutTargetPageIds(state));
    return true;
  }

  if (ctrl && e.altKey && !e.shiftKey) {
    if (lowerKey === 's') {
      e.preventDefault();
      void state.exportMergedOrImposedPdf(false);
      return true;
    }
    if (lowerKey === 'p') {
      e.preventDefault();
      void state.openPdfPreviewModal();
      return true;
    }
  }

  if (ctrl && !e.altKey) {
    if (lowerKey === 'z' && !e.shiftKey) {
      e.preventDefault();
      state.undo();
      return true;
    }
    if (lowerKey === 'y' || (e.shiftKey && lowerKey === 'z')) {
      e.preventDefault();
      state.redo();
      return true;
    }
    if (lowerKey === 'p' && e.shiftKey) {
      e.preventDefault();
      state.setModalState('print', true);
      return true;
    }
    if (lowerKey === 'p' && !e.shiftKey) {
      e.preventDefault();
      void state.silentPrintNow();
      return true;
    }
    if (lowerKey === 's' && !e.shiftKey) {
      e.preventDefault();
      state.savePspProject();
      return true;
    }
    if (lowerKey === 'a' && e.shiftKey) {
      e.preventDefault();
      state.savePspProjectAs();
      return true;
    }
    if (lowerKey === 'o' && e.shiftKey) {
      e.preventDefault();
      window.dispatchEvent(new CustomEvent('printstudio:open-psp'));
      return true;
    }
    if (lowerKey === 'o' && !e.shiftKey) {
      e.preventDefault();
      window.dispatchEvent(new CustomEvent('printstudio:add-files'));
      return true;
    }
    if (lowerKey === 'd') {
      e.preventDefault();
      state.duplicatePages(getShortcutTargetPageIds(state));
      return true;
    }
    if (lowerKey === 'a' && !e.shiftKey) {
      e.preventDefault();
      state.selectAllForPrint(true);
      return true;
    }
    if (lowerKey === 'i' && !e.shiftKey) {
      e.preventDefault();
      state.toggleGlobalInvert();
      return true;
    }
    if (lowerKey === 'r' && !e.shiftKey) {
      e.preventDefault();
      state.updateLayout({ placementMode: 'step-and-repeat' });
      return true;
    }
    if (lowerKey === 'l' && !e.shiftKey) {
      e.preventDefault();
      state.updateLayout({ placementMode: 'sequential' });
      return true;
    }
    if (!e.shiftKey && e.key === 'ArrowRight') {
      e.preventDefault();
      rotateTarget(state, 270);
      return true;
    }
    if (!e.shiftKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      rotateTarget(state, 90);
      return true;
    }
    if (!e.shiftKey && e.key === 'ArrowDown') {
      e.preventDefault();
      rotateTarget(state, 180);
      return true;
    }
    if ((e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') && !e.shiftKey) {
      e.preventDefault();
      state.triggerFitPage();
      return true;
    }
    if (lowerKey === 'g' && e.shiftKey) {
      e.preventDefault();
      state.setSnapToGridEnabled(!state.snapToGridEnabled);
      return true;
    }
    if (lowerKey === 'g' && !e.shiftKey) {
      e.preventDefault();
      state.setShowRulers(!state.showRulers);
      return true;
    }
    if (lowerKey === 'm' && !e.shiftKey) {
      e.preventDefault();
      state.setSnapEnabled(!state.snapEnabled);
      return true;
    }
    if (e.key === '/' || e.key === '?' || e.code === 'Slash') {
      e.preventDefault();
      state.setModalState('shortcuts', !state.showShortcutsModal);
      return true;
    }
    return false;
  }

  if (target && (target.tagName === 'SELECT' || target.tagName === 'INPUT')) {
    return false;
  }

  if (e.key === 'Delete' || e.key === 'Backspace' || e.key === 'Escape') {
    if (state.spendEraseKey(e.key)) {
      e.preventDefault();
      return true;
    }
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    const selectedOverlayList =
      state.selectedOverlayIds.length > 0
        ? state.selectedOverlayIds
        : state.selectedOverlayId
          ? [state.selectedOverlayId]
          : [];
    if (selectedOverlayList.length > 0) {
      e.preventDefault();
      if (selectedOverlayList.length > 1) {
        state.removeOverlays(selectedOverlayList);
      } else {
        state.removeOverlay(selectedOverlayList[0]);
      }
      return true;
    }
    e.preventDefault();
    state.deletePages(getShortcutTargetPageIds(state));
    return true;
  }

  if (ctrl || e.altKey) return false;

  if (e.key === 'Home') {
    e.preventDefault();
    navigateToBoundaryPage(state, 'first');
    return true;
  }
  if (e.key === 'End') {
    e.preventDefault();
    navigateToBoundaryPage(state, 'last');
    return true;
  }

  if (
    e.key === 'ArrowLeft' ||
    e.key === 'ArrowRight' ||
    e.key === 'ArrowUp' ||
    e.key === 'ArrowDown'
  ) {
    if (
      target &&
      typeof target.closest === 'function' &&
      target.closest('[data-overlay-id], [data-guide-id]')
    ) {
      return false;
    }
    const dirX = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    const dirY = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    const stepPx = e.shiftKey ? 10 : 1;
    if (nudgeActiveImageByPixels(state, dirX, dirY, stepPx)) {
      e.preventDefault();
      return true;
    }
    return false;
  }

  if (
    e.key === '+' ||
    e.code === 'NumpadAdd' ||
    (!e.shiftKey && (e.key === '=' || e.code === 'Equal'))
  ) {
    e.preventDefault();
    state.setQuickPrintCopies(state.quickPrintCopies + 1);
    return true;
  }
  if (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
    e.preventDefault();
    state.setQuickPrintCopies(state.quickPrintCopies - 1);
    return true;
  }

  if (e.shiftKey) return false;

  if (e.key === '/' || e.code === 'Slash' || e.code === 'NumpadDivide') {
    e.preventDefault();
    toggleOrientationShortcut(state);
    return true;
  }
  if (e.key === '1' || e.code === 'Digit1' || e.code === 'Numpad1') {
    e.preventDefault();
    setDuplexShortcut(state, 'none');
    return true;
  }
  if (e.key === '2' || e.code === 'Digit2' || e.code === 'Numpad2') {
    e.preventDefault();
    setDuplexShortcut(state, 'long-edge');
    return true;
  }
  if (e.key === '3' || e.code === 'Digit3' || e.code === 'Numpad3') {
    e.preventDefault();
    setDuplexShortcut(state, 'short-edge');
    return true;
  }

  switch (lowerKey) {
    case 'c':
      e.preventDefault();
      state.setEraseTool('off');
      if (state.canvasTool === 'crop') {
        state.setCanvasTool('move');
      } else {
        state.setCanvasTool('crop');
        selectInspectorTool(state, 'crop');
      }
      return true;
    case 'p':
      e.preventDefault();
      state.setEraseTool('off');
      if (state.canvasTool === 'perspective-crop') {
        state.setCanvasTool('move');
      } else {
        state.setCanvasTool('perspective-crop');
        selectInspectorTool(state, 'crop');
      }
      return true;
    case 'l':
      e.preventDefault();
      selectInspectorTool(state, 'layout');
      return true;
    case 'v':
      e.preventDefault();
      state.setEraseTool('off');
      state.setCanvasTool('move');
      return true;
    case 'e':
      e.preventDefault();
      if (state.eraseTool === 'off') {
        state.setCanvasTool('move');
        state.setEraseTool('brush');
        state.setActiveInspectorTool('eraser');
      } else if (!state.inspectorCollapsed && state.activeInspectorTool === 'eraser') {
        state.setEraseTool('off');
      } else {
        state.setActiveInspectorTool('eraser');
      }
      return true;
    case 't':
      e.preventDefault();
      if (!state.overlays.some((o) => o.kind === 'text') && state.pages.length > 0) {
        state.addTextOverlay();
      }
      selectInspectorTool(state, 'text');
      return true;
    case 's':
      e.preventDefault();
      if (!state.overlays.some((o) => o.kind === 'shape') && state.pages.length > 0) {
        state.addShapeOverlay('rectangle');
      }
      selectInspectorTool(state, 'shape');
      return true;
    case 'w':
      e.preventDefault();
      selectInspectorTool(state, 'watermark');
      return true;
    case 'f':
      e.preventDefault();
      selectInspectorTool(state, 'effects');
      return true;
    case 'm':
      e.preventDefault();
      state.setEraseTool('off');
      state.setCanvasTool(state.canvasTool === 'measure' ? 'move' : 'measure');
      return true;
    case 'g':
      e.preventDefault();
      toggleGrayscaleEffect(state);
      return true;
    case 'i':
      e.preventDefault();
      state.toggleMirrorPrint();
      return true;
    default:
      return false;
  }
}
