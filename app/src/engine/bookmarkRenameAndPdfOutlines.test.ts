// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber } from 'pdf-lib';
import type { BookmarkItem, PageItem, SourceDocument } from '@shared/models';
import {
  DEFAULT_EFFECTS,
  DEFAULT_LAYOUT,
  DEFAULT_SETTINGS,
  useAppStore,
} from '../store/useAppStore';
import {
  getDefaultPageNumberSettings,
  getDefaultWatermarkSettings,
} from './watermarkEngine';
import { computeImpositionSheets } from './layoutEngine';
import { exportImposedPdf } from './pdfService';
import {
  buildSectionedOutlineTree,
  encodePdfUnicodeText,
} from './pdfOutlines';
import { SidebarPages } from '../components/SidebarPages';

function decodePdfUtf16Be(hex: PDFHexString): string {
  const bytes = hex.asBytes();
  const start = bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff ? 2 : 0;
  let out = '';
  for (let i = start; i + 1 < bytes.length; i += 2) {
    out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
  }
  return out;
}

function readOutlineTitles(pdfDoc: PDFDocument): Array<{ title: string; count?: number; children: string[] }> {
  const outlines = pdfDoc.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
  if (!outlines) return [];
  const items: Array<{ title: string; count?: number; children: string[] }> = [];
  let currentRef = outlines.get(PDFName.of('First'));
  while (currentRef) {
    const dict = pdfDoc.context.lookupMaybe(currentRef, PDFDict);
    if (!dict) break;
    const titleObj = dict.lookup(PDFName.of('Title'));
    const title = titleObj instanceof PDFHexString ? decodePdfUtf16Be(titleObj) : String(titleObj);
    const countObj = dict.lookupMaybe(PDFName.of('Count'), PDFNumber);
    const children: string[] = [];
    let childRef = dict.get(PDFName.of('First'));
    while (childRef) {
      const childDict = pdfDoc.context.lookupMaybe(childRef, PDFDict);
      if (!childDict) break;
      const childTitleObj = childDict.lookup(PDFName.of('Title'));
      children.push(childTitleObj instanceof PDFHexString ? decodePdfUtf16Be(childTitleObj) : String(childTitleObj));
      childRef = childDict.get(PDFName.of('Next'));
    }
    items.push({ title, count: countObj?.asNumber(), children });
    currentRef = dict.get(PDFName.of('Next'));
  }
  return items;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function flush() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function makeWorkspace() {
  const docs: SourceDocument[] = [
    {
      id: 'd1',
      name: 'chapter1.pdf',
      filePath: 'chapter1.pdf',
      fileSize: 1000,
      fileType: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'd2',
      name: 'batch-1.png',
      filePath: 'batch-1.png',
      fileSize: 500,
      fileType: 'image',
      mimeType: 'image/png',
      pageCount: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      batchGroupId: 'grp-1',
      batchGroupTitle: 'Original Group',
    },
  ];
  const pages: PageItem[] = [
    {
      id: 'p1',
      documentId: 'd1',
      documentName: 'chapter1.pdf',
      sourcePageNumber: 1,
      widthMm: 210,
      heightMm: 297,
      rotation: 0,
      selectedForPrint: true,
      isHighlighted: true,
      isBlankPage: false,
      colorProfile: 'color',
      inkCoveragePercent: 10,
    },
    {
      id: 'p2',
      documentId: 'd1',
      documentName: 'chapter1.pdf',
      sourcePageNumber: 2,
      widthMm: 210,
      heightMm: 297,
      rotation: 0,
      selectedForPrint: true,
      isHighlighted: false,
      isBlankPage: false,
      colorProfile: 'color',
      inkCoveragePercent: 10,
    },
    {
      id: 'p3',
      documentId: 'd2',
      documentName: 'batch-1.png',
      sourcePageNumber: 1,
      widthMm: 210,
      heightMm: 297,
      rotation: 0,
      selectedForPrint: true,
      isHighlighted: false,
      isBlankPage: false,
      colorProfile: 'color',
      inkCoveragePercent: 15,
    },
  ];
  const bookmarks: BookmarkItem[] = [
    {
      id: 'bm-1',
      title: 'Chapter 1',
      documentId: 'd1',
      targetPageId: 'p1',
      pageIndex: 0,
      level: 0,
    },
    {
      id: 'bm-2',
      title: 'Original Group',
      documentId: 'd2',
      documentIds: ['d2'],
      pageIds: ['p3'],
      itemCount: 1,
      targetPageId: 'p3',
      pageIndex: 2,
      level: 0,
    },
  ];
  return { docs, pages, bookmarks };
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { docs, pages, bookmarks } = makeWorkspace();
  useAppStore.setState({
    documents: docs,
    pages,
    bookmarks,
    overlays: [],
    settings: { ...DEFAULT_SETTINGS, language: 'fa' },
    layout: { ...DEFAULT_LAYOUT, rows: 1, cols: 1, duplexMode: 'none' },
    effects: { ...DEFAULT_EFFECTS, enabled: false },
    watermark: { ...getDefaultWatermarkSettings(), enabled: false },
    pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
    sidebarTab: 'bookmarks',
    undoStack: [],
    redoStack: [],
  } as never);
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  if (host) {
    host.remove();
    host = null;
  }
  vi.restoreAllMocks();
});

describe('bookmark renaming via store and right-click context menu', () => {
  it('renames bookmarks with undo/redo and keeps batchGroupTitle in sync', () => {
    const store = useAppStore.getState();
    store.renameBookmark('bm-2', '  بخش   پیوست‌ها  ');
    expect(useAppStore.getState().bookmarks.find((b) => b.id === 'bm-2')?.title).toBe('بخش پیوست‌ها');
    expect(useAppStore.getState().documents.find((d) => d.id === 'd2')?.batchGroupTitle).toBe('بخش پیوست‌ها');

    // Empty rename is ignored
    store.renameBookmark('bm-2', '   ');
    expect(useAppStore.getState().bookmarks.find((b) => b.id === 'bm-2')?.title).toBe('بخش پیوست‌ها');

    // Undo / Redo
    store.undo();
    expect(useAppStore.getState().bookmarks.find((b) => b.id === 'bm-2')?.title).toBe('Original Group');
    store.redo();
    expect(useAppStore.getState().bookmarks.find((b) => b.id === 'bm-2')?.title).toBe('بخش پیوست‌ها');
  });

  it('opens right-click edit menu in Bookmarks tab and Pages header and renames inline', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(React.createElement(SidebarPages)));
    await flush();

    // Right-click bookmark in Bookmarks tab
    const bmButton = host.querySelector<HTMLButtonElement>('button[data-bookmark-id="bm-1"]')!;
    act(() => {
      bmButton.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }));
    });
    const menu = host.querySelector('[data-bookmark-context-menu]');
    expect(menu).toBeTruthy();
    expect(menu!.textContent).toContain('ویرایش / تغییر نام');

    // Click rename -> inline input appears
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-bookmark-context-action="rename"]')!.click();
    });
    const input = host.querySelector<HTMLInputElement>('input[data-bookmark-rename-input="bm-1"]')!;
    expect(input).toBeTruthy();
    setInputValue(input, 'فصل اول - مقدمه');
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(useAppStore.getState().bookmarks.find((b) => b.id === 'bm-1')?.title).toBe('فصل اول - مقدمه');

    // Switch to Pages tab and rename via group header right-click menu
    act(() => {
      useAppStore.getState().setSidebarTab('pages');
    });
    await flush();
    const header = host.querySelector<HTMLElement>('[data-group-drop-bookmark="bm-2"]')!;
    act(() => {
      header.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 200 }));
    });
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-bookmark-context-action="rename"]')!.click();
    });
    const headerInput = host.querySelector<HTMLInputElement>('input[data-bookmark-rename-input="bm-2"]')!;
    setInputValue(headerInput, 'تصاویر نهایی');
    act(() => {
      headerInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(useAppStore.getState().bookmarks.find((b) => b.id === 'bm-2')?.title).toBe('تصاویر نهایی');

    // Escape cancels without saving
    act(() => {
      header.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 200 }));
    });
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-bookmark-context-action="rename"]')!.click();
    });
    const cancelInput = host.querySelector<HTMLInputElement>('input[data-bookmark-rename-input="bm-2"]')!;
    setInputValue(cancelInput, 'نباید ذخیره شود');
    act(() => {
      cancelInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(useAppStore.getState().bookmarks.find((b) => b.id === 'bm-2')?.title).toBe('تصاویر نهایی');
  });
});

describe('sectioned PDF bookmark outlines', () => {
  it('encodes Persian and English titles as UTF-16BE with BOM', () => {
    const encoded = encodePdfUnicodeText('فصل ۱ - Intro');
    expect(decodePdfUtf16Be(encoded)).toBe('فصل ۱ - Intro');
    expect(encoded.asBytes()[0]).toBe(0xfe);
    expect(encoded.asBytes()[1]).toBe(0xff);
  });

  it('builds sectioned outline tree with per-sheet children and copy grouping', () => {
    const { pages, bookmarks } = makeWorkspace();
    const sheets = computeImpositionSheets(pages, { ...DEFAULT_LAYOUT, rows: 1, cols: 1, duplexMode: 'none' });

    const tree = buildSectionedOutlineTree({
      sheets,
      bookmarks,
      language: 'fa',
    });
    expect(tree).toHaveLength(2);
    expect(tree[0].title).toBe('Chapter 1');
    expect(tree[0].pageIndex).toBe(0);
    expect(tree[0].children?.map((c) => c.title)).toEqual(['صفحه 1', 'صفحه 2']);
    expect(tree[1].title).toBe('Original Group');
    expect(tree[1].pageIndex).toBe(2);
    expect(tree[1].children).toBeUndefined();

    // Collated multi-copy wraps each copy as a top-level section
    const copyTree = buildSectionedOutlineTree({
      sheets,
      bookmarks,
      language: 'fa',
      copies: 2,
      collate: true,
    });
    expect(copyTree.map((c) => c.title)).toEqual(['نسخه 1', 'نسخه 2']);
    expect(copyTree[1].children?.[0].pageIndex).toBe(3);
  });

  it('embeds sectioned Persian and English outlines into exported PDF bytes', async () => {
    const srcPdf = await PDFDocument.create();
    srcPdf.addPage([300, 400]);
    srcPdf.addPage([300, 400]);
    const srcBytes = await srcPdf.save();

    const doc1: SourceDocument = {
      id: 'd1',
      name: 'book.pdf',
      filePath: 'book.pdf',
      fileSize: srcBytes.byteLength,
      fileType: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      rawBytes: srcBytes,
    };
    const doc2: SourceDocument = {
      id: 'd2',
      name: 'appendix.pdf',
      filePath: 'appendix.pdf',
      fileSize: srcBytes.byteLength,
      fileType: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      rawBytes: srcBytes,
    };
    const pages: PageItem[] = [
      { id: 'p1', documentId: 'd1', documentName: 'book.pdf', sourcePageNumber: 1, widthMm: 210, heightMm: 297, rotation: 0, selectedForPrint: true, isHighlighted: true, isBlankPage: false, colorProfile: 'color', inkCoveragePercent: 1 },
      { id: 'p2', documentId: 'd1', documentName: 'book.pdf', sourcePageNumber: 2, widthMm: 210, heightMm: 297, rotation: 0, selectedForPrint: true, isHighlighted: false, isBlankPage: false, colorProfile: 'color', inkCoveragePercent: 1 },
      { id: 'p3', documentId: 'd2', documentName: 'appendix.pdf', sourcePageNumber: 1, widthMm: 210, heightMm: 297, rotation: 0, selectedForPrint: true, isHighlighted: false, isBlankPage: false, colorProfile: 'color', inkCoveragePercent: 1 },
    ];
    const bookmarks: BookmarkItem[] = [
      { id: 'bm-1', title: 'فصل اول', documentId: 'd1', targetPageId: 'p1', pageIndex: 0, level: 0 },
      { id: 'bm-2', title: 'پیوست', documentId: 'd2', targetPageId: 'p3', pageIndex: 2, level: 0 },
    ];

    const outBytes = await exportImposedPdf({
      documents: [doc1, doc2],
      pages,
      bookmarks,
      language: 'fa',
      layout: { ...DEFAULT_LAYOUT, rows: 1, cols: 1, duplexMode: 'none' },
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      userName: 'tester',
    });

    const parsed = await PDFDocument.load(outBytes);
    expect(parsed.getPageCount()).toBe(3);
    expect(parsed.catalog.lookup(PDFName.of('PageMode'))?.toString()).toBe('/UseOutlines');

    const outlines = readOutlineTitles(parsed);
    expect(outlines).toHaveLength(2);
    expect(outlines[0].title).toBe('فصل اول');
    expect(outlines[0].children).toEqual(['صفحه 1', 'صفحه 2']);
    expect(outlines[1].title).toBe('پیوست');
    expect(outlines[1].children).toEqual([]);
  });
});
