import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Binary,
  Blend,
  Bold,
  BookOpen,
  Boxes,
  Check,
  ChevronDown,
  ChevronUp,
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
  ImageDown,
  ImagePlus,
  Layers,
  LayoutGrid,
  LayoutList,
  Magnet,
  Maximize2,
  MousePointer2,
  Move,
  PackagePlus,
  PanelsTopLeft,
  Plus,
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
  X,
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
import {
  getRibbonItemDefinition,
  type RibbonCategoryId,
  type RibbonItemId,
  type RibbonMenuId,
} from '../engine/ribbonCustomization';
import { SettingsPresetMenu } from './SettingsPresets';
import { RibbonCustomizeModal } from './RibbonCustomizeModal';
import { Tooltip } from './Tooltip';
import { t } from '../i18n/translations';

export type { RibbonCategoryId } from '../engine/ribbonCustomization';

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

const ADJUSTMENT_ITEM_SET = new Set<RibbonItemId>([
  'grayscale',
  'black-text',
  'bw-threshold',
  'brightness',
  'contrast',
  'gamma',
]);

const PDF_EXPORT_GROUP_SET = new Set<RibbonItemId>([
  'save-as-pdf',
  'view-pdf',
  'pdf-image-handling',
  'pdf-compression',
]);

interface RibbonCategoryTheme {
  tabActive: string;
  tabIdle: string;
  dotIdle: string;
  panelContainer: string;
  btnActive: string;
  divider: string;
  subGroupBox: string;
}

const RIBBON_CATEGORY_THEMES: Record<RibbonCategoryId, RibbonCategoryTheme> = {
  file: {
    tabActive: 'bg-sky-600 text-white shadow-xs ring-1 ring-sky-500/40 dark:bg-sky-500',
    tabIdle: 'text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-950/40',
    dotIdle: 'bg-sky-500',
    panelContainer:
      'border-t-2 border-t-sky-500 bg-sky-50/45 dark:border-t-sky-400 dark:bg-sky-950/20',
    btnActive:
      'border-sky-500 bg-sky-50 text-sky-700 shadow-xs dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200',
    divider: 'bg-sky-300/80 dark:bg-sky-700/70',
    subGroupBox:
      'border-sky-200 bg-white/95 dark:border-sky-500/35 dark:bg-slate-900/85',
  },
  layout: {
    tabActive: 'bg-indigo-600 text-white shadow-xs ring-1 ring-indigo-500/40 dark:bg-indigo-500',
    tabIdle: 'text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950/40',
    dotIdle: 'bg-indigo-500',
    panelContainer:
      'border-t-2 border-t-indigo-500 bg-indigo-50/45 dark:border-t-indigo-400 dark:bg-indigo-950/20',
    btnActive:
      'border-indigo-500 bg-indigo-50 text-indigo-700 shadow-xs dark:border-indigo-400 dark:bg-indigo-500/20 dark:text-indigo-200',
    divider: 'bg-indigo-300/80 dark:bg-indigo-700/70',
    subGroupBox:
      'border-indigo-200 bg-white/95 dark:border-indigo-500/35 dark:bg-slate-900/85',
  },
  tools: {
    tabActive: 'bg-amber-600 text-white shadow-xs ring-1 ring-amber-500/40 dark:bg-amber-500',
    tabIdle: 'text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/40',
    dotIdle: 'bg-amber-500',
    panelContainer:
      'border-t-2 border-t-amber-500 bg-amber-50/45 dark:border-t-amber-400 dark:bg-amber-950/20',
    btnActive:
      'border-amber-500 bg-amber-50 text-amber-800 shadow-xs dark:border-amber-400 dark:bg-amber-500/20 dark:text-amber-200',
    divider: 'bg-amber-300/80 dark:bg-amber-700/70',
    subGroupBox:
      'border-amber-200 bg-white/95 dark:border-amber-500/35 dark:bg-slate-900/85',
  },
  view: {
    tabActive: 'bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-500/40 dark:bg-emerald-500',
    tabIdle: 'text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/40',
    dotIdle: 'bg-emerald-500',
    panelContainer:
      'border-t-2 border-t-emerald-500 bg-emerald-50/45 dark:border-t-emerald-400 dark:bg-emerald-950/20',
    btnActive:
      'border-emerald-500 bg-emerald-50 text-emerald-700 shadow-xs dark:border-emerald-400 dark:bg-emerald-500/20 dark:text-emerald-200',
    divider: 'bg-emerald-300/80 dark:bg-emerald-700/70',
    subGroupBox:
      'border-emerald-200 bg-white/95 dark:border-emerald-500/35 dark:bg-slate-900/85',
  },
};

const RIBBON_CATEGORY_ICONS: Record<
  RibbonCategoryId,
  React.ComponentType<{ className?: string }>
> = {
  file: FolderOpen,
  layout: LayoutGrid,
  tools: Wand2,
  view: Eye,
};

const DIVIDER_BEFORE_BY_CATEGORY: Partial<Record<RibbonCategoryId, Set<RibbonItemId>>> = {
  file: new Set<RibbonItemId>(['add-files', 'open-project', 'pdf']),
  layout: new Set<RibbonItemId>(['booklet']),
  tools: new Set<RibbonItemId>(['text']),
  view: new Set<RibbonItemId>(['snap', 'preflight']),
};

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
    ribbonMenuConfig,
    ribbonCollapsed,
    showCustomizeMenusModal,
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
    openExportImagesModal,
    openPdfPreviewModal,
    setPdfExportOptions,
    savePspProject,
    openPspProjectFile,
    sendStudioSheetsToLithography,
    setModalState,
    removeRibbonMenuItem,
    moveRibbonMenuItem,
    transferRibbonMenuItem,
    reorderRibbonCategoryTabs,
    setRibbonCollapsed,
  } = useAppStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pictureInputRef = useRef<HTMLInputElement>(null);
  const pspInputRef = useRef<HTMLInputElement>(null);
  const arrayMenuRef = useRef<HTMLDivElement>(null);
  const [arrayMenuSurface, setArrayMenuSurface] = useState<RibbonMenuId | null>(null);
  const [customArrayCount, setCustomArrayCount] = useState('3');
  const [activeCategory, setActiveCategory] = useState<RibbonCategoryId>('file');
  const [inlineEditMode, setInlineEditMode] = useState(false);
  const [customizeInitialMenu, setCustomizeInitialMenu] = useState<RibbonMenuId>('quick');
  const [draggedItem, setDraggedItem] = useState<{
    menuId: RibbonMenuId;
    itemId: RibbonItemId;
  } | null>(null);
  const [draggedCategoryIdx, setDraggedCategoryIdx] = useState<number | null>(null);

  useEffect(() => {
    const onAddFilesTrigger = () => {
      fileInputRef.current?.click();
    };
    window.addEventListener('printstudio:add-files', onAddFilesTrigger);
    return () => window.removeEventListener('printstudio:add-files', onAddFilesTrigger);
  }, []);

  useEffect(() => {
    if (!arrayMenuSurface) return;
    const onDown = (e: MouseEvent) => {
      if (arrayMenuRef.current && !arrayMenuRef.current.contains(e.target as Node)) {
        setArrayMenuSurface(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setArrayMenuSurface(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [arrayMenuSurface]);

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

  const openCustomizerFor = (menuId: RibbonMenuId) => {
    setCustomizeInitialMenu(menuId);
    setModalState('customizeMenus', true);
  };

  const activeCategoryTheme = RIBBON_CATEGORY_THEMES[activeCategory];

  const ribbonBtnClass = (active: boolean, surface: RibbonMenuId = activeCategory) => {
    const theme = surface !== 'quick' ? RIBBON_CATEGORY_THEMES[surface] : undefined;
    return `relative flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
      active
        ? theme?.btnActive ??
          'border-sky-500 bg-sky-50 text-sky-700 shadow-xs dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
        : 'border-slate-200/90 bg-white/95 text-slate-700 hover:border-slate-300 hover:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
    }`;
  };

  const quickPinBtnClass = (active: boolean) =>
    `relative flex h-6 items-center gap-1 rounded-md border px-1.5 text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
      active
        ? 'border-sky-500 bg-sky-50 text-sky-700 shadow-xs dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200 dark:hover:bg-slate-700'
    }`;

  const categoryLabelMap: Record<RibbonCategoryId, string> = {
    file: labels.catFile,
    layout: labels.catLayout,
    tools: labels.catTools,
    view: labels.catView,
  };

  const categories: Array<{ id: RibbonCategoryId; label: string }> =
    ribbonMenuConfig.categoryOrder.map((id) => ({
      id,
      label: categoryLabelMap[id],
    }));

  const shortAddLabel = isFa ? 'افزودن فایل' : 'Add Files';
  const shortPasteLabel = isFa ? 'چسباندن' : 'Paste';
  const shortSelectMoveLabel = isFa ? 'انتخاب و جابه‌جایی' : 'Select & Move';
  const shortPerspectiveLabel = isFa ? 'رفع کجی' : 'Perspective';
  const shortAutoPackLabel = isFa ? 'چیدمان ابعاد' : 'Auto-Pack';

  const renderRibbonItemControl = (
    itemId: RibbonItemId,
    surface: RibbonMenuId
  ): React.ReactNode => {
    const isQuick = surface === 'quick';
    const btnCls = (active: boolean) =>
      isQuick ? quickPinBtnClass(active) : ribbonBtnClass(active, surface);
    const iconCls = isQuick ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0';
    const smallIconCls = isQuick ? 'h-3 w-3 shrink-0' : 'h-4 w-4 shrink-0';

    switch (itemId) {
      case 'reset': {
        const button = (
          <button
            type="button"
            data-ribbon-quick={isQuick ? 'reset' : undefined}
            data-ribbon-action={isQuick ? undefined : 'reset'}
            onClick={() => resetAllSettings()}
            title={
              isFa
                ? 'بازگردانی تمام تنظیمات به پیش‌فرض (Alt+F6)'
                : 'Reset all sheet settings to defaults (Alt+F6)'
            }
            aria-label={labels.reset}
            className={btnCls(false)}
          >
            <RotateCcw className={`${smallIconCls} text-rose-600 dark:text-rose-400`} aria-hidden="true" />
            <span>{labels.reset}</span>
          </button>
        );
        return isQuick ? (
          button
        ) : (
          <Tooltip
            label={isFa ? 'بازگردانی تمام تنظیمات به پیش‌فرض' : 'Reset all sheet settings to defaults'}
            shortcut="Alt+F6"
            side="bottom"
          >
            {button}
          </Tooltip>
        );
      }

      case 'profiles':
        return <SettingsPresetMenu compact={isQuick} />;

      case 'add-files':
        return (
          <Tooltip label={labels.add} shortcut="Ctrl+O" side="bottom">
            <button
              type="button"
              data-ribbon-action="add-files"
              aria-label={labels.add}
              title={`${labels.add} (Ctrl+O)`}
              onClick={() => fileInputRef.current?.click()}
              className={btnCls(false)}
            >
              <FolderPlus className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
              <span>{shortAddLabel}</span>
            </button>
          </Tooltip>
        );

      case 'paste-clipboard':
        return (
          <Tooltip label={labels.pasteClipboard} shortcut="Ctrl+V" side="bottom">
            <button
              type="button"
              data-ribbon-action="paste-clipboard"
              aria-label={labels.pasteClipboard}
              title={`${labels.pasteClipboard} (Ctrl+V)`}
              onClick={() => void importFromClipboard({ target: 'document' })}
              className={btnCls(false)}
            >
              <ClipboardPaste className={`${iconCls} text-emerald-600 dark:text-emerald-400`} aria-hidden="true" />
              <span>{shortPasteLabel}</span>
            </button>
          </Tooltip>
        );

      case 'blank-page':
        return (
          <Tooltip label={labels.blankPage} shortcut="Shift+Insert" side="bottom">
            <button
              type="button"
              data-ribbon-action="blank-page"
              aria-label={labels.blankPage}
              title={`${labels.blankPage} (Shift+Insert)`}
              onClick={() => insertBlankPagesAfter(targetPageIds)}
              className={btnCls(false)}
            >
              <FilePlus2 className={`${iconCls} text-emerald-600 dark:text-emerald-400`} aria-hidden="true" />
              <span>{labels.blankPage}</span>
            </button>
          </Tooltip>
        );

      case 'duplicate-page': {
        const menuOpen = arrayMenuSurface === surface;
        const heightCls = isQuick ? 'h-6 text-[10px]' : 'h-8 text-[11px]';
        return (
          <div ref={menuOpen ? arrayMenuRef : undefined} className="relative flex items-center shrink-0">
            <Tooltip label={labels.duplicatePage} shortcut="Ctrl+D" side="bottom">
              <button
                type="button"
                data-ribbon-action="duplicate-page"
                title={`${labels.duplicatePage} (Ctrl+D)`}
                disabled={targetPageIds.length === 0}
                onClick={() => duplicatePages(targetPageIds)}
                className={`flex ${heightCls} items-center gap-1.5 rounded-s-md border border-slate-200 bg-slate-50 px-2.5 font-medium text-slate-700 hover:bg-white disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap`}
              >
                <CopyPlus className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
                <span>{labels.duplicatePage}</span>
              </button>
            </Tooltip>
            <button
              type="button"
              data-ribbon-action="duplicate-array-menu"
              aria-label={isFa ? 'تکرار آرایه‌ای و تعداد سفارشی' : 'Array copies & custom count'}
              aria-expanded={menuOpen}
              title={isFa ? 'انتخاب تعداد تکرار یا عدد سفارشی' : 'Choose repeat presets or custom count'}
              disabled={targetPageIds.length === 0}
              onClick={() => setArrayMenuSurface((curr) => (curr === surface ? null : surface))}
              className={`flex ${heightCls} items-center justify-center rounded-e-md border border-s-0 border-slate-200 bg-slate-50 px-1.5 text-slate-600 hover:bg-white disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer`}
            >
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {menuOpen && (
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
                      setArrayMenuSurface(null);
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
                    setArrayMenuSurface(null);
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
        );
      }

      case 'delete-page':
        return (
          <Tooltip label={labels.deletePage} shortcut="Delete" side="bottom">
            <button
              type="button"
              data-ribbon-action="delete-page"
              aria-label={labels.deletePage}
              title={`${labels.deletePage} (Delete)`}
              disabled={targetPageIds.length === 0}
              onClick={() => deletePages(targetPageIds)}
              className={btnCls(false)}
            >
              <Trash2 className={`${iconCls} text-rose-600 dark:text-rose-400`} aria-hidden="true" />
              <span>{labels.deletePage}</span>
            </button>
          </Tooltip>
        );

      case 'close-all':
        return (
          <Tooltip label={labels.closeAll} shortcut="Ctrl+W" side="bottom">
            <button
              type="button"
              data-ribbon-action="close-all"
              aria-label={labels.closeAll}
              title={`${labels.closeAll} (Ctrl+W)`}
              disabled={documents.length === 0 && pages.length === 0 && overlays.length === 0}
              onClick={() => clearWorkspace()}
              className={btnCls(false)}
            >
              <FolderX className={`${iconCls} text-rose-600 dark:text-rose-400`} aria-hidden="true" />
              <span>{labels.closeAll}</span>
            </button>
          </Tooltip>
        );

      case 'open-project':
        return (
          <Tooltip
            label={isFa ? 'باز کردن فایل پروژه (.prsp)' : 'Open .prsp project'}
            shortcut="Ctrl+Shift+O"
            side="bottom"
          >
            <button
              type="button"
              data-ribbon-action="open-project"
              aria-label={isFa ? 'باز کردن پروژه (.prsp)' : 'Open project (.prsp)'}
              title={
                isFa
                  ? 'باز کردن فایل پروژه (.prsp) — Ctrl+Shift+O'
                  : 'Open project (.prsp) — Ctrl+Shift+O'
              }
              onClick={() => pspInputRef.current?.click()}
              className={btnCls(false)}
            >
              <FolderOpen className={`${iconCls} text-amber-500`} aria-hidden="true" />
              <span>{isFa ? 'باز کردن پروژه' : 'Open .prsp'}</span>
            </button>
          </Tooltip>
        );

      case 'save-project':
        return (
          <Tooltip label={isFa ? 'ذخیره پروژه' : 'Save project'} shortcut="Ctrl+S" side="bottom">
            <button
              type="button"
              data-ribbon-quick="save-project"
              aria-label={isFa ? 'ذخیره پروژه (.prsp)' : 'Save project (.prsp)'}
              title={isFa ? 'ذخیره پروژه (.prsp) — Ctrl+S' : 'Save project (.prsp) — Ctrl+S'}
              onClick={() => savePspProject()}
              className={btnCls(false)}
            >
              <Save className={`${iconCls} text-emerald-600 dark:text-emerald-400`} aria-hidden="true" />
              <span>{isFa ? 'ذخیره پروژه' : 'Save .prsp'}</span>
            </button>
          </Tooltip>
        );

      case 'save-as':
        return (
          <Tooltip label={labels.saveAs} shortcut="Ctrl+Shift+A" side="bottom">
            <button
              type="button"
              data-ribbon-action="save-as"
              aria-label={labels.saveAs}
              title={isFa ? 'ذخیره با نام پروژه یا PDF (.prsp / .pdf) — Ctrl+Shift+A' : 'Save As custom filename (.prsp / .pdf) — Ctrl+Shift+A'}
              onClick={() => setModalState('saveAs', true)}
              className={btnCls(false)}
            >
              <SaveAll className={`${iconCls} text-indigo-600 dark:text-indigo-400`} aria-hidden="true" />
              <span>{labels.saveAs}</span>
            </button>
          </Tooltip>
        );

      case 'save-as-images':
        return (
          <Tooltip label={labels.saveAsImages} side="bottom">
            <button
              type="button"
              data-ribbon-action="save-as-images"
              aria-label={labels.saveAsImages}
              title={isFa ? 'ذخیره صفحات یا برگه‌ها به‌صورت تصویر (JPEG / PNG / WebP / TIFF / BMP)' : 'Export pages or sheets as raster images'}
              onClick={() => void openExportImagesModal()}
              className={btnCls(false)}
            >
              <ImageDown className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
              <span>{labels.saveAsImages}</span>
            </button>
          </Tooltip>
        );

      case 'save-as-pdf':
        return (
          <Tooltip label={labels.saveAsPdf} shortcut="Ctrl+Alt+S" side="bottom">
            <button
              type="button"
              data-ribbon-action="save-as-pdf"
              title={`${labels.saveAsPdf} (Ctrl+Alt+S)`}
              disabled={isExportingPdf}
              onClick={() => void exportMergedOrImposedPdf(false)}
              className={btnCls(false)}
            >
              <FileDown className={`${iconCls} text-rose-600 dark:text-rose-400`} aria-hidden="true" />
              <span className="tabular-nums">
                {isExportingPdf && !isGeneratingPdfPreview && exportProgress > 0
                  ? `${exportProgress}%`
                  : labels.saveAsPdf}
              </span>
            </button>
          </Tooltip>
        );

      case 'view-pdf':
        return (
          <Tooltip label={labels.viewPdf} side="bottom">
            <button
              type="button"
              data-ribbon-action="view-pdf"
              disabled={isGeneratingPdfPreview || isExportingPdf}
              onClick={() => void openPdfPreviewModal()}
              className={btnCls(false)}
            >
              <FileSearch className={`${iconCls} text-red-600 dark:text-red-400`} aria-hidden="true" />
              <span className="tabular-nums">
                {isGeneratingPdfPreview && exportProgress > 0 ? `${exportProgress}%` : labels.viewPdf}
              </span>
            </button>
          </Tooltip>
        );

      case 'pdf':
        return (
          <button
            type="button"
            data-ribbon-tool="pdf"
            aria-label={labels.pdfTools}
            aria-pressed={isToolActive('pdf')}
            onClick={() => selectTool('pdf')}
            className={btnCls(isToolActive('pdf'))}
          >
            <FileStack className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
            <span>{labels.pdfTools}</span>
          </button>
        );

      case 'batch':
        return (
          <button
            type="button"
            data-ribbon-tool="batch"
            aria-label={labels.batch}
            aria-pressed={isToolActive('batch')}
            onClick={() => selectTool('batch')}
            className={btnCls(isToolActive('batch'))}
          >
            <Boxes className={`${iconCls} text-indigo-600 dark:text-indigo-400`} aria-hidden="true" />
            <span>{labels.batch}</span>
            {batchQueue.length > 0 && (
              <span className="rounded-full bg-sky-600 px-1.5 text-[10px] font-bold text-white tabular-nums">
                {batchQueue.length}
              </span>
            )}
          </button>
        );

      case 'send-to-lithography':
        return (
          <Tooltip
            label={isFa ? 'ارسال شیت‌های استودیو به بخش لیتوگرافی' : 'Send Studio Sheets to Lithography'}
            side="bottom"
          >
            <button
              type="button"
              data-ribbon-action="send-to-lithography"
              disabled={pages.every((p) => !p.selectedForPrint) || isExportingPdf}
              onClick={() => void sendStudioSheetsToLithography('all')}
              className={`flex ${isQuick ? 'h-6 px-1.5 text-[10px]' : 'h-8 px-2.5 text-[11px]'} items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-45 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200 dark:hover:bg-amber-950/50 cursor-pointer whitespace-nowrap shrink-0`}
            >
              <Layers className={`${iconCls} text-amber-600 dark:text-amber-400`} aria-hidden="true" />
              <span>{isFa ? 'ارسال به لیتوگرافی' : 'To Litho'}</span>
            </button>
          </Tooltip>
        );

      case 'pdf-image-handling':
        return (
          <select
            aria-label={isFa ? 'کیفیت تصاویر PDF' : 'PDF image resolution'}
            data-pdf-image-handling
            value={pdfExportOptions.imageHandling}
            onChange={(e) =>
              setPdfExportOptions({ imageHandling: e.target.value as PdfImageHandling })
            }
            className={`${isQuick ? 'h-6 text-[10px] px-1.5' : 'h-8 text-[11px] px-2'} rounded-md border border-slate-300 bg-white font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 cursor-pointer`}
          >
            <option value="preserve">{labels.imagePreserve}</option>
            <option value="downsample-300">{labels.imageDownsample300}</option>
            <option value="downsample-150">{labels.imageDownsample150}</option>
          </select>
        );

      case 'pdf-compression':
        return (
          <select
            aria-label={isFa ? 'میزان فشرده‌سازی PDF' : 'PDF compression level'}
            data-pdf-compression
            value={pdfExportOptions.compression}
            onChange={(e) =>
              setPdfExportOptions({ compression: e.target.value as PdfCompressionMode })
            }
            className={`${isQuick ? 'h-6 text-[10px] px-1.5' : 'h-8 text-[11px] px-2'} rounded-md border border-slate-300 bg-white font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 cursor-pointer`}
          >
            <option value="lossless">{labels.compLossless}</option>
            <option value="balanced">{labels.compBalanced}</option>
            <option value="compact">{labels.compCompact}</option>
          </select>
        );

      case 'custom-layout':
        return (
          <button
            type="button"
            data-ribbon-pinned={isQuick ? 'custom-layout' : undefined}
            data-ribbon-tool={isQuick ? undefined : 'custom-layout'}
            aria-label={labels.customLayout}
            aria-pressed={isToolActive('layout')}
            onClick={() => selectTool('layout')}
            title={labels.customLayout}
            className={btnCls(isToolActive('layout'))}
          >
            <LayoutGrid
              className={`${iconCls} ${
                isQuick ? 'text-emerald-600 dark:text-emerald-400' : 'text-sky-600 dark:text-sky-400'
              }`}
              aria-hidden="true"
            />
            <span>{labels.customLayout}</span>
          </button>
        );

      case 'auto-pack':
        return (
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
            className={btnCls(isToolActive('layout'))}
          >
            <PackagePlus className={`${iconCls} text-emerald-600 dark:text-emerald-400`} aria-hidden="true" />
            <span>{shortAutoPackLabel}</span>
          </button>
        );

      case 'margins':
        return (
          <button
            type="button"
            data-ribbon-pinned={isQuick ? 'margins' : undefined}
            data-ribbon-tool={isQuick ? undefined : 'margins'}
            aria-label={labels.margins}
            aria-pressed={isToolActive('margins')}
            onClick={() => selectTool('margins')}
            title={labels.margins}
            className={btnCls(isToolActive('margins'))}
          >
            <Columns2 className={`${smallIconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
            <span>{labels.margins}</span>
          </button>
        );

      case 'margin-canvas':
        return (
          <button
            type="button"
            data-ribbon-tool="margin-canvas"
            aria-label={labels.marginTool}
            aria-pressed={canvasTool === 'layout'}
            onClick={() => {
              setCanvasTool('layout');
              selectTool('margins');
            }}
            className={btnCls(canvasTool === 'layout')}
          >
            <PanelsTopLeft className={`${iconCls} text-indigo-600 dark:text-indigo-400`} aria-hidden="true" />
            <span>{labels.marginTool}</span>
          </button>
        );

      case 'page-setup':
        return (
          <button
            type="button"
            data-ribbon-tool="page-setup"
            aria-label={isFa ? 'تنظیمات کامل صفحه' : 'Page Setup'}
            onClick={() => openPageSetup('margins')}
            className={btnCls(false)}
          >
            <SlidersHorizontal className={`${iconCls} text-slate-600 dark:text-slate-300`} aria-hidden="true" />
            <span>{isFa ? 'تنظیمات صفحه' : 'Page Setup'}</span>
          </button>
        );

      case 'booklet':
        return (
          <button
            type="button"
            data-ribbon-tool="booklet"
            aria-pressed={isToolActive('booklet') || Boolean(layout.booklet?.enabled)}
            onClick={() => selectTool('booklet')}
            className={btnCls(isToolActive('booklet') || Boolean(layout.booklet?.enabled))}
          >
            <BookOpen className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
            <span>{labels.booklet}</span>
          </button>
        );

      case 'poster':
        return (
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
              className={btnCls(
                isToolActive('poster') ||
                  Boolean(layout.poster?.enabled && !layout.booklet?.enabled)
              )}
            >
              <Puzzle className={`${iconCls} text-amber-600 dark:text-amber-400`} aria-hidden="true" />
              <span>{labels.poster}</span>
            </button>
          </Tooltip>
        );

      case 'mirror-print':
        return (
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
              className={btnCls(Boolean(layout.mirrorPrint))}
            >
              <FlipHorizontal2 className={`${iconCls} text-fuchsia-600 dark:text-fuchsia-400`} aria-hidden="true" />
              <span>{isFa ? 'آینه‌ای' : 'Mirror'}</span>
            </button>
          </Tooltip>
        );

      case 'select-move': {
        const button = (
          <button
            type="button"
            data-ribbon-pinned={isQuick ? 'select-move' : undefined}
            data-ribbon-tool={isQuick ? undefined : 'select-move'}
            aria-label={labels.selectMoveResize}
            aria-pressed={canvasTool === 'move' && eraseTool === 'off'}
            onClick={handleSelectMoveClick}
            title={labels.selectMoveResize}
            className={btnCls(canvasTool === 'move' && eraseTool === 'off')}
          >
            <MousePointer2 className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
            <span>{shortSelectMoveLabel}</span>
          </button>
        );
        return isQuick ? button : <Tooltip label={labels.selectMoveResize} side="bottom">{button}</Tooltip>;
      }

      case 'crop': {
        const button = (
          <button
            type="button"
            data-ribbon-pinned={isQuick ? 'crop' : undefined}
            data-ribbon-tool={isQuick ? undefined : 'crop'}
            aria-label={labels.crop}
            aria-pressed={canvasTool === 'crop'}
            onClick={handleCropClick}
            title={labels.crop}
            className={btnCls(canvasTool === 'crop')}
          >
            <Crop className={`${iconCls} text-amber-600 dark:text-amber-400`} aria-hidden="true" />
            <span>{labels.crop}</span>
          </button>
        );
        return isQuick ? button : <Tooltip label={labels.crop} side="bottom">{button}</Tooltip>;
      }

      case 'perspective-crop': {
        const button = (
          <button
            type="button"
            data-ribbon-pinned={isQuick ? 'perspective-crop' : undefined}
            data-ribbon-tool={isQuick ? undefined : 'perspective-crop'}
            aria-label={labels.perspectiveCrop}
            aria-pressed={canvasTool === 'perspective-crop'}
            onClick={handlePerspectiveCropClick}
            title={labels.perspectiveCrop}
            className={btnCls(canvasTool === 'perspective-crop')}
          >
            <PerspectiveCornersIcon className={`${iconCls} text-indigo-600 dark:text-indigo-400`} />
            <span>{shortPerspectiveLabel}</span>
          </button>
        );
        return isQuick ? button : <Tooltip label={labels.perspectiveCrop} side="bottom">{button}</Tooltip>;
      }

      case 'effects': {
        const button = (
          <button
            type="button"
            data-ribbon-pinned={isQuick ? 'effects' : undefined}
            data-ribbon-tool={isQuick ? undefined : 'effects'}
            aria-label={labels.effects}
            aria-pressed={isToolActive('effects')}
            onClick={() => selectTool('effects')}
            title={labels.effects}
            className={btnCls(isToolActive('effects'))}
          >
            <Wand2 className={`${iconCls} text-fuchsia-600 dark:text-fuchsia-400`} aria-hidden="true" />
            <span>{labels.effects}</span>
            {hasActiveEffects && (
              <span
                className={`h-2 w-2 rounded-full ${hasInvertEffect ? 'bg-fuchsia-500' : 'bg-amber-500'}`}
                aria-hidden="true"
              />
            )}
          </button>
        );
        return isQuick ? button : <Tooltip label={labels.effects} side="bottom">{button}</Tooltip>;
      }

      case 'text':
        return (
          <button
            type="button"
            data-ribbon-tool="text"
            aria-label={labels.text}
            aria-pressed={isToolActive('text')}
            onClick={handleTextClick}
            className={btnCls(isToolActive('text'))}
          >
            <Type className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
            <span>{labels.text}</span>
          </button>
        );

      case 'page-number':
        return (
          <button
            type="button"
            data-ribbon-tool="page-number"
            aria-pressed={isToolActive('numbering')}
            onClick={handleNumberingClick}
            className={btnCls(isToolActive('numbering'))}
          >
            <Hash className={`${iconCls} text-emerald-600 dark:text-emerald-400`} aria-hidden="true" />
            <span>{labels.pageNumber}</span>
          </button>
        );

      case 'shapes':
        return (
          <button
            type="button"
            data-ribbon-tool="shapes"
            aria-label={labels.shapes}
            aria-pressed={isToolActive('shape')}
            onClick={handleShapesClick}
            className={btnCls(isToolActive('shape'))}
          >
            <Square className={`${iconCls} text-indigo-600 dark:text-indigo-400`} aria-hidden="true" />
            <span>{labels.shapes}</span>
          </button>
        );

      case 'image':
        return (
          <button
            type="button"
            data-ribbon-tool="image"
            aria-pressed={isToolActive('image')}
            onClick={handleImageClick}
            className={btnCls(isToolActive('image'))}
          >
            <ImagePlus className={`${iconCls} text-emerald-600 dark:text-emerald-400`} aria-hidden="true" />
            <span>{labels.image}</span>
          </button>
        );

      case 'watermark':
        return (
          <button
            type="button"
            data-ribbon-tool="watermark"
            aria-pressed={isToolActive('watermark')}
            onClick={() => selectTool('watermark')}
            className={btnCls(isToolActive('watermark'))}
          >
            <Stamp className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
            <span>{labels.watermark}</span>
          </button>
        );

      case 'eraser':
        return (
          <button
            type="button"
            data-ribbon-tool="eraser"
            aria-label={labels.eraser}
            aria-pressed={eraseTool !== 'off' || isToolActive('eraser')}
            onClick={handleEraserClick}
            className={btnCls(eraseTool !== 'off' || isToolActive('eraser'))}
          >
            <Eraser className={`${iconCls} text-rose-600 dark:text-rose-400`} aria-hidden="true" />
            <span>{labels.eraser}</span>
          </button>
        );

      case 'measure':
        return (
          <button
            type="button"
            data-ribbon-tool="measure"
            aria-label={labels.measure}
            aria-pressed={canvasTool === 'measure'}
            onClick={() => {
              setEraseTool('off');
              setCanvasTool('measure');
            }}
            className={btnCls(canvasTool === 'measure')}
          >
            <Ruler className={`${iconCls} text-amber-600 dark:text-amber-400`} aria-hidden="true" />
            <span>{labels.measure}</span>
          </button>
        );

      case 'view':
        return (
          <button
            type="button"
            data-ribbon-tool="view"
            aria-label={labels.view}
            aria-pressed={isToolActive('view')}
            onClick={() => selectTool('view')}
            className={btnCls(isToolActive('view'))}
          >
            <Eye className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
            <span>{labels.view}</span>
          </button>
        );

      case 'fit-page':
        return (
          <Tooltip label={labels.fitPage} shortcut="Ctrl+0" side="bottom">
            <button
              type="button"
              data-ribbon-tool="fit-page"
              aria-label={labels.fitPage}
              title={`${labels.fitPage} (Ctrl+0)`}
              onClick={() => triggerFitPage()}
              className={btnCls(false)}
            >
              <Maximize2 className={`${iconCls} text-indigo-600 dark:text-indigo-400`} aria-hidden="true" />
              <span>{labels.fitPage}</span>
            </button>
          </Tooltip>
        );

      case 'loupe':
        return (
          <button
            type="button"
            data-ribbon-tool="loupe"
            aria-label={labels.loupe}
            aria-pressed={loupeEnabled}
            onClick={() => setLoupeEnabled(!loupeEnabled)}
            className={btnCls(loupeEnabled)}
          >
            <Search className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
            <span>{labels.loupe}</span>
          </button>
        );

      case 'light-table':
        return (
          <button
            type="button"
            data-ribbon-tool="light-table"
            aria-label={labels.lightTable}
            aria-pressed={transparentMode}
            onClick={() => setTransparentMode(!transparentMode)}
            className={btnCls(transparentMode)}
          >
            <SunDim className={`${iconCls} text-amber-500`} aria-hidden="true" />
            <span>{labels.lightTable}</span>
          </button>
        );

      case 'snap':
        return (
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
              className={btnCls(snapEnabled)}
            >
              <Magnet className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
              <span>{labels.snap}</span>
            </button>
          </Tooltip>
        );

      case 'smart-guides':
        return (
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
              className={btnCls(smartGuidesEnabled)}
            >
              <Crosshair className={`${iconCls} text-purple-600 dark:text-purple-400`} aria-hidden="true" />
              <span>{labels.smartGuides}</span>
            </button>
          </Tooltip>
        );

      case 'rulers':
        return (
          <Tooltip label={labels.rulers} shortcut="Ctrl+G" side="bottom">
            <button
              type="button"
              data-ribbon-tool="rulers"
              aria-pressed={showRulers}
              title={`${labels.rulers} (Ctrl+G)`}
              onClick={() => setShowRulers(!showRulers)}
              className={btnCls(showRulers)}
            >
              <Scaling className={`${iconCls} text-amber-600 dark:text-amber-400`} aria-hidden="true" />
              <span>{labels.rulers}</span>
            </button>
          </Tooltip>
        );

      case 'grid-snap':
        return (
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
                className={btnCls(snapToGridEnabled)}
              >
                <Grid className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
                <span>{labels.snapToGrid}</span>
              </button>
            </Tooltip>

            <select
              data-grid-size-select
              aria-label={isFa ? 'فاصله خطوط شبکه' : 'Grid spacing'}
              title={isFa ? 'فاصله خطوط شبکه (میلی‌متر)' : 'Grid spacing (mm)'}
              value={gridSizeMm}
              onChange={(e) => setGridSizeMm(Number(e.target.value))}
              className={`${isQuick ? 'h-6 text-[10px]' : 'h-8 text-[11px]'} rounded-md border border-slate-200 bg-slate-50 px-1.5 font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-white focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer tabular-nums`}
            >
              {[2, 5, 10, 20].map((size) => (
                <option key={size} value={size}>
                  {size}mm
                </option>
              ))}
            </select>
          </div>
        );

      case 'preflight':
        return (
          <button
            type="button"
            data-ribbon-tool="preflight"
            aria-label={labels.preflight}
            aria-pressed={showPreflight}
            onClick={() => setShowPreflight(!showPreflight)}
            className={btnCls(showPreflight)}
          >
            <ClipboardCheck className={`${iconCls} text-emerald-600 dark:text-emerald-400`} aria-hidden="true" />
            <span>{labels.preflight}</span>
            {preflightIssues.length > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white tabular-nums">
                {preflightIssues.length}
              </span>
            )}
          </button>
        );

      case 'printers':
        return (
          <button
            type="button"
            data-ribbon-tool="printers"
            aria-label={labels.printers}
            aria-pressed={isToolActive('printers')}
            onClick={() => selectTool('printers')}
            className={btnCls(isToolActive('printers'))}
          >
            <Printer className={`${iconCls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />
            <span>{labels.printers}</span>
          </button>
        );

      case 'diagnostics':
        return (
          <button
            type="button"
            data-ribbon-quick="diagnostics"
            aria-label={isFa ? 'پنل وضعیت و خطاها' : 'Status and diagnostics'}
            onClick={() => setActiveInspectorTool('printers')}
            className={btnCls(isToolActive('printers'))}
          >
            <Activity className={`${iconCls} text-amber-500 dark:text-amber-400`} aria-hidden="true" />
            <span>{isFa ? 'تشخیص خطاها' : 'Diagnostics'}</span>
          </button>
        );

      case 'grayscale':
        return (
          <button
            type="button"
            data-ribbon-quick={isQuick ? 'grayscale' : undefined}
            data-ribbon-tool={isQuick ? undefined : 'grayscale'}
            aria-label={isFa ? 'سیاه‌وسفید (Grayscale)' : 'Grayscale'}
            aria-pressed={shownGrayscale}
            title={isFa ? 'سیاه‌وسفید (Grayscale)' : 'Grayscale'}
            onClick={() => commitVisualEffect({ grayscale: !shownGrayscale }, true)}
            className={btnCls(shownGrayscale)}
          >
            <Blend className={`${smallIconCls} text-slate-600 dark:text-slate-300`} aria-hidden="true" />
            <span>{isFa ? 'سیاه‌وسفید' : 'Grayscale'}</span>
          </button>
        );

      case 'black-text':
        return (
          <button
            type="button"
            data-ribbon-quick={isQuick ? 'black-text' : undefined}
            data-ribbon-tool={isQuick ? undefined : 'black-text'}
            aria-label={isFa ? 'تثبیت متن مشکی (Black Text)' : 'Black Text'}
            aria-pressed={shownBlackText}
            title={isFa ? 'تثبیت متن مشکی (Black Text)' : 'Black Text'}
            onClick={() => commitVisualEffect({ blackText: !shownBlackText }, true)}
            className={btnCls(shownBlackText)}
          >
            <Bold className={`${smallIconCls} text-slate-800 dark:text-slate-100`} aria-hidden="true" />
            <span>{isFa ? 'متن مشکی' : 'Black Text'}</span>
          </button>
        );

      case 'bw-threshold':
        return (
          <div
            className={`flex ${isQuick ? 'h-6' : 'h-8'} items-center gap-1 rounded-md border border-slate-200 bg-white px-0.5 dark:border-slate-700 dark:bg-slate-800/90 shrink-0`}
          >
            <button
              type="button"
              data-ribbon-quick={isQuick ? 'bw-threshold' : undefined}
              data-ribbon-tool={isQuick ? undefined : 'bw-threshold'}
              aria-label={isFa ? 'آستانه تک‌بیتی (B&W Threshold)' : 'B&W Threshold'}
              aria-pressed={shownBlackAndWhite}
              title={isFa ? 'آستانه تک‌بیتی (B&W Threshold)' : 'B&W Threshold'}
              onClick={() => commitVisualEffect({ blackAndWhite: !shownBlackAndWhite }, true)}
              className={`flex ${isQuick ? 'h-5 px-1.5 text-[10px]' : 'h-7 px-2 text-[11px]'} items-center gap-1 rounded font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                shownBlackAndWhite
                  ? 'bg-sky-100 text-sky-800 dark:bg-sky-500/25 dark:text-sky-200'
                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Binary className={`${smallIconCls} text-indigo-600 dark:text-indigo-400`} aria-hidden="true" />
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
        );

      case 'brightness':
        return (
          <label
            title={
              isFa
                ? 'تنظیم روشنایی (دبل‌کلیک برای بازنشانی)'
                : 'Brightness (double-click value to reset)'
            }
            className={`flex ${isQuick ? 'h-6 px-1.5 text-[10px]' : 'h-8 px-2 text-[11px]'} items-center gap-1 rounded-md border border-slate-200 bg-white font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200 shrink-0`}
          >
            <SunMedium className={`${smallIconCls} text-amber-500`} aria-hidden="true" />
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
        );

      case 'contrast':
        return (
          <label
            title={
              isFa
                ? 'تنظیم کنتراست (دبل‌کلیک برای بازنشانی)'
                : 'Contrast (double-click value to reset)'
            }
            className={`flex ${isQuick ? 'h-6 px-1.5 text-[10px]' : 'h-8 px-2 text-[11px]'} items-center gap-1 rounded-md border border-slate-200 bg-white font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200 shrink-0`}
          >
            <Contrast className={`${smallIconCls} text-violet-500`} aria-hidden="true" />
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
        );

      case 'gamma':
        return (
          <label
            title={
              isFa ? 'تنظیم گاما (دبل‌کلیک برای بازنشانی)' : 'Gamma (double-click value to reset)'
            }
            className={`flex ${isQuick ? 'h-6 px-1.5 text-[10px]' : 'h-8 px-2 text-[11px]'} items-center gap-1 rounded-md border border-slate-200 bg-white font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200 shrink-0`}
          >
            <Droplets className={`${smallIconCls} text-cyan-600 dark:text-cyan-400`} aria-hidden="true" />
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
        );
    }
  };

  const renderEditableRibbonItem = (
    itemId: RibbonItemId,
    menuId: RibbonMenuId,
    index: number,
    totalCount: number
  ): React.ReactNode => {
    const content = renderRibbonItemControl(itemId, menuId);
    if (!inlineEditMode) {
      return <React.Fragment key={itemId}>{content}</React.Fragment>;
    }
    const def = getRibbonItemDefinition(itemId);
    const displayName = def ? (isFa ? def.labelFa : def.labelEn) : itemId;
    return (
      <div
        key={itemId}
        draggable
        data-ribbon-editable-item={itemId}
        data-ribbon-editable-menu={menuId}
        onDragStart={(e) => {
          e.stopPropagation();
          setDraggedItem({ menuId, itemId });
          try {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', `${menuId}:${itemId}`);
          } catch {
            // ignore in synthetic drag events
          }
        }}
        onDragOver={(e) => {
          if (draggedItem) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onDrop={(e) => {
          if (!draggedItem) return;
          e.preventDefault();
          e.stopPropagation();
          transferRibbonMenuItem(draggedItem.menuId, menuId, draggedItem.itemId, index);
          setDraggedItem(null);
        }}
        onDragEnd={() => setDraggedItem(null)}
        className="flex items-center gap-0.5 rounded-lg border border-dashed border-sky-400 bg-sky-50/70 p-0.5 dark:border-sky-500/60 dark:bg-sky-950/30 cursor-grab"
      >
        <div
          onClickCapture={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          className="pointer-events-auto opacity-95"
        >
          {content}
        </div>
        <div className="flex items-center gap-0.5 px-0.5 shrink-0">
          <button
            type="button"
            data-ribbon-inline-prev={itemId}
            disabled={index === 0}
            aria-label={isFa ? `جابجایی ${displayName} به قبل` : `Move ${displayName} left`}
            title={isFa ? 'جابجایی به قبل' : 'Move left'}
            onClick={(e) => {
              e.stopPropagation();
              moveRibbonMenuItem(menuId, itemId, -1);
            }}
            className="flex h-5 w-4 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-30 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 cursor-pointer"
          >
            {isFa ? <ArrowRight className="h-2.5 w-2.5" /> : <ArrowLeft className="h-2.5 w-2.5" />}
          </button>
          <button
            type="button"
            data-ribbon-inline-next={itemId}
            disabled={index === totalCount - 1}
            aria-label={isFa ? `جابجایی ${displayName} به بعد` : `Move ${displayName} right`}
            title={isFa ? 'جابجایی به بعد' : 'Move right'}
            onClick={(e) => {
              e.stopPropagation();
              moveRibbonMenuItem(menuId, itemId, 1);
            }}
            className="flex h-5 w-4 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-30 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 cursor-pointer"
          >
            {isFa ? <ArrowLeft className="h-2.5 w-2.5" /> : <ArrowRight className="h-2.5 w-2.5" />}
          </button>
          <button
            type="button"
            data-ribbon-inline-remove={itemId}
            aria-label={isFa ? `حذف ${displayName}` : `Remove ${displayName}`}
            title={isFa ? 'حذف از این منو' : 'Remove from menu'}
            onClick={(e) => {
              e.stopPropagation();
              removeRibbonMenuItem(menuId, itemId);
            }}
            className="flex h-5 w-4 items-center justify-center rounded border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-300 cursor-pointer"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>
    );
  };

  const quickItems = ribbonMenuConfig.menus.quick;

  return (
    <div
      data-top-tool-ribbon
      data-ribbon-customize-mode={inlineEditMode ? 'true' : undefined}
      data-ribbon-collapsed={ribbonCollapsed ? 'true' : undefined}
      className="flex w-full flex-col border-b border-slate-200 bg-white text-slate-900 shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
    >
      {/* Hidden file inputs for Add Docs, Insert Image Overlay, and Open .prsp */}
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
        accept=".prsp,.psp,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void openPspProjectFile(f);
          e.target.value = '';
        }}
      />

      {/* TOP STRIP: Category Tabs + Always-Visible Quick-Access Strip + Menu Customization Controls */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 bg-slate-50/90 px-2.5 py-1 dark:bg-slate-950/50 ${
          ribbonCollapsed ? '' : 'border-b border-slate-200 dark:border-slate-800'
        }`}
      >
        {/* Category Tabs */}
        <div
          role="tablist"
          aria-label={isFa ? 'دسته‌بندی ابزارها' : 'Ribbon Categories'}
          data-ribbon-category-tabs
          className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900"
        >
          {categories.map((cat, idx) => {
            const active = activeCategory === cat.id;
            const theme = RIBBON_CATEGORY_THEMES[cat.id];
            const CatIcon = RIBBON_CATEGORY_ICONS[cat.id];
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                draggable={inlineEditMode}
                aria-selected={active}
                data-ribbon-category={cat.id}
                data-ribbon-tab-theme={cat.id}
                onDragStart={() => setDraggedCategoryIdx(idx)}
                onDragOver={(e) => {
                  if (inlineEditMode && draggedCategoryIdx !== null) {
                    e.preventDefault();
                  }
                }}
                onDrop={() => {
                  if (
                    inlineEditMode &&
                    draggedCategoryIdx !== null &&
                    draggedCategoryIdx !== idx
                  ) {
                    reorderRibbonCategoryTabs(draggedCategoryIdx, idx);
                  }
                  setDraggedCategoryIdx(null);
                }}
                onDragEnd={() => setDraggedCategoryIdx(null)}
                onClick={() => {
                  setActiveCategory(cat.id);
                  if (ribbonCollapsed) setRibbonCollapsed(false);
                }}
                onDoubleClick={() => setRibbonCollapsed(!ribbonCollapsed)}
                title={
                  isFa
                    ? 'کلیک: نمایش ابزارها · دوبار کلیک: جمع/باز کردن ریبون'
                    : 'Click: show tools · Double-click: collapse/expand ribbon'
                }
                className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  inlineEditMode ? 'border border-dashed border-sky-400/70' : ''
                } ${active ? (ribbonCollapsed ? theme.tabIdle : theme.tabActive) : theme.tabIdle}`}
              >
                <CatIcon
                  aria-hidden="true"
                  data-ribbon-tab-icon={cat.id}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span>{cat.label}</span>
              </button>
            );
          })}
        </div>

        {/* Always-Visible Quick-Access Strip */}
        <div
          data-ribbon-quick-access
          aria-label={isFa ? 'دسترسی سریع ابزارهای پرکاربرد' : 'Quick Access Frequent Tools'}
          onDragOver={(e) => {
            if (inlineEditMode && draggedItem) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            if (!inlineEditMode || !draggedItem) return;
            e.preventDefault();
            transferRibbonMenuItem(draggedItem.menuId, 'quick', draggedItem.itemId);
            setDraggedItem(null);
          }}
          className={`flex flex-1 flex-wrap items-center gap-1 ${
            inlineEditMode ? 'rounded-md border border-dashed border-sky-300 bg-sky-50/30 p-0.5 dark:border-sky-700/50' : ''
          }`}
        >
          <span className="hidden xl:inline px-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500">
            {isFa ? 'دسترسی سریع:' : 'Quick:'}
          </span>

          {quickItems.map((itemId, index) => {
            const prevId = index > 0 ? quickItems[index - 1] : null;
            const needsAdjDivider =
              !inlineEditMode &&
              index > 0 &&
              ADJUSTMENT_ITEM_SET.has(itemId) &&
              prevId !== null &&
              !ADJUSTMENT_ITEM_SET.has(prevId);
            return (
              <React.Fragment key={itemId}>
                {needsAdjDivider && (
                  <div
                    className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-0.5 shrink-0"
                    aria-hidden="true"
                  />
                )}
                {renderEditableRibbonItem(itemId, 'quick', index, quickItems.length)}
              </React.Fragment>
            );
          })}

          {inlineEditMode && (
            <button
              type="button"
              data-ribbon-inline-add="quick"
              onClick={() => openCustomizerFor('quick')}
              title={isFa ? 'افزودن ابزار به دسترسی سریع' : 'Add command to Quick strip'}
              className="flex h-6 items-center gap-1 rounded-md border border-dashed border-sky-500 bg-white px-2 text-[10px] font-bold text-sky-700 hover:bg-sky-50 dark:border-sky-400 dark:bg-slate-800 dark:text-sky-300 cursor-pointer shrink-0"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>{isFa ? 'افزودن' : 'Add'}</span>
            </button>
          )}
        </div>

        {/* Non-removable Menu Customization Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-ribbon-inline-edit-toggle
            aria-pressed={inlineEditMode}
            onClick={() => {
              if (!inlineEditMode && ribbonCollapsed) setRibbonCollapsed(false);
              setInlineEditMode((v) => !v);
            }}
            title={
              isFa
                ? 'حالت کشیدن، جابجایی و حذف مستقیم در منوها'
                : 'Toggle direct drag-and-drop & remove controls on ribbon'
            }
            className={`flex h-6 items-center gap-1 rounded-md border px-2 text-[10px] font-bold whitespace-nowrap transition-colors cursor-pointer ${
              inlineEditMode
                ? 'border-emerald-500 bg-emerald-600 text-white shadow-xs dark:bg-emerald-500'
                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {inlineEditMode ? (
              <>
                <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{isFa ? 'پایان ویرایش' : 'Done'}</span>
              </>
            ) : (
              <>
                <Move className="h-3 w-3 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                <span>{isFa ? 'جابجایی' : 'Arrange'}</span>
              </>
            )}
          </button>

          <button
            type="button"
            data-ribbon-customize-toggle
            onClick={() => openCustomizerFor(activeCategory)}
            title={
              isFa
                ? 'شخصی‌سازی کامل منوها (افزودن، حذف و جابجایی)'
                : 'Customize Menus (Add, Remove, Reorder)'
            }
            className="flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-700 hover:border-sky-400 hover:bg-sky-50 hover:text-sky-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap transition-colors cursor-pointer"
          >
            <LayoutList className="h-3 w-3 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{isFa ? 'شخصی‌سازی منوها' : 'Customize'}</span>
          </button>

          <button
            type="button"
            data-ribbon-collapse-toggle
            aria-expanded={!ribbonCollapsed}
            aria-label={
              ribbonCollapsed
                ? isFa
                  ? 'باز کردن ریبون بالا'
                  : 'Expand top ribbon'
                : isFa
                  ? 'جمع کردن ریبون بالا'
                  : 'Collapse top ribbon'
            }
            title={
              ribbonCollapsed
                ? isFa
                  ? 'باز کردن ریبون بالا'
                  : 'Expand top ribbon'
                : isFa
                  ? 'جمع کردن ریبون بالا برای فضای بیشتر'
                  : 'Collapse top ribbon for more space'
            }
            onClick={() => setRibbonCollapsed(!ribbonCollapsed)}
            className={`flex h-6 w-6 items-center justify-center rounded-md border transition-colors cursor-pointer shrink-0 ${
              ribbonCollapsed
                ? 'border-sky-400 bg-sky-50 text-sky-700 hover:bg-sky-100 dark:border-sky-500/60 dark:bg-sky-950/50 dark:text-sky-300'
                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
            }`}
          >
            {ribbonCollapsed ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Inline Edit Hint Banner */}
      {!ribbonCollapsed && inlineEditMode && (
        <div
          data-ribbon-inline-banner
          className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-200 bg-sky-50/90 px-3 py-1 text-[11px] text-sky-900 dark:border-sky-500/30 dark:bg-sky-950/40 dark:text-sky-200"
        >
          <span className="font-semibold">
            {isFa
              ? 'حالت ویرایش منوها فعال است: ابزارها را بکشید و رها کنید (حتی بین دسترسی سریع و تب فعلی)، با فلش‌ها جابجا کنید، با × حذف کنید یا دکمه افزودن را بزنید.'
              : 'Inline Menu Edit Mode: Drag & drop items to reorder or transfer between Quick and the active tab, nudge with arrows, remove with ×, or click + Add.'}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => openCustomizerFor(activeCategory)}
              className="rounded border border-sky-300 bg-white px-2 py-0.5 text-[10px] font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-700 dark:bg-slate-900 dark:text-sky-300 cursor-pointer"
            >
              {isFa ? 'پنجره کامل مدیریت منوها' : 'Open Full Menu Customizer'}
            </button>
          </div>
        </div>
      )}

      {/* CATEGORY PANELS: Color-coordinated with the active category tab */}
      {!ribbonCollapsed && (
      <div
        data-ribbon-panel-shell
        data-ribbon-active-theme={activeCategory}
        className={`px-2.5 py-1.5 transition-colors ${activeCategoryTheme.panelContainer}`}
      >
        {ribbonMenuConfig.categoryOrder.map((catId) => {
          const panelItems = ribbonMenuConfig.menus[catId] ?? [];
          const isPanelActive = activeCategory === catId;
          const dividerSet = DIVIDER_BEFORE_BY_CATEGORY[catId];
          const theme = RIBBON_CATEGORY_THEMES[catId];

          const renderCategoryNodes = () => {
            if (inlineEditMode) {
              return panelItems.map((itemId, idx) => (
                <React.Fragment key={itemId}>
                  {renderEditableRibbonItem(itemId, catId, idx, panelItems.length)}
                </React.Fragment>
              ));
            }

            const nodes: React.ReactNode[] = [];
            let i = 0;
            while (i < panelItems.length) {
              const itemId = panelItems[i];
              if (PDF_EXPORT_GROUP_SET.has(itemId)) {
                const startIdx = i;
                const groupIds: RibbonItemId[] = [];
                while (i < panelItems.length && PDF_EXPORT_GROUP_SET.has(panelItems[i])) {
                  groupIds.push(panelItems[i]);
                  i++;
                }
                const needsGroupDivider =
                  startIdx > 0 &&
                  dividerSet !== undefined &&
                  groupIds.some((gid) => dividerSet.has(gid));
                nodes.push(
                  <React.Fragment key={`pdf-group-${startIdx}`}>
                    {needsGroupDivider && (
                      <div
                        className={`h-6 w-px mx-0.5 ${theme.divider}`}
                        aria-hidden="true"
                      />
                    )}
                    <div
                      data-ribbon-pdf-export-group
                      className={`flex flex-wrap items-center gap-1 rounded-lg border px-1.5 py-0.5 shadow-2xs ${theme.subGroupBox}`}
                    >
                      {groupIds.map((gid, gOffset) => (
                        <React.Fragment key={gid}>
                          {renderEditableRibbonItem(gid, catId, startIdx + gOffset, panelItems.length)}
                        </React.Fragment>
                      ))}
                    </div>
                  </React.Fragment>
                );
                continue;
              }

              const showDivider =
                i > 0 &&
                dividerSet !== undefined &&
                dividerSet.has(itemId);
              nodes.push(
                <React.Fragment key={itemId}>
                  {showDivider && (
                    <div
                      className={`h-6 w-px mx-0.5 ${theme.divider}`}
                      aria-hidden="true"
                    />
                  )}
                  {renderEditableRibbonItem(itemId, catId, i, panelItems.length)}
                </React.Fragment>
              );
              i++;
            }
            return nodes;
          };

          return (
            <div
              key={catId}
              role="tabpanel"
              data-ribbon-category-panel={catId}
              data-ribbon-panel-theme={catId}
              aria-hidden={!isPanelActive}
              onDragOver={(e) => {
                if (inlineEditMode && isPanelActive && draggedItem) {
                  e.preventDefault();
                }
              }}
              onDrop={(e) => {
                if (!inlineEditMode || !isPanelActive || !draggedItem) return;
                e.preventDefault();
                transferRibbonMenuItem(draggedItem.menuId, catId, draggedItem.itemId);
                setDraggedItem(null);
              }}
              className={
                isPanelActive ? 'flex flex-wrap items-center gap-1.5' : 'hidden'
              }
            >
              {renderCategoryNodes()}

              {panelItems.length === 0 && (
                <span className="px-2 py-1 text-[11px] italic text-slate-400 dark:text-slate-500">
                  {isFa
                    ? 'این منو خالی است — برای اضافه کردن ابزار روی «شخصی‌سازی منوها» کلیک کنید.'
                    : 'This menu is empty — click Customize to add commands.'}
                </span>
              )}

              {inlineEditMode && (
                <button
                  type="button"
                  data-ribbon-inline-add={catId}
                  onClick={() => openCustomizerFor(catId)}
                  className="flex h-8 items-center gap-1.5 rounded-md border border-dashed border-sky-500 bg-sky-50/60 px-2.5 text-[11px] font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-400 dark:bg-sky-950/30 dark:text-sky-300 cursor-pointer shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isFa ? 'افزودن ابزار به این منو' : 'Add Command'}</span>
                </button>
              )}
            </div>
          );
        })}
      </div>
      )}

      {/* Full Customize Menus Modal */}
      <RibbonCustomizeModal
        open={showCustomizeMenusModal}
        initialMenuId={customizeInitialMenu}
        onClose={() => setModalState('customizeMenus', false)}
        onStartInlineEdit={() => setInlineEditMode(true)}
      />
    </div>
  );
};
