/**
 * PDF Outline (Bookmark) Builder
 *
 * Writes ISO 32000-1 §12.3.3 `/Outlines` dictionaries with UTF-16BE BOM titles
 * so Persian, Arabic, and Latin bookmark names render accurately in every PDF
 * viewer (Adobe Acrobat, Chrome, Edge, Firefox, Foxit, Preview, SumatraPDF).
 */

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
} from 'pdf-lib';
import type { BookmarkItem, ComputedSheetSide, PageItem } from '@shared/models';

export interface PdfOutlineNode {
  title: string;
  /** 0-based index into the output PDF's pages array. */
  pageIndex: number;
  children?: PdfOutlineNode[];
  /** Defaults to true when children.length <= 24, false for very large sections. */
  expanded?: boolean;
}

/**
 * Encodes arbitrary Unicode text (including Persian/Arabic) as a PDF UTF-16BE
 * hex string with BOM (`FEFF`).
 */
export function encodePdfUnicodeText(text: string): PDFHexString {
  const bytes: string[] = ['FE', 'FF'];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const hi = (code >> 8) & 0xff;
    const lo = code & 0xff;
    bytes.push(hi.toString(16).toUpperCase().padStart(2, '0'));
    bytes.push(lo.toString(16).toUpperCase().padStart(2, '0'));
  }
  return PDFHexString.of(bytes.join(''));
}

function resolvePageOwnerBookmarkId(
  page: PageItem,
  bookmarks: BookmarkItem[],
  bmById: Map<string, BookmarkItem>,
  bmLookup: Array<{
    bm: BookmarkItem;
    pageIdSet: Set<string> | null;
    docIdSet: Set<string> | null;
  }>
): string | null {
  if (page.bookmarkId && bmById.has(page.bookmarkId)) {
    return page.bookmarkId;
  }
  for (const entry of bmLookup) {
    if (entry.pageIdSet) {
      if (entry.pageIdSet.has(page.id)) return entry.bm.id;
    } else if (entry.docIdSet) {
      if (entry.docIdSet.has(page.documentId)) return entry.bm.id;
    } else if (entry.bm.documentId === page.documentId) {
      return entry.bm.id;
    }
  }
  return bookmarks.length === 1 && !page.isBlankPage ? bookmarks[0].id : null;
}

function shiftOutlineNode(node: PdfOutlineNode, offset: number): PdfOutlineNode {
  return {
    title: node.title,
    pageIndex: node.pageIndex + offset,
    ...(node.expanded !== undefined ? { expanded: node.expanded } : {}),
    ...(node.children && node.children.length > 0
      ? { children: node.children.map((child) => shiftOutlineNode(child, offset)) }
      : {}),
  };
}

function remapOutlineNode(node: PdfOutlineNode, indexMap: Map<number, number>): PdfOutlineNode {
  const mappedIndex = indexMap.get(node.pageIndex) ?? node.pageIndex;
  return {
    title: node.title,
    pageIndex: mappedIndex,
    ...(node.expanded !== undefined ? { expanded: node.expanded } : {}),
    ...(node.children && node.children.length > 0
      ? { children: node.children.map((child) => remapOutlineNode(child, indexMap)) }
      : {}),
  };
}

function formatSheetLabel(sheetNumber: number, isFa: boolean): string {
  return isFa ? `صفحه ${sheetNumber}` : `Page ${sheetNumber}`;
}

export interface BuildSectionedOutlinesOptions {
  sheets: ComputedSheetSide[];
  bookmarks: BookmarkItem[];
  language?: 'fa' | 'en';
  /** Total exported copies (>= 1). */
  copies?: number;
  /** When true and copies > 1, wraps each copy in its own top-level section. */
  collate?: boolean;
  /** Optional copy sequence produced by `buildCollatedSheetIndices`. */
  copySequence?: number[];
}

/**
 * Builds a sectioned bookmark tree mapped to output PDF sheet indices.
 *
 * - Respects explicit bookmark `level` nesting when present.
 * - For leaf bookmark sections that span 2+ distinct output sheets, nests
 *   per-sheet child entries (`صفحه 1`, `صفحه 2` / `Page 1`, `Page 2`) so the
 *   exported PDF outline is cleanly grouped into collapsible sections.
 * - For collated multi-copy exports, nests each copy's sections under
 *   `نسخه 1`, `نسخه 2` / `Copy 1`, `Copy 2`.
 */
export function buildSectionedOutlineTree(
  options: BuildSectionedOutlinesOptions
): PdfOutlineNode[] {
  const { sheets, bookmarks, language = 'en', copies = 1, collate = true, copySequence } = options;
  if (!bookmarks.length || !sheets.length) return [];

  const isFa = language === 'fa';
  const bmById = new Map<string, BookmarkItem>();
  const bmLookup = bookmarks.map((bm) => {
    bmById.set(bm.id, bm);
    return {
      bm,
      pageIdSet: bm.pageIds && bm.pageIds.length > 0 ? new Set(bm.pageIds) : null,
      docIdSet: bm.documentIds && bm.documentIds.length > 0 ? new Set(bm.documentIds) : null,
    };
  });

  // Map each bookmark ID -> sorted unique output sheet indices it appears on
  const sheetsByBookmark = new Map<string, Set<number>>();
  for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
    const side = sheets[sIdx];
    for (const cell of side.cells) {
      if (!cell.page) continue;
      const ownerId = resolvePageOwnerBookmarkId(cell.page, bookmarks, bmById, bmLookup);
      if (!ownerId) continue;
      let bucket = sheetsByBookmark.get(ownerId);
      if (!bucket) {
        bucket = new Set<number>();
        sheetsByBookmark.set(ownerId, bucket);
      }
      bucket.add(sIdx);
    }
  }

  // Construct hierarchical nodes honoring `bm.level`
  const roots: PdfOutlineNode[] = [];
  const stack: Array<{ level: number; node: PdfOutlineNode; sheetIndices: number[]; hasExplicitChild: boolean }> = [];

  const finalizeNode = (entry: {
    node: PdfOutlineNode;
    sheetIndices: number[];
    hasExplicitChild: boolean;
  }) => {
    if (!entry.hasExplicitChild && entry.sheetIndices.length > 1) {
      entry.node.children = entry.sheetIndices.map((sIdx) => ({
        title: formatSheetLabel(sIdx + 1, isFa),
        pageIndex: sIdx,
      }));
      entry.node.expanded = entry.sheetIndices.length <= 24;
    }
  };

  for (const bm of bookmarks) {
    const bucket = sheetsByBookmark.get(bm.id);
    if (!bucket || bucket.size === 0) continue;
    const sheetIndices = Array.from(bucket).sort((a, b) => a - b);
    const level = Math.max(0, Math.floor(bm.level ?? 0));
    const title = bm.title.trim() || (isFa ? 'بوکمارک' : 'Bookmark');

    const node: PdfOutlineNode = {
      title,
      pageIndex: sheetIndices[0],
    };

    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      finalizeNode(stack.pop()!);
    }

    if (stack.length > 0) {
      const parent = stack[stack.length - 1];
      parent.hasExplicitChild = true;
      if (!parent.node.children) parent.node.children = [];
      parent.node.children.push(node);
    } else {
      roots.push(node);
    }

    stack.push({ level, node, sheetIndices, hasExplicitChild: false });
  }

  while (stack.length > 0) {
    finalizeNode(stack.pop()!);
  }

  if (roots.length === 0) return [];

  const safeCopies = Math.max(1, Math.round(copies) || 1);
  if (safeCopies <= 1) return roots;

  if (collate) {
    const copyNodes: PdfOutlineNode[] = [];
    for (let c = 0; c < safeCopies; c++) {
      const offset = c * sheets.length;
      copyNodes.push({
        title: isFa ? `نسخه ${c + 1}` : `Copy ${c + 1}`,
        pageIndex: offset,
        children: roots.map((r) => shiftOutlineNode(r, offset)),
        expanded: c === 0,
      });
    }
    return copyNodes;
  }

  if (copySequence && copySequence.length > 0) {
    const firstOccurrence = new Map<number, number>();
    for (let i = 0; i < copySequence.length; i++) {
      const orig = copySequence[i];
      if (!firstOccurrence.has(orig)) firstOccurrence.set(orig, i);
    }
    return roots.map((r) => remapOutlineNode(r, firstOccurrence));
  }

  return roots;
}

/**
 * Attaches an `/Outlines` bookmark tree to a pdf-lib `PDFDocument` and sets
 * `/PageMode /UseOutlines` so viewers open the bookmarks sidebar automatically.
 */
export function attachPdfOutlines(pdfDoc: PDFDocument, nodes: PdfOutlineNode[]): void {
  const pageCount = pdfDoc.getPageCount();
  if (pageCount === 0 || nodes.length === 0) return;

  const context = pdfDoc.context;
  const pages = pdfDoc.getPages();
  const rootDict = context.obj({
    Type: PDFName.of('Outlines'),
  });
  const rootRef = context.register(rootDict);

  const buildLevel = (
    items: PdfOutlineNode[],
    parentRef: PDFRef
  ): { firstRef: PDFRef; lastRef: PDFRef; visibleCount: number } => {
    const refs: PDFRef[] = [];
    const dicts: PDFDict[] = [];
    let visibleCount = 0;

    for (const item of items) {
      const safePageIdx = Math.max(0, Math.min(pageCount - 1, item.pageIndex));
      const destArray = PDFArray.withContext(context);
      destArray.push(pages[safePageIdx].ref);
      destArray.push(PDFName.of('Fit'));

      const dict = context.obj({});
      dict.set(PDFName.of('Title'), encodePdfUnicodeText(item.title));
      dict.set(PDFName.of('Parent'), parentRef);
      dict.set(PDFName.of('Dest'), destArray);

      const ref = context.register(dict);
      refs.push(ref);
      dicts.push(dict);
      visibleCount += 1;

      if (item.children && item.children.length > 0) {
        const sub = buildLevel(item.children, ref);
        dict.set(PDFName.of('First'), sub.firstRef);
        dict.set(PDFName.of('Last'), sub.lastRef);
        const isExpanded = item.expanded ?? item.children.length <= 24;
        if (isExpanded) {
          dict.set(PDFName.of('Count'), PDFNumber.of(sub.visibleCount));
          visibleCount += sub.visibleCount;
        } else {
          dict.set(PDFName.of('Count'), PDFNumber.of(-item.children.length));
        }
      }
    }

    for (let i = 0; i < dicts.length; i++) {
      if (i > 0) dicts[i].set(PDFName.of('Prev'), refs[i - 1]);
      if (i < dicts.length - 1) dicts[i].set(PDFName.of('Next'), refs[i + 1]);
    }

    return {
      firstRef: refs[0],
      lastRef: refs[refs.length - 1],
      visibleCount,
    };
  };

  const built = buildLevel(nodes, rootRef);
  rootDict.set(PDFName.of('First'), built.firstRef);
  rootDict.set(PDFName.of('Last'), built.lastRef);
  rootDict.set(PDFName.of('Count'), PDFNumber.of(built.visibleCount));

  pdfDoc.catalog.set(PDFName.of('Outlines'), rootRef);
  pdfDoc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}
