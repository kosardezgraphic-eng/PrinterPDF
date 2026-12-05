import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Binary,
  Blend,
  Bold,
  BookOpen,
  Boxes,
  ChevronDown,
  ClipboardCheck,
  ClipboardPaste,
  Columns2,
  Contrast,
  CopyPlus,
  Crop,
  Crosshair,
  Droplets,
  Eraser,
  Eye,
  FileDown,
  FilePlus2,
  FileSearch,
  FileStack,
  FlipHorizontal2,
  FolderOpen,
  FolderPlus,
  FolderX,
  Grid,
  Grid2x2Plus,
  Hash,
  ImagePlus,
  Layers,
  LayoutGrid,
  Magnet,
  Maximize2,
  MousePointer2,
  PackagePlus,
  PanelsTopLeft,
  Printer,
  Puzzle,
  RotateCcw,
  Ruler,
  Save,
  SaveAll,
  Scaling,
  Search,
  SlidersHorizontal,
  Square,
  Stamp,
  SunDim,
  SunMedium,
  Trash2,
  Type,
  Wand2,
} from 'lucide-react';
import type { PdfCompressionMode, PdfImageHandling } from '@shared/models';
import { useAppStore, type InspectorToolId } from '../store/useAppStore';
import { cellOccurrenceKey, computeImpositionSheets } from '../engine/layoutEngine';
import { resolvePageEffects } from '../engine/effectsPipeline';
import { checkPreflight } from '../engine/preflight';
import {
  ACCEPTED_DOCUMENT_INPUT_ACCEPT,
  ACCEPTED_IMAGE_INPUT_ACCEPT,
} from '../engine/pdfHelpers';
import { SettingsPresetMenu } from './SettingsPresets';
import { Tooltip } from './Tooltip';
import { t } from '../i18n/translations';

export type RibbonCategoryId = 'file' | 'layout' | 'tools' | 'view';

const PerspectiveCornersIcon: React.FC<{ className?: string }> = ({ className = 'h-3.5 w-3.5' }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <polygon points="5,4 19,6 21,20 3,18" />
    <circle cx="5" cy="4" r="1.6" fill="currentColor" />
    <circle cx="19" cy="6" r="1.6" fill="currentColor" />
    <circle cx="21" cy="20" r="1.6" fill="currentColor" />
    <circle cx="3" cy="18" r="1.6" fill="currentColor" />
  </svg>
);

export const TopToolRibbon: React.FC = () => {
  const {
    documents,
    pages,
    layout,
    effects,
    overlays,
    selectedOverlayId,
    activePageId,
    activeOccurrenceKey,
    editScope,
    settings,
    batchQueue,
    activeInspectorTool,
    inspectorCollapsed,
    canvasTool,
    eraseTool,
    snapEnabled,
    snapToGridEnabled,
    gridSizeMm,
    smartGuidesEnabled,
    showRulers,
    loupeEnabled,
    transparentMode,
    showPreflight,
    pdfExportOptions,
    isExportingPdf,
    exportProgress,
    isGeneratingPdfPreview,
    resetAllSettings,
    importFiles,
    importFromClipboard,
    addImageOverlayFiles,
    clearWorkspace,
    insertBlankPagesAfter,
    duplicatePages,
    makePagesArray,
    deletePages,
    setCanvasTool,
    setActiveInspectorTool,
    setEraseTool,
    setSnapEnabled,
    setSnapToGridEnabled,
    setGridSizeMm,
    setSmartGuidesEnabled,
    setShowRulers,
    setLoupeEnabled,
    setTransparentMode,
    setShowPreflight,
    triggerFitPage,
    addTextOverlay,
    addShapeOverlay,
    addNumberingOverlay,
    toggleMirrorPrint,
    updateEffects,
    applyEffectsToPages,
    applyEffectsToCell,
    openPageSetup,
    exportMergedOrImposedPdf,
    openPdfPreviewModal,
    setPdfExportOptions,
    savePspProject,
    openPspProjectFile,
    sendStudioSheetsToLithography,
    setModalState,
  } = useAppStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pictureInputRef = useRef<HTMLInputElement>(null);
  const pspInputRef = useRef<HTMLInputElement>(null);
  const arrayMenuRef = useRef<HTMLDivElement>(null);
  const [arrayMenuOpen, setArrayMenuOpen] = useState(false);
  const [customArrayCount, setCustomArrayCount] = useState('3');
  const [activeCategory, setActiveCategory] = useState<RibbonCategoryId>('file');

  useEffect(() => {
    const onAddFilesTrigger = () => {
      fileInputRef.current?.click();
    };
    window.addEventListener('printstudio:add-files', onAddFilesTrigger);
    return () => window.removeEventListener('printstudio:add-files', onAddFilesTrigger);
  }, []);

  useEffect(() => {
    if (!arrayMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (arrayMenuRef.current && !arrayMenuRef.current.contains(e.target as Node)) {
        setArrayMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setArrayMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [arrayMenuOpen]);

  const lang = settings.language;
  const isFa = lang === 'fa';
  const tr = t(lang);
  const labels = tr.shell.topRibbon;

  const targetPageIds = useMemo(() => {
    const highlighted = pages.filter((p) => p.isHighlighted).map((p) => p.id);
    if (highlighted.length > 0) return highlighted;
    const active = useAppStore.getState().activePageId;
    if (active) return [active];
    return pages.length > 0 ? [pages[0].id] : [];
  }, [pages]);

  const outputSheets = useMemo(() => computeImpositionSheets(pages, layout), [pages, layout]);
  const preflightIssues = useMemo(
    () => checkPreflight(pages, documents, outputSheets, effects),
    [pages, documents, outputSheets, effects]
  );

  const selectTool = (tool: InspectorToolId) => {
    if (tool !== 'eraser' && eraseTool !== 'off') {
      setEraseTool('off');
    }
    if (tool !== 'crop' && (canvasTool === 'crop' || canvasTool === 'perspective-crop')) {
      setCanvasTool('move');
    }
    setActiveInspectorTool(tool);
  };

  const isToolActive = (tool: InspectorToolId) =>
    !inspectorCollapsed && activeInspectorTool === tool;

  const effectTargetPage =
    pages.find((p) => p.id === activePageId) ??
    pages.find((p) => p.isHighlighted) ??
    pages[0];
  const activeScope = effects.scope === 'all' ? 'all' : editScope;
  const isStepAndRepeat = layout.placementMode === 'step-and-repeat';
  const targetOccKey =
    effectTargetPage && isStepAndRepeat
      ? activeOccurrenceKey ?? cellOccurrenceKey(effectTargetPage.id, 'step-and-repeat', 0, 0)
      : null;
  const effectMode: 'cell' | 'selected' | 'all' =
    activeScope === 'all'
      ? 'all'
      : isStepAndRepeat && activeScope === 'current' && targetOccKey
        ? 'cell'
        : 'selected';
  const effectPageIds =
    activeScope === 'current' && !isStepAndRepeat
      ? effectTargetPage
        ? [effectTargetPage.id]
        : []
      : targetPageIds;
  const activeCellEffects =
    effectMode === 'cell' && targetOccKey
      ? layout.cellOverrides?.[targetOccKey]?.effects
      : undefined;
  const resolvedFx =
    effectTargetPage && effectMode !== 'all'
      ? resolvePageEffects(effectTargetPage, effects, activeCellEffects)
      : null;

  const shownGrayscale = resolvedFx ? resolvedFx.effectiveGrayscale : effects.grayscale;
  const shownBlackAndWhite = resolvedFx ? resolvedFx.effectiveBlackAndWhite : effects.blackAndWhite;
  const shownThreshold = resolvedFx ? resolvedFx.threshold : effects.threshold;
  const shownBlackText = resolvedFx ? resolvedFx.blackText : effects.blackText;
  const shownBrightness = resolvedFx ? resolvedFx.brightness : effects.brightness;
  const shownContrast = resolvedFx ? resolvedFx.contrast : effects.contrast;
  const shownGamma = resolvedFx ? resolvedFx.gamma : effects.gamma;

  const commitVisualEffect = (
    patch: Partial<{
      grayscale: boolean;
      blackAndWhite: boolean;
      threshold: number;
      blackText: boolean;
      brightness: number;
      contrast: number;
      gamma: number;
    }>,
    recordUndo = false
  ) => {
    if (effectMode === 'all') {
      updateEffects(patch, recordUndo);
      return;
    }
    const scopedPatch = {
      ...(patch.grayscale !== undefined ? { grayscale: patch.grayscale } : {}),
      ...(patch.blackAndWhite !== undefined ? { threshold: patch.blackAndWhite } : {}),
      ...(patch.threshold !== undefined ? { thresholdValue: patch.threshold } : {}),
      ...(patch.blackText !== undefined ? { blackText: patch.blackText } : {}),
      ...(patch.brightness !== undefined ? { brightness: patch.brightness } : {}),
      ...(patch.contrast !== undefined ? { contrast: patch.contrast } : {}),
      ...(patch.gamma !== undefined ? { gamma: patch.gamma } : {}),
    };
    if (effectMode === 'cell' && effectTargetPage && targetOccKey) {
      applyEffectsToCell(effectTargetPage.id, targetOccKey, scopedPatch, recordUndo);
      return;
    }
    if (effectPageIds.length > 0) {
      applyEffectsToPages(effectPageIds, scopedPatch, recordUndo);
    }
  };

  const hasActiveEffects =
    effects.invert ||
    shownGrayscale ||
    shownBlackAndWhite ||
    shownBlackText ||
    shownBrightness !== 0 ||
    shownContrast !== 0 ||
    Math.abs(shownGamma - 1) > 0.05 ||
    Boolean(effects.shadowBalance?.enabled) ||
    pages.some((p) => p.isHighlighted && (p.overrides?.invert || p.overrides?.shadowBalance?.enabled));

  const hasInvertEffect =
    effects.invert || pages.some((p) => p.isHighlighted && p.overrides?.invert);

  const handleTextClick = () => {
    const hasText = overlays.some((o) => o.kind === 'text');
    if (!hasText && pages.length > 0) {
      addTextOverlay();
    }
    selectTool('text');
  };

  const handleShapesClick = () => {
    const hasShape = overlays.some((o) => o.kind === 'shape');
    if (!hasShape && pages.length > 0) {
      addShapeOverlay('rectangle');
    }
    selectTool('shape');
  };

  const handleNumberingClick = () => {
    const hasNum = overlays.some((o) => o.kind === 'numbering');
    if (!hasNum && pages.length > 0 && !useAppStore.getState().pageNumbering.enabled) {
      addNumberingOverlay(false);
    }
    selectTool('numbering');
  };

  const handleImageClick = () => {
    const hasImgOverlay = overlays.some((o) => o.kind === 'image');
    const selectedIsImg = overlays.some(
      (o) => o.id === selectedOverlayId && o.kind === 'image'
    );
    if (!hasImgOverlay || selectedIsImg) {
      selectTool('image');
      if (!hasImgOverlay) pictureInputRef.current?.click();
      return;
    }
    selectTool('image');
  };

  const handleEraserClick = () => {
    if (eraseTool === 'off') {
      setCanvasTool('move');
      setEraseTool('brush');
      setActiveInspectorTool('eraser');
    } else if (isToolActive('eraser')) {
      setEraseTool('off');
    } else {
      setActiveInspectorTool('eraser');
    }
  };

  const handleSelectMoveClick = () => {
    setEraseTool('off');
    setCanvasTool('move');
  };

  const handleCropClick = () => {
    setEraseTool('off');
    if (canvasTool === 'crop') {
      setCanvasTool('move');
    } else {
      setCanvasTool('crop');
      selectTool('crop');
    }
  };

  const handlePerspectiveCropClick = () => {
    setEraseTool('off');
    if (canvasTool === 'perspective-crop') {
      setCanvasTool('move');
    } else {
      setCanvasTool('perspective-crop');
      selectTool('crop');
    }
  };

  const ribbonBtnClass = (active: boolean) =>
    `relative flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
      active
        ? 'border-sky-500 bg-sky-50 text-sky-700 shadow-xs dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
    }`;

  const quickPinBtnClass = (active: boolean) =>
    `relative flex h-6 items-center gap-1 rounded-md border px-1.5 text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
      active
        ? 'border-sky-500 bg-sky-50 text-sky-700 shadow-xs dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200 dark:hover:bg-slate-700'
    }`;

  const categories: Array<{ id: RibbonCategoryId; label: string }> = [
    { id: 'file', label: labels.catFile },
    { id: 'layout', label: labels.catLayout },
    { id: 'tools', label: labels.catTools },
    { id: 'view', label: labels.catView },
  ];

  const shortAddLabel = isFa ? 'افزودن فایل' : 'Add Files';
  const shortPasteLabel = isFa ? 'چسباندن' : 'Paste';
  const shortSelectMoveLabel = isFa ? 'انتخاب و جابه‌جایی' : 'Select & Move';
  const shortPerspectiveLabel = isFa ? 'رفع کجی' : 'Perspective';
  const shortAutoPackLabel = isFa ? 'چیدمان ابعاد' : 'Auto-Pack';

  return (
    <div
      data-top-tool-ribbon
      className="flex w-full flex-col border-b border-slate-200 bg-white text-slate-900 shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
    >
      {/* Hidden file inputs for Add Docs and Insert Image Overlay */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ACCEPTED_DOCUMENT_INPUT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const list = e.target.files ? Array.from(e.target.files) : [];
          if (list.length > 0) void importFiles(list);
          e.target.value = '';
        }}
      />
      <input
        ref={pictureInputRef}
        type="file"
        multiple
        accept={ACCEPTED_IMAGE_INPUT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const list = e.target.files ? Array.from(e.target.files) : [];
          if (list.length > 0) {
            void addImageOverlayFiles(list);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={pspInputRef}
        type="file"
        accept=".psp,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void openPspProjectFile(f);
          e.target.value = '';
        }}
      />

      {/* TOP STRIP: 4 Category Tabs + Always-Visible Quick-Access High-Frequency Tools */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/90 px-2.5 py-1 dark:border-slate-800 dark:bg-slate-950/50">
        {/* 4 Category Tabs */}
        <div
          role="tablist"
          aria-label={isFa ? 'دسته‌بندی ابزارها' : 'Ribbon Categories'}
          data-ribbon-category-tabs
          className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900"
        >
          {categories.map((cat) => {
            const active = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-ribbon-category={cat.id}
                onClick={() => setActiveCategory(cat.id)}
                className={`rounded-md px-3 py-1 text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-sky-600 text-white shadow-xs dark:bg-sky-500'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>

        {/* Always-Visible Quick-Access Strip for Frequently Used Tools */}
        <div
          data-ribbon-quick-access
          aria-label={isFa ? 'دسترسی سریع ابزارهای پرکاربرد' : 'Quick Access Frequent Tools'}
          className="flex flex-wrap items-center gap-1"
        >
          <span className="hidden xl:inline px-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500">
            {isFa ? 'دسترسی سریع:' : 'Quick:'}
          </span>

          <button
            type="button"
            data-ribbon-quick="reset"
            onClick={() => resetAllSettings()}
            title={
              isFa
                ? 'بازگردانی تمام تنظیمات به پیش‌فرض (Alt+F6)'
                : 'Reset all sheet settings to defaults (Alt+F6)'
            }
            aria-label={labels.reset}
            className={quickPinBtnClass(false)}
          >
            <RotateCcw className="h-3 w-3 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
            <span>{labels.reset}</span>
          </button>

          <button
            type="button"
            data-ribbon-pinned="select-move"
            aria-pressed={canvasTool === 'move' && eraseTool === 'off'}
            onClick={handleSelectMoveClick}
            title={labels.selectMoveResize}
            className={quickPinBtnClass(canvasTool === 'move' && eraseTool === 'off')}
          >
            <MousePointer2 className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>{shortSelectMoveLabel}</span>
          </button>

          <button
            type="button"
            data-ribbon-pinned="crop"
            aria-pressed={canvasTool === 'crop'}
            onClick={handleCropClick}
            title={labels.crop}
            className={quickPinBtnClass(canvasTool === 'crop')}
          >
            <Crop className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <span>{labels.crop}</span>
          </button>

          <button
            type="button"
            data-ribbon-pinned="perspective-crop"
            aria-pressed={canvasTool === 'perspective-crop'}
            onClick={handlePerspectiveCropClick}
            title={labels.perspectiveCrop}
            className={quickPinBtnClass(canvasTool === 'perspective-crop')}
          >
            <PerspectiveCornersIcon className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span>{shortPerspectiveLabel}</span>
          </button>

          <button
            type="button"
            data-ribbon-pinned="effects"
            aria-pressed={isToolActive('effects')}
            onClick={() => selectTool('effects')}
            title={labels.effects}
            className={quickPinBtnClass(isToolActive('effects'))}
          >
            <Wand2 className="h-3.5 w-3.5 text-fuchsia-600 dark:text-fuchsia-400 shrink-0" aria-hidden="true" />
            <span>{labels.effects}</span>
            {hasActiveEffects && (
              <span
                className={`h-2 w-2 rounded-full ${hasInvertEffect ? 'bg-fuchsia-500' : 'bg-amber-500'}`}
                aria-hidden="true"
              />
            )}
          </button>

          <button
            type="button"
            data-ribbon-pinned="custom-layout"
            aria-pressed={isToolActive('layout')}
            onClick={() => selectTool('layout')}
            title={labels.customLayout}
            className={quickPinBtnClass(isToolActive('layout'))}
          >
            <LayoutGrid className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>{labels.customLayout}</span>
          </button>

          <button
            type="button"
            data-ribbon-pinned="margins"
            aria-pressed={isToolActive('margins')}
            onClick={() => selectTool('margins')}
            title={labels.margins}
            className={quickPinBtnClass(isToolActive('margins'))}
          >
            <Columns2 className="h-3 w-3 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>{labels.margins}</span>
          </button>

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-0.5 shrink-0" aria-hidden="true" />

          {/* Compact Direct Visual Adjustments in Quick Section */}
          <div
            data-ribbon-quick-adjustments
            className="flex flex-wrap items-center gap-1"
          >
            <button
              type="button"
              data-ribbon-quick="grayscale"
              aria-label={isFa ? 'سیاه‌وسفید (Grayscale)' : 'Grayscale'}
              aria-pressed={shownGrayscale}
              title={isFa ? 'سیاه‌وسفید (Grayscale)' : 'Grayscale'}
              onClick={() => commitVisualEffect({ grayscale: !shownGrayscale }, true)}
              className={quickPinBtnClass(shownGrayscale)}
            >
              <Blend className="h-3 w-3 text-slate-600 dark:text-slate-300 shrink-0" aria-hidden="true" />
              <span>{isFa ? 'سیاه‌وسفید' : 'Grayscale'}</span>
            </button>

            <button
              type="button"
              data-ribbon-quick="black-text"
              aria-label={isFa ? 'تثبیت متن مشکی (Black Text)' : 'Black Text'}
              aria-pressed={shownBlackText}
              title={isFa ? 'تثبیت متن مشکی (Black Text)' : 'Black Text'}
              onClick={() => commitVisualEffect({ blackText: !shownBlackText }, true)}
              className={quickPinBtnClass(shownBlackText)}
            >
              <Bold className="h-3 w-3 text-slate-800 dark:text-slate-100 shrink-0" aria-hidden="true" />
              <span>{isFa ? 'متن مشکی' : 'Black Text'}</span>
            </button>

            <div className="flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-white px-0.5 dark:border-slate-700 dark:bg-slate-800/90 shrink-0">
              <button
                type="button"
                data-ribbon-quick="bw-threshold"
                aria-label={isFa ? 'آستانه تک‌بیتی (B&W Threshold)' : 'B&W Threshold'}
                aria-pressed={shownBlackAndWhite}
                title={isFa ? 'آستانه تک‌بیتی (B&W Threshold)' : 'B&W Threshold'}
                onClick={() => commitVisualEffect({ blackAndWhite: !shownBlackAndWhite }, true)}
                className={`flex h-5 items-center gap-1 rounded px-1.5 text-[10px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  shownBlackAndWhite
                    ? 'bg-sky-100 text-sky-800 dark:bg-sky-500/25 dark:text-sky-200'
                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Binary className="h-3 w-3 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                <span>{isFa ? 'آستانه B&W' : 'B&W Threshold'}</span>
              </button>
              {shownBlackAndWhite && (
                <div className="flex items-center gap-1 pr-1">
                  <input
                    data-ribbon-quick-slider="threshold"
                    aria-label={isFa ? 'مقدار آستانه تک‌بیتی (سریع)' : 'Quick B&W Threshold value'}
                    type="range"
                    min={30}
                    max={230}
                    value={shownThreshold}
                    onChange={(e) => commitVisualEffect({ threshold: Number(e.target.value) })}
                    className="h-1 w-11 accent-sky-500 cursor-pointer"
                  />
                  <output className="w-5 text-end font-mono text-[9.5px] font-bold tabular-nums text-sky-700 dark:text-sky-300">
                    {shownThreshold}
                  </output>
                </div>
              )}
            </div>

            <label
              title={isFa ? 'تنظیم روشنایی (دبل‌کلیک برای بازنشانی)' : 'Brightness (double-click value to reset)'}
              className="flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-[10px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200 shrink-0"
            >
              <SunMedium className="h-3 w-3 text-amber-500 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">{isFa ? 'روشنایی' : 'Brightness'}</span>
              <input
                data-ribbon-quick-slider="brightness"
                aria-label={isFa ? 'روشنایی (سریع)' : 'Quick Brightness'}
                type="range"
                min={-60}
                max={60}
                value={shownBrightness}
                onChange={(e) => commitVisualEffect({ brightness: Number(e.target.value) })}
                className="h-1 w-11 accent-sky-500 cursor-pointer"
              />
              <output
                onDoubleClick={() => commitVisualEffect({ brightness: 0 }, true)}
                className="w-5 text-end font-mono text-[9.5px] font-bold tabular-nums text-sky-700 dark:text-sky-300"
              >
                {shownBrightness}
              </output>
            </label>

            <label
              title={isFa ? 'تنظیم کنتراست (دبل‌کلیک برای بازنشانی)' : 'Contrast (double-click value to reset)'}
              className="flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-[10px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200 shrink-0"
            >
              <Contrast className="h-3 w-3 text-violet-500 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">{isFa ? 'کنتراست' : 'Contrast'}</span>
              <input
                data-ribbon-quick-slider="contrast"
                aria-label={isFa ? 'کنتراست (سریع)' : 'Quick Contrast'}
                type="range"
                min={-60}
                max={80}
                value={shownContrast}
                onChange={(e) => commitVisualEffect({ contrast: Number(e.target.value) })}
                className="h-1 w-11 accent-sky-500 cursor-pointer"
              />
              <output
                onDoubleClick={() => commitVisualEffect({ contrast: 0 }, true)}
                className="w-5 text-end font-mono text-[9.5px] font-bold tabular-nums text-sky-700 dark:text-sky-300"
              >
                {shownContrast}
              </output>
            </label>

            <label
              title={isFa ? 'تنظیم گاما (دبل‌کلیک برای بازنشانی)' : 'Gamma (double-click value to reset)'}
              className="flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-[10px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200 shrink-0"
            >
              <Droplets className="h-3 w-3 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">{isFa ? 'گاما' : 'Gamma'}</span>
              <input
                data-ribbon-quick-slider="gamma"
                aria-label={isFa ? 'گاما (سریع)' : 'Quick Gamma'}
                type="range"
                min={0.4}
                max={2.4}
                step={0.1}
                value={shownGamma}
                onChange={(e) => commitVisualEffect({ gamma: Number(e.target.value) })}
                className="h-1 w-11 accent-sky-500 cursor-pointer"
              />
              <output
                onDoubleClick={() => commitVisualEffect({ gamma: 1 }, true)}
                className="w-5 text-end font-mono text-[9.5px] font-bold tabular-nums text-sky-700 dark:text-sky-300"
              >
                {shownGamma.toFixed(1)}
              </output>
            </label>
          </div>
        </div>
      </div>

      {/* CATEGORY PANELS: Only active tab is shown cleanly; every button has icon + label beside it */}
      <div className="px-2.5 py-1.5">
        {/* TAB 1: FILE */}
        <div
          role="tabpanel"
          data-ribbon-category-panel="file"
          aria-hidden={activeCategory !== 'file'}
          className={activeCategory === 'file' ? 'flex flex-wrap items-center gap-1.5' : 'hidden'}
        >
          <Tooltip
            label={isFa ? 'بازگردانی تمام تنظیمات به پیش‌فرض' : 'Reset all sheet settings to defaults'}
            shortcut="Alt+F6"
            side="bottom"
          >
            <button
              type="button"
              data-ribbon-action="reset"
              onClick={() => resetAllSettings()}
              className={ribbonBtnClass(false)}
            >
              <RotateCcw className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
              <span>{labels.reset}</span>
            </button>
          </Tooltip>

          <SettingsPresetMenu />

          <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" aria-hidden="true" />

          <Tooltip label={labels.add} shortcut="Ctrl+O" side="bottom">
            <button
              type="button"
              data-ribbon-action="add-files"
              aria-label={labels.add}
              title={`${labels.add} (Ctrl+O)`}
              onClick={() => fileInputRef.current?.click()}
              className={ribbonBtnClass(false)}
            >
              <FolderPlus className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              <span>{shortAddLabel}</span>
            </button>
          </Tooltip>

          <Tooltip label={labels.pasteClipboard} shortcut="Ctrl+V" side="bottom">
            <button
              type="button"
              data-ribbon-action="paste-clipboard"
              aria-label={labels.pasteClipboard}
              title={`${labels.pasteClipboard} (Ctrl+V)`}
              onClick={() => void importFromClipboard({ target: 'document' })}
              className={ribbonBtnClass(false)}
            >
              <ClipboardPaste className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>{shortPasteLabel}</span>
            </button>
          </Tooltip>

          <Tooltip label={labels.blankPage} shortcut="Shift+Insert" side="bottom">
            <button
              type="button"
              data-ribbon-action="blank-page"
              aria-label={labels.blankPage}
              title={`${labels.blankPage} (Shift+Insert)`}
              onClick={() => insertBlankPagesAfter(targetPageIds)}
              className={ribbonBtnClass(false)}
            >
              <FilePlus2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>{labels.blankPage}</span>
            </button>
          </Tooltip>

          {/* Duplicate Page + Array Dropdown */}
          <div ref={arrayMenuRef} className="relative flex items-center shrink-0">
            <Tooltip label={labels.duplicatePage} shortcut="Ctrl+D" side="bottom">
              <button
                type="button"
                data-ribbon-action="duplicate-page"
                title={`${labels.duplicatePage} (Ctrl+D)`}
                disabled={targetPageIds.length === 0}
                onClick={() => duplicatePages(targetPageIds)}
                className="flex h-8 items-center gap-1.5 rounded-s-md border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-white disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
              >
                <CopyPlus className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                <span>{labels.duplicatePage}</span>
              </button>
            </Tooltip>
            <button
              type="button"
              data-ribbon-action="duplicate-array-menu"
              aria-label={isFa ? 'تکرار آرایه‌ای و تعداد سفارشی' : 'Array copies & custom count'}
              aria-expanded={arrayMenuOpen}
              title={isFa ? 'انتخاب تعداد تکرار یا عدد سفارشی' : 'Choose repeat presets or custom count'}
              disabled={targetPageIds.length === 0}
              onClick={() => setArrayMenuOpen((v) => !v)}
              className="flex h-8 items-center justify-center rounded-e-md border border-s-0 border-slate-200 bg-slate-50 px-1.5 text-slate-600 hover:bg-white disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer"
            >
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {arrayMenuOpen && (
              <div
                data-duplicate-array-menu
                className="absolute top-full start-0 z-50 mt-1 w-48 rounded-lg border border-slate-200 bg-white p-1.5 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-900"
              >
                {[2, 4, 8, 16].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    data-duplicate-preset={cnt}
                    onClick={() => {
                      makePagesArray(targetPageIds, cnt);
                      setArrayMenuOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded px-2 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      <Grid2x2Plus className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
                      <span>{isFa ? `آرایه ×${cnt}` : `Array ×${cnt}`}</span>
                    </span>
                  </button>
                ))}
                <div className="my-1 h-px bg-slate-200 dark:bg-slate-800" />
                <form
                  className="flex flex-col gap-1.5 px-1 py-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parsed = Number.parseInt(customArrayCount, 10);
                    const clamped = Number.isFinite(parsed) ? Math.max(2, Math.min(100, parsed)) : 2;
                    makePagesArray(targetPageIds, clamped);
                    setArrayMenuOpen(false);
                  }}
                >
                  <label className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    {isFa ? 'تعداد سفارشی (۲ تا ۱۰۰):' : 'Custom count (2–100):'}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={2}
                      max={100}
                      data-duplicate-custom-input
                      aria-label={isFa ? 'تعداد سفارشی تکثیر' : 'Custom duplicate count'}
                      value={customArrayCount}
                      onChange={(e) => setCustomArrayCount(e.target.value)}
                      className="h-7 min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      data-duplicate-custom-apply
                      className="h-7 shrink-0 rounded bg-sky-600 px-2.5 text-[11px] font-bold text-white hover:bg-sky-500 cursor-pointer"
                    >
                      {isFa ? 'اعمال' : 'Apply'}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>

          <Tooltip label={labels.deletePage} shortcut="Delete" side="bottom">
            <button
              type="button"
              data-ribbon-action="delete-page"
              aria-label={labels.deletePage}
              title={`${labels.deletePage} (Delete)`}
              disabled={targetPageIds.length === 0}
              onClick={() => deletePages(targetPageIds)}
              className={ribbonBtnClass(false)}
            >
              <Trash2 className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
              <span>{labels.deletePage}</span>
            </button>
          </Tooltip>

          <Tooltip label={labels.closeAll} shortcut="Ctrl+W" side="bottom">
            <button
              type="button"
              data-ribbon-action="close-all"
              aria-label={labels.closeAll}
              title={`${labels.closeAll} (Ctrl+W)`}
              disabled={documents.length === 0 && pages.length === 0 && overlays.length === 0}
              onClick={() => clearWorkspace()}
              className={ribbonBtnClass(false)}
            >
              <FolderX className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
              <span>{labels.closeAll}</span>
            </button>
          </Tooltip>

          <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" aria-hidden="true" />

          <Tooltip label={isFa ? 'باز کردن فایل پروژه (.psp)' : 'Open .psp project'} shortcut="Ctrl+Shift+O" side="bottom">
            <button
              type="button"
              data-ribbon-action="open-project"
              aria-label={isFa ? 'باز کردن پروژه (.psp)' : 'Open project (.psp)'}
              title={isFa ? 'باز کردن فایل پروژه (.psp) — Ctrl+Shift+O' : 'Open project (.psp) — Ctrl+Shift+O'}
              onClick={() => pspInputRef.current?.click()}
              className={ribbonBtnClass(false)}
            >
              <FolderOpen className="h-4 w-4 text-amber-500 shrink-0" aria-hidden="true" />
              <span>{isFa ? 'باز کردن پروژه' : 'Open .psp'}</span>
            </button>
          </Tooltip>

          <Tooltip label={isFa ? 'ذخیره پروژه' : 'Save project'} shortcut="Ctrl+Shift+S" side="bottom">
            <button
              type="button"
              data-ribbon-quick="save-project"
              aria-label={isFa ? 'ذخیره پروژه (.psp)' : 'Save project (.psp)'}
              title={isFa ? 'ذخیره پروژه (.psp) — Ctrl+Shift+S' : 'Save project (.psp) — Ctrl+Shift+S'}
              onClick={() => savePspProject()}
              className={ribbonBtnClass(false)}
            >
              <Save className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>{isFa ? 'ذخیره پروژه' : 'Save .psp'}</span>
            </button>
          </Tooltip>

          <Tooltip label={labels.saveAs} side="bottom">
            <button
              type="button"
              data-ribbon-action="save-as"
              aria-label={labels.saveAs}
              title={isFa ? 'ذخیره با نام و فرمت دلخواه (.pdf / .psp)' : 'Save As custom filename (.pdf / .psp)'}
              onClick={() => setModalState('saveAs', true)}
              className={ribbonBtnClass(false)}
            >
              <SaveAll className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>{labels.saveAs}</span>
            </button>
          </Tooltip>

          <Tooltip label={labels.saveAsPdf} shortcut="Ctrl+S" side="bottom">
            <button
              type="button"
              data-ribbon-action="save-as-pdf"
              title={`${labels.saveAsPdf} (Ctrl+S)`}
              disabled={isExportingPdf}
              onClick={() => void exportMergedOrImposedPdf(false)}
              className={ribbonBtnClass(false)}
            >
              <FileDown className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">
                {isExportingPdf && !isGeneratingPdfPreview && exportProgress > 0
                  ? `${exportProgress}%`
                  : labels.saveAsPdf}
              </span>
            </button>
          </Tooltip>

          <Tooltip label={labels.viewPdf} side="bottom">
            <button
              type="button"
              data-ribbon-action="view-pdf"
              disabled={isGeneratingPdfPreview || isExportingPdf}
              onClick={() => void openPdfPreviewModal()}
              className={ribbonBtnClass(false)}
            >
              <FileSearch className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">
                {isGeneratingPdfPreview && exportProgress > 0 ? `${exportProgress}%` : labels.viewPdf}
              </span>
            </button>
          </Tooltip>

          <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            data-ribbon-tool="pdf"
            aria-label={labels.pdfTools}
            aria-pressed={isToolActive('pdf')}
            onClick={() => selectTool('pdf')}
            className={ribbonBtnClass(isToolActive('pdf'))}
          >
            <FileStack className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>{labels.pdfTools}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="batch"
            aria-label={labels.batch}
            aria-pressed={isToolActive('batch')}
            onClick={() => selectTool('batch')}
            className={ribbonBtnClass(isToolActive('batch'))}
          >
            <Boxes className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{labels.batch}</span>
            {batchQueue.length > 0 && (
              <span className="rounded-full bg-sky-600 px-1.5 text-[10px] font-bold text-white tabular-nums">
                {batchQueue.length}
              </span>
            )}
          </button>

          <Tooltip
            label={isFa ? 'ارسال شیت‌های استودیو به بخش لیتوگرافی' : 'Send Studio Sheets to Lithography'}
            side="bottom"
          >
            <button
              type="button"
              data-ribbon-action="send-to-lithography"
              disabled={pages.every((p) => !p.selectedForPrint) || isExportingPdf}
              onClick={() => void sendStudioSheetsToLithography('all')}
              className="flex h-8 items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-45 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200 dark:hover:bg-amber-950/50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>{isFa ? 'ارسال به لیتوگرافی' : 'To Litho'}</span>
            </button>
          </Tooltip>

          <select
            aria-label={isFa ? 'کیفیت تصاویر PDF' : 'PDF image resolution'}
            data-pdf-image-handling
            value={pdfExportOptions.imageHandling}
            onChange={(e) =>
              setPdfExportOptions({ imageHandling: e.target.value as PdfImageHandling })
            }
            className="h-8 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 cursor-pointer"
          >
            <option value="preserve">{labels.imagePreserve}</option>
            <option value="downsample-300">{labels.imageDownsample300}</option>
            <option value="downsample-150">{labels.imageDownsample150}</option>
          </select>

          <select
            aria-label={isFa ? 'میزان فشرده‌سازی PDF' : 'PDF compression level'}
            data-pdf-compression
            value={pdfExportOptions.compression}
            onChange={(e) =>
              setPdfExportOptions({ compression: e.target.value as PdfCompressionMode })
            }
            className="h-8 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 cursor-pointer"
          >
            <option value="lossless">{labels.compLossless}</option>
            <option value="balanced">{labels.compBalanced}</option>
            <option value="compact">{labels.compCompact}</option>
          </select>
        </div>

        {/* TAB 2: LAYOUT */}
        <div
          role="tabpanel"
          data-ribbon-category-panel="layout"
          aria-hidden={activeCategory !== 'layout'}
          className={activeCategory === 'layout' ? 'flex flex-wrap items-center gap-1.5' : 'hidden'}
        >
          <button
            type="button"
            data-ribbon-tool="custom-layout"
            aria-label={labels.customLayout}
            aria-pressed={isToolActive('layout')}
            onClick={() => selectTool('layout')}
            className={ribbonBtnClass(isToolActive('layout'))}
          >
            <LayoutGrid className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>{labels.customLayout}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="auto-pack"
            aria-label={labels.autoPack}
            aria-pressed={isToolActive('layout')}
            onClick={() => {
              selectTool('layout');
              requestAnimationFrame(() => {
                document.querySelector<HTMLInputElement>('[data-auto-pack-width]')?.focus();
              });
            }}
            className={ribbonBtnClass(isToolActive('layout'))}
          >
            <PackagePlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>{shortAutoPackLabel}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="margins"
            aria-label={labels.margins}
            aria-pressed={isToolActive('margins')}
            onClick={() => selectTool('margins')}
            className={ribbonBtnClass(isToolActive('margins'))}
          >
            <Columns2 className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>{labels.margins}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="margin-canvas"
            aria-label={labels.marginTool}
            aria-pressed={canvasTool === 'layout'}
            onClick={() => {
              setCanvasTool('layout');
              selectTool('margins');
            }}
            className={ribbonBtnClass(canvasTool === 'layout')}
          >
            <PanelsTopLeft className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{labels.marginTool}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="page-setup"
            aria-label={isFa ? 'تنظیمات کامل صفحه' : 'Page Setup'}
            onClick={() => openPageSetup('margins')}
            className={ribbonBtnClass(false)}
          >
            <SlidersHorizontal className="h-4 w-4 text-slate-600 dark:text-slate-300 shrink-0" aria-hidden="true" />
            <span>{isFa ? 'تنظیمات صفحه' : 'Page Setup'}</span>
          </button>

          <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            data-ribbon-tool="booklet"
            aria-pressed={isToolActive('booklet') || Boolean(layout.booklet?.enabled)}
            onClick={() => selectTool('booklet')}
            className={ribbonBtnClass(isToolActive('booklet') || Boolean(layout.booklet?.enabled))}
          >
            <BookOpen className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>{labels.booklet}</span>
          </button>

          <Tooltip
            label={
              isFa
                ? 'چاپ پوستر (تقسیم برگه بزرگ به چند برگه پازلی)'
                : 'Poster tiling (split large pages across multiple sheets)'
            }
            side="bottom"
          >
            <button
              type="button"
              data-ribbon-tool="poster"
              aria-pressed={
                isToolActive('poster') ||
                Boolean(layout.poster?.enabled && !layout.booklet?.enabled)
              }
              onClick={() => selectTool('poster')}
              className={ribbonBtnClass(
                isToolActive('poster') ||
                  Boolean(layout.poster?.enabled && !layout.booklet?.enabled)
              )}
            >
              <Puzzle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>{labels.poster}</span>
            </button>
          </Tooltip>

          <Tooltip
            label={
              isFa
                ? 'چاپ معکوس آینه‌ای (Mirror) — مناسب تی‌شرت، لیوان و ترانسفر حرارتی'
                : 'Mirror Print — flip horizontally for T-shirt, mug & heat-transfer printing'
            }
            side="bottom"
          >
            <button
              type="button"
              data-ribbon-tool="mirror-print"
              aria-pressed={Boolean(layout.mirrorPrint)}
              title={
                isFa
                  ? 'چاپ معکوس آینه‌ای (Mirror) برای تی‌شرت، لیوان و ترانسفر'
                  : 'Mirror Print (T-shirt, Mug & Transfer)'
              }
              onClick={() => toggleMirrorPrint()}
              className={ribbonBtnClass(Boolean(layout.mirrorPrint))}
            >
              <FlipHorizontal2 className="h-4 w-4 text-fuchsia-600 dark:text-fuchsia-400 shrink-0" aria-hidden="true" />
              <span>{isFa ? 'آینه‌ای' : 'Mirror'}</span>
            </button>
          </Tooltip>
        </div>

        {/* TAB 3: TOOLS */}
        <div
          role="tabpanel"
          data-ribbon-category-panel="tools"
          aria-hidden={activeCategory !== 'tools'}
          className={activeCategory === 'tools' ? 'flex flex-wrap items-center gap-1.5' : 'hidden'}
        >
          <Tooltip label={labels.selectMoveResize} side="bottom">
            <button
              type="button"
              data-ribbon-tool="select-move"
              aria-label={labels.selectMoveResize}
              aria-pressed={canvasTool === 'move' && eraseTool === 'off'}
              onClick={handleSelectMoveClick}
              className={ribbonBtnClass(canvasTool === 'move' && eraseTool === 'off')}
            >
              <MousePointer2 className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              <span>{shortSelectMoveLabel}</span>
            </button>
          </Tooltip>

          <Tooltip label={labels.crop} side="bottom">
            <button
              type="button"
              data-ribbon-tool="crop"
              aria-label={labels.crop}
              aria-pressed={canvasTool === 'crop'}
              onClick={handleCropClick}
              className={ribbonBtnClass(canvasTool === 'crop')}
            >
              <Crop className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>{labels.crop}</span>
            </button>
          </Tooltip>

          <Tooltip label={labels.perspectiveCrop} side="bottom">
            <button
              type="button"
              data-ribbon-tool="perspective-crop"
              aria-label={labels.perspectiveCrop}
              aria-pressed={canvasTool === 'perspective-crop'}
              onClick={handlePerspectiveCropClick}
              className={ribbonBtnClass(canvasTool === 'perspective-crop')}
            >
              <PerspectiveCornersIcon className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>{shortPerspectiveLabel}</span>
            </button>
          </Tooltip>

          <Tooltip label={labels.effects} side="bottom">
            <button
              type="button"
              data-ribbon-tool="effects"
              aria-label={labels.effects}
              aria-pressed={isToolActive('effects')}
              onClick={() => selectTool('effects')}
              className={ribbonBtnClass(isToolActive('effects'))}
            >
              <Wand2 className="h-4 w-4 text-fuchsia-600 dark:text-fuchsia-400 shrink-0" aria-hidden="true" />
              <span>{labels.effects}</span>
              {hasActiveEffects && (
                <span
                  className={`h-2 w-2 rounded-full ${hasInvertEffect ? 'bg-fuchsia-500' : 'bg-amber-500'}`}
                  aria-hidden="true"
                />
              )}
            </button>
          </Tooltip>

          <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            data-ribbon-tool="text"
            aria-label={labels.text}
            aria-pressed={isToolActive('text')}
            onClick={handleTextClick}
            className={ribbonBtnClass(isToolActive('text'))}
          >
            <Type className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>{labels.text}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="page-number"
            aria-pressed={isToolActive('numbering')}
            onClick={handleNumberingClick}
            className={ribbonBtnClass(isToolActive('numbering'))}
          >
            <Hash className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>{labels.pageNumber}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="shapes"
            aria-label={labels.shapes}
            aria-pressed={isToolActive('shape')}
            onClick={handleShapesClick}
            className={ribbonBtnClass(isToolActive('shape'))}
          >
            <Square className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{labels.shapes}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="image"
            aria-pressed={isToolActive('image')}
            onClick={handleImageClick}
            className={ribbonBtnClass(isToolActive('image'))}
          >
            <ImagePlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>{labels.image}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="watermark"
            aria-pressed={isToolActive('watermark')}
            onClick={() => selectTool('watermark')}
            className={ribbonBtnClass(isToolActive('watermark'))}
          >
            <Stamp className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>{labels.watermark}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="eraser"
            aria-label={labels.eraser}
            aria-pressed={eraseTool !== 'off' || isToolActive('eraser')}
            onClick={handleEraserClick}
            className={ribbonBtnClass(eraseTool !== 'off' || isToolActive('eraser'))}
          >
            <Eraser className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
            <span>{labels.eraser}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="measure"
            aria-label={labels.measure}
            aria-pressed={canvasTool === 'measure'}
            onClick={() => {
              setEraseTool('off');
              setCanvasTool('measure');
            }}
            className={ribbonBtnClass(canvasTool === 'measure')}
          >
            <Ruler className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <span>{labels.measure}</span>
          </button>
        </div>

        {/* TAB 4: VIEW */}
        <div
          role="tabpanel"
          data-ribbon-category-panel="view"
          aria-hidden={activeCategory !== 'view'}
          className={activeCategory === 'view' ? 'flex flex-wrap items-center gap-1.5' : 'hidden'}
        >
          <button
            type="button"
            data-ribbon-tool="view"
            aria-label={labels.view}
            aria-pressed={isToolActive('view')}
            onClick={() => selectTool('view')}
            className={ribbonBtnClass(isToolActive('view'))}
          >
            <Eye className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>{labels.view}</span>
          </button>

          <Tooltip label={labels.fitPage} shortcut="Ctrl+0" side="bottom">
            <button
              type="button"
              data-ribbon-tool="fit-page"
              aria-label={labels.fitPage}
              title={`${labels.fitPage} (Ctrl+0)`}
              onClick={() => triggerFitPage()}
              className={ribbonBtnClass(false)}
            >
              <Maximize2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>{labels.fitPage}</span>
            </button>
          </Tooltip>

          <button
            type="button"
            data-ribbon-tool="loupe"
            aria-label={labels.loupe}
            aria-pressed={loupeEnabled}
            onClick={() => setLoupeEnabled(!loupeEnabled)}
            className={ribbonBtnClass(loupeEnabled)}
          >
            <Search className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>{labels.loupe}</span>
          </button>

          <button
            type="button"
            data-ribbon-tool="light-table"
            aria-label={labels.lightTable}
            aria-pressed={transparentMode}
            onClick={() => setTransparentMode(!transparentMode)}
            className={ribbonBtnClass(transparentMode)}
          >
            <SunDim className="h-4 w-4 text-amber-500 shrink-0" aria-hidden="true" />
            <span>{labels.lightTable}</span>
          </button>

          <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" aria-hidden="true" />

          <Tooltip
            label={isFa ? 'فعال/غیرفعال کردن حالت آهن‌ربایی' : 'Toggle magnetic snapping to guides and edges'}
            shortcut="Ctrl+M"
            side="bottom"
          >
            <button
              type="button"
              data-snap-toggle
              aria-pressed={snapEnabled}
              title={isFa ? 'فعال/غیرفعال کردن حالت آهن‌ربایی (Ctrl+M)' : 'Toggle magnetic snapping (Ctrl+M)'}
              onClick={() => setSnapEnabled(!snapEnabled)}
              className={ribbonBtnClass(snapEnabled)}
            >
              <Magnet className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              <span>{labels.snap}</span>
            </button>
          </Tooltip>

          <Tooltip
            label={isFa ? 'خطوط راهنمای بنفش (وسط، یک‌سوم و تقسیم فاصله)' : 'Toggle purple smart guides'}
            side="bottom"
          >
            <button
              type="button"
              data-smart-guides-toggle
              aria-pressed={smartGuidesEnabled}
              title={isFa ? 'خطوط راهنمای بنفش (وسط، یک‌سوم و تقسیم فاصله)' : 'Toggle purple smart guides'}
              onClick={() => setSmartGuidesEnabled(!smartGuidesEnabled)}
              className={ribbonBtnClass(smartGuidesEnabled)}
            >
              <Crosshair className="h-4 w-4 text-purple-600 dark:text-purple-400 shrink-0" aria-hidden="true" />
              <span>{labels.smartGuides}</span>
            </button>
          </Tooltip>

          <Tooltip label={labels.rulers} shortcut="Ctrl+G" side="bottom">
            <button
              type="button"
              data-ribbon-tool="rulers"
              aria-pressed={showRulers}
              title={`${labels.rulers} (Ctrl+G)`}
              onClick={() => setShowRulers(!showRulers)}
              className={ribbonBtnClass(showRulers)}
            >
              <Scaling className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>{labels.rulers}</span>
            </button>
          </Tooltip>

          <div className="flex items-center gap-1 shrink-0">
            <Tooltip
              label={isFa ? 'فعال/غیرفعال کردن چسبندگی به شبکه (Grid)' : 'Toggle Snap to Grid'}
              shortcut="Ctrl+Shift+G"
              side="bottom"
            >
              <button
                type="button"
                data-snap-grid-toggle
                aria-pressed={snapToGridEnabled}
                title={isFa ? 'چسبندگی به شبکه (Ctrl+Shift+G)' : 'Snap to Grid (Ctrl+Shift+G)'}
                onClick={() => setSnapToGridEnabled(!snapToGridEnabled)}
                className={ribbonBtnClass(snapToGridEnabled)}
              >
                <Grid className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                <span>{labels.snapToGrid}</span>
              </button>
            </Tooltip>

            <select
              data-grid-size-select
              aria-label={isFa ? 'فاصله خطوط شبکه' : 'Grid spacing'}
              title={isFa ? 'فاصله خطوط شبکه (میلی‌متر)' : 'Grid spacing (mm)'}
              value={gridSizeMm}
              onChange={(e) => setGridSizeMm(Number(e.target.value))}
              className="h-8 rounded-md border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-white focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer tabular-nums"
            >
              {[2, 5, 10, 20].map((size) => (
                <option key={size} value={size}>
                  {size}mm
                </option>
              ))}
            </select>
          </div>

          <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            data-ribbon-tool="preflight"
            aria-label={labels.preflight}
            aria-pressed={showPreflight}
            onClick={() => setShowPreflight(!showPreflight)}
            className={ribbonBtnClass(showPreflight)}
          >
            <ClipboardCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>{labels.preflight}</span>
            {preflightIssues.length > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white tabular-nums">
                {preflightIssues.length}
              </span>
            )}
          </button>

          <button
            type="button"
            data-ribbon-tool="printers"
            aria-label={labels.printers}
            aria-pressed={isToolActive('printers')}
            onClick={() => selectTool('printers')}
            className={ribbonBtnClass(isToolActive('printers'))}
          >
            <Printer className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>{labels.printers}</span>
          </button>

          <button
            type="button"
            data-ribbon-quick="diagnostics"
            aria-label={isFa ? 'پنل وضعیت و خطاها' : 'Status and diagnostics'}
            onClick={() => setActiveInspectorTool('printers')}
            className={ribbonBtnClass(isToolActive('printers'))}
          >
            <Activity className="h-4 w-4 text-amber-500 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <span>{isFa ? 'تشخیص خطاها' : 'Diagnostics'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
