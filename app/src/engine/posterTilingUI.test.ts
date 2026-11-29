// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageItem, SourceDocument } from '@shared/models';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';
import { TopToolRibbon } from '../components/TopToolRibbon';
import { ToolPanel } from '../components/ToolPanel';
import { PreviewWorkspace } from '../components/PreviewWorkspace';
import { posterOccurrenceKey } from './posterTiling';

const bigPage: PageItem = {
  id: 'ui-poster-p1',
  documentId: 'ui-poster-d1',
  documentName: 'architectural.pdf',
  sourcePageNumber: 1,
  widthMm: 210,
  heightMm: 297,
  rotation: 0,
  selectedForPrint: true,
  isHighlighted: true,
  isBlankPage: false,
  colorProfile: 'color',
  inkCoveragePercent: 20,
  thumbnailDataUrl: 'data:image/png;base64,AA==',
};

const doc: SourceDocument = {
  id: 'ui-poster-d1',
  name: 'architectural.pdf',
  filePath: '',
  fileSize: 2048,
  fileType: 'pdf',
  mimeType: 'application/pdf',
  pageCount: 1,
  createdAt: '2026-01-01T00:00:00Z',
};

function pointerEvt(type: string, clientX: number, clientY: number) {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
  Object.assign(ev, { pointerId: 1, pointerType: 'mouse' });
  return ev;
}

describe('Poster tiling UI workflow', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', {
      configurable: true,
      value: vi.fn(() => false),
    });
    Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', {
      configurable: true,
      value: vi.fn(),
    });

    useAppStore.setState({
      pages: [bigPage],
      documents: [doc],
      activePageId: bigPage.id,
      activeSheetIndex: 0,
      posterPreviewMode: 'master',
      activePosterTileIndex: 0,
      overlays: [],
      selectedOverlayId: null,
      effects: { ...DEFAULT_EFFECTS },
      layout: { ...DEFAULT_LAYOUT },
      settings: { ...DEFAULT_SETTINGS, language: 'fa', theme: 'light' },
      activeInspectorTool: 'layout',
      inspectorCollapsed: false,
      canvasTool: 'move',
      viewMode: 'single',
      zoomPercent: 100,
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        React.createElement(
          'div',
          null,
          React.createElement(TopToolRibbon),
          React.createElement(ToolPanel),
          React.createElement(PreviewWorkspace, { onCursorMoveMm: () => {} })
        )
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it('defaults to unified Master Poster Canvas, supports direct image move/resize/reset, switches cleanly to tile-by-tile view, and supports undo', () => {
    const posterBtn = container.querySelector<HTMLButtonElement>('[data-ribbon-tool="poster"]');
    expect(posterBtn).not.toBeNull();
    act(() => posterBtn!.click());

    expect(useAppStore.getState().activeInspectorTool).toBe('poster');
    const panel = container.querySelector('[data-poster-control-panel]');
    expect(panel).not.toBeNull();

    // Apply A1 on A4 preset
    const a1PresetBtn = container.querySelector<HTMLButtonElement>('[data-poster-preset="a1-on-a4"]');
    expect(a1PresetBtn).not.toBeNull();
    act(() => a1PresetBtn!.click());

    const stateAfterPreset = useAppStore.getState();
    expect(stateAfterPreset.layout.poster?.enabled).toBe(true);
    expect(stateAfterPreset.layout.poster?.targetPaperSize).toBe('A1');
    expect(stateAfterPreset.layout.paperSize).toBe('A4');
    expect(stateAfterPreset.layout.duplexMode).toBe('none');
    expect(stateAfterPreset.layout.booklet?.enabled).toBe(false);
    expect(stateAfterPreset.posterPreviewMode).toBe('master');

    // Unified Master Poster Canvas should show full sheet with ALL tile divisions & overlap glue strips
    const mapTiles = container.querySelectorAll('[data-poster-map-tile]');
    expect(mapTiles.length).toBeGreaterThanOrEqual(9);
    expect(container.querySelector('[data-poster-master-badge]')).not.toBeNull();
    expect(container.querySelector('[data-poster-sheet-badge]')).toBeNull();
    const masterGrid = container.querySelector('[data-poster-master-grid]');
    expect(masterGrid).not.toBeNull();
    expect(container.querySelectorAll('[data-poster-master-tile]').length).toBe(mapTiles.length);
    expect(container.querySelectorAll('[data-poster-overlap-band]').length).toBeGreaterThan(0);

    // Click image on Master Poster Canvas to reveal move/resize/rotate handles and drag it
    const pageContent = container.querySelector<HTMLElement>('[data-page-content]');
    expect(pageContent).not.toBeNull();
    act(() => pageContent!.click());

    const seHandle = container.querySelector<HTMLButtonElement>('button[aria-label="move se"]');
    const rotHandle = container.querySelector<HTMLButtonElement>('[data-rotation-handle]');
    expect(seHandle).not.toBeNull();
    expect(rotHandle).not.toBeNull();

    // Drag image body right/down on Master Canvas
    act(() => {
      pageContent!.dispatchEvent(pointerEvt('pointerdown', 100, 100));
    });
    act(() => {
      pageContent!.dispatchEvent(pointerEvt('pointermove', 160, 140));
      pageContent!.dispatchEvent(pointerEvt('pointerup', 160, 140));
    });

    const occKey = posterOccurrenceKey(bigPage.id);
    const committedTransform = useAppStore.getState().layout.cellOverrides?.[occKey]?.transform;
    expect(committedTransform).toBeTruthy();
    expect(committedTransform!.x).toBeGreaterThan(0);
    expect(committedTransform!.y).toBeGreaterThan(0);

    // Reset placement button should now appear and clear the override when clicked
    const resetBtn = container.querySelector<HTMLButtonElement>('[data-poster-reset-image-transform]');
    expect(resetBtn).not.toBeNull();
    act(() => resetBtn!.click());
    expect(useAppStore.getState().layout.cellOverrides?.[occKey]?.transform).toBeUndefined();

    // Clicking tile (2, 2) in puzzle map highlights tile 2-2 inside Master Poster view without leaving Master mode
    const tile22 = container.querySelector<HTMLButtonElement>('[data-poster-map-tile="2-2"]');
    expect(tile22).not.toBeNull();
    act(() => tile22!.click());
    expect(useAppStore.getState().posterPreviewMode).toBe('master');
    expect(useAppStore.getState().activePosterTileIndex).toBeGreaterThan(0);

    // Switch to tile-by-tile view via workspace toggle -> opens directly on R2-C2
    const tilesToggle = container.querySelector<HTMLButtonElement>('[data-poster-view-toggle="tiles"]');
    expect(tilesToggle).not.toBeNull();
    act(() => tilesToggle!.click());

    expect(useAppStore.getState().posterPreviewMode).toBe('tiles');
    expect(container.querySelector('[data-poster-sheet-badge]')).not.toBeNull();
    expect(container.querySelector('[data-poster-tile-overlay]')).not.toBeNull();
    expect(container.querySelector('[data-poster-tile-label]')?.textContent).toContain('R2-C2');

    // Toggle back to Master Poster view
    const masterToggle = container.querySelector<HTMLButtonElement>('[data-poster-view-toggle="master"]');
    expect(masterToggle).not.toBeNull();
    act(() => masterToggle!.click());
    expect(useAppStore.getState().posterPreviewMode).toBe('master');
    expect(container.querySelector('[data-poster-master-badge]')).not.toBeNull();

    // Enabling booklet automatically disables poster mode (mutual exclusion)
    act(() => {
      useAppStore.getState().updateLayout({
        booklet: { ...useAppStore.getState().layout.booklet!, enabled: true },
      });
    });
    expect(useAppStore.getState().layout.booklet?.enabled).toBe(true);
    expect(useAppStore.getState().layout.poster?.enabled).toBe(false);

    // Undo restores poster mode
    act(() => {
      useAppStore.getState().undo();
    });
    expect(useAppStore.getState().layout.poster?.enabled).toBe(true);
    expect(useAppStore.getState().layout.booklet?.enabled).toBe(false);
  });
});
