// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  PageItem,
  PageOverlayImage,
  PageOverlayNumbering,
  PageOverlayShape,
  PageOverlayText,
} from '@shared/models';
import { ImageControlPanel } from './ImageControlPanel';
import { NumberingControlPanel } from './NumberingControlPanel';
import { ShapeControlPanel } from './ShapeControlPanel';
import { TextControlPanel } from './TextControlPanel';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';

const makePages = (): PageItem[] =>
  [1, 2, 3].map((n) => ({
    id: `p${n}`,
    documentId: 'd1',
    documentName: 'book.pdf',
    sourcePageNumber: n,
    widthMm: 210,
    heightMm: 297,
    rotation: 0,
    selectedForPrint: n === 1,
    isHighlighted: n === 2 || n === 3,
    isBlankPage: false,
    colorProfile: 'color',
    inkCoveragePercent: 0,
  }));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const clickQuick = (scope: 'current' | 'selected' | 'all') => {
  const btn = host.querySelector<HTMLButtonElement>(`[data-quick-scope="${scope}"]`);
  expect(btn, `quick scope button ${scope}`).not.toBeNull();
  act(() => btn!.click());
};

const summaryText = () => host.querySelector('[data-overlay-scope-summary]')?.textContent ?? '';

describe('OverlayScopeControl unified UX across all overlay panels', () => {
  it('switches text scope in one click, uses highlighted pages, and clears stale coverageMode', () => {
    const text: PageOverlayText = {
      id: 't1',
      kind: 'text',
      text: 'Header',
      target: 'page',
      targetScope: 'current',
      targetPageIds: ['p1'],
      targetSheetIndex: 1,
      coverageMode: 'all',
      xPercent: 10,
      yPercent: 10,
      widthPercent: 40,
      heightPercent: 15,
      opacity: 1,
      rotation: 0,
      fontFamily: 'Vazirmatn',
      fontSize: 16,
      color: '#000000',
      bold: false,
      italic: false,
      underline: false,
      align: 'center',
    };
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      layout: { ...DEFAULT_LAYOUT, rows: 1, cols: 1 },
      pages: makePages(),
      overlays: [text],
      selectedOverlayId: 't1',
      activePageId: 'p1',
      activeSheetIndex: 0,
    });
    act(() => root.render(React.createElement(TextControlPanel)));

    expect(summaryText()).toContain('همه');
    clickQuick('selected');
    let next = useAppStore.getState().overlays[0] as PageOverlayText;
    expect(next.targetScope).toBe('selected');
    expect(next.targetPageIds).toEqual(['p2', 'p3']);
    expect(next.coverageMode).toBeUndefined();
    expect(summaryText()).toContain('2 صفحه');

    clickQuick('current');
    next = useAppStore.getState().overlays[0] as PageOverlayText;
    expect(next.targetScope).toBe('current');
    expect(next.targetPageIds).toEqual(['p1']);
    expect(next.coverageMode).toBeUndefined();

    // Base scope dropdown also clears coverageMode: 'all'
    useAppStore.setState({ overlays: [{ ...next, coverageMode: 'all' }] });
    const scopeSelect = host.querySelector<HTMLSelectElement>('select[aria-label="دامنه متن"]')!;
    act(() => {
      scopeSelect.value = 'first';
      scopeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    next = useAppStore.getState().overlays[0] as PageOverlayText;
    expect(next.targetScope).toBe('first');
    expect(next.coverageMode).toBeUndefined();
  });

  it('switches shape scope cleanly between current, highlighted selected, and all pages', () => {
    const shape: PageOverlayShape = {
      id: 's1',
      kind: 'shape',
      type: 'rectangle',
      target: 'page',
      targetScope: 'current',
      targetPageIds: ['p1'],
      targetSheetIndex: 1,
      xPercent: 10,
      yPercent: 10,
      widthPercent: 30,
      heightPercent: 20,
      opacity: 1,
      rotation: 0,
      fillColor: '#ff0000',
      strokeColor: '#000000',
      strokeWidth: 1,
      strokeStyle: 'solid',
      borderRadius: 0,
    };
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      layout: { ...DEFAULT_LAYOUT, rows: 1, cols: 1 },
      pages: makePages(),
      overlays: [shape],
      selectedOverlayId: 's1',
      activePageId: 'p2',
      activeSheetIndex: 1,
    });
    act(() => root.render(React.createElement(ShapeControlPanel)));

    clickQuick('selected');
    let next = useAppStore.getState().overlays[0] as PageOverlayShape;
    expect(next.targetScope).toBe('selected');
    expect(next.targetPageIds).toEqual(['p2', 'p3']);

    clickQuick('current');
    next = useAppStore.getState().overlays[0] as PageOverlayShape;
    expect(next.targetScope).toBe('current');
    expect(next.targetPageIds).toEqual(['p2']);

    clickQuick('all');
    next = useAppStore.getState().overlays[0] as PageOverlayShape;
    expect(next.targetScope).toBe('all');
    expect(summaryText()).toContain('همه 3 صفحه');
  });

  it('switches image overlay scope using highlighted pages', () => {
    const image: PageOverlayImage = {
      id: 'i1',
      kind: 'image',
      name: 'stamp',
      src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
      naturalWidth: 1,
      naturalHeight: 1,
      target: 'page',
      targetScope: 'all',
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 10,
      yPercent: 10,
      widthPercent: 20,
      heightPercent: 20,
      opacity: 1,
      rotation: 0,
    };
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      layout: { ...DEFAULT_LAYOUT, rows: 1, cols: 1 },
      pages: makePages(),
      overlays: [image],
      selectedOverlayId: 'i1',
      activePageId: 'p1',
      activeSheetIndex: 0,
    });
    act(() => root.render(React.createElement(ImageControlPanel)));

    clickQuick('selected');
    const next = useAppStore.getState().overlays[0] as PageOverlayImage;
    expect(next.targetScope).toBe('selected');
    expect(next.targetPageIds).toEqual(['p2', 'p3']);
    expect(summaryText()).toContain('2 صفحه');
  });

  it('switches numbering overlay scope using highlighted pages and keeps range input visible', () => {
    const numbering: PageOverlayNumbering = {
      id: 'n1',
      kind: 'numbering',
      enabled: true,
      template: '{page} / {total}',
      startOffset: 0,
      padZeros: 0,
      format: 'persian',
      customScript: '',
      target: 'page',
      targetScope: 'all',
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 40,
      yPercent: 90,
      widthPercent: 20,
      heightPercent: 6,
      opacity: 1,
      rotation: 0,
      fontFamily: 'Vazirmatn',
      fontSize: 12,
      color: '#000000',
      bold: false,
      italic: false,
      align: 'center',
    };
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      layout: { ...DEFAULT_LAYOUT, rows: 1, cols: 1 },
      pages: makePages(),
      overlays: [numbering],
      selectedOverlayId: 'n1',
      activePageId: 'p1',
      activeSheetIndex: 0,
    });
    act(() => root.render(React.createElement(NumberingControlPanel)));

    expect(host.querySelector('input[aria-label="بازه شماره‌گذاری"]')).not.toBeNull();
    clickQuick('selected');
    const next = useAppStore.getState().overlays[0] as PageOverlayNumbering;
    expect(next.targetScope).toBe('selected');
    expect(next.targetPageIds).toEqual(['p2', 'p3']);
    expect(summaryText()).toContain('2 صفحه');
  });
});
