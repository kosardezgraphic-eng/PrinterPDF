// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { PageItem, PageOverlayText } from '@shared/models';
import { importFilesBatch } from './pdfService';
import { encodeRgbaToPngBytesUniversal } from './universalImageDecoder';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';
import { TextControlPanel } from '../components/TextControlPanel';
import { SidebarPages } from '../components/SidebarPages';

async function makePngFile(name: string, r: number, g: number, b: number): Promise<File> {
  const rgba = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  }
  const bytes = await encodeRgbaToPngBytesUniversal(rgba, 16, 16);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return {
    name,
    type: 'image/png',
    size: copy.byteLength,
    arrayBuffer: async () => copy.buffer.slice(0),
  } as unknown as File;
}

describe('Batch image bookmark grouping & independent text box size/justify UI', () => {
  it('groups all images imported in one batch into a single bookmark and prunes cleanly on delete', async () => {
    const f1 = await makePngFile('scan-01.png', 200, 40, 40);
    const f2 = await makePngFile('scan-02.png', 40, 200, 40);
    const f3 = await makePngFile('scan-03.png', 40, 40, 200);

    const batch = await importFilesBatch([f1, f2, f3]);
    expect(batch.documents).toHaveLength(3);
    expect(batch.pages).toHaveLength(3);
    expect(batch.bookmarks).toHaveLength(1);
    expect(batch.bookmarks[0].itemCount).toBe(3);
    expect(batch.bookmarks[0].documentIds).toEqual(batch.documents.map((d) => d.id));
    expect(batch.bookmarks[0].pageIds).toEqual(batch.pages.map((p) => p.id));
    expect(new Set(batch.documents.map((d) => d.batchGroupId)).size).toBe(1);

    // Importing a single image produces 1 bookmark with its filename
    const single = await importFilesBatch([await makePngFile('solo.png', 100, 100, 100)]);
    expect(single.bookmarks).toHaveLength(1);
    expect(single.bookmarks[0].title).toBe('solo.png');

    // Removing one document from store updates grouped bookmark rather than dropping all 3
    useAppStore.setState({
      documents: batch.documents,
      pages: batch.pages,
      bookmarks: batch.bookmarks,
    });
    useAppStore.getState().removeDocument(batch.documents[0].id);
    const afterOne = useAppStore.getState();
    expect(afterOne.documents).toHaveLength(2);
    expect(afterOne.bookmarks).toHaveLength(1);
    expect(afterOne.bookmarks[0].documentIds).toHaveLength(2);
    expect(afterOne.bookmarks[0].itemCount).toBe(2);

    useAppStore.getState().removeDocument(batch.documents[1].id);
    useAppStore.getState().removeDocument(batch.documents[2].id);
    expect(useAppStore.getState().bookmarks).toHaveLength(0);
  });

  it('renders batch-imported images side-by-side inside a single collapsible box in SidebarPages', async () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const batch = await importFilesBatch([
      await makePngFile('img-a.png', 220, 20, 20),
      await makePngFile('img-b.png', 20, 220, 20),
      await makePngFile('img-c.png', 20, 20, 220),
    ]);

    useAppStore.setState({
      documents: batch.documents,
      pages: batch.pages,
      bookmarks: batch.bookmarks,
      layout: DEFAULT_LAYOUT,
      settings: { ...DEFAULT_SETTINGS, language: 'en' },
      sidebarTab: 'pages',
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    act(() => root.render(React.createElement(SidebarPages)));

    const groups = host.querySelectorAll('[data-document-group]');
    expect(groups).toHaveLength(1);
    const thumbs = groups[0].querySelectorAll('[data-page-id]');
    expect(thumbs).toHaveLength(3);
    const grid = thumbs[0].parentElement as HTMLElement;
    expect(grid.style.gridTemplateColumns).toContain('repeat(auto-fill');

    // Collapse toggles all documents in the batch group together
    const headerButtons = groups[0].querySelectorAll('button');
    act(() => headerButtons[0].click());
    expect(host.querySelectorAll('[data-page-id]')).toHaveLength(0);
    expect(useAppStore.getState().documents.every((d) => d.collapsed)).toBe(true);

    // Expand back and delete the whole group via its box trash button
    act(() => headerButtons[0].click());
    expect(host.querySelectorAll('[data-page-id]')).toHaveLength(3);
    const removeBtn = groups[0].querySelector<HTMLButtonElement>('button[title="Remove file"]')!;
    act(() => removeBtn.click());
    expect(useAppStore.getState().documents).toHaveLength(0);
    expect(useAppStore.getState().pages).toHaveLength(0);
    expect(useAppStore.getState().bookmarks).toHaveLength(0);

    act(() => root.unmount());
    host.remove();
  });

  it('allows editing text box width/height independently of font size and setting justify align in TextControlPanel', () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const page: PageItem = {
      id: 'p1',
      documentId: 'd1',
      documentName: 'd1.pdf',
      sourcePageNumber: 1,
      widthMm: 200,
      heightMm: 300,
      rotation: 0,
      selectedForPrint: true,
      isHighlighted: true,
      isBlankPage: false,
      colorProfile: 'color',
      inkCoveragePercent: 0,
    };
    const overlay: PageOverlayText = {
      id: 't1',
      kind: 'text',
      target: 'page',
      targetScope: 'current',
      targetPageIds: ['p1'],
      targetSheetIndex: 1,
      xPercent: 10,
      yPercent: 10,
      widthPercent: 50,
      heightPercent: 20,
      opacity: 1,
      rotation: 0,
      text: 'Sample paragraph text',
      fontSize: 18,
      fontFamily: 'Vazirmatn',
      color: '#000000',
      bold: false,
      italic: false,
      underline: false,
      align: 'left',
    };

    useAppStore.setState({
      pages: [page],
      documents: [],
      layout: {
        ...DEFAULT_LAYOUT,
        paperSize: 'Custom',
        customWidthMm: 200,
        customHeightMm: 300,
        duplexMode: 'none',
        marginsMm: { left: 0, right: 0, top: 0, bottom: 0 },
      },
      settings: { ...DEFAULT_SETTINGS, language: 'en' },
      overlays: [overlay],
      selectedOverlayId: 't1',
      activePageId: 'p1',
      activeSheetIndex: 0,
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    act(() => root.render(React.createElement(TextControlPanel)));

    const wInput = host.querySelector<HTMLInputElement>('[aria-label="Text box width (mm)"]')!;
    const hInput = host.querySelector<HTMLInputElement>('[aria-label="Text box height (mm)"]')!;
    expect(Number(wInput.value)).toBeCloseTo(100, 1);
    expect(Number(hInput.value)).toBeCloseTo(60, 1);

    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(wInput, '150');
      wInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const updated = useAppStore.getState().overlays[0] as PageOverlayText;
    expect(updated.widthPercent).toBeCloseTo(75, 1);
    expect(updated.fontSize).toBe(18);

    const justifyBtn = host.querySelector<HTMLButtonElement>('[aria-label="Align Justify"]')!;
    const alignBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-align-btn]'));
    expect(alignBtns).toHaveLength(4);
    for (const btn of alignBtns) {
      expect(btn.querySelector('svg')).not.toBeNull();
      expect((btn.textContent ?? '').trim()).toBe('');
    }
    act(() => justifyBtn.click());
    expect((useAppStore.getState().overlays[0] as PageOverlayText).align).toBe('justify');

    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it('embeds image & document bytes inside .prsp project saves and restores them cleanly on another machine', async () => {
    const imgFile = await makePngFile('embedded-photo.png', 25, 130, 210);
    const batch = await importFilesBatch([imgFile]);
    expect(batch.documents[0].rawBytes?.byteLength).toBeGreaterThan(20);
    const originalBytes = new Uint8Array(batch.documents[0].rawBytes!);

    // Simulate Chromium runtime where imported images use ephemeral blob: URLs
    const pagesWithBlob = batch.pages.map((p) => ({
      ...p,
      thumbnailDataUrl: 'blob:http://localhost:3000/ephemeral-thumb',
    }));
    const docsWithPreDeskew = batch.documents.map((d) => ({
      ...d,
      preDeskewRawBytes: new Uint8Array([9, 8, 7, 6]),
      preDeskewMimeType: 'image/png',
    }));

    let capturedJson = '';
    vi.stubGlobal('Blob', class MockBlob {
      constructor(parts: unknown[]) {
        capturedJson = String(parts[0] ?? '');
      }
    } as unknown as typeof Blob);
    vi.stubGlobal(
      'URL',
      Object.assign({}, globalThis.URL, {
        createObjectURL: vi.fn(() => 'blob:mock-download'),
        revokeObjectURL: vi.fn(),
      })
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const setAttrSpy = vi.spyOn(HTMLAnchorElement.prototype, 'setAttribute');
    let downloadedName = '';
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'a') {
        Object.defineProperty(el, 'download', {
          configurable: true,
          get: () => downloadedName,
          set: (val: string) => {
            downloadedName = val;
          },
        });
      }
      return el;
    });

    useAppStore.setState({
      documents: docsWithPreDeskew,
      pages: pagesWithBlob,
      bookmarks: batch.bookmarks,
      overlays: [],
      layout: { ...DEFAULT_LAYOUT, marginsMm: { top: 10, right: 10, bottom: 10, left: 10 }, rulerGuides: [] },
    });

    useAppStore.getState().savePspProject('PortableProject');
    expect(downloadedName).toBe('PortableProject.prsp');
    expect(capturedJson.length).toBeGreaterThan(50);
    setAttrSpy.mockRestore();

    // Saved project must embed rawBytesBase64 + data URLs (zero ephemeral blob: links)
    const parsedSaved = JSON.parse(capturedJson) as {
      documents: Array<{ rawBytesBase64?: string; preDeskewRawBytesBase64?: string; rawBytes?: unknown }>;
      pages: Array<{ thumbnailDataUrl?: string }>;
    };
    expect(parsedSaved.documents[0].rawBytes).toBeUndefined();
    expect(typeof parsedSaved.documents[0].rawBytesBase64).toBe('string');
    expect(typeof parsedSaved.documents[0].preDeskewRawBytesBase64).toBe('string');
    expect(parsedSaved.pages[0].thumbnailDataUrl?.startsWith('data:image/')).toBe(true);
    expect(parsedSaved.pages[0].thumbnailDataUrl?.startsWith('blob:')).toBe(false);

    // Wipe store completely (simulates fresh open on another computer)
    useAppStore.setState({
      documents: [],
      pages: [],
      bookmarks: [],
      overlays: [],
    });

    await useAppStore.getState().importFiles([
      {
        name: 'PortableProject.prsp',
        type: 'application/x-printstudio-project',
        text: async () => capturedJson,
      } as unknown as File,
    ]);

    const reopened = useAppStore.getState();
    expect(reopened.documents).toHaveLength(1);
    expect(reopened.documents[0].rawBytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(reopened.documents[0].rawBytes!)).toEqual(Array.from(originalBytes));
    expect(Array.from(reopened.documents[0].preDeskewRawBytes!)).toEqual([9, 8, 7, 6]);
    expect(reopened.pages).toHaveLength(1);
    expect(reopened.pages[0].thumbnailDataUrl?.startsWith('data:image/')).toBe(true);

    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
});
