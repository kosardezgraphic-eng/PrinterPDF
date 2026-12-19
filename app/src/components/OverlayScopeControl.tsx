import React from 'react';
import type { ComputedSheetSide, OverlayScope, OverlayTarget, PageItem, PageOverlay } from '@shared/models';
import { formatCoverageSelection } from '../engine/coverageSelection';

export interface OverlayScopeControlProps {
  item: Pick<PageOverlay, 'kind' | 'target' | 'targetScope' | 'targetPageIds' | 'targetSheetIndex' | 'targetSheetIndices'> & {
    coverageMode?: 'all' | 'selected';
    coveragePageIds?: string[];
    coverageSheetIndices?: number[];
    targetDocumentIds?: string[];
  };
  pages: PageItem[];
  sheets: ComputedSheetSide[];
  activePage: PageItem | undefined;
  activeSheet: ComputedSheetSide | undefined;
  fa: boolean;
  onQuickScope: (scope: 'current' | 'selected' | 'all') => void;
  /** Optional override for the "current" button label to match panel copy/tests. */
  currentButtonLabel?: string;
}

function getHighlightedPageIds(pages: PageItem[]): string[] {
  return pages.filter((p) => p.isHighlighted).map((p) => p.id);
}

function getHighlightedSheetIndices(sheets: ComputedSheetSide[], pages: PageItem[]): number[] {
  const highlightedIds = new Set(getHighlightedPageIds(pages));
  if (highlightedIds.size === 0) return [];
  return sheets
    .filter((s) => s.cells.some((c) => c.page && highlightedIds.has(c.page.id)))
    .map((s) => s.sideIndex);
}

function formatNumberList(numbers: number[]): string {
  return formatCoverageSelection(numbers);
}

function describeEffectiveScope(props: OverlayScopeControlProps): string {
  const { item, pages, sheets, fa } = props;
  const isSheet = item.target === 'sheet';
  const totalCount = isSheet ? sheets.length : pages.length;

  // Text overlays can have an additive coverage mode (`Apply to all` / `Apply to chosen`)
  if (item.kind === 'text' && item.coverageMode === 'all') {
    return isSheet
      ? fa
        ? `همه ${totalCount} برگه خروجی`
        : `All ${totalCount} output sheets`
      : fa
        ? `همه ${totalCount} صفحه`
        : `All ${totalCount} pages`;
  }

  const pageNumbersForIds = (ids: string[]) => {
    const idSet = new Set(ids);
    return pages.flatMap((p, idx) => (idSet.has(p.id) ? [idx + 1] : []));
  };

  if (item.kind === 'text' && item.coverageMode === 'selected') {
    const extraNums = isSheet
      ? item.coverageSheetIndices ?? []
      : pageNumbersForIds(item.coveragePageIds ?? []);
    const baseNums: number[] = [];
    if (item.targetScope === 'current') {
      if (isSheet && item.targetSheetIndex) baseNums.push(item.targetSheetIndex);
      else if (!isSheet) baseNums.push(...pageNumbersForIds(item.targetPageIds));
    } else if (item.targetScope === 'selected') {
      if (isSheet && item.targetSheetIndices) baseNums.push(...item.targetSheetIndices);
      else baseNums.push(...pageNumbersForIds(item.targetPageIds));
    }
    const merged = Array.from(new Set([...baseNums, ...extraNums])).sort((a, b) => a - b);
    if (item.targetScope === 'all') {
      return isSheet
        ? fa
          ? `همه ${totalCount} برگه خروجی`
          : `All ${totalCount} output sheets`
        : fa
          ? `همه ${totalCount} صفحه`
          : `All ${totalCount} pages`;
    }
    if (merged.length > 0 && item.targetScope !== 'odd' && item.targetScope !== 'even' && item.targetScope !== 'first' && item.targetScope !== 'last' && item.targetScope !== 'document' && item.targetScope !== 'selected-documents') {
      const list = formatNumberList(merged);
      return isSheet
        ? fa
          ? `${merged.length} برگه (${list})`
          : `${merged.length} sheet${merged.length === 1 ? '' : 's'} (${list})`
        : fa
          ? `${merged.length} صفحه (${list})`
          : `${merged.length} page${merged.length === 1 ? '' : 's'} (${list})`;
    }
  }

  switch (item.targetScope) {
    case 'all':
      return isSheet
        ? fa
          ? `همه ${totalCount} برگه خروجی`
          : `All ${totalCount} output sheets`
        : fa
          ? `همه ${totalCount} صفحه`
          : `All ${totalCount} pages`;
    case 'current': {
      if (isSheet) {
        const n = item.targetSheetIndex || 1;
        return fa ? `فقط برگه ${n}` : `Sheet ${n} only`;
      }
      const nums = pageNumbersForIds(item.targetPageIds);
      if (nums.length === 0) return fa ? 'هیچ صفحه‌ای انتخاب نشده' : 'No page matched';
      const list = formatNumberList(nums);
      return nums.length === 1
        ? fa
          ? `فقط صفحه ${list}`
          : `Page ${list} only`
        : fa
          ? `${nums.length} صفحه (${list})`
          : `${nums.length} pages (${list})`;
    }
    case 'selected': {
      const nums = isSheet
        ? item.targetSheetIndices ??
          sheets
            .filter((s) => s.cells.some((c) => c.page && item.targetPageIds.includes(c.page.id)))
            .map((s) => s.sideIndex)
        : pageNumbersForIds(item.targetPageIds);
      if (nums.length === 0) {
        return isSheet
          ? fa
            ? 'هیچ برگه‌ای انتخاب نشده'
            : 'No sheets selected'
          : fa
            ? 'هیچ صفحه‌ای انتخاب نشده'
            : 'No pages selected';
      }
      const list = formatNumberList(nums);
      return isSheet
        ? fa
          ? `${nums.length} برگه انتخاب‌شده (${list})`
          : `${nums.length} selected sheet${nums.length === 1 ? '' : 's'} (${list})`
        : fa
          ? `${nums.length} صفحه انتخاب‌شده (${list})`
          : `${nums.length} selected page${nums.length === 1 ? '' : 's'} (${list})`;
    }
    case 'odd':
      return isSheet ? (fa ? 'برگه‌های فرد' : 'Odd sheets') : fa ? 'صفحات فرد' : 'Odd pages';
    case 'even':
      return isSheet ? (fa ? 'برگه‌های زوج' : 'Even sheets') : fa ? 'صفحات زوج' : 'Even pages';
    case 'first':
      return isSheet ? (fa ? 'فقط برگه اول' : 'First sheet only') : fa ? 'فقط صفحه اول' : 'First page only';
    case 'last':
      return isSheet ? (fa ? 'فقط برگه آخر' : 'Last sheet only') : fa ? 'فقط صفحه آخر' : 'Last page only';
    case 'document':
      return fa ? 'صفحات سند فعال' : 'Active document pages';
    case 'selected-documents':
      return fa ? 'سندهای صفحات انتخاب‌شده' : 'Selected documents';
  }
}

export function getOverlaySelectedTargets(
  scope: OverlayScope,
  target: OverlayTarget,
  pages: PageItem[],
  sheets: ComputedSheetSide[],
  activePage: PageItem | undefined,
  activeSheet: ComputedSheetSide | undefined
): {
  targetPageIds: string[];
  targetSheetIndex: number;
  targetSheetIndices?: number[];
} {
  const sideIndex = activeSheet?.sideIndex ?? 1;
  if (scope === 'current') {
    return {
      targetPageIds: activePage ? [activePage.id] : [],
      targetSheetIndex: sideIndex,
      targetSheetIndices: undefined,
    };
  }
  if (scope === 'selected') {
    const highlightedPageIds = getHighlightedPageIds(pages);
    const highlightedSheetIndices = getHighlightedSheetIndices(sheets, pages);
    return {
      targetPageIds: highlightedPageIds,
      targetSheetIndex: sideIndex,
      ...(target === 'sheet' ? { targetSheetIndices: highlightedSheetIndices } : { targetSheetIndices: undefined }),
    };
  }
  return {
    targetPageIds: [],
    targetSheetIndex: sideIndex,
    targetSheetIndices: undefined,
  };
}

export function OverlayScopeControl(props: OverlayScopeControlProps) {
  const { item, pages, sheets, activePage, activeSheet, fa, onQuickScope, currentButtonLabel } = props;
  const isSheet = item.target === 'sheet';
  const highlightedIds = getHighlightedPageIds(pages);
  const highlightedSheetIds = getHighlightedSheetIndices(sheets, pages);
  const selectedCount = isSheet ? highlightedSheetIds.length : highlightedIds.length;
  const summary = describeEffectiveScope(props);

  const isAllActive = item.targetScope === 'all' || (item.kind === 'text' && item.coverageMode === 'all');
  const isCurrentActive = !isAllActive && item.targetScope === 'current' && !(item.kind === 'text' && item.coverageMode === 'selected');
  const isSelectedActive = !isAllActive && item.targetScope === 'selected';

  const currentLabel =
    currentButtonLabel ??
    (isSheet ? (fa ? 'فقط این برگه' : 'Only this sheet') : fa ? 'فقط این صفحه' : 'Only this page');
  const selectedLabel = isSheet
    ? fa
      ? `برگه‌های انتخابی (${selectedCount})`
      : `Selected (${selectedCount})`
    : fa
      ? `صفحات انتخابی (${selectedCount})`
      : `Selected (${selectedCount})`;
  const allLabel = isSheet
    ? fa
      ? 'همه برگه‌ها'
      : 'All sheets'
    : fa
      ? 'همه صفحات'
      : 'All pages';

  const btnBase =
    'flex-1 min-w-0 rounded-md border px-1.5 py-1.5 text-[10.5px] font-semibold leading-tight transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed';
  const btnOn = 'border-sky-600 bg-sky-600 text-white shadow-xs';
  const btnOff =
    'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700';

  const canApplyCurrent = isSheet ? Boolean(activeSheet || sheets.length > 0) : Boolean(activePage);
  const canApplyAll = (isSheet ? sheets.length : pages.length) > 0;

  return (
    <div
      data-overlay-scope-card
      className="space-y-1.5 rounded-lg border border-sky-200/80 bg-sky-50/60 p-2 dark:border-sky-500/30 dark:bg-sky-950/30"
    >
      <div className="flex items-center justify-between gap-2 text-[10.5px]">
        <span className="font-semibold text-sky-900 dark:text-sky-200">
          {fa ? 'نمایش و ذخیره روی:' : 'Applies to:'}
        </span>
        <span
          data-overlay-scope-summary
          className="truncate font-bold text-sky-700 dark:text-sky-300"
          title={summary}
        >
          {summary}
        </span>
      </div>
      <div className="flex gap-1">
        <button
          type="button"
          data-quick-scope="current"
          aria-pressed={isCurrentActive}
          disabled={!canApplyCurrent}
          onClick={() => onQuickScope('current')}
          className={`${btnBase} ${isCurrentActive ? btnOn : btnOff}`}
        >
          {currentLabel}
        </button>
        <button
          type="button"
          data-quick-scope="selected"
          aria-pressed={isSelectedActive}
          disabled={selectedCount === 0}
          title={
            selectedCount === 0
              ? fa
                ? 'ابتدا صفحات موردنظر را از سایدبار انتخاب (هایلایت) کنید'
                : 'Select (highlight) pages in the sidebar first'
              : fa
                ? 'اعمال روی صفحات انتخاب‌شده در سایدبار'
                : 'Apply to pages highlighted in the sidebar'
          }
          onClick={() => onQuickScope('selected')}
          className={`${btnBase} ${isSelectedActive ? btnOn : btnOff}`}
        >
          {selectedLabel}
        </button>
        <button
          type="button"
          data-quick-scope="all"
          aria-pressed={isAllActive}
          disabled={!canApplyAll}
          onClick={() => onQuickScope('all')}
          className={`${btnBase} ${isAllActive ? btnOn : btnOff}`}
        >
          {allLabel}
        </button>
      </div>
    </div>
  );
}
