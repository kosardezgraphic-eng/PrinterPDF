import React, { useMemo } from 'react';
import { Grid3x3, Info, X } from 'lucide-react';
import {
  STANDARD_PAPER_SIZES,
  type PageItem,
  type PageOrientation,
  type PaperSizeId,
  type PosterSettings,
  type PosterSizingMode,
} from '@shared/models';
import { useAppStore } from '../store/useAppStore';
import {
  computePosterPagePlan,
  DEFAULT_POSTER_SETTINGS,
  normalizePosterSettings,
  posterOccurrenceKey,
} from '../engine/posterTiling';
import { resolvePrinterMinMargins } from '../engine/sheetInteraction';
import { QuickGridPicker } from './QuickGridPicker';

const TARGET_POSTER_SIZES: PaperSizeId[] = ['A0', 'A1', 'A2', 'A3', 'B4', 'Custom'];
const SHEET_PAPER_SIZES: PaperSizeId[] = ['A4', 'A3', 'A5', 'B4', 'Letter', 'Legal', 'Custom'];

const FALLBACK_PAGE: PageItem = {
  id: 'poster-preview-placeholder',
  documentId: 'poster-preview-doc',
  documentName: 'Page',
  sourcePageNumber: 1,
  widthMm: 210,
  heightMm: 297,
  rotation: 0,
  selectedForPrint: true,
  isHighlighted: false,
  isBlankPage: false,
  colorProfile: 'color',
  inkCoveragePercent: 0,
};

export function PosterControlPanel({ onClose }: { onClose: () => void }) {
  const layout = useAppStore((s) => s.layout);
  const pages = useAppStore((s) => s.pages);
  const activePageId = useAppStore((s) => s.activePageId);
  const activeSheetIndex = useAppStore((s) => s.activeSheetIndex);
  const posterPreviewMode = useAppStore((s) => s.posterPreviewMode);
  const setPosterPreviewMode = useAppStore((s) => s.setPosterPreviewMode);
  const activePosterTileIndex = useAppStore((s) => s.activePosterTileIndex);
  const setActivePosterTileIndex = useAppStore((s) => s.setActivePosterTileIndex);
  const updateLayout = useAppStore((s) => s.updateLayout);
  const updateMargins = useAppStore((s) => s.updateMargins);
  const updatePrinterProfile = useAppStore((s) => s.updatePrinterProfile);
  const resetCellGeometry = useAppStore((s) => s.resetCellGeometry);
  const setActiveSheetIndex = useAppStore((s) => s.setActiveSheetIndex);
  const printerMargins = useAppStore((s) => s.printerMargins);
  const printers = useAppStore((s) => s.printers);
  const selectedPrinterName = useAppStore((s) => s.selectedPrinterName);
  const language = useAppStore((s) => s.settings.language);

  const isFa = language === 'fa';
  const activePrinter = printers.find((p) => p.name === selectedPrinterName);
  const minMargins = resolvePrinterMinMargins(printerMargins, activePrinter);

  const poster: PosterSettings = useMemo(
    () => normalizePosterSettings(layout.poster ?? DEFAULT_POSTER_SETTINGS),
    [layout.poster]
  );

  const patchPoster = (value: Partial<PosterSettings>) => {
    updateLayout({
      poster: { ...poster, ...value },
    });
  };

  const applyPreset = (
    posterPatch: Partial<PosterSettings>,
    sheetPaperSize?: PaperSizeId
  ) => {
    const layoutPatch: Parameters<typeof updateLayout>[0] = {
      poster: { ...poster, enabled: true, ...posterPatch },
    };
    if (sheetPaperSize && sheetPaperSize !== 'Custom') {
      const stdDims = STANDARD_PAPER_SIZES[sheetPaperSize];
      const matchedOpt = activePrinter?.capabilities.paperOptions?.find(
        (o) => o.id === sheetPaperSize
      );
      const wMm = matchedOpt ? Math.min(matchedOpt.widthMm, matchedOpt.heightMm) : stdDims.widthMm;
      const hMm = matchedOpt ? Math.max(matchedOpt.widthMm, matchedOpt.heightMm) : stdDims.heightMm;
      layoutPatch.paperSize = sheetPaperSize;
      layoutPatch.customWidthMm = wMm;
      layoutPatch.customHeightMm = hMm;
      if (activePrinter) {
        void updatePrinterProfile(activePrinter.name, {
          paperSize: sheetPaperSize,
          paperName: matchedOpt?.name ?? sheetPaperSize,
          paperWidthMm: wMm,
          paperHeightMm: hMm,
        });
      }
    }
    updateLayout(layoutPatch);
  };

  const selectedPages = useMemo(() => pages.filter((p) => p.selectedForPrint), [pages]);
  const previewPage = useMemo(() => {
    return (
      selectedPages.find((p) => p.id === activePageId) ??
      selectedPages[0] ??
      pages[0] ??
      FALLBACK_PAGE
    );
  }, [selectedPages, pages, activePageId]);

  const previewPageBaseSheetIdx = useMemo(() => {
    let offset = 0;
    for (const p of selectedPages) {
      if (p.id === previewPage.id) break;
      offset += computePosterPagePlan(p, layout).totalTiles;
    }
    return offset;
  }, [selectedPages, previewPage.id, layout]);

  const plan = useMemo(
    () => computePosterPagePlan(previewPage, layout),
    [previewPage, layout]
  );

  const maxMinMargin = Math.max(
    0,
    minMargins?.top ?? 0,
    minMargins?.right ?? 0,
    minMargins?.bottom ?? 0,
    minMargins?.left ?? 0
  );
  const currentUniformMargin = Math.round(
    ((layout.marginsMm.top + layout.marginsMm.right + layout.marginsMm.bottom + layout.marginsMm.left) /
      4) *
      10
  ) / 10;

  const setUniformMargin = (rawVal: number) => {
    const val = Math.max(0, Math.min(40, Number.isFinite(rawVal) ? rawVal : 0));
    updateMargins({
      top: Math.max(minMargins?.top ?? 0, val),
      right: Math.max(minMargins?.right ?? 0, val),
      bottom: Math.max(minMargins?.bottom ?? 0, val),
      left: Math.max(minMargins?.left ?? 0, val),
    });
  };

  const handleSheetPaperChange = (nextPaper: PaperSizeId) => {
    if (nextPaper === 'Custom') {
      updateLayout({ paperSize: 'Custom' });
      if (activePrinter) {
        void updatePrinterProfile(activePrinter.name, {
          paperSize: 'Custom',
          paperName: 'Custom',
          paperWidthMm: layout.customWidthMm,
          paperHeightMm: layout.customHeightMm,
        });
      }
      return;
    }
    const matchedOpt = activePrinter?.capabilities.paperOptions?.find((o) => o.id === nextPaper);
    const stdDims = STANDARD_PAPER_SIZES[nextPaper];
    const wMm = matchedOpt ? Math.min(matchedOpt.widthMm, matchedOpt.heightMm) : stdDims.widthMm;
    const hMm = matchedOpt ? Math.max(matchedOpt.widthMm, matchedOpt.heightMm) : stdDims.heightMm;
    updateLayout({
      paperSize: nextPaper,
      customWidthMm: wMm,
      customHeightMm: hMm,
    });
    if (activePrinter) {
      void updatePrinterProfile(activePrinter.name, {
        paperSize: nextPaper,
        paperName: matchedOpt?.name ?? nextPaper,
        paperWidthMm: wMm,
        paperHeightMm: hMm,
      });
    }
  };

  const inputCls =
    'w-full rounded border border-slate-300 bg-white p-1.5 text-xs text-slate-900 tabular-nums dark:border-slate-600 dark:bg-slate-800 dark:text-white';
  const labelCls = 'block space-y-1';
  const presetBtnCls =
    'rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-sky-400 hover:bg-sky-50 hover:text-sky-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-sky-500 dark:hover:bg-sky-500/15 dark:hover:text-sky-200 transition-colors cursor-pointer';

  const sizingModes: Array<{ id: PosterSizingMode; fa: string; en: string }> = [
    { id: 'paper', fa: 'ابعاد کاغذ', en: 'Target size' },
    { id: 'grid', fa: 'تعداد برگه', en: 'Grid' },
    { id: 'scale', fa: 'بزرگ‌نمایی %', en: 'Scale %' },
  ];

  // Limit interactive miniature cells to at most 80 (e.g. 20x20 still works cleanly if capped cleanly, wait max rows=20, cols=20 => 400 is fine in CSS grid, let's render up to 100 or full grid with compact styling)
  const tilePreviewRatio = Math.max(0.35, Math.min(2.5, plan.sheetWidthMm / Math.max(1, plan.sheetHeightMm)));
  const activeRelativeTileIdx =
    posterPreviewMode === 'master'
      ? Math.min(Math.max(0, activePosterTileIndex), Math.max(0, plan.totalTiles - 1))
      : activeSheetIndex - previewPageBaseSheetIdx;
  const previewOccKey = posterOccurrenceKey(previewPage.id);
  const hasCustomImageTransform = Boolean(
    layout.cellOverrides?.[previewOccKey]?.transform || previewPage.overrides?.transform
  );
  const previewPageMasterIdx = Math.max(
    0,
    selectedPages.findIndex((p) => p.id === previewPage.id)
  );

  return (
    <aside
      data-poster-control-panel
      aria-label={isFa ? 'تنظیمات چاپ پوستر' : 'Poster tiling controls'}
      className="w-full space-y-3 bg-white p-3 text-xs text-slate-800 dark:bg-slate-900 dark:text-slate-200"
    >
      <div className="flex items-center justify-between">
        <strong className="flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
          <Grid3x3 className="h-4 w-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
          {isFa ? 'چاپ پوستر (پازل چندبرگی)' : 'Poster & tiled puzzle'}
        </strong>
        <button
          type="button"
          onClick={onClose}
          title={isFa ? 'بستن پنل' : 'Close panel'}
          className="cursor-pointer rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Master Enable Toggle */}
      <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-800">
        <input
          type="checkbox"
          data-poster-enable-toggle
          checked={poster.enabled}
          onChange={(e) => patchPoster({ enabled: e.target.checked })}
          className="accent-sky-600"
        />
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          {isFa ? 'فعال‌سازی چاپ پوستر (پازل چندبرگی)' : 'Enable poster tiling mode'}
        </span>
      </label>

      {/* Canvas Display Switcher */}
      <div className="space-y-1">
        <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
          {isFa ? 'نحوه نمایش در صفحه کاری' : 'Workspace preview mode'}
        </span>
        <div className="grid grid-cols-2 gap-1 rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            data-poster-panel-view="master"
            aria-pressed={posterPreviewMode === 'master'}
            onClick={() => {
              setPosterPreviewMode('master');
              setActiveSheetIndex(previewPageMasterIdx);
            }}
            className={`cursor-pointer rounded px-2 py-1 text-[11px] font-medium transition-colors ${
              posterPreviewMode === 'master'
                ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-700 dark:text-indigo-200'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {isFa ? 'کل پوستر (ویرایش آزاد)' : 'Full poster (edit)'}
          </button>
          <button
            type="button"
            data-poster-panel-view="tiles"
            aria-pressed={posterPreviewMode === 'tiles'}
            onClick={() => {
              const clampedTile = Math.min(Math.max(0, activePosterTileIndex), Math.max(0, plan.totalTiles - 1));
              setPosterPreviewMode('tiles');
              setActiveSheetIndex(previewPageBaseSheetIdx + clampedTile);
            }}
            className={`cursor-pointer rounded px-2 py-1 text-[11px] font-medium transition-colors ${
              posterPreviewMode === 'tiles'
                ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-700 dark:text-indigo-200'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {isFa ? 'برگه به برگه (چاپ)' : 'Tile by tile'}
          </button>
        </div>
        {hasCustomImageTransform && pages.length > 0 && (
          <button
            type="button"
            data-poster-reset-image-transform
            onClick={() => resetCellGeometry(previewPage.id, previewOccKey)}
            className="w-full cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {isFa ? 'بازنشانی جابجایی و اندازه تصویر' : 'Reset poster image placement'}
          </button>
        )}
      </div>

      {/* One-Click Presets */}
      <div className="space-y-1.5">
        <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
          {isFa ? 'پریست‌های سریع' : 'Quick presets'}
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            data-poster-preset="a1-on-a4"
            onClick={() =>
              applyPreset(
                { sizingMode: 'paper', targetPaperSize: 'A1', targetOrientation: 'auto' },
                'A4'
              )
            }
            className={presetBtnCls}
          >
            {isFa ? 'پوستر A1 روی A4' : 'A1 on A4'}
          </button>
          <button
            type="button"
            data-poster-preset="a0-on-a4"
            onClick={() =>
              applyPreset(
                { sizingMode: 'paper', targetPaperSize: 'A0', targetOrientation: 'auto' },
                'A4'
              )
            }
            className={presetBtnCls}
          >
            {isFa ? 'پوستر A0 روی A4' : 'A0 on A4'}
          </button>
          <button
            type="button"
            data-poster-preset="grid-2x2"
            onClick={() => applyPreset({ sizingMode: 'grid', rows: 2, cols: 2 })}
            className={presetBtnCls}
          >
            {isFa ? 'پازل ۲×۲' : '2×2 Puzzle'}
          </button>
          <button
            type="button"
            data-poster-preset="grid-3x3"
            onClick={() => applyPreset({ sizingMode: 'grid', rows: 3, cols: 3 })}
            className={presetBtnCls}
          >
            {isFa ? 'پازل ۳×۳' : '3×3 Puzzle'}
          </button>
        </div>
      </div>

      {/* Sizing Mode Selector */}
      <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-700">
        <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
          {isFa ? 'روش محاسبه اندازه نهایی پوستر' : 'Poster sizing method'}
        </span>
        <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
          {sizingModes.map((mode) => {
            const active = poster.sizingMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                data-poster-sizing-mode={mode.id}
                aria-pressed={active}
                onClick={() => patchPoster({ sizingMode: mode.id })}
                className={`cursor-pointer rounded px-1.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? 'bg-white text-sky-700 shadow-xs dark:bg-slate-700 dark:text-sky-200'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {isFa ? mode.fa : mode.en}
              </button>
            );
          })}
        </div>

        {poster.sizingMode === 'paper' && (
          <div className="space-y-2">
            <label className={labelCls}>
              <span className="text-slate-600 dark:text-slate-400">
                {isFa ? 'اندازه نهایی پوستر (پس از چسباندن)' : 'Target assembled poster size'}
              </span>
              <select
                data-poster-target-paper
                value={poster.targetPaperSize}
                onChange={(e) => patchPoster({ targetPaperSize: e.target.value as PaperSizeId })}
                className={inputCls}
              >
                {TARGET_POSTER_SIZES.map((id) => (
                  <option key={id} value={id}>
                    {id === 'Custom'
                      ? isFa
                        ? 'ابعاد دلخواه (mm)'
                        : 'Custom dimensions (mm)'
                      : STANDARD_PAPER_SIZES[id].label}
                  </option>
                ))}
              </select>
            </label>

            {poster.targetPaperSize === 'Custom' && (
              <div className="grid grid-cols-2 gap-2">
                <label className={labelCls}>
                  <span className="text-slate-600 dark:text-slate-400">
                    {isFa ? 'عرض پوستر (mm)' : 'Poster width (mm)'}
                  </span>
                  <input
                    type="number"
                    min={50}
                    max={5000}
                    value={poster.targetWidthMm}
                    onChange={(e) =>
                      patchPoster({
                        targetWidthMm: Math.max(50, Math.min(5000, Number(e.target.value) || 594)),
                      })
                    }
                    className={inputCls}
                  />
                </label>
                <label className={labelCls}>
                  <span className="text-slate-600 dark:text-slate-400">
                    {isFa ? 'ارتفاع پوستر (mm)' : 'Poster height (mm)'}
                  </span>
                  <input
                    type="number"
                    min={50}
                    max={5000}
                    value={poster.targetHeightMm}
                    onChange={(e) =>
                      patchPoster({
                        targetHeightMm: Math.max(50, Math.min(5000, Number(e.target.value) || 841)),
                      })
                    }
                    className={inputCls}
                  />
                </label>
              </div>
            )}

            <label className={labelCls}>
              <span className="text-slate-600 dark:text-slate-400">
                {isFa ? 'جهت پوستر نهایی' : 'Target orientation'}
              </span>
              <select
                value={poster.targetOrientation}
                onChange={(e) =>
                  patchPoster({
                    targetOrientation: e.target.value as PosterSettings['targetOrientation'],
                  })
                }
                className={inputCls}
              >
                <option value="auto">{isFa ? 'خودکار مطابق تصویر' : 'Auto (match source)'}</option>
                <option value="portrait">{isFa ? 'عمودی (Portrait)' : 'Portrait'}</option>
                <option value="landscape">{isFa ? 'افقی (Landscape)' : 'Landscape'}</option>
              </select>
            </label>
          </div>
        )}

        {poster.sizingMode === 'grid' && (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-2">
              <label className={labelCls}>
                <span className="text-slate-600 dark:text-slate-400">
                  {isFa ? 'تعداد ستون (افقی)' : 'Columns (across)'}
                </span>
                <input
                  type="number"
                  data-poster-cols-input
                  min={1}
                  max={20}
                  value={poster.cols}
                  onChange={(e) =>
                    patchPoster({ cols: Math.max(1, Math.min(20, Math.floor(Number(e.target.value) || 1))) })
                  }
                  className={inputCls}
                />
              </label>
              <label className={labelCls}>
                <span className="text-slate-600 dark:text-slate-400">
                  {isFa ? 'تعداد ردیف (عمودی)' : 'Rows (down)'}
                </span>
                <input
                  type="number"
                  data-poster-rows-input
                  min={1}
                  max={20}
                  value={poster.rows}
                  onChange={(e) =>
                    patchPoster({ rows: Math.max(1, Math.min(20, Math.floor(Number(e.target.value) || 1))) })
                  }
                  className={inputCls}
                />
              </label>
              <div className={labelCls} data-poster-total-cells>
                <span className="text-slate-600 dark:text-slate-400">
                  {isFa ? 'تعداد کل' : 'Total'}
                </span>
                <div
                  dir="ltr"
                  className="flex h-[30px] items-center justify-center rounded-lg border border-sky-200 bg-sky-50/80 px-2 text-xs font-bold text-sky-700 tabular-nums dark:border-sky-500/35 dark:bg-sky-500/15 dark:text-sky-300"
                >
                  {poster.rows * poster.cols}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                {isFa ? 'انتخاب سریع جدول:' : 'Quick table grid:'}
              </span>
              <QuickGridPicker
                rows={poster.rows}
                cols={poster.cols}
                maxRows={8}
                maxCols={10}
                compact
                language={language}
                onSelect={(r, c) => patchPoster({ rows: r, cols: c })}
              />
            </div>
          </div>
        )}

        {poster.sizingMode === 'scale' && (
          <label className={labelCls}>
            <span className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>{isFa ? 'درصد بزرگ‌نمایی' : 'Scale percentage'}</span>
              <span className="font-mono tabular-nums">{poster.scalePercent}%</span>
            </span>
            <input
              type="range"
              min={100}
              max={1000}
              step={10}
              value={Math.min(1000, poster.scalePercent)}
              onChange={(e) => patchPoster({ scalePercent: Number(e.target.value) })}
              className="w-full accent-sky-600"
            />
            <input
              type="number"
              data-poster-scale-input
              min={50}
              max={2000}
              step={5}
              value={poster.scalePercent}
              onChange={(e) =>
                patchPoster({
                  scalePercent: Math.max(50, Math.min(2000, Number(e.target.value) || 100)),
                })
              }
              className={inputCls}
            />
          </label>
        )}
      </div>

      {/* Output Tile Sheet Settings */}
      <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-700">
        <p className="font-semibold text-slate-700 dark:text-slate-300">
          {isFa ? 'برگه خروجی پرینتر (تکه‌های پازل)' : 'Output tile sheet'}
        </p>

        <div className="grid grid-cols-2 gap-2">
          <label className={labelCls}>
            <span className="text-slate-600 dark:text-slate-400">
              {isFa ? 'سایز کاغذ چاپ' : 'Sheet size'}
            </span>
            <select
              data-poster-sheet-paper
              value={layout.paperSize}
              onChange={(e) => handleSheetPaperChange(e.target.value as PaperSizeId)}
              className={inputCls}
            >
              {SHEET_PAPER_SIZES.map((id) => (
                <option key={id} value={id}>
                  {id === 'Custom'
                    ? isFa
                      ? 'سفارشی'
                      : 'Custom'
                    : id}
                </option>
              ))}
            </select>
          </label>

          <label className={labelCls}>
            <span className="text-slate-600 dark:text-slate-400">
              {isFa ? 'جهت هر برگه' : 'Sheet orientation'}
            </span>
            <select
              data-poster-sheet-orientation
              value={layout.orientation}
              onChange={(e) => updateLayout({ orientation: e.target.value as PageOrientation })}
              className={inputCls}
            >
              <option value="portrait">{isFa ? 'عمودی' : 'Portrait'}</option>
              <option value="landscape">{isFa ? 'افقی' : 'Landscape'}</option>
            </select>
          </label>
        </div>

        {layout.paperSize === 'Custom' && (
          <div className="grid grid-cols-2 gap-2">
            <label className={labelCls}>
              <span className="text-slate-600 dark:text-slate-400">
                {isFa ? 'عرض برگه (mm)' : 'Sheet W (mm)'}
              </span>
              <input
                type="number"
                min={80}
                max={1000}
                value={layout.customWidthMm}
                onChange={(e) =>
                  updateLayout({ customWidthMm: Math.max(80, Number(e.target.value) || 80) })
                }
                className={inputCls}
              />
            </label>
            <label className={labelCls}>
              <span className="text-slate-600 dark:text-slate-400">
                {isFa ? 'ارتفاع برگه (mm)' : 'Sheet H (mm)'}
              </span>
              <input
                type="number"
                min={80}
                max={1400}
                value={layout.customHeightMm}
                onChange={(e) =>
                  updateLayout({ customHeightMm: Math.max(80, Number(e.target.value) || 80) })
                }
                className={inputCls}
              />
            </label>
          </div>
        )}

        <label className={labelCls}>
          <span className="flex justify-between text-slate-600 dark:text-slate-400">
            <span>{isFa ? 'حاشیه اطراف هر برگه (mm)' : 'Sheet margin (mm)'}</span>
            <span className="font-mono tabular-nums">{currentUniformMargin} mm</span>
          </span>
          <input
            type="number"
            data-poster-margin-input
            min={maxMinMargin}
            max={40}
            step={0.5}
            value={currentUniformMargin}
            onChange={(e) => setUniformMargin(Number(e.target.value))}
            className={inputCls}
          />
          {maxMinMargin > 0 && (
            <span className="block text-[10px] text-rose-600 dark:text-rose-300/80">
              {isFa
                ? `حداقل حاشیه سخت‌افزاری پرینتر: ${maxMinMargin} mm`
                : `Printer minimum margin: ${maxMinMargin} mm`}
            </span>
          )}
        </label>
      </div>

      {/* Overlap & Assembly Guides */}
      <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-700">
        <p className="font-semibold text-slate-700 dark:text-slate-300">
          {isFa ? 'هم‌پوشانی چسب و راهنما' : 'Glue overlap & cut marks'}
        </p>

        <label className={labelCls}>
          <span className="flex justify-between text-slate-600 dark:text-slate-400">
            <span>{isFa ? 'مقدار هم‌پوشانی لبه‌ها (mm)' : 'Overlap strip (mm)'}</span>
            <span className="font-mono tabular-nums">{poster.overlapMm} mm</span>
          </span>
          <input
            type="range"
            min={0}
            max={40}
            step={0.5}
            value={poster.overlapMm}
            onChange={(e) => patchPoster({ overlapMm: Number(e.target.value) })}
            className="w-full accent-sky-600"
          />
          <input
            type="number"
            data-poster-overlap-input
            min={0}
            max={40}
            step={0.5}
            value={poster.overlapMm}
            onChange={(e) =>
              patchPoster({
                overlapMm: Math.max(0, Math.min(40, Number(e.target.value) || 0)),
              })
            }
            className={inputCls}
          />
        </label>

        <label className="flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            data-poster-cut-marks
            checked={poster.showCutMarks}
            onChange={(e) => patchPoster({ showCutMarks: e.target.checked })}
            className="accent-sky-600"
          />
          <span>
            {isFa
              ? 'نمایش خطوط برش و خط‌چین هم‌پوشانی (چسب)'
              : 'Show trim marks & overlap seam guides'}
          </span>
        </label>

        <label className="flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            data-poster-tile-labels
            checked={poster.showTileLabels}
            onChange={(e) => patchPoster({ showTileLabels: e.target.checked })}
            className="accent-sky-600"
          />
          <span>
            {isFa ? 'چاپ کد ردیف و ستون روی برگه‌ها' : 'Print row/column labels (R1-C2)'}
          </span>
        </label>
      </div>

      {/* Live Puzzle Map & Summary */}
      <div
        data-poster-puzzle-summary
        className="space-y-2 rounded border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800/70"
      >
        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-800 dark:text-slate-100">
          <span>{isFa ? 'نقشه پازل' : 'Puzzle assembly map'}</span>
          <span className="font-mono text-sky-700 dark:text-sky-300 tabular-nums">
            {isFa
              ? `${plan.rows} × ${plan.cols} = ${plan.totalTiles} برگه`
              : `${plan.rows} × ${plan.cols} = ${plan.totalTiles} sheets`}
          </span>
        </div>

        <div className="flex items-center justify-between text-[10px] text-slate-600 dark:text-slate-400 tabular-nums">
          <span>{isFa ? 'ابعاد کل اثر چسبیده:' : 'Assembled size:'}</span>
          <span dir="ltr" className="font-mono">
            {(plan.assembledWidthMm / 10).toFixed(1)} × {(plan.assembledHeightMm / 10).toFixed(1)} cm
          </span>
        </div>

        <div
          dir="ltr"
          data-poster-puzzle-grid
          className="grid gap-1 pt-0.5"
          style={{
            gridTemplateColumns: `repeat(${Math.max(1, plan.cols)}, minmax(0, 1fr))`,
          }}
        >
          {Array.from({ length: plan.rows * plan.cols }).map((_, idx) => {
            const r = Math.floor(idx / plan.cols) + 1;
            const c = (idx % plan.cols) + 1;
            const isSelectedTile = idx === activeRelativeTileIdx;
            return (
              <button
                key={`${r}-${c}`}
                type="button"
                data-poster-map-tile={`${r}-${c}`}
                aria-pressed={isSelectedTile}
                title={`R${r}-C${c}`}
                onClick={() => {
                  setActivePosterTileIndex(idx);
                  if (posterPreviewMode === 'tiles') {
                    setActiveSheetIndex(previewPageBaseSheetIdx + idx);
                  } else {
                    setActiveSheetIndex(previewPageMasterIdx);
                  }
                }}
                onDoubleClick={() => {
                  setActivePosterTileIndex(idx);
                  setPosterPreviewMode('tiles');
                  setActiveSheetIndex(previewPageBaseSheetIdx + idx);
                }}
                style={{ aspectRatio: String(tilePreviewRatio) }}
                className={`flex cursor-pointer items-center justify-center rounded border font-mono text-[9px] font-semibold tabular-nums transition-colors ${
                  isSelectedTile
                    ? 'border-sky-600 bg-sky-100 text-sky-900 ring-1 ring-sky-500 dark:border-sky-400 dark:bg-sky-500/25 dark:text-sky-100'
                    : 'border-slate-300 bg-white text-slate-600 hover:border-sky-400 hover:text-sky-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-sky-400'
                }`}
              >
                {plan.cols <= 6 && plan.rows <= 8 ? `R${r}·C${c}` : `${idx + 1}`}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded border border-sky-200 bg-sky-50 p-2 text-[11px] leading-5 text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-100">
        <div className="mb-1 flex items-center gap-1 font-semibold">
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
          {isFa ? 'راهنمای مونتاژ و ویرایش' : 'Editing & assembly guide'}
        </div>
        {isFa
          ? 'در نمای «کل پوستر»، خطوط تقسیم همه برگه‌ها روی شیت نمایش داده می‌شود و می‌توانید تصویر را آزادانه جابجا، بزرگ/کوچک، چرخش یا برش دهید. دبل‌کلیک روی هر برگه در نقشه، پیش‌نمایش تکی آن برگه را باز می‌کند.'
          : 'In Full Poster view, all sheet divisions and overlap bands appear across one unified canvas where you can move, resize, rotate, or crop the image freely. Double-click any tile to inspect that sheet individually.'}
      </div>
    </aside>
  );
}
