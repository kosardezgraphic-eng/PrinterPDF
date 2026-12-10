// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { computeAnchoredZoomScroll, fitPageZoom, fitWidthZoom, isAtWheelEdge, PREVIEW_PX_PER_MM, wheelSheetStep } from './viewNavigation';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';
import { StatusBar } from '../components/StatusBar';
import { PreviewWorkspace } from '../components/PreviewWorkspace';
import type { PageItem, SourceDocument } from '@shared/models';

describe('sheet navigation', () => {
  it('throttles wheel navigation to one step per 180ms', () => {
    expect(wheelSheetStep(2, 1000, -Infinity)).toBe(1);
    expect(wheelSheetStep(-2, 1179, 1000)).toBe(0);
    expect(wheelSheetStep(-2, 1180, 1000)).toBe(-1);
    expect(wheelSheetStep(0, 1200, 1000)).toBe(0);
  });
  it('recognizes only the relevant vertical edge, including subpixel scroll positions', () => {
    expect(isAtWheelEdge(120,100,1000,400)).toBe(false);
    expect(isAtWheelEdge(-120,100,1000,400)).toBe(false);
    expect(isAtWheelEdge(120,599.5,1000,400)).toBe(true);
    expect(isAtWheelEdge(-120,.5,1000,400)).toBe(true);
    expect(isAtWheelEdge(120,0,300,400)).toBe(true);
    expect(isAtWheelEdge(-120,0,300,400)).toBe(true);
    expect(isAtWheelEdge(0,0,300,400)).toBe(false);
    expect(isAtWheelEdge(Infinity,0,300,400)).toBe(false);
  });
  it('fits a portrait or landscape page within the available viewport', () => {
    const zoom = fitPageZoom(600, 700, 210, 297, true);
    expect(210 * 1.95 * zoom / 100).toBeLessThanOrEqual(600 - 48 - 28);
    expect(297 * 1.95 * zoom / 100).toBeLessThanOrEqual(700 - 48 - 32 - 24);
    expect(fitPageZoom(600, 700, 297, 210, false)).toBeGreaterThan(0);
  });
  it('computes largest horizontal fitWidthZoom without overflowing viewport width', () => {
    const singleNoRulers = fitWidthZoom(900, 210, false, 1);
    expect(210 * PREVIEW_PX_PER_MM * (singleNoRulers / 100)).toBeLessThanOrEqual(900 - 48 - 16);
    expect(210 * PREVIEW_PX_PER_MM * ((singleNoRulers + 1) / 100)).toBeGreaterThan(900 - 48 - 16);

    const singleWithRulers = fitWidthZoom(900, 210, true, 1);
    expect(singleWithRulers).toBeLessThan(singleNoRulers);

    const doubleSide = fitWidthZoom(1000, 210, false, 2);
    expect(2 * 210 * PREVIEW_PX_PER_MM * (doubleSide / 100)).toBeLessThanOrEqual(1000 - 48 - 16 - 20);
    expect(fitWidthZoom(5000, 50, false, 1)).toBe(400);
    expect(fitWidthZoom(40, 210, false, 1)).toBe(5);
  });
  it('inverts print selection and supports undo', () => {
    useAppStore.setState({ pages: [
      { id: 'one', selectedForPrint: true, isHighlighted: true } as PageItem,
      { id: 'two', selectedForPrint: false, isHighlighted: false } as PageItem,
    ] });
    useAppStore.getState().invertPrintSelection();
    expect(useAppStore.getState().pages.map(p => p.selectedForPrint)).toEqual([false, true]);
    useAppStore.getState().undo();
    expect(useAppStore.getState().pages.map(p => p.selectedForPrint)).toEqual([true, false]);
  });
  it('defaults zoomMode to fit-width, applies maximum horizontal width in PreviewWorkspace, and restores via StatusBar', () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const prevWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 900 });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    try {
      useAppStore.setState({
        appMode: 'studio',
        zoomMode: 'fit-width',
        zoomPercent: 100,
        viewMode: 'single',
        showRulers: false,
        pages: [{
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
          inkCoveragePercent: 10,
        }],
        documents: [{
          id: 'd1',
          name: 'doc.pdf',
          filePath: '',
          fileSize: 10,
          fileType: 'pdf',
          mimeType: 'application/pdf',
          pageCount: 1,
          createdAt: '',
        } as SourceDocument],
        layout: { ...DEFAULT_LAYOUT, paperSize: 'A4', orientation: 'portrait', duplexMode: 'none' },
        settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      });

      act(() => {
        root.render(
          React.createElement(
            React.Fragment,
            null,
            React.createElement(PreviewWorkspace, { onCursorMoveMm: () => {} }),
            React.createElement(StatusBar)
          )
        );
      });

      const expectedZoom = fitWidthZoom(900, 210, false, 1);
      expect(useAppStore.getState().zoomMode).toBe('fit-width');
      expect(useAppStore.getState().zoomPercent).toBe(expectedZoom);

      // Manual zoom switches zoomMode to 'manual'
      act(() => useAppStore.getState().setZoomPercent(75));
      expect(useAppStore.getState().zoomMode).toBe('manual');
      expect(useAppStore.getState().zoomPercent).toBe(75);

      // Clicking StatusBar Fit Width button restores 'fit-width' and maximizes horizontal width
      const fitWidthBtn = container.querySelector<HTMLButtonElement>('[data-zoom-fit-width]')!;
      expect(fitWidthBtn).not.toBeNull();
      act(() => fitWidthBtn.click());
      expect(useAppStore.getState().zoomMode).toBe('fit-width');
      expect(useAppStore.getState().zoomPercent).toBe(expectedZoom);

      // clearWorkspace resets zoomMode back to 'fit-width'
      act(() => useAppStore.getState().setZoomPercent(60));
      expect(useAppStore.getState().zoomMode).toBe('manual');
      act(() => useAppStore.getState().clearWorkspace());
      expect(useAppStore.getState().zoomMode).toBe('fit-width');
    } finally {
      act(() => root.unmount());
      container.remove();
      if (prevWidthDesc) Object.defineProperty(HTMLElement.prototype, 'clientWidth', prevWidthDesc);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
  });
  it('computes scroll offsets that keep the point under the cursor fixed during zoom', () => {
    // At 100% zoom, scroll (100, 50), cursor at (300, 200) -> content point (400, 250).
    // At 200% zoom, content point moves to (800, 500) -> scroll must shift to (500, 300) so cursor still hits (300, 200).
    expect(computeAnchoredZoomScroll({
      scrollLeft: 100,
      scrollTop: 50,
      anchorViewportX: 300,
      anchorViewportY: 200,
      prevZoom: 100,
      nextZoom: 200,
    })).toEqual({ scrollLeft: 500, scrollTop: 300 });

    // Zooming out from corner clamps cleanly to 0 rather than producing negative scroll
    expect(computeAnchoredZoomScroll({
      scrollLeft: 20,
      scrollTop: 10,
      anchorViewportX: 150,
      anchorViewportY: 150,
      prevZoom: 200,
      nextZoom: 100,
    })).toEqual({ scrollLeft: 0, scrollTop: 0 });
  });
});
