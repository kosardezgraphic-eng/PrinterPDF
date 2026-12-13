import React, { useEffect, useMemo } from 'react';
import {
  AlertTriangle,
  Check,
  FolderOpen,
  ImageDown,
  Loader2,
  Lock,
  Unlock,
  X,
} from 'lucide-react';
import type {
  ImageExportColorMode,
  ImageExportFormat,
  ImageExportOverwriteMode,
  ImageExportPhysicalUnit,
  ImageExportScope,
  ImageExportSizeMode,
  ImageExportSourceMode,
} from '@shared/models';
import { useAppStore } from '../store/useAppStore';
import {
  IMAGE_EXPORT_DPI_PRESETS,
  IMAGE_FORMAT_EXTENSION,
  buildImageExportFilenames,
  computeActiveSourceSizeMm,
  estimateImageExportFileSize,
  getExportScopeResolution,
  resolveExportTargetDimensions,
} from '../engine/imageExportService';

export const ExportImagesModal: React.FC = () => {
  const {
    pages,
    layout,
    activePageId,
    settings,
    showExportImagesModal,
    imageExportFolderPath,
    imageExportOptions,
    isExportingImages,
    exportImagesProgress,
    imageExportConflicts,
    setModalState,
    setImageExportOptions,
    browseImageExportFolder,
    clearImageExportConflicts,
    exportPagesAsImages,
  } = useAppStore();

  const isFa = settings.language === 'fa';
  const isElectron =
    typeof window !== 'undefined' && Boolean(window.printStudioAPI?.isElectron);

  useEffect(() => {
    if (!showExportImagesModal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isExportingImages) {
        setModalState('exportImages', false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showExportImagesModal, isExportingImages, setModalState]);

  const baseSizeMm = useMemo(
    () =>
      computeActiveSourceSizeMm({
        pages,
        layout,
        activePageId,
        sourceMode: imageExportOptions.sourceMode,
      }),
    [pages, layout, activePageId, imageExportOptions.sourceMode]
  );

  const scopeResolution = useMemo(
    () =>
      getExportScopeResolution({
        pages,
        layout,
        activePageId,
        options: imageExportOptions,
      }),
    [pages, layout, activePageId, imageExportOptions]
  );

  const resolvedDims = useMemo(
    () =>
      resolveExportTargetDimensions({
        baseWidthMm: baseSizeMm.widthMm,
        baseHeightMm: baseSizeMm.heightMm,
        options: imageExportOptions,
      }),
    [baseSizeMm.widthMm, baseSizeMm.heightMm, imageExportOptions]
  );

  const sizeEstimate = useMemo(
    () =>
      estimateImageExportFileSize({
        widthPx: resolvedDims.pixelWidth,
        heightPx: resolvedDims.pixelHeight,
        format: imageExportOptions.format,
        qualityPercent: imageExportOptions.qualityPercent,
        colorMode: imageExportOptions.colorMode,
        fileCount: scopeResolution.outputCount,
      }),
    [
      resolvedDims.pixelWidth,
      resolvedDims.pixelHeight,
      imageExportOptions.format,
      imageExportOptions.qualityPercent,
      imageExportOptions.colorMode,
      scopeResolution.outputCount,
    ]
  );

  const previewFileNames = useMemo(
    () =>
      buildImageExportFilenames(
        imageExportOptions.filenamePrefix,
        scopeResolution.outputCount,
        imageExportOptions.format
      ),
    [imageExportOptions.filenamePrefix, scopeResolution.outputCount, imageExportOptions.format]
  );

  if (!showExportImagesModal) return null;

  const baseAspect = Math.max(0.05, baseSizeMm.widthMm / Math.max(1, baseSizeMm.heightMm));
  const displayPhysicalUnit =
    imageExportOptions.sizeMode === 'custom-physical'
      ? imageExportOptions.physicalUnit
      : settings.unit === 'mm'
        ? 'mm'
        : 'cm';
  const activeAreaLabel =
    displayPhysicalUnit === 'mm'
      ? `${Math.round(resolvedDims.activeWidthMm)} × ${Math.round(resolvedDims.activeHeightMm)} mm`
      : `${(resolvedDims.activeWidthMm / 10).toFixed(1).replace(/\.0$/, '')} × ${(resolvedDims.activeHeightMm / 10).toFixed(1).replace(/\.0$/, '')} cm`;

  const handleSizeModeChange = (nextMode: ImageExportSizeMode) => {
    if (nextMode === 'custom-pixels') {
      setImageExportOptions({
        sizeMode: nextMode,
        pixelWidth: resolvedDims.pixelWidth,
        pixelHeight: resolvedDims.pixelHeight,
      });
      return;
    }
    if (nextMode === 'custom-physical') {
      const unitFactor = imageExportOptions.physicalUnit === 'mm' ? 1 : 10;
      setImageExportOptions({
        sizeMode: nextMode,
        physicalWidth: Number((resolvedDims.activeWidthMm / unitFactor).toFixed(2)),
        physicalHeight: Number((resolvedDims.activeHeightMm / unitFactor).toFixed(2)),
      });
      return;
    }
    setImageExportOptions({ sizeMode: nextMode });
  };

  const handlePhysicalUnitChange = (nextUnit: ImageExportPhysicalUnit) => {
    if (nextUnit === imageExportOptions.physicalUnit) return;
    const factor = nextUnit === 'mm' ? 10 : 0.1;
    setImageExportOptions({
      physicalUnit: nextUnit,
      physicalWidth: Number((imageExportOptions.physicalWidth * factor).toFixed(2)),
      physicalHeight: Number((imageExportOptions.physicalHeight * factor).toFixed(2)),
    });
  };

  const handlePixelWidthChange = (rawVal: number) => {
    const nextW = Math.max(16, Math.min(16384, Math.round(Number.isFinite(rawVal) ? rawVal : 100)));
    if (imageExportOptions.lockAspectRatio) {
      const ratio =
        imageExportOptions.pixelWidth > 0 && imageExportOptions.pixelHeight > 0
          ? imageExportOptions.pixelWidth / imageExportOptions.pixelHeight
          : baseAspect;
      setImageExportOptions({
        pixelWidth: nextW,
        pixelHeight: Math.max(16, Math.round(nextW / Math.max(0.05, ratio))),
      });
    } else {
      setImageExportOptions({ pixelWidth: nextW });
    }
  };

  const handlePixelHeightChange = (rawVal: number) => {
    const nextH = Math.max(16, Math.min(16384, Math.round(Number.isFinite(rawVal) ? rawVal : 100)));
    if (imageExportOptions.lockAspectRatio) {
      const ratio =
        imageExportOptions.pixelWidth > 0 && imageExportOptions.pixelHeight > 0
          ? imageExportOptions.pixelWidth / imageExportOptions.pixelHeight
          : baseAspect;
      setImageExportOptions({
        pixelHeight: nextH,
        pixelWidth: Math.max(16, Math.round(nextH * Math.max(0.05, ratio))),
      });
    } else {
      setImageExportOptions({ pixelHeight: nextH });
    }
  };

  const handlePhysicalWidthChange = (rawVal: number) => {
    const maxVal = imageExportOptions.physicalUnit === 'mm' ? 5000 : 500;
    const minVal = imageExportOptions.physicalUnit === 'mm' ? 5 : 0.5;
    const nextW = Math.max(minVal, Math.min(maxVal, Number.isFinite(rawVal) ? rawVal : minVal));
    if (imageExportOptions.lockAspectRatio) {
      const ratio =
        imageExportOptions.physicalWidth > 0 && imageExportOptions.physicalHeight > 0
          ? imageExportOptions.physicalWidth / imageExportOptions.physicalHeight
          : baseAspect;
      setImageExportOptions({
        physicalWidth: Number(nextW.toFixed(2)),
        physicalHeight: Number(Math.max(minVal, nextW / Math.max(0.05, ratio)).toFixed(2)),
      });
    } else {
      setImageExportOptions({ physicalWidth: Number(nextW.toFixed(2)) });
    }
  };

  const handlePhysicalHeightChange = (rawVal: number) => {
    const maxVal = imageExportOptions.physicalUnit === 'mm' ? 5000 : 500;
    const minVal = imageExportOptions.physicalUnit === 'mm' ? 5 : 0.5;
    const nextH = Math.max(minVal, Math.min(maxVal, Number.isFinite(rawVal) ? rawVal : minVal));
    if (imageExportOptions.lockAspectRatio) {
      const ratio =
        imageExportOptions.physicalWidth > 0 && imageExportOptions.physicalHeight > 0
          ? imageExportOptions.physicalWidth / imageExportOptions.physicalHeight
          : baseAspect;
      setImageExportOptions({
        physicalHeight: Number(nextH.toFixed(2)),
        physicalWidth: Number(Math.max(minVal, nextH * Math.max(0.05, ratio)).toFixed(2)),
      });
    } else {
      setImageExportOptions({ physicalHeight: Number(nextH.toFixed(2)) });
    }
  };

  const fieldCls =
    'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white';
  const sectionCls =
    'rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/60';

  const supportsQuality =
    imageExportOptions.format === 'jpeg' || imageExportOptions.format === 'webp';

  const fileRangePreview =
    previewFileNames.length === 0
      ? `—.${IMAGE_FORMAT_EXTENSION[imageExportOptions.format]}`
      : previewFileNames.length === 1
        ? previewFileNames[0]
        : `${previewFileNames[0]} … ${previewFileNames[previewFileNames.length - 1]}`;

  return (
    <div
      data-export-images-modal
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 backdrop-blur-xs"
      dir={isFa ? 'rtl' : 'ltr'}
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
        {/* Header + Live Active Area / Pixel Dimensions / Estimated File Size Summary */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-400">
              <ImageDown className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {isFa ? 'ذخیره صفحات به‌صورت تصویر' : 'Export Pages as Images'}
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {isFa
                  ? 'خروجی تک‌تک برگه‌ها یا صفحات با رزولوشن، اندازه و فرمت دلخواه'
                  : 'Save all imposed sheets or individual pages as image files with custom resolution and size.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            data-export-images-close
            disabled={isExportingImages}
            aria-label={isFa ? 'بستن' : 'Close'}
            onClick={() => setModalState('exportImages', false)}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Live Telemetry Bar (Active Area, Pixel Dimensions, Approx Size per Image & Total) */}
        <div className="grid grid-cols-2 gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5 text-xs sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950/70">
          <div>
            <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
              {isFa ? 'اندازه فیزیکی' : 'Active Area'}
            </div>
            <div data-export-images-active-area className="mt-0.5 font-bold tabular-nums text-slate-900 dark:text-white" dir="ltr">
              {activeAreaLabel}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
              {isFa ? 'ابعاد پیکسلی' : 'Pixel Dimensions'}
            </div>
            <div data-export-images-pixel-dims className="mt-0.5 font-bold tabular-nums text-slate-900 dark:text-white" dir="ltr">
              {resolvedDims.pixelWidth} × {resolvedDims.pixelHeight} px
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
              {isFa ? 'حجم تقریبی هر تصویر' : 'Approx. / Image'}
            </div>
            <div data-export-images-per-size className="mt-0.5 font-bold tabular-nums text-sky-700 dark:text-sky-400" dir="ltr">
              {sizeEstimate.isExact ? '' : '~'}
              {sizeEstimate.formattedPerImage}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
              {isFa ? 'مجموع خروجی' : 'Total Output'}
            </div>
            <div data-export-images-total-size className="mt-0.5 font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {scopeResolution.outputCount}{' '}
              {isFa ? 'فایل' : scopeResolution.outputCount === 1 ? 'file' : 'files'}
              <span className="mx-1 text-slate-400">·</span>
              <span dir="ltr">
                {sizeEstimate.isExact ? '' : '~'}
                {sizeEstimate.formattedTotal}
              </span>
            </div>
          </div>
        </div>

        {/* Scrollable Body */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void exportPagesAsImages();
          }}
          className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4 text-xs"
        >
          {/* Conflict Prompt Banner (when Overwrite == 'ask' and matching files already exist) */}
          {imageExportConflicts.length > 0 && (
            <div
              data-export-images-conflict-banner
              className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="flex-1">
                  <div className="font-bold">
                    {isFa
                      ? `${imageExportConflicts.length} فایل با همین نام در پوشه مقصد وجود دارد`
                      : `${imageExportConflicts.length} existing file(s) already exist in destination`}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] opacity-85" dir="ltr">
                    {imageExportConflicts.slice(0, 4).join(', ')}
                    {imageExportConflicts.length > 4 ? ` (+${imageExportConflicts.length - 4})` : ''}
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      data-export-images-conflict-overwrite
                      onClick={() => void exportPagesAsImages({ overwriteModeOverride: 'overwrite' })}
                      className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-700 cursor-pointer"
                    >
                      {isFa ? 'جایگزینی فایل‌ها' : 'Overwrite'}
                    </button>
                    <button
                      type="button"
                      data-export-images-conflict-rename
                      onClick={() => void exportPagesAsImages({ overwriteModeOverride: 'rename' })}
                      className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:bg-slate-900 dark:text-amber-100 cursor-pointer"
                    >
                      {isFa ? 'ذخیره با نام جدید' : 'Auto-Rename'}
                    </button>
                    <button
                      type="button"
                      data-export-images-conflict-skip
                      onClick={() => void exportPagesAsImages({ overwriteModeOverride: 'skip' })}
                      className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:bg-slate-900 dark:text-amber-100 cursor-pointer"
                    >
                      {isFa ? 'رد کردن تکراری‌ها' : 'Skip Existing'}
                    </button>
                    <button
                      type="button"
                      onClick={clearImageExportConflicts}
                      className="rounded-lg px-2 py-1 text-[11px] text-amber-800 hover:underline dark:text-amber-300 cursor-pointer"
                    >
                      {isFa ? 'لغو' : 'Dismiss'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Section 1: File & Destination */}
          <div className={sectionCls}>
            <div className="mb-2.5 flex items-center justify-between">
              <h4 className="font-bold text-slate-800 dark:text-slate-100">
                {isFa ? 'فایل و مسیر ذخیره' : 'File & Destination'}
              </h4>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={imageExportOptions.openFolderAfterExport}
                  onChange={(e) =>
                    setImageExportOptions({ openFolderAfterExport: e.target.checked })
                  }
                  className="accent-sky-600"
                />
                <span>{isFa ? 'باز کردن پوشه پس از ذخیره' : 'Open folder after export'}</span>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {/* Folder Picker */}
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {isFa ? 'پوشه مقصد:' : 'Destination Folder:'}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    readOnly
                    data-export-images-folder
                    dir="ltr"
                    value={
                      imageExportFolderPath ||
                      (isElectron
                        ? 'Documents\\PrintStudio Pro\\Images'
                        : isFa
                          ? 'دانلود مستقیم مرورگر (ZIP / تک‌تصویر)'
                          : 'Browser Download (ZIP / Single Image)')
                    }
                    className={`${fieldCls} bg-slate-100/80 font-mono text-[11px] dark:bg-slate-800/70`}
                  />
                  <button
                    type="button"
                    data-export-images-browse
                    onClick={() => void browseImageExportFolder()}
                    className="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                    <span>{isFa ? 'انتخاب پوشه' : 'Browse'}</span>
                  </button>
                </div>
              </div>

              {/* Filename Prefix */}
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {isFa ? 'پیشوند نام فایل:' : 'Filename Prefix:'}
                </label>
                <input
                  type="text"
                  data-export-images-prefix
                  dir="ltr"
                  value={imageExportOptions.filenamePrefix}
                  onChange={(e) => setImageExportOptions({ filenamePrefix: e.target.value })}
                  placeholder="PrintStudio-Page"
                  className={fieldCls}
                />
                <div className="mt-1 truncate font-mono text-[10px] text-slate-500 dark:text-slate-400" dir="ltr">
                  {fileRangePreview}
                </div>
              </div>

              {/* Format Type */}
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {isFa ? 'فرمت تصویر:' : 'Image Format:'}
                </label>
                <select
                  data-export-images-format
                  aria-label={isFa ? 'فرمت تصویر' : 'Image Format'}
                  value={imageExportOptions.format}
                  onChange={(e) =>
                    setImageExportOptions({ format: e.target.value as ImageExportFormat })
                  }
                  className={fieldCls}
                >
                  <option value="jpeg">JPEG Image (.jpg)</option>
                  <option value="png">PNG Image (.png)</option>
                  <option value="webp">WebP Image (.webp)</option>
                  <option value="tiff">TIFF Image (.tif)</option>
                  <option value="bmp">Windows Bitmap (.bmp)</option>
                </select>
              </div>

              {/* Quality Slider (for JPEG/WebP) */}
              {supportsQuality && (
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    <span>{isFa ? 'کیفیت فشرده‌سازی:' : 'Compression Quality:'}</span>
                    <span className="font-bold tabular-nums text-sky-600 dark:text-sky-400">
                      {imageExportOptions.qualityPercent}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    data-export-images-quality
                    aria-label={isFa ? 'کیفیت فشرده‌سازی' : 'Compression Quality'}
                    value={imageExportOptions.qualityPercent}
                    onChange={(e) =>
                      setImageExportOptions({ qualityPercent: Number(e.target.value) })
                    }
                    className="w-full accent-sky-600 cursor-pointer"
                  />
                </div>
              )}

              {/* Overwrite Behavior */}
              <div className={supportsQuality ? '' : 'sm:col-span-2'}>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {isFa ? 'در صورت تداخل نام:' : 'Overwrite Existing:'}
                </label>
                <select
                  data-export-images-overwrite
                  aria-label={isFa ? 'در صورت تداخل نام' : 'Overwrite Existing'}
                  value={imageExportOptions.overwriteMode}
                  onChange={(e) =>
                    setImageExportOptions({
                      overwriteMode: e.target.value as ImageExportOverwriteMode,
                    })
                  }
                  className={fieldCls}
                >
                  <option value="ask">
                    {isFa ? 'پرسش هنگام وجود فایل مشابه' : 'Ask what to do with existing files'}
                  </option>
                  <option value="overwrite">
                    {isFa ? 'جایگزینی خودکار فایل قبلی' : 'Overwrite existing files'}
                  </option>
                  <option value="rename">
                    {isFa ? 'تغییر نام خودکار (افزودن شماره)' : 'Auto-rename conflicting files'}
                  </option>
                  <option value="skip">
                    {isFa ? 'رد کردن فایل‌های موجود' : 'Skip existing files'}
                  </option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 2: Scope, Dimensions & Resolution */}
          <div className={sectionCls}>
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-bold text-slate-800 dark:text-slate-100">
                {isFa ? 'محدوده، اندازه و رزولوشن' : 'Pages, Dimensions & Resolution'}
              </h4>
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  data-export-images-source="sheets"
                  onClick={() => setImageExportOptions({ sourceMode: 'sheets' as ImageExportSourceMode })}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    imageExportOptions.sourceMode === 'sheets'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  {isFa ? 'برگه‌های چیدمان (Sheets)' : 'Imposed Sheets'}
                </button>
                <button
                  type="button"
                  data-export-images-source="pages"
                  onClick={() => setImageExportOptions({ sourceMode: 'pages' as ImageExportSourceMode })}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    imageExportOptions.sourceMode === 'pages'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  {isFa ? 'صفحات مجزا (Pages)' : 'Individual Pages'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {/* Page Scope */}
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {isFa ? 'دامنه صفحات:' : 'Page Range:'}
                </label>
                <select
                  data-export-images-scope
                  aria-label={isFa ? 'دامنه صفحات' : 'Page Range'}
                  value={imageExportOptions.scope}
                  onChange={(e) =>
                    setImageExportOptions({ scope: e.target.value as ImageExportScope })
                  }
                  className={fieldCls}
                >
                  <option value="all">
                    {isFa ? 'همه صفحات/برگه‌های فعال' : 'All Active Pages'}
                  </option>
                  <option value="selected">
                    {isFa ? 'فقط صفحات انتخاب‌شده (هایلایت)' : 'Highlighted Pages Only'}
                  </option>
                  <option value="current">
                    {isFa ? 'فقط صفحه/برگه فعلی' : 'Current Page / Sheet Only'}
                  </option>
                  <option value="custom">
                    {isFa ? 'بازه دلخواه (مثلاً 1-5, 8)' : 'Custom Range (e.g. 1-5, 8)'}
                  </option>
                </select>
              </div>

              {/* Custom Page Range Input */}
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {isFa ? 'شماره صفحات/برگه‌ها:' : 'Pages:'}
                </label>
                <input
                  type="text"
                  data-export-images-range
                  dir="ltr"
                  disabled={imageExportOptions.scope !== 'custom'}
                  value={imageExportOptions.customRangeText}
                  onChange={(e) => setImageExportOptions({ customRangeText: e.target.value })}
                  placeholder={`1-${Math.max(1, scopeResolution.totalAvailableItems)}`}
                  className={`${fieldCls} disabled:opacity-50`}
                />
              </div>

              {/* Size Mode */}
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {isFa ? 'تعیین اندازه تصویر:' : 'Image Size Mode:'}
                </label>
                <select
                  data-export-images-size-mode
                  aria-label={isFa ? 'تعیین اندازه تصویر' : 'Image Size Mode'}
                  value={imageExportOptions.sizeMode}
                  onChange={(e) => handleSizeModeChange(e.target.value as ImageExportSizeMode)}
                  className={fieldCls}
                >
                  <option value="by-dpi">
                    {isFa ? 'ابعاد خودکار بر اساس رزولوشن (DPI)' : 'Determined by Resolution (DPI)'}
                  </option>
                  <option value="custom-pixels">
                    {isFa ? 'ابعاد پیکسلی دلخواه (px)' : 'Custom Pixel Dimensions (px)'}
                  </option>
                  <option value="custom-physical">
                    {isFa ? 'ابعاد فیزیکی دلخواه (cm / mm)' : 'Custom Physical Size (cm / mm)'}
                  </option>
                </select>
              </div>

              {/* DPI Field + Quick Presets */}
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  <span>{isFa ? 'رزولوشن (DPI):' : 'Resolution (DPI):'}</span>
                  <div className="flex items-center gap-1" dir="ltr">
                    {IMAGE_EXPORT_DPI_PRESETS.filter((d) => [72, 150, 300, 600].includes(d)).map(
                      (preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setImageExportOptions({ dpi: preset })}
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums cursor-pointer ${
                            imageExportOptions.dpi === preset
                              ? 'bg-sky-600 text-white'
                              : 'bg-slate-200/80 text-slate-700 hover:bg-slate-300 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {preset}
                        </button>
                      )
                    )}
                  </div>
                </div>
                <input
                  type="number"
                  min={36}
                  max={1200}
                  step={1}
                  data-export-images-dpi
                  aria-label={isFa ? 'رزولوشن DPI' : 'DPI Resolution'}
                  dir="ltr"
                  value={imageExportOptions.dpi}
                  onChange={(e) =>
                    setImageExportOptions({
                      dpi: Math.max(36, Math.min(1200, Number(e.target.value) || 300)),
                    })
                  }
                  className={`${fieldCls} tabular-nums`}
                />
              </div>

              {/* Custom Pixel Dimensions Editor */}
              {imageExportOptions.sizeMode === 'custom-pixels' && (
                <div className="sm:col-span-2 grid grid-cols-[1fr_auto_1fr] items-end gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      {isFa ? 'عرض (پیکسل):' : 'Width (px):'}
                    </label>
                    <input
                      type="number"
                      min={16}
                      max={16384}
                      data-export-images-px-w
                      dir="ltr"
                      value={imageExportOptions.pixelWidth}
                      onChange={(e) => handlePixelWidthChange(Number(e.target.value))}
                      className={`${fieldCls} tabular-nums`}
                    />
                  </div>
                  <button
                    type="button"
                    data-export-images-lock-aspect
                    title={isFa ? 'قفل نسبت ابعاد' : 'Lock aspect ratio'}
                    onClick={() =>
                      setImageExportOptions({
                        lockAspectRatio: !imageExportOptions.lockAspectRatio,
                      })
                    }
                    className={`mb-0.5 flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer ${
                      imageExportOptions.lockAspectRatio
                        ? 'border-sky-500 bg-sky-50 text-sky-700 dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-300'
                        : 'border-slate-300 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-800'
                    }`}
                  >
                    {imageExportOptions.lockAspectRatio ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      {isFa ? 'ارتفاع (پیکسل):' : 'Height (px):'}
                    </label>
                    <input
                      type="number"
                      min={16}
                      max={16384}
                      data-export-images-px-h
                      dir="ltr"
                      value={imageExportOptions.pixelHeight}
                      onChange={(e) => handlePixelHeightChange(Number(e.target.value))}
                      className={`${fieldCls} tabular-nums`}
                    />
                  </div>
                </div>
              )}

              {/* Custom Physical Dimensions Editor */}
              {imageExportOptions.sizeMode === 'custom-physical' && (
                <div className="sm:col-span-2 grid grid-cols-[1fr_auto_1fr_auto] items-end gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      {isFa ? `عرض (${imageExportOptions.physicalUnit}):` : `Width (${imageExportOptions.physicalUnit}):`}
                    </label>
                    <input
                      type="number"
                      min={imageExportOptions.physicalUnit === 'mm' ? 5 : 0.5}
                      max={imageExportOptions.physicalUnit === 'mm' ? 5000 : 500}
                      step={imageExportOptions.physicalUnit === 'mm' ? 1 : 0.1}
                      data-export-images-phys-w
                      dir="ltr"
                      value={imageExportOptions.physicalWidth}
                      onChange={(e) => handlePhysicalWidthChange(Number(e.target.value))}
                      className={`${fieldCls} tabular-nums`}
                    />
                  </div>
                  <button
                    type="button"
                    data-export-images-lock-aspect
                    title={isFa ? 'قفل نسبت ابعاد' : 'Lock aspect ratio'}
                    onClick={() =>
                      setImageExportOptions({
                        lockAspectRatio: !imageExportOptions.lockAspectRatio,
                      })
                    }
                    className={`mb-0.5 flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer ${
                      imageExportOptions.lockAspectRatio
                        ? 'border-sky-500 bg-sky-50 text-sky-700 dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-300'
                        : 'border-slate-300 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-800'
                    }`}
                  >
                    {imageExportOptions.lockAspectRatio ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      {isFa ? `ارتفاع (${imageExportOptions.physicalUnit}):` : `Height (${imageExportOptions.physicalUnit}):`}
                    </label>
                    <input
                      type="number"
                      min={imageExportOptions.physicalUnit === 'mm' ? 5 : 0.5}
                      max={imageExportOptions.physicalUnit === 'mm' ? 5000 : 500}
                      step={imageExportOptions.physicalUnit === 'mm' ? 1 : 0.1}
                      data-export-images-phys-h
                      dir="ltr"
                      value={imageExportOptions.physicalHeight}
                      onChange={(e) => handlePhysicalHeightChange(Number(e.target.value))}
                      className={`${fieldCls} tabular-nums`}
                    />
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-800">
                    {(['cm', 'mm'] as const).map((unit) => (
                      <button
                        key={unit}
                        type="button"
                        onClick={() => handlePhysicalUnitChange(unit)}
                        className={`rounded-md px-2 py-1 text-[11px] font-bold uppercase cursor-pointer ${
                          imageExportOptions.physicalUnit === unit
                            ? 'bg-sky-600 text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {unit}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Color Mode & High Quality Smoothing */}
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {isFa ? 'حالت رنگ خروجی:' : 'Color Mode:'}
                </label>
                <select
                  data-export-images-color-mode
                  aria-label={isFa ? 'حالت رنگ خروجی' : 'Color Mode'}
                  value={imageExportOptions.colorMode}
                  onChange={(e) =>
                    setImageExportOptions({ colorMode: e.target.value as ImageExportColorMode })
                  }
                  className={fieldCls}
                >
                  <option value="original">
                    {isFa ? 'حالت اصلی (بدون تغییر رنگ)' : 'Original Color (No Effects)'}
                  </option>
                  <option value="grayscale">
                    {isFa ? 'سیاه‌وسفید خاکستری (Grayscale)' : 'Grayscale (8-bit)'}
                  </option>
                  <option value="bw">
                    {isFa ? 'سیاه‌وسفید خالص (متن/اسکن تیز)' : 'Black & White (High Contrast)'}
                  </option>
                </select>
              </div>

              <div className="flex items-end pb-1.5">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={imageExportOptions.highQuality}
                    onChange={(e) => setImageExportOptions({ highQuality: e.target.checked })}
                    className="accent-sky-600"
                  />
                  <span>
                    {isFa ? 'کیفیت بالا (هموارسازی متن و تصویر)' : 'High Quality (Anti-aliased)'}
                  </span>
                </label>
              </div>
            </div>

            {resolvedDims.wasClamped && (
              <div className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
                {isFa
                  ? 'برای جلوگیری از مصرف بیش‌ازحد حافظه، حداکثر ابعاد خروجی به‌صورت خودکار به سقف استاندارد (۸۱۹۲ پیکسل) متناسب‌سازی شد.'
                  : 'Pixel dimensions were automatically scaled within safe raster limits (8192 px max side).'}
              </div>
            )}
          </div>

          {/* Export Progress Bar */}
          {isExportingImages && (
            <div className="space-y-1.5 rounded-xl border border-sky-200 bg-sky-50/70 p-3 dark:border-sky-500/30 dark:bg-sky-500/10">
              <div className="flex items-center justify-between text-[11px] font-semibold text-sky-800 dark:text-sky-200">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {isFa ? 'در حال تبدیل صفحات به تصویر...' : 'Rendering pages to images...'}
                </span>
                <span className="tabular-nums">{exportImagesProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-sky-200 dark:bg-slate-800">
                <div
                  className="h-full bg-sky-600 transition-all duration-150"
                  style={{ width: `${Math.max(4, exportImagesProgress)}%` }}
                />
              </div>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {scopeResolution.outputCount === 0
                ? isFa
                  ? 'صفحه‌ای در این بازه یافت نشد'
                  : 'No pages match selected range'
                : isFa
                  ? `${scopeResolution.outputCount} تصویر آماده خروجی`
                  : `${scopeResolution.outputCount} image(s) ready to export`}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isExportingImages}
                onClick={() => setModalState('exportImages', false)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                {isFa ? 'انصراف' : 'Cancel'}
              </button>
              <button
                type="submit"
                data-export-images-submit
                disabled={isExportingImages || scopeResolution.outputCount === 0}
                className="flex items-center gap-1.5 rounded-xl bg-sky-600 px-5 py-2 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
              >
                {isExportingImages ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                <span>
                  {isFa
                    ? `ذخیره ${scopeResolution.outputCount} تصویر`
                    : `Export ${scopeResolution.outputCount} Image${scopeResolution.outputCount === 1 ? '' : 's'}`}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
