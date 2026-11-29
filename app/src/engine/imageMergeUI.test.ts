// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookmarkItem, PageItem, SourceDocument } from '@shared/models';
import { SidebarPages } from '../components/SidebarPages';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';
import { encodeRgbaToPngBytesUniversal } from './universalImageDecoder';
import { decodeImageBytesToRgba } from './scanBoundaryDetector';

async function makeColorPng(width: number, height: number, r: number, g: number, b: number): Promise<Uint8Array> {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  }
  return encodeRgbaToPngBytesUniversal(rgba, width, height);
}

describe('Thumbnail Multi-Select Image Merge UI & Store', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function seedTwoEditedImages() {
    const p1Bytes = await makeColorPng(30, 20, 210, 30, 40);
    const p2Bytes = await makeColorPng(30, 20, 20, 120, 220);

    const docs: SourceDocument[] = [
      { id: 'doc1', name: 'img1.png', filePath: '', fileSize: p1Bytes.length, fileType: 'image', mimeType: 'image/png', pageCount: 1, createdAt: '', rawBytes: p1Bytes },
      { id: 'doc2', name: 'img2.png', filePath: '', fileSize: p2Bytes.length, fileType: 'image', mimeType: 'image/png', pageCount: 1, createdAt: '', rawBytes: p2Bytes },
    ];
    const pages: PageItem[] = [
      {
        id: 'pg1',
        documentId: 'doc1',
        documentName: 'img1.png',
        sourcePageNumber: 1,
        widthMm: 30,
        heightMm: 20,
        rotation: 0,
        selectedForPrint: true,
        isHighlighted: true,
        isBlankPage: false,
        colorProfile: 'color',
        inkCoveragePercent: 100,
      },
      {
        id: 'pg2',
        documentId: 'doc2',
        documentName: 'img2.png',
        sourcePageNumber: 1,
        widthMm: 30,
        heightMm: 20,
        rotation: 0,
        selectedForPrint: true,
        isHighlighted: true,
        isBlankPage: false,
        colorProfile: 'color',
        inkCoveragePercent: 100,
        overrides: { invert: true },
      },
    ];
    const bookmarks: BookmarkItem[] = [
      { id: 'bm1', title: 'img1', documentId: 'doc1', targetPageId: 'pg1', pageIndex: 0, level: 0 },
      { id: 'bm2', title: 'img2', documentId: 'doc2', targetPageId: 'pg2', pageIndex: 1, level: 0 },
    ];

    useAppStore.setState({
      documents: docs,
      pages,
      bookmarks,
      overlays: [],
      toasts: [],
      effects: { ...DEFAULT_EFFECTS },
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      layout: { ...DEFAULT_LAYOUT, duplexMode: 'none' },
      sidebarTab: 'pages',
      cropDrafts: {},
      perspectiveDrafts: {},
      isMergingPages: false,
    });
  }

  it('shows merge bar when 2+ thumbnails are highlighted and merges horizontally via UI button with Undo support', async () => {
    await seedTwoEditedImages();
    act(() => root.render(React.createElement(SidebarPages)));

    const mergeBar = container.querySelector('[data-merge-selection-bar]');
    expect(mergeBar).not.toBeNull();

    const horizBtn = container.querySelector<HTMLButtonElement>('[data-merge-action="horizontal"]')!;
    expect(horizBtn).not.toBeNull();
    expect(horizBtn.disabled).toBe(false);

    act(() => {
      horizBtn.click();
    });

    await vi.waitFor(
      () => {
        const cur = useAppStore.getState();
        if (cur.isMergingPages || cur.pages.length !== 1) {
          throw new Error(`waiting for merge: len=${cur.pages.length} merging=${cur.isMergingPages} toasts=${JSON.stringify(cur.toasts)}`);
        }
      },
      { timeout: 4000, interval: 20 }
    );

    const st = useAppStore.getState();
    expect(st.pages).toHaveLength(1);
    const mergedPage = st.pages[0];
    expect(mergedPage.widthMm).toBeCloseTo(60, 1);
    expect(mergedPage.heightMm).toBeCloseTo(20, 1);

    const mergedDoc = st.documents.find((d) => d.id === mergedPage.documentId)!;
    expect(mergedDoc.rawBytes).toBeDefined();
    const rgbaOut = await decodeImageBytesToRgba(mergedDoc.rawBytes!, 'image/png');
    expect(rgbaOut.width).toBe(60);
    expect(rgbaOut.height).toBe(20);

    // Undo restores both original pages and documents
    act(() => useAppStore.getState().undo());
    const afterUndo = useAppStore.getState();
    expect(afterUndo.pages.map((p) => p.id)).toEqual(['pg1', 'pg2']);
    expect(afterUndo.documents.map((d) => d.id)).toEqual(['doc1', 'doc2']);
  });

  it('exposes vertical and horizontal merge actions inside thumbnail right-click context menu', async () => {
    await seedTwoEditedImages();
    act(() => root.render(React.createElement(SidebarPages)));

    const card = container.querySelector<HTMLElement>('[data-page-id="pg1"]')!;
    act(() => {
      card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 60 }));
    });

    const menu = container.querySelector('[data-page-context-menu]')!;
    expect(menu).not.toBeNull();
    const vertItem = menu.querySelector<HTMLButtonElement>('[data-context-action="merge-vertical"]')!;
    expect(vertItem).not.toBeNull();

    act(() => {
      vertItem.click();
    });

    await vi.waitFor(
      () => {
        const cur = useAppStore.getState();
        if (cur.isMergingPages || cur.pages.length !== 1) {
          throw new Error(`waiting for vertical merge: len=${cur.pages.length}`);
        }
      },
      { timeout: 4000, interval: 20 }
    );

    const st = useAppStore.getState();
    expect(st.pages).toHaveLength(1);
    expect(st.pages[0].widthMm).toBeCloseTo(30, 1);
    expect(st.pages[0].heightMm).toBeCloseTo(40, 1);
  });

  it('disables merge toolbar buttons when fewer than 2 thumbnails are selected', async () => {
    await seedTwoEditedImages();
    useAppStore.setState((s) => ({
      pages: s.pages.map((p, idx) => ({ ...p, isHighlighted: idx === 0 })),
    }));
    act(() => root.render(React.createElement(SidebarPages)));

    expect(container.querySelector('[data-merge-selection-bar]')).toBeNull();
    expect(container.querySelector<HTMLButtonElement>('[data-merge-pages="horizontal"]')!.disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('[data-merge-pages="vertical"]')!.disabled).toBe(true);
  });
});
