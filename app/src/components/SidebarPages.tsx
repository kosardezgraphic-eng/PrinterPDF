import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Trash2,
  RotateCcw,
  RotateCw,
  Copy,
  FilePlus,
  CheckSquare,
  Square,
  ArrowUp,
  ArrowDown,
  Contrast,
  Scissors,
  Layers,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
  Pencil,
  Check,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { computeImpositionSheets } from '../engine/layoutEngine';
import { effectiveInvert } from '../engine/effectsPipeline';
import { PageThumbnail } from './PageThumbnail';
import type { BookmarkItem, ComputedCellPlacement, ComputedSheetSide, PageItem, SourceDocument } from '@shared/models';
import { formatLocalizedNumber } from '../i18n/shamsi';

const MergeHorizontalIcon: React.FC<{ className?: string }> = ({ className = 'h-3.5 w-3.5' }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <rect x="1.5" y="3" width="6" height="10" rx="1" />
    <rect x="8.5" y="3" width="6" height="10" rx="1" />
    <path d="M5.5 8h5" />
    <path d="M7.2 6.6 5.5 8l1.7 1.4" />
    <path d="M8.8 6.6 10.5 8 8.8 9.4" />
  </svg>
);

const MergeVerticalIcon: React.FC<{ className?: string }> = ({ className = 'h-3.5 w-3.5' }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <rect x="3" y="1.5" width="10" height="6" rx="1" />
    <rect x="3" y="8.5" width="10" height="6" rx="1" />
    <path d="M8 5.5v5" />
    <path d="M6.6 7.2 8 5.5l1.4 1.7" />
    <path d="M6.6 8.8 8 10.5l1.4-1.7" />
  </svg>
);

interface ContextMenuState {
  x: number;
  y: number;
  pageId: string;
}

interface BookmarkContextMenuState {
  x: number;
  y: number;
  bookmarkId: string;
  source: 'bookmarks-tab' | 'pages-header';
  headerKey?: string;
}

const SIDEBAR_GROUP_PAGE_WINDOW = 48;

export const SidebarPages: React.FC = () => {
  const {
    documents,
    pages,
    bookmarks,
    effects,
    layout,
    watermark,
    pageNumbering,
    sidebarReveal,
    settings,
    sidebarTab,
    setSidebarTab,
    togglePageSelectedForPrint,
    invertAllPrintSelection,
    invertPagesPrintSelection,
    highlightPage,
    requestPreviewPage,
    selectAllForPrint,
    selectOddEvenForPrint,
    invertPrintSelection,
    reorderPages,
    movePagesToBookmark,
    renameBookmark,
    movePagesToGroup,
    moveHighlightedPages,
    rotatePages,
    duplicatePages,
    mergePagesAsImage,
    isMergingPages,
    makePagesArray,
    insertBlankPagesAfter,
    deletePages,
    openPageSetup,
    removeDocument,
    removeDocuments,
    toggleDocumentCollapse,
    togglePagesInvertOverride,
    exportMergedOrImposedPdf,
    sidebarWidthPx,
    sidebarThumbnailSizePx,
    setSidebarThumbnailSizePx,
  } = useAppStore();

  const dragIdsRef = useRef<{ids:string[]; set:Set<string>} | null>(null);
  const suppressClickRef = useRef(false);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dragIds, setDragIds] = useState<string[]>([]);
  const dropElementRef = useRef<HTMLElement | null>(null);
  const clearDropTarget = () => {
    if (dropElementRef.current) { delete dropElementRef.current.dataset.dropPosition; delete dropElementRef.current.dataset.dropEdge; }
    dropElementRef.current = null;
  };
  const draggingSet = useMemo(() => new Set(dragIds), [dragIds]);
  const [dragOverBookmarkId, setDragOverBookmarkId] = useState<string | null>(null);
  const [dragOverGroupKey, setDragOverGroupKey] = useState<string | null>(null);
  const tabHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
      if (tabHoverTimerRef.current) clearTimeout(tabHoverTimerRef.current);
    },
    []
  );
  const endDrag = () => {
    dragIdsRef.current = null;
    setDragIds([]);
    setDragOverBookmarkId(null);
    setDragOverGroupKey(null);
    if (tabHoverTimerRef.current) {
      clearTimeout(tabHoverTimerRef.current);
      tabHoverTimerRef.current = null;
    }
    clearDropTarget();
    // Prevent a synthesized release click from changing selection or navigating the preview.
    suppressClickRef.current = true;
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
    clickTimerRef.current = setTimeout(() => { suppressClickRef.current = false; }, 0);
  };
  const resolveDraggedIds = (event: React.DragEvent<HTMLElement>): string[] => {
    if (dragIdsRef.current?.ids?.length) return dragIdsRef.current.ids;
    try {
      const raw = event.dataTransfer?.getData?.('application/x-printstudio-pages');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.map(String);
      }
    } catch {
      // Ignore synthetic/malformed DataTransfer in tests or browsers
    }
    return [];
  };
  const dropPosition = (event: React.DragEvent<HTMLElement>): 'before' | 'after' => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const isLeft = event.clientX < bounds.left + bounds.width/2;
    return (settings.language === 'fa' ? !isLeft : isLeft) ? 'before' : 'after';
  };
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [bookmarkContextMenu, setBookmarkContextMenu] = useState<BookmarkContextMenuState | null>(null);
  const [editingBookmark, setEditingBookmark] = useState<{
    id: string;
    source: 'bookmarks-tab' | 'pages-header';
    headerKey?: string;
  } | null>(null);
  const [bookmarkTitleDraft, setBookmarkTitleDraft] = useState('');
  const [mergeMatchEdge, setMergeMatchEdge] = useState(false);
  const [mergeKeepOriginals, setMergeKeepOriginals] = useState(false);

  useEffect(() => {
    if (!bookmarkContextMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-bookmark-context-menu]')) return;
      setBookmarkContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBookmarkContextMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [bookmarkContextMenu]);

  const startBookmarkRename = (
    bm: BookmarkItem,
    source: 'bookmarks-tab' | 'pages-header',
    headerKey?: string
  ) => {
    setBookmarkContextMenu(null);
    setContextMenu(null);
    setBookmarkTitleDraft(bm.title);
    setEditingBookmark({ id: bm.id, source, headerKey });
  };

  const commitBookmarkRename = (bmId: string) => {
    const draft = bookmarkTitleDraft.trim();
    setEditingBookmark(null);
    if (!draft) return;
    renameBookmark(bmId, draft);
  };

  const cancelBookmarkRename = () => {
    setEditingBookmark(null);
    setBookmarkTitleDraft('');
  };

  const [groupWindowStarts, setGroupWindowStarts] = useState<Record<string, number>>({});
  const [groupJumpDrafts, setGroupJumpDrafts] = useState<Record<string, string>>({});

  // Split repeated document/bookmark headers into consecutive runs so the visible order
  // always matches the global output order, including cross-document and cross-bookmark transfers.
  const pageRuns = useMemo(() => {
    const docs = new Map(documents.map((doc) => [doc.id, doc]));
    const bmById = new Map(bookmarks.map((bm) => [bm.id, bm]));
    const bmEntries = bookmarks.map((bm) => ({
      bm,
      pageIdSet: bm.pageIds && bm.pageIds.length > 0 ? new Set(bm.pageIds) : null,
      docIdSet: bm.documentIds && bm.documentIds.length > 0 ? new Set(bm.documentIds) : null,
    }));
    const resolveBookmark = (page: PageItem): BookmarkItem | undefined => {
      if (page.bookmarkId) {
        const explicit = bmById.get(page.bookmarkId);
        if (explicit) return explicit;
      }
      for (const entry of bmEntries) {
        if (entry.pageIdSet) {
          if (entry.pageIdSet.has(page.id)) return entry.bm;
        } else if (entry.docIdSet) {
          if (entry.docIdSet.has(page.documentId)) return entry.bm;
        } else if (entry.bm.documentId === page.documentId) {
          return entry.bm;
        }
      }
      return undefined;
    };

    const runs: {
      runKey: string;
      bookmark: BookmarkItem | undefined;
      documentId: string;
      docIds: string[];
      seenDocIds: Set<string>;
      docsList: SourceDocument[];
      doc: SourceDocument | undefined;
      name: string;
      totalFileSize: number;
      items: { page: PageItem; globalIdx: number }[];
    }[] = [];
    pages.forEach((page, globalIdx) => {
      const doc = docs.get(page.documentId);
      const bm = resolveBookmark(page);
      const runKey = bm
        ? `bm:${bm.id}`
        : doc?.batchGroupId
          ? `group:${doc.batchGroupId}`
          : page.documentId;
      let run = runs.at(-1);
      if (!run || run.runKey !== runKey) {
        run = {
          runKey,
          bookmark: bm,
          documentId: page.documentId,
          docIds: [],
          seenDocIds: new Set<string>(),
          docsList: [],
          doc,
          name: bm?.title ?? doc?.batchGroupTitle ?? doc?.name ?? page.documentName,
          totalFileSize: 0,
          items: [],
        };
        runs.push(run);
      }
      if (doc && !run.seenDocIds.has(doc.id)) {
        run.seenDocIds.add(doc.id);
        run.docIds.push(doc.id);
        run.docsList.push(doc);
        run.totalFileSize += doc.fileSize;
      } else if (!doc && !run.seenDocIds.has(page.documentId)) {
        run.seenDocIds.add(page.documentId);
        run.docIds.push(page.documentId);
      }
      run.items.push({ page, globalIdx });
    });
    return runs;
  }, [documents, pages, bookmarks]);

  const listRef = useRef<HTMLDivElement>(null);
  const thumbnailRefs = useRef(new Map<string, HTMLDivElement>());
  const pageIndices = useMemo(() => new Map(pages.map((p, index) => [p.id, index + 1])), [pages]);
  const placements = useMemo(() => {
    type PlacementInfo = { cell: ComputedCellPlacement; width: number; height: number; sheet: ComputedSheetSide; totalSheets: number };
    const byPage = new Map<string, PlacementInfo>();
    const byOccurrence = new Map<string, PlacementInfo>();
    const add = (sheetPages: typeof pages, totalOverride?: number) => {
      const sheets = computeImpositionSheets(sheetPages, layout);
      const totalSheets = totalOverride ?? Math.max(1, sheets.length);
      for (const sheet of sheets) {
        for (const cell of sheet.cells) if (cell.page) {
          const placement: PlacementInfo = { cell, width: sheet.widthMm, height: sheet.heightMm, sheet, totalSheets };
          if (!byPage.has(cell.page.id)) byPage.set(cell.page.id, placement);
          if (cell.occurrenceKey) byOccurrence.set(cell.occurrenceKey, placement);
        }
      }
      return sheets.length;
    };
    const realTotal = add(pages);
    // Excluded pages have no real placement; preview them using the same layout rules.
    const excluded = pages.filter(page => !page.selectedForPrint);
    if (excluded.length) add(excluded.map(page => ({ ...page, selectedForPrint: true })), Math.max(1, realTotal));
    return { byPage, byOccurrence };
  }, [pages, layout]);

  const handledSidebarRevealRef = useRef<typeof sidebarReveal>(null);
  useLayoutEffect(() => {
    if (!sidebarReveal) {
      handledSidebarRevealRef.current = null;
      return;
    }
    if (sidebarTab !== 'pages') return;
    if (handledSidebarRevealRef.current === sidebarReveal) return;
    for (let r = 0; r < pageRuns.length; r++) {
      const run = pageRuns[r];
      if (run.items.length <= SIDEBAR_GROUP_PAGE_WINDOW) continue;
      const idxInRun = run.items.findIndex((item) => item.page.id === sidebarReveal.pageId);
      if (idxInRun >= 0) {
        const instanceKey = `${run.runKey}:${run.items[0].page.id}`;
        const targetStart = Math.floor(idxInRun / SIDEBAR_GROUP_PAGE_WINDOW) * SIDEBAR_GROUP_PAGE_WINDOW;
        const current = groupWindowStarts[instanceKey] ?? 0;
        if (idxInRun < current || idxInRun >= current + SIDEBAR_GROUP_PAGE_WINDOW) {
          setGroupWindowStarts((prev) => {
            const cur = prev[instanceKey] ?? 0;
            if (idxInRun >= cur && idxInRun < cur + SIDEBAR_GROUP_PAGE_WINDOW) return prev;
            return { ...prev, [instanceKey]: targetStart };
          });
          return;
        }
        break;
      }
    }
    const list = listRef.current, item = thumbnailRefs.current.get(sidebarReveal.pageId);
    if (!list || !item) return;
    handledSidebarRevealRef.current = sidebarReveal;
    // Scroll only the sidebar, never the main preview viewport.
    const bounds = list.getBoundingClientRect(), itemBounds = item.getBoundingClientRect();
    if (itemBounds.top < bounds.top) list.scrollTop += itemBounds.top - bounds.top;
    else if (itemBounds.bottom > bounds.bottom) list.scrollTop += itemBounds.bottom - bounds.bottom;
  }, [sidebarReveal, sidebarTab, pageRuns, groupWindowStarts]);

  const lang = settings.language;
  const tr = t(lang);

  const highlightedIds = pages.filter((p) => p.isHighlighted).map((p) => p.id);

  // What a right-click acts on: the whole highlighted set, because the menu is opened on a page of
  // that group and every action is expected to follow the selection. Only when the set does not
  // contain the page under the cursor — which right-click itself prevents — does it narrow to that
  // one page, so the labels and the effect can never disagree with the highlighted thumbnails.
  const contextTargets = contextMenu
    ? (highlightedIds.length > 1 && highlightedIds.includes(contextMenu.pageId)
        ? highlightedIds
        : [contextMenu.pageId])
    : [];
  const contextLabel = lang === 'fa'
    ? `${formatLocalizedNumber(contextTargets.length, lang)} صفحه`
    : `${contextTargets.length} page${contextTargets.length === 1 ? '' : 's'}`;
  // The menu item says what the next press will do, because the press is a round trip: the label flips to
  // "undo" while the target pages are inverted — whether that inversion comes from their own override or from
  // the document switch — and back again after it.
  const invertArmed = (() => {
    const set = new Set(contextTargets);
    const targets = pages.filter((page) => set.has(page.id));
    return targets.length > 0 && targets.every((page) => effectiveInvert(page, effects));
  })();
  const scopeNote = contextTargets.length > 1
    ? (lang === 'fa' ? `روی ${contextLabel} انتخاب‌شده اعمال می‌شود` : `Applies to the ${contextLabel} selected`)
    : (lang === 'fa' ? 'فقط روی همین صفحه' : 'Only this page');

  const formatBytes = (bytes: number) => {
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(0)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <aside
      data-sidebar-pages
      dir={lang === 'fa' ? 'rtl' : 'ltr'}
      onClick={() => {
        setContextMenu(null);
        setBookmarkContextMenu(null);
      }}
      style={{ width: `${sidebarWidthPx}px` }}
      className="flex shrink-0 flex-col border-r border-slate-200 bg-slate-100 text-slate-800 select-none dark:border-slate-800 dark:bg-slate-900/95 dark:text-slate-200"
    >
      {/* Sidebar Tabs: Pages | Bookmarks */}
      <div className="flex border-b border-slate-200 bg-slate-200/60 p-1.5 gap-1 dark:border-slate-800 dark:bg-slate-950/60">
        <button
          type="button"
          onClick={() => setSidebarTab('pages')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition cursor-pointer ${
            sidebarTab === 'pages'
              ? 'bg-sky-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200'
          }`}
        >
          <FileText className="h-3.5 w-3.5" />
          <span>{tr.sidebar.pagesTab}</span>
          <span className={`rounded-full px-1.5 py-0.2 text-[10px] ${
            sidebarTab === 'pages'
              ? 'bg-black/20 text-white'
              : 'bg-slate-300/70 text-slate-700 dark:bg-black/25 dark:text-slate-300'
          }`}>
            {formatLocalizedNumber(pages.length, lang)}
          </span>
        </button>

        <button
          type="button"
          data-bookmarks-tab-drop
          onClick={() => setSidebarTab('bookmarks')}
          onDragOver={(e) => {
            if (!dragIdsRef.current?.ids?.length && bookmarks.length === 0) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (sidebarTab !== 'bookmarks' && !tabHoverTimerRef.current) {
              tabHoverTimerRef.current = setTimeout(() => {
                tabHoverTimerRef.current = null;
                setSidebarTab('bookmarks');
              }, 160);
            }
          }}
          onDragLeave={() => {
            if (tabHoverTimerRef.current) {
              clearTimeout(tabHoverTimerRef.current);
              tabHoverTimerRef.current = null;
            }
          }}
          onDrop={(e) => {
            if (tabHoverTimerRef.current) {
              clearTimeout(tabHoverTimerRef.current);
              tabHoverTimerRef.current = null;
            }
            if (dragIdsRef.current?.ids?.length) {
              e.preventDefault();
              setSidebarTab('bookmarks');
            }
          }}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition cursor-pointer ${
            sidebarTab === 'bookmarks'
              ? 'bg-sky-600 text-white shadow-xs'
              : dragIds.length > 0 && bookmarks.length > 1
                ? 'border border-dashed border-sky-400 bg-sky-50/70 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
                : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200'
          }`}
        >
          <Bookmark className="h-3.5 w-3.5" />
          <span>{tr.sidebar.bookmarksTab}</span>
          <span className={`rounded-full px-1.5 py-0.2 text-[10px] ${
            sidebarTab === 'bookmarks'
              ? 'bg-black/20 text-white'
              : 'bg-slate-300/70 text-slate-700 dark:bg-black/25 dark:text-slate-300'
          }`}>
            {formatLocalizedNumber(bookmarks.length, lang)}
          </span>
        </button>
      </div>

      <div
        data-pages-panel
        className={sidebarTab === 'pages' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
      >
          {/* Quick Page Action Toolbar (A3 / A4) */}
          <div className="flex flex-wrap items-center justify-between gap-1 border-b border-slate-200 bg-white/70 px-2.5 py-1.5 text-[11px] dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => selectAllForPrint(true)}
                title={`${tr.sidebar.selectAll} (Ctrl+A)`}
                className="rounded border border-slate-200 bg-white px-1.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                {lang === 'fa' ? 'همه' : 'All'}
              </button>
              <button
                type="button"
                onClick={() => selectAllForPrint(false)}
                title={tr.sidebar.selectNone}
                className="rounded border border-slate-200 bg-white px-1.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                {lang === 'fa' ? 'هیچ' : 'None'}
              </button>
              <button
                type="button"
                onClick={() => selectOddEvenForPrint('odd')}
                className="rounded border border-slate-200 bg-white px-1.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                {lang === 'fa' ? 'فرد' : 'Odd'}
              </button>
              <button
                type="button"
                onClick={() => selectOddEvenForPrint('even')}
                className="rounded border border-slate-200 bg-white px-1.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                {lang === 'fa' ? 'زوج' : 'Even'}
              </button>
              <button
                type="button"
                onClick={invertPrintSelection}
                title={lang === 'fa' ? 'معکوس کردن انتخاب چاپ' : 'Invert print selection'}
                className="rounded border border-slate-200 bg-white px-1.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >{lang === 'fa' ? 'معکوس' : 'Invert'}</button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                data-sidebar-rotate-ccw-90
                onClick={() =>
                  rotatePages(
                    highlightedIds.length > 0
                      ? highlightedIds
                      : pages.slice(0, 1).map((p) => p.id),
                    270
                  )
                }
                title={tr.sidebar.rotateLeft}
                aria-label={tr.sidebar.rotateLeft}
                className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-sidebar-rotate-90
                onClick={() =>
                  rotatePages(
                    highlightedIds.length > 0
                      ? highlightedIds
                      : pages.slice(0, 1).map((p) => p.id),
                    90
                  )
                }
                title={`${tr.sidebar.rotateRight} (Ctrl+R)`}
                aria-label={tr.sidebar.rotateRight}
                className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-sidebar-rotate-180
                onClick={() =>
                  rotatePages(
                    highlightedIds.length > 0
                      ? highlightedIds
                      : pages.slice(0, 1).map((p) => p.id),
                    180
                  )
                }
                title={lang === 'fa' ? 'چرخش ۱۸۰°' : 'Rotate 180°'}
                aria-label={lang === 'fa' ? 'چرخش ۱۸۰°' : 'Rotate 180°'}
                className="rounded border border-slate-200 bg-white px-1 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                {lang === 'fa' ? '۱۸۰°' : '180°'}
              </button>
              <button
                type="button"
                onClick={() => duplicatePages(highlightedIds)}
                title={`${tr.sidebar.duplicate} (Ctrl+D)`}
                className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => moveHighlightedPages('up')}
                title={lang === 'fa' ? 'انتقال صفحات انتخاب‌شده به بالا' : 'Move selected pages up'}
                aria-label={lang === 'fa' ? 'انتقال صفحات انتخاب‌شده به بالا' : 'Move selected pages up'}
                className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => moveHighlightedPages('down')}
                title={lang === 'fa' ? 'انتقال صفحات انتخاب‌شده به پایین' : 'Move selected pages down'}
                aria-label={lang === 'fa' ? 'انتقال صفحات انتخاب‌شده به پایین' : 'Move selected pages down'}
                className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-merge-pages="horizontal"
                disabled={highlightedIds.length < 2 || isMergingPages}
                onClick={() =>
                  void mergePagesAsImage(highlightedIds, 'horizontal', {
                    crossAxisMode: mergeMatchEdge ? 'match-edge' : 'keep-size',
                    replaceOriginals: !mergeKeepOriginals,
                  })
                }
                title={
                  lang === 'fa'
                    ? 'ادغام افقی تصاویر انتخاب‌شده (کنار هم)'
                    : 'Merge selected images horizontally (side-by-side)'
                }
                aria-label={
                  lang === 'fa'
                    ? 'ادغام افقی تصاویر انتخاب‌شده'
                    : 'Merge selected images horizontally'
                }
                className="rounded border border-slate-200 bg-white p-1 text-sky-700 hover:bg-sky-50 disabled:opacity-40 disabled:cursor-not-allowed dark:border-slate-700 dark:bg-slate-800 dark:text-sky-300 dark:hover:bg-slate-700 cursor-pointer"
              >
                <MergeHorizontalIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-merge-pages="vertical"
                disabled={highlightedIds.length < 2 || isMergingPages}
                onClick={() =>
                  void mergePagesAsImage(highlightedIds, 'vertical', {
                    crossAxisMode: mergeMatchEdge ? 'match-edge' : 'keep-size',
                    replaceOriginals: !mergeKeepOriginals,
                  })
                }
                title={
                  lang === 'fa'
                    ? 'ادغام عمودی تصاویر انتخاب‌شده (زیر هم)'
                    : 'Merge selected images vertically (stacked)'
                }
                aria-label={
                  lang === 'fa'
                    ? 'ادغام عمودی تصاویر انتخاب‌شده'
                    : 'Merge selected images vertically'
                }
                className="rounded border border-slate-200 bg-white p-1 text-sky-700 hover:bg-sky-50 disabled:opacity-40 disabled:cursor-not-allowed dark:border-slate-700 dark:bg-slate-800 dark:text-sky-300 dark:hover:bg-slate-700 cursor-pointer"
              >
                <MergeVerticalIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => deletePages(highlightedIds)}
                title={`${tr.sidebar.deleteSelected} (Delete)`}
                className="rounded border border-rose-200 bg-rose-50 p-1 text-rose-600 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-400 dark:hover:bg-rose-500/25 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Contextual Multi-Selection Image Merge Bar */}
          {highlightedIds.length >= 2 && (
            <div
              data-merge-selection-bar
              className="border-b border-sky-200 bg-sky-50/90 px-2.5 py-2 text-[11px] dark:border-sky-500/30 dark:bg-sky-950/35"
            >
              <div className="flex items-center justify-between gap-1.5 mb-1.5">
                <span className="font-bold text-sky-800 dark:text-sky-200 tabular-nums">
                  {lang === 'fa'
                    ? `ادغام ${formatLocalizedNumber(highlightedIds.length, lang)} تصویر انتخاب‌شده`
                    : `Merge ${highlightedIds.length} selected`}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    data-merge-action="horizontal"
                    disabled={isMergingPages}
                    onClick={() =>
                      void mergePagesAsImage(highlightedIds, 'horizontal', {
                        crossAxisMode: mergeMatchEdge ? 'match-edge' : 'keep-size',
                        replaceOriginals: !mergeKeepOriginals,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-sky-600 bg-sky-600 px-2 py-1 text-[10px] font-bold text-white shadow-xs hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
                  >
                    <MergeHorizontalIcon className="h-3 w-3" />
                    <span>{lang === 'fa' ? 'ادغام افقی' : 'Horizontal'}</span>
                  </button>
                  <button
                    type="button"
                    data-merge-action="vertical"
                    disabled={isMergingPages}
                    onClick={() =>
                      void mergePagesAsImage(highlightedIds, 'vertical', {
                        crossAxisMode: mergeMatchEdge ? 'match-edge' : 'keep-size',
                        replaceOriginals: !mergeKeepOriginals,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-white px-2 py-1 text-[10px] font-bold text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-500/40 dark:bg-slate-900 dark:text-sky-200 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <MergeVerticalIcon className="h-3 w-3" />
                    <span>{lang === 'fa' ? 'ادغام عمودی' : 'Vertical'}</span>
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-600 dark:text-slate-300">
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mergeMatchEdge}
                    onChange={(e) => setMergeMatchEdge(e.target.checked)}
                    className="h-3 w-3 accent-sky-600 cursor-pointer"
                  />
                  <span>{lang === 'fa' ? 'هم‌اندازه‌سازی لبه اتصال' : 'Match touching edge'}</span>
                </label>
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mergeKeepOriginals}
                    onChange={(e) => setMergeKeepOriginals(e.target.checked)}
                    className="h-3 w-3 accent-sky-600 cursor-pointer"
                  />
                  <span>{lang === 'fa' ? 'حفظ تصاویر اصلی' : 'Keep originals'}</span>
                </label>
              </div>
            </div>
          )}

          {/* Thumbnail Size Control */}
          <div data-thumbnail-zoom-controls className="flex items-center gap-1.5 border-b border-slate-200 bg-white/50 px-2.5 py-1 text-[10px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
            <button
              type="button"
              onClick={() => setSidebarThumbnailSizePx(sidebarThumbnailSizePx - 12)}
              disabled={sidebarThumbnailSizePx <= 72}
              aria-label={lang === 'fa' ? 'کوچک کردن تصاویر بندانگشتی' : 'Smaller thumbnails'}
              title={lang === 'fa' ? 'کوچک کردن تصاویر بندانگشتی' : 'Smaller thumbnails'}
              className="rounded border border-slate-200 bg-white p-0.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              <ZoomOut className="h-3 w-3" />
            </button>
            <input
              type="range"
              min={72}
              max={240}
              step={4}
              value={sidebarThumbnailSizePx}
              aria-label={lang === 'fa' ? 'اندازه تصاویر بندانگشتی' : 'Thumbnail size'}
              onChange={(e) => setSidebarThumbnailSizePx(Number(e.target.value))}
              className="min-w-0 flex-1 accent-sky-500 cursor-pointer"
            />
            <button
              type="button"
              onClick={() => setSidebarThumbnailSizePx(sidebarThumbnailSizePx + 12)}
              disabled={sidebarThumbnailSizePx >= 240}
              aria-label={lang === 'fa' ? 'بزرگ کردن تصاویر بندانگشتی' : 'Larger thumbnails'}
              title={lang === 'fa' ? 'بزرگ کردن تصاویر بندانگشتی' : 'Larger thumbnails'}
              className="rounded border border-slate-200 bg-white p-0.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              <ZoomIn className="h-3 w-3" />
            </button>
            <span className="w-9 text-end font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
              {sidebarThumbnailSizePx}px
            </span>
          </div>

          <div className="border-b border-slate-200 bg-slate-50 px-3 py-1 text-[10px] text-slate-500 dark:border-slate-800 dark:bg-transparent dark:text-slate-400" aria-live="polite">
            {dragIds.length ? (lang === 'fa' ? `در حال جابه‌جایی ${formatLocalizedNumber(dragIds.length,lang)} صفحه؛ روی نیمهٔ قبل/بعد یا روی بوکمارک مقصد رها کنید.` : `Moving ${dragIds.length} page(s); drop on a thumbnail half or onto a destination bookmark.`)
              : (lang === 'fa' ? 'برای جابه‌جایی بکشید؛ انتخاب چندتایی با Ctrl/Cmd یا Shift.' : 'Drag to reorder; use Ctrl/Cmd or Shift to select multiple pages.')}
          </div>

          {dragIds.length > 0 && bookmarks.length > 1 && (
            <div
              data-bookmark-drop-strip
              className="flex flex-wrap items-center gap-1 border-b border-sky-200 bg-sky-50/90 px-2.5 py-1.5 text-[10px] dark:border-sky-800/70 dark:bg-sky-950/50"
            >
              <span className="font-bold text-sky-800 dark:text-sky-200 shrink-0">
                {lang === 'fa' ? 'انتقال به بوکمارک:' : 'Move to bookmark:'}
              </span>
              {bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  data-quick-bookmark-drop={bm.id}
                  onDragOver={(e) => {
                    const ids = resolveDraggedIds(e);
                    if (!ids.length) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'move';
                    setDragOverBookmarkId(bm.id);
                  }}
                  onDragLeave={(e) => {
                    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
                    setDragOverBookmarkId((prev) => (prev === bm.id ? null : prev));
                  }}
                  onDrop={(e) => {
                    const ids = resolveDraggedIds(e);
                    if (!ids.length) return;
                    e.preventDefault();
                    e.stopPropagation();
                    movePagesToBookmark(ids, bm.id);
                    endDrag();
                  }}
                  className={`flex items-center gap-1 rounded-md border px-2 py-0.5 font-semibold transition ${
                    dragOverBookmarkId === bm.id
                      ? 'border-sky-500 bg-sky-600 text-white shadow-sm'
                      : 'border-sky-300 bg-white text-sky-800 dark:border-sky-700 dark:bg-slate-900 dark:text-sky-200'
                  }`}
                >
                  <Bookmark className="h-3 w-3 shrink-0" />
                  <span className="max-w-28 truncate">{bm.title}</span>
                </div>
              ))}
            </div>
          )}

          {/* Grouped File & Page Thumbnail List */}
          <div ref={listRef} data-thumbnail-list className="flex-1 overflow-y-auto p-2 space-y-2.5">
            {pageRuns.map(({ runKey, bookmark, doc, docsList, docIds, documentId, name, totalFileSize, items: docPages }) => {
              const isCollapsed = docsList.length > 0 ? docsList.every((d) => d.collapsed) : Boolean(doc?.collapsed);
              const headerTitle = bookmark?.title ?? doc?.batchGroupTitle ?? doc?.name ?? name;
              const isBatchImageGroup = Boolean((doc?.batchGroupId && docIds.length > 1) || (bookmark && docPages.length > 1));
              const groupInstanceKey = `${runKey}:${docPages[0].page.id}`;
              const isDropGroupTarget = Boolean(
                (bookmark && dragOverBookmarkId === bookmark.id) ||
                dragOverGroupKey === groupInstanceKey
              );
              const handleGroupDragOver = (e: React.DragEvent<HTMLElement>) => {
                const ids = resolveDraggedIds(e);
                if (!ids.length) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
                setDragOverGroupKey(groupInstanceKey);
                if (bookmark) setDragOverBookmarkId(bookmark.id);
              };
              const handleGroupDragLeave = (e: React.DragEvent<HTMLElement>) => {
                if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
                setDragOverGroupKey((prev) => (prev === groupInstanceKey ? null : prev));
                if (bookmark) setDragOverBookmarkId((prev) => (prev === bookmark.id ? null : prev));
              };
              const handleGroupDrop = (e: React.DragEvent<HTMLElement>) => {
                const ids = resolveDraggedIds(e);
                if (!ids.length) return;
                e.preventDefault();
                e.stopPropagation();
                movePagesToGroup(ids, {
                  bookmarkId: bookmark?.id,
                  targetPageId: docPages[0].page.id,
                });
                endDrag();
              };
              const lastGroupPage = docPages[docPages.length - 1]?.page;
              return (
                <div
                  key={groupInstanceKey}
                  data-document-group={bookmark ? bookmark.id : (doc?.batchGroupId ?? documentId)}
                  data-group-drop-active={isDropGroupTarget ? 'true' : undefined}
                  onDragOver={handleGroupDragOver}
                  onDragLeave={handleGroupDragLeave}
                  onDrop={handleGroupDrop}
                  className={`rounded-xl border bg-white shadow-xs overflow-hidden transition dark:bg-slate-950/60 ${
                    isDropGroupTarget
                      ? 'border-sky-500 ring-2 ring-sky-400/70'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {/* Collapsible Document / Group Header (also acts as Group Drop Target) */}
                  <div
                    data-group-drop-bookmark={bookmark?.id ?? groupInstanceKey}
                    onDragOver={handleGroupDragOver}
                    onDragLeave={handleGroupDragLeave}
                    onDrop={handleGroupDrop}
                    onContextMenu={
                      bookmark
                        ? (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setContextMenu(null);
                            setBookmarkContextMenu({
                              x: e.clientX,
                              y: e.clientY,
                              bookmarkId: bookmark.id,
                              source: 'pages-header',
                              headerKey: groupInstanceKey,
                            });
                          }
                        : undefined
                    }
                    className={`flex items-center justify-between px-2.5 py-2 border-b transition ${
                      isDropGroupTarget
                        ? 'border-sky-400 bg-sky-100/90 dark:border-sky-600 dark:bg-sky-900/50'
                        : 'border-slate-200 bg-slate-50 dark:border-slate-800/80 dark:bg-slate-900/90'
                    }`}
                  >
                    {bookmark &&
                    editingBookmark?.id === bookmark.id &&
                    editingBookmark.source === 'pages-header' &&
                    editingBookmark.headerKey === groupInstanceKey ? (
                      <div
                        className="flex min-w-0 flex-1 items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                        onContextMenu={(e) => e.stopPropagation()}
                      >
                        <Bookmark className="h-3 w-3 text-sky-600 dark:text-sky-400 shrink-0" />
                        <input
                          type="text"
                          data-bookmark-rename-input={bookmark.id}
                          autoFocus
                          value={bookmarkTitleDraft}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => setBookmarkTitleDraft(e.target.value.slice(0, 160))}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitBookmarkRename(bookmark.id);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelBookmarkRename();
                            }
                          }}
                          onBlur={() => commitBookmarkRename(bookmark.id)}
                          aria-label={lang === 'fa' ? 'تغییر نام بوکمارک' : 'Rename bookmark'}
                          className="min-w-0 flex-1 rounded-md border border-sky-500 bg-white px-1.5 py-0.5 text-xs font-bold text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          data-bookmark-rename-confirm={bookmark.id}
                          aria-label={lang === 'fa' ? 'ذخیره نام' : 'Save name'}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => commitBookmarkRename(bookmark.id)}
                          className="rounded p-0.5 text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/20 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          data-bookmark-rename-cancel={bookmark.id}
                          aria-label={lang === 'fa' ? 'لغو' : 'Cancel'}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={cancelBookmarkRename}
                          className="rounded p-0.5 text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => { if (doc) toggleDocumentCollapse(doc.id); }}
                        onDoubleClick={
                          bookmark
                            ? (e) => {
                                e.stopPropagation();
                                startBookmarkRename(bookmark, 'pages-header', groupInstanceKey);
                              }
                            : undefined
                        }
                        disabled={!doc}
                        className="flex items-center gap-1.5 text-start min-w-0 flex-1 cursor-pointer"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                        )}
                        {bookmark && (
                          <Bookmark className="h-3 w-3 text-sky-600 dark:text-sky-400 shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-bold text-slate-800 dark:text-slate-200">
                            {headerTitle}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                            <span>
                              {formatLocalizedNumber(docPages.length, lang)}{' '}
                              {isBatchImageGroup
                                ? (lang === 'fa' ? 'تصویر' : (docPages.length === 1 ? 'image' : 'images'))
                                : (lang === 'fa' ? 'صفحه' : (docPages.length === 1 ? 'page' : 'pages'))}
                            </span>
                            {(doc || totalFileSize > 0) && <><span>•</span><span>{formatBytes(doc && docIds.length === 1 ? doc.fileSize : totalFileSize)}</span></>}
                            {doc?.colorProfileInfo && (doc.colorProfileInfo.sourceColorSpace === 'CMYK' || doc.colorProfileInfo.hasEmbeddedIcc) && (
                              <>
                                <span>•</span>
                                <span
                                  className={`truncate max-w-36 font-medium ${
                                    doc.colorProfileInfo.sourceColorSpace === 'CMYK'
                                      ? 'text-fuchsia-700 dark:text-fuchsia-300'
                                      : 'text-sky-700 dark:text-sky-300'
                                  }`}
                                  title={doc.colorProfileInfo.iccProfileName || doc.colorProfileInfo.sourceColorSpace}
                                >
                                  {doc.colorProfileInfo.iccProfileName
                                    ? `${doc.colorProfileInfo.sourceColorSpace} · ${doc.colorProfileInfo.iccProfileName}`
                                    : doc.colorProfileInfo.sourceColorSpace}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </button>
                    )}

                    {lastGroupPage && (
                      <button
                        type="button"
                        data-group-duplicate-last
                        onClick={() => duplicatePages([lastGroupPage.id])}
                        title={lang === 'fa' ? 'تکثیر و افزودن به همین گروه' : 'Duplicate into this group'}
                        className="rounded-lg p-1 text-slate-500 hover:bg-emerald-50 hover:text-emerald-600 dark:text-slate-400 dark:hover:bg-emerald-500/20 dark:hover:text-emerald-400 cursor-pointer"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const groupPageIds = new Set(docPages.map((dp) => dp.page.id));
                        const sharedDocIds = new Set(
                          pages.filter((p) => !groupPageIds.has(p.id)).map((p) => p.documentId)
                        );
                        const unsharedDocIds = docIds.filter((id) => !sharedDocIds.has(id));
                        if (unsharedDocIds.length === docIds.length) {
                          if (docIds.length > 1) removeDocuments(docIds);
                          else removeDocument(documentId);
                        } else {
                          deletePages(docPages.map((dp) => dp.page.id));
                          if (unsharedDocIds.length > 0) {
                            removeDocuments(unsharedDocIds);
                          }
                        }
                      }}
                      title={lang === 'fa' ? 'حذف این فایل از پروژه' : 'Remove file'}
                      className="rounded-lg p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-500/20 dark:hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Thumbnails inside Document Group (windowed for large batches so Studio stays snappy) */}
                  {!isCollapsed && (() => {
                    const isPaginated = docPages.length > SIDEBAR_GROUP_PAGE_WINDOW;
                    const maxWindowStart = isPaginated
                      ? Math.floor((docPages.length - 1) / SIDEBAR_GROUP_PAGE_WINDOW) * SIDEBAR_GROUP_PAGE_WINDOW
                      : 0;
                    const rawStart = groupWindowStarts[groupInstanceKey] ?? 0;
                    const windowStart = isPaginated
                      ? Math.min(maxWindowStart, Math.max(0, Math.floor(rawStart / SIDEBAR_GROUP_PAGE_WINDOW) * SIDEBAR_GROUP_PAGE_WINDOW))
                      : 0;
                    const visibleDocPages = isPaginated
                      ? docPages.slice(windowStart, windowStart + SIDEBAR_GROUP_PAGE_WINDOW)
                      : docPages;
                    const rangeFrom = windowStart + 1;
                    const rangeTo = Math.min(docPages.length, windowStart + SIDEBAR_GROUP_PAGE_WINDOW);
                    const jumpToGroupPage = (rawInput: string) => {
                      const parsed = Number.parseInt(rawInput, 10);
                      if (!Number.isFinite(parsed)) return;
                      const clampedIdx = Math.max(0, Math.min(docPages.length - 1, parsed - 1));
                      const targetStart = Math.floor(clampedIdx / SIDEBAR_GROUP_PAGE_WINDOW) * SIDEBAR_GROUP_PAGE_WINDOW;
                      setGroupWindowStarts((prev) => ({ ...prev, [groupInstanceKey]: targetStart }));
                      const target = docPages[clampedIdx];
                      if (target) {
                        highlightPage(target.page.id, false, false);
                        requestPreviewPage(target.page.id);
                      }
                    };
                    return (
                      <>
                        {isPaginated && (
                          <div
                            data-sidebar-group-pagination={groupInstanceKey}
                            className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-200 bg-sky-50/70 px-2 py-1.5 text-[10px] text-slate-700 dark:border-slate-800 dark:bg-sky-950/30 dark:text-slate-200"
                          >
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                data-sidebar-page-prev
                                disabled={windowStart <= 0}
                                onClick={() =>
                                  setGroupWindowStarts((prev) => ({
                                    ...prev,
                                    [groupInstanceKey]: Math.max(0, windowStart - SIDEBAR_GROUP_PAGE_WINDOW),
                                  }))
                                }
                                title={lang === 'fa' ? 'بخش قبلی صفحات' : 'Previous page batch'}
                                className="rounded border border-slate-300 bg-white p-0.5 text-slate-700 hover:bg-slate-100 disabled:opacity-35 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
                              >
                                {lang === 'fa' ? <ChevronRight className="h-3 w-3" /> : <ChevronLeft className="h-3 w-3" />}
                              </button>
                              <span dir="ltr" className="font-bold tabular-nums px-0.5">
                                {formatLocalizedNumber(rangeFrom, lang)}–{formatLocalizedNumber(rangeTo, lang)} / {formatLocalizedNumber(docPages.length, lang)}
                              </span>
                              <button
                                type="button"
                                data-sidebar-page-next
                                disabled={windowStart >= maxWindowStart}
                                onClick={() =>
                                  setGroupWindowStarts((prev) => ({
                                    ...prev,
                                    [groupInstanceKey]: Math.min(maxWindowStart, windowStart + SIDEBAR_GROUP_PAGE_WINDOW),
                                  }))
                                }
                                title={lang === 'fa' ? 'بخش بعدی صفحات' : 'Next page batch'}
                                className="rounded border border-slate-300 bg-white p-0.5 text-slate-700 hover:bg-slate-100 disabled:opacity-35 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
                              >
                                {lang === 'fa' ? <ChevronLeft className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                              </button>
                            </div>
                            <form
                              className="flex items-center gap-1"
                              onSubmit={(e) => {
                                e.preventDefault();
                                jumpToGroupPage(groupJumpDrafts[groupInstanceKey] ?? '');
                              }}
                            >
                              <input
                                type="number"
                                min={1}
                                max={docPages.length}
                                data-sidebar-page-jump
                                aria-label={lang === 'fa' ? 'پرش به شماره صفحه' : 'Jump to page number'}
                                placeholder={lang === 'fa' ? 'شماره...' : 'Page #'}
                                value={groupJumpDrafts[groupInstanceKey] ?? ''}
                                onChange={(e) =>
                                  setGroupJumpDrafts((prev) => ({ ...prev, [groupInstanceKey]: e.target.value }))
                                }
                                className="w-14 rounded border border-slate-300 bg-white px-1 py-0.5 text-[10px] text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                              />
                              <button
                                type="submit"
                                data-sidebar-page-jump-btn
                                className="rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-sky-500 cursor-pointer"
                              >
                                {lang === 'fa' ? 'برو' : 'Go'}
                              </button>
                            </form>
                          </div>
                        )}
                        <div
                          className="grid gap-2 p-2"
                          style={{
                            gridTemplateColumns: `repeat(auto-fill, minmax(${Math.max(88, sidebarThumbnailSizePx + 14)}px, 1fr))`,
                          }}
                        >
                          {visibleDocPages.map(({ page, globalIdx }) => {
                            const placement = sidebarReveal?.pageId === page.id && sidebarReveal.occurrenceKey
                              ? placements.byOccurrence.get(sidebarReveal.occurrenceKey) ?? placements.byPage.get(page.id)
                              : placements.byPage.get(page.id);
                        return (
                          <div
                            key={page.id}
                            ref={element => { if (element) thumbnailRefs.current.set(page.id, element); else thumbnailRefs.current.delete(page.id); }}
                            data-page-id={page.id}
                            aria-selected={page.isHighlighted}
                            aria-label={`${lang === 'fa' ? 'صفحه' : 'Page'} ${globalIdx + 1}`}
                            draggable
                            data-dragging={draggingSet.has(page.id) ? 'true' : undefined}
                            onDragStart={e => {
                              if (e.target instanceof Element && e.target.closest('button')) { e.preventDefault(); return; }
                              const current = useAppStore.getState().pages;
                              const source = current.find(item => item.id === page.id);
                              if (!source) { e.preventDefault(); return; }
                              const ids = source.isHighlighted ? current.filter(item => item.isHighlighted).map(item => item.id) : [page.id];
                              dragIdsRef.current = {ids,set:new Set(ids)}; setDragIds(ids); clearDropTarget();
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', 'PrintStudio pages');
                              try {
                                e.dataTransfer.setData('application/x-printstudio-pages', JSON.stringify(ids));
                              } catch {
                                // Ignore minimal mock DataTransfer objects in tests
                              }
                            }}
                            onDragOver={e => {
                              if (!dragIdsRef.current) return;
                              if (dragIdsRef.current.set.has(page.id)) { clearDropTarget(); return; }
                              e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move';
                              const position = dropPosition(e);
                              if (dropElementRef.current !== e.currentTarget) clearDropTarget();
                              dropElementRef.current = e.currentTarget;
                              e.currentTarget.dataset.dropPosition = position;
                              e.currentTarget.dataset.dropEdge = (position === 'before') === (lang !== 'fa') ? 'left' : 'right';
                            }}
                            onDragLeave={e => {
                              if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
                              if (dropElementRef.current === e.currentTarget) clearDropTarget();
                            }}
                            onDrop={e => {
                              if (!dragIdsRef.current) return;
                              e.preventDefault(); e.stopPropagation();
                              reorderPages(dragIdsRef.current.ids, page.id, dropPosition(e));
                              endDrag();
                            }}
                            onDragEnd={endDrag}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (suppressClickRef.current) { suppressClickRef.current = false; return; }
                              highlightPage(page.id, e.ctrlKey || e.metaKey, e.shiftKey);
                              requestPreviewPage(page.id);
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              if (!page.isHighlighted) highlightPage(page.id, false, false);
                              setBookmarkContextMenu(null);
                              setContextMenu({
                                x: e.clientX,
                                y: e.clientY,
                                pageId: page.id,
                              });
                            }}
                            className={`group relative flex flex-col select-none rounded-xl border p-1.5 transition cursor-pointer ${
                              page.isHighlighted
                                ? 'border-sky-500 bg-sky-50 ring-1 ring-sky-500/40 dark:bg-sky-500/10'
                                : 'border-slate-200 bg-slate-50/70 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/70 dark:hover:border-slate-700'
                            } ${draggingSet.has(page.id) ? 'opacity-50' : !page.selectedForPrint ? 'opacity-45' : ''}`}
                          >
                            {dragIds.length > 1 && draggingSet.has(page.id) && (
                              <span
                                data-drag-group-badge
                                dir="ltr"
                                className="pointer-events-none absolute -top-1.5 -end-1.5 z-10 rounded-full bg-sky-600 px-1.5 py-0.5 text-[9px] font-bold text-white shadow tabular-nums"
                              >
                                ×{dragIds.length}
                              </span>
                            )}
                            {/* Top Row: Checkbox + Global Page Index */}
                            <div className="mb-1 flex items-center justify-between">
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={page.selectedForPrint}
                                aria-label={`${lang === 'fa' ? 'انتخاب برای چاپ صفحه' : 'Include in print, page'} ${formatLocalizedNumber(globalIdx + 1, lang)}`}
                                title={lang === 'fa' ? 'تغییر وضعیت چاپ این صفحه و صفحات انتخاب‌شده' : 'Set print selection for this page and highlighted pages'}
                                draggable={false}
                                onDragStart={e => { e.preventDefault(); e.stopPropagation(); }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  togglePageSelectedForPrint(page.id);
                                }}
                                className="flex items-center gap-1 text-[11px] font-bold text-slate-800 dark:text-slate-200 cursor-pointer"
                              >
                                {page.selectedForPrint ? (
                                  <CheckSquare className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                                ) : (
                                  <Square className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                                )}
                                <span>#{formatLocalizedNumber(globalIdx + 1, lang)}</span>
                              </button>

                              <div className="flex items-center gap-1">
                                {page.colorProfileInfo?.sourceColorSpace === 'CMYK' && (
                                  <span
                                    data-color-profile-badge="CMYK"
                                    title={
                                      page.colorProfileInfo.iccProfileName
                                        ? `CMYK · ${page.colorProfileInfo.iccProfileName}`
                                        : lang === 'fa'
                                          ? 'CMYK کالیبره‌شده (FOGRA39)'
                                          : 'Calibrated CMYK (FOGRA39)'
                                    }
                                    className="rounded bg-fuchsia-100 px-1 text-[8.5px] font-bold text-fuchsia-800 dark:bg-fuchsia-500/20 dark:text-fuchsia-300"
                                  >
                                    CMYK
                                  </span>
                                )}
                                {page.colorProfileInfo &&
                                  page.colorProfileInfo.sourceColorSpace !== 'CMYK' &&
                                  page.colorProfileInfo.hasEmbeddedIcc &&
                                  page.colorProfileInfo.convertedToSrgb && (
                                    <span
                                      data-color-profile-badge="ICC"
                                      title={page.colorProfileInfo.iccProfileName || 'ICC'}
                                      className="rounded bg-sky-100 px-1 text-[8.5px] font-bold text-sky-800 dark:bg-sky-500/20 dark:text-sky-300"
                                    >
                                      ICC
                                    </span>
                                  )}
                                {page.rotation !== 0 && (
                                  <span className="rounded bg-amber-100 px-1 text-[9px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                    {page.rotation}°
                                  </span>
                                )}
                                {page.overrides?.invert && (
                                  <span className="rounded bg-fuchsia-100 px-1 text-[9px] font-bold text-fuchsia-700 dark:bg-fuchsia-500/25 dark:text-fuchsia-300">
                                    INV
                                  </span>
                                )}
                                <span
                                  className={`h-2 w-2 rounded-full ${
                                    page.colorProfile === 'color'
                                      ? 'bg-sky-500 dark:bg-sky-400'
                                      : page.colorProfile === 'grayscale'
                                        ? 'bg-slate-400'
                                        : 'bg-slate-700'
                                  }`}
                                  title={
                                    page.colorProfileInfo?.iccProfileName
                                      ? `${page.colorProfileInfo.sourceColorSpace} · ${page.colorProfileInfo.iccProfileName}`
                                      : page.colorProfile
                                  }
                                />
                              </div>
                            </div>

                            {/* Thumbnail mirrors the actual cell placement, crop, rotation, effects, eraser, overlays and watermarks. */}
                            {placement && (
                              <PageThumbnail
                                page={page}
                                cell={placement.cell}
                                sheetWidth={placement.width}
                                sheetHeight={placement.height}
                                effects={effects}
                                sizePx={sidebarThumbnailSizePx}
                                sheet={placement.sheet}
                                totalSheets={placement.totalSheets}
                                pages={pages}
                                pageIndices={pageIndices}
                                layout={layout}
                                watermark={watermark}
                                pageNumbering={pageNumbering}
                                userName={settings.userName}
                              />
                            )}

                            {/* Bottom Info */}
                            <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                              <span>
                                {Math.round(page.widthMm)}×{Math.round(page.heightMm)}
                              </span>
                              <span>
                                {page.isBlankPage
                                  ? lang === 'fa'
                                    ? 'خالی'
                                    : 'Blank'
                                  : `p.${page.sourcePageNumber}`}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                        </div>
                      </>
                    );
                  })()}
                </div>
              );
            })}
          </div>
      </div>

      {/* Bookmarks Tab (C2): supports clicking to focus AND drag-drop thumbnail transfer */}
      <div
        data-bookmarks-panel
        className={sidebarTab === 'bookmarks' ? 'flex-1 overflow-y-auto p-3 space-y-1.5' : 'hidden'}
      >
        {bookmarks.length > 1 && (
          <div className="mb-1 rounded-lg bg-slate-200/70 px-2.5 py-1 text-[10px] text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
            {lang === 'fa'
              ? 'تامبنیل‌ها را می‌توانید روی هر بوکمارک بکشید و رها کنید تا منتقل شوند.'
              : 'Drag & drop thumbnails onto any bookmark below to transfer them.'}
          </div>
        )}
        {bookmarks.map((bm) => {
          const isDropHot = dragOverBookmarkId === bm.id;
          const isEditing =
            editingBookmark?.id === bm.id && editingBookmark.source === 'bookmarks-tab';
          if (isEditing) {
            return (
              <div
                key={bm.id}
                data-bookmark-id={bm.id}
                data-bookmark-editing="true"
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.stopPropagation()}
                className="flex w-full items-center gap-1.5 rounded-xl border border-sky-500 bg-sky-50/70 px-2.5 py-1.5 text-xs dark:bg-sky-950/40"
              >
                <Bookmark className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                <input
                  type="text"
                  data-bookmark-rename-input={bm.id}
                  autoFocus
                  value={bookmarkTitleDraft}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setBookmarkTitleDraft(e.target.value.slice(0, 160))}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitBookmarkRename(bm.id);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      cancelBookmarkRename();
                    }
                  }}
                  onBlur={() => commitBookmarkRename(bm.id)}
                  aria-label={lang === 'fa' ? 'تغییر نام بوکمارک' : 'Rename bookmark'}
                  className="min-w-0 flex-1 rounded-md border border-sky-400 bg-white px-2 py-1 text-xs font-semibold text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  data-bookmark-rename-confirm={bm.id}
                  aria-label={lang === 'fa' ? 'ذخیره نام' : 'Save name'}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => commitBookmarkRename(bm.id)}
                  className="rounded-md p-1 text-emerald-600 hover:bg-emerald-100 dark:text-emerald-400 dark:hover:bg-emerald-500/20 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  data-bookmark-rename-cancel={bm.id}
                  aria-label={lang === 'fa' ? 'لغو' : 'Cancel'}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={cancelBookmarkRename}
                  className="rounded-md p-1 text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          }
          return (
            <button
              key={bm.id}
              type="button"
              data-bookmark-id={bm.id}
              data-bookmark-drop-active={isDropHot ? 'true' : undefined}
              onDragOver={(e) => {
                const ids = resolveDraggedIds(e);
                if (!ids.length) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
                setDragOverBookmarkId(bm.id);
              }}
              onDragLeave={(e) => {
                if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
                setDragOverBookmarkId((prev) => (prev === bm.id ? null : prev));
              }}
              onDrop={(e) => {
                const ids = resolveDraggedIds(e);
                if (!ids.length) return;
                e.preventDefault();
                e.stopPropagation();
                movePagesToBookmark(ids, bm.id);
                endDrag();
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setContextMenu(null);
                setBookmarkContextMenu({
                  x: e.clientX,
                  y: e.clientY,
                  bookmarkId: bm.id,
                  source: 'bookmarks-tab',
                });
              }}
              onDoubleClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                startBookmarkRename(bm, 'bookmarks-tab');
              }}
              onClick={() => {
                if (bm.targetPageId) {
                  highlightPage(bm.targetPageId);
                  setSidebarTab('pages');
                }
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-start text-xs transition cursor-pointer ${
                isDropHot
                  ? 'border-sky-500 bg-sky-50 text-sky-900 ring-2 ring-sky-400/70 dark:border-sky-400 dark:bg-sky-950/60 dark:text-sky-100'
                  : 'border-slate-200 bg-white text-slate-800 hover:border-sky-400 hover:bg-sky-50/50 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-200 dark:hover:border-sky-500/40 dark:hover:bg-slate-800/60'
              }`}
            >
              <div className="flex items-center gap-2 truncate">
                <Bookmark className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                <span className="truncate font-semibold">{bm.title}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {(bm.itemCount ?? 0) > 0 && (
                  <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800 dark:bg-sky-900/50 dark:text-sky-300 tabular-nums">
                    {lang === 'fa'
                      ? `${formatLocalizedNumber(bm.itemCount!, lang)} تصویر`
                      : `${bm.itemCount} images`}
                  </span>
                )}
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-400 tabular-nums">
                  #{formatLocalizedNumber(bm.pageIndex + 1, lang)}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Right-Click Context Menu for Page Operations (A4).
          Every action here works on the whole selection, not on the thumbnail that happened to be
          under the cursor — inverting, rotating, duplicating or deleting six picked pages is one
          right-click. The scope line at the top says how far the action reaches. */}
      {contextMenu && (
        <div
          data-page-context-menu
          style={{
            top: Math.max(8, Math.min(window.innerHeight - 375, contextMenu.y)),
            left: Math.max(8, Math.min(window.innerWidth - 232, contextMenu.x)),
            maxHeight: 'calc(100vh - 16px)',
          }}
          className="fixed z-50 w-56 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 text-xs text-slate-800 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <div
            data-context-menu-scope
            className="px-2.5 pb-1.5 pt-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300"
          >
            {scopeNote}
          </div>
          <button
            type="button"
            data-context-action="invert-print-selection"
            onClick={() => { invertPagesPrintSelection(contextTargets); setContextMenu(null); }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <CheckSquare className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <span>
              {lang === 'fa'
                ? `معکوس کردن وضعیت چاپ (${contextLabel})`
                : `Invert print selection (${contextLabel})`}
            </span>
          </button>
          <button
            type="button"
            data-context-action="invert-print-all"
            onClick={() => { invertAllPrintSelection(); setContextMenu(null); }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <CheckSquare className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <span>{lang === 'fa' ? 'معکوس کردن وضعیت چاپ همهٔ صفحات' : 'Invert print selection of all pages'}</span>
          </button>
          <button
            type="button"
            data-context-action="rotate"
            onClick={() => {
              rotatePages(contextTargets, 90);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RotateCw className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            <span>
              {lang === 'fa' ? `چرخش ۹۰° راست (ساعتگرد) (${contextLabel})` : `Rotate 90° CW (${contextLabel})`}
            </span>
          </button>
          <button
            type="button"
            data-context-action="rotate-ccw"
            onClick={() => {
              rotatePages(contextTargets, 270);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            <span>
              {lang === 'fa' ? `چرخش ۹۰° چپ (پادساعتگرد) (${contextLabel})` : `Rotate 90° CCW (${contextLabel})`}
            </span>
          </button>
          <button
            type="button"
            data-context-action="rotate-180"
            onClick={() => {
              rotatePages(contextTargets, 180);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RotateCw className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            <span>
              {lang === 'fa' ? `چرخش ۱۸۰° (${contextLabel})` : `Rotate 180° (${contextLabel})`}
            </span>
          </button>
          <button
            type="button"
            data-context-action="duplicate"
            onClick={() => {
              duplicatePages(contextTargets);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>
              {lang === 'fa' ? `تکثیر صفحات (${contextLabel})` : `Duplicate (${contextLabel})`}
            </span>
          </button>
          <button
            type="button"
            data-context-action="make-array"
            onClick={() => {
              makePagesArray(contextTargets, 4);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Layers className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
            <span>
              {lang === 'fa'
                ? `تکرار آرایه‌ای ۴تایی (${contextLabel})`
                : `Make an Array ×4 (${contextLabel})`}
            </span>
          </button>
          <button
            type="button"
            data-context-action="insert-blank"
            onClick={() => {
              insertBlankPagesAfter(contextTargets);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <FilePlus className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>
              {lang === 'fa'
                ? `درج صفحه خالی بعد از هر صفحه (${contextLabel})`
                : `Insert a blank page after each (${contextLabel})`}
            </span>
          </button>
          <button
            type="button"
            data-context-action="invert-colour"
            onClick={() => {
              togglePagesInvertOverride(contextTargets);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Contrast className="h-3.5 w-3.5 text-fuchsia-600 dark:text-fuchsia-400" />
            <span>
              {invertArmed
                ? lang === 'fa'
                  ? `لغو معکوس رنگ صفحات (${contextLabel})`
                  : `Undo the inverted colour (${contextLabel})`
                : lang === 'fa'
                  ? `معکوس رنگ صفحات (${contextLabel})`
                  : `Invert colour (${contextLabel})`}
            </span>
          </button>
          <button
            type="button"
            data-context-action="extract-pdf"
            onClick={() => {
              void exportMergedOrImposedPdf(true);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Scissors className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            <span>
              {lang === 'fa' ? 'استخراج صفحات انتخابی به PDF' : 'Extract the selection to PDF'}
            </span>
          </button>
          {contextTargets.length >= 2 && (
            <>
              <div className="my-1 h-px bg-slate-200 dark:bg-slate-800" />
              <button
                type="button"
                data-context-action="merge-horizontal"
                disabled={isMergingPages}
                onClick={() => {
                  const targets = [...contextTargets];
                  setContextMenu(null);
                  void mergePagesAsImage(targets, 'horizontal', {
                    crossAxisMode: mergeMatchEdge ? 'match-edge' : 'keep-size',
                    replaceOriginals: !mergeKeepOriginals,
                  });
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-slate-800 cursor-pointer"
              >
                <MergeHorizontalIcon className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                <span>
                  {lang === 'fa'
                    ? `ادغام افقی کنار هم (${contextLabel})`
                    : `Merge horizontally (${contextLabel})`}
                </span>
              </button>
              <button
                type="button"
                data-context-action="merge-vertical"
                disabled={isMergingPages}
                onClick={() => {
                  const targets = [...contextTargets];
                  setContextMenu(null);
                  void mergePagesAsImage(targets, 'vertical', {
                    crossAxisMode: mergeMatchEdge ? 'match-edge' : 'keep-size',
                    replaceOriginals: !mergeKeepOriginals,
                  });
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-slate-800 cursor-pointer"
              >
                <MergeVerticalIcon className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                <span>
                  {lang === 'fa'
                    ? `ادغام عمودی زیر هم (${contextLabel})`
                    : `Merge vertically (${contextLabel})`}
                </span>
              </button>
            </>
          )}
          {bookmarks.length > 1 && (
            <>
              <div className="my-1 h-px bg-slate-200 dark:bg-slate-800" />
              <div className="px-2.5 py-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                {lang === 'fa' ? `انتقال به بوکمارک (${contextLabel})` : `Move to bookmark (${contextLabel})`}
              </div>
              {bookmarks.map((bm) => (
                <button
                  key={bm.id}
                  type="button"
                  data-context-move-bookmark={bm.id}
                  onClick={() => {
                    movePagesToBookmark(contextTargets, bm.id);
                    setContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1 text-slate-700 hover:bg-sky-50 hover:text-sky-800 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Bookmark className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span className="truncate">{bm.title}</span>
                </button>
              ))}
            </>
          )}
          <div className="my-1 h-px bg-slate-200 dark:bg-slate-800" />
          <button
            type="button"
            data-context-action="delete"
            onClick={() => {
              deletePages(contextTargets);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/15 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>
              {lang === 'fa' ? `حذف صفحات انتخابی (${contextLabel})` : `Delete the selection (${contextLabel})`}
            </span>
          </button>
          <div className="my-1 h-px bg-slate-200 dark:bg-slate-800" />
          <button
            type="button"
            data-context-action="page-setup"
            onClick={() => {
              setContextMenu(null);
              openPageSetup('margins');
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sky-700 hover:bg-slate-100 dark:text-sky-300 dark:hover:bg-slate-800 cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{lang === 'fa' ? 'تنظیمات صفحه...' : 'Page Setup...'}</span>
          </button>
        </div>
      )}

      {/* Right-Click Context Menu for Bookmark Operations */}
      {bookmarkContextMenu && (() => {
        const targetBm = bookmarks.find((bm) => bm.id === bookmarkContextMenu.bookmarkId);
        if (!targetBm) return null;
        return (
          <div
            data-bookmark-context-menu
            onClick={(e) => e.stopPropagation()}
            style={{
              top: Math.max(8, Math.min(window.innerHeight - 130, bookmarkContextMenu.y)),
              left: Math.max(8, Math.min(window.innerWidth - 228, bookmarkContextMenu.x)),
            }}
            className="fixed z-50 w-52 rounded-xl border border-slate-200 bg-white p-1.5 text-xs text-slate-800 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <div className="truncate px-2.5 pb-1.5 pt-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
              {targetBm.title}
            </div>
            <button
              type="button"
              data-bookmark-context-action="rename"
              onClick={() =>
                startBookmarkRename(
                  targetBm,
                  bookmarkContextMenu.source,
                  bookmarkContextMenu.headerKey
                )
              }
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-sky-50 hover:text-sky-800 dark:hover:bg-slate-800 dark:hover:text-sky-200 cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              <span>{lang === 'fa' ? 'ویرایش / تغییر نام' : 'Edit / Rename'}</span>
            </button>
            <button
              type="button"
              data-bookmark-context-action="goto"
              onClick={() => {
                setBookmarkContextMenu(null);
                if (targetBm.targetPageId) {
                  highlightPage(targetBm.targetPageId);
                  setSidebarTab('pages');
                }
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Bookmark className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
              <span>{lang === 'fa' ? 'رفتن به صفحه شروع' : 'Go to start page'}</span>
            </button>
          </div>
        );
      })()}
    </aside>
  );
};
