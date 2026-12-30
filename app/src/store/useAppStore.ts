/**
 * PrintStudio Pro — Central Zustand Store with Command Pattern Undo/Redo
 */

import { create } from 'zustand';
import type { AutoBackupStatus } from '@shared/ipc-channels';
import type {
  AppSettings,
  BatchJobItem,
  BookmarkItem,
  CellEffectsOverride,
  CustomCellSlot,
  DuplexMode,
  EffectsSettings,
  ImageExportOptions,
  ImageExportOverwriteMode,
  LayoutSettings,
  MarginsMm,
  PageItem,
  PageOverlay,
  PageOverlayText,
  PageOverlayNumbering,
  PageOverlayImage,
  PageOverlayShape,
  ShapeType,
  ComputedSheetSide,
  TextScriptRange,
  PageNumberSettings,
  PageRotation,
  PageTransform,
  PdfExportOptions,
  PrinterDiagnosticsResult,
  PrinterInfo,
  RulerGuide,
  PrinterMarginResult,
  PrinterProfileSettings,
  PrinterTroubleshootFixAction,
  PrintJobRequest,
  PspProjectFile,
  SavedPrinterHardwareConfig,
  SerializedSourceDocument,
  SettingsPreset,
  ShadowBalanceSettings,
  SourceDocument,
  SpoolerJobInfo,
  VirtualPrinterConfig,
  VirtualPrinterIncomingPayload,
  VirtualPrinterStatus,
  WatermarkSettings,
  LithoColorSettings,
  LithoExportSettings,
  LithoFormPlacement,
  LithoHotFolderIncomingFile,
  LithoHotFolderStatus,
  LithoJobPreset,
  LithoPlateSizePreset,
  LithoQueueJob,
  LithoSpotHandling,
} from '@shared/models';
import {
  clearCrispPreviewCache,
  configureVectorPreview,
  crispCacheBytesFor,
  crispPreviewStats,
  releaseCrispPreviewDocument,
  setCrispPreviewByteBudget,
  setCrispPreviewCacheLimit,
  setCrispPreviewEnabled,
} from '../engine/vectorPreviewBridge';
import {
  DEFAULT_PRINT_PRICING_CONFIG,
  applySavedHardwareDefaultsToPrinters,
  base64ToUint8Array,
  findSavedPrinterConfigKey,
  getSavedPrinterHardwareConfig,
  isPrinterAutoPortraitDuplexEnabled,
  isPrinterInvertDuplexEdgeEnabled,
  isPrinterPreferDirectGdiEnabled,
  mergeSavedHardwareIntoProfile,
  resolveAutoPortraitDuplexPlan,
  resolveCompatiblePrintPaperName,
  sanitizeDriverText,
  sanitizeEraseColor,
  sanitizeEraseShapes,
  sanitizeRulerGuides,
  sanitizeSavedPrinterHardwareConfig,
  uint8ArrayToBase64,
  type EraseShape,
} from '@shared/models';
import { commitEraseShape } from '../engine/imageErase';
import { DEFAULT_POSTER_SETTINGS } from '../engine/posterTiling';
import { sanitizeSequence } from '../engine/numberingSequence';
import {
  DEFAULT_SHADOW_BALANCE,
  effectiveInvert,
  inheritedInvert,
  normalizeShadowBalance,
} from '../engine/effectsPipeline';
import { analyzePageIllumination } from '../engine/shadowRemoval';
import { CommandHistoryManager } from '../engine/commandHistory';
import {
  getDefaultPageNumberSettings,
  getDefaultWatermarkSettings,
} from '../engine/watermarkEngine';
import { readImagesFromSystemClipboard } from '../engine/clipboardImport';
import {
  buildCrispPageSvgDataUrl,
  decodedPageToDataUrl,
  isSupportedDocumentFileNameOrType,
  parsePageRangeText,
  triggerBlobDownload,
} from '../engine/pdfHelpers';
import { clampMarginsToMin, resolvePrinterMinMargins } from '../engine/sheetInteraction';
import {
  BUILTIN_MARGIN_PRESETS_MM,
  DEFAULT_LAST_CUSTOM_MARGINS_MM,
  type MarginPresetId,
} from '../engine/marginPresets';
import {
  detectPdfPaperRecommendation,
  findDriverPaperOptionForPreset,
} from '../engine/paperSizeRecommendation';
import {
  SHEET_DEFAULT_PRESET_ID,
  SHEET_DEFAULT_PRESET_SHORTCUT,
  STANDARD_PAPER_SIZES,
  sanitizePrinterInfo,
  sanitizePresetFolder,
  sanitizePresetTags,
  sanitizeSettingsPresetList,
  sanitizeSettingsShortcut,
} from '@shared/models';
import {
  imageDropPlacement,
  imageOverlayFromPlacement,
  newOverlayId as newImageId,
  sheetImagePlacement,
} from '../engine/imageOverlays';
import { defaultShapeStyle, normalizeShapeStyle, shapeCapabilities } from '../engine/shapes';
import { resolveMultiOverlayAlignUpdates, type AlignDirection } from '../engine/alignEngine';
import { isImageFile, measureImage, readFileAsDataUrl } from '../engine/imageImport';
import {
  DEFAULT_IMAGE_EXPORT_OPTIONS,
  IMAGE_FORMAT_MIME,
  buildImageExportFilenames,
  formatFileSizeHuman,
  getExportScopeResolution,
  sanitizeImageFilenamePrefix,
} from '../engine/imageExportService';
import { centeredAspectCrop, cropToMm, IDENTITY_TRANSFORM, normalizeInsets, pageCropFractions, rotatedCropBoxToDisplayQuad, rotateInsets, type Insets } from '../engine/pageGeometry';
import {
  DEFAULT_PERSPECTIVE_QUAD,
  clonePerspectiveQuad,
  isConvexQuad,
  isDefaultPerspectiveQuad,
  orderCornersClockwise,
  sourcePointToDisplay,
  type PerspectiveAspectPreset,
  type PerspectiveQuad,
} from '../engine/perspectiveMath';
import { computeImpositionSheets, getSheetDimensionsMm, sortCellsByLayer, stripTrailingEmptyDuplexSides } from '../engine/layoutEngine';
import { ipcBridge, selectOptimalPrinter } from '../engine/ipcBridge';
import { adjustScriptRanges, setScriptRange } from '../engine/textFormatting';
import { buildBatchExecutionPlan, nUpToRowsCols } from '../engine/batchService';
import {
  computeAutoPackPlan,
  computeMultiImageAutoPackPlan,
  getPageDisplayDimensionsMm,
  type AutoPackPlan,
} from '../engine/autoPack';
import type {
  MergeAlignment,
  MergeCrossAxisMode,
  MergeDirection,
} from '../engine/imageMerge';
import {
  buildTicketStudioLayout,
  buildTicketStudioOverlays,
  createBlankTicketSource,
  createDefaultTicketConfig,
  generateTicketPages,
  getTicketGridMetrics,
  type TicketConfig,
} from '../engine/ticketNumbering';
import {
  OFFSET_ICC_PROFILES,
  createDefaultLithoColorSettings,
  createDefaultLithoFormPlacement,
  createDefaultLithoPresets,
  normalizeLithoFormPlacement,
  parseIccProfileBytes,
} from '../engine/lithographyColor';
import { runLithographyPreflight } from '../engine/lithographyRules';
import { globalThumbnailCache } from '../engine/pageCache';
import type { LithoExportResult } from '../engine/lithographyExport';
import {
  addRibbonItemToMenu,
  createDefaultRibbonMenuConfig,
  loadStoredRibbonMenuConfig,
  moveRibbonCategory,
  moveRibbonItem,
  normalizeRibbonMenuConfig,
  removeRibbonItemFromMenu,
  reorderRibbonCategories,
  reorderRibbonItem,
  saveStoredRibbonMenuConfig,
  transferRibbonItemBetweenMenus,
  type RibbonCategoryId,
  type RibbonItemId,
  type RibbonMenuConfig,
  type RibbonMenuId,
} from '../engine/ribbonCustomization';

function yieldBackgroundTurn(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise((resolve) => {
      try {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel.port1.onmessage = null;
          channel.port1.close();
          channel.port2.close();
          resolve();
        };
        channel.port2.postMessage(undefined);
      } catch {
        setTimeout(resolve, 0);
      }
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export type AutoPackMode = 'repeat-single' | 'multi-uniform' | 'multi-mixed';

export interface AutoPackRequest {
  pageId?: string;
  mode?: AutoPackMode;
  targetPageIds?: string[];
  widthMm: number;
  heightMm: number;
  lockAspect: boolean;
  horizontalGapMm: number;
  verticalGapMm: number;
  outerMarginMm: number;
  allowRotateForMax: boolean;
  allowMixedOrientation?: boolean;
  centerOnSheet: boolean;
  onlySelectedPage?: boolean;
  maximizeSpacing?: boolean;
  addCutLines?: boolean;
}

export type AppMode = 'studio' | 'batch' | 'ticket' | 'lithography';

export type RibbonTabId =
  | 'file'
  | 'layout'
  | 'effects'
  | 'insert'
  | 'crop'
  | 'pdf'
  | 'batch'
  | 'printers'
  | 'view';

export type InspectorToolId =
  | 'layout'
  | 'margins'
  | 'crop'
  | 'effects'
  | 'text'
  | 'numbering'
  | 'image'
  | 'shape'
  | 'eraser'
  | 'watermark'
  | 'booklet'
  | 'poster'
  | 'pdf'
  | 'batch'
  | 'printers'
  | 'view'
  | 'file';

export type CanvasTool = 'move' | 'crop' | 'perspective-crop' | 'layout' | 'measure';

export interface SheetMeasurementLine {
  id: string;
  sheetIndex: number;
  start: { x: number; y: number };
  end: { x: number; y: number };
}

export type WorkspaceDrawerState = 'batch' | 'printers' | 'closed' | null;

export type PageEditScope = 'current' | 'selected' | 'all';

export type PreviewViewMode = 'single' | 'double' | 'grid' | 'continuous';

export interface PdfPreviewModalState {
  url: string;
  fileName: string;
  pageCount: number;
  byteLength: number;
}

export interface ToastNotification {
  id: string;
  type: 'success' | 'info' | 'warning' | 'error';
  title: string;
  message?: string;
}

interface WorkspaceSnapshot {
  documents: SourceDocument[];
  pages: PageItem[];
  bookmarks: BookmarkItem[];
  layout: LayoutSettings;
  effects: EffectsSettings;
  watermark: WatermarkSettings;
  pageNumbering: PageNumberSettings;
  overlays: PageOverlay[];
}

const historyManager = new CommandHistoryManager<WorkspaceSnapshot>(300);

let printRunSequence = 0;
let activePrintRunId = 0;
const canceledPrintRuns = new Set<number>();
let activeSpoolerJob: { printerName: string; jobId: number } | null = null;
const profileSyncSeq = new Map<string, number>();
let batchRunPaused = false;
const canceledBatchJobIds = new Set<string>();

function syncPrintersDuplex(printers: PrinterInfo[], duplexMode: DuplexMode): PrinterInfo[] {
  let changed = false;
  const next = printers.map((p) => {
    if (p.activeProfile.duplexMode === duplexMode) return p;
    changed = true;
    return { ...p, activeProfile: { ...p.activeProfile, duplexMode } };
  });
  return changed ? next : printers;
}

function syncPrintersWithLayout(
  printers: PrinterInfo[],
  selectedPrinterName: string,
  nextLayout: LayoutSettings
): PrinterInfo[] {
  const duplexSynced = syncPrintersDuplex(printers, nextLayout.duplexMode);
  if (!selectedPrinterName) return duplexSynced;
  let changed = false;
  const stdDims = nextLayout.paperSize !== 'Custom' ? STANDARD_PAPER_SIZES[nextLayout.paperSize] : null;
  const next = duplexSynced.map((p) => {
    if (p.name !== selectedPrinterName) return p;
    const matchedPaperOpt =
      p.capabilities.paperOptions?.find(
        (o) =>
          (p.activeProfile.paperName &&
            nextLayout.paperSize === p.activeProfile.paperSize &&
            o.name.toLowerCase() === p.activeProfile.paperName.toLowerCase()) ||
          o.id === nextLayout.paperSize
      ) ?? null;
    const widthMm =
      nextLayout.paperSize === 'Custom'
        ? nextLayout.customWidthMm
        : matchedPaperOpt
          ? Math.min(matchedPaperOpt.widthMm, matchedPaperOpt.heightMm)
          : stdDims?.widthMm ?? nextLayout.customWidthMm;
    const heightMm =
      nextLayout.paperSize === 'Custom'
        ? nextLayout.customHeightMm
        : matchedPaperOpt
          ? Math.max(matchedPaperOpt.widthMm, matchedPaperOpt.heightMm)
          : stdDims?.heightMm ?? nextLayout.customHeightMm;
    const paperName =
      nextLayout.paperSize === 'Custom'
        ? 'Custom'
        : matchedPaperOpt?.name ?? nextLayout.paperSize;
    const ap = p.activeProfile;
    if (
      ap.paperSize === nextLayout.paperSize &&
      ap.paperName === paperName &&
      ap.orientation === nextLayout.orientation &&
      ap.duplexMode === nextLayout.duplexMode &&
      ap.paperWidthMm === widthMm &&
      ap.paperHeightMm === heightMm
    ) {
      return p;
    }
    changed = true;
    return {
      ...p,
      activeProfile: {
        ...ap,
        paperSize: nextLayout.paperSize,
        paperName,
        paperWidthMm: widthMm,
        paperHeightMm: heightMm,
        orientation: nextLayout.orientation,
        duplexMode: nextLayout.duplexMode,
      },
    };
  });
  return changed ? next : duplexSynced;
}

function syncDuplexOnLayoutAndPrinters(
  layout: LayoutSettings,
  printers: PrinterInfo[],
  duplexMode: DuplexMode
): { layout: LayoutSettings; printers: PrinterInfo[] } {
  const nextBooklet =
    layout.booklet && (duplexMode === 'long-edge' || duplexMode === 'short-edge') && layout.booklet.duplexMode !== duplexMode
      ? { ...layout.booklet, duplexMode }
      : layout.booklet;
  const nextLayout: LayoutSettings =
    layout.duplexMode === duplexMode && nextBooklet === layout.booklet
      ? layout
      : { ...layout, duplexMode, ...(nextBooklet !== layout.booklet ? { booklet: nextBooklet } : {}) };
  return {
    layout: nextLayout,
    printers: syncPrintersDuplex(printers, duplexMode),
  };
}

function persistDuplexAcrossPrinters(
  printers: PrinterInfo[],
  duplexMode: DuplexMode,
  excludePrinterName?: string
): void {
  for (const p of printers) {
    if (excludePrinterName && p.name === excludePrinterName) continue;
    void ipcBridge.updatePrinterProfile(p.name, { ...p.activeProfile, duplexMode }).catch(() => {});
  }
}

function detectCellsMostlyRotatedLandscape(
  sheets: ComputedSheetSide[],
  layout: LayoutSettings
): boolean {
  if (layout.booklet?.enabled || layout.poster?.enabled || layout.rows !== 1 || layout.cols !== 1) {
    return false;
  }
  let rotatedLandscape = 0;
  let upright = 0;
  const maxInspect = Math.min(sheets.length, 24);
  for (let i = 0; i < maxInspect; i++) {
    for (const cell of sheets[i].cells) {
      if (!cell.page || cell.page.isBlankPage) continue;
      if (cell.effectiveRotation === 90 || cell.effectiveRotation === 270) {
        rotatedLandscape++;
      } else {
        upright++;
      }
    }
  }
  return rotatedLandscape > upright;
}

export const DEFAULT_LAYOUT: LayoutSettings = {
  paperSize: 'A4',
  customWidthMm: 210,
  customHeightMm: 297,
  orientation: 'portrait',
  rows: 1,
  cols: 1,
  placementMode: 'sequential',
  uniqueScale: false,
  marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
  marginMode: 'printer',
  horizontalGutterMm: 6,
  verticalGutterMm: 6,
  scaleMode: 'fit',
  customScalePercent: 100,
  alignment: 'center',
  autoRotateToFit: true,
  duplexMode: 'long-edge',
  sheetOrder: 'rtl',
  manualDuplex: false,
  showCellBorders: false,
  showCropMarks: false,
  mirrorPrint: false,
  booklet: { enabled: false, direction: 'rtl', signatureSize: 0, spineWidthMm: 4, creepMm: 0.2, duplexMode: 'short-edge', outerMarginMm: 10, compensateCreep: true },
  poster: { ...DEFAULT_POSTER_SETTINGS },
};

function cloneDefaultLayout(): LayoutSettings {
  return {
    ...DEFAULT_LAYOUT,
    marginsMm: { ...DEFAULT_LAYOUT.marginsMm },
    ...(DEFAULT_LAYOUT.booklet ? { booklet: { ...DEFAULT_LAYOUT.booklet } } : {}),
    ...(DEFAULT_LAYOUT.poster ? { poster: { ...DEFAULT_LAYOUT.poster } } : {}),
  };
}

export const DEFAULT_EFFECTS: EffectsSettings = {
  enabled: true,
  scope: 'all',
  invert: false,
  invertPdfStrategy: 'vector-blend',
  grayscale: false,
  blackAndWhite: false,
  threshold: 135,
  blackText: false,
  brightness: 0,
  contrast: 0,
  gamma: 1.0,
  sharpness: 0,
  shadowBalance: { ...DEFAULT_SHADOW_BALANCE },
};

function hasActiveVisualEffects(effects: EffectsSettings): boolean {
  return Boolean(
    effects.enabled &&
      (effects.invert ||
        effects.grayscale ||
        effects.blackAndWhite ||
        effects.blackText ||
        effects.brightness !== 0 ||
        effects.contrast !== 0 ||
        Math.abs(effects.gamma - 1) > 0.001 ||
        effects.sharpness !== 0 ||
        effects.shadowBalance?.enabled)
  );
}

const SIDEBAR_WIDTH_MIN = 180;
const SIDEBAR_WIDTH_MAX = 560;
const SIDEBAR_WIDTH_DEFAULT = 288;
const THUMB_SIZE_MIN = 72;
const THUMB_SIZE_MAX = 240;
const THUMB_SIZE_DEFAULT = 112;

function readStoredNumber(key: string, min: number, max: number, fallback: number): number {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const val = Number(raw);
    return Number.isFinite(val) ? Math.max(min, Math.min(max, Math.round(val))) : fallback;
  } catch {
    return fallback;
  }
}

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function writeStoredNumber(key: string, value: number): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, String(value));
    }
  } catch {
    // ignore storage errors
  }
}

export const DEFAULT_SETTINGS: AppSettings = {
  language: 'en',
  theme: 'light',
  unit: 'mm',
  calendar: 'shamsi',
  userName: 'اپراتور چاپخانه مرکزی',
  defaultOutputFolder: 'C:\\PrintStudio\\Output',
  maxCachePages: 400,
  bwPageTariffRials: 15_000,
  colorPageTariffRials: 65_000,
  duplexDiscountPercent: 12,
  pricingConfig: DEFAULT_PRINT_PRICING_CONFIG,
  autoSaveIntervalSec: 30,
  autoBackupEnabled: true,
  autoBackupIntervalMinutes: 10,
  autoBackupRetentionDays: 7,
  autoSelectPrinterByPaperAndColor: true,
  autoDeskewOnImport: false,
  defaultPrinterName: '',
  printerHardwareDefaults: {},
  // Vector pages are re-rendered at the size they are shown — the only way a hairline stays a hairline.
  // The cost is bounded by the cache limit and the render queue, not by how big the file is.
  previewFidelity: 'crisp',
};

/** Why a profile edit was refused; the panel turns these into one-line messages in both languages. */
export type SettingsPresetEditError =
  | 'unknown-id' | 'empty-name' | 'duplicate-name' | 'builtin'
  | 'bad-shortcut' | 'reserved-shortcut' | 'duplicate-shortcut';
export type SettingsPresetEditResult = { ok: true; id: string } | { ok: false; error: SettingsPresetEditError };

const INITIAL_BATCH_QUEUE: BatchJobItem[] = [];

export interface TextEditSession {
  overlayId: string; occurrenceKey: string; text: string; ranges: TextScriptRange[];
  selectionStart: number; selectionEnd: number;
}

export interface PrintProgressState {
  active: boolean;
  jobTitle: string;
  printerName: string;
  stage:
    | 'preparing'
    | 'rendering'
    | 'sending'
    | 'printing'
    | 'canceling'
    | 'canceled'
    | 'completed'
    | 'error';
  percent: number;
  currentSheet: number;
  totalSheets: number;
  spoolerJobId?: number;
  paperSize?: string;
  paperWidthMm?: number;
  paperHeightMm?: number;
  errorMessage?: string;
  retryRequest?: PrintJobRequest;
  diagnostics?: PrinterDiagnosticsResult | null;
}

interface AppState {
  // Core domain state
  documents: SourceDocument[];
  pages: PageItem[];
  bookmarks: BookmarkItem[];
  layout: LayoutSettings;
  effects: EffectsSettings;
  watermark: WatermarkSettings;
  pageNumbering: PageNumberSettings;
  overlays: PageOverlay[];
  selectedOverlayId: string | null;
  selectedOverlayIds: string[];
  activePageId: string | null;
  textEdit: TextEditSession | null;
  /**
   * Which eraser the pointer uses while it is over a picture, chosen from the Insert tab: `'brush'` paints a
   * round hole along the drag, `'region'` deletes the rectangle it drags out, `'off'` lets the pointer move
   * the picture as usual. UI state, deliberately never part of a saved sheet profile.
   */
  eraseTool: import('../engine/imageErase').EraseTool;
  /** Brush diameter in millimetres on the sheet — a physical size, like a pen the operator picks up. */
  eraseBrushMm: number;
  /**
   * What the brush lays down: `null` removes the pixels, a `#rrggbb` covers them with that colour. It is the
   * answer to "paint this corner the colour of the background" without touching the picture's own file, and it
   * is what the eyedropper writes when the operator picks a spot on the artwork.
   */
  eraseColor: string | null;
  /**
   * The marquee the region tool has drawn but not yet spent. A region only cuts when `Delete` is pressed, so
   * between the drag and the key it lives here — in the store rather than in the layer, because the key is
   * handled globally and the panel offers the same commit for hands that stay on the mouse.
   */
  erasePending: { overlayId: string; shape: EraseShape } | null;
  settings: AppSettings;

  // Printers & Spooler
  printers: PrinterInfo[];
  selectedPrinterName: string;
  printerMargins: PrinterMarginResult | { status: 'loading' };
  spoolerJobs: SpoolerJobInfo[];
  /** Why the real printer list could not be read, or null when the last attempt worked. */
  printerServiceError: string | null;
  /** What the desktop app says about its print sidecar when no call has failed (e.g. it died). */
  printerServiceNote: string | null;
  isRefreshingPrinters: boolean;
  openingPrinterPrefsName: string | null;
  printerDiagnostics: PrinterDiagnosticsResult | null;
  isDiagnosingPrinter: boolean;

  // Batch Queue, Ticket Numbering & Standalone Environments
  appMode: AppMode;
  batchQueue: BatchJobItem[];
  batchSelectedJobId: string | null;
  isBatchRunning: boolean;
  ticketConfig: TicketConfig;
  ticketSourceDocument: SourceDocument | null;
  ticketSourcePages: PageItem[];
  ticketSelectedSourcePageId: string | null;

  // Offset Prepress & Lithography Environment
  lithoJobs: LithoQueueJob[];
  lithoSelectedJobId: string | null;
  lithoSelectedPageNumber: number;
  lithoColorSettings: LithoColorSettings;
  lithoExportSettings: LithoExportSettings;
  lithoTacThreshold: number;
  lithoPresets: LithoJobPreset[];
  lithoSavedPlateSizes: LithoPlateSizePreset[];
  lithoActivePresetId: string;
  lithoHotFolder: LithoHotFolderStatus;
  lithoBusy: boolean;
  lithoProgress: number;
  lithoLastExportFiles: string[];

  // Windows Virtual Printer
  virtualPrinterStatus: VirtualPrinterStatus | null;
  virtualPrinterBusy: boolean;

  // UI & Workspace State
  activeRibbonTab: RibbonTabId;
  ribbonCollapsed: boolean;
  activeInspectorTool: InspectorToolId;
  inspectorCollapsed: boolean;
  canvasTool: CanvasTool;
  editScope: PageEditScope;
  activeOccurrenceKey: string | null;
  cropDrafts: Record<string, Insets>;
  cellCropDrafts: Record<string, Insets>;
  cropAngleDrafts: Record<string, number>;
  cropLockedAspectRatio: number | null;
  perspectiveDrafts: Record<
    string,
    {
      quad: PerspectiveQuad;
      aspectPreset: PerspectiveAspectPreset;
      customRatioW?: number;
      customRatioH?: number;
      effectiveRotation?: PageRotation;
    }
  >;
  isApplyingPerspectiveCrop: boolean;
  isAutoDetectingPerspective: boolean;
  isDeskewing: boolean;
  isMergingPages: boolean;
  showPreflight: boolean;
  fitPageNonce: number;
  fitWidthNonce: number;
  pdfExportOptions: PdfExportOptions;
  pdfPreviewModal: PdfPreviewModalState | null;
  isGeneratingPdfPreview: boolean;
  workspaceDrawer: WorkspaceDrawerState;
  sidebarTab: 'pages' | 'bookmarks';
  sidebarWidthPx: number;
  sidebarThumbnailSizePx: number;
  activeSheetIndex: number;
  posterPreviewMode: 'master' | 'tiles';
  activePosterTileIndex: number;
  sidebarReveal: { pageId: string; occurrenceKey?: string } | null;
  previewPageRequest: { pageId: string } | null;
  zoomPercent: number;
  zoomMode: 'fit-width' | 'manual';
  viewMode: PreviewViewMode;
  showRulers: boolean;
  snapEnabled: boolean;
  snapToGridEnabled: boolean;
  gridSizeMm: number;
  smartGuidesEnabled: boolean;
  loupeEnabled: boolean;
  cornerMagnifierEnabled: boolean;
  transparentMode: boolean;
  sheetMeasurements: SheetMeasurementLine[];
  isExportingPdf: boolean;
  exportProgress: number;

  // Modals
  showCounterModal: boolean;
  counterModalInitialTab: 'calculator' | 'tariffs' | 'files';
  showPrintModal: boolean;
  showSettingsModal: boolean;
  settingsFocusSection: 'general' | 'printers' | null;
  settingsFocusToken: number;
  showManualDuplexModal: boolean;
  showSplitModal: boolean;
  showPageSetupModal: boolean;
  pageSetupInitialTab: 'margins' | 'paper';
  showOnboardingTour: boolean;
  showShortcutsModal: boolean;
  showSaveAsModal: boolean;
  saveAsDefaultFormat: 'pdf' | 'prsp';
  showExportImagesModal: boolean;
  imageExportFolderPath: string;
  imageExportOptions: ImageExportOptions;
  isExportingImages: boolean;
  exportImagesProgress: number;
  imageExportConflicts: string[];
  currentProjectFilePath: string | null;
  currentProjectFileName: string | null;
  autoBackupStatus: AutoBackupStatus | null;
  lastAutoBackupAt: string | null;
  showCustomizeMenusModal: boolean;
  ribbonMenuConfig: RibbonMenuConfig;
  lastCustomMarginsMm: MarginsMm | null;
  quickPrintCopies: number;
  quickPrintCollate: boolean;
  pendingDuplexPrint: PrintJobRequest | null;
  printProgress: PrintProgressState | null;

  // Undo/Redo metadata
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string;
  redoLabel: string;

  // Notifications
  toasts: ToastNotification[];

  // Actions
  initializeWorkspace: () => Promise<void>;
  loadSampleWorkspace: () => Promise<void>;
  importFiles: (files: File[]) => Promise<void>;
  importFromClipboard: (options?: { target?: 'document' | 'overlay' }) => Promise<number>;
  clearWorkspace: () => void;

  // Undo / Redo
  undo: () => void;
  redo: () => void;

  // Page Operations (A3 - A4)
  togglePageSelectedForPrint: (pageId: string) => void;
  invertAllPrintSelection: () => void;
  /** Inverts the print state of the given pages only — the sidebar context menu works on a selection. */
  invertPagesPrintSelection: (pageIds: string[]) => void;
  highlightPage: (pageId: string, multiSelect?: boolean, rangeSelect?: boolean) => void;
  requestPreviewPage: (pageId: string) => void;
  focusPageFromPreview: (pageId: string | null, preserveSelection?: boolean, occurrenceKey?: string) => void;
  selectAllForPrint: (selected: boolean) => void;
  selectOddEvenForPrint: (mode: 'odd' | 'even') => void;
  invertPrintSelection: () => void;
  reversePageOrder: () => void;
  reorderPage: (fromIndex: number, toIndex: number) => void;
  reorderPages: (pageIds: string[], targetPageId: string, position: 'before' | 'after') => void;
  movePagesToBookmark: (pageIds: string[], targetBookmarkId: string) => void;
  renameBookmark: (bookmarkId: string, newTitle: string) => void;
  movePagesToGroup: (
    pageIds: string[],
    target: { bookmarkId?: string; targetPageId?: string }
  ) => void;
  moveHighlightedPages: (direction: 'up' | 'down') => void;
  rotatePages: (pageIds: string[], deltaDeg: 90 | 180 | 270) => void;
  rotateCell: (pageId: string, occurrenceKey: string, deltaDeg: 90 | 180 | 270) => void;
  setEditScope: (scope: PageEditScope) => void;
  setActiveOccurrenceKey: (occurrenceKey: string | null) => void;
  applyAspectRatioCrop: (pageId: string, scope: PageEditScope, ratio: number, fromFullPage?: boolean) => boolean;
  applyAspectRatioCellCrop: (pageId: string, occurrenceKey: string, ratio: number, fromFullPage?: boolean) => boolean;
  setCropLockedAspectRatio: (ratio: number | null) => void;
  applyPageGeometry: (pageId: string, scope: PageEditScope, edit: { kind: 'crop'; crop: Insets } | { kind: 'transform'; transform: NonNullable<PageItem['overrides']>['transform'] } | { kind: 'reset' }) => void;
  setCropDraft: (pageId: string, scope: PageEditScope, crop: Insets) => void;
  setCellCropDraft: (occurrenceKey: string, crop: Insets) => void;
  setCropAngleDraft: (pageId: string, scope: PageEditScope, angleDeg: number) => void;
  applyCropWithAngle: (items?: Array<{ pageId: string; crop: Insets; angleDeg: number; effectiveRotation: PageRotation }>) => Promise<boolean>;
  applyCellCrop: (pageId: string, occurrenceKey: string, crop: Insets) => void;
  commitCropDrafts: () => void;
  discardCropDrafts: () => void;
  setPerspectiveDraft: (
    pageId: string,
    quad: PerspectiveQuad,
    opts?: {
      aspectPreset?: PerspectiveAspectPreset;
      customRatioW?: number;
      customRatioH?: number;
      effectiveRotation?: PageRotation;
    }
  ) => void;
  resetPerspectiveDraft: (pageId?: string) => void;
  discardPerspectiveDrafts: () => void;
  autoDetectPerspectiveDraft: (pageId?: string, opts?: { silent?: boolean }) => Promise<boolean>;
  applyPerspectiveCrop: (pageIds?: string[]) => Promise<boolean>;
  deskewPages: (pageIds?: string[]) => Promise<number>;
  revertPageDeskew: (pageId: string) => Promise<boolean>;
  applyCellTransform: (pageId: string, occurrenceKey: string, transform: PageTransform) => void;
  resetCellGeometry: (pageId: string, occurrenceKey: string) => void;
  reorderCellLayer: (sheetIndex: number, occurrenceKey: string, direction: 'front' | 'back' | 'forward' | 'backward') => void;
  duplicatePages: (pageIds: string[]) => void;
  /** Merges two or more selected edited pages seamlessly horizontally or vertically into a single unified image page. */
  mergePagesAsImage: (
    pageIds: string[],
    direction: MergeDirection,
    options?: {
      crossAxisMode?: MergeCrossAxisMode;
      align?: MergeAlignment;
      replaceOriginals?: boolean;
    }
  ) => Promise<string | null>;
  makePageArray: (pageId: string, count: number) => void;
  /** Repeats every given page as an array, in one undo step. */
  makePagesArray: (pageIds: string[], count: number) => void;
  insertBlankPageAfter: (pageId?: string) => void;
  /** Adds one blank page after every given page; with no page given it follows the selection. */
  insertBlankPagesAfter: (pageIds: string[]) => void;
  deletePages: (pageIds: string[]) => void;
  removeDocument: (docId: string) => void;
  removeDocuments: (docIds: string[]) => void;
  toggleDocumentCollapse: (docId: string) => void;
  togglePageInvertOverride: (pageId: string) => void;
  /** Sets the invert override on all given pages, or clears it when all of them already have it. */
  togglePagesInvertOverride: (pageIds: string[]) => void;
  splitEveryNPages: (everyN: number) => void;

  // Layout & Effects & Insert
  updateLayout: (patch: Partial<LayoutSettings>, recordUndo?: boolean) => void;
  setNUpMatrix: (rows: number, cols: number, placementMode?: LayoutSettings['placementMode']) => void;
  autoPackPageOnSheet: (request: AutoPackRequest) => AutoPackPlan | null;
  updateMargins: (patch: Partial<LayoutSettings['marginsMm']>) => void;
  applyMarginPreset: (presetId: MarginPresetId) => void;
  addRulerGuide: (guide: RulerGuide) => void;
  moveRulerGuide: (id: string, positionMm: number) => void;
  updateRulerGuide: (id: string, patch: Partial<Pick<RulerGuide, 'locked' | 'color' | 'positionMm'>>) => void;
  removeRulerGuide: (id: string) => void;
  resetMarginsToPrinter: () => void;
  refreshPrinterMargins: () => void;
  commitLayoutGuides: (patch: Partial<Pick<LayoutSettings, 'marginsMm' | 'horizontalGutterMm' | 'verticalGutterMm' | 'booklet'>>) => void;
  updateEffects: (patch: Partial<EffectsSettings>, recordUndo?: boolean) => void;
  applyEffectsToPages: (pageIds: string[], patch: Partial<NonNullable<PageItem['overrides']>>, recordUndo?: boolean) => void;
  applyEffectsToCell: (pageId: string, occurrenceKey: string, patch: Partial<CellEffectsOverride>, recordUndo?: boolean) => void;
  resetPageAndCellEffects: (scopeMode: 'selected' | 'cell' | 'all', pageIds?: string[], occurrenceKey?: string | null) => void;
  updateShadowBalance: (patch: Partial<ShadowBalanceSettings>, recordUndo?: boolean) => void;
  autoBalanceShadowLighting: (options?: { pageId?: string; perPage?: boolean; occurrenceKey?: string | null }) => Promise<void>;
  setPageShadowBalance: (
    pageId: string,
    patch: Partial<ShadowBalanceSettings> | null,
    recordUndo?: boolean
  ) => void;
  toggleGlobalInvert: () => void;
  resetEffects: () => void;
  updateWatermark: (patch: Partial<WatermarkSettings>) => void;
  updatePageNumbering: (patch: Partial<PageNumberSettings>) => void;
  addOverlay: (overlay: PageOverlay) => void;
  updateOverlay: (id: string, patch: Partial<PageOverlay>) => void;
  updateOverlaysBatch: (updates: Array<{ id: string; patch: Partial<PageOverlay> }>, labelFa?: string, labelEn?: string) => void;
  removeOverlay: (id: string) => void;
  removeOverlays: (ids: string[]) => void;
  selectOverlay: (id: string | null, options?: { additive?: boolean; ignoreGroup?: boolean; keepMultiIfSelected?: boolean }) => void;
  setSelectedOverlayIds: (ids: string[]) => void;
  groupOverlays: (ids?: string[]) => string | null;
  ungroupOverlays: (idsOrGroupId?: string | string[]) => void;
  alignOverlays: (direction: AlignDirection, ids?: string[]) => void;
  toggleMirrorPrint: () => void;
  addTextOverlay: () => void;
  addNumberingOverlay: (convertLegacy?: boolean) => void;
  /**
   * Draws a geometric shape on the current page (or on the sheet, when there is no page to sit on) and
   * selects it, so the shape panel opens on the thing that was just inserted. The outline itself is
   * described once, in `engine/shapes.ts`, and shared by the preview and the exported PDF.
   */
  addShapeOverlay: (type: ShapeType, patch?: Partial<PageOverlayShape>) => string | null;
  /** Moves a layer in the stacking order, which is the order of the `overlays` array. */
  reorderOverlay: (overlayId: string, where: 'front' | 'forward' | 'backward' | 'back') => void;
  addImageOverlayFiles: (files: File[], sheet?: ComputedSheetSide, point?: {xMm:number;yMm:number}) => Promise<number>;
  /**
   * Replace the erase gestures of a picture (or all the selected ones with the same list). An empty list is
   * the restore: the file's bytes were never touched, so clearing the list gives the picture back whole.
   */
  setOverlayErase: (overlayId: string, shapes: EraseShape[]) => void;
  /** Commit reversible eraser marks directly to a source PDF/image page. */
  setPageErase: (pageId: string, shapes: EraseShape[]) => void;
  /**
   * Flip the picture's own colours, once per selected overlay. It is a toggle, never a rewrite: the second
   * press is the way back, whatever the selection looked like before.
   */
  toggleOverlayInvert: (overlayIds?: string[]) => void;
  /** Pick the eraser mode from the Insert tab. `'off'` hands the pointer back to moving the picture. */
  setEraseTool: (tool: import('../engine/imageErase').EraseTool) => void;
  /** Brush diameter in millimetres; anything below a hairline or above a sheet is clamped. */
  setEraseBrushMm: (diameterMm: number) => void;
  /** The brush's paint colour, or `null` to take pixels away. Junk is refused, not guessed at. */
  setEraseColor: (color: string | null) => void;
  /** The marquee the region tool selected, waiting for `Delete`. */
  setErasePending: (pending: { overlayId: string; shape: EraseShape } | null) => void;
  /** Spend the pending marquee on its picture — the same thing `Delete` does. */
  commitErasePending: () => void;
  /**
   * Whether a global key belongs to the waiting marquee rather than to the rest of the app: `Delete` applies
   * it, `Escape` throws it away. The keys are app-wide (they belong to whatever the pointer last touched, not
   * to the focused control), so the answer lives next to the state instead of inside the key listener.
   */
  spendEraseKey: (key: string) => boolean;
  beginTextEdit: (id: string, occurrenceKey: string) => void;
  updateTextDraft: (text: string, start: number, end: number) => void;
  selectTextDraft: (start: number, end: number) => void;
  styleTextSelection: (script: 'super' | 'sub') => void;
  insertTextToken: (token: string) => void;
  finishTextEdit: (cancel?: boolean) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;

  // Export & Print & Project
  setPdfExportOptions: (patch: Partial<PdfExportOptions>) => void;
  exportMergedOrImposedPdf: (onlyHighlighted?: boolean, customFileName?: string) => Promise<void>;
  openPdfPreviewModal: () => Promise<void>;
  closePdfPreviewModal: () => void;
  openCounterModal: (tab?: 'calculator' | 'tariffs' | 'files') => void;
  openSettingsModal: (section?: 'general' | 'printers') => void;
  openSaveAsModal: (defaultFormat?: 'pdf' | 'prsp') => void;
  openExportImagesModal: () => Promise<void>;
  setImageExportOptions: (patch: Partial<ImageExportOptions>) => void;
  browseImageExportFolder: () => Promise<string | null>;
  clearImageExportConflicts: () => void;
  exportPagesAsImages: (overrides?: {
    overwriteModeOverride?: ImageExportOverwriteMode;
  }) => Promise<{ status: 'exported' | 'conflict' | 'canceled' | 'empty' | 'error'; fileCount?: number }>;
  savePspProject: (customFileName?: string, options?: { saveAs?: boolean }) => void;
  savePspProjectAs: () => void;
  openPspProjectFile: (file: File) => Promise<void>;
  runAutoBackup: (options?: { force?: boolean; silent?: boolean }) => Promise<boolean>;
  cleanupAutoBackupsNow: () => Promise<number>;
  refreshAutoBackupStatus: () => Promise<void>;
  openAutoBackupFolder: () => Promise<void>;

  // Printers & Spooler
  selectPrinter: (printerName: string, options?: { preserveLayout?: boolean }) => void;
  autoSelectBestPrinter: () => void;
  /** Asks the sidecar for the printer list again and reports exactly why it failed if it does. */
  retryPrinters: () => Promise<void>;
  updatePrinterProfile: (
    printerName: string,
    profile: PrinterProfileSettings | Partial<PrinterProfileSettings>
  ) => Promise<void>;
  savePrinterHardwareDefault: (
    printerName: string,
    patch: Partial<SavedPrinterHardwareConfig>
  ) => Promise<void>;
  resetPrinterHardwareDefault: (printerName: string) => void;
  setAppDefaultPrinter: (printerName: string) => Promise<void>;
  togglePrinterAutoPortraitDuplex: (printerName: string, enabled?: boolean) => void;
  applyRecommendedPdfPaper: () => boolean;
  setDefaultPrinter: (printerName: string) => Promise<void>;
  openPrinterPreferences: (printerName: string) => Promise<void>;
  diagnosePrinter: (
    printerName?: string,
    autoFixAction?: PrinterTroubleshootFixAction
  ) => Promise<PrinterDiagnosticsResult | null>;
  submitPrintJob: (
    request: PrintJobRequest,
    options?: { skipReadinessCheck?: boolean }
  ) => Promise<void>;
  setQuickPrintCopies: (copies: number) => void;
  setQuickPrintCollate: (collate: boolean) => void;
  silentPrintNow: () => Promise<void>;
  confirmDuplexPrint: (override?: Partial<PrintJobRequest>) => Promise<void>;
  dismissDuplexPrint: () => void;
  cancelActivePrintJob: () => Promise<void>;
  retryLastPrintJob: (options?: { skipReadinessCheck?: boolean }) => Promise<void>;
  closePrintProgress: () => void;
  controlSpoolerJob: (
    printerName: string,
    jobId: number,
    action: 'pause' | 'resume' | 'restart' | 'cancel',
    priority?: number
  ) => Promise<void>;
  purgePrinterQueue: (printerName: string) => Promise<void>;

  // Batch Print Queue & Workspace Mode
  setAppMode: (mode: AppMode) => void;
  selectBatchJob: (id: string | null) => void;
  addBatchFiles: (files: File[]) => Promise<void>;
  addCurrentWorkspaceToBatch: () => void;
  updateBatchJob: (id: string, patch: Partial<BatchJobItem>) => void;
  applyPrinterProfileToAllBatchJobs: () => void;
  moveBatchJob: (id: string, direction: 'up' | 'down') => void;
  duplicateBatchJob: (id: string) => void;
  clearCompletedBatchJobs: () => void;
  clearAllBatchJobs: () => void;
  cancelBatchJob: (id: string) => void;
  runBatchQueue: () => Promise<void>;
  pauseBatchQueue: () => void;
  removeBatchJob: (id: string) => void;
  retryFailedBatchJobs: () => void;

  // Standalone Ticket / Receipt Numbering & Sheet Division
  updateTicketConfig: (patch: Partial<TicketConfig> | ((prev: TicketConfig) => TicketConfig)) => void;
  resetTicketConfig: () => void;
  setTicketSelectedSourcePageId: (pageId: string | null) => void;
  importTicketSourceFiles: (files: File[]) => Promise<void>;
  useStudioActivePageAsTicketSource: () => boolean;
  clearTicketSource: () => void;
  generateTicketSheetsToStudio: () => number;
  exportTicketPdfDirect: () => Promise<Uint8Array | null>;

  // Offset Prepress & Lithography Environment
  initializeLithoPresets: () => Promise<void>;
  importLithoFiles: (files: File[], opts?: { fromHotFolder?: boolean }) => Promise<void>;
  loadSampleLithoJob: () => Promise<void>;
  selectLithoJob: (jobId: string | null) => void;
  setLithoSelectedPage: (pageNumber: number) => void;
  removeLithoJob: (jobId: string) => void;
  clearLithoJobs: () => void;
  updateLithoColorSettings: (
    patch: Partial<LithoColorSettings> | ((prev: LithoColorSettings) => LithoColorSettings)
  ) => void;
  setLithoSpotHandling: (spotName: string, handling: LithoSpotHandling) => void;
  updateLithoExportSettings: (patch: Partial<LithoExportSettings>) => void;
  updateLithoFormPlacement: (
    patch: Partial<LithoFormPlacement> | ((prev: LithoFormPlacement) => LithoFormPlacement)
  ) => void;
  resetLithoFormPlacement: () => void;
  setLithoTacThreshold: (tacPercent: number) => void;
  uploadCustomIccProfile: (file: File) => Promise<boolean>;
  runPreflightForJob: (jobId: string) => Promise<void>;
  autoFixLithoJob: (jobId: string) => Promise<boolean>;
  exportLithoJobOutputs: (jobId: string) => Promise<LithoExportResult | null>;
  downloadLithoPreflightReport: (jobId: string, format: 'pdf' | 'html') => Promise<void>;
  saveLithoPreset: (name: string) => string | null;
  applyLithoPreset: (presetId: string) => void;
  deleteLithoPreset: (presetId: string) => void;
  saveLithoPlateSize: (name: string, widthMm: number, heightMm: number) => string | null;
  deleteLithoPlateSize: (id: string) => void;
  selectLithoOutputFolder: () => Promise<string | null>;
  configureLithoHotFolder: (patch: Partial<LithoHotFolderStatus>) => Promise<void>;
  handleLithoHotFolderFile: (payload: LithoHotFolderIncomingFile) => Promise<void>;
  processAllLithoJobs: () => Promise<void>;
  sendStudioSheetsToLithography: (scope?: 'all' | 'active-sheet') => Promise<boolean>;

  // Windows Virtual Printer
  refreshVirtualPrinterStatus: () => Promise<void>;
  updateVirtualPrinterConfig: (patch: Partial<VirtualPrinterConfig>) => Promise<void>;
  installVirtualPrinter: () => Promise<void>;
  uninstallVirtualPrinter: () => Promise<void>;
  handleIncomingVirtualPrinterJob: (payload: VirtualPrinterIncomingPayload) => Promise<void>;

  // UI Helpers
  setActiveRibbonTab: (tab: RibbonTabId) => void;
  setRibbonCollapsed: (collapsed: boolean) => void;
  setActiveInspectorTool: (tool: InspectorToolId) => void;
  setInspectorCollapsed: (collapsed: boolean) => void;
  setCanvasTool: (tool: CanvasTool) => void;
  addSheetMeasurement: (sheetIndex: number, start: { x: number; y: number }, end: { x: number; y: number }) => string;
  removeSheetMeasurement: (id: string) => void;
  clearSheetMeasurements: (sheetIndex?: number) => void;
  setShowPreflight: (show: boolean) => void;
  triggerFitPage: () => void;
  triggerFitWidth: () => void;
  setWorkspaceDrawer: (drawer: WorkspaceDrawerState) => void;
  setSidebarTab: (tab: 'pages' | 'bookmarks') => void;
  setSidebarWidthPx: (widthPx: number) => void;
  setSidebarThumbnailSizePx: (sizePx: number) => void;
  setActiveSheetIndex: (idx: number) => void;
  setPosterPreviewMode: (mode: 'master' | 'tiles') => void;
  setActivePosterTileIndex: (idx: number) => void;
  setZoomPercent: (zoom: number, mode?: 'fit-width' | 'manual') => void;
  setZoomMode: (mode: 'fit-width' | 'manual') => void;
  setViewMode: (mode: PreviewViewMode) => void;
  setShowRulers: (show: boolean) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setSnapToGridEnabled: (enabled: boolean) => void;
  setGridSizeMm: (sizeMm: number) => void;
  setSmartGuidesEnabled: (enabled: boolean) => void;
  setLoupeEnabled: (enabled: boolean) => void;
  setCornerMagnifierEnabled: (enabled: boolean) => void;
  setTransparentMode: (enabled: boolean) => void;
  setModalState: (
    modal:
      | 'counter'
      | 'print'
      | 'settings'
      | 'manualDuplex'
      | 'split'
      | 'pageSetup'
      | 'tour'
      | 'shortcuts'
      | 'saveAs'
      | 'exportImages'
      | 'customizeMenus',
    open: boolean
  ) => void;
  setRibbonMenuConfig: (next: RibbonMenuConfig) => void;
  addRibbonMenuItem: (menuId: RibbonMenuId, itemId: RibbonItemId, targetIndex?: number) => void;
  removeRibbonMenuItem: (menuId: RibbonMenuId, itemId: RibbonItemId) => void;
  moveRibbonMenuItem: (menuId: RibbonMenuId, itemId: RibbonItemId, delta: -1 | 1) => void;
  reorderRibbonMenuItem: (menuId: RibbonMenuId, fromIndex: number, toIndex: number) => void;
  transferRibbonMenuItem: (
    fromMenu: RibbonMenuId,
    toMenu: RibbonMenuId,
    itemId: RibbonItemId,
    targetIndex?: number
  ) => void;
  moveRibbonCategoryTab: (categoryId: RibbonCategoryId, delta: -1 | 1) => void;
  reorderRibbonCategoryTabs: (fromIndex: number, toIndex: number) => void;
  resetRibbonMenuConfig: () => void;
  openPageSetup: (tab?: 'margins' | 'paper') => void;
  addToast: (toast: Omit<ToastNotification, 'id'>) => void;
  dismissToast: (id: string) => void;

  // Sheet profiles & reset (K2)
  /** Saved sheet profiles, in the order they were created. The defaults entry is not in here. */
  settingsPresets: SettingsPreset[];
  /**
   * The profile whose shortcut is being captured, or `null`. It lives in the store rather than in the
   * panel because the global key handler has to know to stand aside: while a recorder is waiting, a
   * chord must be *learned*, not fired.
   */
  shortcutRecordingFor: string | null;
  beginShortcutRecording: (presetId: string | null) => void;
  /**
   * Which profile the panel is *editing* right now — the row that shows its name field, chord recorder,
   * re-capture and delete buttons. Every other row is a single click to apply, which is the difference
   * between a list of buttons and a list of forms. `null` means nothing is open.
   */
  editingPresetId: string | null;
  /** Opens (or closes, with `null`) the edit controls of one profile. */
  beginEditPreset: (presetId: string | null) => void;
  /** Reads back the settings and the saved profiles from start-up — they used to be write-only. */
  restorePreferences: () => Promise<void>;
  /** Captures the current sheet settings under a name; a name already used is updated, like a save button. */
  saveSettingsPreset: (
    name: string,
    shortcut?: string,
    category?: { folder?: string; tags?: string[] }
  ) => string | null;
  /** Renames a profile, (re)assigns its shortcut, folder, or tags. Returns why it refused, if it did. */
  editSettingsPreset: (
    presetId: string,
    patch: { name?: string; shortcut?: string; folder?: string; tags?: string[] }
  ) => SettingsPresetEditResult;
  /** Renames a custom folder across every preset belonging to it. */
  renamePresetFolder: (oldFolder: string, newFolder: string) => void;
  /** Removes a custom folder and moves its presets back to Uncategorized without deleting them. */
  deletePresetFolder: (folder: string) => void;
  /** Re-captures the current sheet settings into an existing profile, keeping its name and chord. */
  overwriteSettingsPreset: (presetId: string) => SettingsPresetEditResult;
  applySettingsPreset: (presetId: string) => void;
  deleteSettingsPreset: (presetId: string) => void;
  /** Every adjustable section goes back to the shipped defaults — documents and pages stay put. */
  resetAllSettings: () => void;
  /** Drops every crisp page bitmap and the parsed files behind them; visible cells re-render on demand. */
  clearCrispPreviewCacheNow: () => void;
}

function removeCellOverrides(layout: LayoutSettings, removedPageIds: Set<string>): LayoutSettings {
  if (!layout.cellOverrides) return layout;
  return { ...layout, cellOverrides: Object.fromEntries(Object.entries(layout.cellOverrides).filter(([, value]) => !removedPageIds.has(value.pageId))) };
}

function captureSnapshot(state: AppState): WorkspaceSnapshot {
  return {
    documents: state.documents,
    pages: state.pages,
    bookmarks: state.bookmarks,
    layout: state.layout,
    effects: state.effects,
    watermark: state.watermark,
    pageNumbering: state.pageNumbering,
    overlays: state.overlays,
  };
}

function resolvePageBookmark(
  page: PageItem,
  bookmarks: BookmarkItem[]
): BookmarkItem | undefined {
  if (page.bookmarkId) {
    const explicit = bookmarks.find((bm) => bm.id === page.bookmarkId);
    if (explicit) return explicit;
  }
  return bookmarks.find((bm) =>
    bm.pageIds && bm.pageIds.length > 0
      ? bm.pageIds.includes(page.id)
      : bm.documentIds && bm.documentIds.length > 0
        ? bm.documentIds.includes(page.documentId)
        : bm.documentId === page.documentId
  );
}

function syncBookmarksWithPages(
  pages: PageItem[],
  bookmarks: BookmarkItem[],
  options?: { dropEmptyForRemovedIds?: Set<string> }
): BookmarkItem[] {
  if (bookmarks.length === 0) return [];
  const bmById = new Map<string, BookmarkItem>();
  const bmLookup = bookmarks.map((bm) => {
    bmById.set(bm.id, bm);
    return {
      bm,
      pageIdSet: bm.pageIds && bm.pageIds.length > 0 ? new Set(bm.pageIds) : null,
      docIdSet: bm.documentIds && bm.documentIds.length > 0 ? new Set(bm.documentIds) : null,
    };
  });
  const membersByBmId = new Map<string, { members: PageItem[]; firstIdx: number; docIdSet: Set<string>; pageIdSet: Set<string> }>();
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    let owner: BookmarkItem | undefined;
    if (page.bookmarkId) {
      owner = bmById.get(page.bookmarkId);
    }
    if (!owner) {
      for (const entry of bmLookup) {
        if (entry.pageIdSet) {
          if (entry.pageIdSet.has(page.id)) {
            owner = entry.bm;
            break;
          }
        } else if (entry.docIdSet) {
          if (entry.docIdSet.has(page.documentId)) {
            owner = entry.bm;
            break;
          }
        } else if (entry.bm.documentId === page.documentId) {
          owner = entry.bm;
          break;
        }
      }
    }
    if (!owner) continue;
    let bucket = membersByBmId.get(owner.id);
    if (!bucket) {
      bucket = { members: [], firstIdx: i, docIdSet: new Set<string>(), pageIdSet: new Set<string>() };
      membersByBmId.set(owner.id, bucket);
    }
    bucket.members.push(page);
    bucket.docIdSet.add(page.documentId);
    bucket.pageIdSet.add(page.id);
  }

  return bookmarks.flatMap((bm) => {
    const bucket = membersByBmId.get(bm.id);
    if (!bucket || bucket.members.length === 0) {
      if (
        options?.dropEmptyForRemovedIds &&
        (bm.pageIds?.some((id) => options.dropEmptyForRemovedIds!.has(id)) ||
          options.dropEmptyForRemovedIds.has(bm.targetPageId))
      ) {
        return [];
      }
      return [
        {
          ...bm,
          documentIds: [],
          pageIds: [],
          targetPageId: '',
          itemCount: 0,
        },
      ];
    }
    const memberDocIds = Array.from(bucket.docIdSet);
    const nextTarget =
      bm.targetPageId && bucket.pageIdSet.has(bm.targetPageId)
        ? bm.targetPageId
        : bucket.members[0].id;
    return [
      {
        ...bm,
        documentId: bucket.docIdSet.has(bm.documentId) ? bm.documentId : memberDocIds[0],
        documentIds: memberDocIds,
        pageIds: bucket.members.map((m) => m.id),
        targetPageId: nextTarget,
        pageIndex: Math.max(0, bucket.firstIdx),
        itemCount: bucket.members.length,
      },
    ];
  });
}

function perspectiveDraftFromPageSource(page: PageItem | undefined) {
  const src = page?.overrides?.perspectiveSource;
  if (!src) return null;
  return {
    quad: clonePerspectiveQuad(src.quad),
    aspectPreset: (src.aspectPreset as PerspectiveAspectPreset) || 'auto',
    customRatioW: src.customRatioW,
    customRatioH: src.customRatioH,
    effectiveRotation: src.effectiveRotation ?? src.rotation,
  };
}

function initialPerspectiveDraftForPage(
  page: PageItem | undefined,
  fallbackRotation?: PageRotation
) {
  const fromSrc = perspectiveDraftFromPageSource(page);
  if (fromSrc) return fromSrc;
  const detected = page?.overrides?.detectedBoundaries;
  if (!page || !detected) return null;
  const rot: PageRotation = fallbackRotation ?? page.rotation;
  const rotatedPts = [
    sourcePointToDisplay(detected.corners.tl, rot),
    sourcePointToDisplay(detected.corners.tr, rot),
    sourcePointToDisplay(detected.corners.br, rot),
    sourcePointToDisplay(detected.corners.bl, rot),
  ];
  const orderedDisplay = orderCornersClockwise(rotatedPts);
  if (!isConvexQuad(orderedDisplay, 0.06)) return null;
  return {
    quad: orderedDisplay,
    aspectPreset: 'auto' as PerspectiveAspectPreset,
    customRatioW: undefined,
    customRatioH: undefined,
    effectiveRotation: rot,
  };
}

function isPerspectiveDraftSameAsSource(
  page: PageItem | undefined,
  draft: {
    quad: PerspectiveQuad;
    aspectPreset: PerspectiveAspectPreset;
    customRatioW?: number;
    customRatioH?: number;
  }
): boolean {
  const src = page?.overrides?.perspectiveSource;
  if (!src) return isDefaultPerspectiveQuad(draft.quad);
  const eps = 1e-4;
  const q1 = src.quad;
  const q2 = draft.quad;
  const sameQuad =
    Math.abs(q1.tl.x - q2.tl.x) <= eps &&
    Math.abs(q1.tl.y - q2.tl.y) <= eps &&
    Math.abs(q1.tr.x - q2.tr.x) <= eps &&
    Math.abs(q1.tr.y - q2.tr.y) <= eps &&
    Math.abs(q1.br.x - q2.br.x) <= eps &&
    Math.abs(q1.br.y - q2.br.y) <= eps &&
    Math.abs(q1.bl.x - q2.bl.x) <= eps &&
    Math.abs(q1.bl.y - q2.bl.y) <= eps;
  if (!sameQuad) return false;
  if (src.aspectPreset !== draft.aspectPreset) return false;
  if (draft.aspectPreset === 'custom') {
    return (
      Math.abs((src.customRatioW ?? 210) - (draft.customRatioW ?? 210)) <= eps &&
      Math.abs((src.customRatioH ?? 297) - (draft.customRatioH ?? 297)) <= eps
    );
  }
  return true;
}

export const useAppStore = create<AppState>((set, get) => {
  // The crisp preview layer reads the desk through the store, and the store is the only place that knows
  // when a document arrives or leaves. The resolver is asked lazily, at the moment a render is started,
  // so a file that was closed in the meantime simply yields `null` and the cell keeps its thumbnail.
  configureVectorPreview({
    bytes: docId => get().documents.find((document) => document.id === docId)?.rawBytes,
    documents: () => get().documents,
  });
  let appliedCrispFlag: boolean | null = null;
  let appliedCrispCache = -1;
  let appliedCrispBytes = -1;
  /** Keeps the render pipeline and `settings` telling the same story, whoever changed them. */
  const syncCrispPreview = () => {
    const { previewFidelity, maxCachePages } = get().settings;
    const enabled = previewFidelity === 'crisp';
    if (appliedCrispFlag !== enabled) {
      appliedCrispFlag = enabled;
      setCrispPreviewEnabled(enabled);         // turning it off is also what frees what it was holding
    }
    // `maxCachePages` counts thumbnails; a preview cache holds whole sheets, so it is derived from the
    // same preference by weight rather than shared directly — both an entry count and a byte budget.
    const entries = Math.min(48, Math.max(16, Math.round((maxCachePages || 400) / 16)));
    if (appliedCrispCache !== entries) {
      appliedCrispCache = entries;
      setCrispPreviewCacheLimit(entries);
    }
    const bytes = crispCacheBytesFor(maxCachePages || 400);
    if (appliedCrispBytes !== bytes) {
      appliedCrispBytes = bytes;
      setCrispPreviewByteBudget(bytes);
    }
  };
  const presetNameKey = (name: string) => name.trim().toLowerCase();
  /**
   * What a profile stores: the sheet, and only the sheet. Language, unit, tariffs and the preview
   * settings stay out, so switching a profile on a loaded job cannot change how the application itself
   * behaves — a profile is a press setup, not a preferences dump.
   */
  const capturePresetSections = (): Pick<
    SettingsPreset,
    'layout' | 'effects' | 'watermark' | 'pageNumbering' | 'numberingOverlays'
  > => {
    const state = get();
    const clonedLayout = structuredClone(state.layout);
    delete clonedLayout.cellOverrides;
    clonedLayout.marginsMm = structuredClone(state.layout.marginsMm);
    clonedLayout.marginMode = state.layout.marginMode;
    clonedLayout.rulerGuides = sanitizeRulerGuides(state.layout.rulerGuides ?? []);
    return {
      layout: clonedLayout,
      effects: structuredClone(state.effects),
      watermark: structuredClone(state.watermark),
      pageNumbering: structuredClone(state.pageNumbering),
      numberingOverlays: structuredClone(
        state.overlays.filter((item): item is PageOverlayNumbering => item.kind === 'numbering')
      ),
    };
  };
  const newPresetId = () => `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  /** Canonicalises and checks a chord against the rules in `shared/models.ts` and against the other profiles. */
  const resolvePresetShortcut = (
    shortcut: string | undefined,
    exceptId: string
  ): { ok: true; value: string } | { ok: false; error: SettingsPresetEditError } => {
    const text = (shortcut ?? '').trim();
    if (!text) return { ok: true, value: '' };
    // Checked before the general rule so the message says what actually happened: `Alt+F6` is not an
    // unknown chord, it is the one the defaults entry owns.
    if (text.replace(/\s+/g, '').toLowerCase() === SHEET_DEFAULT_PRESET_SHORTCUT.toLowerCase()) {
      return { ok: false, error: 'reserved-shortcut' };
    }
    const canonical = sanitizeSettingsShortcut(text);
    if (!canonical) return { ok: false, error: 'bad-shortcut' };
    const taken = get().settingsPresets.some(item => item.id !== exceptId && item.shortcut === canonical);
    if (taken) return { ok: false, error: 'duplicate-shortcut' };
    return { ok: true, value: canonical };
  };
  const reportPresetError = (error: SettingsPresetEditError, name = ''): SettingsPresetEditResult => {
    const lang = get().settings.language;
    const messages: Record<SettingsPresetEditError, [string, string]> = {
      'unknown-id': ['پریست پیدا نشد', 'That profile is no longer stored'],
      'empty-name': ['نام پریست خالی است', 'The profile needs a name'],
      'duplicate-name': [`پریستی با نام «${name}» از قبل هست`, `A profile called "${name}" already exists`],
      builtin: ['پریست پیش‌فرض قابل ویرایش یا حذف نیست', 'The defaults entry cannot be edited or deleted'],
      'bad-shortcut': ['این کلید مجاز نیست', 'That key combination is not allowed'],
      'reserved-shortcut': ['این کلید برای پیش‌فرض رزرو شده است', 'That chord belongs to the defaults entry'],
      'duplicate-shortcut': ['این کلید به پریست دیگری اختصاص دارد', 'Another profile already uses that chord'],
    };
    const [titleFa, titleEn] = messages[error];
    get().addToast({
      type: 'warning',
      title: lang === 'fa' ? titleFa : titleEn,
      message: lang === 'fa'
        ? 'از کلیدهای ترکیبی مانند Alt+F1، Alt+حرف/عدد، Ctrl+Alt+... یا Ctrl+Shift+... استفاده کنید (Alt+F6 رزرو است).'
        : 'Use Alt+F1–F12 (except Alt+F6/F4), Alt+key, Ctrl+Alt+key, Ctrl+Shift+key, or modifier combos.',
    });
    return { ok: false, error };
  };
  const persistPresets = (presets: SettingsPreset[]) => {
    void ipcBridge.saveSettingsPresets(presets).then(saved => {
      if (saved) return;
      const lang = get().settings.language;
      get().addToast({
        type: 'warning',
        title: lang === 'fa' ? 'ذخیره‌سازی پریست انجام نشد' : 'Could not save the preset',
        message: lang === 'fa'
          ? 'حافظهٔ تنظیمات در دسترس نیست؛ پریست فقط تا پایان این نشست نگه داشته می‌شود.'
          : 'The settings store is unavailable, so the preset only lasts for this session.',
      });
    });
  };

  const pushUndo = (
    labelFa: string,
    labelEn: string,
    before: WorkspaceSnapshot,
    after: WorkspaceSnapshot
  ) => {
    historyManager.record(labelFa, labelEn, before, after);
    const lang = get().settings.language;
    const undoPeek = historyManager.peekUndo();
    const redoPeek = historyManager.peekRedo();
    set({
      canUndo: historyManager.canUndo(),
      canRedo: historyManager.canRedo(),
      undoLabel: undoPeek ? (lang === 'fa' ? undoPeek.labelFa : undoPeek.labelEn) : '',
      redoLabel: redoPeek ? (lang === 'fa' ? redoPeek.labelFa : redoPeek.labelEn) : '',
    });
  };

  return {
    documents: [],
    pages: [],
    bookmarks: [],
    layout: DEFAULT_LAYOUT,
    effects: DEFAULT_EFFECTS,
    watermark: getDefaultWatermarkSettings(),
    pageNumbering: getDefaultPageNumberSettings(),
    overlays: [],
    selectedOverlayId: null,
    selectedOverlayIds: [],
    activePageId: null,
    textEdit: null,
    eraseTool: 'off',
    eraseBrushMm: 8,
    eraseColor: null,
    erasePending: null,
    settings: DEFAULT_SETTINGS,

    printers: [],
    selectedPrinterName: '',
    printerMargins: { status: 'unavailable', reason: 'No printer selected' },
    spoolerJobs: [],
    printerServiceError: null,
    printerServiceNote: null,
    isRefreshingPrinters: false,
    openingPrinterPrefsName: null,
    printerDiagnostics: null,
    isDiagnosingPrinter: false,

    appMode: 'studio',
    batchQueue: INITIAL_BATCH_QUEUE,
    batchSelectedJobId: null,
    isBatchRunning: false,
    ticketConfig: createDefaultTicketConfig(),
    ticketSourceDocument: null,
    ticketSourcePages: [],
    ticketSelectedSourcePageId: null,

    lithoJobs: [],
    lithoSelectedJobId: null,
    lithoSelectedPageNumber: 1,
    lithoColorSettings: createDefaultLithoColorSettings(),
    lithoExportSettings: {
      format: 'plate-pdf',
      dpi: 1200,
      includeCropMarks: true,
      includeRegistrationMarks: true,
      includeColorBar: true,
      includeSlug: true,
      jobNamePrefix: '',
      outputFolder: undefined,
      plateSizeId: 'fit-document',
      plateWidthMm: 400,
      plateHeightMm: 510,
      plateOrientation: 'auto',
      formPlacement: createDefaultLithoFormPlacement(),
    },
    lithoTacThreshold: 300,
    lithoPresets: createDefaultLithoPresets(),
    lithoSavedPlateSizes: [],
    lithoActivePresetId: 'preset-fogra39-coated',
    lithoHotFolder: {
      enabled: false,
      folderPath: '',
      presetId: 'preset-fogra39-coated',
      autoExportOnDrop: true,
      watcherActive: false,
      processedCount: 0,
      lastError: null,
    },
    lithoBusy: false,
    lithoProgress: 0,
    lithoLastExportFiles: [],

    virtualPrinterStatus: null,
    virtualPrinterBusy: false,

    activeRibbonTab: 'layout',
    ribbonCollapsed: readStoredBoolean('printstudio:ribbon-collapsed', false),
    activeInspectorTool: 'layout',
    inspectorCollapsed: false,
    canvasTool: 'move',
    editScope: 'current',
    activeOccurrenceKey: null,
    cropDrafts: {},
    cellCropDrafts: {},
    cropAngleDrafts: {},
    cropLockedAspectRatio: null,
    perspectiveDrafts: {},
    isApplyingPerspectiveCrop: false,
    isAutoDetectingPerspective: false,
    isDeskewing: false,
    isMergingPages: false,
    showPreflight: false,
    fitPageNonce: 0,
    fitWidthNonce: 0,
    pdfExportOptions: { imageHandling: 'preserve', compression: 'lossless' },
    pdfPreviewModal: null,
    isGeneratingPdfPreview: false,
    workspaceDrawer: null,
    sidebarTab: 'pages',
    sidebarWidthPx: readStoredNumber('printstudio:sidebar-width-px', SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_DEFAULT),
    sidebarThumbnailSizePx: readStoredNumber('printstudio:sidebar-thumb-px', THUMB_SIZE_MIN, THUMB_SIZE_MAX, THUMB_SIZE_DEFAULT),
    activeSheetIndex: 0,
    posterPreviewMode: 'master',
    activePosterTileIndex: 0,
    sidebarReveal: null,
    previewPageRequest: null,
    zoomPercent: 100,
    zoomMode: 'fit-width',
    viewMode: 'single',
    showRulers: true,
    snapEnabled: true,
    snapToGridEnabled: false,
    gridSizeMm: 5,
    smartGuidesEnabled: true,
    loupeEnabled: false,
    cornerMagnifierEnabled: true,
    transparentMode: false,
    sheetMeasurements: [],
    isExportingPdf: false,
    exportProgress: 0,

    showCounterModal: false,
    counterModalInitialTab: 'calculator',
    showPrintModal: false,
    showSettingsModal: false,
    settingsFocusSection: null,
    settingsFocusToken: 0,
    showManualDuplexModal: false,
    showSplitModal: false,
    showPageSetupModal: false,
    pageSetupInitialTab: 'margins',
    showOnboardingTour: false,
    showShortcutsModal: false,
    showSaveAsModal: false,
    saveAsDefaultFormat: 'pdf',
    showExportImagesModal: false,
    imageExportFolderPath: '',
    imageExportOptions: { ...DEFAULT_IMAGE_EXPORT_OPTIONS },
    isExportingImages: false,
    exportImagesProgress: 0,
    imageExportConflicts: [],
    currentProjectFilePath: null,
    currentProjectFileName: null,
    autoBackupStatus: null,
    lastAutoBackupAt: null,
    showCustomizeMenusModal: false,
    ribbonMenuConfig: loadStoredRibbonMenuConfig(),
    lastCustomMarginsMm: null,
    quickPrintCopies: 1,
    quickPrintCollate: true,
    pendingDuplexPrint: null,
    printProgress: null,

    settingsPresets: [],
    shortcutRecordingFor: null,
    editingPresetId: null,
    canUndo: false,
    canRedo: false,
    undoLabel: '',
    redoLabel: '',

    toasts: [],

    // The app opens on an empty desk: `initializeWorkspace` reads printer state and nothing else.
    // Sample documents used to be generated here, so every real file the operator dragged in landed
    // on a page already crowded with demo work. The sample stays available through
    // loadSampleWorkspace (an explicit action, used by QA and tests) — it is just never loaded by
    // itself. Whatever is already on the desk is left untouched, because a remount (hot reload,
    // StrictMode) must not wipe files that were imported a moment before.
    initializeWorkspace: async () => {
      const [printerResult, jobResult] = await Promise.all([
        ipcBridge.listPrinters().then(value => ({ value, error: null as unknown })).catch(error => ({ value: [] as PrinterInfo[], error })),
        ipcBridge.listSpoolerJobs().then(value => ({ value, error: null as unknown })).catch(error => ({ value: [], error })),
      ]);
      // The new main sanitises whatever the sidecar reports; the sample documents that used to be
      // generated here are gone, so sanitising is all that is left to do with the printer list.
      const currentSettings = get().settings;
      const printers = applySavedHardwareDefaultsToPrinters(
        printerResult.value.map(sanitizePrinterInfo),
        currentSettings
      );
      const spoolerJobs = jobResult.value;
      const error = printerResult.error ?? jobResult.error;
      if (error) {
        console.error('Printer service initialization failed:', error);
        get().addToast({
          type: 'error',
          title: get().settings.language === 'fa' ? 'اتصال به سرویس چاپگر برقرار نشد' : 'Printer service unavailable',
          message: error instanceof Error ? error.message : String(error),
        });
      }
      // An empty list is never an explanation on its own, so the reason is kept in the store.
      set({ printerServiceError: error ? (error instanceof Error ? error.message : String(error)) : null,
        printerServiceNote: printerResult.error ? null : await safePrinterStatusNote() });
      const previousMarginKey = marginKey(get());
      const appDefaultKey = currentSettings.defaultPrinterName?.trim().toLowerCase() ?? '';
      const matchedAppDefault = appDefaultKey
        ? printers.find((p) => p.name.trim().toLowerCase() === appDefaultKey)?.name
        : undefined;
      const defaultPrinter =
        matchedAppDefault ?? printers.find((p) => p.isDefault)?.name ?? printers[0]?.name ?? '';
      set({ printers, selectedPrinterName: defaultPrinter, spoolerJobs });
      const hasOpenContent = get().documents.length > 0 || get().pages.length > 0;
      if (defaultPrinter) get().selectPrinter(defaultPrinter, { preserveLayout: hasOpenContent });
      else if (marginKey(get()) === previousMarginKey) refreshPrinterMargins();
    },

    // Deliberately not wired to a button any more: the desk starts empty, so demo pages never get
    // mixed in with real work. QA can still put them there from the console with
    // `useAppStore.getState().loadSampleWorkspace()`.
    loadSampleWorkspace: async () => {
      const before = captureSnapshot(get());
      const { createSamplePrintShopWorkspace } = await import('../engine/pdfService');
      const sample = await createSamplePrintShopWorkspace();
      set({
        documents: sample.documents,
        pages: sample.pages,
        bookmarks: sample.bookmarks,
        overlays: [], selectedOverlayId: null, selectedOverlayIds: [], textEdit: null, activePageId: null, eraseTool: 'off', erasePending: null,
        layout: { ...get().layout, cellOverrides: {} },
        activeSheetIndex: 0,
      });
      pushUndo(
        'بارگذاری نمونه چاپخانه',
        'Load Print Shop Sample',
        before,
        captureSnapshot(get())
      );
      get().addToast({
        type: 'success',
        title:
          get().settings.language === 'fa'
            ? '۴ سند نمونه چاپخانه (۱۸ صفحه) با موفقیت بارگذاری شد'
            : 'Loaded 4 sample print shop documents (18 pages)',
      });
    },

    importFiles: async (files: File[]) => {
      if (files.length === 0) return;
      const isProjectFile = (file: File) =>
        /\.(prsp|psp)$/i.test(file.name ?? '') ||
        file.type === 'application/x-printstudio-project';
      const projectFiles = files.filter(isProjectFile);
      const docFiles = files.filter((file) => !isProjectFile(file));

      if (projectFiles.length > 0) {
        await get().openPspProjectFile(projectFiles[projectFiles.length - 1]);
      }
      if (docFiles.length === 0) return;

      const before = captureSnapshot(get());
      const autoDeskew = get().settings.autoDeskewOnImport ?? false;
      const { importFilesBatch } = await import('../engine/pdfService');
      const result = await importFilesBatch(docFiles, undefined, { autoDeskew });

      if (result.documents.length > 0) {
        set((state) => {
          const existingPageCount = state.pages.length;
          const adjustedBookmarks = result.bookmarks.map((bm) => ({
            ...bm,
            pageIndex: existingPageCount + bm.pageIndex,
          }));
          const importedHasHighlight = result.pages.some((p) => p.isHighlighted);
          const nextExistingPages = importedHasHighlight
            ? state.pages.map((p) => (p.isHighlighted ? { ...p, isHighlighted: false } : p))
            : state.pages;
          return {
            documents: [...state.documents, ...result.documents],
            pages: [...nextExistingPages, ...result.pages],
            bookmarks: [...state.bookmarks, ...adjustedBookmarks],
          };
        });
        pushUndo(
          `افزودن ${result.documents.length} فایل`,
          `Import ${result.documents.length} file(s)`,
          before,
          captureSnapshot(get())
        );
        // New pages are appended to the end of the desk, so the preview has to follow them. Staying
        // on the sheet that was open before is what made a successful drop look like nothing happened.
        const firstImportedPage = result.pages[0];
        if (firstImportedPage) get().requestPreviewPage(firstImportedPage.id);
        const isFa = get().settings.language === 'fa';
        const pdfRec = detectPdfPaperRecommendation(result.documents, result.pages);
        const recMessage = pdfRec
          ? isFa
            ? `اندازه PDF: ${pdfRec.detectedWidthMm}×${pdfRec.detectedHeightMm} mm — کاغذ پیشنهادی: ${pdfRec.label}`
            : `Detected PDF (${pdfRec.detectedWidthMm}×${pdfRec.detectedHeightMm} mm, ${pdfRec.orientation}) — Recommended paper: ${pdfRec.label}`
          : undefined;
        get().addToast({
          type: 'success',
          title: isFa
            ? `${result.documents.length} فایل (${result.pages.length} صفحه) اضافه شد`
            : `Imported ${result.documents.length} file(s) (${result.pages.length} pages)`,
          ...(recMessage ? { message: recMessage } : {}),
        });
      }

      for (const err of result.errors) {
        const isFa = get().settings.language === 'fa';
        get().addToast({
          type: 'error',
          title: isFa ? err.reasonFa : err.reasonEn,
          message: isFa ? err.solutionFa : err.solutionEn,
        });
      }
    },

    importFromClipboard: async (options) => {
      const isFa = get().settings.language === 'fa';
      const res = await readImagesFromSystemClipboard();
      if (res.status === 'permission-denied') {
        get().addToast({
          type: 'warning',
          title: isFa ? 'دسترسی به کلیپ‌بورد مجاز نیست' : 'Clipboard access blocked',
          message: isFa
            ? 'می‌توانید تصویر را مستقیم با کلید ترکیبی Ctrl+V بچسبانید یا مجوز کلیپ‌بورد مرورگر را بدهید.'
            : 'Press Ctrl+V directly inside the app window, or grant browser clipboard permission.',
        });
        return 0;
      }
      if (res.status === 'unsupported') {
        get().addToast({
          type: 'info',
          title: isFa ? 'چسباندن با Ctrl+V' : 'Paste with Ctrl+V',
          message: isFa
            ? 'مرورگر خواندن مستقیم کلیپ‌بورد با دکمه را پشتیبانی نمی‌کند؛ با Ctrl+V تصویر را بچسبانید.'
            : 'Direct button read is unavailable here; press Ctrl+V to paste an image from clipboard.',
        });
        return 0;
      }
      if (res.status === 'empty' || res.files.length === 0) {
        get().addToast({
          type: 'info',
          title: isFa ? 'تصویری در کلیپ‌بورد نیست' : 'No image found in clipboard',
          message: isFa
            ? 'ابتدا یک اسکرین‌شات یا تصویر را کپی کنید، سپس دوباره امتحان کنید.'
            : 'Copy an image or screenshot first, then paste again.',
        });
        return 0;
      }
      const state = get();
      if (state.appMode === 'batch') {
        await state.addBatchFiles(res.files);
        return res.files.length;
      }
      if (state.appMode === 'ticket') {
        await state.importTicketSourceFiles(res.files);
        return res.files.length;
      }
      if (options?.target === 'overlay' && state.pages.length > 0) {
        return await state.addImageOverlayFiles(res.files);
      }
      await state.importFiles(res.files);
      return res.files.length;
    },

    clearWorkspace: () => {
      const before = captureSnapshot(get());
      set({
        documents: [],
        pages: [],
        bookmarks: [],
        overlays: [], selectedOverlayId: null, selectedOverlayIds: [], textEdit: null, activePageId: null, eraseTool: 'off', erasePending: null,
        cropDrafts: {},
        perspectiveDrafts: {},
        layout: { ...get().layout, cellOverrides: {} },
        activeSheetIndex: 0,
        previewPageRequest: null,
        zoomMode: 'fit-width',
        sheetMeasurements: [],
        currentProjectFilePath: null,
        currentProjectFileName: null,
      });
      clearCrispPreviewCache();
      pushUndo('پاک‌سازی میز کار', 'Clear Workspace', before, captureSnapshot(get()));
    },

    undo: () => {
      if (get().textEdit) get().finishTextEdit();
      const snap = historyManager.undo();
      if (!snap) return;
      const lang = get().settings.language;
      const undoPeek = historyManager.peekUndo();
      const redoPeek = historyManager.peekRedo();
      const beforeIds = new Set(snap.before.overlays.map((item) => item.id));
      const keptIds = get().selectedOverlayIds.filter((id) => beforeIds.has(id));
      const nextPrimary = beforeIds.has(get().selectedOverlayId ?? '')
        ? get().selectedOverlayId
        : (keptIds[0] ?? null);
      set({
        ...snap.before,
        cropDrafts: {},
        cellCropDrafts: {},
        perspectiveDrafts: {},
        printers: syncPrintersDuplex(get().printers, snap.before.layout.duplexMode),
        selectedOverlayId: nextPrimary,
        selectedOverlayIds: nextPrimary && !keptIds.includes(nextPrimary) ? [nextPrimary, ...keptIds] : keptIds,
        canUndo: historyManager.canUndo(),
        canRedo: historyManager.canRedo(),
        undoLabel: undoPeek ? (lang === 'fa' ? undoPeek.labelFa : undoPeek.labelEn) : '',
        redoLabel: redoPeek ? (lang === 'fa' ? redoPeek.labelFa : redoPeek.labelEn) : '',
      });
      get().addToast({
        type: 'info',
        title:
          lang === 'fa'
            ? `واگرد: ${snap.labelFa}`
            : `Undone: ${snap.labelEn}`,
      });
    },

    redo: () => {
      if (get().textEdit) get().finishTextEdit();
      const snap = historyManager.redo();
      if (!snap) return;
      const lang = get().settings.language;
      const undoPeek = historyManager.peekUndo();
      const redoPeek = historyManager.peekRedo();
      const afterIds = new Set(snap.after.overlays.map((item) => item.id));
      const keptIds = get().selectedOverlayIds.filter((id) => afterIds.has(id));
      const nextPrimary = afterIds.has(get().selectedOverlayId ?? '')
        ? get().selectedOverlayId
        : (keptIds[0] ?? null);
      set({
        ...snap.after,
        cropDrafts: {},
        cellCropDrafts: {},
        perspectiveDrafts: {},
        printers: syncPrintersDuplex(get().printers, snap.after.layout.duplexMode),
        selectedOverlayId: nextPrimary,
        selectedOverlayIds: nextPrimary && !keptIds.includes(nextPrimary) ? [nextPrimary, ...keptIds] : keptIds,
        canUndo: historyManager.canUndo(),
        canRedo: historyManager.canRedo(),
        undoLabel: undoPeek ? (lang === 'fa' ? undoPeek.labelFa : undoPeek.labelEn) : '',
        redoLabel: redoPeek ? (lang === 'fa' ? redoPeek.labelFa : redoPeek.labelEn) : '',
      });
      get().addToast({
        type: 'info',
        title:
          lang === 'fa'
            ? `ازنو: ${snap.labelFa}`
            : `Redone: ${snap.labelEn}`,
      });
    },

    togglePageSelectedForPrint: (pageId) => {
      const state = get();
      const clicked = state.pages.find(page => page.id === pageId);
      if (!clicked) return;
      const nextValue = !clicked.selectedForPrint;
      const before = captureSnapshot(state);
      set({ pages: state.pages.map(page => {
        const targeted = page.id === pageId || (clicked.isHighlighted && page.isHighlighted);
        return targeted && page.selectedForPrint !== nextValue ? {...page, selectedForPrint:nextValue} : page;
      }) });
      pushUndo('تغییر وضعیت چاپ صفحات', 'Change page print selection', before, captureSnapshot(get()));
    },

    invertAllPrintSelection: () => {
      const state = get();
      if (!state.pages.length) return;
      const before = captureSnapshot(state);
      set({ pages:state.pages.map(page => ({...page, selectedForPrint:!page.selectedForPrint})) });
      pushUndo('معکوس کردن وضعیت چاپ همه صفحات', 'Invert all pages print selection', before, captureSnapshot(get()));
    },

    // Same flip, but only under the highlighted set — the shape a right-click menu needs. Nothing
    // is selected? Nothing changes: silently inverting the whole desk from a context menu is worse
    // than doing nothing, and the menu only opens on a page anyway, so this set is never empty.
    invertPagesPrintSelection: (pageIds) => {
      const state = get();
      const idSet = new Set(pageIds);
      if (!idSet.size || !state.pages.some(page => idSet.has(page.id))) return;
      const before = captureSnapshot(state);
      set({ pages: state.pages.map(page => idSet.has(page.id) ? { ...page, selectedForPrint: !page.selectedForPrint } : page) });
      pushUndo(
        `معکوس کردن وضعیت چاپ ${idSet.size} صفحه`,
        `Invert print selection of ${idSet.size} page(s)`,
        before,
        captureSnapshot(get())
      );
    },

    // Navigation is deliberately separate from edits and sidebar multi-selection.
    // Only explicit preview navigation replaces the highlighted set.
    focusPageFromPreview: (pageId, preserveSelection = false, occurrenceKey) => {
      set(state => {
        const target = pageId ? state.pages.find(page => page.id === pageId) : undefined;
        if (pageId && !target) return state;
        const keepSelection = !!target && preserveSelection && target.isHighlighted;
        const targetDoc = target ? state.documents.find(doc => doc.id === target.documentId) : undefined;
        const batchGroupId = targetDoc?.batchGroupId;
        return {
          pages: keepSelection ? state.pages : state.pages.map(page => {
            const highlighted = page.id === target?.id;
            return page.isHighlighted === highlighted ? page : { ...page, isHighlighted: highlighted };
          }),
          documents: target ? state.documents.map(doc => (
            (doc.id === target.documentId || (batchGroupId && doc.batchGroupId === batchGroupId)) && doc.collapsed
              ? { ...doc, collapsed: false }
              : doc
          )) : state.documents,
          activePageId: target?.id ?? null,
          sidebarTab: target ? 'pages' : state.sidebarTab,
          sidebarReveal: target ? { pageId: target.id, occurrenceKey } : null,
        };
      });
    },

    requestPreviewPage: pageId => {
      if (get().pages.some(page => page.id === pageId)) set({ previewPageRequest: { pageId }, activePageId: pageId, sidebarReveal: null });
    },

    highlightPage: (pageId, multiSelect = false, rangeSelect = false) => {
      let needsLazyPerspectiveDetect = false;
      set((state) => {
        const targetIndex = state.pages.findIndex((p) => p.id === pageId);
        if (targetIndex === -1) return state;

        let nextPages: PageItem[];
        if (rangeSelect) {
          const lastHighlightedIdx = state.pages.findIndex((p) => p.isHighlighted);
          const start = Math.min(
            lastHighlightedIdx === -1 ? targetIndex : lastHighlightedIdx,
            targetIndex
          );
          const end = Math.max(
            lastHighlightedIdx === -1 ? targetIndex : lastHighlightedIdx,
            targetIndex
          );
          nextPages = state.pages.map((p, idx) => ({
            ...p,
            isHighlighted: idx >= start && idx <= end,
          }));
        } else if (multiSelect) {
          nextPages = state.pages.map((p) =>
            p.id === pageId ? { ...p, isHighlighted: !p.isHighlighted } : p
          );
        } else {
          nextPages = state.pages.map((p) => ({
            ...p,
            isHighlighted: p.id === pageId,
          }));
        }

        const highlightedIds = nextPages.filter((p) => p.isHighlighted).map((p) => p.id);
        const autoSwitchToSelected =
          (multiSelect || rangeSelect) && highlightedIds.length > 1 && state.editScope === 'current';
        const shouldFollowHighlight =
          state.effects.scope === 'selected' && !hasActiveVisualEffects(state.effects);

        const nextTargetPage = nextPages[targetIndex];
        const savedPerspDraft =
          state.canvasTool === 'perspective-crop' &&
          nextTargetPage &&
          !state.perspectiveDrafts[pageId]
            ? initialPerspectiveDraftForPage(nextTargetPage)
            : null;
        if (
          state.canvasTool === 'perspective-crop' &&
          nextTargetPage &&
          !state.perspectiveDrafts[pageId] &&
          !savedPerspDraft
        ) {
          needsLazyPerspectiveDetect = true;
        }

        return {
          activePageId: pageId,
          pages: nextPages,
          sidebarReveal: null,
          ...(autoSwitchToSelected ? { editScope: 'selected' as PageEditScope } : {}),
          ...(savedPerspDraft
            ? {
                perspectiveDrafts: {
                  ...state.perspectiveDrafts,
                  [pageId]: savedPerspDraft,
                },
              }
            : {}),
          ...(shouldFollowHighlight
            ? {
                effects: {
                  ...state.effects,
                  targetPageIds: highlightedIds,
                },
              }
            : {}),
        };
      });
      if (needsLazyPerspectiveDetect) {
        queueMicrotask(() => {
          const curr = get();
          if (curr.canvasTool === 'perspective-crop' && !curr.perspectiveDrafts[pageId]) {
            void curr.autoDetectPerspectiveDraft(pageId, { silent: true });
          }
        });
      }
    },

    selectAllForPrint: (selected) => {
      const before = captureSnapshot(get());
      set((state) => ({
        pages: state.pages.map((p) => ({
          ...p,
          selectedForPrint: selected,
          isHighlighted: selected,
        })),
      }));
      pushUndo(
        selected ? 'انتخاب همه صفحات' : 'لغو انتخاب همه صفحات',
        selected ? 'Select all pages' : 'Deselect all pages',
        before,
        captureSnapshot(get())
      );
    },

    selectOddEvenForPrint: (mode) => {
      const before = captureSnapshot(get());
      set((state) => ({
        pages: state.pages.map((p, idx) => {
          const oneBased = idx + 1;
          const match = mode === 'odd' ? oneBased % 2 === 1 : oneBased % 2 === 0;
          return {
            ...p,
            selectedForPrint: match,
            isHighlighted: match,
          };
        }),
      }));
      pushUndo(
        mode === 'odd' ? 'انتخاب صفحات فرد' : 'انتخاب صفحات زوج',
        mode === 'odd' ? 'Select odd pages' : 'Select even pages',
        before,
        captureSnapshot(get())
      );
    },

    invertPrintSelection: () => {
      const before = captureSnapshot(get());
      set((state) => ({ pages: state.pages.map((page) => ({
        ...page, selectedForPrint: !page.selectedForPrint, isHighlighted: !page.selectedForPrint,
      })) }));
      pushUndo('معکوس کردن انتخاب', 'Invert selection', before, captureSnapshot(get()));
    },

    reversePageOrder: () => {
      const before = captureSnapshot(get());
      set((state) => ({
        pages: state.pages.slice().reverse(),
      }));
      pushUndo(
        'معکوس کردن ترتیب صفحات',
        'Reverse page order',
        before,
        captureSnapshot(get())
      );
    },

    reorderPage: (fromIndex, toIndex) => {
      const state = get();
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= state.pages.length ||
        toIndex >= state.pages.length
      ) {
        return;
      }
      const before = captureSnapshot(state);
      const next = state.pages.slice();
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      set({ pages: next });
      pushUndo('جابجایی ترتیب صفحه', 'Reorder page', before, captureSnapshot(get()));
    },

    // Move a stable ID-based selection as one block. A drop on the selection is a no-op.
    reorderPages: (pageIds, targetPageId, position) => {
      const state = get();
      const ids = new Set(pageIds);
      if (!ids.size || ids.size !== pageIds.length || ids.has(targetPageId) || (position !== 'before' && position !== 'after')) return;
      const moving = state.pages.filter((page) => ids.has(page.id));
      if (moving.length !== ids.size) return; // A source disappeared while dragging.
      const remaining = state.pages.filter((page) => !ids.has(page.id));
      const targetIndex = remaining.findIndex((page) => page.id === targetPageId);
      if (targetIndex < 0) return;
      const targetPage = remaining[targetIndex];
      const docsById = new Map(state.documents.map((d) => [d.id, d]));

      const groupKeyOf = (p: PageItem): string => {
        const bm = resolvePageBookmark(p, state.bookmarks);
        if (bm) return `bm:${bm.id}`;
        const doc = docsById.get(p.documentId);
        if (doc?.batchGroupId) return `group:${doc.batchGroupId}`;
        return `doc:${p.documentId}`;
      };

      const targetGroupKey = groupKeyOf(targetPage);
      const isCrossGroup = moving.some((m) => groupKeyOf(m) !== targetGroupKey);
      const targetBm = resolvePageBookmark(targetPage, state.bookmarks);
      const targetDoc = docsById.get(targetPage.documentId);
      const sourceHasBookmark = moving.some((m) => Boolean(resolvePageBookmark(m, state.bookmarks)));

      const insertion = targetIndex + (position === 'after' ? 1 : 0);
      let nextBookmarks = state.bookmarks;
      let nextRemaining = remaining;
      let nextMoving = moving;

      if (isCrossGroup && targetBm) {
        nextRemaining = remaining.map((p) => {
          const resolved = resolvePageBookmark(p, state.bookmarks);
          return resolved && p.bookmarkId !== resolved.id
            ? { ...p, bookmarkId: resolved.id }
            : p;
        });
        nextMoving = moving.map((m) => ({ ...m, bookmarkId: targetBm.id }));
      } else if (isCrossGroup && (sourceHasBookmark || Boolean(targetDoc?.batchGroupId))) {
        const newBmId = `bm-group-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const targetGroupTitle =
          targetDoc?.batchGroupTitle ?? targetDoc?.name ?? targetPage.documentName;
        const targetMemberPages = remaining.filter((p) => groupKeyOf(p) === targetGroupKey);
        const targetMemberIds = new Set(targetMemberPages.map((p) => p.id));
        nextRemaining = remaining.map((p) => {
          if (targetMemberIds.has(p.id)) return { ...p, bookmarkId: newBmId };
          const resolved = resolvePageBookmark(p, state.bookmarks);
          return resolved && p.bookmarkId !== resolved.id
            ? { ...p, bookmarkId: resolved.id }
            : p;
        });
        nextMoving = moving.map((m) => ({ ...m, bookmarkId: newBmId }));
        nextBookmarks = [
          ...state.bookmarks,
          {
            id: newBmId,
            title: targetGroupTitle,
            documentId: targetPage.documentId,
            documentIds: Array.from(new Set(targetMemberPages.map((m) => m.documentId))),
            pageIds: targetMemberPages.map((m) => m.id),
            targetPageId: targetMemberPages[0]?.id ?? targetPage.id,
            pageIndex: Math.max(0, targetIndex),
            level: 0,
            itemCount: targetMemberPages.length,
          },
        ];
      }

      const next = [
        ...nextRemaining.slice(0, insertion),
        ...nextMoving,
        ...nextRemaining.slice(insertion),
      ];
      if (!isCrossGroup && next.every((page, index) => page === state.pages[index])) return;
      const before = captureSnapshot(state);
      const syncedBookmarks = nextBookmarks.length
        ? syncBookmarksWithPages(next, nextBookmarks)
        : nextBookmarks;
      set({
        pages: next,
        ...(syncedBookmarks !== state.bookmarks ? { bookmarks: syncedBookmarks } : {}),
      });
      pushUndo('جابجایی ترتیب صفحات', 'Reorder pages', before, captureSnapshot(get()));
    },

    movePagesToBookmark: (pageIds, targetBookmarkId) => {
      const state = get();
      const targetBm = state.bookmarks.find((bm) => bm.id === targetBookmarkId);
      if (!targetBm) return;
      const moveSet = new Set(pageIds.filter((id) => state.pages.some((p) => p.id === id)));
      if (moveSet.size === 0) return;

      const alreadyAllInTarget = Array.from(moveSet).every((id) => {
        const pg = state.pages.find((p) => p.id === id);
        return pg ? resolvePageBookmark(pg, state.bookmarks)?.id === targetBookmarkId : false;
      });
      if (alreadyAllInTarget) return;

      const before = captureSnapshot(state);
      const updatedPages = state.pages.map((p) => {
        if (moveSet.has(p.id)) return { ...p, bookmarkId: targetBookmarkId };
        const resolved = resolvePageBookmark(p, state.bookmarks);
        if (resolved && p.bookmarkId !== resolved.id) {
          return { ...p, bookmarkId: resolved.id };
        }
        return p;
      });
      const remaining = updatedPages.filter((p) => !moveSet.has(p.id));
      const moved = updatedPages.filter((p) => moveSet.has(p.id));

      let insertIdx = -1;
      for (let i = remaining.length - 1; i >= 0; i--) {
        if (resolvePageBookmark(remaining[i], state.bookmarks)?.id === targetBookmarkId) {
          insertIdx = i + 1;
          break;
        }
      }
      if (insertIdx < 0) {
        insertIdx = Math.max(0, Math.min(remaining.length, targetBm.pageIndex ?? remaining.length));
      }

      const reorderedPages = [
        ...remaining.slice(0, insertIdx),
        ...moved,
        ...remaining.slice(insertIdx),
      ];

      const nextBookmarks = syncBookmarksWithPages(reorderedPages, state.bookmarks);

      set({
        pages: reorderedPages,
        bookmarks: nextBookmarks,
      });

      const isFa = state.settings.language === 'fa';
      pushUndo(
        `انتقال ${moved.length} تصویر به بوکمارک «${targetBm.title}»`,
        `Move ${moved.length} item(s) to "${targetBm.title}"`,
        before,
        captureSnapshot(get())
      );
      get().addToast({
        type: 'success',
        title: isFa
          ? `${moved.length} مورد به بوکمارک «${targetBm.title}» منتقل شد`
          : `Moved ${moved.length} item(s) to "${targetBm.title}"`,
      });
    },

    renameBookmark: (bookmarkId, newTitle) => {
      const state = get();
      const target = state.bookmarks.find((bm) => bm.id === bookmarkId);
      if (!target) return;
      const cleanTitle = newTitle.replace(/\s+/g, ' ').trim().slice(0, 160);
      if (!cleanTitle || cleanTitle === target.title) return;

      const before = captureSnapshot(state);
      const docIdSet = new Set(
        target.documentIds && target.documentIds.length > 0
          ? target.documentIds
          : [target.documentId]
      );
      const nextBookmarks = state.bookmarks.map((bm) =>
        bm.id === bookmarkId ? { ...bm, title: cleanTitle } : bm
      );
      const nextDocuments = state.documents.map((doc) =>
        doc.batchGroupId && docIdSet.has(doc.id)
          ? { ...doc, batchGroupTitle: cleanTitle }
          : doc
      );
      set({
        bookmarks: nextBookmarks,
        documents: nextDocuments,
      });
      pushUndo(
        `تغییر نام بوکمارک «${target.title}» به «${cleanTitle}»`,
        `Rename bookmark "${target.title}" to "${cleanTitle}"`,
        before,
        captureSnapshot(get())
      );
    },

    movePagesToGroup: (pageIds, target) => {
      const state = get();
      if (target.bookmarkId && state.bookmarks.some((bm) => bm.id === target.bookmarkId)) {
        get().movePagesToBookmark(pageIds, target.bookmarkId);
        return;
      }
      const anchorPage = target.targetPageId
        ? state.pages.find((p) => p.id === target.targetPageId)
        : undefined;
      if (!anchorPage) return;

      const resolvedAnchorBm = resolvePageBookmark(anchorPage, state.bookmarks);
      if (resolvedAnchorBm) {
        get().movePagesToBookmark(pageIds, resolvedAnchorBm.id);
        return;
      }

      const moveSet = new Set(pageIds.filter((id) => state.pages.some((p) => p.id === id)));
      if (moveSet.size === 0) return;

      const docsById = new Map(state.documents.map((d) => [d.id, d]));
      const anchorDoc = docsById.get(anchorPage.documentId);
      const isTargetMember = (p: PageItem): boolean => {
        if (resolvePageBookmark(p, state.bookmarks)) return false;
        const pDoc = docsById.get(p.documentId);
        if (anchorDoc?.batchGroupId) {
          return pDoc?.batchGroupId === anchorDoc.batchGroupId;
        }
        return p.documentId === anchorPage.documentId;
      };

      const targetMembers = state.pages.filter(isTargetMember);
      if (Array.from(moveSet).every((id) => targetMembers.some((m) => m.id === id))) {
        return;
      }

      const before = captureSnapshot(state);
      const newBmId = `bm-group-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const groupTitle = anchorDoc?.batchGroupTitle ?? anchorDoc?.name ?? anchorPage.documentName;
      const targetMemberSet = new Set(targetMembers.map((m) => m.id));

      const updatedPages = state.pages.map((p) => {
        if (moveSet.has(p.id) || targetMemberSet.has(p.id)) {
          return { ...p, bookmarkId: newBmId };
        }
        const resolved = resolvePageBookmark(p, state.bookmarks);
        if (resolved && p.bookmarkId !== resolved.id) {
          return { ...p, bookmarkId: resolved.id };
        }
        return p;
      });

      const remaining = updatedPages.filter((p) => !moveSet.has(p.id));
      const moved = updatedPages.filter((p) => moveSet.has(p.id));

      let insertIdx = -1;
      for (let i = remaining.length - 1; i >= 0; i--) {
        if (remaining[i].bookmarkId === newBmId) {
          insertIdx = i + 1;
          break;
        }
      }
      if (insertIdx < 0) insertIdx = remaining.length;

      const reorderedPages = [
        ...remaining.slice(0, insertIdx),
        ...moved,
        ...remaining.slice(insertIdx),
      ];

      const newBookmark: BookmarkItem = {
        id: newBmId,
        title: groupTitle,
        documentId: anchorPage.documentId,
        documentIds: Array.from(new Set(targetMembers.map((m) => m.documentId))),
        pageIds: [],
        targetPageId: anchorPage.id,
        pageIndex: 0,
        level: 0,
        itemCount: 0,
      };
      const nextBookmarks = syncBookmarksWithPages(reorderedPages, [...state.bookmarks, newBookmark]);

      set({
        pages: reorderedPages,
        bookmarks: nextBookmarks,
      });

      const isFa = state.settings.language === 'fa';
      pushUndo(
        `انتقال ${moved.length} تصویر به گروه «${groupTitle}»`,
        `Move ${moved.length} item(s) to "${groupTitle}"`,
        before,
        captureSnapshot(get())
      );
      get().addToast({
        type: 'success',
        title: isFa
          ? `${moved.length} مورد به گروه «${groupTitle}» منتقل شد`
          : `Moved ${moved.length} item(s) to "${groupTitle}"`,
      });
    },

    moveHighlightedPages: (direction) => {
      const state = get();
      const next = state.pages.slice();
      if (direction === 'up') {
        for (let i=1; i<next.length; i++) if (next[i].isHighlighted && !next[i-1].isHighlighted) {
          [next[i-1],next[i]] = [next[i],next[i-1]];
        }
      } else {
        for (let i=next.length-2; i>=0; i--) if (next[i].isHighlighted && !next[i+1].isHighlighted) {
          [next[i],next[i+1]] = [next[i+1],next[i]];
        }
      }
      if (next.every((page,index) => page === state.pages[index])) return;
      const before = captureSnapshot(state);
      set({pages:next});
      pushUndo('جابجایی صفحات انتخاب‌شده', 'Move selected pages', before, captureSnapshot(get()));
    },

    setEditScope: (scope) =>
      set((state) => {
        const highlightedIds = state.pages.filter((p) => p.isHighlighted).map((p) => p.id);
        const nextEffectsScope = scope === 'all' ? 'all' : 'selected';
        let nextTargetPageIds = state.effects.targetPageIds;
        if (nextEffectsScope === 'all') {
          nextTargetPageIds = undefined;
        } else if (scope === 'selected') {
          nextTargetPageIds = highlightedIds;
        } else if (state.effects.targetPageIds === undefined) {
          nextTargetPageIds = highlightedIds;
        }
        return {
          editScope: scope,
          effects: {
            ...state.effects,
            scope: nextEffectsScope,
            targetPageIds: nextTargetPageIds,
          },
        };
      }),

    setActiveOccurrenceKey: (occurrenceKey) => set({ activeOccurrenceKey: occurrenceKey }),

    applyAspectRatioCrop: (pageId, scope, ratio, fromFullPage = false) => {
      const state = get();
      const targets = state.pages.filter(page => scope === 'all' || (scope === 'selected' ? page.isHighlighted : page.id === pageId));
      if (!targets.length) return false;
      const crops = new Map(
        targets.map((page) => {
          const basis = fromFullPage && page.overrides?.cropBoxMm
            ? { ...page, overrides: { ...page.overrides, cropBoxMm: undefined } }
            : page;
          return [page.id, centeredAspectCrop(basis, ratio)];
        })
      );
      if ([...crops.values()].some(crop => !crop)) return false;
      const before = captureSnapshot(state);
      const ids = new Set(crops.keys());
      const cellOverrides = Object.fromEntries(Object.entries(state.layout.cellOverrides ?? {}).map(([key,value]) => {
        if (!ids.has(value.pageId)) return [key,value];
        const { transform: _transform, allowOverflow: _overflow, ...rest } = value;
        return [key,rest];
      }));
      const nextCropDrafts = { ...state.cropDrafts };
      ids.forEach((id) => delete nextCropDrafts[id]);
      set({
        cropDrafts: nextCropDrafts,
        layout: { ...state.layout, cellOverrides },
        pages: state.pages.map(page => {
          const crop = crops.get(page.id);
          if (!crop) return page;
          const overrides = { ...page.overrides, cropBoxMm: cropToMm(page, crop) };
          delete overrides.transform;
          return { ...page, overrides };
        }),
      });
      pushUndo('برش با نسبت ابعاد', 'Crop to aspect ratio', before, captureSnapshot(get()));
      return true;
    },

    applyAspectRatioCellCrop: (pageId, occurrenceKey, ratio, fromFullPage = false) => {
      const state = get();
      const page = state.pages.find((p) => p.id === pageId);
      if (!page || !occurrenceKey) return false;
      const existingCellCrop = fromFullPage ? undefined : state.layout.cellOverrides?.[occurrenceKey]?.cropBoxMm;
      const basis = fromFullPage && page.overrides?.cropBoxMm
        ? { ...page, overrides: { ...page.overrides, cropBoxMm: undefined } }
        : page;
      const crop = centeredAspectCrop(basis, ratio, existingCellCrop);
      if (!crop) return false;
      const before = captureSnapshot(state);
      const nextCellCropDrafts = { ...state.cellCropDrafts };
      delete nextCellCropDrafts[occurrenceKey];
      const existing = state.layout.cellOverrides?.[occurrenceKey] ?? { pageId };
      const { transform: _transform, allowOverflow: _overflow, ...rest } = existing;
      set({
        cellCropDrafts: nextCellCropDrafts,
        layout: {
          ...state.layout,
          cellOverrides: {
            ...state.layout.cellOverrides,
            [occurrenceKey]: { ...rest, pageId, cropBoxMm: cropToMm(page, crop) },
          },
        },
      });
      pushUndo('برش اختصاصی سلول با نسبت ابعاد', 'Crop cell to aspect ratio', before, captureSnapshot(get()));
      return true;
    },

    setCropLockedAspectRatio: (ratio) => {
      const next = ratio !== null && Number.isFinite(ratio) && ratio > 0 ? ratio : null;
      set({ cropLockedAspectRatio: next });
    },

    applyPageGeometry: (pageId, scope, edit) => {
      const state = get();
      const targets = state.pages.filter(page => scope === 'all' || (scope === 'selected' ? page.isHighlighted : page.id === pageId));
      if (!targets.length) return;
      const ids = new Set(targets.map(page => page.id));
      const before = captureSnapshot(state);
      set(current => {
        const nextCropDrafts = { ...current.cropDrafts };
        if (edit.kind === 'crop' || edit.kind === 'reset') {
          ids.forEach((id) => delete nextCropDrafts[id]);
        }
        const cellOverrides = Object.fromEntries(Object.entries(current.layout.cellOverrides ?? {}).map(([key, value]) => {
          if (!ids.has(value.pageId)) return [key, value];
          const { transform: _transform, allowOverflow: _overflow, ...rest } = value;
          return [key, rest];
        }));
        return {
          cropDrafts: nextCropDrafts,
          layout: { ...current.layout, cellOverrides },
          pages: current.pages.map(page => {
            if (!ids.has(page.id)) return page;
            const overrides = { ...page.overrides };
            if (edit.kind === 'crop') {
              overrides.cropBoxMm = cropToMm(page, edit.crop);
              delete overrides.transform;
            } else if (edit.kind === 'transform') overrides.transform = edit.transform;
            else { delete overrides.cropBoxMm; delete overrides.transform; }
            return { ...page, overrides };
          }),
        };
      });
      pushUndo('ویرایش هندسه صفحات', 'Edit page geometry', before, captureSnapshot(get()));
    },

    setCropDraft: (pageId, scope, crop) => {
      const state = get();
      const normalized = normalizeInsets(crop);
      const targets = state.pages.filter((page) =>
        scope === 'all' ? true : scope === 'selected' ? page.isHighlighted : page.id === pageId
      );
      if (!targets.length) return;
      const next = { ...state.cropDrafts };
      for (const target of targets) {
        next[target.id] = normalized;
      }
      set({ cropDrafts: next });
    },

    setCellCropDraft: (occurrenceKey, crop) => {
      if (!occurrenceKey) return;
      const normalized = normalizeInsets(crop);
      set((state) => ({
        cellCropDrafts: {
          ...state.cellCropDrafts,
          [occurrenceKey]: normalized,
        },
      }));
    },

    setCropAngleDraft: (pageId, scope, angleDeg) => {
      const state = get();
      const clamped = Number.isFinite(angleDeg)
        ? Math.max(-180, Math.min(180, angleDeg))
        : 0;
      const rounded = Math.round(clamped * 100) / 100;
      const targets = state.pages.filter((page) =>
        scope === 'all' ? true : scope === 'selected' ? page.isHighlighted : page.id === pageId
      );
      if (!targets.length) return;
      const next = { ...state.cropAngleDrafts };
      for (const target of targets) {
        if (Math.abs(rounded) < 0.01) delete next[target.id];
        else next[target.id] = rounded;
      }
      set({ cropAngleDrafts: next });
    },

    applyCropWithAngle: async (explicitItems) => {
      const state = get();
      if (state.isApplyingPerspectiveCrop) return false;
      const sheets = computeImpositionSheets(state.pages, state.layout);
      const cellRotationByPage = new Map<string, PageRotation>();
      for (const s of sheets) {
        for (const c of s.cells) {
          if (c.page && !cellRotationByPage.has(c.page.id)) {
            cellRotationByPage.set(c.page.id, c.effectiveRotation);
          }
        }
      }

      const items: Array<{ pageId: string; crop: Insets; angleDeg: number; effectiveRotation: PageRotation }> =
        explicitItems ??
        Object.entries(state.cropAngleDrafts)
          .filter(([, deg]) => Number.isFinite(deg) && Math.abs(deg) >= 0.01)
          .map(([pageId, angleDeg]) => {
            const page = state.pages.find((p) => p.id === pageId);
            const fallbackCellEntry = Object.entries(state.cellCropDrafts).find(
              ([occKey]) => (state.layout.cellOverrides?.[occKey]?.pageId ?? occKey.split('::')[0]) === pageId
            );
            const crop =
              state.cropDrafts[pageId] ??
              fallbackCellEntry?.[1] ??
              (page ? pageCropFractions(page) : { top: 0, right: 0, bottom: 0, left: 0 });
            return {
              pageId,
              crop,
              angleDeg,
              effectiveRotation: cellRotationByPage.get(pageId) ?? page?.rotation ?? 0,
            };
          });

      if (items.length === 0) return false;

      const before = captureSnapshot(state);
      const isFa = state.settings.language === 'fa';
      set({ isApplyingPerspectiveCrop: true });

      try {
        const newDocs: SourceDocument[] = [];
        const updatedPagesById = new Map<string, PageItem>();

        for (const item of items) {
          const page = state.pages.find((p) => p.id === item.pageId);
          if (!page || Math.abs(item.angleDeg) < 0.01) continue;
          const doc = state.documents.find((d) => d.id === page.documentId);
          const rot = item.effectiveRotation;
          const dispW = rot === 90 || rot === 270 ? page.heightMm : page.widthMm;
          const dispH = rot === 90 || rot === 270 ? page.widthMm : page.heightMm;
          const rotCrop = rotateInsets(normalizeInsets(item.crop), rot);
          const displayQuad = rotatedCropBoxToDisplayQuad(rotCrop, dispW, dispH, item.angleDeg);
          const cropWMm = Math.max(1, (1 - rotCrop.left - rotCrop.right) * dispW);
          const cropHMm = Math.max(1, (1 - rotCrop.top - rotCrop.bottom) * dispH);

          const canCreateBlobUrl =
            typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
          const { rectifyPagePerspective } = await import('../engine/perspectiveCrop');
          const rectified = await rectifyPagePerspective({
            page,
            sourceDoc: doc,
            displayQuad,
            effectiveRotation: rot,
            aspectPreset: 'custom',
            customRatioW: cropWMm,
            customRatioH: cropHMm,
            generateThumbnail: !canCreateBlobUrl,
          });

          const previewUrl = canCreateBlobUrl
            ? URL.createObjectURL(
                new Blob([new Uint8Array(rectified.pngBytes)], { type: 'image/png' })
              )
            : rectified.thumbnailDataUrl;
          globalThumbnailCache.set(page.id, previewUrl);

          const newDocId = `doc-crop-rot-${page.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          newDocs.push({
            id: newDocId,
            name: `${page.documentName} (${isFa ? 'برش زاویه‌دار' : 'Straightened'})`,
            filePath: '',
            fileSize: rectified.pngBytes.byteLength,
            fileType: 'image',
            mimeType: 'image/png',
            pageCount: 1,
            createdAt: new Date().toISOString(),
            rawBytes: rectified.pngBytes,
            ...(doc?.batchGroupId
              ? {
                  batchGroupId: doc.batchGroupId,
                  batchGroupTitle: doc.batchGroupTitle,
                }
              : {}),
          });

          const nextOverrides = page.overrides ? { ...page.overrides } : {};
          delete nextOverrides.cropBoxMm;
          delete nextOverrides.transform;
          delete nextOverrides.autoPackBaseRotation;
          delete nextOverrides.detectedBoundaries;
          delete nextOverrides.deskewInfo;
          delete nextOverrides.perspectiveSource;
          nextOverrides.manualRotation = true;

          updatedPagesById.set(page.id, {
            ...page,
            documentId: newDocId,
            sourcePageNumber: 1,
            widthMm: rectified.widthMm,
            heightMm: rectified.heightMm,
            rotation: 0,
            thumbnailDataUrl: previewUrl,
            overrides: nextOverrides,
          });
        }

        if (updatedPagesById.size === 0) {
          set({ isApplyingPerspectiveCrop: false });
          return false;
        }

        const latest = get();
        const nextCellOverrides = Object.fromEntries(
          Object.entries(latest.layout.cellOverrides ?? {}).map(([key, value]) => {
            if (!updatedPagesById.has(value.pageId)) return [key, value];
            const { transform: _transform, allowOverflow: _overflow, cropBoxMm: _cellCrop, ...rest } = value;
            return [key, rest];
          })
        );

        set({
          documents: [...latest.documents, ...newDocs],
          pages: latest.pages.map((p) => updatedPagesById.get(p.id) ?? p),
          layout: { ...latest.layout, cellOverrides: nextCellOverrides },
          isApplyingPerspectiveCrop: false,
        });

        pushUndo(
          `برش و تغییر زاویه ${updatedPagesById.size} صفحه`,
          `Crop & rotate ${updatedPagesById.size} page(s)`,
          before,
          captureSnapshot(get())
        );

        get().addToast({
          type: 'success',
          title: isFa
            ? 'برش و تغییر زاویه با موفقیت اعمال شد'
            : 'Crop and angle applied successfully',
        });
        return true;
      } catch (err) {
        set({ isApplyingPerspectiveCrop: false });
        get().addToast({
          type: 'error',
          title: isFa ? 'خطا در اعمال تغییر زاویه برش' : 'Failed to apply crop angle',
          message: err instanceof Error ? err.message : String(err),
        });
        return false;
      }
    },

    applyCellCrop: (pageId, occurrenceKey, crop) => {
      const state = get();
      const page = state.pages.find((p) => p.id === pageId);
      if (!page || !occurrenceKey) return;
      const normalized = normalizeInsets(crop);
      const before = captureSnapshot(state);
      const nextCellCropDrafts = { ...state.cellCropDrafts };
      delete nextCellCropDrafts[occurrenceKey];
      const existing = { ...(state.layout.cellOverrides?.[occurrenceKey] ?? { pageId }) };
      delete existing.transform;
      delete existing.allowOverflow;
      if (normalized.top === 0 && normalized.right === 0 && normalized.bottom === 0 && normalized.left === 0) {
        delete existing.cropBoxMm;
      } else {
        existing.cropBoxMm = cropToMm(page, normalized);
      }
      set({
        cellCropDrafts: nextCellCropDrafts,
        layout: {
          ...state.layout,
          cellOverrides: {
            ...state.layout.cellOverrides,
            [occurrenceKey]: existing,
          },
        },
      });
      pushUndo('برش اختصاصی سلول', 'Crop cell', before, captureSnapshot(get()));
    },

    commitCropDrafts: () => {
      const state = get();
      const pageEntries = Object.entries(state.cropDrafts);
      const cellEntries = Object.entries(state.cellCropDrafts);
      const angleEntries = Object.entries(state.cropAngleDrafts).filter(
        ([, deg]) => Number.isFinite(deg) && Math.abs(deg) >= 0.01
      );
      if (pageEntries.length === 0 && cellEntries.length === 0 && angleEntries.length === 0) return;

      const anglePageIds = new Set(angleEntries.map(([id]) => id));
      const angleItems: Array<{ pageId: string; crop: Insets; angleDeg: number; effectiveRotation: PageRotation }> = [];
      if (angleEntries.length > 0) {
        const sheets = computeImpositionSheets(state.pages, state.layout);
        const cellRotationByPage = new Map<string, PageRotation>();
        for (const s of sheets) {
          for (const c of s.cells) {
            if (c.page && !cellRotationByPage.has(c.page.id)) {
              cellRotationByPage.set(c.page.id, c.effectiveRotation);
            }
          }
        }
        for (const [pageId, angleDeg] of angleEntries) {
          const page = state.pages.find((p) => p.id === pageId);
          if (!page) continue;
          const fallbackCellEntry = cellEntries.find(
            ([occKey]) => (state.layout.cellOverrides?.[occKey]?.pageId ?? occKey.split('::')[0]) === pageId
          );
          const crop = state.cropDrafts[pageId] ?? fallbackCellEntry?.[1] ?? pageCropFractions(page);
          angleItems.push({
            pageId,
            crop,
            angleDeg,
            effectiveRotation: cellRotationByPage.get(pageId) ?? page.rotation,
          });
        }
      }

      const changedIds = new Set<string>();
      for (const [pageId, draft] of pageEntries) {
        if (anglePageIds.has(pageId)) continue;
        const page = state.pages.find((p) => p.id === pageId);
        if (!page) continue;
        const current = pageCropFractions(page);
        if (
          Math.abs(current.top - draft.top) > 1e-4 ||
          Math.abs(current.right - draft.right) > 1e-4 ||
          Math.abs(current.bottom - draft.bottom) > 1e-4 ||
          Math.abs(current.left - draft.left) > 1e-4
        ) {
          changedIds.add(pageId);
        }
      }

      const changedCellKeys = new Set<string>();
      for (const [occKey, draft] of cellEntries) {
        const pageId = state.layout.cellOverrides?.[occKey]?.pageId ?? occKey.split('::')[0];
        if (anglePageIds.has(pageId)) continue;
        const page = state.pages.find((p) => p.id === pageId);
        if (!page) continue;
        const current = pageCropFractions(page, state.layout.cellOverrides?.[occKey]?.cropBoxMm);
        if (
          Math.abs(current.top - draft.top) > 1e-4 ||
          Math.abs(current.right - draft.right) > 1e-4 ||
          Math.abs(current.bottom - draft.bottom) > 1e-4 ||
          Math.abs(current.left - draft.left) > 1e-4
        ) {
          changedCellKeys.add(occKey);
        }
      }

      if (changedIds.size === 0 && changedCellKeys.size === 0) {
        set({ cropDrafts: {}, cellCropDrafts: {}, cropAngleDrafts: {} });
        if (angleItems.length > 0) void get().applyCropWithAngle(angleItems);
        return;
      }

      const before = captureSnapshot(state);
      const nextCellOverrides = { ...(state.layout.cellOverrides ?? {}) };
      for (const [key, value] of Object.entries(nextCellOverrides)) {
        if (!changedIds.has(value.pageId)) continue;
        const { transform: _transform, allowOverflow: _overflow, cropBoxMm: _cellCrop, ...rest } = value;
        nextCellOverrides[key] = rest;
      }
      for (const occKey of changedCellKeys) {
        const draft = state.cellCropDrafts[occKey];
        const pageId = nextCellOverrides[occKey]?.pageId ?? occKey.split('::')[0];
        const page = state.pages.find((p) => p.id === pageId);
        if (!page || !draft) continue;
        const existing = { ...(nextCellOverrides[occKey] ?? { pageId }) };
        delete existing.transform;
        delete existing.allowOverflow;
        if (draft.top === 0 && draft.right === 0 && draft.bottom === 0 && draft.left === 0) {
          delete existing.cropBoxMm;
        } else {
          existing.cropBoxMm = cropToMm(page, draft);
        }
        nextCellOverrides[occKey] = existing;
      }

      set({
        cropDrafts: {},
        cellCropDrafts: {},
        cropAngleDrafts: {},
        layout: { ...state.layout, cellOverrides: nextCellOverrides },
        pages: state.pages.map((page) => {
          if (!changedIds.has(page.id)) return page;
          const draft = state.cropDrafts[page.id];
          if (!draft) return page;
          const overrides = { ...page.overrides };
          if (draft.top === 0 && draft.right === 0 && draft.bottom === 0 && draft.left === 0) {
            delete overrides.cropBoxMm;
          } else {
            overrides.cropBoxMm = cropToMm(page, draft);
          }
          delete overrides.transform;
          return { ...page, overrides: Object.keys(overrides).length > 0 ? overrides : undefined };
        }),
      });
      pushUndo('برش صفحات', 'Crop pages', before, captureSnapshot(get()));
      if (angleItems.length > 0) void get().applyCropWithAngle(angleItems);
    },

    discardCropDrafts: () => {
      const s = get();
      if (
        Object.keys(s.cropDrafts).length > 0 ||
        Object.keys(s.cellCropDrafts).length > 0 ||
        Object.keys(s.cropAngleDrafts).length > 0 ||
        s.cropLockedAspectRatio !== null
      ) {
        set({ cropDrafts: {}, cellCropDrafts: {}, cropAngleDrafts: {}, cropLockedAspectRatio: null });
      }
    },

    setPerspectiveDraft: (pageId, quad, opts) => {
      set((state) => {
        const existing = state.perspectiveDrafts[pageId];
        return {
          perspectiveDrafts: {
            ...state.perspectiveDrafts,
            [pageId]: {
              quad: clonePerspectiveQuad(quad),
              aspectPreset: opts?.aspectPreset ?? existing?.aspectPreset ?? 'auto',
              customRatioW: opts?.customRatioW ?? existing?.customRatioW,
              customRatioH: opts?.customRatioH ?? existing?.customRatioH,
              effectiveRotation: opts?.effectiveRotation ?? existing?.effectiveRotation,
            },
          },
        };
      });
    },

    resetPerspectiveDraft: (pageId) => {
      set((state) => {
        if (!pageId) return { perspectiveDrafts: {} };
        const page = state.pages.find((p) => p.id === pageId);
        const perspSrc = page?.overrides?.perspectiveSource;
        const hasDetected = !!page?.overrides?.detectedBoundaries;
        const next = { ...state.perspectiveDrafts };
        if (perspSrc || hasDetected) {
          next[pageId] = {
            quad: clonePerspectiveQuad(DEFAULT_PERSPECTIVE_QUAD),
            aspectPreset: 'auto',
            effectiveRotation: perspSrc
              ? (perspSrc.effectiveRotation ?? perspSrc.rotation)
              : page?.rotation,
          };
        } else {
          delete next[pageId];
        }
        return { perspectiveDrafts: next };
      });
    },

    discardPerspectiveDrafts: () => {
      if (Object.keys(get().perspectiveDrafts).length > 0) {
        set({ perspectiveDrafts: {} });
      }
    },

    autoDetectPerspectiveDraft: async (pageId, opts) => {
      const state = get();
      if (state.isAutoDetectingPerspective || state.isApplyingPerspectiveCrop) return false;
      const targetPage =
        (pageId ? state.pages.find((p) => p.id === pageId) : undefined) ??
        state.pages.find((p) => p.id === state.activePageId && p.isHighlighted) ??
        state.pages.find((p) => p.isHighlighted) ??
        state.pages[0];
      if (!targetPage) return false;

      const prevSource = targetPage.overrides?.perspectiveSource;
      const detectPage: PageItem = prevSource
        ? {
            ...targetPage,
            documentId: prevSource.documentId,
            documentName: prevSource.documentName,
            sourcePageNumber: prevSource.sourcePageNumber,
            widthMm: prevSource.widthMm,
            heightMm: prevSource.heightMm,
            rotation: prevSource.rotation,
            thumbnailDataUrl: prevSource.thumbnailDataUrl,
            overrides: targetPage.overrides
              ? { ...targetPage.overrides, cropBoxMm: undefined, transform: undefined }
              : undefined,
          }
        : targetPage;
      const doc = state.documents.find((d) => d.id === detectPage.documentId);
      const isFa = state.settings.language === 'fa';
      const sheets = computeImpositionSheets(state.pages, state.layout);
      const matchingCell = sheets.flatMap((s) => s.cells).find((c) => c.page?.id === targetPage.id);
      const effectiveRotation =
        prevSource?.effectiveRotation ?? matchingCell?.effectiveRotation ?? detectPage.rotation;

      set({ isAutoDetectingPerspective: true });
      try {
        const { autoDetectPagePerspectiveQuad } = await import('../engine/perspectiveCrop');
        const res = await autoDetectPagePerspectiveQuad({
          page: detectPage,
          sourceDoc: doc,
          effectiveRotation,
        });
        if (res.found) {
          if (!prevSource && doc?.fileType === 'image' && res.detectedBoundaries) {
            set((curr) => ({
              pages: curr.pages.map((p) => {
                if (p.id !== targetPage.id || p.overrides?.detectedBoundaries) return p;
                return {
                  ...p,
                  overrides: {
                    ...(p.overrides ?? {}),
                    detectedBoundaries: res.detectedBoundaries,
                  },
                };
              }),
            }));
          }
          get().setPerspectiveDraft(targetPage.id, res.quad, { effectiveRotation });
          set({ isAutoDetectingPerspective: false });
          if (!opts?.silent) {
            get().addToast({
              type: 'success',
              title: isFa ? '۴ گوشه برگه تشخیص داده شد' : '4 document corners detected',
              message: isFa
                ? 'می‌توانید نقاط گوشه را با ماوس جابه‌جا و ویرایش کنید.'
                : 'You can drag any corner handle to fine-tune.',
            });
          }
          return true;
        }
        set({ isAutoDetectingPerspective: false });
        if (!opts?.silent) {
          get().addToast({
            type: 'info',
            title: isFa ? 'مرز مشخصی برای برگه یافت نشد' : 'No distinct document boundary found',
            message: isFa
              ? 'لطفاً ۴ گوشه برگه را به‌صورت دستی جابه‌جا کنید.'
              : 'Please drag the 4 corner handles manually.',
          });
        }
        return false;
      } catch {
        set({ isAutoDetectingPerspective: false });
        return false;
      }
    },

    applyPerspectiveCrop: async (pageIds) => {
      const state = get();
      if (state.isApplyingPerspectiveCrop) return false;
      const drafts = state.perspectiveDrafts;
      const targetIds = (pageIds && pageIds.length > 0 ? pageIds : Object.keys(drafts)).filter((id) => {
        const d = drafts[id];
        return d && !isDefaultPerspectiveQuad(d.quad);
      });

      if (targetIds.length === 0) {
        set({ perspectiveDrafts: {} });
        return false;
      }

      const before = captureSnapshot(state);
      const isFa = state.settings.language === 'fa';
      set({ isApplyingPerspectiveCrop: true });

      try {
        const newDocs: SourceDocument[] = [];
        const updatedPagesById = new Map<string, PageItem>();
        const supersededPerspDocIds = new Set<string>();

        for (const id of targetIds) {
          const page = state.pages.find((p) => p.id === id);
          const draft = drafts[id];
          if (!page || !draft) continue;

          const prevSource = page.overrides?.perspectiveSource;
          const sourcePage: PageItem = prevSource
            ? {
                ...page,
                documentId: prevSource.documentId,
                documentName: prevSource.documentName,
                sourcePageNumber: prevSource.sourcePageNumber,
                widthMm: prevSource.widthMm,
                heightMm: prevSource.heightMm,
                rotation: prevSource.rotation,
                thumbnailDataUrl: prevSource.thumbnailDataUrl,
                overrides: page.overrides
                  ? { ...page.overrides, cropBoxMm: undefined, transform: undefined }
                  : undefined,
              }
            : page;
          const doc = state.documents.find((d) => d.id === sourcePage.documentId);
          const currentDoc = state.documents.find((d) => d.id === page.documentId);
          const batchDoc = doc ?? currentDoc;
          const appliedRotation =
            draft.effectiveRotation ?? prevSource?.effectiveRotation ?? sourcePage.rotation;

          const canCreateBlobUrl =
            typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
          const { rectifyPagePerspective } = await import('../engine/perspectiveCrop');
          const rectified = await rectifyPagePerspective({
            page: sourcePage,
            sourceDoc: doc,
            displayQuad: draft.quad,
            effectiveRotation: appliedRotation,
            aspectPreset: draft.aspectPreset,
            customRatioW: draft.customRatioW,
            customRatioH: draft.customRatioH,
            generateThumbnail: !canCreateBlobUrl,
          });

          if (prevSource && page.documentId !== prevSource.documentId && page.documentId.startsWith('doc-persp-')) {
            supersededPerspDocIds.add(page.documentId);
          }

          const previewUrl = canCreateBlobUrl
            ? URL.createObjectURL(
                new Blob([new Uint8Array(rectified.pngBytes)], { type: 'image/png' })
              )
            : rectified.thumbnailDataUrl;
          globalThumbnailCache.set(page.id, previewUrl);

          const newDocId = `doc-persp-${page.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          newDocs.push({
            id: newDocId,
            name: `${sourcePage.documentName} (${isFa ? 'پرسپکتیو' : 'Rectified'})`,
            filePath: '',
            fileSize: rectified.pngBytes.byteLength,
            fileType: 'image',
            mimeType: 'image/png',
            pageCount: 1,
            createdAt: new Date().toISOString(),
            rawBytes: rectified.pngBytes,
            ...(batchDoc?.batchGroupId
              ? {
                  batchGroupId: batchDoc.batchGroupId,
                  batchGroupTitle: batchDoc.batchGroupTitle,
                }
              : {}),
          });

          const nextOverrides = page.overrides ? { ...page.overrides } : {};
          delete nextOverrides.cropBoxMm;
          delete nextOverrides.transform;
          delete nextOverrides.autoPackBaseRotation;
          delete nextOverrides.detectedBoundaries;
          delete nextOverrides.deskewInfo;
          nextOverrides.manualRotation = true;
          nextOverrides.perspectiveSource = {
            documentId: sourcePage.documentId,
            documentName: sourcePage.documentName,
            sourcePageNumber: sourcePage.sourcePageNumber,
            widthMm: sourcePage.widthMm,
            heightMm: sourcePage.heightMm,
            rotation: sourcePage.rotation,
            thumbnailDataUrl: sourcePage.thumbnailDataUrl,
            quad: clonePerspectiveQuad(draft.quad),
            aspectPreset: draft.aspectPreset,
            customRatioW: draft.customRatioW,
            customRatioH: draft.customRatioH,
            effectiveRotation: appliedRotation,
          };

          updatedPagesById.set(id, {
            ...page,
            documentId: newDocId,
            sourcePageNumber: 1,
            widthMm: rectified.widthMm,
            heightMm: rectified.heightMm,
            rotation: 0,
            thumbnailDataUrl: previewUrl,
            overrides: nextOverrides,
          });
        }

        if (updatedPagesById.size === 0) {
          set({ isApplyingPerspectiveCrop: false, perspectiveDrafts: {} });
          return false;
        }

        const affectedSet = new Set(updatedPagesById.keys());
        const latest = get();
        const nextPages = latest.pages.map((p) => updatedPagesById.get(p.id) ?? p);
        const stillReferencedDocIds = new Set(nextPages.map((p) => p.documentId));
        const prunedSuperseded = [...supersededPerspDocIds].filter(
          (docId) => !stillReferencedDocIds.has(docId)
        );
        const prunedSet = new Set(prunedSuperseded);
        const cellOverrides = Object.fromEntries(
          Object.entries(latest.layout.cellOverrides ?? {}).map(([key, value]) => {
            if (!affectedSet.has(value.pageId)) return [key, value];
            const { transform: _transform, allowOverflow: _overflow, ...rest } = value;
            return [key, rest];
          })
        );

        set({
          documents: [...latest.documents.filter((d) => !prunedSet.has(d.id)), ...newDocs],
          pages: nextPages,
          layout: { ...latest.layout, cellOverrides },
          perspectiveDrafts: {},
          isApplyingPerspectiveCrop: false,
        });
        prunedSuperseded.forEach((docId) => releaseCrispPreviewDocument(docId));

        pushUndo(
          'برش پرسپکتیو و صاف‌سازی سند',
          'Perspective crop & rectify',
          before,
          captureSnapshot(get())
        );

        get().addToast({
          type: 'success',
          title: isFa ? 'برش پرسپکتیو با موفقیت انجام شد' : 'Perspective crop applied',
        });
        return true;
      } catch (err) {
        set({ isApplyingPerspectiveCrop: false });
        get().addToast({
          type: 'error',
          title: isFa ? 'خطا در برش پرسپکتیو' : 'Perspective crop failed',
          message: err instanceof Error ? err.message : String(err),
        });
        return false;
      }
    },

    deskewPages: async (pageIds) => {
      const state = get();
      if (state.isDeskewing) return 0;
      const targetIds =
        pageIds && pageIds.length > 0
          ? pageIds
          : (() => {
              const highlighted = state.pages.filter((p) => p.isHighlighted).map((p) => p.id);
              if (highlighted.length > 0) return highlighted;
              return state.activePageId ? [state.activePageId] : [];
            })();
      if (targetIds.length === 0) return 0;

      const isFa = state.settings.language === 'fa';
      const before = captureSnapshot(state);
      set({ isDeskewing: true });

      try {
        const docUpdates = new Map<string, SourceDocument>();
        const pageUpdates = new Map<string, PageItem>();
        const nextPerspectiveDrafts = { ...state.perspectiveDrafts };
        const nextCropDrafts = { ...state.cropDrafts };
        const sheets = computeImpositionSheets(state.pages, state.layout);

        for (const id of targetIds) {
          const page = state.pages.find((p) => p.id === id);
          if (!page || page.overrides?.deskewInfo?.applied) continue;
          const doc = docUpdates.get(page.documentId) ?? state.documents.find((d) => d.id === page.documentId);
          if (!doc || doc.fileType !== 'image' || !doc.rawBytes || doc.rawBytes.length === 0) continue;

          const sourceBytes = doc.preDeskewRawBytes ?? doc.rawBytes;
          const sourceMime: 'image/png' | 'image/jpeg' =
            (doc.preDeskewMimeType ?? doc.mimeType) === 'image/jpeg' ? 'image/jpeg' : 'image/png';

          const { autoDeskewDecodedImage, toDetectedDocumentBoundaries } = await import(
            '../engine/scanBoundaryDetector'
          );
          const deskewed = await autoDeskewDecodedImage({
            bytes: sourceBytes,
            mimeType: sourceMime,
          });
          if (!deskewed.applied) continue;

          const srcW = Math.max(1, deskewed.sourceWidth ?? deskewed.width);
          const srcH = Math.max(1, deskewed.sourceHeight ?? deskewed.height);
          const origW = page.overrides?.deskewInfo?.originalWidthMm ?? page.widthMm;
          const origH = page.overrides?.deskewInfo?.originalHeightMm ?? page.heightMm;
          const nextW = origW * (deskewed.width / srcW);
          const nextH = origH * (deskewed.height / srcH);

          const safeBuf = new Uint8Array(deskewed.bytes);
          const previewUrl =
            typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
              ? URL.createObjectURL(new Blob([safeBuf], { type: 'image/png' }))
              : decodedPageToDataUrl({ bytes: deskewed.bytes, mimeType: 'image/png' });

          globalThumbnailCache.set(page.id, previewUrl);
          releaseCrispPreviewDocument(doc.id);

          docUpdates.set(doc.id, {
            ...doc,
            preDeskewRawBytes: doc.preDeskewRawBytes ?? doc.rawBytes,
            preDeskewMimeType: doc.preDeskewMimeType ?? doc.mimeType,
            rawBytes: deskewed.bytes,
            mimeType: 'image/png',
            fileSize: deskewed.bytes.byteLength,
          });

          const detected = toDetectedDocumentBoundaries(deskewed.boundaryDetection);
          const nextOverrides = page.overrides ? { ...page.overrides } : {};
          delete nextOverrides.cropBoxMm;
          delete nextOverrides.transform;
          delete nextOverrides.autoPackBaseRotation;
          if (detected) nextOverrides.detectedBoundaries = detected;
          else delete nextOverrides.detectedBoundaries;
          nextOverrides.deskewInfo = {
            applied: true,
            angleDeg: deskewed.angleDeg,
            confidence: deskewed.confidence,
            method: deskewed.method,
            originalWidthMm: origW,
            originalHeightMm: origH,
            originalWidthPx: srcW,
            originalHeightPx: srcH,
          };

          const updatedPage: PageItem = {
            ...page,
            widthMm: nextW,
            heightMm: nextH,
            thumbnailDataUrl: previewUrl,
            overrides: nextOverrides,
          };
          pageUpdates.set(id, updatedPage);
          delete nextCropDrafts[id];

          const cellRot =
            sheets.flatMap((s) => s.cells).find((c) => c.page?.id === id)?.effectiveRotation ??
            updatedPage.rotation;
          if (detected) {
            nextPerspectiveDrafts[id] = {
              quad: orderCornersClockwise([
                sourcePointToDisplay(detected.corners.tl, cellRot),
                sourcePointToDisplay(detected.corners.tr, cellRot),
                sourcePointToDisplay(detected.corners.br, cellRot),
                sourcePointToDisplay(detected.corners.bl, cellRot),
              ]),
              aspectPreset: nextPerspectiveDrafts[id]?.aspectPreset ?? 'auto',
              customRatioW: nextPerspectiveDrafts[id]?.customRatioW,
              customRatioH: nextPerspectiveDrafts[id]?.customRatioH,
              effectiveRotation: cellRot,
            };
          } else {
            delete nextPerspectiveDrafts[id];
          }
        }

        if (pageUpdates.size === 0) {
          set({ isDeskewing: false });
          get().addToast({
            type: 'info',
            title: isFa ? 'کجی قابل توجهی تشخیص داده نشد' : 'No significant skew detected',
          });
          return 0;
        }

        const latest = get();
        const cellOverrides = Object.fromEntries(
          Object.entries(latest.layout.cellOverrides ?? {}).map(([key, value]) => {
            if (!pageUpdates.has(value.pageId)) return [key, value];
            const { transform: _transform, allowOverflow: _overflow, ...rest } = value;
            return [key, rest];
          })
        );

        set({
          documents: latest.documents.map((d) => docUpdates.get(d.id) ?? d),
          pages: latest.pages.map((p) => pageUpdates.get(p.id) ?? p),
          layout: { ...latest.layout, cellOverrides },
          cropDrafts: nextCropDrafts,
          perspectiveDrafts: nextPerspectiveDrafts,
          isDeskewing: false,
        });

        pushUndo(
          `تراز خودکار ${pageUpdates.size} صفحه`,
          `Auto-deskew ${pageUpdates.size} page(s)`,
          before,
          captureSnapshot(get())
        );

        get().addToast({
          type: 'success',
          title: isFa
            ? `${pageUpdates.size} اسکن با موفقیت تراز شد`
            : `Straightened ${pageUpdates.size} scan(s)`,
        });
        return pageUpdates.size;
      } catch (err) {
        set({ isDeskewing: false });
        get().addToast({
          type: 'error',
          title: isFa ? 'خطا در تراز خودکار اسکن' : 'Auto-deskew failed',
          message: err instanceof Error ? err.message : String(err),
        });
        return 0;
      }
    },

    revertPageDeskew: async (pageId) => {
      const state = get();
      if (state.isDeskewing) return false;
      const page = state.pages.find((p) => p.id === pageId);
      const doc = page ? state.documents.find((d) => d.id === page.documentId) : undefined;
      if (!page || !doc || !doc.preDeskewRawBytes || !page.overrides?.deskewInfo) {
        return false;
      }

      const isFa = state.settings.language === 'fa';
      const before = captureSnapshot(state);
      set({ isDeskewing: true });

      try {
        const origBytes = doc.preDeskewRawBytes;
        const origMime = doc.preDeskewMimeType || 'image/png';
        const safeBuf = new Uint8Array(origBytes);
        const previewUrl =
          typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(new Blob([safeBuf], { type: origMime }))
            : decodedPageToDataUrl({
                bytes: origBytes,
                mimeType: origMime === 'image/jpeg' ? 'image/jpeg' : 'image/png',
              });

        globalThumbnailCache.set(page.id, previewUrl);
        releaseCrispPreviewDocument(doc.id);

        const { detectRawScanBoundariesFromEncodedBytes, toDetectedDocumentBoundaries } =
          await import('../engine/scanBoundaryDetector');
        const rawDetect = await detectRawScanBoundariesFromEncodedBytes(origBytes, origMime);
        const detected = toDetectedDocumentBoundaries(rawDetect);
        const deskewInfo = page.overrides.deskewInfo;

        const nextOverrides = { ...page.overrides };
        delete nextOverrides.deskewInfo;
        delete nextOverrides.cropBoxMm;
        delete nextOverrides.transform;
        if (detected) nextOverrides.detectedBoundaries = detected;
        else delete nextOverrides.detectedBoundaries;

        const restDoc: SourceDocument = {
          ...doc,
          rawBytes: origBytes,
          mimeType: origMime,
          fileSize: origBytes.byteLength,
        };
        delete restDoc.preDeskewRawBytes;
        delete restDoc.preDeskewMimeType;

        const restoredPage: PageItem = {
          ...page,
          widthMm: deskewInfo.originalWidthMm ?? page.widthMm,
          heightMm: deskewInfo.originalHeightMm ?? page.heightMm,
          thumbnailDataUrl: previewUrl,
          overrides: Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
        };

        const latest = get();
        const nextCropDrafts = { ...latest.cropDrafts };
        delete nextCropDrafts[pageId];
        const nextPerspDrafts = { ...latest.perspectiveDrafts };
        if (latest.canvasTool === 'perspective-crop' && detected) {
          const sheets = computeImpositionSheets(latest.pages, latest.layout);
          const cellRot =
            sheets.flatMap((s) => s.cells).find((c) => c.page?.id === pageId)?.effectiveRotation ??
            restoredPage.rotation;
          nextPerspDrafts[pageId] = {
            quad: orderCornersClockwise([
              sourcePointToDisplay(detected.corners.tl, cellRot),
              sourcePointToDisplay(detected.corners.tr, cellRot),
              sourcePointToDisplay(detected.corners.br, cellRot),
              sourcePointToDisplay(detected.corners.bl, cellRot),
            ]),
            aspectPreset: 'auto',
            effectiveRotation: cellRot,
          };
        } else {
          delete nextPerspDrafts[pageId];
        }

        const cellOverrides = Object.fromEntries(
          Object.entries(latest.layout.cellOverrides ?? {}).map(([key, value]) => {
            if (value.pageId !== pageId) return [key, value];
            const { transform: _transform, allowOverflow: _overflow, ...rest } = value;
            return [key, rest];
          })
        );

        set({
          documents: latest.documents.map((d) => (d.id === doc.id ? restDoc : d)),
          pages: latest.pages.map((p) => (p.id === pageId ? restoredPage : p)),
          layout: { ...latest.layout, cellOverrides },
          cropDrafts: nextCropDrafts,
          perspectiveDrafts: nextPerspDrafts,
          isDeskewing: false,
        });

        pushUndo(
          'بازگردانی تصویر اصلی پیش از تراز',
          'Revert scan deskew',
          before,
          captureSnapshot(get())
        );

        get().addToast({
          type: 'info',
          title: isFa ? 'تصویر اصلی پیش از تراز بازگردانده شد' : 'Original pre-deskew scan restored',
        });
        return true;
      } catch (err) {
        set({ isDeskewing: false });
        get().addToast({
          type: 'error',
          title: isFa ? 'خطا در بازگردانی تراز' : 'Revert deskew failed',
          message: err instanceof Error ? err.message : String(err),
        });
        return false;
      }
    },

    applyCellTransform: (pageId, occurrenceKey, transform) => {
      const state = get();
      const exists = computeImpositionSheets(state.pages, state.layout).some(sheet => sheet.cells.some(cell => cell.page?.id === pageId && cell.occurrenceKey === occurrenceKey));
      if (!exists) return;
      const before = captureSnapshot(state);
      set(current => ({ layout: { ...current.layout, cellOverrides: { ...current.layout.cellOverrides,
        [occurrenceKey]: { ...current.layout.cellOverrides?.[occurrenceKey], pageId, transform, allowOverflow:true } } } }));
      pushUndo('تغییر اندازه و مکان خانه', 'Move or resize cell content', before, captureSnapshot(get()));
    },

    resetCellGeometry: (pageId, occurrenceKey) => {
      const state = get();
      const page = state.pages.find(item => item.id === pageId);
      if (!page || !computeImpositionSheets(state.pages, state.layout).some(sheet => sheet.cells.some(cell => cell.page?.id === pageId && cell.occurrenceKey === occurrenceKey))) return;
      const before = captureSnapshot(state);
      const cellOverrides = { ...state.layout.cellOverrides };
      const existing = { ...cellOverrides[occurrenceKey], pageId };
      const isStepAndRepeat = state.layout.placementMode === 'step-and-repeat';
      const hasPerCellOnly = Boolean(existing.cropBoxMm || existing.rotationDelta || existing.effects);
      if (page.overrides?.transform) { existing.transform = { ...IDENTITY_TRANSFORM }; existing.allowOverflow = false; }
      else { delete existing.transform; delete existing.allowOverflow; }
      delete existing.cropBoxMm;
      delete existing.rotationDelta;
      cellOverrides[occurrenceKey] = existing;
      const nextCellCropDrafts = { ...state.cellCropDrafts };
      delete nextCellCropDrafts[occurrenceKey];
      const nextCropDrafts = { ...state.cropDrafts };
      const nextPerspDrafts = { ...state.perspectiveDrafts };
      const clearPageCrop = !isStepAndRepeat && !hasPerCellOnly;
      if (clearPageCrop) {
        delete nextCropDrafts[pageId];
        delete nextPerspDrafts[pageId];
      }
      set({
        cropDrafts: nextCropDrafts,
        cellCropDrafts: nextCellCropDrafts,
        perspectiveDrafts: nextPerspDrafts,
        layout: { ...state.layout, cellOverrides },
        ...(clearPageCrop
          ? {
              pages: state.pages.map(item => {
                if (item.id !== pageId) return item;
                const overrides = { ...item.overrides }; delete overrides.cropBoxMm;
                return { ...item, overrides };
              }),
            }
          : {}),
      });
      pushUndo('بازنشانی خانه', 'Reset cell geometry', before, captureSnapshot(get()));
    },

    reorderCellLayer: (sheetIndex, occurrenceKey, direction) => {
      const state = get();
      const sheet = computeImpositionSheets(state.pages, state.layout)[sheetIndex];
      if (!sheet) return;
      const ordered = sortCellsByLayer(sheet.cells).filter(cell => cell.page && cell.occurrenceKey);
      const index = ordered.findIndex(cell => cell.occurrenceKey === occurrenceKey);
      if (index < 0) return;
      const next = direction === 'front' ? ordered.length - 1 : direction === 'back' ? 0 :
        Math.max(0, Math.min(ordered.length - 1, index + (direction === 'forward' ? 1 : -1)));
      if (next === index) return;
      const before = captureSnapshot(state);
      const [moved] = ordered.splice(index, 1); ordered.splice(next, 0, moved);
      const cellOverrides = { ...state.layout.cellOverrides };
      ordered.forEach((cell, zIndex) => { const key = cell.occurrenceKey!;
        cellOverrides[key] = { ...cellOverrides[key], pageId:cell.page!.id, zIndex };
      });
      set({ layout: { ...state.layout, cellOverrides } });
      pushUndo('تغییر ترتیب لایه‌ها', 'Reorder cell layers', before, captureSnapshot(get()));
    },

    rotatePages: (pageIds, deltaDeg) => {
      const state = get();
      const before = captureSnapshot(state);
      const idSet = new Set(pageIds);
      const displayed = new Map<string, PageRotation>();
      for (const sheet of computeImpositionSheets(state.pages, state.layout)) {
        for (const cell of sheet.cells) if (cell.page && idSet.has(cell.page.id) && !displayed.has(cell.page.id)) displayed.set(cell.page.id, cell.effectiveRotation);
      }
      set((state) => ({
        pages: state.pages.map((p) =>
          idSet.has(p.id)
            ? {
                ...p,
                rotation: ((((displayed.get(p.id) ?? p.rotation) + deltaDeg) % 360) as PageRotation),
                overrides: { ...p.overrides, manualRotation: true, autoPackBaseRotation: undefined },
              }
            : p
        ),
      }));
      pushUndo(
        `چرخش ${deltaDeg} درجه صفحات`,
        `Rotate pages ${deltaDeg}°`,
        before,
        captureSnapshot(get())
      );
    },

    rotateCell: (pageId, occurrenceKey, deltaDeg) => {
      const state = get();
      const page = state.pages.find((p) => p.id === pageId);
      if (!page || !occurrenceKey) return;
      const before = captureSnapshot(state);
      const existing = state.layout.cellOverrides?.[occurrenceKey] ?? { pageId };
      const currentDelta = existing.rotationDelta ?? 0;
      const nextDelta = (((currentDelta + deltaDeg) % 360 + 360) % 360) as PageRotation;
      const updated = { ...existing, pageId };
      if (nextDelta === 0) delete updated.rotationDelta;
      else updated.rotationDelta = nextDelta;
      set({
        layout: {
          ...state.layout,
          cellOverrides: {
            ...state.layout.cellOverrides,
            [occurrenceKey]: updated,
          },
        },
      });
      pushUndo(`چرخش ${deltaDeg} درجه سلول`, `Rotate cell ${deltaDeg}°`, before, captureSnapshot(get()));
    },

    duplicatePages: (pageIds) => {
      if (pageIds.length === 0) return;
      const before = captureSnapshot(get());
      const idSet = new Set(pageIds);
      const stamp = Date.now();
      set((state) => {
        const next: PageItem[] = [];
        for (const p of state.pages) {
          const resolvedBm = resolvePageBookmark(p, state.bookmarks);
          const basePage =
            resolvedBm && p.bookmarkId !== resolvedBm.id ? { ...p, bookmarkId: resolvedBm.id } : p;
          next.push(basePage);
          if (idSet.has(p.id)) {
            const rand = Math.random().toString(36).slice(2, 6);
            next.push({
              ...structuredClone(basePage),
              id: `${p.id}-dup-${stamp}-${rand}`,
              isHighlighted: false,
              ...(resolvedBm ? { bookmarkId: resolvedBm.id } : {}),
            });
          }
        }
        const nextBookmarks = syncBookmarksWithPages(next, state.bookmarks);
        return { pages: next, bookmarks: nextBookmarks };
      });
      pushUndo('تکثیر صفحه (Duplicate)', 'Duplicate page(s)', before, captureSnapshot(get()));
    },

    mergePagesAsImage: async (pageIds, direction, options) => {
      const state = get();
      if (state.isMergingPages) return null;

      const requestedIds = new Set(pageIds.filter(Boolean));
      const orderedSourcePages = state.pages.filter((p) => requestedIds.has(p.id));
      const isFa = state.settings.language === 'fa';
      if (orderedSourcePages.length < 2) {
        get().addToast({
          type: 'warning',
          title: isFa
            ? 'حداقل دو تصویر یا صفحه را انتخاب کنید'
            : 'Select at least 2 images or pages to merge',
        });
        return null;
      }

      const replaceOriginals = options?.replaceOriginals !== false;
      const crossAxisMode: MergeCrossAxisMode = options?.crossAxisMode ?? 'keep-size';
      const align: MergeAlignment = options?.align ?? 'center';
      const before = captureSnapshot(state);
      set({ isMergingPages: true });

      try {
        const effectsMode =
          state.effects.enabled && state.effects.scope === 'all'
            ? 'preserve-uniform-global'
            : 'bake-all';

        const { mergeEditedPagesToSingleImage } = await import('../engine/imageMerge');
        const merged = await mergeEditedPagesToSingleImage({
          pages: orderedSourcePages,
          allPages: state.pages,
          documents: state.documents,
          effects: state.effects,
          overlays: state.overlays,
          cropDrafts: state.cropDrafts,
          direction,
          crossAxisMode,
          align,
          effectsMode,
        });

        const latest = get();
        const mergedIdSet = new Set(orderedSourcePages.map((p) => p.id));
        const now = Date.now();
        const rand = Math.random().toString(36).slice(2, 6);
        const dirLabelFa = direction === 'horizontal' ? 'افقی' : 'عمودی';
        const dirLabelEn = direction === 'horizontal' ? 'Horizontal' : 'Vertical';
        const docName = isFa
          ? `تصویر-ادغام-${dirLabelFa}-${orderedSourcePages.length}.png`
          : `Merged-${dirLabelEn}-${orderedSourcePages.length}.png`;
        const newDocId = `doc-merged-${now}-${rand}`;
        const newPageId = `page-merged-${now}-${rand}`;

        const sourceDocs = orderedSourcePages
          .map((p) => latest.documents.find((d) => d.id === p.documentId))
          .filter((d): d is SourceDocument => Boolean(d));
        const sharedBatchId =
          sourceDocs.length > 0 &&
          sourceDocs[0].batchGroupId &&
          sourceDocs.every((d) => d.batchGroupId === sourceDocs[0].batchGroupId)
            ? sourceDocs[0].batchGroupId
            : undefined;
        const sharedBatchTitle = sharedBatchId ? sourceDocs[0].batchGroupTitle : undefined;

        const newDoc: SourceDocument = {
          id: newDocId,
          name: docName,
          filePath: '',
          fileSize: merged.pngBytes.byteLength,
          fileType: 'image',
          mimeType: 'image/png',
          pageCount: 1,
          createdAt: new Date().toISOString(),
          rawBytes: merged.pngBytes,
          ...(sharedBatchId
            ? { batchGroupId: sharedBatchId, batchGroupTitle: sharedBatchTitle }
            : {}),
        };

        const mergedPage: PageItem = {
          id: newPageId,
          documentId: newDocId,
          documentName: docName,
          sourcePageNumber: 1,
          widthMm: merged.widthMm,
          heightMm: merged.heightMm,
          rotation: 0,
          selectedForPrint: orderedSourcePages.some((p) => p.selectedForPrint),
          isHighlighted: true,
          isBlankPage: false,
          colorProfile: merged.colorProfile,
          inkCoveragePercent: merged.inkCoveragePercent,
          thumbnailDataUrl: merged.thumbnailDataUrl,
          overrides: { manualRotation: true },
        };

        // Insert merged page at the first selected position (when replacing originals)
        // or right after the last selected page (when keeping originals).
        const nextPages: PageItem[] = [];
        let inserted = false;
        let lastSelectedPos = -1;
        if (!replaceOriginals) {
          for (let i = 0; i < latest.pages.length; i++) {
            if (mergedIdSet.has(latest.pages[i].id)) lastSelectedPos = i;
          }
        }

        for (let i = 0; i < latest.pages.length; i++) {
          const p = latest.pages[i];
          if (replaceOriginals) {
            if (mergedIdSet.has(p.id)) {
              if (!inserted) {
                nextPages.push(mergedPage);
                inserted = true;
              }
              continue;
            }
            nextPages.push(p.isHighlighted ? { ...p, isHighlighted: false } : p);
          } else {
            nextPages.push(p.isHighlighted ? { ...p, isHighlighted: false } : p);
            if (i === lastSelectedPos && !inserted) {
              nextPages.push(mergedPage);
              inserted = true;
            }
          }
        }
        if (!inserted) {
          nextPages.push(mergedPage);
        }

        const mergedInsertIndex = Math.max(0, nextPages.findIndex((p) => p.id === newPageId));

        // Clean up orphaned documents, cell overrides, overlays, and bookmarks when originals are replaced
        const referencedDocIds = new Set<string>();
        nextPages.forEach((p) => {
          referencedDocIds.add(p.documentId);
          if (p.overrides?.perspectiveSource?.documentId) {
            referencedDocIds.add(p.overrides.perspectiveSource.documentId);
          }
        });

        const removedDocIds = new Set(
          latest.documents
            .filter((d) => !referencedDocIds.has(d.id))
            .map((d) => d.id)
        );
        const remainingDocs = latest.documents.filter((d) => !removedDocIds.has(d.id));
        removedDocIds.forEach((docId) => releaseCrispPreviewDocument(docId));

        const nextBookmarks: BookmarkItem[] = [];
        let insertedMergedBm = false;
        for (const bm of latest.bookmarks) {
          if (replaceOriginals) {
            const nextBmDocIds = bm.documentIds?.filter((id) => !removedDocIds.has(id));
            const nextBmPageIds = bm.pageIds?.filter((id) => !mergedIdSet.has(id));
            if (nextBmDocIds && nextBmDocIds.length > 0) {
              const targetPageId =
                bm.targetPageId && !mergedIdSet.has(bm.targetPageId)
                  ? bm.targetPageId
                  : nextBmPageIds?.[0] ?? newPageId;
              const pageIdx = Math.max(
                0,
                nextPages.findIndex((p) => p.id === targetPageId)
              );
              nextBookmarks.push({
                ...bm,
                documentId: nextBmDocIds.includes(bm.documentId) ? bm.documentId : nextBmDocIds[0],
                documentIds: nextBmDocIds,
                pageIds: nextBmPageIds && nextBmPageIds.length > 0 ? nextBmPageIds : undefined,
                targetPageId,
                pageIndex: pageIdx,
                itemCount: nextBmPageIds?.length ?? nextBmDocIds.length,
              });
              continue;
            }
            if (removedDocIds.has(bm.documentId) || mergedIdSet.has(bm.targetPageId)) {
              continue;
            }
          }
          const pageIdx = nextPages.findIndex((p) => p.id === bm.targetPageId);
          nextBookmarks.push({
            ...bm,
            pageIndex: pageIdx >= 0 ? pageIdx : bm.pageIndex,
          });
        }

        if (!insertedMergedBm) {
          nextBookmarks.push({
            id: `bm-${newDocId}`,
            title: docName.replace(/\.png$/i, ''),
            documentId: newDocId,
            targetPageId: newPageId,
            pageIndex: mergedInsertIndex,
            level: 0,
          });
          nextBookmarks.sort((a, b) => a.pageIndex - b.pageIndex);
        }

        const nextOverlays = replaceOriginals
          ? latest.overlays.flatMap((ov) => {
              if (ov.target !== 'page') return [ov];
              if (ov.targetScope === 'current' || ov.targetScope === 'selected') {
                const keptTargets = ov.targetPageIds.filter((id) => !mergedIdSet.has(id));
                const keptCoverage =
                  ov.kind === 'text' && ov.coveragePageIds
                    ? ov.coveragePageIds.filter((id) => !mergedIdSet.has(id))
                    : undefined;
                if (keptTargets.length === 0 && (!keptCoverage || keptCoverage.length === 0)) {
                  return [];
                }
                return [
                  {
                    ...ov,
                    targetPageIds: keptTargets,
                    ...(keptCoverage !== undefined ? { coveragePageIds: keptCoverage } : {}),
                  } as PageOverlay,
                ];
              }
              return [ov];
            })
          : latest.overlays;

        const nextCropDrafts = { ...latest.cropDrafts };
        const nextPerspDrafts = { ...latest.perspectiveDrafts };
        if (replaceOriginals) {
          for (const id of mergedIdSet) {
            delete nextCropDrafts[id];
            delete nextPerspDrafts[id];
          }
        }

        let nextEffects = latest.effects;
        if (latest.effects.enabled && latest.effects.scope === 'selected') {
          if (latest.effects.targetPageIds === undefined) {
            // Materialize previous non-merged highlighted targets as empty so the newly
            // highlighted merged image isn't double-filtered on screen.
            nextEffects = { ...latest.effects, targetPageIds: [] };
          } else if (replaceOriginals) {
            nextEffects = {
              ...latest.effects,
              targetPageIds: latest.effects.targetPageIds.filter((id) => !mergedIdSet.has(id)),
            };
          }
        }

        const nextLayout = replaceOriginals
          ? removeCellOverrides(latest.layout, mergedIdSet)
          : latest.layout;

        set({
          documents: [...remainingDocs, newDoc],
          pages: nextPages,
          bookmarks: nextBookmarks,
          overlays: nextOverlays,
          effects: nextEffects,
          layout: nextLayout,
          cropDrafts: nextCropDrafts,
          perspectiveDrafts: nextPerspDrafts,
          activePageId: newPageId,
          previewPageRequest: { pageId: newPageId },
          isMergingPages: false,
        });

        pushUndo(
          `ادغام ${dirLabelFa} ${orderedSourcePages.length} تصویر`,
          `Merge ${orderedSourcePages.length} images (${direction})`,
          before,
          captureSnapshot(get())
        );

        get().addToast({
          type: 'success',
          title: isFa
            ? `${orderedSourcePages.length} تصویر به‌صورت ${dirLabelFa} ادغام شدند`
            : `Merged ${orderedSourcePages.length} images ${direction}ly`,
        });

        return newPageId;
      } catch (err) {
        set({ isMergingPages: false });
        get().addToast({
          type: 'error',
          title: isFa ? 'خطا در ادغام تصاویر' : 'Failed to merge images',
          message: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    },

    makePagesArray: (pageIds, count) => {
      const safeCount = Math.max(2, Math.min(100, Math.floor(count)));
      const idSet = new Set(pageIds);
      if (!idSet.size) return;
      const before = captureSnapshot(get());
      const stamp = Date.now();
      set((state) => {
        const next: PageItem[] = [];
        for (const p of state.pages) {
          const resolvedBm = resolvePageBookmark(p, state.bookmarks);
          const basePage =
            resolvedBm && p.bookmarkId !== resolvedBm.id ? { ...p, bookmarkId: resolvedBm.id } : p;
          next.push(basePage);
          if (!idSet.has(p.id)) continue;
          for (let i = 1; i < safeCount; i++) {
            const rand = Math.random().toString(36).slice(2, 5);
            next.push({
              ...structuredClone(basePage),
              id: `${p.id}-arr-${i}-${stamp}-${rand}`,
              isHighlighted: false,
              ...(resolvedBm ? { bookmarkId: resolvedBm.id } : {}),
            });
          }
        }
        const nextBookmarks = syncBookmarksWithPages(next, state.bookmarks);
        return { pages: next, bookmarks: nextBookmarks };
      });
      pushUndo(
        `تکرار آرایه‌ای ${idSet.size} صفحه (${safeCount} نسخه)`,
        `Make an Array of ${idSet.size} page(s) (${safeCount} copies)`,
        before,
        captureSnapshot(get())
      );
    },

    makePageArray: (pageId, count) => {
      get().makePagesArray([pageId], count);
    },

    insertBlankPagesAfter: (pageIds) => {
      const blankThumb = buildCrispPageSvgDataUrl({
        title: 'Blank Page',
        subtitle: '',
        pageNumber: 1,
        totalPages: 1,
        widthMm: 210,
        heightMm: 297,
        colorProfile: 'blank',
        accentColor: '#94a3b8',
        lines: [],
      });
      const makeBlank = (
        refPage: PageItem | undefined,
        serial: number,
        bookmarkId?: string
      ): PageItem => ({
        id: `blank-${Date.now()}-${serial}-${Math.random().toString(36).slice(2, 6)}`,
        documentId: refPage?.documentId ?? 'blank-doc',
        documentName: refPage?.documentName ?? 'صفحات الحاقی',
        sourcePageNumber: 0,
        widthMm: refPage?.widthMm ?? 210,
        heightMm: refPage?.heightMm ?? 297,
        rotation: 0,
        selectedForPrint: true,
        isHighlighted: true,
        isBlankPage: true,
        colorProfile: 'blank',
        inkCoveragePercent: 0,
        thumbnailDataUrl: blankThumb,
        ...(bookmarkId ? { bookmarkId } : {}),
      });

      const before = captureSnapshot(get());
      set((state) => {
        const wanted = new Set(pageIds);
        // The Ribbon button passes no page at all: then the highlighted set — or, if nothing is
        // highlighted, the last page — is what "insert a blank page" has always meant here.
        const anchors = state.pages.filter((page) =>
          wanted.size ? wanted.has(page.id) : page.isHighlighted
        );
        const targets = anchors.length ? anchors : state.pages.slice(-1);
        if (!targets.length) return { pages: [makeBlank(undefined, 0)] };
        const afterIds = new Set(targets.map((page) => page.id));
        const next: PageItem[] = [];
        let serial = 0;
        for (const page of state.pages) {
          const resolvedBm = resolvePageBookmark(page, state.bookmarks);
          const basePage =
            resolvedBm && page.bookmarkId !== resolvedBm.id
              ? { ...page, bookmarkId: resolvedBm.id }
              : page;
          next.push(basePage);
          if (afterIds.has(page.id)) next.push(makeBlank(basePage, serial++, resolvedBm?.id ?? basePage.bookmarkId));
        }
        const nextBookmarks = syncBookmarksWithPages(next, state.bookmarks);
        return { pages: next, bookmarks: nextBookmarks };
      });

      pushUndo('درج صفحه خالی', 'Insert Blank Page', before, captureSnapshot(get()));
    },

    insertBlankPageAfter: (pageId) => {
      get().insertBlankPagesAfter(pageId ? [pageId] : []);
    },

    deletePages: (pageIds) => {
      if (pageIds.length === 0) return;
      const before = captureSnapshot(get());
      const idSet = new Set(pageIds);
      set((state) => {
        const remainingPages = state.pages.filter((p) => !idSet.has(p.id));
        const nextBookmarks = state.bookmarks.flatMap((bm) => {
          const members = remainingPages.filter((p) =>
            p.bookmarkId !== undefined
              ? p.bookmarkId === bm.id
              : bm.pageIds && bm.pageIds.length > 0
                ? bm.pageIds.includes(p.id)
                : bm.documentIds && bm.documentIds.length > 0
                  ? bm.documentIds.includes(p.documentId)
                  : p.documentId === bm.documentId
          );
          if (members.length === 0) {
            return (bm.pageIds?.some((id) => idSet.has(id)) || idSet.has(bm.targetPageId)) ? [] : [bm];
          }
          const memberDocIds = Array.from(new Set(members.map((m) => m.documentId)));
          const firstIdx = remainingPages.findIndex((p) => p.id === members[0].id);
          return [
            {
              ...bm,
              documentId: memberDocIds.includes(bm.documentId) ? bm.documentId : memberDocIds[0],
              documentIds: memberDocIds,
              pageIds: members.map((m) => m.id),
              targetPageId: members[0].id,
              pageIndex: Math.max(0, firstIdx),
              itemCount: members.length,
            },
          ];
        });
        return {
          pages: remainingPages,
          bookmarks: nextBookmarks,
          layout: removeCellOverrides(state.layout, idSet),
          ...(state.effects.targetPageIds !== undefined
            ? {
                effects: {
                  ...state.effects,
                  targetPageIds: state.effects.targetPageIds.filter((id) => !idSet.has(id)),
                },
              }
            : {}),
        };
      });
      pushUndo(
        `حذف ${pageIds.length} صفحه`,
        `Delete ${pageIds.length} page(s)`,
        before,
        captureSnapshot(get())
      );
    },

    removeDocuments: (docIds) => {
      const targetIds = new Set(docIds.filter(Boolean));
      if (targetIds.size === 0) return;
      const before = captureSnapshot(get());
      const orphanedDocIds: string[] = [];
      set((state) => {
        const removedPageIds = new Set(
          state.pages.filter((p) => targetIds.has(p.documentId)).map((p) => p.id)
        );
        const remainingPages = state.pages.filter((p) => !targetIds.has(p.documentId));
        const referencedDocs = new Set<string>();
        remainingPages.forEach((p) => {
          referencedDocs.add(p.documentId);
          if (p.overrides?.perspectiveSource?.documentId) {
            referencedDocs.add(p.overrides.perspectiveSource.documentId);
          }
        });
        for (const p of state.pages) {
          if (removedPageIds.has(p.id) && p.overrides?.perspectiveSource?.documentId) {
            const origId = p.overrides.perspectiveSource.documentId;
            if (!referencedDocs.has(origId)) {
              targetIds.add(origId);
              orphanedDocIds.push(origId);
            }
          }
        }
        return {
          documents: state.documents.filter((d) => !targetIds.has(d.id)),
          pages: remainingPages,
          layout: removeCellOverrides(state.layout, removedPageIds),
          bookmarks: state.bookmarks.flatMap((bm) => {
            const members = remainingPages.filter((p) =>
              p.bookmarkId !== undefined
                ? p.bookmarkId === bm.id
                : bm.pageIds && bm.pageIds.length > 0
                  ? bm.pageIds.includes(p.id)
                  : bm.documentIds && bm.documentIds.length > 0
                    ? bm.documentIds.includes(p.documentId)
                    : p.documentId === bm.documentId
            );
            if (members.length > 0) {
              const memberDocIds = Array.from(new Set(members.map((m) => m.documentId)));
              const firstIdx = remainingPages.findIndex((p) => p.id === members[0].id);
              const nextTargetPage =
                bm.targetPageId && !removedPageIds.has(bm.targetPageId) && members.some((m) => m.id === bm.targetPageId)
                  ? bm.targetPageId
                  : members[0].id;
              return [
                {
                  ...bm,
                  documentId: memberDocIds.includes(bm.documentId) ? bm.documentId : memberDocIds[0],
                  documentIds: memberDocIds,
                  pageIds: members.map((m) => m.id),
                  targetPageId: nextTargetPage,
                  pageIndex: Math.max(0, firstIdx),
                  itemCount: members.length,
                },
              ];
            }
            if (
              targetIds.has(bm.documentId) ||
              (bm.documentIds && bm.documentIds.some((id) => targetIds.has(id))) ||
              (bm.pageIds && bm.pageIds.some((id) => removedPageIds.has(id)))
            ) {
              return [];
            }
            return [bm];
          }),
          ...(state.effects.targetPageIds !== undefined
            ? {
                effects: {
                  ...state.effects,
                  targetPageIds: state.effects.targetPageIds.filter((id) => !removedPageIds.has(id)),
                },
              }
            : {}),
        };
      });
      for (const id of targetIds) {
        releaseCrispPreviewDocument(id);
      }
      for (const id of orphanedDocIds) {
        releaseCrispPreviewDocument(id);
      }
      pushUndo(
        targetIds.size > 1 ? `حذف ${targetIds.size} فایل از پروژه` : 'حذف فایل از پروژه',
        targetIds.size > 1 ? `Remove ${targetIds.size} documents` : 'Remove document',
        before,
        captureSnapshot(get())
      );
    },

    removeDocument: (docId) => {
      get().removeDocuments([docId]);
    },

    toggleDocumentCollapse: (docId) => {
      set((state) => {
        const target = state.documents.find((d) => d.id === docId);
        if (!target) return state;
        const nextCollapsed = !target.collapsed;
        const groupId = target.batchGroupId;
        return {
          documents: state.documents.map((d) =>
            groupId ? (d.batchGroupId === groupId ? { ...d, collapsed: nextCollapsed } : d) : d.id === docId ? { ...d, collapsed: nextCollapsed } : d
          ),
        };
      });
    },

    togglePagesInvertOverride: (pageIds) => {
      const state = get();
      const idSet = new Set(pageIds);
      const targets = state.pages.filter((page) => idSet.has(page.id));
      if (!targets.length) return;
      const before = captureSnapshot(state);
      // One gesture over a set never leaves a mix behind: the value is cleared when every target already
      // shows an inversion and turned on for all of them otherwise. The question is asked about the
      // *effective* inversion — what the operator actually sees — because a page that inherits the flag from
      // the document switch is inverted just as much as one that carries it itself, and reading only the
      // override made the first press of this button a silent no-op on those pages.
      const nextValue = !targets.every((page) => effectiveInvert(page, state.effects));
      set({ pages: state.pages.map((page) => {
        if (!idSet.has(page.id)) return page;
        // …and the second press is the way back to exactly what the page was doing before, not a second
        // inversion: an override that only repeats what this page already inherits is dropped rather than
        // written, so a page that had none ends with none and the document switch keeps its authority.
        let overrides: PageItem['overrides'] = nextValue === inheritedInvert(page, state.effects)
          ? { ...page.overrides, invert: undefined }
          : { ...page.overrides, invert: nextValue };
        // An object whose every key is unset is not "an override", it is noise in the project file, so the
        // page ends up exactly as it started: no `overrides` at all.
        if (!Object.values(overrides).some(value => value !== undefined)) overrides = undefined;
        return { ...page, overrides };
      }) });
      pushUndo(
        nextValue ? `معکوس رنگ ${targets.length} صفحه` : `لغو معکوس رنگ ${targets.length} صفحه`,
        nextValue ? `Invert ${targets.length} page(s)` : `Clear invert on ${targets.length} page(s)`,
        before,
        captureSnapshot(get())
      );
    },

    togglePageInvertOverride: (pageId) => {
      get().togglePagesInvertOverride([pageId]);
    },

    splitEveryNPages: (everyN) => {
      const safeN = Math.max(1, Math.floor(everyN));
      const before = captureSnapshot(get());
      set((state) => {
        const newDocs: SourceDocument[] = [];
        const newPages: PageItem[] = [];
        const newBookmarks: BookmarkItem[] = [];

        let chunkIdx = 1;
        for (let i = 0; i < state.pages.length; i += safeN) {
          const slice = state.pages.slice(i, i + safeN);
          const docId = `split-doc-${Date.now()}-${chunkIdx}`;
          const docName = `بخش-${chunkIdx}-از-تفکیک (${slice.length} صفحه).pdf`;
          newDocs.push({
            id: docId,
            name: docName,
            filePath: docName,
            fileSize: slice.length * 145_000,
            fileType: 'pdf',
            mimeType: 'application/pdf',
            pageCount: slice.length,
            createdAt: new Date().toISOString(),
          });

          slice.forEach((p, idx) => {
            const updatedPage: PageItem = {
              ...p,
              documentId: docId,
              documentName: docName,
              sourcePageNumber: idx + 1,
            };
            newPages.push(updatedPage);
            if (idx === 0) {
              newBookmarks.push({
                id: `bm-${docId}`,
                title: docName.replace(/\.pdf$/i, ''),
                documentId: docId,
                targetPageId: updatedPage.id,
                pageIndex: newPages.length - 1,
                level: 0,
              });
            }
          });
          chunkIdx++;
        }

        return {
          documents: newDocs,
          pages: newPages,
          bookmarks: newBookmarks,
        };
      });
      pushUndo(
        `تفکیک سند هر ${safeN} صفحه`,
        `Split document every ${safeN} pages`,
        before,
        captureSnapshot(get())
      );
    },

    updateLayout: (patch, recordUndo = true) => {
      const before = captureSnapshot(get());
      let duplexToPersist: DuplexMode | undefined;
      let profileToSync: PrinterProfileSettings | undefined;
      const paperOrOrientChanged =
        patch.paperSize !== undefined ||
        patch.customWidthMm !== undefined ||
        patch.customHeightMm !== undefined ||
        patch.orientation !== undefined;
      set((state) => {
        // While booklet or poster imposition is active, editing its controls keeps the operator on the
        // current sheet; PreviewWorkspace clamps the index if the sheet count shrinks.
        const preserveModePreview = !!(
          state.layout.booklet?.enabled ||
          patch.booklet?.enabled ||
          state.layout.poster?.enabled ||
          patch.poster?.enabled
        );
        const activePrinter = state.printers.find((p) => p.name === state.selectedPrinterName);
        const minMargins = resolvePrinterMinMargins(state.printerMargins, activePrinter);
        const nextPatch = patch.marginsMm
          ? { ...patch, marginsMm: clampMarginsToMin(patch.marginsMm, minMargins) }
          : patch;
        const clearCustomCells =
          nextPatch.customCells === undefined &&
          Boolean(state.layout.customCells?.length) &&
          (paperOrOrientChanged ||
            nextPatch.rows !== undefined ||
            nextPatch.cols !== undefined ||
            nextPatch.booklet?.enabled ||
            nextPatch.poster?.enabled ||
            nextPatch.placementMode === 'sequential');
        const mergedLayout: LayoutSettings = {
          ...state.layout,
          ...nextPatch,
          ...(clearCustomCells ? { customCells: undefined } : {}),
          ...(nextPatch.marginsMm && !nextPatch.marginMode ? { marginMode: 'custom' as const } : {}),
        };
        if (patch.poster?.enabled === true && mergedLayout.booklet?.enabled) {
          mergedLayout.booklet = { ...mergedLayout.booklet, enabled: false };
        } else if (patch.booklet?.enabled === true && mergedLayout.poster?.enabled) {
          mergedLayout.poster = { ...mergedLayout.poster, enabled: false };
        }
        const bookletDuplexChanged =
          patch.booklet?.duplexMode !== undefined &&
          patch.booklet.duplexMode !== state.layout.booklet?.duplexMode;
        const bookletJustEnabledFromSimplex =
          patch.booklet?.enabled === true &&
          !state.layout.booklet?.enabled &&
          state.layout.duplexMode === 'none';
        const posterJustEnabled =
          patch.poster?.enabled === true &&
          !state.layout.poster?.enabled &&
          mergedLayout.duplexMode !== 'none';
        const unifiedDuplex: DuplexMode | undefined =
          patch.duplexMode !== undefined
            ? patch.duplexMode
            : bookletDuplexChanged
              ? patch.booklet!.duplexMode
              : bookletJustEnabledFromSimplex
                ? (mergedLayout.booklet?.duplexMode ?? 'short-edge')
                : posterJustEnabled
                  ? 'none'
                  : undefined;

        const synced = unifiedDuplex !== undefined
          ? syncDuplexOnLayoutAndPrinters(mergedLayout, state.printers, unifiedDuplex)
          : { layout: mergedLayout, printers: state.printers };

        if (unifiedDuplex !== undefined && unifiedDuplex !== state.layout.duplexMode) {
          duplexToPersist = unifiedDuplex;
        }

        let nextPrinters = synced.printers;
        if (paperOrOrientChanged && state.selectedPrinterName) {
          const nextLayout = synced.layout;
          const stdDims = nextLayout.paperSize !== 'Custom' ? STANDARD_PAPER_SIZES[nextLayout.paperSize] : null;
          const matchedPaperOpt =
            activePrinter?.capabilities.paperOptions?.find(
              (o) =>
                (activePrinter.activeProfile.paperName &&
                  nextLayout.paperSize === activePrinter.activeProfile.paperSize &&
                  o.name.toLowerCase() === activePrinter.activeProfile.paperName.toLowerCase()) ||
                o.id === nextLayout.paperSize
            ) ?? null;
          const nextWidthMm =
            nextLayout.paperSize === 'Custom'
              ? nextLayout.customWidthMm
              : matchedPaperOpt
                ? Math.min(matchedPaperOpt.widthMm, matchedPaperOpt.heightMm)
                : stdDims?.widthMm ?? nextLayout.customWidthMm;
          const nextHeightMm =
            nextLayout.paperSize === 'Custom'
              ? nextLayout.customHeightMm
              : matchedPaperOpt
                ? Math.max(matchedPaperOpt.widthMm, matchedPaperOpt.heightMm)
                : stdDims?.heightMm ?? nextLayout.customHeightMm;
          const nextPaperName =
            nextLayout.paperSize === 'Custom'
              ? (activePrinter?.activeProfile.paperSize === 'Custom' &&
                 activePrinter.activeProfile.paperName &&
                 Math.abs((activePrinter.activeProfile.paperWidthMm ?? 0) - nextWidthMm) <= 2.2 &&
                 Math.abs((activePrinter.activeProfile.paperHeightMm ?? 0) - nextHeightMm) <= 2.2
                  ? activePrinter.activeProfile.paperName
                  : 'Custom')
              : matchedPaperOpt?.name ?? nextLayout.paperSize;

          nextPrinters = nextPrinters.map((p) => {
            if (p.name !== state.selectedPrinterName) return p;
            const ap = p.activeProfile;
            if (
              ap.paperSize === nextLayout.paperSize &&
              ap.paperName === nextPaperName &&
              ap.orientation === nextLayout.orientation &&
              ap.paperWidthMm === nextWidthMm &&
              ap.paperHeightMm === nextHeightMm
            ) {
              return p;
            }
            profileToSync = {
              ...ap,
              paperSize: nextLayout.paperSize,
              paperName: nextPaperName,
              paperWidthMm: nextWidthMm,
              paperHeightMm: nextHeightMm,
              orientation: nextLayout.orientation,
              duplexMode: nextLayout.duplexMode,
            };
            return { ...p, activeProfile: profileToSync };
          });
        }

        const posterModeActivated =
          patch.poster?.enabled === true && !state.layout.poster?.enabled;
        const posterModeDeactivated =
          patch.poster?.enabled === false && Boolean(state.layout.poster?.enabled);
        const posterGeometryChanged =
          Boolean(synced.layout.poster?.enabled && !synced.layout.booklet?.enabled) &&
          (posterModeActivated ||
            patch.poster?.sizingMode !== undefined ||
            patch.poster?.targetPaperSize !== undefined ||
            patch.poster?.targetWidthMm !== undefined ||
            patch.poster?.targetHeightMm !== undefined ||
            patch.poster?.targetOrientation !== undefined ||
            patch.poster?.rows !== undefined ||
            patch.poster?.cols !== undefined ||
            patch.poster?.scalePercent !== undefined ||
            paperOrOrientChanged);

        return {
          layout: synced.layout,
          ...(nextPatch.marginsMm && synced.layout.marginMode !== 'printer'
            ? { lastCustomMarginsMm: synced.layout.marginsMm }
            : {}),
          ...(nextPrinters !== state.printers ? { printers: nextPrinters } : {}),
          ...(preserveModePreview ? {} : { activeSheetIndex: 0 }),
          ...(posterModeActivated
            ? { posterPreviewMode: 'master' as const, activePosterTileIndex: 0 }
            : {}),
          ...(posterGeometryChanged || posterModeDeactivated
            ? { fitPageNonce: state.fitPageNonce + 1 }
            : {}),
        };
      });
      if (profileToSync) {
        const syncTarget = profileToSync;
        const expectedSeq = profileSyncSeq.get(syncTarget.printerName) ?? 0;
        queueMicrotask(() => {
          if ((profileSyncSeq.get(syncTarget.printerName) ?? 0) === expectedSeq) {
            void ipcBridge.updatePrinterProfile(syncTarget.printerName, syncTarget).catch(() => {});
          }
        });
      }
      if (duplexToPersist !== undefined) {
        persistDuplexAcrossPrinters(get().printers, duplexToPersist, profileToSync?.printerName);
      }
      if (recordUndo) {
        pushUndo(
          'تغییر چیدمان صفحه (Layout)',
          'Update Page Layout',
          before,
          captureSnapshot(get())
        );
      }
      if (paperOrOrientChanged && get().settings.autoSelectPrinterByPaperAndColor) {
        get().autoSelectBestPrinter();
      }
    },

    setNUpMatrix: (rows, cols, placementMode) => {
      const before = captureSnapshot(get());
      set((state) => ({
        layout: {
          ...state.layout,
          rows: Math.max(1, Math.min(100, rows)),
          cols: Math.max(1, Math.min(100, cols)),
          placementMode: placementMode ?? state.layout.placementMode,
          customCells: undefined,
        },
        activeSheetIndex: 0,
      }));
      pushUndo(
        `تغییر چیدمان به ${rows}×${cols} (${rows * cols}-Up)`,
        `Set ${rows}×${cols} (${rows * cols}-Up) layout`,
        before,
        captureSnapshot(get())
      );
    },

    autoPackPageOnSheet: (request) => {
      const state = get();
      const lang = state.settings.language;
      const resolvedMode: AutoPackMode =
        request.mode ?? (request.onlySelectedPage ? 'repeat-single' : 'repeat-single');

      const activePrinter = state.printers.find((p) => p.name === state.selectedPrinterName);
      const minMargins = resolvePrinterMinMargins(state.printerMargins, activePrinter);
      const reqMargin = Math.max(0, Number.isFinite(request.outerMarginMm) ? request.outerMarginMm : 0);
      const baseMarginsMm: MarginsMm = {
        top: Math.max(minMargins?.top ?? 0, reqMargin),
        right: Math.max(minMargins?.right ?? 0, reqMargin),
        bottom: Math.max(minMargins?.bottom ?? 0, reqMargin),
        left: Math.max(minMargins?.left ?? 0, reqMargin),
      };

      const layoutForSheet: LayoutSettings = state.layout.booklet?.enabled
        ? { ...state.layout, booklet: { ...state.layout.booklet, enabled: false } }
        : state.layout;
      const sheetDims = getSheetDimensionsMm(layoutForSheet);

      if (resolvedMode === 'multi-mixed') {
        const requestedIds = request.targetPageIds?.length
          ? new Set(request.targetPageIds)
          : null;
        const selectedPages = requestedIds
          ? state.pages.filter((p) => requestedIds.has(p.id))
          : state.pages.filter((p) => p.selectedForPrint);
        const packTargets =
          selectedPages.length > 0 ? selectedPages : state.pages;

        if (packTargets.length === 0) {
          state.addToast({
            type: 'warning',
            title: lang === 'fa' ? 'ابتدا چند تصویر یا صفحه وارد کنید' : 'Import images or pages first',
          });
          return null;
        }

        const multiPlan = computeMultiImageAutoPackPlan({
          sheetWidthMm: sheetDims.widthMm,
          sheetHeightMm: sheetDims.heightMm,
          baseMarginsMm,
          items: packTargets.map((p) => {
            const baseRot: PageRotation = p.overrides?.autoPackBaseRotation ?? p.rotation;
            const dims = getPageDisplayDimensionsMm({ ...p, rotation: baseRot });
            return {
              id: p.id,
              widthMm: dims.widthMm,
              heightMm: dims.heightMm,
            };
          }),
          horizontalGapMm: request.horizontalGapMm,
          verticalGapMm: request.verticalGapMm,
          allowRotateForMax: request.allowRotateForMax,
          centerOnSheet: request.centerOnSheet,
          maximizeSpacing: request.maximizeSpacing,
        });

        if (!multiPlan.fits || multiPlan.slots.length === 0) {
          state.addToast({
            type: 'warning',
            title:
              lang === 'fa'
                ? 'امکان چیدمان تصاویر با ابعاد فعلی در شیت وجود ندارد'
                : 'Cannot fit the images within printable sheet dimensions',
          });
          return null;
        }

        const before = captureSnapshot(state);
        const targetIdSet = new Set(packTargets.map((p) => p.id));

        set((curr) => ({
          pages: curr.pages.map((page) => {
            const inBatch = targetIdSet.has(page.id);
            const baseRot: PageRotation = page.overrides?.autoPackBaseRotation ?? page.rotation;
            if (!inBatch) {
              return page.selectedForPrint ? { ...page, selectedForPrint: false } : page;
            }
            return {
              ...page,
              rotation: baseRot,
              selectedForPrint: true,
              overrides: {
                ...page.overrides,
                autoPackBaseRotation: baseRot,
                transform: undefined,
              },
            };
          }),
          layout: {
            ...curr.layout,
            booklet: curr.layout.booklet
              ? { ...curr.layout.booklet, enabled: false }
              : curr.layout.booklet,
            rows: 1,
            cols: 1,
            placementMode: 'sequential',
            scaleMode: 'fit',
            uniqueScale: false,
            autoRotateToFit: false,
            marginMode: 'custom',
            marginsMm: multiPlan.marginsMm,
            horizontalGutterMm: multiPlan.horizontalGutterMm,
            verticalGutterMm: multiPlan.verticalGutterMm,
            customCells: multiPlan.slots,
            cellOverrides: undefined,
            ...(request.addCutLines !== undefined ? { showCropMarks: request.addCutLines } : {}),
          },
          lastCustomMarginsMm: multiPlan.marginsMm,
          activePageId: packTargets[0].id,
          activeSheetIndex: 0,
        }));

        pushUndo(
          `چیدمان هوشمند ${multiPlan.totalItems} تصویر در ${multiPlan.totalSheets} برگ`,
          `Auto-pack ${multiPlan.totalItems} mixed images on ${multiPlan.totalSheets} sheet(s)`,
          before,
          captureSnapshot(get())
        );

        get().addToast({
          type: 'success',
          title:
            lang === 'fa'
              ? `${multiPlan.totalItems} تصویر مختلف در ${multiPlan.totalSheets} برگ با بیشینه فضا چیده شد`
              : `Packed ${multiPlan.totalItems} different images across ${multiPlan.totalSheets} sheet(s)`,
        });

        const avgW =
          multiPlan.slots.reduce((s, slot) => s + slot.widthMm, 0) / multiPlan.slots.length;
        const avgH =
          multiPlan.slots.reduce((s, slot) => s + slot.heightMm, 0) / multiPlan.slots.length;
        return {
          fits: true,
          rows: 1,
          cols: multiPlan.slots.length,
          totalPerSheet: multiPlan.slots.length,
          rotated90: multiPlan.rotatedCount > 0,
          isHybrid: true,
          slots: multiPlan.slots,
          cellWidthMm: Math.round(avgW * 100) / 100,
          cellHeightMm: Math.round(avgH * 100) / 100,
          horizontalGutterMm: multiPlan.horizontalGutterMm,
          verticalGutterMm: multiPlan.verticalGutterMm,
          marginsMm: multiPlan.marginsMm,
          utilizationPercent: multiPlan.utilizationPercent,
        };
      }

      if (resolvedMode === 'multi-uniform') {
        const requestedIds = request.targetPageIds?.length
          ? new Set(request.targetPageIds)
          : null;
        const selectedPages = requestedIds
          ? state.pages.filter((p) => requestedIds.has(p.id))
          : state.pages.filter((p) => p.selectedForPrint);
        const packTargets =
          selectedPages.length > 0 ? selectedPages : state.pages;

        if (packTargets.length === 0) {
          state.addToast({
            type: 'warning',
            title: lang === 'fa' ? 'ابتدا چند تصویر یا صفحه وارد کنید' : 'Import images or pages first',
          });
          return null;
        }

        const plan = computeAutoPackPlan({
          sheetWidthMm: sheetDims.widthMm,
          sheetHeightMm: sheetDims.heightMm,
          baseMarginsMm,
          itemWidthMm: request.widthMm,
          itemHeightMm: request.heightMm,
          horizontalGapMm: request.horizontalGapMm,
          verticalGapMm: request.verticalGapMm,
          allowRotateForMax: request.allowRotateForMax,
          allowMixedOrientation: request.allowMixedOrientation,
          centerOnSheet: request.centerOnSheet,
          maximizeSpacing: request.maximizeSpacing,
        });

        if (!plan.fits) {
          state.addToast({
            type: 'warning',
            title:
              lang === 'fa'
                ? 'ابعاد انتخاب‌شده از فضای قابل چاپ شیت بزرگ‌تر است'
                : 'Selected item dimensions exceed the printable sheet area',
          });
          return plan;
        }

        const before = captureSnapshot(state);
        const targetIdSet = new Set(packTargets.map((p) => p.id));
        const customSlots: CustomCellSlot[] | undefined =
          plan.isHybrid && plan.slots?.length
            ? plan.slots
            : plan.rotated90
              ? Array.from({ length: plan.rows * plan.cols }, (_, idx) => {
                  const r = Math.floor(idx / plan.cols);
                  const c = idx % plan.cols;
                  return {
                    cellIndex: idx,
                    row: r,
                    col: c,
                    xMm: Math.round(c * (plan.cellWidthMm + plan.horizontalGutterMm) * 100) / 100,
                    yMm: Math.round(r * (plan.cellHeightMm + plan.verticalGutterMm) * 100) / 100,
                    widthMm: plan.cellWidthMm,
                    heightMm: plan.cellHeightMm,
                    rotated90: true,
                  };
                })
              : undefined;

        const sheetCount = Math.max(1, Math.ceil(packTargets.length / Math.max(1, plan.totalPerSheet)));

        set((curr) => ({
          pages: curr.pages.map((page) => {
            const inBatch = targetIdSet.has(page.id);
            const baseRot: PageRotation = page.overrides?.autoPackBaseRotation ?? page.rotation;
            if (!inBatch) {
              return page.selectedForPrint ? { ...page, selectedForPrint: false } : page;
            }
            return {
              ...page,
              rotation: baseRot,
              selectedForPrint: true,
              overrides: {
                ...page.overrides,
                autoPackBaseRotation: baseRot,
                transform: undefined,
              },
            };
          }),
          layout: {
            ...curr.layout,
            booklet: curr.layout.booklet
              ? { ...curr.layout.booklet, enabled: false }
              : curr.layout.booklet,
            rows: plan.rows,
            cols: plan.cols,
            placementMode: 'sequential',
            scaleMode: request.lockAspect ? 'fit' : 'fill',
            uniqueScale: false,
            autoRotateToFit: false,
            marginMode: 'custom',
            marginsMm: plan.marginsMm,
            horizontalGutterMm: plan.horizontalGutterMm,
            verticalGutterMm: plan.verticalGutterMm,
            customCells: customSlots,
            cellOverrides: undefined,
            ...(request.addCutLines !== undefined ? { showCropMarks: request.addCutLines } : {}),
          },
          lastCustomMarginsMm: plan.marginsMm,
          activePageId: packTargets[0].id,
          activeSheetIndex: 0,
        }));

        pushUndo(
          `چیدمان ${packTargets.length} تصویر با ابعاد یکسان (${plan.totalPerSheet} در برگ)`,
          `Auto-pack ${packTargets.length} images (${plan.totalPerSheet}/sheet)`,
          before,
          captureSnapshot(get())
        );

        get().addToast({
          type: 'success',
          title:
            lang === 'fa'
              ? `${packTargets.length} تصویر مختلف در ${sheetCount} برگ (${plan.totalPerSheet} تا در هر برگ) چیده شد`
              : `Packed ${packTargets.length} images across ${sheetCount} sheet(s) (${plan.totalPerSheet}/sheet)`,
        });

        return plan;
      }

      const targetPage =
        (request.pageId ? state.pages.find((p) => p.id === request.pageId) : undefined) ??
        (state.activePageId ? state.pages.find((p) => p.id === state.activePageId) : undefined) ??
        state.pages.find((p) => p.isHighlighted) ??
        state.pages.find((p) => p.selectedForPrint) ??
        state.pages[0];

      if (!targetPage) {
        state.addToast({
          type: 'warning',
          title: lang === 'fa' ? 'ابتدا یک تصویر یا صفحه وارد کنید' : 'Import an image or page first',
        });
        return null;
      }

      const plan = computeAutoPackPlan({
        sheetWidthMm: sheetDims.widthMm,
        sheetHeightMm: sheetDims.heightMm,
        baseMarginsMm,
        itemWidthMm: request.widthMm,
        itemHeightMm: request.heightMm,
        horizontalGapMm: request.horizontalGapMm,
        verticalGapMm: request.verticalGapMm,
        allowRotateForMax: request.allowRotateForMax,
        allowMixedOrientation: request.allowMixedOrientation,
        centerOnSheet: request.centerOnSheet,
        maximizeSpacing: request.maximizeSpacing,
      });

      if (!plan.fits) {
        state.addToast({
          type: 'warning',
          title:
            lang === 'fa'
              ? 'ابعاد انتخاب‌شده از فضای قابل چاپ شیت بزرگ‌تر است'
              : 'Selected item dimensions exceed the printable sheet area',
        });
        return plan;
      }

      const before = captureSnapshot(state);
      const baseRot: PageRotation = targetPage.overrides?.autoPackBaseRotation ?? targetPage.rotation;
      const shouldRotateTarget = !plan.isHybrid && plan.rotated90;
      const nextRotation: PageRotation = shouldRotateTarget
        ? (((baseRot + 90) % 360) as PageRotation)
        : baseRot;
      const customSlots = plan.isHybrid && plan.slots?.length ? plan.slots : undefined;

      set((curr) => ({
        pages: curr.pages.map((page) => {
          const isTarget = page.id === targetPage.id;
          const nextSelected = request.onlySelectedPage
            ? isTarget
            : isTarget
              ? true
              : page.selectedForPrint;
          if (!isTarget) {
            return nextSelected !== page.selectedForPrint
              ? { ...page, selectedForPrint: nextSelected }
              : page;
          }
          const nextOverrides: PageItem['overrides'] = {
            ...page.overrides,
            manualRotation: shouldRotateTarget ? true : page.overrides?.manualRotation,
            autoPackBaseRotation: baseRot,
            transform: undefined,
          };
          return {
            ...page,
            rotation: nextRotation,
            selectedForPrint: nextSelected,
            overrides: nextOverrides,
          };
        }),
        layout: {
          ...curr.layout,
          booklet: curr.layout.booklet
            ? { ...curr.layout.booklet, enabled: false }
            : curr.layout.booklet,
          rows: plan.rows,
          cols: plan.cols,
          placementMode: 'step-and-repeat',
          scaleMode: request.lockAspect ? 'fit' : 'fill',
          uniqueScale: true,
          autoRotateToFit: false,
          marginMode: 'custom',
          marginsMm: plan.marginsMm,
          horizontalGutterMm: plan.horizontalGutterMm,
          verticalGutterMm: plan.verticalGutterMm,
          customCells: customSlots,
          cellOverrides: undefined,
          ...(request.addCutLines !== undefined ? { showCropMarks: request.addCutLines } : {}),
        },
        lastCustomMarginsMm: plan.marginsMm,
        activePageId: targetPage.id,
        activeSheetIndex: 0,
      }));

      pushUndo(
        plan.isHybrid
          ? `چیدمان بیشینه مختلط (${plan.totalPerSheet} عدد در برگ)`
          : `چیدمان بیشینه ${plan.rows}×${plan.cols} (${plan.totalPerSheet} عدد در برگ)`,
        plan.isHybrid
          ? `Auto-pack mixed (${plan.totalPerSheet} per sheet)`
          : `Auto-pack ${plan.rows}×${plan.cols} (${plan.totalPerSheet} per sheet)`,
        before,
        captureSnapshot(get())
      );

      get().addToast({
        type: 'success',
        title: plan.isHybrid
          ? lang === 'fa'
            ? `${plan.totalPerSheet} نسخه (چیدمان بهینه ترکیبی ۰°+۹۰°) روی برگ چیده شد`
            : `Packed ${plan.totalPerSheet} copies (optimal mixed 0°+90° layout) per sheet`
          : lang === 'fa'
            ? `${plan.totalPerSheet} نسخه (${plan.cols}×${plan.rows}) با اندازه ${plan.cellWidthMm}×${plan.cellHeightMm}mm روی برگ چیده شد`
            : `Packed ${plan.totalPerSheet} copies (${plan.cols}×${plan.rows}) at ${plan.cellWidthMm}×${plan.cellHeightMm} mm per sheet`,
      });

      return plan;
    },

    addRulerGuide: (guide) => {
      const state = get();
      if (!guide.id || !['x','y'].includes(guide.axis) || !Number.isFinite(guide.positionMm) || guide.positionMm < 0 ||
        (state.layout.rulerGuides ?? []).some(item => item.id === guide.id)) return;
      const before = captureSnapshot(state);
      set({layout:{...state.layout, rulerGuides:[...(state.layout.rulerGuides ?? []), guide]}});
      pushUndo('افزودن خط راهنما', 'Add ruler guide', before, captureSnapshot(get()));
    },
    moveRulerGuide: (id, positionMm) => {
      const state = get(); const guides = state.layout.rulerGuides ?? [];
      const original = guides.find(item => item.id === id);
      if (!original || original.locked || !Number.isFinite(positionMm) || positionMm < 0 || original.positionMm === positionMm) return;
      const before = captureSnapshot(state);
      set({layout:{...state.layout,rulerGuides:guides.map(item => item.id === id ? {...item,positionMm} : item)}});
      pushUndo('جابجایی خط راهنما', 'Move ruler guide', before, captureSnapshot(get()));
    },
    updateRulerGuide: (id, patch) => {
      const state = get(); const guides = state.layout.rulerGuides ?? [];
      const original = guides.find(item => item.id === id);
      if (!original) return;
      const nextGuide = { ...original, ...patch };
      if (nextGuide.locked === original.locked && nextGuide.color === original.color && nextGuide.positionMm === original.positionMm) return;
      if (!Number.isFinite(nextGuide.positionMm) || nextGuide.positionMm < 0) return;
      const before = captureSnapshot(state);
      set({layout:{...state.layout,rulerGuides:guides.map(item => item.id === id ? nextGuide : item)}});
      pushUndo('تنظیم خط راهنما', 'Update ruler guide', before, captureSnapshot(get()));
    },
    removeRulerGuide: (id) => {
      const state = get(); const guides = state.layout.rulerGuides ?? [];
      if (!guides.some(item => item.id === id)) return;
      const before = captureSnapshot(state);
      set({layout:{...state.layout,rulerGuides:guides.filter(item => item.id !== id)}});
      pushUndo('حذف خط راهنما', 'Remove ruler guide', before, captureSnapshot(get()));
    },

    commitLayoutGuides: (patch) => {
      const before = captureSnapshot(get());
      set(state => {
        const activePrinter = state.printers.find((p) => p.name === state.selectedPrinterName);
        const minMargins = resolvePrinterMinMargins(state.printerMargins, activePrinter);
        const nextPatch = patch.marginsMm
          ? { ...patch, marginsMm: clampMarginsToMin(patch.marginsMm, minMargins) }
          : patch;
        const marginsChanged =
          !!nextPatch.marginsMm &&
          Object.keys(nextPatch.marginsMm).some(
            (key) =>
              nextPatch.marginsMm![key as keyof MarginsMm] !==
              state.layout.marginsMm[key as keyof MarginsMm]
          );
        return {
          layout: {
            ...state.layout,
            ...nextPatch,
            ...(marginsChanged ? { marginMode: 'custom' as const } : {}),
          },
          ...(marginsChanged && nextPatch.marginsMm
            ? { lastCustomMarginsMm: nextPatch.marginsMm }
            : {}),
        };
      });
      pushUndo('تغییر حاشیه و فاصله‌ها', 'Adjust margins and gutters', before, captureSnapshot(get()));
    },

    updateMargins: (patch) => {
      const before = captureSnapshot(get());
      set((state) => {
        const activePrinter = state.printers.find((p) => p.name === state.selectedPrinterName);
        const minMargins = resolvePrinterMinMargins(state.printerMargins, activePrinter);
        const nextMargins = clampMarginsToMin(
          {
            ...state.layout.marginsMm,
            ...patch,
          },
          minMargins
        );
        return {
          layout: {
            ...state.layout,
            marginMode: 'custom',
            marginsMm: nextMargins,
          },
          lastCustomMarginsMm: nextMargins,
        };
      });
      pushUndo('تغییر حاشیه‌ها', 'Update margins', before, captureSnapshot(get()));
    },

    applyMarginPreset: (presetId) => {
      if (presetId === 'hardware') {
        get().resetMarginsToPrinter();
        return;
      }
      const state = get();
      const before = captureSnapshot(state);
      const activePrinter = state.printers.find((p) => p.name === state.selectedPrinterName);
      const minMargins = resolvePrinterMinMargins(state.printerMargins, activePrinter);
      const rawMargins =
        presetId === 'last-custom'
          ? state.lastCustomMarginsMm ?? DEFAULT_LAST_CUSTOM_MARGINS_MM
          : BUILTIN_MARGIN_PRESETS_MM[presetId].marginsMm;
      const nextMargins = clampMarginsToMin(rawMargins, minMargins);
      set({
        layout: {
          ...state.layout,
          marginMode: 'custom',
          marginsMm: nextMargins,
        },
      });
      const label =
        presetId === 'last-custom'
          ? { fa: 'اعمال آخرین تنظیمات دلخواه حاشیه', en: 'Apply Last Custom Margins' }
          : {
              fa: `اعمال پریست حاشیه ${BUILTIN_MARGIN_PRESETS_MM[presetId].titleFa}`,
              en: `Apply ${BUILTIN_MARGIN_PRESETS_MM[presetId].titleEn} Margins`,
            };
      pushUndo(label.fa, label.en, before, captureSnapshot(get()));
    },

    refreshPrinterMargins: () => refreshPrinterMargins(),

    resetMarginsToPrinter: () => {
      const state = get();
      if (state.printerMargins.status !== 'available') return;
      const before = captureSnapshot(state);
      const activePrinter = state.printers.find((p) => p.name === state.selectedPrinterName);
      const pm = resolvePrinterMinMargins(state.printerMargins, activePrinter) ?? state.printerMargins.marginsMm;
      set({
        layout: {
          ...state.layout,
          marginMode: 'printer',
          marginsMm: { ...pm },
        },
      });
      pushUndo('بازنشانی حاشیه چاپگر', 'Reset printer margins', before, captureSnapshot(get()));
    },

    updateEffects: (patch, recordUndo = false) => {
      const before = captureSnapshot(get());
      set((state) => {
        const nextScope = patch.scope ?? state.effects.scope;
        let targetPageIds = state.effects.targetPageIds;
        if (nextScope === 'all') {
          targetPageIds = undefined;
        } else if (patch.targetPageIds !== undefined) {
          targetPageIds = [...patch.targetPageIds];
        } else if (patch.scope === 'selected' || state.effects.targetPageIds === undefined) {
          targetPageIds = state.pages.filter((p) => p.isHighlighted).map((p) => p.id);
        }
        const nextShadow =
          patch.shadowBalance !== undefined
            ? normalizeShadowBalance({
                ...(state.effects.shadowBalance ?? DEFAULT_SHADOW_BALANCE),
                ...patch.shadowBalance,
              })
            : state.effects.shadowBalance ?? { ...DEFAULT_SHADOW_BALANCE };
        const nextEditScope: PageEditScope =
          patch.scope === 'all'
            ? 'all'
            : patch.scope === 'selected' && state.editScope === 'all'
              ? 'selected'
              : state.editScope;
        return {
          ...(nextEditScope !== state.editScope ? { editScope: nextEditScope } : {}),
          effects: {
            ...state.effects,
            ...patch,
            shadowBalance: nextShadow,
            targetPageIds,
            enabled: patch.enabled !== undefined ? patch.enabled : true,
          },
        };
      });
      if (recordUndo) {
        pushUndo('تغییر افکت‌های تصویر', 'Update visual effects', before, captureSnapshot(get()));
      }
    },

    applyEffectsToPages: (pageIds, patch, recordUndo = false) => {
      const idSet = new Set(pageIds);
      if (idSet.size === 0) return;
      const before = captureSnapshot(get());
      set((state) => ({
        pages: state.pages.map((p) => {
          if (!idSet.has(p.id)) return p;
          const nextOverrides: NonNullable<PageItem['overrides']> = { ...(p.overrides ?? {}) };
          for (const [key, val] of Object.entries(patch)) {
            if (key === 'shadowBalance') {
              if (val === undefined) delete nextOverrides.shadowBalance;
              else {
                nextOverrides.shadowBalance = normalizeShadowBalance({
                  ...(state.effects.shadowBalance ?? DEFAULT_SHADOW_BALANCE),
                  ...(nextOverrides.shadowBalance ?? {}),
                  ...(val as Partial<ShadowBalanceSettings>),
                });
              }
            } else if (val === undefined) {
              delete (nextOverrides as Record<string, unknown>)[key];
            } else {
              (nextOverrides as Record<string, unknown>)[key] = val;
            }
          }
          const hasAny = Object.keys(nextOverrides).length > 0;
          return { ...p, overrides: hasAny ? nextOverrides : undefined };
        }),
      }));
      if (recordUndo) {
        pushUndo('تغییر افکت‌های صفحه انتخاب‌شده', 'Update selected page effects', before, captureSnapshot(get()));
      }
    },

    applyEffectsToCell: (pageId, occurrenceKey, patch, recordUndo = false) => {
      if (!occurrenceKey) return;
      const before = captureSnapshot(get());
      set((state) => {
        const existing = state.layout.cellOverrides?.[occurrenceKey] ?? { pageId };
        const prevEffects = existing.effects ?? {};
        const nextEffects: CellEffectsOverride = { ...prevEffects };
        for (const [key, val] of Object.entries(patch)) {
          if (key === 'shadowBalance') {
            if (val === undefined) delete nextEffects.shadowBalance;
            else {
              nextEffects.shadowBalance = normalizeShadowBalance({
                ...(state.effects.shadowBalance ?? DEFAULT_SHADOW_BALANCE),
                ...(prevEffects.shadowBalance ?? {}),
                ...(val as Partial<ShadowBalanceSettings>),
              });
            }
          } else if (val === undefined) {
            delete (nextEffects as Record<string, unknown>)[key];
          } else {
            (nextEffects as Record<string, unknown>)[key] = val;
          }
        }
        const updated = { ...existing, pageId };
        if (Object.keys(nextEffects).length > 0) updated.effects = nextEffects;
        else delete updated.effects;
        return {
          layout: {
            ...state.layout,
            cellOverrides: {
              ...state.layout.cellOverrides,
              [occurrenceKey]: updated,
            },
          },
        };
      });
      if (recordUndo) {
        pushUndo('تغییر افکت سلول', 'Update cell effects', before, captureSnapshot(get()));
      }
    },

    resetPageAndCellEffects: (scopeMode, pageIds, occurrenceKey) => {
      const before = captureSnapshot(get());
      const clearEffectFields = (ov: PageItem['overrides']): PageItem['overrides'] => {
        if (!ov) return undefined;
        const copy = { ...ov };
        delete copy.invert;
        delete copy.grayscale;
        delete copy.threshold;
        delete copy.thresholdValue;
        delete copy.blackText;
        delete copy.brightness;
        delete copy.contrast;
        delete copy.gamma;
        delete copy.sharpness;
        delete copy.shadowBalance;
        return Object.keys(copy).length > 0 ? copy : undefined;
      };
      if (scopeMode === 'cell' && occurrenceKey) {
        set((state) => {
          const existing = state.layout.cellOverrides?.[occurrenceKey];
          if (!existing) return state;
          const { effects: _effects, ...rest } = existing;
          return {
            layout: {
              ...state.layout,
              cellOverrides: {
                ...state.layout.cellOverrides,
                [occurrenceKey]: rest,
              },
            },
          };
        });
        pushUndo('بازنشانی افکت سلول', 'Reset cell effects', before, captureSnapshot(get()));
        return;
      }
      if (scopeMode === 'selected') {
        const targets = new Set(pageIds ?? get().pages.filter((p) => p.isHighlighted).map((p) => p.id));
        if (targets.size === 0) return;
        set((state) => ({
          pages: state.pages.map((p) => (targets.has(p.id) ? { ...p, overrides: clearEffectFields(p.overrides) } : p)),
        }));
        pushUndo('بازنشانی افکت صفحات انتخاب‌شده', 'Reset selected page effects', before, captureSnapshot(get()));
        return;
      }
      get().resetEffects();
    },

    updateShadowBalance: (patch, recordUndo = false) => {
      const before = captureSnapshot(get());
      set((state) => {
        const nextShadow = normalizeShadowBalance({
          ...(state.effects.shadowBalance ?? DEFAULT_SHADOW_BALANCE),
          ...patch,
        });
        const targetPageIds =
          state.effects.scope === 'selected' && state.effects.targetPageIds === undefined
            ? state.pages.filter((p) => p.isHighlighted).map((p) => p.id)
            : state.effects.targetPageIds;
        return {
          effects: {
            ...state.effects,
            enabled: true,
            targetPageIds,
            shadowBalance: nextShadow,
          },
        };
      });
      if (recordUndo) {
        pushUndo(
          'تنظیم تعادل نور و حذف سایه',
          'Update shadow & lighting balance',
          before,
          captureSnapshot(get())
        );
      }
    },

    setPageShadowBalance: (pageId, patch, recordUndo = false) => {
      const before = captureSnapshot(get());
      set((state) => ({
        pages: state.pages.map((p) => {
          if (p.id !== pageId) return p;
          const nextOverrides = p.overrides ? { ...p.overrides } : {};
          if (patch === null) {
            delete nextOverrides.shadowBalance;
          } else {
            nextOverrides.shadowBalance = normalizeShadowBalance({
              ...(state.effects.shadowBalance ?? DEFAULT_SHADOW_BALANCE),
              ...(nextOverrides.shadowBalance ?? {}),
              ...patch,
            });
          }
          const hasAnyOverride = Object.keys(nextOverrides).length > 0;
          return {
            ...p,
            overrides: hasAnyOverride ? nextOverrides : undefined,
          };
        }),
      }));
      if (recordUndo) {
        pushUndo(
          patch === null ? 'حذف تنظیم اختصاصی سایه صفحه' : 'تنظیم اختصاصی تعادل نور صفحه',
          patch === null ? 'Clear per-page shadow balance' : 'Set per-page shadow balance',
          before,
          captureSnapshot(get())
        );
      }
    },

    autoBalanceShadowLighting: async (options) => {
      const state = get();
      const isFa = state.settings.language === 'fa';
      const targetPage =
        (options?.pageId ? state.pages.find((p) => p.id === options.pageId) : undefined) ??
        state.pages.find((p) => p.id === state.activePageId) ??
        state.pages.find((p) => p.isHighlighted) ??
        state.pages[0];

      let recommended = normalizeShadowBalance({
        ...DEFAULT_SHADOW_BALANCE,
        enabled: true,
        auto: true,
      });

      if (targetPage && !targetPage.isBlankPage) {
        try {
          const doc = state.documents.find((d) => d.id === targetPage.documentId);
          let bytes: Uint8Array | null = null;
          let mimeType = 'image/png';
          if (doc?.fileType === 'image' && doc.rawBytes && doc.rawBytes.length > 0) {
            bytes = doc.rawBytes;
            mimeType = doc.mimeType || 'image/png';
          } else if (targetPage.thumbnailDataUrl) {
            if (targetPage.thumbnailDataUrl.startsWith('data:')) {
              const comma = targetPage.thumbnailDataUrl.indexOf(',');
              if (comma > 0) {
                const header = targetPage.thumbnailDataUrl.slice(5, comma);
                mimeType = header.split(';')[0] || 'image/png';
                const b64 = targetPage.thumbnailDataUrl.slice(comma + 1);
                const bin = atob(b64);
                const buf = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
                bytes = buf;
              }
            } else if (typeof fetch === 'function') {
              const resp = await fetch(targetPage.thumbnailDataUrl);
              const ab = await resp.arrayBuffer();
              bytes = new Uint8Array(ab);
              mimeType = resp.headers.get('content-type') || 'image/png';
            }
          }
          if (bytes && bytes.length > 0) {
            const { decodeImageBytesToRgba } = await import('../engine/scanBoundaryDetector');
            const decoded = await decodeImageBytesToRgba(bytes, mimeType);
            const analysis = analyzePageIllumination(
              decoded.rgba,
              decoded.width,
              decoded.height
            );
            recommended = analysis.recommended;
          }
        } catch {
          // Graceful fallback to smart auto defaults if page pixels cannot be decoded here
        }
      }

      const before = captureSnapshot(get());
      if (options?.occurrenceKey && targetPage) {
        const occKey = options.occurrenceKey;
        set((s) => {
          const existing = s.layout.cellOverrides?.[occKey] ?? { pageId: targetPage.id };
          return {
            layout: {
              ...s.layout,
              cellOverrides: {
                ...s.layout.cellOverrides,
                [occKey]: {
                  ...existing,
                  pageId: targetPage.id,
                  effects: {
                    ...(existing.effects ?? {}),
                    shadowBalance: recommended,
                  },
                },
              },
            },
          };
        });
      } else {
        const applyPerPage = Boolean(
          options?.perPage || (targetPage && targetPage.overrides?.shadowBalance !== undefined)
        );

        if (applyPerPage && targetPage) {
          set((s) => ({
            pages: s.pages.map((p) =>
              p.id === targetPage.id
                ? {
                    ...p,
                    overrides: {
                      ...(p.overrides ?? {}),
                      shadowBalance: recommended,
                    },
                  }
                : p
            ),
          }));
        } else {
          set((s) => ({
            effects: {
              ...s.effects,
              enabled: true,
              targetPageIds:
                s.effects.scope === 'selected' && s.effects.targetPageIds === undefined
                  ? s.pages.filter((p) => p.isHighlighted).map((p) => p.id)
                  : s.effects.targetPageIds,
              shadowBalance: recommended,
            },
          }));
        }
      }

      pushUndo(
        'تعادل خودکار نور و حذف سایه',
        'Auto shadow & lighting balance',
        before,
        captureSnapshot(get())
      );

      get().addToast({
        type: 'success',
        title: isFa
          ? 'تعادل خودکار نور و حذف سایه اعمال شد'
          : 'Auto shadow & lighting balance applied',
        message: isFa
          ? `قدرت ${recommended.strength}% · سفیدی کاغذ ${recommended.whitePoint}% — می‌توانید با اسلایدرها تنظیم را ویرایش کنید.`
          : `Strength ${recommended.strength}% · White point ${recommended.whitePoint}% — fine-tune anytime with sliders.`,
      });
    },

    toggleGlobalInvert: () => {
      const before = captureSnapshot(get());
      const nextInvert = !get().effects.invert;
      set((state) => ({
        effects: {
          ...state.effects,
          enabled: true,
          invert: nextInvert,
          ...(state.effects.scope === 'selected' && state.effects.targetPageIds === undefined
            ? { targetPageIds: state.pages.filter((p) => p.isHighlighted).map((p) => p.id) }
            : {}),
        },
      }));
      pushUndo(
        nextInvert ? 'فعال‌سازی معکوس رنگ (Invert)' : 'غیرفعال‌سازی معکوس رنگ (Invert)',
        nextInvert ? 'Enable Invert Colors' : 'Disable Invert Colors',
        before,
        captureSnapshot(get())
      );
      // This button is a pure flip, so pressing it again always returns the document to the state it was in
      // a moment ago. The one thing that can hide that from the operator is a page carrying its own override:
      // such a page answers to its own button, never to this one, and without this sentence the switch looks
      // stuck at exactly the moment it is working.
      const shadowed = get().pages.filter(page => page.overrides?.invert !== undefined).length;
      get().addToast({
        type: 'info',
        title:
          get().settings.language === 'fa'
            ? nextInvert
              ? 'حالت معکوس رنگ (Invert) برای پیش‌نمایش، چاپ و خروجی PDF فعال شد'
              : 'حالت معکوس رنگ (Invert) غیرفعال شد'
            : nextInvert
              ? 'Invert Colors enabled for Preview, Print & Vector PDF Export'
              : 'Invert Colors disabled',
        ...(shadowed ? { message: get().settings.language === 'fa'
          ? `${shadowed} صفحه معکوس رنگ اختصاصی دارند؛ این دکمه آن‌ها را عوض نمی‌کند — روی همان صفحه راست‌کلیک کنید.`
          : `${shadowed} page(s) carry their own invert override, so this switch cannot change them — use the page's own right-click menu.` } : {}),
      });
    },

    resetEffects: () => {
      const before = captureSnapshot(get());
      set((state) => ({
        effects: {
          ...DEFAULT_EFFECTS,
          shadowBalance: { ...DEFAULT_SHADOW_BALANCE },
        },
        pages: state.pages.map((p) => ({ ...p, overrides: undefined })),
        layout: {
          ...state.layout,
          cellOverrides: state.layout.cellOverrides
            ? Object.fromEntries(
                Object.entries(state.layout.cellOverrides).map(([k, v]) => {
                  const { effects: _e, ...rest } = v;
                  return [k, rest];
                })
              )
            : undefined,
        },
      }));
      pushUndo('بازنشانی افکت‌ها', 'Reset all effects', before, captureSnapshot(get()));
    },

    updateWatermark: (patch) => {
      set((state) => ({
        watermark: { ...state.watermark, ...patch },
      }));
    },

    updatePageNumbering: (patch) => {
      const turningOn = patch.enabled === true && !get().pageNumbering.enabled;
      set((state) => ({
        pageNumbering: { ...state.pageNumbering, ...patch },
      }));
      if (turningOn && get().overlays.some(item => item.kind === 'numbering' && item.enabled)) {
        get().addToast({
          type: 'warning',
          title: get().settings.language === 'fa'
            ? 'شماره‌گذاری قدیمی و شماره قابل ویرایش هم‌زمان روشن‌اند؛ برای جلوگیری از شماره تکراری یکی را خاموش یا از «تبدیل» استفاده کنید.'
            : 'Legacy numbering and an editable page number are both active; disable one or use Convert to avoid duplicated numbers.',
        });
      }
    },

    addOverlay: (overlay) => {
      const state = get();
      if (state.overlays.some((item) => item.id === overlay.id)) return;
      const before = captureSnapshot(state);
      set({ overlays: [...state.overlays, overlay], selectedOverlayId: overlay.id, selectedOverlayIds: [overlay.id] });
      pushUndo('افزودن لایه', 'Add overlay', before, captureSnapshot(get()));
    },
    updateOverlay: (id, patch) => {
      const state = get();
      const item = state.overlays.find((overlay) => overlay.id === id);
      if (!item) return;
      const before = captureSnapshot(state);
      set({
        overlays: state.overlays.map((overlay) =>
          overlay.id === id ? ({ ...overlay, ...patch, id: item.id, kind: item.kind } as PageOverlay) : overlay
        ),
      });
      pushUndo('ویرایش لایه', 'Edit overlay', before, captureSnapshot(get()));
    },
    updateOverlaysBatch: (updates, labelFa = 'ویرایش گروهی لایه‌ها', labelEn = 'Batch edit overlays') => {
      if (!updates.length) return;
      const state = get();
      const patchById = new Map(updates.map((u) => [u.id, u.patch]));
      if (!state.overlays.some((o) => patchById.has(o.id))) return;
      const before = captureSnapshot(state);
      set({
        overlays: state.overlays.map((overlay) => {
          const patch = patchById.get(overlay.id);
          return patch ? ({ ...overlay, ...patch, id: overlay.id, kind: overlay.kind } as PageOverlay) : overlay;
        }),
      });
      pushUndo(labelFa, labelEn, before, captureSnapshot(get()));
    },
    removeOverlay: (id) => {
      if (get().textEdit?.overlayId === id) get().finishTextEdit();
      const state = get();
      if (!state.overlays.some((item) => item.id === id)) return;
      const before = captureSnapshot(state);
      const nextIds = state.selectedOverlayIds.filter((itemId) => itemId !== id);
      const nextPrimary = state.selectedOverlayId === id ? (nextIds[0] ?? null) : state.selectedOverlayId;
      // A marquee waiting for `Delete` on a layer that is gone must not commit onto nothing (or worse, onto a
      // new layer that happens to take the id later).
      set({
        overlays: state.overlays.filter((item) => item.id !== id),
        selectedOverlayId: nextPrimary,
        selectedOverlayIds: nextIds,
        ...(state.erasePending?.overlayId === id ? { erasePending: null } : {}),
      });
      pushUndo('حذف لایه', 'Remove overlay', before, captureSnapshot(get()));
    },
    removeOverlays: (ids) => {
      const idSet = new Set(ids);
      if (idSet.size === 0) return;
      if (get().textEdit && idSet.has(get().textEdit!.overlayId)) get().finishTextEdit();
      const state = get();
      if (!state.overlays.some((item) => idSet.has(item.id))) return;
      const before = captureSnapshot(state);
      const remaining = state.overlays.filter((item) => !idSet.has(item.id));
      const nextIds = state.selectedOverlayIds.filter((itemId) => !idSet.has(itemId));
      const nextPrimary =
        state.selectedOverlayId && !idSet.has(state.selectedOverlayId)
          ? state.selectedOverlayId
          : (nextIds[0] ?? null);
      set({
        overlays: remaining,
        selectedOverlayId: nextPrimary,
        selectedOverlayIds: nextIds,
        ...(state.erasePending && idSet.has(state.erasePending.overlayId) ? { erasePending: null } : {}),
      });
      pushUndo('حذف لایه‌های انتخاب‌شده', 'Delete selected overlays', before, captureSnapshot(get()));
    },
    selectOverlay: (id, options) => {
      if (get().textEdit && get().textEdit?.overlayId !== id) get().finishTextEdit();
      const state = get();
      if (!id) {
        set({ selectedOverlayId: null, selectedOverlayIds: [] });
        return;
      }
      const overlay = state.overlays.find((item) => item.id === id);
      if (!overlay) return;
      const cohort =
        !options?.ignoreGroup && overlay.groupId
          ? state.overlays.filter((item) => item.groupId === overlay.groupId).map((item) => item.id)
          : [overlay.id];
      const existingValid = state.selectedOverlayIds.filter((x) => state.overlays.some((o) => o.id === x));
      let nextIds: string[];
      let nextPrimary: string | null = overlay.id;
      if (options?.additive) {
        const alreadyIn = existingValid.includes(overlay.id);
        if (alreadyIn) {
          const cohortSet = new Set(cohort);
          nextIds = existingValid.filter((x) => !cohortSet.has(x));
          nextPrimary = nextIds[nextIds.length - 1] ?? null;
        } else {
          nextIds = Array.from(new Set([...existingValid, ...cohort]));
        }
      } else if (options?.keepMultiIfSelected && existingValid.includes(overlay.id)) {
        nextIds = Array.from(new Set([...existingValid, ...cohort]));
      } else {
        nextIds = cohort;
      }
      const primaryOverlay = nextPrimary ? state.overlays.find((item) => item.id === nextPrimary) : undefined;
      set({
        selectedOverlayId: nextPrimary,
        selectedOverlayIds: nextIds,
        ...(primaryOverlay &&
        (primaryOverlay.kind === 'text' ||
          primaryOverlay.kind === 'numbering' ||
          primaryOverlay.kind === 'image' ||
          primaryOverlay.kind === 'shape')
          ? { activeInspectorTool: primaryOverlay.kind, inspectorCollapsed: false }
          : {}),
      });
    },
    setSelectedOverlayIds: (ids) => {
      if (get().textEdit) get().finishTextEdit();
      const state = get();
      const validSet = new Set(state.overlays.map((o) => o.id));
      const deduped = Array.from(new Set(ids.filter((id) => validSet.has(id))));
      const nextPrimary = deduped.includes(state.selectedOverlayId ?? '')
        ? state.selectedOverlayId
        : (deduped[0] ?? null);
      const primaryOverlay = nextPrimary ? state.overlays.find((item) => item.id === nextPrimary) : undefined;
      set({
        selectedOverlayIds: deduped,
        selectedOverlayId: nextPrimary,
        ...(primaryOverlay &&
        (primaryOverlay.kind === 'text' ||
          primaryOverlay.kind === 'numbering' ||
          primaryOverlay.kind === 'image' ||
          primaryOverlay.kind === 'shape')
          ? { activeInspectorTool: primaryOverlay.kind, inspectorCollapsed: false }
          : {}),
      });
    },
    groupOverlays: (ids) => {
      const state = get();
      const candidateIds = Array.from(
        new Set(
          (ids && ids.length > 0 ? ids : state.selectedOverlayIds).filter((id) =>
            state.overlays.some((o) => o.id === id)
          )
        )
      );
      if (candidateIds.length < 2) return null;
      const before = captureSnapshot(state);
      const newGroupId = `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const candidateSet = new Set(candidateIds);
      const nextOverlays = state.overlays.map((overlay) =>
        candidateSet.has(overlay.id) ? ({ ...overlay, groupId: newGroupId } as PageOverlay) : overlay
      );
      const nextPrimary = candidateSet.has(state.selectedOverlayId ?? '')
        ? state.selectedOverlayId
        : candidateIds[0];
      set({
        overlays: nextOverlays,
        selectedOverlayIds: candidateIds,
        selectedOverlayId: nextPrimary,
      });
      pushUndo('گروه‌بندی اشکال و لایه‌ها', 'Group selected objects', before, captureSnapshot(get()));
      return newGroupId;
    },
    ungroupOverlays: (idsOrGroupId) => {
      const state = get();
      const targetOverlayIds = new Set<string>();
      const targetGroupIds = new Set<string>();
      if (typeof idsOrGroupId === 'string') {
        targetGroupIds.add(idsOrGroupId);
      } else {
        const seedIds =
          idsOrGroupId && idsOrGroupId.length > 0
            ? idsOrGroupId
            : state.selectedOverlayIds.length > 0
              ? state.selectedOverlayIds
              : state.selectedOverlayId
                ? [state.selectedOverlayId]
                : [];
        for (const id of seedIds) {
          targetOverlayIds.add(id);
          const item = state.overlays.find((o) => o.id === id);
          if (item?.groupId) targetGroupIds.add(item.groupId);
        }
      }
      const affected = state.overlays.filter(
        (o) => o.groupId && (targetGroupIds.has(o.groupId) || targetOverlayIds.has(o.id))
      );
      if (affected.length === 0) return;
      const before = captureSnapshot(state);
      const affectedIds = new Set(affected.map((o) => o.id));
      const nextOverlays = state.overlays.map((overlay) => {
        if (!affectedIds.has(overlay.id)) return overlay;
        const { groupId: _removed, ...rest } = overlay as PageOverlay & { groupId?: string };
        return rest as PageOverlay;
      });
      set({ overlays: nextOverlays });
      pushUndo('لغو گروه اشکال و لایه‌ها', 'Ungroup selected objects', before, captureSnapshot(get()));
    },
    alignOverlays: (direction, ids) => {
      const state = get();
      const wantedIds =
        ids && ids.length > 0
          ? ids
          : state.selectedOverlayIds.length > 0
            ? state.selectedOverlayIds
            : state.selectedOverlayId
              ? [state.selectedOverlayId]
              : [];
      const uniqueIdSet = new Set(wantedIds);
      const targets = state.overlays.filter((o) => uniqueIdSet.has(o.id));
      if (targets.length < 2) return;
      const sheets = computeImpositionSheets(state.pages, state.layout);
      const activeSheet = sheets[Math.min(state.activeSheetIndex, Math.max(0, sheets.length - 1))];
      const updates = resolveMultiOverlayAlignUpdates(activeSheet, targets, direction);
      if (updates.length === 0) return;
      get().updateOverlaysBatch(updates, 'تراز کردن اشکال انتخاب‌شده', 'Align selected shapes');
    },
    toggleMirrorPrint: () => {
      const state = get();
      const before = captureSnapshot(state);
      const nextMirror = !state.layout.mirrorPrint;
      set({
        layout: {
          ...state.layout,
          mirrorPrint: nextMirror,
        },
      });
      pushUndo(
        nextMirror ? 'فعال‌سازی چاپ معکوس آینه‌ای (Mirror)' : 'غیرفعال‌سازی چاپ معکوس آینه‌ای',
        nextMirror ? 'Enable Mirror Print' : 'Disable Mirror Print',
        before,
        captureSnapshot(get())
      );
    },
    addImageOverlayFiles: async (files, sheet, point) => {
      if(get().textEdit)get().finishTextEdit();
      const state0=get();
      const images=files.filter(file=>isImageFile(file)||/\.(psd|heic|heif)$/i.test(file.name||''));
      if(!images.length)return 0;
      const side=sheet??computeImpositionSheets(state0.pages,state0.layout)[Math.min(state0.activeSheetIndex,Math.max(0,computeImpositionSheets(state0.pages,state0.layout).length-1))];
      if(!side)return 0;
      // Without an explicit drop point (ribbon button, clipboard) the picture lands in the middle of the current page.
      const fallbackCell=state0.pages.length ? side.cells.find(c=>c.page?.id===state0.activePageId)??side.cells.find(c=>c.page?.isHighlighted)??side.cells.find(c=>c.page) : undefined;
      const target=point??(fallbackCell ? {xMm:fallbackCell.contentXMm+fallbackCell.contentWidthMm/2,yMm:fallbackCell.contentYMm+fallbackCell.contentHeightMm/2}
        : {xMm:side.widthMm/2,yMm:side.heightMm/2});
      // On a grid — anything but one cell per side — a picture dropped anywhere goes across the whole output
      // sheet. Echoing it into every cell is still available (`sheetFill: 'each-cell'`), but it has to be the
      // operator's choice: a logo dropped on one ticket used to appear on all of them with no way to say no.
      const grid=side.cells.filter(c=>c.page).length>1;
      const created:PageOverlayImage[]=[];
      for(const file of images){
        const src=await readFileAsDataUrl(file);
        const natural=await measureImage(src);
        const placement=(grid?null:imageDropPlacement(side,target,natural))??sheetImagePlacement(side,natural);
        if(!placement)continue;
        created.push(imageOverlayFromPlacement(newImageId(),src,(file.name?.replace(/\.[^.]+$/,''))||'تصویر',natural,placement));
      }
      if(!created.length)return 0;
      const state=get();
      const before=captureSnapshot(state);
      const first=created[0];
      set({overlays:[...state.overlays,...created],selectedOverlayId:first.id,selectedOverlayIds:created.map(c=>c.id),activeInspectorTool:'image',inspectorCollapsed:false,
        ...(first.target==='page'&&first.targetPageIds[0]?{activePageId:first.targetPageIds[0]}:{})});
      pushUndo(created.length>1?`افزودن ${created.length} تصویر`:'افزودن تصویر روی صفحه',
        created.length>1?`Add ${created.length} pictures to the page`:'Add picture to page',before,captureSnapshot(get()));
      get().addToast({type:'success',title:state.settings.language==='fa'
        ?`${created.length} تصویر روی صفحه قرار گرفت؛ با کشیدن جابه‌جا و با دستگیره‌ها تغییر اندازه می‌دهد.`
        :`${created.length} picture(s) placed on the page. Drag to move, handles to resize.`});
      return created.length;
    },
    setEraseTool: (tool) => {
      if (tool !== 'off') {
        const prev = get().canvasTool;
        if (prev === 'crop') get().commitCropDrafts();
        else if (prev === 'perspective-crop') {
          const pages = get().pages;
          const hasModified = Object.entries(get().perspectiveDrafts).some(([id, d]) => {
            const p = pages.find((item) => item.id === id);
            return !isPerspectiveDraftSameAsSource(p, d);
          });
          if (hasModified) void get().applyPerspectiveCrop();
          else set({ perspectiveDrafts: {} });
        }
      }
      // Leaving the eraser also hands the pointer back: a half-finished gesture must not survive a mode flip.
      set({
        eraseTool: tool,
        textEdit: null,
        erasePending: null,
        ...(tool !== 'off' ? { canvasTool: 'move' as const, activeInspectorTool: 'eraser' as const, inspectorCollapsed: false } : {}),
      });
    },
    setEraseColor: (color) => {
      set({ eraseColor: sanitizeEraseColor(color ?? undefined) ?? null });
    },
    setErasePending: (pending) => set({ erasePending: pending }),
    spendEraseKey: (key) => {
      const pending = get().erasePending;
      if (!pending) return false;
      if (key === 'Escape') {
        set({ erasePending: null });
        return true;
      }
      if (key === 'Delete' || key === 'Backspace') {
        get().commitErasePending();
        return true;
      }
      return false;
    },
    commitErasePending: () => {
      const state = get();
      const pending = state.erasePending;
      if (!pending) return;
      const target = state.overlays.find(o => o.id === pending.overlayId);
      set({ erasePending: null });
      if (!target || target.kind !== 'image') return;
      get().setOverlayErase(pending.overlayId, commitEraseShape(target.erase, pending.shape));
    },
    setEraseBrushMm: (diameterMm) => {
      if (!Number.isFinite(diameterMm)) return;
      set({ eraseBrushMm: Math.max(0.2, Math.min(500, Math.abs(diameterMm))) });
    },
    setPageErase: (pageId, shapes) => {
      const state = get();
      const target = state.pages.find(page => page.id === pageId);
      if (!target) return;
      const clean = sanitizeEraseShapes(shapes);
      if (JSON.stringify(target.erase ?? []) === JSON.stringify(clean)) return;
      const before = captureSnapshot(state);
      set({ pages: state.pages.map(page => page.id === pageId ? { ...page, erase: clean.length ? clean : undefined } : page) });
      pushUndo(clean.length ? 'پاک کردن بخشی از صفحه' : 'بازگرداندن صفحه',
        clean.length ? 'Erase part of page' : 'Restore page', before, captureSnapshot(get()));
    },
    setOverlayErase: (overlayId, shapes) => {
      const state=get();
      const target=state.overlays.find(o=>o.id===overlayId);
      if(!target||target.kind!=='image')return;
      const clean=sanitizeEraseShapes(shapes);
      // A gesture that changes nothing must not cost the operator an undo step or a dirty document, which is
      // why the comparison is on the sanitised lists rather than on object identity.
      if(clean.length===(target.erase?.length??0) && JSON.stringify(target.erase??[])===JSON.stringify(clean))return;
      const before=captureSnapshot(state);
      set({overlays:state.overlays.map(o=>o.id===overlayId?{...o,erase:clean.length?clean:undefined}:o)});
      pushUndo(clean.length?`پاک کردن بخشی از ${target.name}`:'بازگرداندن تصویر',
        clean.length?`Erase part of ${target.name}`:'Restore the picture',before,captureSnapshot(get()));
      if(!clean.length&&(target.erase?.length??0)){
        get().addToast({type:'info',title:state.settings.language==='fa'
          ?'همه پاک‌کردن‌ها برگشت؛ تصویر همان فایل اصلی است.'
          :'All erasures undone — the picture is the original file.'});
      }
    },
    toggleOverlayInvert: (overlayIds) => {
      const state=get();
      const wanted=new Set(overlayIds??[]);
      const targets:PageOverlayImage[]=state.overlays.filter((o):o is PageOverlayImage=>o.kind==='image'&&(wanted.size?wanted.has(o.id):o.id===state.selectedOverlayId));
      if(!targets.length)return;
      const ids=new Set(targets.map(o=>o.id));
      const before=captureSnapshot(state);
      // One gesture never leaves a mix behind, and never applies a second inversion to a picture that is
      // already inverted: the value comes from the selection as a whole, exactly like the page-level toggle.
      const nextValue=!targets.every(o=>o.invert===true);
      set({overlays:state.overlays.map(o=>ids.has(o.id)?{...o,invert:nextValue}:o)});
      pushUndo(nextValue?'معکوس رنگ تصویر':'لغو معکوس رنگ تصویر',
        nextValue?'Invert the picture':'Undo the picture inversion',before,captureSnapshot(get()));
    },
    addNumberingOverlay: (convertLegacy=false) => {
      if(get().textEdit)get().finishTextEdit();
      const state=get();if(!state.pages.length)return;
      const legacy=state.pageNumbering;
      const format=convertLegacy ? (legacy.format==='bates'?'english':legacy.format) : (state.settings.language==='fa'?'persian':'english');
      const template=convertLegacy ? (legacy.format==='bates'?`${legacy.batesPrefix||'BATES-'}{serial}`:legacy.format==='persian'?'صفحه {page} از {total}':legacy.format==='english'?'Page {page} of {total}':'{page} / {total}') : '{page}';
      const position=convertLegacy?legacy.position:'bottom-center';
      const item:PageOverlayNumbering={id:globalThis.crypto?.randomUUID?.()??`number-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        kind:'numbering',enabled:true,target:'sheet',targetScope:'all',targetPageIds:[],targetSheetIndex:1,
        xPercent:position.endsWith('left')?5:position.endsWith('right')?55:30,yPercent:position.startsWith('top')?5:88,widthPercent:40,heightPercent:7,opacity:1,rotation:0,
        fontSize:convertLegacy?legacy.fontSizePt:14,fontFamily:'Vazirmatn',color:'#000000',bold:false,italic:false,align:'center',lockAspect:true,format,template,
        startOffset:convertLegacy?legacy.startNumber:1,padZeros:convertLegacy&&legacy.format==='bates'?Math.max(3,Math.min(10,legacy.batesDigits)):0,customScript:''};
      const before=captureSnapshot(state);
      set({overlays:[...state.overlays,item],selectedOverlayId:item.id,selectedOverlayIds:[item.id],...(convertLegacy?{pageNumbering:{...legacy,enabled:false}}:{})});
      pushUndo('افزودن شماره صفحه','Add page numbering',before,captureSnapshot(get()));
      if(!convertLegacy && legacy.enabled){
        get().addToast({type:'warning',title:state.settings.language==='fa'
          ?'شماره‌گذاری قدیمی همچنان روشن است و ممکن است شماره تکراری بزند. با «تبدیل شماره‌گذاری قدیمی» آن را قابل ویرایش کنید یا خاموشش کنید.'
          :'The legacy numbering is still on and can print a duplicate number. Use Convert legacy numbering to make it editable, or turn it off.'});
      }
    },
    addTextOverlay: () => {
      if(get().textEdit) get().finishTextEdit();
      const state=get();
      const page=state.pages.find(p=>p.id===state.activePageId) ?? state.pages.find(p=>p.isHighlighted) ?? state.pages.find(p=>p.selectedForPrint) ?? state.pages[0];
      if(!page)return;
      const id=globalThis.crypto?.randomUUID?.() ?? `text-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const layout=page.selectedForPrint ? state.layout : {...state.layout,duplexMode:'none' as const};
      const sheets=computeImpositionSheets(page.selectedForPrint ? state.pages : [{...page,selectedForPrint:true}],layout);
      const sheet=sheets.find(s=>s.cells.some(c=>c.page?.id===page.id));
      const cell=sheet?.cells.find(c=>c.page?.id===page.id);
      if(!sheet || !cell)return;
      const item:PageOverlayText={id,kind:'text',target:'page',targetScope:'current',targetPageIds:[page.id],targetSheetIndex:sheet.sideIndex,
        xPercent:25,yPercent:25,widthPercent:50,heightPercent:15,opacity:1,rotation:0,text:'',fontSize:18,fontFamily:'Vazirmatn',color:'#000000',
        bold:false,italic:false,underline:false,align:state.settings.language==='fa'?'right':'left',lineHeight:1.25,wordSpacingPt:0,letterSpacingPt:0};
      get().addOverlay(item);
      set({activePageId:page.id,previewPageRequest:{pageId:page.id},activeSheetIndex:sheet.sideIndex-1,
        textEdit:{overlayId:id,occurrenceKey:`${id}-${cell.occurrenceKey??cell.cellIndex}`,text:'',ranges:[],selectionStart:0,selectionEnd:0}});
    },
    addShapeOverlay: (type, patch) => {
      if (get().textEdit) get().finishTextEdit();
      const state = get();
      const page = state.pages.find(p => p.id === state.activePageId) ?? state.pages.find(p => p.isHighlighted)
        ?? state.pages.find(p => p.selectedForPrint) ?? state.pages[0];
      const lang = state.settings.language;
      if (!page) {
        // A shape belongs on a sheet; without one this button would look like it does nothing at all.
        state.addToast({ type: 'warning', title: lang === 'fa' ? 'اول یک سند وارد کنید' : 'Load a document first' });
        return null;
      }
      const layout = page.selectedForPrint ? state.layout : { ...state.layout, duplexMode: 'none' as const };
      const sheets = computeImpositionSheets(page.selectedForPrint ? state.pages : [{ ...page, selectedForPrint: true }], layout);
      const sheet = sheets.find(s => s.cells.some(c => c.page?.id === page.id));
      const cell = sheet?.cells.find(c => c.page?.id === page.id);
      if (!sheet || !cell) {
        state.addToast({ type: 'warning', title: lang === 'fa' ? 'این صفحه در هیچ برگه‌ای جا نمی‌شود' : 'This page does not fit on any sheet' });
        return null;
      }
      const boxWidth = Math.max(1, cell.contentWidthMm), boxHeight = Math.max(1, cell.contentHeightMm);
      // A shape is a physical mark, so the default box is measured in millimetres and only then turned
      // into the percentages the overlay model stores — square in millimetres is what keeps a circle round.
      const sideMm = Math.max(12, Math.min(80, Math.min(boxWidth, boxHeight) * 0.28));
      const widthPercent = sideMm / boxWidth * 100, heightPercent = sideMm / boxHeight * 100;
      const item: PageOverlayShape = {
        id: globalThis.crypto?.randomUUID?.() ?? `shape-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'shape', target: 'page', targetScope: 'current', targetPageIds: [page.id], targetSheetIndex: sheet.sideIndex,
        xPercent: (100 - widthPercent) / 2, yPercent: (100 - heightPercent) / 2, widthPercent, heightPercent,
        opacity: 1, rotation: 0, lockAspect: shapeCapabilities(type).lockAspect,
        ...defaultShapeStyle(type), ...normalizeShapeStyle(patch ?? {}),
      };
      get().addOverlay(item);
      set({ activePageId: page.id, previewPageRequest: { pageId: page.id }, activeSheetIndex: sheet.sideIndex - 1 });
      return item.id;
    },

    reorderOverlay: (overlayId, where) => {
      // The overlays array *is* the stacking order: the preview sorts placements by its index and so does
      // the exporter, so moving a layer means moving an element of this array and nothing else.
      const state = get();
      const index = state.overlays.findIndex(item => item.id === overlayId);
      if (index < 0) return;
      const next = [...state.overlays];
      const [item] = next.splice(index, 1);
      const target = where === 'front' ? next.length : where === 'back' ? 0
        : where === 'forward' ? Math.min(next.length, index + 1) : Math.max(0, index - 1);
      if (target === index) return;
      next.splice(target, 0, item);
      const before = captureSnapshot(state);
      set({ overlays: next, selectedOverlayId: overlayId });
      pushUndo('تغییر ترتیب لایه', 'Reorder layer', before, captureSnapshot(get()));
    },

    beginTextEdit: (id, occurrenceKey) => {
      const existing=get().textEdit;
      if(existing?.overlayId===id && existing.occurrenceKey===occurrenceKey)return;
      if(existing)get().finishTextEdit();
      const item=get().overlays.find(o=>o.id===id);
      if(!item || item.kind!=='text')return;
      set({selectedOverlayId:id,selectedOverlayIds:[id],textEdit:{overlayId:id,occurrenceKey,text:item.text,ranges:item.scriptRanges??[],selectionStart:0,selectionEnd:0}});
    },
    updateTextDraft: (text,start,end) => set(state=>{
      const edit=state.textEdit;if(!edit)return state;
      return {textEdit:{...edit,text,ranges:adjustScriptRanges(edit.text,text,edit.ranges),selectionStart:start,selectionEnd:end}};
    }),
    selectTextDraft: (start,end) => set(state=>state.textEdit && (state.textEdit.selectionStart!==start || state.textEdit.selectionEnd!==end)?{textEdit:{...state.textEdit,selectionStart:start,selectionEnd:end}}:state),
    styleTextSelection: script => set(state=>{
      const edit=state.textEdit;if(!edit)return state;
      return {textEdit:{...edit,ranges:setScriptRange(edit.text,edit.ranges,edit.selectionStart,edit.selectionEnd,script)}};
    }),
    insertTextToken: token => set(state=>{
      const edit=state.textEdit;if(!edit)return state;
      const text=edit.text.slice(0,edit.selectionStart)+token+edit.text.slice(edit.selectionEnd);
      const cursor=edit.selectionStart+token.length;
      return {textEdit:{...edit,text,ranges:adjustScriptRanges(edit.text,text,edit.ranges),selectionStart:cursor,selectionEnd:cursor}};
    }),
    finishTextEdit: (cancel=false) => {
      const state=get(),edit=state.textEdit;if(!edit)return;
      const item=state.overlays.find(o=>o.id===edit.overlayId);
      set({textEdit:null});
      if(cancel || !item || item.kind!=='text')return;
      if(item.text===edit.text && JSON.stringify(item.scriptRanges??[])===JSON.stringify(edit.ranges))return;
      const before=captureSnapshot(state);
      set({overlays:get().overlays.map(o=>o.id===item.id?{...item,text:edit.text,scriptRanges:edit.ranges}:o)});
      pushUndo('ویرایش نوشته', 'Edit text', before, captureSnapshot(get()));
    },

    updateSettings: (patch) => {
      const prevRetention = get().settings.autoBackupRetentionDays ?? 7;
      let nextRetention = prevRetention;
      set((state) => {
        const next: AppSettings = { ...state.settings, ...patch };
        if (
          !patch.pricingConfig &&
          (patch.bwPageTariffRials !== undefined || patch.colorPageTariffRials !== undefined)
        ) {
          const baseCfg = next.pricingConfig ?? DEFAULT_PRINT_PRICING_CONFIG;
          const prevA4 = baseCfg.sizeRates.A4 ?? DEFAULT_PRINT_PRICING_CONFIG.sizeRates.A4;
          next.pricingConfig = {
            ...baseCfg,
            sizeRates: {
              ...baseCfg.sizeRates,
              A4: {
                ...prevA4,
                ...(patch.bwPageTariffRials !== undefined ? { bwSimplex: patch.bwPageTariffRials } : {}),
                ...(patch.colorPageTariffRials !== undefined ? { colorSimplex: patch.colorPageTariffRials } : {}),
              },
            },
          };
        }
        if (typeof next.autoBackupIntervalMinutes === 'number') {
          next.autoBackupIntervalMinutes = Math.max(
            1,
            Math.min(1440, Math.round(next.autoBackupIntervalMinutes))
          );
        }
        if (typeof next.autoBackupRetentionDays === 'number') {
          next.autoBackupRetentionDays = Math.max(
            0,
            Math.min(3650, Math.round(next.autoBackupRetentionDays))
          );
        }
        nextRetention = next.autoBackupRetentionDays ?? 7;
        void ipcBridge.saveSettings(next);
        return { settings: next };
      });
      if ('autoBackupRetentionDays' in patch && nextRetention > 0 && nextRetention !== prevRetention) {
        void ipcBridge
          .cleanupDocumentBackups(nextRetention)
          .then(() => get().refreshAutoBackupStatus())
          .catch(() => undefined);
      }
      syncCrispPreview();
    },

    // Start-up: settings and saved profiles used to be written to disk and never read back, so every
    // launch quietly returned to the shipped defaults. Both are restored here, once.
    restorePreferences: async () => {
      const [storedSettings, presets] = await Promise.all([
        ipcBridge.loadSettings().catch(() => null),
        ipcBridge.loadSettingsPresets().catch(() => [] as SettingsPreset[]),
      ]);
      // Only a value the session has not moved away from. A read that lands after an edit must not walk
      // over it — "I set it and it snapped back" is the kind of bug nobody can reproduce — and every edit
      // is written through to disk immediately, so the file is never fresher than the state in memory.
      const live = get().settings;
      const restorable: Partial<AppSettings> = {};
      for (const [key, value] of Object.entries(storedSettings ?? {})) {
        const name = key as keyof AppSettings;
        if (name === 'printerHardwareDefaults') {
          if (
            value &&
            typeof value === 'object' &&
            Object.keys(live.printerHardwareDefaults ?? {}).length === 0
          ) {
            restorable.printerHardwareDefaults = value as Record<string, SavedPrinterHardwareConfig>;
          }
          continue;
        }
        if (live[name] === DEFAULT_SETTINGS[name]) (restorable as Record<string, unknown>)[name] = value;
      }
      // The bridge already sanitises, and so does this: a profile file is the one piece of persisted data
      // the operator is expected to hand-edit (it is a list of names and settings), so the shape is not
      // trusted twice-removed. It also drops the `settings` block profiles used to carry.
      const storedPresets = sanitizeSettingsPresetList(presets);
      set((state) => {
        const mergedSettings: AppSettings = { ...state.settings, ...restorable };
        const updatedPrinters = applySavedHardwareDefaultsToPrinters(state.printers, mergedSettings);
        return {
          settings: mergedSettings,
          printers: updatedPrinters,
          imageExportFolderPath:
            state.imageExportFolderPath || mergedSettings.defaultImageExportFolder || '',
          // Anything saved during this session wins over the file; the stored list is the base, not the word.
          settingsPresets: [
            ...storedPresets.filter(stored => !state.settingsPresets.some(item => item.id === stored.id)),
            ...state.settingsPresets,
          ],
        };
      });
      const afterSettings = get().settings;
      const currentPrinters = get().printers;
      if (currentPrinters.length > 0) {
        const appDefaultKey = afterSettings.defaultPrinterName?.trim().toLowerCase() ?? '';
        const preferred = appDefaultKey
          ? currentPrinters.find((p) => p.name.trim().toLowerCase() === appDefaultKey)?.name
          : undefined;
        const target = preferred || get().selectedPrinterName;
        if (target) {
          const hasOpenContent = get().documents.length > 0 || get().pages.length > 0;
          get().selectPrinter(target, { preserveLayout: hasOpenContent });
        }
      }
      syncCrispPreview();
    },

    saveSettingsPreset: (name, shortcut, category) => {
      const trimmed = name.trim();
      if (!trimmed) { reportPresetError('empty-name'); return null; }
      const chord = resolvePresetShortcut(shortcut, '');
      if (!chord.ok) { reportPresetError(chord.error); return null; }
      const lang = get().settings.language;
      const now = new Date().toISOString();
      const sections = capturePresetSections();
      const hasFolderPatch = category?.folder !== undefined;
      const hasTagsPatch = category?.tags !== undefined;
      const folder = sanitizePresetFolder(category?.folder);
      const tags = sanitizePresetTags(category?.tags);
      const current = get().settingsPresets;
      const duplicate = current.find((preset) => presetNameKey(preset.name) === presetNameKey(trimmed));
      const next = duplicate
        ? current.map((preset) => preset.id === duplicate.id
            ? {
                ...preset,
                ...sections,
                name: trimmed,
                shortcut: chord.value || preset.shortcut,
                ...(hasFolderPatch ? (folder ? { folder } : { folder: undefined }) : {}),
                ...(hasTagsPatch ? (tags.length > 0 ? { tags } : { tags: undefined }) : {}),
                updatedAt: now,
              }
            : preset)
        : [
            ...current,
            {
              id: newPresetId(),
              name: trimmed,
              shortcut: chord.value,
              ...(folder ? { folder } : {}),
              ...(tags.length > 0 ? { tags } : {}),
              createdAt: now,
              updatedAt: now,
              ...sections,
            },
          ];
      set({ settingsPresets: next });
      persistPresets(next);
      get().addToast({
        type: 'success',
        title: duplicate
          ? (lang === 'fa' ? `پریست «${trimmed}» به‌روزرسانی شد` : `Updated the "${trimmed}" profile`)
          : (lang === 'fa' ? `پریست «${trimmed}» ذخیره شد` : `Saved the "${trimmed}" profile`),
        message: lang === 'fa'
          ? 'افکت‌ها، حاشیه و میانه‌ها، چیدمان، جهت و دورو، واترمارک و شماره‌گذاری صفحه/بخش در همین پروفایل ذخیره شدند.'
          : 'Effects, margins, gutters, custom layout, orientation, duplex, watermark and numbering are stored in this profile.',
      });
      return duplicate?.id ?? next[next.length - 1].id;
    },

    editSettingsPreset: (presetId, patch) => {
      if (presetId === SHEET_DEFAULT_PRESET_ID) { reportPresetError('builtin'); return { ok: false, error: 'builtin' }; }
      const current = get().settingsPresets;
      const preset = current.find((item) => item.id === presetId);
      if (!preset) { reportPresetError('unknown-id'); return { ok: false, error: 'unknown-id' }; }
      const name = patch.name === undefined ? preset.name : patch.name.trim();
      if (!name) { reportPresetError('empty-name'); return { ok: false, error: 'empty-name' }; }
      if (current.some((item) => item.id !== presetId && presetNameKey(item.name) === presetNameKey(name))) {
        reportPresetError('duplicate-name', name);
        return { ok: false, error: 'duplicate-name' };
      }
      const chord = patch.shortcut === undefined
        ? { ok: true as const, value: preset.shortcut }
        : resolvePresetShortcut(patch.shortcut, presetId);
      if (!chord.ok) { reportPresetError(chord.error); return { ok: false, error: chord.error }; }
      const nextFolder = patch.folder === undefined ? preset.folder : (sanitizePresetFolder(patch.folder) || undefined);
      const nextTags = patch.tags === undefined
        ? preset.tags
        : (() => {
            const clean = sanitizePresetTags(patch.tags);
            return clean.length > 0 ? clean : undefined;
          })();
      const now = new Date().toISOString();
      const next = current.map((item) => item.id === presetId
        ? {
            ...item,
            name,
            shortcut: chord.value,
            ...(nextFolder ? { folder: nextFolder } : { folder: undefined }),
            ...(nextTags && nextTags.length > 0 ? { tags: nextTags } : { tags: undefined }),
            updatedAt: now,
          }
        : item);
      set({ settingsPresets: next });
      persistPresets(next);
      return { ok: true, id: presetId };
    },

    renamePresetFolder: (oldFolder, newFolder) => {
      const fromKey = sanitizePresetFolder(oldFolder).toLowerCase();
      const to = sanitizePresetFolder(newFolder);
      if (!fromKey || !to) return;
      const current = get().settingsPresets;
      const now = new Date().toISOString();
      let changed = false;
      const next = current.map((item) => {
        if ((item.folder ?? '').toLowerCase() !== fromKey) return item;
        changed = true;
        return { ...item, folder: to, updatedAt: now };
      });
      if (!changed) return;
      set({ settingsPresets: next });
      persistPresets(next);
    },

    deletePresetFolder: (folder) => {
      const targetKey = sanitizePresetFolder(folder).toLowerCase();
      if (!targetKey) return;
      const current = get().settingsPresets;
      const now = new Date().toISOString();
      let changed = false;
      const next = current.map((item) => {
        if ((item.folder ?? '').toLowerCase() !== targetKey) return item;
        changed = true;
        const { folder: _removed, ...rest } = item;
        return { ...rest, updatedAt: now };
      });
      if (!changed) return;
      set({ settingsPresets: next });
      persistPresets(next);
    },

    overwriteSettingsPreset: (presetId) => {
      if (presetId === SHEET_DEFAULT_PRESET_ID) { reportPresetError('builtin'); return { ok: false, error: 'builtin' }; }
      const current = get().settingsPresets;
      const preset = current.find((item) => item.id === presetId);
      if (!preset) { reportPresetError('unknown-id'); return { ok: false, error: 'unknown-id' }; }
      const next = current.map((item) => item.id === presetId
        ? { ...item, ...capturePresetSections(), updatedAt: new Date().toISOString() }
        : item);
      set({ settingsPresets: next });
      persistPresets(next);
      return { ok: true, id: presetId };
    },

    beginShortcutRecording: (presetId) => {
      set({ shortcutRecordingFor: presetId });
    },

    beginEditPreset: (presetId) => {
      // Switching rows must not leave a recorder waiting for a key on the row that was just closed.
      set({ editingPresetId: presetId, shortcutRecordingFor: null });
    },

    applySettingsPreset: (presetId) => {
      // The defaults entry is not a stored profile: applying it *is* the reset, so it stays one action
      // with one chord instead of a snapshot that can go stale when the app's defaults change.
      if (presetId === SHEET_DEFAULT_PRESET_ID) { get().resetAllSettings(); return; }
      const preset = get().settingsPresets.find((item) => item.id === presetId);
      const lang = get().settings.language;
      if (!preset) return;
      const before = captureSnapshot(get());
      const prevMarginKey = marginKey(get());
      // Every section is merged over its own default, so a profile saved before the app grew a new
      // option leaves that option at the default instead of at `undefined`.
      set((state) => {
        const defaultLayout = cloneDefaultLayout();
        const presetLayout = preset.layout ? structuredClone(preset.layout) : ({} as Partial<LayoutSettings>);
        const nextMarginMode =
          presetLayout.marginMode ??
          (presetLayout.marginsMm ? 'custom' : defaultLayout.marginMode);
        const activePrinter = state.printers.find((p) => p.name === state.selectedPrinterName);
        const minMargins = resolvePrinterMinMargins(state.printerMargins, activePrinter);
        const nextMarginsMm =
          nextMarginMode === 'printer' && minMargins
            ? { ...minMargins }
            : clampMarginsToMin(
                { ...defaultLayout.marginsMm, ...(presetLayout.marginsMm ?? {}) },
                minMargins
              );
        const nextLayout: LayoutSettings = {
          ...defaultLayout,
          ...presetLayout,
          marginsMm: nextMarginsMm,
          marginMode: nextMarginMode,
          rulerGuides: sanitizeRulerGuides(presetLayout.rulerGuides),
          booklet: defaultLayout.booklet
            ? { ...defaultLayout.booklet, ...(presetLayout.booklet ?? {}) }
            : presetLayout.booklet,
          poster: defaultLayout.poster
            ? { ...defaultLayout.poster, ...(presetLayout.poster ?? {}) }
            : presetLayout.poster,
        };
        const nextEffects: EffectsSettings = {
          ...DEFAULT_EFFECTS,
          ...(preset.effects ? structuredClone(preset.effects) : {}),
          shadowBalance: normalizeShadowBalance(
            preset.effects?.shadowBalance ?? DEFAULT_SHADOW_BALANCE
          ),
        };
        if (nextEffects.scope === 'selected') {
          const validIds = new Set(state.pages.map((p) => p.id));
          const matchingSaved = (nextEffects.targetPageIds ?? []).filter((id) => validIds.has(id));
          nextEffects.targetPageIds =
            matchingSaved.length > 0
              ? matchingSaved
              : state.pages.filter((p) => p.isHighlighted).map((p) => p.id);
        } else {
          nextEffects.targetPageIds = undefined;
        }
        const nextOverlays = Array.isArray(preset.numberingOverlays)
          ? [
              ...state.overlays.filter((item) => item.kind !== 'numbering'),
              ...structuredClone(preset.numberingOverlays),
            ]
          : state.overlays;
        const nextOverlayIds = new Set(nextOverlays.map((o) => o.id));
        const nextSelectedOverlayIds = state.selectedOverlayIds.filter((id) => nextOverlayIds.has(id));
        const nextSelectedOverlayId = nextOverlayIds.has(state.selectedOverlayId ?? '')
          ? state.selectedOverlayId
          : (nextSelectedOverlayIds[0] ?? null);
        return {
          layout: nextLayout,
          printers: syncPrintersWithLayout(state.printers, state.selectedPrinterName, nextLayout),
          effects: nextEffects,
          watermark: { ...getDefaultWatermarkSettings(), ...(preset.watermark ? structuredClone(preset.watermark) : {}) },
          pageNumbering: { ...getDefaultPageNumberSettings(), ...(preset.pageNumbering ? structuredClone(preset.pageNumbering) : {}) },
          overlays: nextOverlays,
          selectedOverlayId: nextSelectedOverlayId,
          selectedOverlayIds: nextSelectedOverlayId && !nextSelectedOverlayIds.includes(nextSelectedOverlayId)
            ? [nextSelectedOverlayId, ...nextSelectedOverlayIds]
            : nextSelectedOverlayIds,
          activeSheetIndex: 0,
        };
      });
      if (
        get().layout.marginMode === 'printer' &&
        get().selectedPrinterName &&
        marginKey(get()) === prevMarginKey &&
        get().printerMargins.status !== 'available' &&
        get().printerMargins.status !== 'loading'
      ) {
        refreshPrinterMargins();
      }
      pushUndo('اعمال پروفایل شیت', 'Apply sheet profile', before, captureSnapshot(get()));
      get().addToast({
        type: 'info',
        title: lang === 'fa' ? `پروفایل «${preset.name}» اعمال شد` : `Applied the "${preset.name}" profile`,
        message: lang === 'fa'
          ? 'تنظیمات محیطی برنامه تغییری نکردند؛ برگشت با Ctrl+Z ممکن است.'
          : 'Application environment preferences were not touched; Ctrl+Z brings the previous sheet setup back.',
      });
    },

    deleteSettingsPreset: (presetId) => {
      if (presetId === SHEET_DEFAULT_PRESET_ID) { reportPresetError('builtin'); return; }
      const current = get().settingsPresets;
      const next = current.filter((preset) => preset.id !== presetId);
      if (next.length === current.length) return;
      // An editor pointing at a profile that no longer exists would write into nothing.
      set({ settingsPresets: next,
        ...(get().editingPresetId === presetId ? { editingPresetId: null, shortcutRecordingFor: null } : {}) });
      persistPresets(next);
    },

    resetAllSettings: () => {
      const before = captureSnapshot(get());
      const prevMarginKey = marginKey(get());
      const lang = get().settings.language;
      set((state) => {
        const nextLayout = cloneDefaultLayout();
        const activePrinter = state.printers.find((p) => p.name === state.selectedPrinterName);
        const hardwareMargins = resolvePrinterMinMargins(state.printerMargins, activePrinter);
        if (hardwareMargins) {
          nextLayout.marginMode = 'printer';
          nextLayout.marginsMm = { ...hardwareMargins };
        }
        return {
          layout: nextLayout,
          printers: syncPrintersWithLayout(state.printers, state.selectedPrinterName, nextLayout),
          effects: { ...DEFAULT_EFFECTS },
          watermark: getDefaultWatermarkSettings(),
          pageNumbering: getDefaultPageNumberSettings(),
          overlays: [],
          selectedOverlayId: null,
          selectedOverlayIds: [],
          textEdit: null,
          eraseTool: 'off',
          erasePending: null,
          canvasTool: 'move',
          activeSheetIndex: 0,
          previewPageRequest: null,
          pages: state.pages.map((p) => ({
            ...p,
            ...(p.overrides?.manualRotation ? { rotation: 0 } : {}),
            overrides: undefined,
          })),
        };
      });
      if (
        get().selectedPrinterName &&
        marginKey(get()) === prevMarginKey &&
        get().printerMargins.status !== 'available' &&
        get().printerMargins.status !== 'loading'
      ) {
        refreshPrinterMargins();
      }
      pushUndo('بازگردانی تنظیمات صفحه و طراحی به پیش‌فرض', 'Reset sheet and design settings to defaults', before, captureSnapshot(get()));
      syncCrispPreview();
      get().addToast({
        type: 'success',
        title: lang === 'fa' ? 'تنظیمات صفحه، افکت‌ها و چیدمان به پیش‌فرض برگشت' : 'Sheet, effect & layout settings reset to defaults',
        message: lang === 'fa'
          ? 'افکت‌ها، مارجین (حاشیه سخت‌افزاری پرینتر)، میانه‌ها، چیدمان، شماره صفحه/بخش، جهت، دورو و اشکال بازنشانی شدند؛ تنظیمات محیطی برنامه و فایل‌ها دست‌نخورده ماندند.'
          : 'Effects, margins (hardware margins), gutters, layout, numbering, orientation, duplex & shapes were reset; app environment preferences and files are untouched.',
      });
    },

    clearCrispPreviewCacheNow: () => {
      clearCrispPreviewCache();
    },

    setPdfExportOptions: (patch) =>
      set((state) => ({
        pdfExportOptions: { ...state.pdfExportOptions, ...patch },
      })),

    exportMergedOrImposedPdf: async (onlyHighlighted = false, customFileName?: string) => {
      if(get().textEdit)get().finishTextEdit();
      const state = get();
      const targetPages = onlyHighlighted
        ? state.pages.filter((p) => p.isHighlighted)
        : state.pages.filter((p) => p.selectedForPrint);

      if (targetPages.length === 0) {
        state.addToast({
          type: 'warning',
          title:
            state.settings.language === 'fa'
              ? 'هیچ صفحه‌ای برای خروجی PDF انتخاب نشده است'
              : 'No pages selected for PDF export',
        });
        return;
      }

      set({ isExportingPdf: true, exportProgress: 5 });
      ipcBridge.reportTaskProgress({ active: true, percent: 5, mode: 'normal' });
      await yieldBackgroundTurn();
      try {
        const exportPages = onlyHighlighted
          ? targetPages.map((p) => (p.selectedForPrint ? p : { ...p, selectedForPrint: true }))
          : targetPages;
        const [{ exportImposedPdf }, { buildSheetScopeOverrides }] = await Promise.all([
          import('../engine/pdfService'),
          import('../engine/overlayPlacements'),
        ]);
        const sheetContextOverrides = onlyHighlighted
          ? buildSheetScopeOverrides(state.pages, exportPages, state.layout)
          : undefined;
        const pdfBytes = await exportImposedPdf({
          documents: state.documents,
          pages: exportPages,
          layout: state.layout,
          effects: state.effects,
          watermark: state.watermark,
          pageNumbering: state.pageNumbering,
          overlays: state.overlays,
          allPages: state.pages,
          sheetContextOverrides,
          bookmarks: state.bookmarks,
          language: state.settings.language,
          userName: state.settings.userName,
          exportOptions: state.pdfExportOptions,
          onProgress: (percent) => {
            set({ exportProgress: percent });
            ipcBridge.reportTaskProgress({ active: true, percent, mode: 'normal' });
          },
        });

        const cleanCustom = customFileName
          ?.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
          .trim();
        const fileName = cleanCustom
          ? cleanCustom.toLowerCase().endsWith('.pdf')
            ? cleanCustom
            : `${cleanCustom}.pdf`
          : onlyHighlighted
            ? `PrintStudio-Extracted-${targetPages.length}p.pdf`
            : `PrintStudio-Imposed-${state.layout.rows}x${state.layout.cols}-${Date.now()}.pdf`;

        triggerBlobDownload(pdfBytes, fileName, 'application/pdf');

        state.addToast({
          type: 'success',
          title:
            state.settings.language === 'fa'
              ? `فایل PDF نهایی (${fileName}) ساخته و دانلود شد`
              : `PDF (${fileName}) generated and downloaded`,
        });
      } catch (error) {
        state.addToast({type:'error',title:state.settings.language==='fa'?'ساخت PDF ناموفق بود':'PDF export failed',
          message:error instanceof Error?error.message:String(error)});
      } finally {
        ipcBridge.reportTaskProgress({ active: false, percent: 0 });
        set({ isExportingPdf: false, exportProgress: 0 });
      }
    },

    openExportImagesModal: async () => {
      if (get().textEdit) get().finishTextEdit();
      const state = get();
      let folderPath =
        state.imageExportFolderPath || state.settings.defaultImageExportFolder || '';
      if (!folderPath) {
        folderPath = await ipcBridge.getDefaultImageExportFolder().catch(() => '');
      }
      const rawProjectStem = state.currentProjectFileName
        ? state.currentProjectFileName.replace(/\.(prsp|psp)$/i, '')
        : state.documents[0]?.name
          ? state.documents[0].name.replace(/\.[^.]+$/, '')
          : '';
      const nextPrefix =
        state.imageExportOptions.filenamePrefix.trim() ||
        sanitizeImageFilenamePrefix(rawProjectStem, 'PrintStudio-Page');
      set((prev) => ({
        showExportImagesModal: true,
        imageExportConflicts: [],
        imageExportFolderPath: folderPath || prev.imageExportFolderPath,
        imageExportOptions: {
          ...prev.imageExportOptions,
          filenamePrefix: nextPrefix,
        },
      }));
    },

    setImageExportOptions: (patch) =>
      set((state) => ({
        imageExportConflicts: [],
        imageExportOptions: { ...state.imageExportOptions, ...patch },
      })),

    clearImageExportConflicts: () => set({ imageExportConflicts: [] }),

    browseImageExportFolder: async () => {
      const state = get();
      const current = state.imageExportFolderPath || state.settings.defaultImageExportFolder || '';
      const isElectron =
        typeof window !== 'undefined' && Boolean(window.printStudioAPI?.isElectron);
      if (isElectron) {
        const picked = await ipcBridge.selectImageExportFolder(current || undefined);
        if (picked) {
          set({ imageExportFolderPath: picked, imageExportConflicts: [] });
          get().updateSettings({ defaultImageExportFolder: picked });
        }
        return picked;
      }

      if (
        typeof window !== 'undefined' &&
        typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
      ) {
        try {
          const handle = await (
            window as unknown as {
              showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
            }
          ).showDirectoryPicker({ mode: 'readwrite' });
          (globalThis as Record<string, unknown>).__printStudioImageDirHandle = handle;
          set({ imageExportFolderPath: handle.name, imageExportConflicts: [] });
          return handle.name;
        } catch {
          return null;
        }
      }

      state.addToast({
        type: 'info',
        title:
          state.settings.language === 'fa'
            ? 'انتخاب پوشه در مرورگر'
            : 'Browser Folder Export',
        message:
          state.settings.language === 'fa'
            ? 'در این مرورگر تصاویر مستقیماً به‌صورت فایل یا آرشیو ZIP دانلود می‌شوند.'
            : 'In this browser, exported images download directly as image files or a ZIP bundle.',
      });
      return null;
    },

    exportPagesAsImages: async (overrides) => {
      if (get().textEdit) get().finishTextEdit();
      const state = get();
      const isFa = state.settings.language === 'fa';
      const opts = state.imageExportOptions;
      const effectiveOverwrite: ImageExportOverwriteMode =
        overrides?.overwriteModeOverride ?? opts.overwriteMode;

      const scope = getExportScopeResolution({
        pages: state.pages,
        layout: state.layout,
        activePageId: state.activePageId,
        options: opts,
      });

      if (scope.outputCount === 0) {
        state.addToast({
          type: 'warning',
          title: isFa ? 'هیچ صفحه‌ای برای خروجی تصویر انتخاب نشده است' : 'No pages selected for image export',
        });
        return { status: 'empty' };
      }

      const isElectron =
        typeof window !== 'undefined' && Boolean(window.printStudioAPI?.isElectron);
      const browserDirHandle = (globalThis as Record<string, unknown>)
        .__printStudioImageDirHandle as FileSystemDirectoryHandle | undefined;

      let folderPath =
        state.imageExportFolderPath || state.settings.defaultImageExportFolder || '';
      if (isElectron && !folderPath) {
        folderPath = await ipcBridge.getDefaultImageExportFolder().catch(() => '');
        if (folderPath) {
          set({ imageExportFolderPath: folderPath });
        }
      }

      const candidateNames = buildImageExportFilenames(
        opts.filenamePrefix,
        scope.outputCount,
        opts.format
      );

      if (effectiveOverwrite === 'ask') {
        if (isElectron && folderPath) {
          const conflicts = await ipcBridge.checkImageExportConflicts(folderPath, candidateNames);
          if (conflicts.length > 0) {
            set({ imageExportConflicts: conflicts });
            return { status: 'conflict' };
          }
        } else if (browserDirHandle) {
          const conflicts: string[] = [];
          for (const name of candidateNames) {
            try {
              await browserDirHandle.getFileHandle(name);
              conflicts.push(name);
            } catch {
              // File does not exist
            }
          }
          if (conflicts.length > 0) {
            set({ imageExportConflicts: conflicts });
            return { status: 'conflict' };
          }
        }
      }

      set({ isExportingImages: true, exportImagesProgress: 5, imageExportConflicts: [] });
      ipcBridge.reportTaskProgress({ active: true, percent: 5, mode: 'normal' });
      await yieldBackgroundTurn();

      try {
        const { renderWorkspaceToImageFiles } = await import('../engine/imageExportService');
        const rendered = await renderWorkspaceToImageFiles({
          documents: state.documents,
          pages: state.pages,
          layout: state.layout,
          effects: state.effects,
          watermark: state.watermark,
          pageNumbering: state.pageNumbering,
          overlays: state.overlays,
          userName: state.settings.userName,
          activePageId: state.activePageId,
          options: opts,
          onProgress: (percent) => {
            set({ exportImagesProgress: percent });
            ipcBridge.reportTaskProgress({ active: true, percent, mode: 'normal' });
          },
        });

        if (isElectron && folderPath) {
          const writeRes = await ipcBridge.writeImageExportFiles(
            folderPath,
            rendered.files,
            effectiveOverwrite
          );
          if (opts.openFolderAfterExport) {
            await ipcBridge.openImageExportFolder(folderPath);
          }
          const writtenCount = writeRes?.writtenFiles.length ?? rendered.files.length;
          const skippedCount = writeRes?.skippedFiles.length ?? 0;
          state.addToast({
            type: 'success',
            title: isFa
              ? `${writtenCount} تصویر با موفقیت ذخیره شد (${formatFileSizeHuman(rendered.actualTotalBytes)})`
              : `Saved ${writtenCount} image(s) (${formatFileSizeHuman(rendered.actualTotalBytes)})`,
            message: isFa
              ? `${folderPath}${skippedCount > 0 ? ` • ${skippedCount} فایل رد شد` : ''}`
              : `${folderPath}${skippedCount > 0 ? ` • ${skippedCount} skipped` : ''}`,
          });
          set({ showExportImagesModal: false });
          return { status: 'exported', fileCount: writtenCount };
        }

        if (browserDirHandle) {
          let writtenCount = 0;
          let skippedCount = 0;
          for (const entry of rendered.files) {
            let targetName = entry.fileName;
            let exists = false;
            try {
              await browserDirHandle.getFileHandle(targetName);
              exists = true;
            } catch {
              exists = false;
            }
            if (exists && effectiveOverwrite === 'skip') {
              skippedCount += 1;
              continue;
            }
            if (exists && effectiveOverwrite === 'rename') {
              const dot = targetName.lastIndexOf('.');
              const stem = dot >= 0 ? targetName.slice(0, dot) : targetName;
              const ext = dot >= 0 ? targetName.slice(dot) : '';
              let n = 1;
              while (n < 1000) {
                const candidate = `${stem} (${n})${ext}`;
                try {
                  await browserDirHandle.getFileHandle(candidate);
                  n += 1;
                } catch {
                  targetName = candidate;
                  break;
                }
              }
            }
            const fileHandle = await browserDirHandle.getFileHandle(targetName, { create: true });
            const writable = await fileHandle.createWritable();
            const copy = new Uint8Array(entry.bytes);
            await writable.write(copy.buffer);
            await writable.close();
            writtenCount += 1;
          }
          state.addToast({
            type: 'success',
            title: isFa
              ? `${writtenCount} تصویر در پوشه انتخاب‌شده ذخیره شد`
              : `Saved ${writtenCount} image(s) to selected folder`,
            message: skippedCount > 0 ? `${skippedCount} skipped` : undefined,
          });
          set({ showExportImagesModal: false });
          return { status: 'exported', fileCount: writtenCount };
        }

        // Pure browser download fallback (single image or ZIP archive)
        if (rendered.files.length === 1) {
          const single = rendered.files[0];
          triggerBlobDownload(single.bytes, single.fileName, IMAGE_FORMAT_MIME[opts.format]);
        } else {
          const { createZipArchive } = await import('../engine/lithographyExport');
          const zipBytes = createZipArchive(rendered.files);
          const prefix = sanitizeImageFilenamePrefix(opts.filenamePrefix);
          triggerBlobDownload(zipBytes, `${prefix}-${rendered.files.length}p.zip`, 'application/zip');
        }
        state.addToast({
          type: 'success',
          title: isFa
            ? `${rendered.files.length} تصویر با موفقیت خروجی گرفته شد (${formatFileSizeHuman(rendered.actualTotalBytes)})`
            : `Exported ${rendered.files.length} image(s) (${formatFileSizeHuman(rendered.actualTotalBytes)})`,
        });
        set({ showExportImagesModal: false });
        return { status: 'exported', fileCount: rendered.files.length };
      } catch (error) {
        state.addToast({
          type: 'error',
          title: isFa ? 'خروجی تصویر ناموفق بود' : 'Image export failed',
          message: error instanceof Error ? error.message : String(error),
        });
        return { status: 'error' };
      } finally {
        ipcBridge.reportTaskProgress({ active: false, percent: 0 });
        set({ isExportingImages: false, exportImagesProgress: 0 });
      }
    },

    openPdfPreviewModal: async () => {
      if (get().textEdit) get().finishTextEdit();
      const state = get();
      const targetPages = state.pages.filter((p) => p.selectedForPrint);
      if (targetPages.length === 0) {
        state.addToast({
          type: 'warning',
          title:
            state.settings.language === 'fa'
              ? 'هیچ صفحه‌ای برای پیش‌نمایش PDF انتخاب نشده است'
              : 'No pages selected for PDF preview',
        });
        return;
      }
      const prevUrl = state.pdfPreviewModal?.url;
      set({ isGeneratingPdfPreview: true, isExportingPdf: true, exportProgress: 5 });
      ipcBridge.reportTaskProgress({ active: true, percent: 5, mode: 'normal' });
      await yieldBackgroundTurn();
      try {
        let previewPageCount: number | null = null;
        const { exportImposedPdf } = await import('../engine/pdfService');
        const pdfBytes = await exportImposedPdf({
          documents: state.documents,
          pages: targetPages,
          layout: state.layout,
          effects: state.effects,
          watermark: state.watermark,
          pageNumbering: state.pageNumbering,
          overlays: state.overlays,
          allPages: state.pages,
          bookmarks: state.bookmarks,
          language: state.settings.language,
          userName: state.settings.userName,
          exportOptions: state.pdfExportOptions,
          onProgress: (percent) => {
            set({ exportProgress: percent });
            ipcBridge.reportTaskProgress({ active: true, percent, mode: 'normal' });
          },
          onMeta: ({ sheetCount }) => {
            previewPageCount = sheetCount;
          },
        });
        const pageCount =
          previewPageCount ??
          (await (await import('pdf-lib')).PDFDocument.load(pdfBytes)).getPageCount();
        const safeBytes =
          pdfBytes.byteOffset === 0 && pdfBytes.byteLength === pdfBytes.buffer.byteLength
            ? (pdfBytes.buffer as ArrayBuffer)
            : (pdfBytes.slice().buffer as ArrayBuffer);
        const blob = new Blob([safeBytes], { type: 'application/pdf' });
        const url =
          typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(blob)
            : `data:application/pdf;base64,${btoa(Array.from(pdfBytes, (b) => String.fromCharCode(b)).join(''))}`;
        if (prevUrl && prevUrl.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(prevUrl);
        }
        set({
          pdfPreviewModal: {
            url,
            fileName: `PrintStudio-Preview-${state.layout.rows}x${state.layout.cols}.pdf`,
            pageCount,
            byteLength: pdfBytes.byteLength,
          },
        });
      } catch (error) {
        state.addToast({
          type: 'error',
          title: state.settings.language === 'fa' ? 'ساخت پیش‌نمایش PDF ناموفق بود' : 'PDF preview failed',
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        ipcBridge.reportTaskProgress({ active: false, percent: 0 });
        set({ isGeneratingPdfPreview: false, isExportingPdf: false, exportProgress: 0 });
      }
    },

    closePdfPreviewModal: () => {
      const prevUrl = get().pdfPreviewModal?.url;
      if (prevUrl && prevUrl.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(prevUrl);
      }
      set({ pdfPreviewModal: null });
    },

    savePspProject: (customFileName?: string, options?: { saveAs?: boolean }) => {
      if (get().textEdit) get().finishTextEdit();
      const state = get();
      const project = buildPspProjectFile(state);
      void ipcBridge.saveAutoSaveSession(project);
      const cleanCustom = customFileName
        ?.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
        .trim();
      const fallbackBase =
        state.currentProjectFileName ||
        (state.documents.length === 1 && state.documents[0]?.name
          ? state.documents[0].name.replace(/\.[^.]+$/, '')
          : `PrintStudio-Session-${Date.now()}`);
      const ensurePrsp = (name: string): string => {
        const lower = name.toLowerCase();
        if (lower.endsWith('.prsp')) return name;
        if (lower.endsWith('.psp')) return `${name.slice(0, -4)}.prsp`;
        return `${name}.prsp`;
      };
      const fileName = ensurePrsp(cleanCustom || fallbackBase);

      if (ipcBridge.isElectronProjectSaveAvailable()) {
        const targetPath =
          !options?.saveAs && !cleanCustom && state.currentProjectFilePath
            ? state.currentProjectFilePath
            : undefined;
        void ipcBridge
          .saveProjectFile({
            project,
            targetPath,
            defaultName: fileName,
            forceDialog: Boolean(options?.saveAs) || !targetPath,
          })
          .then((res) => {
            if (!res || res.canceled) return;
            const savedName = res.fileName || fileName;
            set({
              currentProjectFilePath: res.filePath ?? state.currentProjectFilePath,
              currentProjectFileName: savedName,
            });
            lastAutoBackupRevision = workspaceBackupRevision;
            get().addToast({
              type: 'success',
              title:
                get().settings.language === 'fa'
                  ? `پروژه (${savedName}) با فرمت .prsp ذخیره شد`
                  : `Project (${savedName}) saved as .prsp file`,
            });
          })
          .catch((error) => {
            get().addToast({
              type: 'error',
              title:
                get().settings.language === 'fa'
                  ? 'ذخیره فایل پروژه انجام نشد'
                  : 'Failed to save project file',
              message: error instanceof Error ? error.message : String(error),
            });
          });
        return;
      }

      triggerBlobDownload(
        JSON.stringify(project, null, 2),
        fileName,
        'application/json'
      );
      set({ currentProjectFileName: fileName });
      lastAutoBackupRevision = workspaceBackupRevision;
      state.addToast({
        type: 'success',
        title:
          state.settings.language === 'fa'
            ? `پروژه (${fileName}) با فرمت .prsp ذخیره شد`
            : `Project (${fileName}) saved as .prsp file`,
      });
    },

    savePspProjectAs: () => {
      if (ipcBridge.isElectronProjectSaveAvailable()) {
        get().savePspProject(undefined, { saveAs: true });
        return;
      }
      get().openSaveAsModal('prsp');
    },

    runAutoBackup: async (options) => {
      const state = get();
      const hasWorkspaceContent =
        state.documents.length > 0 || state.pages.length > 0 || state.overlays.length > 0;
      const retentionDays = Math.max(
        0,
        Math.min(3650, Math.round(state.settings.autoBackupRetentionDays ?? 7))
      );

      if (!hasWorkspaceContent) {
        if (retentionDays > 0) {
          await ipcBridge.cleanupDocumentBackups(retentionDays).catch(() => undefined);
          await get().refreshAutoBackupStatus().catch(() => undefined);
        }
        if (options?.force && !options?.silent) {
          state.addToast({
            type: 'info',
            title:
              state.settings.language === 'fa'
                ? 'پروژه‌ای برای بکاپ باز نیست'
                : 'No open project content to back up',
          });
        }
        return false;
      }

      if (!options?.force && workspaceBackupRevision === lastAutoBackupRevision) {
        if (retentionDays > 0) {
          await ipcBridge.cleanupDocumentBackups(retentionDays).catch(() => undefined);
        }
        return false;
      }

      const project = buildPspProjectFile(state);
      void ipcBridge.saveAutoSaveSession(project);
      const preferredName =
        state.currentProjectFileName ||
        (state.documents.length === 1 && state.documents[0]?.name
          ? state.documents[0].name
          : `PrintStudio-${state.layout.rows}x${state.layout.cols}`);
      const res = await ipcBridge
        .writeDocumentBackup({
          project,
          projectName: preferredName,
          retentionDays,
        })
        .catch(() => null);

      if (!res?.ok) {
        if (options?.force && !options?.silent) {
          state.addToast({
            type: 'error',
            title:
              state.settings.language === 'fa'
                ? 'ذخیره بکاپ خودکار ناموفق بود'
                : 'Automatic backup failed',
          });
        }
        return false;
      }

      lastAutoBackupRevision = workspaceBackupRevision;
      set({ lastAutoBackupAt: new Date().toISOString() });
      await get().refreshAutoBackupStatus().catch(() => undefined);
      if (options?.force && !options?.silent) {
        state.addToast({
          type: 'success',
          title:
            state.settings.language === 'fa'
              ? `بکاپ پروژه در پوشه Documents ذخیره شد`
              : 'Project backup saved to Documents folder',
          message: res.fileName || res.backupDir,
        });
      }
      return true;
    },

    cleanupAutoBackupsNow: async () => {
      const state = get();
      const retentionDays = Math.max(
        0,
        Math.min(3650, Math.round(state.settings.autoBackupRetentionDays ?? 7))
      );
      const res = await ipcBridge.cleanupDocumentBackups(retentionDays);
      await get().refreshAutoBackupStatus().catch(() => undefined);
      state.addToast({
        type: 'info',
        title:
          state.settings.language === 'fa'
            ? res.deletedCount > 0
              ? `${res.deletedCount} فایل بکاپ قدیمی پاک شد`
              : 'فایل بکاپ قدیمی‌تر از بازه تعیین‌شده وجود نداشت'
            : res.deletedCount > 0
              ? `Removed ${res.deletedCount} expired backup file(s)`
              : 'No expired backup files to remove',
      });
      return res.deletedCount;
    },

    refreshAutoBackupStatus: async () => {
      const status = await ipcBridge.getDocumentBackupStatus().catch(() => null);
      if (status) {
        set({
          autoBackupStatus: status,
          ...(status.latestSavedAt ? { lastAutoBackupAt: status.latestSavedAt } : {}),
        });
      }
    },

    openAutoBackupFolder: async () => {
      await ipcBridge.openDocumentBackupFolder().catch(() => false);
    },

    openPspProjectFile: async (file) => {
      const decodeRawField = (base64Value: unknown, legacyValue: unknown): Uint8Array | undefined => {
        if (typeof base64Value === 'string' && base64Value.length > 0) {
          const decoded = base64ToUint8Array(base64Value);
          if (decoded) return decoded;
        }
        if (legacyValue instanceof Uint8Array) return legacyValue;
        if (Array.isArray(legacyValue)) return new Uint8Array(legacyValue);
        if (legacyValue && typeof legacyValue === 'object') {
          const record = legacyValue as Record<string, unknown>;
          const keys = Object.keys(record)
            .map((k) => Number(k))
            .filter((k) => Number.isInteger(k) && k >= 0)
            .sort((a, b) => a - b);
          if (keys.length > 0) {
            const arr = new Uint8Array(keys.length);
            for (let idx = 0; idx < keys.length; idx++) {
              arr[idx] = Number(record[String(keys[idx])]) & 0xff;
            }
            return arr;
          }
        }
        return undefined;
      };

      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as PspProjectFile;
        if (!parsed.pages || !parsed.layout) {
          throw new Error('INVALID_PSP');
        }
        clearCrispPreviewCache();
        const restoredDocuments: SourceDocument[] = Array.isArray(parsed.documents)
          ? parsed.documents.map((rawDoc) => {
              const docObj = rawDoc as SerializedSourceDocument & {
                rawBytes?: unknown;
                preDeskewRawBytes?: unknown;
              };
              const {
                rawBytesBase64,
                preDeskewRawBytesBase64,
                rawBytes: legacyRaw,
                preDeskewRawBytes: legacyPre,
                ...rest
              } = docObj;
              const rawBytes = decodeRawField(rawBytesBase64, legacyRaw);
              const preDeskewRawBytes = decodeRawField(preDeskewRawBytesBase64, legacyPre);
              return {
                ...rest,
                ...(rawBytes ? { rawBytes } : {}),
                ...(preDeskewRawBytes ? { preDeskewRawBytes } : {}),
              };
            })
          : [];
        const docById = new Map(restoredDocuments.map((d) => [d.id, d]));
        const restoredPages: PageItem[] = parsed.pages.map((p) => {
          const ownerDoc = docById.get(p.documentId);
          let thumbnailDataUrl = p.thumbnailDataUrl;
          if ((!thumbnailDataUrl || thumbnailDataUrl.startsWith('blob:')) && ownerDoc?.fileType === 'image' && ownerDoc.rawBytes?.byteLength) {
            thumbnailDataUrl = `data:${ownerDoc.mimeType || 'image/png'};base64,${uint8ArrayToBase64(ownerDoc.rawBytes)}`;
          } else if (thumbnailDataUrl?.startsWith('blob:')) {
            thumbnailDataUrl = undefined;
          }
          if (thumbnailDataUrl) {
            globalThumbnailCache.set(p.id, thumbnailDataUrl);
          }
          return {
            ...p,
            ...(thumbnailDataUrl ? { thumbnailDataUrl } : { thumbnailDataUrl: undefined }),
          };
        });

        const previousMarginKey = marginKey(get());
        set((state) => {
          const loadedLayout: LayoutSettings = {
            ...parsed.layout,
            marginMode: parsed.layout.marginMode ?? 'custom',
            ...(Array.isArray(parsed.layout.rulerGuides)
              ? { rulerGuides: sanitizeRulerGuides(parsed.layout.rulerGuides) }
              : {}),
          };
          return {
            appMode: 'studio',
            layout: loadedLayout,
            printers: syncPrintersDuplex(state.printers, loadedLayout.duplexMode),
            effects: parsed.effects
              ? {
                  ...DEFAULT_EFFECTS,
                  ...parsed.effects,
                  shadowBalance: normalizeShadowBalance(
                    parsed.effects.shadowBalance ?? DEFAULT_SHADOW_BALANCE
                  ),
                }
              : DEFAULT_EFFECTS,
            watermark: parsed.watermark ?? getDefaultWatermarkSettings(),
            pageNumbering: parsed.pageNumbering ?? getDefaultPageNumberSettings(),
            // Overlays come from a file, so the two fields that decide *what a number counts* and *whether a
            // picture is repeated* are read through their own validators rather than trusted as written.
            overlays: Array.isArray(parsed.overlays)
              ? parsed.overlays.map((overlay) => overlay.kind === 'numbering'
                ? { ...overlay, ...sanitizeSequence(overlay.sequenceBasis, overlay.sequenceDirection) }
                : overlay)
              : [],
            selectedOverlayId: null, selectedOverlayIds: [], textEdit: null, activePageId: null, eraseTool: 'off', erasePending: null,
            documents: restoredDocuments,
            pages: restoredPages,
            bookmarks: parsed.bookmarks ?? [],
            activeSheetIndex: 0,
            sheetMeasurements: [],
            currentProjectFilePath: (() => {
              const maybePath = (file as File & { path?: unknown }).path;
              return typeof maybePath === 'string' && maybePath ? maybePath : null;
            })(),
            currentProjectFileName: file.name || null,
          };
        });
        if (get().layout.marginMode === 'printer' && marginKey(get()) === previousMarginKey) refreshPrinterMargins();
        syncCrispPreview();
        get().addToast({
          type: 'success',
          title:
            get().settings.language === 'fa'
              ? 'پروژه .prsp با موفقیت بازیابی شد'
              : 'Restored .prsp project session',
        });
      } catch {
        get().addToast({
          type: 'error',
          title:
            get().settings.language === 'fa'
              ? 'فایل پروژه .prsp معتبر نیست'
              : 'Invalid .prsp project file',
        });
      }
    },

    selectPrinter: (printerName, options) => {
      const state = get();
      const printer = state.printers.find((item) => item.name === printerName);
      if (!printer || !printer.activeProfile) {
        set({ selectedPrinterName: printerName, printerDiagnostics: null });
        return;
      }

      const saved = getSavedPrinterHardwareConfig(state.settings, printerName);
      const profile = mergeSavedHardwareIntoProfile(printer, saved);

      if (options?.preserveLayout) {
        const nextPrinters = state.printers.map((p) =>
          p.name === printerName ? { ...p, activeProfile: profile } : p
        );
        set({
          selectedPrinterName: printerName,
          printerDiagnostics: null,
          printers: nextPrinters,
          quickPrintCollate: profile.collate ?? true,
        });
        return;
      }

      const prevKey = marginKey(state);
      const paperSize = profile.paperSize ?? state.layout.paperSize;
      const opt =
        printer.capabilities.paperOptions?.find(
          (o) =>
            (profile.paperName && o.name.toLowerCase() === profile.paperName.toLowerCase()) ||
            o.id === paperSize
        ) ?? null;
      const stdDims = paperSize !== 'Custom' ? STANDARD_PAPER_SIZES[paperSize] : null;
      const wMm = profile.paperWidthMm ?? opt?.widthMm ?? stdDims?.widthMm;
      const hMm = profile.paperHeightMm ?? opt?.heightMm ?? stdDims?.heightMm;

      const nextDuplex: DuplexMode = profile.duplexMode ?? state.layout.duplexMode;
      const baseLayout: LayoutSettings = {
        ...state.layout,
        paperSize,
        orientation: profile.orientation ?? state.layout.orientation,
        duplexMode: nextDuplex,
        ...(wMm && hMm
          ? {
              customWidthMm: Math.min(wMm, hMm),
              customHeightMm: Math.max(wMm, hMm),
            }
          : {}),
      };
      const synced = syncDuplexOnLayoutAndPrinters(baseLayout, state.printers, nextDuplex);
      const nextPrinters = synced.printers.map((p) => {
        if (p.name === printerName) {
          return { ...p, activeProfile: { ...profile, duplexMode: nextDuplex } };
        }
        const otherSaved = getSavedPrinterHardwareConfig(state.settings, p.name);
        if (otherSaved?.duplexMode !== undefined && p.activeProfile.duplexMode !== otherSaved.duplexMode) {
          return { ...p, activeProfile: { ...p.activeProfile, duplexMode: otherSaved.duplexMode } };
        }
        return p;
      });
      set({
        selectedPrinterName: printerName,
        printerDiagnostics: null,
        layout: synced.layout,
        printers: nextPrinters,
        quickPrintCollate: profile.collate ?? true,
      });
      if (get().layout.marginMode === 'printer' && marginKey(get()) === prevKey) {
        refreshPrinterMargins();
      }
    },

    retryPrinters: async () => {
      if (get().isRefreshingPrinters) return;
      set({ isRefreshingPrinters: true });
      try {
        const rawPrinters = await ipcBridge.listPrinters();
        const currentSettings = get().settings;
        const printers = applySavedHardwareDefaultsToPrinters(
          rawPrinters.map(sanitizePrinterInfo),
          currentSettings
        );
        const selected = get().selectedPrinterName;
        const appDefaultKey = currentSettings.defaultPrinterName?.trim().toLowerCase() ?? '';
        const appDefaultName = appDefaultKey
          ? printers.find((p) => p.name.trim().toLowerCase() === appDefaultKey)?.name
          : undefined;
        const fallback = printers.some((p) => p.name === selected)
          ? selected
          : appDefaultName ?? printers.find((p) => p.isDefault)?.name ?? printers[0]?.name ?? '';
        set({
          printers,
          selectedPrinterName: fallback,
          printerServiceError: null,
          printerServiceNote: await safePrinterStatusNote(),
          isRefreshingPrinters: false,
        });
        // Always re-apply driver paper, tray, and orientation after refreshing the list.
        if (fallback) get().selectPrinter(fallback);
        get().addToast({
          type: printers.length ? 'info' : 'warning',
          title: get().settings.language === 'fa' ? 'فهرست پرینترها تازه شد' : 'Printer list refreshed',
          message: printers.length
            ? (get().settings.language === 'fa'
                ? `${printers.length} پرینتر از ویندوز خوانده شد.`
                : `Read ${printers.length} printer(s) from Windows.`)
            : (get().settings.language === 'fa'
                ? 'ویندوز هیچ پرینتری گزارش نکرد؛ بررسی کنید در «Printers & scanners» چیزی نصب باشد.'
                : 'Windows reported no printers installed.'),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const note = await safePrinterStatusNote();
        set({ printerServiceError: message, printerServiceNote: note, isRefreshingPrinters: false });
        get().addToast({
          type: 'error',
          title: get().settings.language === 'fa' ? 'خواندن فهرست پرینترها ناموفق بود' : 'Could not read the printer list',
          // A toast is the only thing many users read, so it carries the fix, not just the symptom.
          message: note ? `${message}\n${note}` : message,
        });
      }
    },

    openPrinterPreferences: async (printerName) => {
      const cleanName = printerName.trim();
      if (!cleanName || get().openingPrinterPrefsName) return;
      set({ openingPrinterPrefsName: cleanName });
      try {
        const rawPrinters = await ipcBridge.openPrinterPreferences(cleanName);
        const currentSettings = get().settings;
        const defaultKey = currentSettings.defaultPrinterName?.trim().toLowerCase() ?? '';
        const printers = rawPrinters.map((raw) => {
          const clean = sanitizePrinterInfo(raw);
          const prof = clean.activeProfile;
          const caps = clean.capabilities;
          // Ensure every active value reported by Windows Driver UI exists in capabilities so all app dropdowns show & select it.
          const nextTrays =
            prof.tray && !caps.supportedTrays.some((t) => t.toLowerCase() === prof.tray.toLowerCase())
              ? [prof.tray, ...caps.supportedTrays]
              : caps.supportedTrays;
          const nextMedia =
            prof.mediaType && !caps.supportedMediaTypes.some((m) => m.toLowerCase() === prof.mediaType.toLowerCase())
              ? [prof.mediaType, ...caps.supportedMediaTypes]
              : caps.supportedMediaTypes;
          const nextDpi =
            prof.dpi >= 72 && prof.dpi <= 9600 && !caps.supportedDpi.includes(prof.dpi)
              ? [...caps.supportedDpi, prof.dpi].sort((a, b) => a - b)
              : caps.supportedDpi;
          const nextPapers =
            prof.paperSize && !caps.supportedPapers.includes(prof.paperSize)
              ? [prof.paperSize, ...caps.supportedPapers]
              : caps.supportedPapers;
          let nextPaperOptions = caps.paperOptions;
          if (prof.paperWidthMm && prof.paperHeightMm && prof.paperWidthMm > 0 && prof.paperHeightMm > 0) {
            const pName = prof.paperName || prof.paperSize;
            const list = caps.paperOptions ? [...caps.paperOptions] : [];
            const exists = list.some(
              (o) =>
                o.name.toLowerCase() === pName.toLowerCase() ||
                (Math.abs(Math.min(o.widthMm, o.heightMm) - Math.min(prof.paperWidthMm!, prof.paperHeightMm!)) <= 1.5 &&
                  Math.abs(Math.max(o.widthMm, o.heightMm) - Math.max(prof.paperWidthMm!, prof.paperHeightMm!)) <= 1.5)
            );
            if (!exists) {
              list.unshift({
                id: prof.paperSize,
                name: pName,
                widthMm: Math.min(prof.paperWidthMm, prof.paperHeightMm),
                heightMm: Math.max(prof.paperWidthMm, prof.paperHeightMm),
              });
              nextPaperOptions = list;
            }
          }
          const nextStaples =
            prof.staple && !(caps.supportedStapleModes ?? []).some((v) => v.toLowerCase() === prof.staple!.toLowerCase())
              ? [prof.staple, ...(caps.supportedStapleModes ?? [])]
              : caps.supportedStapleModes;
          const nextPunches =
            prof.holePunch && !(caps.supportedHolePunchModes ?? []).some((v) => v.toLowerCase() === prof.holePunch!.toLowerCase())
              ? [prof.holePunch, ...(caps.supportedHolePunchModes ?? [])]
              : caps.supportedHolePunchModes;
          const nextFolds =
            prof.fold && !(caps.supportedFoldModes ?? []).some((v) => v.toLowerCase() === prof.fold!.toLowerCase())
              ? [prof.fold, ...(caps.supportedFoldModes ?? [])]
              : caps.supportedFoldModes;
          const nextBins =
            prof.outputBin && !(caps.supportedOutputBins ?? []).some((v) => v.toLowerCase() === prof.outputBin!.toLowerCase())
              ? [prof.outputBin, ...(caps.supportedOutputBins ?? [])]
              : caps.supportedOutputBins;
          const appIsDefault = defaultKey ? clean.name.trim().toLowerCase() === defaultKey : clean.isDefault;
          return {
            ...clean,
            isDefault: appIsDefault,
            capabilities: {
              ...caps,
              supportedPapers: nextPapers,
              ...(nextPaperOptions ? { paperOptions: nextPaperOptions } : {}),
              supportedTrays: nextTrays,
              supportedMediaTypes: nextMedia,
              supportedDpi: nextDpi,
              ...(nextStaples ? { supportedStapleModes: nextStaples, supportsStaple: true } : {}),
              ...(nextPunches ? { supportedHolePunchModes: nextPunches } : {}),
              ...(nextFolds ? { supportedFoldModes: nextFolds } : {}),
              ...(nextBins ? { supportedOutputBins: nextBins } : {}),
              ...(prof.borderless ? { supportsBorderless: true } : {}),
            },
          };
        });
        const targetLower = cleanName.toLowerCase();
        const refreshed = printers.find((p) => p.name.trim().toLowerCase() === targetLower);
        const currentDefaults = currentSettings.printerHardwareDefaults ?? {};
        const existingKey = findSavedPrinterConfigKey(currentDefaults, refreshed?.name ?? cleanName);
        let nextSettings = currentSettings;
        if (existingKey && currentDefaults[existingKey]) {
          const prevCfg = currentDefaults[existingKey];
          const keptFlags: SavedPrinterHardwareConfig = {
            ...(prevCfg.autoPortraitDuplex !== undefined ? { autoPortraitDuplex: prevCfg.autoPortraitDuplex } : {}),
            ...(prevCfg.preferDirectGdi !== undefined ? { preferDirectGdi: prevCfg.preferDirectGdi } : {}),
            ...(prevCfg.invertDuplexEdge !== undefined ? { invertDuplexEdge: prevCfg.invertDuplexEdge } : {}),
          };
          const nextMap = { ...currentDefaults };
          if (Object.keys(keptFlags).length > 0) {
            nextMap[existingKey] = keptFlags;
          } else {
            delete nextMap[existingKey];
          }
          nextSettings = {
            ...currentSettings,
            printerHardwareDefaults: nextMap,
          };
        }
        set({
          printers,
          ...(nextSettings !== currentSettings ? { settings: nextSettings } : {}),
        });
        if (nextSettings !== currentSettings) {
          void ipcBridge.saveSettings(nextSettings);
        }
        get().selectPrinter(refreshed?.name ?? cleanName);
        if (get().layout.marginMode === 'printer') {
          refreshPrinterMargins();
        }
        const isFa = get().settings.language === 'fa';
        const prof = refreshed?.activeProfile;
        const details: string[] = [];
        if (prof) {
          const paperLabel = prof.paperName || prof.paperSize;
          const orientLabel =
            prof.orientation === 'landscape'
              ? (isFa ? 'افقی' : 'Landscape')
              : (isFa ? 'عمودی' : 'Portrait');
          if (paperLabel) details.push(`${paperLabel} (${orientLabel})`);
          if (prof.duplexMode === 'long-edge') details.push(isFa ? 'دورو (لبه بلند)' : 'Duplex Long-Edge');
          else if (prof.duplexMode === 'short-edge') details.push(isFa ? 'دورو (لبه کوتاه)' : 'Duplex Short-Edge');
          else details.push(isFa ? 'یک‌رو' : 'Simplex');
          if (prof.tray) details.push(prof.tray);
          if (prof.dpi) details.push(`${prof.dpi} DPI`);
          details.push(
            prof.colorMode === 'monochrome'
              ? (isFa ? 'سیاه‌وسفید' : 'Grayscale')
              : (isFa ? 'رنگی' : 'Color')
          );
        }
        get().addToast({
          type: 'success',
          title: isFa
            ? 'تنظیمات درایور ویندوز در برنامه اعمال شد'
            : 'Windows Driver UI settings applied',
          message: details.length
            ? details.join(' · ')
            : isFa
              ? 'تمام تنظیمات از درایور ویندوز خوانده و در برنامه اعمال شد.'
              : 'All settings were read from Windows Driver UI and applied.',
        });
      } catch (error) {
        get().addToast({
          type: 'error',
          title: get().settings.language === 'fa' ? 'بازکردن تنظیمات پرینتر ناموفق بود' : 'Could not open printer preferences',
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        set({ openingPrinterPrefsName: null });
      }
    },

    diagnosePrinter: async (printerName, autoFixAction) => {
      const targetName = (printerName ?? get().selectedPrinterName ?? '').trim();
      if (!targetName) {
        set({ printerDiagnostics: null });
        return null;
      }
      set({ isDiagnosingPrinter: true });
      try {
        if (autoFixAction === 'open-preferences') {
          await get().openPrinterPreferences(targetName);
        }
        const result = await ipcBridge.diagnosePrinter(
          targetName,
          autoFixAction === 'open-preferences' ? undefined : autoFixAction
        );
        set((s) => ({
          printerDiagnostics: result,
          isDiagnosingPrinter: false,
          printProgress:
            s.printProgress?.stage === 'error' && s.printProgress.printerName === targetName
              ? { ...s.printProgress, diagnostics: result }
              : s.printProgress,
        }));
        if (autoFixAction && result) {
          const currentSettings = get().settings;
          const [refreshedPrinters, refreshedJobs] = await Promise.all([
            autoFixAction === 'open-preferences'
              ? Promise.resolve(null)
              : ipcBridge.listPrinters().catch(() => null),
            ipcBridge.listSpoolerJobs(targetName).catch(() => null),
          ]);
          set((s) => ({
            ...(refreshedPrinters
              ? {
                  printers: applySavedHardwareDefaultsToPrinters(
                    refreshedPrinters.map(sanitizePrinterInfo),
                    currentSettings
                  ),
                }
              : {}),
            ...(refreshedJobs ? { spoolerJobs: refreshedJobs } : {}),
            ...(result.sidecarRunning ? { printerServiceError: null } : {}),
          }));
          const isFa = get().settings.language === 'fa';
          get().addToast({
            type: result.isReady ? 'success' : 'info',
            title: isFa ? 'بررسی و عیب‌یابی پرینتر انجام شد' : 'Printer diagnostics updated',
            message: isFa ? result.summaryFa : result.summaryEn,
          });
        }
        return result;
      } catch (error) {
        set({ isDiagnosingPrinter: false });
        const message = error instanceof Error ? error.message : String(error);
        const isFa = get().settings.language === 'fa';
        get().addToast({
          type: 'error',
          title: isFa ? 'خطا در عیب‌یابی پرینتر' : 'Printer diagnostics failed',
          message,
        });
        return null;
      }
    },

    autoSelectBestPrinter: () => {
      const state = get();
      const needsColor = state.pages.some(
        (p) => p.selectedForPrint && p.colorProfile === 'color'
      ) && !state.effects.grayscale && !state.effects.blackAndWhite;
      const optimal = selectOptimalPrinter(
        state.printers,
        state.layout.paperSize,
        needsColor
      );
      if (optimal && optimal.name !== state.selectedPrinterName) {
        get().selectPrinter(optimal.name);
      }
    },

    updatePrinterProfile: async (printerName, profileOrPatch) => {
      profileSyncSeq.set(printerName, (profileSyncSeq.get(printerName) ?? 0) + 1);
      const state = get();
      const existing = state.printers.find((p) => p.name === printerName);
      const baseProfile: PrinterProfileSettings = existing?.activeProfile ?? {
        printerName,
        paperSize: state.layout.paperSize,
        paperName: state.layout.paperSize,
        paperWidthMm: state.layout.customWidthMm,
        paperHeightMm: state.layout.customHeightMm,
        tray: 'Auto Select',
        mediaType: 'Plain Paper',
        duplexMode: state.layout.duplexMode,
        orientation: state.layout.orientation,
        colorMode: 'color',
        dpi: 600,
        quality: 'normal',
        collate: true,
      };
      const nextProfile: PrinterProfileSettings = {
        ...baseProfile,
        ...profileOrPatch,
        printerName,
      };

      // Optimistically apply to printers and workspace sheet dimensions
      const hasDuplexPatch = profileOrPatch.duplexMode !== undefined;
      set((s) => {
        const updatedPrinters = s.printers.map((p) =>
          p.name === printerName
            ? { ...p, activeProfile: nextProfile }
            : hasDuplexPatch
              ? { ...p, activeProfile: { ...p.activeProfile, duplexMode: nextProfile.duplexMode } }
              : p
        );
        const nextActivePrinter = updatedPrinters.find((p) => p.name === printerName);
        const minMargins =
          s.selectedPrinterName === printerName
            ? resolvePrinterMinMargins(s.printerMargins, nextActivePrinter)
            : undefined;
        const nextMarginsMm =
          minMargins
            ? s.layout.marginMode === 'printer'
              ? { ...minMargins }
              : clampMarginsToMin(s.layout.marginsMm, minMargins)
            : s.layout.marginsMm;
        const nextBooklet =
          hasDuplexPatch &&
          s.layout.booklet &&
          (nextProfile.duplexMode === 'long-edge' || nextProfile.duplexMode === 'short-edge')
            ? { ...s.layout.booklet, duplexMode: nextProfile.duplexMode }
            : s.layout.booklet;
        const nextLayout: LayoutSettings =
          s.selectedPrinterName === printerName
            ? {
                ...s.layout,
                paperSize: nextProfile.paperSize,
                orientation: nextProfile.orientation,
                duplexMode: nextProfile.duplexMode,
                ...(nextBooklet !== s.layout.booklet ? { booklet: nextBooklet } : {}),
                marginsMm: nextMarginsMm,
                ...(nextProfile.paperWidthMm && nextProfile.paperHeightMm
                  ? {
                      customWidthMm: Math.min(nextProfile.paperWidthMm, nextProfile.paperHeightMm),
                      customHeightMm: Math.max(nextProfile.paperWidthMm, nextProfile.paperHeightMm),
                    }
                  : {}),
              }
            : hasDuplexPatch
              ? {
                  ...s.layout,
                  duplexMode: nextProfile.duplexMode,
                  ...(nextBooklet !== s.layout.booklet ? { booklet: nextBooklet } : {}),
                }
              : s.layout;
        let nextSettings = s.settings;
        if (hasDuplexPatch) {
          const currentDefaults = s.settings.printerHardwareDefaults ?? {};
          const existingKey = findSavedPrinterConfigKey(currentDefaults, printerName);
          if (
            existingKey &&
            currentDefaults[existingKey]?.duplexMode !== undefined &&
            currentDefaults[existingKey]?.duplexMode !== nextProfile.duplexMode
          ) {
            nextSettings = {
              ...s.settings,
              printerHardwareDefaults: {
                ...currentDefaults,
                [existingKey]: {
                  ...currentDefaults[existingKey],
                  duplexMode: nextProfile.duplexMode,
                },
              },
            };
          }
        }
        return {
          printers: updatedPrinters,
          ...(nextLayout !== s.layout ? { layout: nextLayout } : {}),
          ...(nextSettings !== s.settings ? { settings: nextSettings } : {}),
        };
      });

      if (hasDuplexPatch) {
        if (get().settings !== state.settings) {
          void ipcBridge.saveSettings(get().settings);
        }
        persistDuplexAcrossPrinters(get().printers, nextProfile.duplexMode, printerName);
      }

      try {
        const updated = sanitizePrinterInfo(
          await ipcBridge.updatePrinterProfile(printerName, nextProfile)
        );
        set((s) => ({
          printers: s.printers.map((p) =>
            p.name === printerName
              ? sanitizePrinterInfo({
                  ...updated,
                  activeProfile: {
                    ...updated.activeProfile,
                    ...nextProfile,
                    duplexMode: s.layout.duplexMode,
                  },
                })
              : p
          ),
        }));
      } catch {
        // Optimistic local profile still drives Quick Print & Dialog when IPC bridge is in browser preview
      }
    },

    applyRecommendedPdfPaper: () => {
      const state = get();
      const rec = detectPdfPaperRecommendation(state.documents, state.pages);
      if (!rec) return false;
      const std = STANDARD_PAPER_SIZES[rec.paperSize];
      const activePrinter =
        state.printers.find((p) => p.name === state.selectedPrinterName) ?? state.printers[0];
      if (activePrinter) {
        const driverOpts = activePrinter.capabilities.paperOptions?.length
          ? activePrinter.capabilities.paperOptions
          : (activePrinter.capabilities.supportedPapers ?? []).map((id) => {
              const d = id !== 'Custom' ? STANDARD_PAPER_SIZES[id] : std;
              return { id, name: String(id), widthMm: d.widthMm, heightMm: d.heightMm };
            });
        const matched = findDriverPaperOptionForPreset(rec.paperSize, driverOpts);
        void state.updatePrinterProfile(activePrinter.name, {
          paperSize: matched?.id ?? rec.paperSize,
          paperName: matched?.name ?? rec.paperSize,
          paperWidthMm: matched ? Math.min(matched.widthMm, matched.heightMm) : std.widthMm,
          paperHeightMm: matched ? Math.max(matched.widthMm, matched.heightMm) : std.heightMm,
          orientation: rec.orientation,
        });
      } else {
        state.updateLayout(
          {
            paperSize: rec.paperSize,
            customWidthMm: std.widthMm,
            customHeightMm: std.heightMm,
            orientation: rec.orientation,
          },
          true
        );
      }
      return true;
    },

    savePrinterHardwareDefault: async (printerName, patch) => {
      const cleanName = sanitizeDriverText(printerName).slice(0, 240);
      if (!cleanName) return;
      const sanitizedPatch = sanitizeSavedPrinterHardwareConfig(patch);
      const state = get();
      const currentMap = { ...(state.settings.printerHardwareDefaults ?? {}) };
      const existingKey = findSavedPrinterConfigKey(currentMap, cleanName) ?? cleanName;
      const matchedPrinter = state.printers.find(
        (p) => p.name.toLowerCase() === cleanName.toLowerCase()
      );
      const baseFromPrinter: SavedPrinterHardwareConfig = matchedPrinter
        ? {
            paperSize: matchedPrinter.activeProfile.paperSize,
            paperName: matchedPrinter.activeProfile.paperName,
            paperWidthMm: matchedPrinter.activeProfile.paperWidthMm,
            paperHeightMm: matchedPrinter.activeProfile.paperHeightMm,
            tray: matchedPrinter.activeProfile.tray,
            mediaType: matchedPrinter.activeProfile.mediaType,
            duplexMode: matchedPrinter.activeProfile.duplexMode,
            orientation: matchedPrinter.activeProfile.orientation,
            colorMode: matchedPrinter.activeProfile.colorMode,
            dpi: matchedPrinter.activeProfile.dpi,
            quality: matchedPrinter.activeProfile.quality,
            collate: matchedPrinter.activeProfile.collate,
            ...(matchedPrinter.activeProfile.staple ? { staple: matchedPrinter.activeProfile.staple } : {}),
            ...(matchedPrinter.activeProfile.outputBin ? { outputBin: matchedPrinter.activeProfile.outputBin } : {}),
            ...(matchedPrinter.activeProfile.holePunch ? { holePunch: matchedPrinter.activeProfile.holePunch } : {}),
            ...(matchedPrinter.activeProfile.fold ? { fold: matchedPrinter.activeProfile.fold } : {}),
            ...(matchedPrinter.activeProfile.borderless !== undefined ? { borderless: matchedPrinter.activeProfile.borderless } : {}),
          }
        : {};
      const nextEntry: SavedPrinterHardwareConfig = {
        ...baseFromPrinter,
        ...(currentMap[existingKey] ?? {}),
        ...sanitizedPatch,
      };
      currentMap[existingKey] = nextEntry;
      const nextSettings: AppSettings = {
        ...state.settings,
        printerHardwareDefaults: currentMap,
      };

      const nextPrinters = state.printers.map((p) => {
        if (p.name.toLowerCase() !== cleanName.toLowerCase()) return p;
        return {
          ...p,
          activeProfile: mergeSavedHardwareIntoProfile(p, nextEntry),
        };
      });
      const nextActivePrinter = nextPrinters.find(
        (p) => p.name.toLowerCase() === cleanName.toLowerCase()
      );
      const isSelected = state.selectedPrinterName.toLowerCase() === cleanName.toLowerCase();
      let nextLayout = state.layout;
      let nextCollate = state.quickPrintCollate;
      if (isSelected && nextActivePrinter) {
        const prof = nextActivePrinter.activeProfile;
        const nextBooklet =
          state.layout.booklet && (prof.duplexMode === 'long-edge' || prof.duplexMode === 'short-edge')
            ? { ...state.layout.booklet, duplexMode: prof.duplexMode }
            : state.layout.booklet;
        nextLayout = {
          ...state.layout,
          paperSize: prof.paperSize,
          orientation: prof.orientation,
          duplexMode: prof.duplexMode,
          ...(nextBooklet !== state.layout.booklet ? { booklet: nextBooklet } : {}),
          ...(prof.paperWidthMm && prof.paperHeightMm
            ? {
                customWidthMm: Math.min(prof.paperWidthMm, prof.paperHeightMm),
                customHeightMm: Math.max(prof.paperWidthMm, prof.paperHeightMm),
              }
            : {}),
        };
        nextCollate = prof.collate ?? state.quickPrintCollate;
      }

      set({
        settings: nextSettings,
        printers: nextPrinters,
        ...(nextLayout !== state.layout ? { layout: nextLayout } : {}),
        ...(nextCollate !== state.quickPrintCollate ? { quickPrintCollate: nextCollate } : {}),
      });
      void ipcBridge.saveSettings(nextSettings);
      if (matchedPrinter && nextActivePrinter) {
        try {
          await ipcBridge.updatePrinterProfile(matchedPrinter.name, nextActivePrinter.activeProfile);
        } catch {
          // Local Settings persistence remains authoritative even without desktop sidecar
        }
      }
    },

    resetPrinterHardwareDefault: (printerName) => {
      const cleanName = sanitizeDriverText(printerName).slice(0, 240);
      if (!cleanName) return;
      const state = get();
      const currentMap = { ...(state.settings.printerHardwareDefaults ?? {}) };
      const existingKey = findSavedPrinterConfigKey(currentMap, cleanName);
      if (!existingKey) return;
      delete currentMap[existingKey];
      const nextSettings: AppSettings = {
        ...state.settings,
        printerHardwareDefaults: currentMap,
      };
      set({ settings: nextSettings });
      void ipcBridge.saveSettings(nextSettings);
    },

    setAppDefaultPrinter: async (printerName) => {
      const cleanName = sanitizeDriverText(printerName).slice(0, 240);
      if (!cleanName) return;
      const state = get();
      const nextSettings: AppSettings = {
        ...state.settings,
        defaultPrinterName: cleanName,
      };
      const nextPrinters = applySavedHardwareDefaultsToPrinters(state.printers, nextSettings);
      set({
        settings: nextSettings,
        printers: nextPrinters,
      });
      void ipcBridge.saveSettings(nextSettings);
      const matched = nextPrinters.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
      if (matched) {
        get().selectPrinter(matched.name);
      }
    },

    togglePrinterAutoPortraitDuplex: (printerName, enabled) => {
      const cleanName = sanitizeDriverText(printerName).slice(0, 240);
      if (!cleanName) return;
      const current = isPrinterAutoPortraitDuplexEnabled(get().settings, cleanName);
      const nextValue = enabled === undefined ? !current : Boolean(enabled);
      void get().savePrinterHardwareDefault(cleanName, { autoPortraitDuplex: nextValue });
    },

    setDefaultPrinter: async (printerName) => {
      const state = get();
      const nextSettings: AppSettings = {
        ...state.settings,
        defaultPrinterName: printerName,
      };
      set({ settings: nextSettings });
      void ipcBridge.saveSettings(nextSettings);
      const rawPrinters = await ipcBridge.listPrinters().catch(() => state.printers);
      const printers = applySavedHardwareDefaultsToPrinters(
        rawPrinters.map(sanitizePrinterInfo),
        nextSettings
      );
      const previousName = get().selectedPrinterName;
      set({ printers, selectedPrinterName: printerName });
      get().selectPrinter(printerName);
      if (previousName === printerName) refreshPrinterMargins();
    },

    submitPrintJob: async (request, options) => {
      if (get().textEdit) get().finishTextEdit();
      const state = get();
      const isFa = state.settings.language === 'fa';
      const printerName = request?.printerName?.trim();

      if (!printerName) {
        state.addToast({
          type: 'error',
          title: isFa ? 'پرینتر مقصد انتخاب نشده است' : 'No target printer selected',
          message: isFa
            ? 'لطفاً یک پرینتر متصل ویندوز را از لیست انتخاب کنید.'
            : 'Please select an installed Windows printer first.',
        });
        return;
      }

      const selectedPages = state.pages.filter((p) => p.selectedForPrint);
      const highlighted = state.pages.find((p) => p.isHighlighted);
      let targetPages = selectedPages;

      if (request.pageRangeMode === 'current-page') {
        const allSheets = computeImpositionSheets(selectedPages, state.layout);
        const activeSheet = allSheets[Math.min(state.activeSheetIndex, Math.max(0, allSheets.length - 1))];
        const sheetPages = (activeSheet?.cells ?? [])
          .map((c) => c.page)
          .filter((p): p is PageItem => Boolean(p));
        targetPages = sheetPages.length > 0 ? sheetPages : highlighted ? [highlighted] : selectedPages.slice(0, 1);
      } else if (request.pageRangeMode === 'custom-range') {
        const indices = parsePageRangeText(request.customRangeText || '', selectedPages.length);
        targetPages = indices
          .map((idx) => selectedPages[idx - 1])
          .filter((p): p is PageItem => Boolean(p));
      }

      if (targetPages.length === 0) {
        state.addToast({
          type: 'error',
          title: isFa ? 'صفحه‌ای برای چاپ یافت نشد' : 'No pages selected to print',
          message: isFa
            ? 'حداقل یک صفحه یا محدوده معتبر برای ارسال به چاپگر انتخاب کنید.'
            : 'Select at least one valid page or range before printing.',
        });
        return;
      }

      const targetPrinter = state.printers.find((p) => p.name === printerName);
      const profile = targetPrinter?.activeProfile;
      const bookletMode = state.layout.booklet?.enabled === true;
      const posterMode = !bookletMode && state.layout.poster?.enabled === true;
      const effectivePaperSize = posterMode
        ? state.layout.paperSize
        : request.paperSize ?? profile?.paperSize ?? state.layout.paperSize;
      const effectiveOrientation = bookletMode
        ? 'landscape'
        : posterMode
          ? state.layout.orientation
          : request.orientation ?? profile?.orientation ?? state.layout.orientation;
      const effectiveDuplex = bookletMode
        ? state.layout.booklet!.duplexMode
        : posterMode
          ? 'none'
          : request.duplexMode ?? profile?.duplexMode ?? state.layout.duplexMode;
      const matchesStdPaper = (w?: number, h?: number) => {
        if (effectivePaperSize === 'Custom' || typeof w !== 'number' || typeof h !== 'number') {
          return false;
        }
        const std = STANDARD_PAPER_SIZES[effectivePaperSize];
        return (
          Math.abs(Math.min(w, h) - std.widthMm) <= 2.2 &&
          Math.abs(Math.max(w, h) - std.heightMm) <= 2.2
        );
      };
      const reqDimsMm =
        !posterMode &&
        typeof request.paperWidthMm === 'number' &&
        typeof request.paperHeightMm === 'number' &&
        (effectivePaperSize === 'Custom' || matchesStdPaper(request.paperWidthMm, request.paperHeightMm))
          ? {
              widthMm: Math.min(request.paperWidthMm, request.paperHeightMm),
              heightMm: Math.max(request.paperWidthMm, request.paperHeightMm),
            }
          : null;
      const profileDimsMm =
        !posterMode &&
        typeof profile?.paperWidthMm === 'number' &&
        typeof profile?.paperHeightMm === 'number' &&
        (effectivePaperSize === 'Custom' || matchesStdPaper(profile.paperWidthMm, profile.paperHeightMm))
          ? {
              widthMm: Math.min(profile.paperWidthMm, profile.paperHeightMm),
              heightMm: Math.max(profile.paperWidthMm, profile.paperHeightMm),
            }
          : null;
      const resolvedPaperDimsMm = reqDimsMm ?? profileDimsMm;
      const dims = getSheetDimensionsMm({
        ...state.layout,
        paperSize: effectivePaperSize,
        orientation: effectiveOrientation,
        ...(resolvedPaperDimsMm
          ? {
              customWidthMm: resolvedPaperDimsMm.widthMm,
              customHeightMm: resolvedPaperDimsMm.heightMm,
            }
          : {}),
      });

      const effectiveMirrorPrint = request.mirrorPrint ?? Boolean(state.layout.mirrorPrint);
      const printLayout: LayoutSettings = {
        ...state.layout,
        paperSize: effectivePaperSize,
        orientation: effectiveOrientation,
        duplexMode: effectiveDuplex,
        mirrorPrint: effectiveMirrorPrint,
        ...(resolvedPaperDimsMm
          ? {
              customWidthMm: resolvedPaperDimsMm.widthMm,
              customHeightMm: resolvedPaperDimsMm.heightMm,
            }
          : {}),
      };

      const rawEstimatedSheets = computeImpositionSheets(targetPages, printLayout);
      const autoPortraitEnabled =
        request.autoPortraitDuplex ?? isPrinterAutoPortraitDuplexEnabled(state.settings, printerName);
      const preferDirectGdi =
        request.preferDirectGdi ?? isPrinterPreferDirectGdiEnabled(state.settings, printerName);
      const invertDuplexEdge =
        request.invertDuplexEdge ?? isPrinterInvertDuplexEdgeEnabled(state.settings, printerName);
      const cellsRotatedLandscape = detectCellsMostlyRotatedLandscape(rawEstimatedSheets, printLayout);
      const autoDuplexPlan = resolveAutoPortraitDuplexPlan({
        sheetWidthMm: dims.widthMm,
        sheetHeightMm: dims.heightMm,
        requestedDuplex: effectiveDuplex,
        autoPortraitDuplex: autoPortraitEnabled,
        cellsRotatedLandscape,
        invertDuplexEdge,
      });

      const basePaperWidthMm = posterMode
        ? Math.min(dims.widthMm, dims.heightMm)
        : resolvedPaperDimsMm?.widthMm ?? Math.min(dims.widthMm, dims.heightMm);
      const basePaperHeightMm = posterMode
        ? Math.max(dims.widthMm, dims.heightMm)
        : resolvedPaperDimsMm?.heightMm ?? Math.max(dims.widthMm, dims.heightMm);

      const safePaperName = posterMode
        ? effectivePaperSize
        : resolveCompatiblePrintPaperName({
            paperSize: effectivePaperSize,
            candidateName: request.paperName ?? profile?.paperName,
            widthMm: autoDuplexPlan.active ? autoDuplexPlan.driverPaperWidthMm : basePaperWidthMm,
            heightMm: autoDuplexPlan.active ? autoDuplexPlan.driverPaperHeightMm : basePaperHeightMm,
            paperOptions: targetPrinter?.capabilities.paperOptions,
          });

      const finalRequest: PrintJobRequest = {
        ...request,
        printerName,
        paperSize: effectivePaperSize,
        paperName: safePaperName,
        paperWidthMm: autoDuplexPlan.active ? autoDuplexPlan.driverPaperWidthMm : basePaperWidthMm,
        paperHeightMm: autoDuplexPlan.active ? autoDuplexPlan.driverPaperHeightMm : basePaperHeightMm,
        orientation: autoDuplexPlan.active ? autoDuplexPlan.driverOrientation : effectiveOrientation,
        tray: request.tray || profile?.tray || 'Auto Select',
        mediaType: request.mediaType ?? profile?.mediaType ?? 'Plain Paper',
        dpi: request.dpi || profile?.dpi || 600,
        quality: request.quality ?? profile?.quality ?? 'normal',
        duplexMode: autoDuplexPlan.driverDuplexMode,
        staple: request.staple ?? profile?.staple,
        outputBin: request.outputBin ?? profile?.outputBin,
        holePunch: request.holePunch ?? profile?.holePunch,
        fold: request.fold ?? profile?.fold,
        borderless: request.borderless ?? profile?.borderless,
        mirrorPrint: effectiveMirrorPrint,
        autoPortraitDuplex: autoPortraitEnabled,
        preferDirectGdi,
        invertDuplexEdge,
        ...(autoDuplexPlan.detectedDirection
          ? { autoDetectedDuplexDirection: autoDuplexPlan.detectedDirection }
          : {}),
      };

      const runId = ++printRunSequence;
      activePrintRunId = runId;
      activeSpoolerJob = null;
      const effectiveEstimatedDuplex = printLayout.booklet?.enabled
        ? printLayout.booklet.duplexMode
        : printLayout.poster?.enabled
          ? 'none'
          : printLayout.duplexMode;
      const estimatedSheets = Math.max(
        1,
        stripTrailingEmptyDuplexSides(rawEstimatedSheets, effectiveEstimatedDuplex).length
      );

      set({
        isExportingPdf: true,
        exportProgress: 6,
        showPrintModal: false,
        pendingDuplexPrint: null,
        printProgress: {
          active: true,
          jobTitle: finalRequest.jobTitle || 'PrintStudio Document',
          printerName,
          stage: 'preparing',
          percent: 6,
          currentSheet: 0,
          totalSheets: estimatedSheets,
          paperSize: finalRequest.paperName || effectivePaperSize,
          paperWidthMm: Math.round(basePaperWidthMm),
          paperHeightMm: Math.round(basePaperHeightMm),
          retryRequest: finalRequest,
          diagnostics: null,
        },
      });
      ipcBridge.reportTaskProgress({ active: true, percent: 6, mode: 'normal' });

      const ensureNotCanceled = () => {
        if (canceledPrintRuns.has(runId)) {
          throw new Error('PRINT_CANCELED');
        }
      };

      try {
        ensureNotCanceled();

        const { exportImposedPdf, renderPdfToSheetPngs } = await import('../engine/pdfService');
        let imposedPdfBytes = await exportImposedPdf({
          documents: state.documents,
          pages: targetPages.map((p) => ({ ...p, selectedForPrint: true })),
          layout: printLayout,
          effects: state.effects,
          watermark: state.watermark,
          pageNumbering: state.pageNumbering,
          overlays: state.overlays,
          allPages: state.pages,
          bookmarks: state.bookmarks,
          language: state.settings.language,
          userName: state.settings.userName,
          forcePortraitSheetOrientation: autoDuplexPlan.rotateLandscapePdfToPortrait,
          onProgress: (percent) => {
            if (canceledPrintRuns.has(runId)) return;
            const nextPct = Math.max(10, Math.round(percent * 0.5));
            ipcBridge.reportTaskProgress({ active: true, percent: nextPct, mode: 'normal' });
            set((s) => ({
              exportProgress: nextPct,
              printProgress:
                activePrintRunId === runId && s.printProgress
                  ? { ...s.printProgress, stage: 'preparing', percent: nextPct }
                  : s.printProgress,
            }));
          },
        });
        ensureNotCanceled();

        // Apply sheet-level Odd/Even & Reverse filters directly on the imposed PDF sheets
        if (finalRequest.oddEvenFilter !== 'all' || finalRequest.reverseOrder) {
          const { PDFDocument } = await import('pdf-lib');
          const srcPdf = await PDFDocument.load(imposedPdfBytes, {
            ignoreEncryption: true,
            throwOnInvalidObject: false,
            updateMetadata: false,
          });
          const filteredPdf = await PDFDocument.create();
          let sheetIndices = Array.from({ length: srcPdf.getPageCount() }, (_, i) => i);
          if (finalRequest.oddEvenFilter === 'odd') {
            sheetIndices = sheetIndices.filter((i) => (i + 1) % 2 === 1);
          } else if (finalRequest.oddEvenFilter === 'even') {
            sheetIndices = sheetIndices.filter((i) => (i + 1) % 2 === 0);
          }
          if (finalRequest.reverseOrder) {
            sheetIndices = sheetIndices.slice().reverse();
          }
          if (sheetIndices.length === 0) {
            throw new Error(
              isFa
                ? 'پس از اعمال فیلتر فرد/زوج هیچ شیتی برای چاپ باقی نماند.'
                : 'No sheets remain after applying Odd/Even filter.'
            );
          }
          const copied = await filteredPdf.copyPages(srcPdf, sheetIndices);
          for (const page of copied) filteredPdf.addPage(page);
          imposedPdfBytes = await filteredPdf.save();
        }
        ensureNotCanceled();

        ipcBridge.reportTaskProgress({ active: true, percent: 55, mode: 'normal' });
        set((s) => ({
          exportProgress: 55,
          printProgress:
            activePrintRunId === runId && s.printProgress
              ? { ...s.printProgress, stage: 'rendering', percent: 55 }
              : s.printProgress,
        }));

        const sheetPngs = await renderPdfToSheetPngs(
          imposedPdfBytes,
          finalRequest.dpi,
          (rendered, total) => {
            if (activePrintRunId !== runId || canceledPrintRuns.has(runId)) return;
            const nextPct = 55 + Math.round((rendered / Math.max(1, total)) * 32);
            ipcBridge.reportTaskProgress({ active: true, percent: nextPct, mode: 'normal' });
            set((s) => ({
              exportProgress: nextPct,
              printProgress: s.printProgress
                ? {
                    ...s.printProgress,
                    stage: 'rendering',
                    percent: nextPct,
                    currentSheet: rendered,
                    totalSheets: total,
                  }
                : null,
            }));
          },
          () => canceledPrintRuns.has(runId),
          targetPrinter?.isVirtual
            ? { format: 'png' }
            : { format: 'jpeg', jpegQuality: 0.94 }
        );
        ensureNotCanceled();

        const totalSheetSides = Math.max(
          1,
          sheetPngs.length || estimatedSheets
        );
        ipcBridge.reportTaskProgress({ active: true, percent: 92, mode: 'normal' });
        set((s) => ({
          exportProgress: 92,
          printProgress:
            activePrintRunId === runId && s.printProgress
              ? {
                  ...s.printProgress,
                  stage: 'sending',
                  percent: 92,
                  currentSheet: totalSheetSides,
                  totalSheets: totalSheetSides,
                }
              : s.printProgress,
        }));

        const job = await ipcBridge.submitPrintJob(
          finalRequest,
          totalSheetSides,
          imposedPdfBytes,
          sheetPngs
        );
        activeSpoolerJob = { printerName, jobId: job.jobId };

        if (canceledPrintRuns.has(runId)) {
          await ipcBridge
            .controlSpoolerJob(printerName, job.jobId, 'cancel')
            .catch(() => undefined);
          throw new Error('PRINT_CANCELED');
        }

        ipcBridge.reportTaskProgress({ active: true, percent: 100, mode: 'normal' });
        set((s) => ({
          spoolerJobs: s.spoolerJobs.some((j) => j.jobId === job.jobId)
            ? s.spoolerJobs
            : [job, ...s.spoolerJobs],
          showPrintModal: false,
          quickPrintCopies: 1,
          printProgress:
            activePrintRunId === runId && s.printProgress
              ? {
                  ...s.printProgress,
                  stage: 'completed',
                  percent: 100,
                  currentSheet: totalSheetSides,
                  totalSheets: totalSheetSides,
                  spoolerJobId: job.jobId,
                }
              : s.printProgress,
        }));

        // Refresh spooler queue asynchronously so completion feedback never stalls.
        void ipcBridge
          .listSpoolerJobs(printerName)
          .then((refreshedJobs) => {
            const mergedJobs = refreshedJobs.some((j) => j.jobId === job.jobId)
              ? refreshedJobs
              : [job, ...refreshedJobs];
            set({ spoolerJobs: mergedJobs });
          })
          .catch(() => undefined);

        state.addToast({
          type: 'success',
          title: isFa
            ? `کار چاپ #${job.jobId} به «${printerName}» ارسال شد`
            : `Print job #${job.jobId} sent to "${printerName}"`,
          message: isFa
            ? `${totalSheetSides} شیت • ${finalRequest.copies} کپی • سینی: ${finalRequest.tray} • کاغذ: ${finalRequest.paperName || effectivePaperSize}`
            : `${totalSheetSides} sheet(s) • ${finalRequest.copies} cop${finalRequest.copies === 1 ? 'y' : 'ies'} • Tray: ${finalRequest.tray}`,
        });

        setTimeout(() => {
          const cur = get().printProgress;
          if (activePrintRunId === runId && cur?.stage === 'completed') {
            ipcBridge.reportTaskProgress({ active: false, percent: 0 });
            set({ printProgress: null });
          }
        }, 1800);
      } catch (error) {
        const wasCanceled =
          canceledPrintRuns.has(runId) ||
          (error instanceof Error && error.message === 'PRINT_CANCELED');
        if (wasCanceled) {
          ipcBridge.reportTaskProgress({ active: false, percent: 0 });
          if (activePrintRunId === runId) {
            set({ printProgress: null });
          }
        } else {
          const message = error instanceof Error ? error.message : String(error);
          const failureDiag = await ipcBridge.diagnosePrinter(printerName).catch(() => null);
          ipcBridge.reportTaskProgress({
            active: true,
            percent: get().printProgress?.percent || 92,
            mode: 'error',
          });
          set((s) => ({
            ...(failureDiag ? { printerDiagnostics: failureDiag } : {}),
            printProgress:
              activePrintRunId === runId && s.printProgress
                ? {
                    ...s.printProgress,
                    stage: 'error',
                    errorMessage: message,
                    retryRequest: finalRequest,
                    diagnostics: failureDiag,
                  }
                : s.printProgress,
          }));
          state.addToast({
            type: 'error',
            title: isFa ? 'ارسال به پرینتر ناموفق بود' : 'Print submission failed',
            message,
          });
        }
      } finally {
        canceledPrintRuns.delete(runId);
        if (activePrintRunId === runId) {
          activeSpoolerJob = null;
        }
        set({ isExportingPdf: false, exportProgress: 0 });
      }
    },

    setQuickPrintCopies: (copies) => {
      const state = get();
      const targetPrinter =
        state.printers.find((p) => p.name === state.selectedPrinterName) ??
        state.printers.find((p) => p.isDefault) ??
        state.printers[0];
      const maxCopies = targetPrinter?.capabilities.maxCopies ?? 999;
      const numeric = Number.isFinite(copies) ? Math.round(copies) : 1;
      set({ quickPrintCopies: Math.max(1, Math.min(maxCopies, numeric)) });
    },

    setQuickPrintCollate: (collate) => {
      const state = get();
      const nextCollate = Boolean(collate);
      const targetPrinter =
        state.printers.find((p) => p.name === state.selectedPrinterName) ??
        state.printers.find((p) => p.isDefault) ??
        state.printers[0];
      set((s) => ({
        quickPrintCollate: nextCollate,
        printers: targetPrinter
          ? s.printers.map((p) =>
              p.name === targetPrinter.name
                ? { ...p, activeProfile: { ...p.activeProfile, collate: nextCollate } }
                : p
            )
          : s.printers,
      }));
      if (targetPrinter) {
        void state.updatePrinterProfile(targetPrinter.name, { collate: nextCollate });
      }
    },

    silentPrintNow: async () => {
      const state = get();
      const targetPrinter =
        state.printers.find((p) => p.name === state.selectedPrinterName) ??
        state.printers.find((p) => p.isDefault) ??
        state.printers[0];
      const printerName = targetPrinter?.name ?? '';
      const profile = targetPrinter?.activeProfile;
      const effectiveDuplex = state.layout.booklet?.enabled
        ? state.layout.booklet.duplexMode
        : (profile?.duplexMode ?? state.layout.duplexMode);
      const maxCopies = targetPrinter?.capabilities.maxCopies ?? 999;
      const copies = Math.max(
        1,
        Math.min(maxCopies, Math.round(state.quickPrintCopies) || 1)
      );
      const supportsCollate = targetPrinter?.capabilities.supportsCollate !== false;

      const request: PrintJobRequest = {
        printerName,
        jobTitle: state.documents[0]?.name ?? 'PrintStudio Direct Job',
        copies,
        collate: supportsCollate ? state.quickPrintCollate : false,
        pageRangeMode: 'all-selected',
        customRangeText: '',
        oddEvenFilter: 'all',
        reverseOrder: false,
        duplexMode: effectiveDuplex,
        scaleMode: 'fit',
        dpi: profile?.dpi ?? 600,
        colorMode:
          state.effects.grayscale ||
          state.effects.blackAndWhite ||
          profile?.colorMode === 'monochrome'
            ? 'bw'
            : 'color',
        tray: profile?.tray ?? 'Auto Select',
        silent: true,
        paperSize: profile?.paperSize ?? state.layout.paperSize,
        paperName: profile?.paperName,
        paperWidthMm: profile?.paperWidthMm,
        paperHeightMm: profile?.paperHeightMm,
        orientation: profile?.orientation ?? state.layout.orientation,
        mediaType: profile?.mediaType,
        quality: profile?.quality,
        staple: profile?.staple,
        outputBin: profile?.outputBin,
        holePunch: profile?.holePunch,
        fold: profile?.fold,
        borderless: profile?.borderless,
        mirrorPrint: Boolean(state.layout.mirrorPrint),
      };

      const hasPages = state.pages.some((p) => p.selectedForPrint);
      if (printerName && hasPages && effectiveDuplex !== 'none') {
        set({ pendingDuplexPrint: request });
        return;
      }

      await state.submitPrintJob(request);
    },

    confirmDuplexPrint: async (override) => {
      const pending = get().pendingDuplexPrint;
      if (!pending) return;
      const merged: PrintJobRequest = {
        ...pending,
        ...override,
      };
      set({ pendingDuplexPrint: null });
      if (
        merged.printerName &&
        (override?.orientation || override?.duplexMode)
      ) {
        await get().updatePrinterProfile(merged.printerName, {
          ...(override.orientation ? { orientation: override.orientation } : {}),
          ...(override.duplexMode ? { duplexMode: override.duplexMode } : {}),
        });
      }
      await get().submitPrintJob(merged);
    },

    dismissDuplexPrint: () => {
      set({ pendingDuplexPrint: null });
    },

    cancelActivePrintJob: async () => {
      const state = get();
      const isFa = state.settings.language === 'fa';
      const runId = activePrintRunId;
      if (runId > 0) {
        canceledPrintRuns.add(runId);
      }
      if (state.printProgress) {
        set({
          printProgress: {
            ...state.printProgress,
            stage: 'canceling',
          },
        });
      }
      const spoolTarget = activeSpoolerJob;
      if (spoolTarget) {
        try {
          const jobs = await ipcBridge.controlSpoolerJob(
            spoolTarget.printerName,
            spoolTarget.jobId,
            'cancel'
          );
          set({ spoolerJobs: jobs });
        } catch {
          // Best-effort spooler cancel
        }
        activeSpoolerJob = null;
      }
      ipcBridge.reportTaskProgress({ active: false, percent: 0 });
      set({
        printProgress: null,
        isExportingPdf: false,
        exportProgress: 0,
      });
      get().addToast({
        type: 'warning',
        title: isFa ? 'چاپ توسط کاربر لغو شد' : 'Print job canceled',
        message: spoolTarget
          ? isFa
            ? `درخواست لغو کار #${spoolTarget.jobId} به اسپولر ارسال شد.`
            : `Cancel request sent for spooler job #${spoolTarget.jobId}.`
          : isFa
            ? 'فرآیند آماده‌سازی و ارسال چاپ متوقف گردید.'
            : 'Print preparation was stopped before sending.',
      });
    },

    retryLastPrintJob: async (options) => {
      const retryReq = get().printProgress?.retryRequest;
      if (!retryReq) return;
      ipcBridge.reportTaskProgress({ active: false, percent: 0 });
      await get().submitPrintJob(retryReq, options);
    },

    closePrintProgress: () => {
      ipcBridge.reportTaskProgress({ active: false, percent: 0 });
      set({ printProgress: null });
    },

    controlSpoolerJob: async (printerName, jobId, action, priority) => {
      const jobs = await ipcBridge.controlSpoolerJob(
        printerName,
        jobId,
        action,
        priority
      );
      set({ spoolerJobs: jobs });
    },

    purgePrinterQueue: async (printerName) => {
      const jobs = await ipcBridge.purgePrinterQueue(printerName);
      const printers = await ipcBridge.listPrinters();
      set({ spoolerJobs: jobs, printers });
      get().addToast({
        type: 'info',
        title:
          get().settings.language === 'fa'
            ? `صف چاپ پرینتر «${printerName}» پاک‌سازی شد`
            : `Purged print queue for "${printerName}"`,
      });
    },

    setAppMode: (mode) => set({ appMode: mode }),

    updateTicketConfig: (patch) =>
      set((state) => ({
        ticketConfig:
          typeof patch === 'function'
            ? patch(state.ticketConfig)
            : { ...state.ticketConfig, ...patch },
      })),

    resetTicketConfig: () =>
      set({
        ticketConfig: createDefaultTicketConfig(),
      }),

    setTicketSelectedSourcePageId: (pageId) =>
      set({ ticketSelectedSourcePageId: pageId }),

    importTicketSourceFiles: async (files) => {
      if (!files.length) return;
      const autoDeskew = get().settings.autoDeskewOnImport ?? false;
      const { importFilesBatch } = await import('../engine/pdfService');
      const result = await importFilesBatch([files[0]], undefined, { autoDeskew });
      const isFa = get().settings.language === 'fa';
      if (result.documents.length > 0 && result.pages.length > 0) {
        const doc = result.documents[0];
        const docPages = result.pages
          .filter((p) => p.documentId === doc.id)
          .map((p, idx) => ({ ...p, selectedForPrint: true, isHighlighted: idx === 0 }));
        set({
          ticketSourceDocument: doc,
          ticketSourcePages: docPages,
          ticketSelectedSourcePageId: docPages[0]?.id ?? null,
        });
        get().addToast({
          type: 'success',
          title: isFa
            ? `فرم «${doc.name}» (${docPages.length} صفحه) بارگذاری شد`
            : `Loaded form "${doc.name}" (${docPages.length} page${docPages.length > 1 ? 's' : ''})`,
        });
      }
      for (const err of result.errors) {
        get().addToast({
          type: 'error',
          title: isFa ? err.reasonFa : err.reasonEn,
          message: isFa ? err.solutionFa : err.solutionEn,
        });
      }
    },

    useStudioActivePageAsTicketSource: () => {
      const state = get();
      const isFa = state.settings.language === 'fa';
      const activePage =
        state.pages.find((p) => p.id === state.activePageId) ??
        state.pages.find((p) => p.isHighlighted) ??
        state.pages[0];
      if (!activePage) {
        state.addToast({
          type: 'warning',
          title: isFa ? 'صفحه‌ای در استودیو انتخاب نشده است' : 'No page available in Studio',
        });
        return false;
      }
      const sourceDoc = state.documents.find((d) => d.id === activePage.documentId) ?? null;
      const docPages = sourceDoc
        ? state.pages.filter((p) => p.documentId === sourceDoc.id)
        : [activePage];
      const uniquePages = docPages.filter(
        (page, index, arr) =>
          arr.findIndex((p) => p.sourcePageNumber === page.sourcePageNumber && p.id === page.id) === index
      );
      const docForTicket: SourceDocument = sourceDoc ?? {
        id: activePage.documentId,
        name: activePage.documentName,
        filePath: activePage.documentName,
        fileSize: 0,
        fileType: 'pdf',
        mimeType: 'application/pdf',
        pageCount: 1,
        createdAt: new Date().toISOString(),
      };
      set({
        ticketSourceDocument: docForTicket,
        ticketSourcePages: uniquePages.length > 0 ? uniquePages : [activePage],
        ticketSelectedSourcePageId: activePage.id,
      });
      state.addToast({
        type: 'success',
        title: isFa
          ? `فرم فعلی استودیو (${activePage.documentName}) برای شماره‌گذاری انتخاب شد`
          : `Using Studio page (${activePage.documentName}) as ticket form`,
      });
      return true;
    },

    clearTicketSource: () =>
      set({
        ticketSourceDocument: null,
        ticketSourcePages: [],
        ticketSelectedSourcePageId: null,
      }),

    generateTicketSheetsToStudio: () => {
      if (get().textEdit) get().finishTextEdit();
      const state = get();
      const isFa = state.settings.language === 'fa';
      const config = state.ticketConfig;
      const metrics = getTicketGridMetrics(config);
      const before = captureSnapshot(state);

      let sourceDoc = state.ticketSourceDocument;
      let sourcePage =
        state.ticketSourcePages.find((p) => p.id === state.ticketSelectedSourcePageId) ??
        state.ticketSourcePages[0];

      if (!sourceDoc || !sourcePage) {
        const blank = createBlankTicketSource(metrics.cellWidthMm, metrics.cellHeightMm, isFa);
        sourceDoc = blank.document;
        sourcePage = blank.page;
      }

      const generatedPages = generateTicketPages(sourcePage, metrics.totalTickets, config);
      const nextLayout = buildTicketStudioLayout(state.layout, config);
      const nextOverlays = buildTicketStudioOverlays(config, nextLayout, generatedPages);
      const firstNumbering = nextOverlays.find((o) => o.kind === 'numbering');
      const nextBookmark: BookmarkItem = {
        id: `bm-ticket-${Date.now()}`,
        title: sourceDoc.name,
        documentId: sourceDoc.id,
        targetPageId: generatedPages[0].id,
        pageIndex: 0,
        level: 0,
      };

      clearCrispPreviewCache();
      set({
        documents: [sourceDoc],
        pages: generatedPages,
        bookmarks: [nextBookmark],
        layout: nextLayout,
        pageNumbering: { ...state.pageNumbering, enabled: false },
        printers: syncPrintersWithLayout(state.printers, state.selectedPrinterName, nextLayout),
        overlays: nextOverlays,
        selectedOverlayId: firstNumbering?.id ?? nextOverlays[0]?.id ?? null,
        selectedOverlayIds: firstNumbering ? [firstNumbering.id] : nextOverlays[0] ? [nextOverlays[0].id] : [],
        activePageId: generatedPages[0]?.id ?? null,
        activeSheetIndex: 0,
        viewMode: metrics.effectiveSheetCount > 4 ? 'single' : state.viewMode,
        previewPageRequest: generatedPages[0] ? { pageId: generatedPages[0].id } : null,
        textEdit: null,
        eraseTool: 'off',
        erasePending: null,
        appMode: 'studio',
        activeRibbonTab: 'insert',
        activeInspectorTool: firstNumbering ? 'numbering' : 'layout',
        inspectorCollapsed: false,
      });

      pushUndo(
        `تولید خودکار ${metrics.effectiveSheetCount} شیت قبض (${metrics.totalTickets} قبض)`,
        `Generate ${metrics.effectiveSheetCount} Ticket Sheets (${metrics.totalTickets} tickets)`,
        before,
        captureSnapshot(get())
      );

      get().addToast({
        type: 'success',
        title: isFa
          ? `${metrics.effectiveSheetCount} شیت (${metrics.totalTickets} قبض) ساخته شد و در استودیو باز شد`
          : `Generated ${metrics.effectiveSheetCount} sheets (${metrics.totalTickets} tickets) in Studio`,
        message: isFa
          ? 'تمامی شماره‌ها و خطوط برش و پرفراژ در استودیو قابل ویرایش و چاپ هستند.'
          : 'All numbering boxes and cut/perforation guides are editable in Studio.',
      });

      return generatedPages.length;
    },

    exportTicketPdfDirect: async () => {
      if (get().textEdit) get().finishTextEdit();
      const state = get();
      const isFa = state.settings.language === 'fa';
      const config = state.ticketConfig;
      const metrics = getTicketGridMetrics(config);

      let sourceDoc = state.ticketSourceDocument;
      let sourcePage =
        state.ticketSourcePages.find((p) => p.id === state.ticketSelectedSourcePageId) ??
        state.ticketSourcePages[0];

      if (!sourceDoc || !sourcePage) {
        const blank = createBlankTicketSource(metrics.cellWidthMm, metrics.cellHeightMm, isFa);
        sourceDoc = blank.document;
        sourcePage = blank.page;
      }

      set({ isExportingPdf: true, exportProgress: 5 });
      ipcBridge.reportTaskProgress({ active: true, percent: 5, mode: 'normal' });
      await yieldBackgroundTurn();

      try {
        const generatedPages = generateTicketPages(sourcePage, metrics.totalTickets, config);
        const nextLayout = buildTicketStudioLayout(state.layout, config);
        const nextOverlays = buildTicketStudioOverlays(config, nextLayout, generatedPages);

        const { exportImposedPdf } = await import('../engine/pdfService');
        const pdfBytes = await exportImposedPdf({
          documents: [sourceDoc],
          pages: generatedPages,
          layout: nextLayout,
          effects: state.effects,
          watermark: state.watermark,
          pageNumbering: { ...state.pageNumbering, enabled: false },
          overlays: nextOverlays,
          allPages: generatedPages,
          userName: state.settings.userName,
          exportOptions: state.pdfExportOptions,
          onProgress: (percent) => {
            set({ exportProgress: percent });
            ipcBridge.reportTaskProgress({ active: true, percent, mode: 'normal' });
          },
        });

        const fileName = `PrintStudio-Tickets-${metrics.rows}x${metrics.cols}-${metrics.totalTickets}pcs-${Date.now()}.pdf`;
        triggerBlobDownload(pdfBytes, fileName, 'application/pdf');

        state.addToast({
          type: 'success',
          title: isFa
            ? `فایل PDF قبض‌ها (${metrics.effectiveSheetCount} شیت / ${metrics.totalTickets} قبض) ساخته و ذخیره شد`
            : `Ticket PDF (${metrics.effectiveSheetCount} sheets / ${metrics.totalTickets} tickets) saved`,
        });

        return pdfBytes;
      } catch (error) {
        state.addToast({
          type: 'error',
          title: isFa ? 'ساخت PDF قبض ناموفق بود' : 'Ticket PDF export failed',
          message: error instanceof Error ? error.message : String(error),
        });
        return null;
      } finally {
        ipcBridge.reportTaskProgress({ active: false, percent: 0 });
        set({ isExportingPdf: false, exportProgress: 0 });
      }
    },

    initializeLithoPresets: async () => {
      const [storedPresets, storedPlateSizes] = await Promise.all([
        ipcBridge.loadLithoPresets().catch(() => null),
        ipcBridge.loadLithoPlateSizes().catch(() => null),
      ]);
      const patch: Partial<ReturnType<typeof get>> = {};
      if (storedPresets && storedPresets.length > 0) {
        patch.lithoPresets = storedPresets;
      }
      if (storedPlateSizes && Array.isArray(storedPlateSizes)) {
        patch.lithoSavedPlateSizes = storedPlateSizes;
      }
      if (Object.keys(patch).length > 0) {
        set(patch);
      }
    },

    importLithoFiles: async (files, opts) => {
      const supportedFiles = files.filter((f) =>
        isSupportedDocumentFileNameOrType(f.name, f.type)
      );
      const isFa = get().settings.language === 'fa';
      if (supportedFiles.length === 0) {
        get().addToast({
          type: 'warning',
          title: isFa
            ? 'فرمت فایل واردشده در لیتوگرافی پشتیبانی نمی‌شود (پشتیبانی از PDF، PSD، TIFF، HEIC، WebP، PNG، JPG و ...)'
            : 'Unsupported file format for Lithography (supports PDF, PSD, TIFF, HEIC, WebP, PNG, JPG, etc.)',
        });
        return;
      }

      set({ lithoBusy: true, lithoProgress: 10 });
      const newJobIds: string[] = [];
      try {
        for (let idx = 0; idx < supportedFiles.length; idx++) {
          const file = supportedFiles[idx];
          const jobId = `litho-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const buffer =
            typeof file.arrayBuffer === 'function'
              ? await file.arrayBuffer()
              : await new Response(file).arrayBuffer();
          const rawBytes = new Uint8Array(buffer);

          const queuedJob: LithoQueueJob = {
            id: jobId,
            fileName: file.name,
            fileSizeBytes: rawBytes.byteLength,
            status: 'processing',
            addedAt: new Date().toISOString(),
            sourceBytes: rawBytes,
            fromHotFolder: opts?.fromHotFolder,
          };

          set((s) => ({
            lithoJobs: [...s.lithoJobs, queuedJob],
            lithoSelectedJobId: s.lithoSelectedJobId ?? jobId,
          }));

          try {
            const state = get();
            const { inspectPdfForLithography, prepareLithoInputToPdfBytes } = await import(
              '../engine/lithographyPreflight'
            );
            const prepared = await prepareLithoInputToPdfBytes(
              rawBytes,
              file.name,
              file.type || ''
            );
            const metadata = await inspectPdfForLithography(prepared.pdfBytes, file.name, {
              colorSettings: state.lithoColorSettings,
              tacThresholdPercent: state.lithoTacThreshold,
              sourceFormat: prepared.sourceFormat,
            });
            const preflight = runLithographyPreflight(metadata, state.lithoTacThreshold, false);

            // Auto-register newly discovered spots in color settings cleanly
            const spotPatch: Record<string, LithoSpotHandling> = {
              ...state.lithoColorSettings.spotChannels,
            };
            for (const sp of metadata.detectedSpots) {
              if (!spotPatch[sp.name]) spotPatch[sp.name] = sp.handling;
            }

            const strippedName = file.name.replace(
              /\.(pdf|tiff?|psd|webp|heic|heif|png|jpe?g|bmp|gif|svg)$/i,
              ''
            );

            set((s) => ({
              lithoColorSettings: {
                ...s.lithoColorSettings,
                spotChannels: spotPatch,
              },
              lithoJobs: s.lithoJobs.map((j) =>
                j.id === jobId
                  ? {
                      ...j,
                      status: 'done',
                      processedAt: new Date().toISOString(),
                      sourceBytes: prepared.pdfBytes,
                      sourceFormat: prepared.sourceFormat,
                      metadata,
                      preflight,
                    }
                  : j
              ),
              lithoSelectedJobId: jobId,
              lithoSelectedPageNumber: 1,
              lithoExportSettings: {
                ...s.lithoExportSettings,
                jobNamePrefix: s.lithoExportSettings.jobNamePrefix || strippedName,
              },
            }));
            newJobIds.push(jobId);
          } catch (err) {
            set((s) => ({
              lithoJobs: s.lithoJobs.map((j) =>
                j.id === jobId
                  ? {
                      ...j,
                      status: 'error',
                      errorMessage: err instanceof Error ? err.message : String(err),
                    }
                  : j
              ),
            }));
          }
          set({ lithoProgress: Math.round(((idx + 1) / supportedFiles.length) * 100) });
        }

        if (newJobIds.length > 0) {
          get().addToast({
            type: 'success',
            title: isFa
              ? `${newJobIds.length} فایل وارد صف لیتوگرافی و بررسی شد`
              : `Imported and inspected ${newJobIds.length} file(s)`,
          });
        }
      } finally {
        set({ lithoBusy: false, lithoProgress: 0 });
      }
    },

    loadSampleLithoJob: async () => {
      const { createSampleLithoPdfBytes } = await import('../engine/lithographyPreflight');
      const bytes = await createSampleLithoPdfBytes();
      const safeBytes = new Uint8Array(bytes);
      const file = new File([safeBytes], 'بروشور-تست-۴رنگ-دوصفحه‌ای.pdf', {
        type: 'application/pdf',
      });
      await get().importLithoFiles([file]);
    },

    selectLithoJob: (jobId) =>
      set({
        lithoSelectedJobId: jobId,
        lithoSelectedPageNumber: 1,
      }),

    setLithoSelectedPage: (pageNumber) =>
      set((s) => {
        const job = s.lithoJobs.find((j) => j.id === s.lithoSelectedJobId);
        const maxP = job?.metadata?.pageCount ?? 1;
        return {
          lithoSelectedPageNumber: Math.max(1, Math.min(maxP, Math.round(pageNumber))),
        };
      }),

    removeLithoJob: (jobId) =>
      set((s) => {
        const next = s.lithoJobs.filter((j) => j.id !== jobId);
        return {
          lithoJobs: next,
          lithoSelectedJobId:
            s.lithoSelectedJobId === jobId ? next[0]?.id ?? null : s.lithoSelectedJobId,
          lithoSelectedPageNumber: 1,
        };
      }),

    clearLithoJobs: () =>
      set({
        lithoJobs: [],
        lithoSelectedJobId: null,
        lithoSelectedPageNumber: 1,
        lithoLastExportFiles: [],
      }),

    updateLithoColorSettings: (patch) =>
      set((s) => {
        const nextColor =
          typeof patch === 'function'
            ? patch(s.lithoColorSettings)
            : { ...s.lithoColorSettings, ...patch };
        // Sync default TAC when switching standard ICC profile unless explicit TAC override was passed in same patch
        if (
          typeof patch !== 'function' &&
          patch.iccProfile &&
          patch.iccProfile !== 'custom' &&
          patch.maxTacPercent === undefined
        ) {
          const spec = OFFSET_ICC_PROFILES[patch.iccProfile];
          if (spec) {
            nextColor.maxTacPercent = spec.defaultTacPercent;
          }
        }
        return {
          lithoColorSettings: nextColor,
        };
      }),

    setLithoSpotHandling: (spotName, handling) =>
      set((s) => ({
        lithoColorSettings: {
          ...s.lithoColorSettings,
          spotChannels: {
            ...s.lithoColorSettings.spotChannels,
            [spotName]: handling,
          },
        },
        lithoJobs: s.lithoJobs.map((job) =>
          job.metadata
            ? {
                ...job,
                metadata: {
                  ...job.metadata,
                  detectedSpots: job.metadata.detectedSpots.map((sp) =>
                    sp.name === spotName ? { ...sp, handling } : sp
                  ),
                },
              }
            : job
        ),
      })),

    updateLithoExportSettings: (patch) =>
      set((s) => ({
        lithoExportSettings: {
          ...s.lithoExportSettings,
          ...patch,
          formPlacement: patch.formPlacement
            ? normalizeLithoFormPlacement({
                ...(s.lithoExportSettings.formPlacement ?? createDefaultLithoFormPlacement()),
                ...patch.formPlacement,
              })
            : s.lithoExportSettings.formPlacement ?? createDefaultLithoFormPlacement(),
        },
      })),

    updateLithoFormPlacement: (patch) =>
      set((s) => {
        const current = normalizeLithoFormPlacement(s.lithoExportSettings.formPlacement);
        const nextRaw = typeof patch === 'function' ? patch(current) : { ...current, ...patch };
        return {
          lithoExportSettings: {
            ...s.lithoExportSettings,
            formPlacement: normalizeLithoFormPlacement(nextRaw),
          },
        };
      }),

    resetLithoFormPlacement: () =>
      set((s) => ({
        lithoExportSettings: {
          ...s.lithoExportSettings,
          formPlacement: createDefaultLithoFormPlacement(),
        },
      })),

    setLithoTacThreshold: (tacPercent) => {
      const clamped = Math.max(200, Math.min(400, Math.round(tacPercent)));
      set((s) => ({
        lithoTacThreshold: clamped,
        lithoJobs: s.lithoJobs.map((j) =>
          j.metadata
            ? {
                ...j,
                preflight: runLithographyPreflight(
                  j.metadata,
                  clamped,
                  Boolean(j.preflight?.wasAutoFixed)
                ),
              }
            : j
        ),
      }));
    },

    uploadCustomIccProfile: async (file) => {
      const isFa = get().settings.language === 'fa';
      try {
        const buf =
          typeof file.arrayBuffer === 'function'
            ? await file.arrayBuffer()
            : await new Response(file).arrayBuffer();
        const parsed = parseIccProfileBytes(new Uint8Array(buf), file.name);
        set((s) => ({
          lithoColorSettings: {
            ...s.lithoColorSettings,
            iccProfile: 'custom',
            customProfileName: parsed.name,
            customIcc: parsed,
          },
        }));
        get().addToast({
          type: 'success',
          title: isFa
            ? `پروفایل ICC سفارشی «${parsed.name}» بارگذاری شد`
            : `Loaded custom ICC profile "${parsed.name}"`,
          message: `${parsed.colorSpace} · ICC v${parsed.version}`,
        });
        return true;
      } catch (err) {
        get().addToast({
          type: 'error',
          title: isFa ? 'فایل پروفایل ICC معتبر نیست' : 'Invalid ICC profile file',
          message: err instanceof Error ? err.message : String(err),
        });
        return false;
      }
    },

    runPreflightForJob: async (jobId) => {
      const state = get();
      const job = state.lithoJobs.find((j) => j.id === jobId);
      const bytes = job?.fixedBytes ?? job?.sourceBytes;
      if (!job || !bytes) return;
      set({ lithoBusy: true });
      try {
        const { inspectPdfForLithography } = await import('../engine/lithographyPreflight');
        const metadata = await inspectPdfForLithography(bytes, job.fileName, {
          colorSettings: state.lithoColorSettings,
          tacThresholdPercent: state.lithoTacThreshold,
        });
        const preflight = runLithographyPreflight(
          metadata,
          state.lithoTacThreshold,
          Boolean(job.fixedBytes)
        );
        set((s) => ({
          lithoJobs: s.lithoJobs.map((j) =>
            j.id === jobId
              ? { ...j, status: 'done', metadata, preflight, processedAt: new Date().toISOString() }
              : j
          ),
        }));
      } finally {
        set({ lithoBusy: false });
      }
    },

    autoFixLithoJob: async (jobId) => {
      const state = get();
      const isFa = state.settings.language === 'fa';
      const job = state.lithoJobs.find((j) => j.id === jobId);
      const inputBytes = job?.fixedBytes ?? job?.sourceBytes;
      if (!job || !job.metadata || !inputBytes) return false;

      set({ lithoBusy: true, lithoProgress: 20 });
      try {
        const { autoFixPdfForLithography, inspectPdfForLithography } = await import(
          '../engine/lithographyPreflight'
        );
        const fixedBytes = await autoFixPdfForLithography(
          inputBytes,
          job.metadata,
          state.lithoColorSettings
        );
        set({ lithoProgress: 70 });
        const fixedMeta = await inspectPdfForLithography(fixedBytes, job.fileName, {
          colorSettings: state.lithoColorSettings,
          tacThresholdPercent: state.lithoTacThreshold,
        });
        const fixedReport = runLithographyPreflight(
          fixedMeta,
          state.lithoTacThreshold,
          true
        );

        set((s) => ({
          lithoJobs: s.lithoJobs.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  status: 'done',
                  fixedBytes,
                  metadata: fixedMeta,
                  preflight: fixedReport,
                  processedAt: new Date().toISOString(),
                }
              : j
          ),
        }));

        get().addToast({
          type: 'success',
          title: isFa
            ? 'رفع خودکار مشکلات پیش‌چاپ انجام شد'
            : 'Prepress auto-fix completed',
          message: isFa
            ? 'بلید ۳ میلی‌متر، تبدیل RGB به CMYK پروفایل فعال، ضخامت خطوط و Overprint اصلاح شدند.'
            : 'Added 3 mm bleed, converted RGB to CMYK, raised hairlines, and cleaned overprint.',
        });
        return true;
      } catch (err) {
        get().addToast({
          type: 'error',
          title: isFa ? 'خطا در رفع خودکار فایل' : 'Auto-fix failed',
          message: err instanceof Error ? err.message : String(err),
        });
        return false;
      } finally {
        set({ lithoBusy: false, lithoProgress: 0 });
      }
    },

    exportLithoJobOutputs: async (jobId) => {
      const state = get();
      const isFa = state.settings.language === 'fa';
      const job = state.lithoJobs.find((j) => j.id === jobId);
      const pdfBytes = job?.fixedBytes ?? job?.sourceBytes;
      if (!job || !job.metadata || !pdfBytes) return null;

      const cleanBaseName = job.fileName.replace(
        /\.(pdf|tiff?|psd|webp|heic|heif|png|jpe?g|bmp|gif|svg)$/i,
        ''
      );

      set({ lithoBusy: true, lithoProgress: 5 });
      try {
        const { createZipArchive, generateLithographyExports } = await import(
          '../engine/lithographyExport'
        );
        const result = await generateLithographyExports({
          pdfBytes,
          metadata: job.metadata,
          colorSettings: state.lithoColorSettings,
          exportSettings: {
            ...state.lithoExportSettings,
            jobNamePrefix:
              state.lithoExportSettings.jobNamePrefix || cleanBaseName,
          },
          savedPlateSizes: state.lithoSavedPlateSizes,
          tacThresholdPercent: state.lithoTacThreshold,
          onProgress: (p) => set({ lithoProgress: p }),
        });

        let savedFolder: string | undefined;
        if (state.lithoExportSettings.outputFolder) {
          const nativeRes = await ipcBridge
            .writeLithoFiles(state.lithoExportSettings.outputFolder, result.files)
            .catch(() => null);
          if (nativeRes) {
            savedFolder = nativeRes.folderPath;
          }
        }

        if (!savedFolder) {
          if (result.files.length === 1) {
            const single = result.files[0];
            triggerBlobDownload(single.bytes, single.fileName, 'application/pdf');
          } else {
            const zipBytes = createZipArchive(result.files);
            const zipName = `${
              state.lithoExportSettings.jobNamePrefix || cleanBaseName
            }_plates.zip`;
            triggerBlobDownload(zipBytes, zipName, 'application/zip');
          }
        }

        const fileNames = result.files.map((f) => f.fileName);
        set((s) => ({
          lithoLastExportFiles: fileNames,
          lithoJobs: s.lithoJobs.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  outputFilesCount: result.files.length,
                  outputFolder: savedFolder,
                }
              : j
          ),
        }));

        get().addToast({
          type: 'success',
          title: isFa
            ? `تعداد ${result.files.length} فایل پلیت/خروجی با موفقیت تولید شد`
            : `Generated ${result.files.length} plate/output file(s)`,
          message: savedFolder
            ? `ذخیره در پوشه: ${savedFolder}`
            : result.noteFa || fileNames.slice(0, 4).join(' · '),
        });
        return result;
      } catch (err) {
        get().addToast({
          type: 'error',
          title: isFa ? 'تولید خروجی پلیت ناموفق بود' : 'Plate export failed',
          message: err instanceof Error ? err.message : String(err),
        });
        return null;
      } finally {
        set({ lithoBusy: false, lithoProgress: 0 });
      }
    },

    downloadLithoPreflightReport: async (jobId, format) => {
      const state = get();
      const job = state.lithoJobs.find((j) => j.id === jobId);
      if (!job || !job.metadata || !job.preflight) return;
      const base = job.fileName.replace(/\.pdf$/i, '');
      if (format === 'html') {
        const { buildPreflightReportHtml } = await import('../engine/lithographyPreflight');
        const html = buildPreflightReportHtml(job.metadata, job.preflight);
        triggerBlobDownload(html, `${base}_Preflight_Report.html`, 'text/html;charset=utf-8');
      } else {
        const { buildPreflightReportPdf } = await import('../engine/lithographyPreflight');
        const pdfBytes = await buildPreflightReportPdf(job.metadata, job.preflight);
        triggerBlobDownload(pdfBytes, `${base}_Preflight_Report.pdf`, 'application/pdf');
      }
    },

    saveLithoPreset: (name) => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const state = get();
      const isFa = state.settings.language === 'fa';
      const { customIcc: _c, spotChannels: _s, ...colorRest } = state.lithoColorSettings;
      const presetId = `litho-preset-${Date.now()}`;
      const preset: LithoJobPreset = {
        id: presetId,
        name: trimmed,
        createdAt: new Date().toISOString(),
        color: structuredClone(colorRest),
        exportSettings: structuredClone(state.lithoExportSettings),
        tacThresholdPercent: state.lithoTacThreshold,
        autoFixOnProcess: true,
      };
      const next = [...state.lithoPresets, preset];
      set({ lithoPresets: next, lithoActivePresetId: presetId });
      void ipcBridge.saveLithoPresets(next);
      get().addToast({
        type: 'success',
        title: isFa ? `قالب کار «${trimmed}» ذخیره شد` : `Saved preset "${trimmed}"`,
      });
      return presetId;
    },

    applyLithoPreset: (presetId) => {
      const state = get();
      const preset = state.lithoPresets.find((p) => p.id === presetId);
      if (!preset) return;
      set((s) => ({
        lithoActivePresetId: presetId,
        lithoTacThreshold: preset.tacThresholdPercent,
        lithoColorSettings: {
          ...s.lithoColorSettings,
          ...structuredClone(preset.color),
        },
        lithoExportSettings: {
          ...s.lithoExportSettings,
          ...structuredClone(preset.exportSettings),
          formPlacement: normalizeLithoFormPlacement(
            preset.exportSettings.formPlacement ?? s.lithoExportSettings.formPlacement
          ),
          jobNamePrefix:
            preset.exportSettings.jobNamePrefix || s.lithoExportSettings.jobNamePrefix,
        },
      }));
      // Re-score preflight for active jobs with preset threshold
      set((s) => ({
        lithoJobs: s.lithoJobs.map((j) =>
          j.metadata
            ? {
                ...j,
                preflight: runLithographyPreflight(
                  j.metadata,
                  preset.tacThresholdPercent,
                  Boolean(j.preflight?.wasAutoFixed)
                ),
              }
            : j
        ),
      }));
    },

    deleteLithoPreset: (presetId) => {
      const next = get().lithoPresets.filter((p) => p.id !== presetId);
      set((s) => ({
        lithoPresets: next,
        lithoActivePresetId:
          s.lithoActivePresetId === presetId ? next[0]?.id ?? '' : s.lithoActivePresetId,
      }));
      void ipcBridge.saveLithoPresets(next);
    },

    selectLithoOutputFolder: async () => {
      const folder = await ipcBridge.selectLithoFolder();
      if (folder) {
        set((s) => ({
          lithoExportSettings: { ...s.lithoExportSettings, outputFolder: folder },
        }));
      }
      return folder;
    },

    configureLithoHotFolder: async (patch) => {
      const prev = get().lithoHotFolder;
      const next: LithoHotFolderStatus = { ...prev, ...patch };
      if (next.enabled && next.folderPath) {
        const res = await ipcBridge.startLithoHotFolder(next.folderPath);
        next.watcherActive = res.ok;
        next.lastError = res.ok ? null : res.error ?? null;
      } else if (!next.enabled && prev.watcherActive) {
        await ipcBridge.stopLithoHotFolder();
        next.watcherActive = false;
      }
      set({ lithoHotFolder: next });
    },

    handleLithoHotFolderFile: async (payload) => {
      if (!payload?.bytes?.byteLength) return;
      const state = get();
      const preset = state.lithoPresets.find((p) => p.id === state.lithoHotFolder.presetId);
      if (preset) {
        get().applyLithoPreset(preset.id);
      }
      const copy = new Uint8Array(payload.bytes.byteLength);
      copy.set(payload.bytes);
      const file = new File([copy], payload.name, {
        type: /\.pdf$/i.test(payload.name) ? 'application/pdf' : '',
      });
      await get().importLithoFiles([file], { fromHotFolder: true });

      const added = get().lithoJobs[get().lithoJobs.length - 1];
      if (added && added.status === 'done') {
        if (preset?.autoFixOnProcess && added.preflight && !added.preflight.isReadyForPress) {
          await get().autoFixLithoJob(added.id);
        }
        if (get().lithoHotFolder.autoExportOnDrop) {
          await get().exportLithoJobOutputs(added.id);
        }
        set((s) => ({
          lithoHotFolder: {
            ...s.lithoHotFolder,
            processedCount: s.lithoHotFolder.processedCount + 1,
            lastFileAt: new Date().toISOString(),
          },
        }));
      }
    },

    saveLithoPlateSize: (name, widthMm, heightMm) => {
      const trimmed = name.trim();
      const cleanW = Math.round(Number(widthMm) * 10) / 10;
      const cleanH = Math.round(Number(heightMm) * 10) / 10;
      if (!trimmed || !Number.isFinite(cleanW) || !Number.isFinite(cleanH) || cleanW < 20 || cleanH < 20) {
        return null;
      }
      const isFa = get().settings.language === 'fa';
      const id = `plate-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const entry: LithoPlateSizePreset = {
        id,
        nameFa: `${trimmed} (${cleanW}×${cleanH} mm)`,
        nameEn: `${trimmed} (${cleanW}×${cleanH} mm)`,
        widthMm: cleanW,
        heightMm: cleanH,
        isBuiltIn: false,
      };
      const next = [...get().lithoSavedPlateSizes, entry];
      set((s) => ({
        lithoSavedPlateSizes: next,
        lithoExportSettings: {
          ...s.lithoExportSettings,
          plateSizeId: id,
          plateWidthMm: cleanW,
          plateHeightMm: cleanH,
        },
      }));
      void ipcBridge.saveLithoPlateSizes(next);
      get().addToast({
        type: 'success',
        title: isFa ? `اندازه پلیت «${trimmed}» ذخیره شد` : `Saved plate size "${trimmed}"`,
      });
      return id;
    },

    deleteLithoPlateSize: (id) => {
      const next = get().lithoSavedPlateSizes.filter((p) => p.id !== id);
      set((s) => ({
        lithoSavedPlateSizes: next,
        lithoExportSettings:
          s.lithoExportSettings.plateSizeId === id
            ? { ...s.lithoExportSettings, plateSizeId: 'fit-document' }
            : s.lithoExportSettings,
      }));
      void ipcBridge.saveLithoPlateSizes(next);
    },

    processAllLithoJobs: async () => {
      const jobs = get().lithoJobs.filter((j) => j.status === 'done');
      for (const job of jobs) {
        if (job.preflight && !job.preflight.isReadyForPress) {
          await get().autoFixLithoJob(job.id);
        }
        await get().exportLithoJobOutputs(job.id);
      }
    },

    sendStudioSheetsToLithography: async (scope = 'all') => {
      if (get().textEdit) get().finishTextEdit();
      const state = get();
      const isFa = state.settings.language === 'fa';
      const selectedPages = state.pages.filter((p) => p.selectedForPrint);
      if (selectedPages.length === 0) {
        state.addToast({
          type: 'warning',
          title: isFa
            ? 'هیچ صفحه‌ای در استادیو برای ارسال به لیتوگرافی انتخاب نشده است'
            : 'No Studio pages selected to send to Lithography',
        });
        return false;
      }

      set({ lithoBusy: true, lithoProgress: 10 });
      try {
        const { exportImposedPdf } = await import('../engine/pdfService');
        const { PDFDocument } = await import('pdf-lib');
        let outBytes = await exportImposedPdf({
          documents: state.documents,
          pages: selectedPages,
          layout: state.layout,
          effects: state.effects,
          watermark: state.watermark,
          pageNumbering: state.pageNumbering,
          overlays: state.overlays,
          allPages: state.pages,
          bookmarks: state.bookmarks,
          language: state.settings.language,
          userName: state.settings.userName,
          exportOptions: { imageHandling: 'preserve', compression: 'lossless' },
          onProgress: (p) => set({ lithoProgress: Math.max(10, Math.round(p * 0.6)) }),
        });

        let targetIdx = 0;
        let totalComposedPages = 1;
        if (scope === 'active-sheet') {
          const pdfDoc = await PDFDocument.load(outBytes);
          totalComposedPages = pdfDoc.getPageCount();
          if (totalComposedPages > 1) {
            targetIdx = Math.max(0, Math.min(totalComposedPages - 1, state.activeSheetIndex));
            const singleDoc = await PDFDocument.create();
            const [copied] = await singleDoc.copyPages(pdfDoc, [targetIdx]);
            singleDoc.addPage(copied);
            outBytes = await singleDoc.save({ useObjectStreams: false });
          }
        } else {
          const pdfDoc = await PDFDocument.load(outBytes);
          totalComposedPages = pdfDoc.getPageCount();
        }

        const safeBytes = new Uint8Array(outBytes);
        const fileName =
          scope === 'active-sheet'
            ? `Studio-Sheet-${targetIdx + 1}.pdf`
            : `Studio-Composed-${totalComposedPages}p.pdf`;
        const file = new File([safeBytes], fileName, { type: 'application/pdf' });

        set({ appMode: 'lithography' });
        await get().importLithoFiles([file]);

        get().addToast({
          type: 'success',
          title: isFa
            ? scope === 'active-sheet'
              ? `شیت ${targetIdx + 1} استادیو به بخش لیتوگرافی منتقل شد`
              : `کل چیدمان استادیو (${totalComposedPages} شیت) به بخش لیتوگرافی منتقل شد`
            : scope === 'active-sheet'
              ? `Studio Sheet ${targetIdx + 1} transferred to Lithography`
              : `Studio composition (${totalComposedPages} sheets) transferred to Lithography`,
        });
        return true;
      } catch (err) {
        get().addToast({
          type: 'error',
          title: isFa ? 'انتقال شیت به لیتوگرافی ناموفق بود' : 'Failed to transfer Studio sheet to Lithography',
          message: err instanceof Error ? err.message : String(err),
        });
        return false;
      } finally {
        set({ lithoBusy: false, lithoProgress: 0 });
      }
    },

    selectBatchJob: (id) => set({ batchSelectedJobId: id }),

    addBatchFiles: async (files) => {
      if (!files.length) return;
      const state = get();
      const isFa = state.settings.language === 'fa';
      const activePrinter =
        state.printers.find((p) => p.name === state.selectedPrinterName) ??
        state.printers.find((p) => p.isDefault) ??
        state.printers[0];
      const hw = activePrinter?.activeProfile;
      const addedJobs: BatchJobItem[] = [];

      const batchAutoDeskew = state.settings.autoDeskewOnImport ?? false;
      const { importFilesBatch } = await import('../engine/pdfService');
      for (const file of files) {
        const result = await importFilesBatch([file], undefined, { autoDeskew: batchAutoDeskew });
        for (const doc of result.documents) {
          const docPages = result.pages
            .filter((p) => p.documentId === doc.id)
            .map((p) => ({ ...p, selectedForPrint: true }));
          if (docPages.length === 0) continue;

          const newJob: BatchJobItem = {
            id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            fileName: doc.name,
            fileSize: doc.fileSize,
            pageCount: docPages.length,
            printerName: activePrinter?.name ?? state.selectedPrinterName ?? '',
            copies: 1,
            collate: hw?.collate ?? true,
            pageRangeMode: 'all',
            customRangeText: '',
            oddEvenFilter: 'all',
            reverseOrder: false,
            nUp: 1,
            scaleMode: 'fit',
            paperSize: hw?.paperSize ?? state.layout.paperSize,
            paperName: hw?.paperName,
            paperWidthMm: hw?.paperWidthMm,
            paperHeightMm: hw?.paperHeightMm,
            orientation: hw?.orientation ?? state.layout.orientation,
            tray: hw?.tray ?? 'Auto Select',
            mediaType: hw?.mediaType ?? 'Plain Paper',
            dpi: hw?.dpi ?? 600,
            quality: hw?.quality ?? 'normal',
            colorMode: hw?.colorMode === 'monochrome' ? 'bw' : 'color',
            duplexMode: hw?.duplexMode ?? 'none',
            staple: hw?.staple,
            holePunch: hw?.holePunch,
            fold: hw?.fold,
            outputBin: hw?.outputBin,
            borderless: hw?.borderless,
            invert: false,
            useGlobalPrinterSettings: true,
            snapshotDocuments: [doc],
            snapshotPages: docPages,
            snapshotLayout: {
              ...DEFAULT_LAYOUT,
              paperSize: hw?.paperSize ?? state.layout.paperSize,
              customWidthMm: hw?.paperWidthMm ?? state.layout.customWidthMm,
              customHeightMm: hw?.paperHeightMm ?? state.layout.customHeightMm,
              orientation: hw?.orientation ?? state.layout.orientation,
              duplexMode: hw?.duplexMode ?? 'none',
              rows: 1,
              cols: 1,
              marginsMm: { ...state.layout.marginsMm },
            },
            status: 'queued',
            progressPercent: 0,
            retryCount: 0,
            addedAt: new Date().toISOString(),
          };
          addedJobs.push(newJob);
        }
        for (const err of result.errors) {
          state.addToast({
            type: 'error',
            title: isFa ? err.reasonFa : err.reasonEn,
            message: isFa ? err.solutionFa : err.solutionEn,
          });
        }
      }

      if (addedJobs.length > 0) {
        set((s) => ({
          batchQueue: [...s.batchQueue, ...addedJobs],
          batchSelectedJobId: s.batchSelectedJobId ?? addedJobs[0].id,
        }));
        state.addToast({
          type: 'success',
          title: isFa
            ? `${addedJobs.length} فایل به صف چاپ دسته‌ای اضافه شد`
            : `Added ${addedJobs.length} file(s) to Batch Print Queue`,
        });
      }
    },

    addCurrentWorkspaceToBatch: () => {
      const state = get();
      const selectedPages = state.pages.filter((p) => p.selectedForPrint);
      if (selectedPages.length === 0) return;

      const activePrinter =
        state.printers.find((p) => p.name === state.selectedPrinterName) ??
        state.printers.find((p) => p.isDefault) ??
        state.printers[0];
      const hw = activePrinter?.activeProfile;

      const newItem: BatchJobItem = {
        id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        fileName:
          state.documents.length === 1
            ? state.documents[0].name
            : `پروژه-ادغامی-${state.documents.length}-فایل.pdf`,
        fileSize: state.documents.reduce((acc, d) => acc + d.fileSize, 0),
        pageCount: selectedPages.length,
        printerName: state.selectedPrinterName || state.printers[0]?.name || '',
        copies: 1,
        collate: hw?.collate ?? true,
        pageRangeMode: 'all',
        customRangeText: '',
        oddEvenFilter: 'all',
        reverseOrder: false,
        nUp: state.layout.rows * state.layout.cols,
        scaleMode: state.layout.scaleMode === 'original' ? 'actual' : 'fit',
        paperSize: hw?.paperSize ?? state.layout.paperSize,
        paperName: hw?.paperName,
        paperWidthMm: hw?.paperWidthMm,
        paperHeightMm: hw?.paperHeightMm,
        orientation: hw?.orientation ?? state.layout.orientation,
        tray: hw?.tray ?? 'Auto Select',
        mediaType: hw?.mediaType ?? 'Plain Paper',
        dpi: hw?.dpi ?? 600,
        quality: hw?.quality ?? 'normal',
        colorMode:
          state.effects.grayscale ||
          state.effects.blackAndWhite ||
          hw?.colorMode === 'monochrome'
            ? 'bw'
            : 'color',
        duplexMode: hw?.duplexMode ?? state.layout.duplexMode,
        staple: hw?.staple,
        holePunch: hw?.holePunch,
        fold: hw?.fold,
        outputBin: hw?.outputBin,
        borderless: hw?.borderless,
        invert: state.effects.invert,
        useGlobalPrinterSettings: true,
        snapshotDocuments: state.documents.map((d) => ({ ...d })),
        snapshotPages: selectedPages.map((p) => ({ ...p, selectedForPrint: true })),
        snapshotLayout: structuredClone(state.layout),
        snapshotEffects: structuredClone(state.effects),
        snapshotWatermark: structuredClone(state.watermark),
        snapshotPageNumbering: structuredClone(state.pageNumbering),
        snapshotOverlays: structuredClone(state.overlays),
        status: 'queued',
        progressPercent: 0,
        retryCount: 0,
        addedAt: new Date().toISOString(),
      };

      set((s) => ({
        batchQueue: [...s.batchQueue, newItem],
        batchSelectedJobId: newItem.id,
        activeRibbonTab: 'batch',
        workspaceDrawer: null,
      }));
      state.addToast({
        type: 'success',
        title:
          state.settings.language === 'fa'
            ? 'پروژه فعلی به صف چاپ دسته‌ای (Batch Queue) اضافه شد'
            : 'Added current workspace to Batch Print Queue',
      });
    },

    updateBatchJob: (id, patch) => {
      set((s) => ({
        batchQueue: s.batchQueue.map((item) => {
          if (item.id !== id) return item;
          const next = { ...item, ...patch };
          if (patch.nUp !== undefined && next.snapshotLayout) {
            const { rows, cols } = nUpToRowsCols(patch.nUp);
            next.snapshotLayout = { ...next.snapshotLayout, rows, cols };
          }
          return next;
        }),
      }));
    },

    applyPrinterProfileToAllBatchJobs: () => {
      const state = get();
      const activePrinter =
        state.printers.find((p) => p.name === state.selectedPrinterName) ??
        state.printers[0];
      if (!activePrinter) return;
      const hw = activePrinter.activeProfile;
      set((s) => ({
        batchQueue: s.batchQueue.map((item) =>
          item.status === 'processing'
            ? item
            : {
                ...item,
                printerName: activePrinter.name,
                paperSize: hw.paperSize,
                paperName: hw.paperName,
                paperWidthMm: hw.paperWidthMm,
                paperHeightMm: hw.paperHeightMm,
                orientation: hw.orientation,
                tray: hw.tray,
                mediaType: hw.mediaType,
                dpi: hw.dpi,
                quality: hw.quality,
                collate: hw.collate,
                duplexMode: hw.duplexMode,
                colorMode: hw.colorMode === 'monochrome' ? 'bw' : 'color',
                staple: hw.staple,
                holePunch: hw.holePunch,
                fold: hw.fold,
                outputBin: hw.outputBin,
                borderless: hw.borderless,
                useGlobalPrinterSettings: true,
              }
        ),
      }));
      state.addToast({
        type: 'info',
        title:
          state.settings.language === 'fa'
            ? `تنظیمات سخت‌افزاری «${activePrinter.name}» به کل صف اعمال شد`
            : `Applied "${activePrinter.name}" hardware profile to all batch jobs`,
      });
    },

    moveBatchJob: (id, direction) => {
      set((s) => {
        const idx = s.batchQueue.findIndex((b) => b.id === id);
        if (idx === -1) return s;
        const nextIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (nextIdx < 0 || nextIdx >= s.batchQueue.length) return s;
        const copy = s.batchQueue.slice();
        const [moved] = copy.splice(idx, 1);
        copy.splice(nextIdx, 0, moved);
        return { batchQueue: copy };
      });
    },

    duplicateBatchJob: (id) => {
      set((s) => {
        const idx = s.batchQueue.findIndex((b) => b.id === id);
        if (idx === -1) return s;
        const src = s.batchQueue[idx];
        const dup: BatchJobItem = {
          ...src,
          id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          status: 'queued',
          progressPercent: 0,
          retryCount: 0,
          errorMessage: undefined,
          spoolerJobId: undefined,
          completedAt: undefined,
          addedAt: new Date().toISOString(),
        };
        const copy = s.batchQueue.slice();
        copy.splice(idx + 1, 0, dup);
        return { batchQueue: copy, batchSelectedJobId: dup.id };
      });
    },

    clearCompletedBatchJobs: () => {
      set((s) => {
        const next = s.batchQueue.filter((b) => b.status !== 'completed');
        const nextSel = next.some((b) => b.id === s.batchSelectedJobId)
          ? s.batchSelectedJobId
          : next[0]?.id ?? null;
        return { batchQueue: next, batchSelectedJobId: nextSel };
      });
    },

    clearAllBatchJobs: () => {
      set((s) => ({
        isBatchRunning: false,
        batchQueue: s.batchQueue.filter((b) => b.status === 'processing'),
        batchSelectedJobId: null,
      }));
    },

    cancelBatchJob: (id) => {
      canceledBatchJobIds.add(id);
      set((s) => ({
        batchQueue: s.batchQueue.map((b) =>
          b.id === id ? { ...b, status: 'canceled', progressPercent: 0 } : b
        ),
      }));
    },

    runBatchQueue: async () => {
      const initialState = get();
      if (initialState.isBatchRunning) return;

      const queuedIds = initialState.batchQueue
        .filter((b) => b.status === 'queued' || b.status === 'paused')
        .map((b) => b.id);
      if (queuedIds.length === 0) return;

      batchRunPaused = false;
      canceledBatchJobIds.clear();
      set({ isBatchRunning: true });
      ipcBridge.reportTaskProgress({ active: true, percent: 4, mode: 'normal' });

      let completedCount = 0;
      let failedCount = 0;
      let lastFailureMessage = '';

      try {
        for (let qIdx = 0; qIdx < queuedIds.length; qIdx++) {
          const jobId = queuedIds[qIdx];
          if (batchRunPaused) break;
          const reportBatchPercent = (itemPct: number) => {
            const overall = Math.round(((qIdx + itemPct / 100) / Math.max(1, queuedIds.length)) * 100);
            ipcBridge.reportTaskProgress({ active: true, percent: Math.max(4, overall), mode: 'normal' });
          };
          const currentJob = get().batchQueue.find((b) => b.id === jobId);
          if (!currentJob || currentJob.status === 'canceled') continue;

          const isFa = get().settings.language === 'fa';

          // Fail cleanly (and never falsely report completion) if a stub job has no document bytes/pages.
          if (!currentJob.snapshotDocuments?.length || !currentJob.snapshotPages?.length) {
            failedCount++;
            lastFailureMessage = isFa
              ? 'چاپ دسته‌ای برای این آیتم فاقد داده سند و فایل منبع است؛ امکان چاپ وجود ندارد.'
              : 'Batch item has no source document snapshot to print.';
            set((s) => ({
              batchQueue: s.batchQueue.map((item) =>
                item.id === jobId
                  ? {
                      ...item,
                      status: 'failed',
                      progressPercent: 0,
                      errorMessage: lastFailureMessage,
                    }
                  : item
              ),
            }));
            continue;
          }

          try {
            reportBatchPercent(12);
            set((s) => ({
              batchQueue: s.batchQueue.map((item) =>
                item.id === jobId
                  ? {
                      ...item,
                      status: 'processing',
                      progressPercent: 12,
                      errorMessage: undefined,
                    }
                  : item
              ),
            }));

            const liveState = get();
            const targetPrinterName =
              currentJob.printerName ||
              liveState.selectedPrinterName ||
              liveState.printers.find((p) => p.isDefault)?.name ||
              liveState.printers[0]?.name ||
              '';
            const matchedPrinter = liveState.printers.find(
              (p) => p.name.toLowerCase() === targetPrinterName.toLowerCase()
            );

            const plan = buildBatchExecutionPlan(
              { ...currentJob, printerName: targetPrinterName },
              matchedPrinter,
              liveState.layout,
              isFa
            );

            if (!plan.request.printerName) {
              throw new Error(
                isFa
                  ? 'هیچ پرینتری برای ارسال کار انتخاب نشده است.'
                  : 'No target printer is selected.'
              );
            }

            if (canceledBatchJobIds.has(jobId) || batchRunPaused) continue;

            const batchAutoPortrait = isPrinterAutoPortraitDuplexEnabled(
              liveState.settings,
              plan.request.printerName
            );
            const batchPreferDirectGdi = isPrinterPreferDirectGdiEnabled(
              liveState.settings,
              plan.request.printerName
            );
            const batchInvertDuplexEdge = isPrinterInvertDuplexEdgeEnabled(
              liveState.settings,
              plan.request.printerName
            );
            const batchSheetDims = getSheetDimensionsMm(plan.layout);
            const batchRawSheets = computeImpositionSheets(plan.targetPages, plan.layout);
            const batchDuplexPlan = resolveAutoPortraitDuplexPlan({
              sheetWidthMm: batchSheetDims.widthMm,
              sheetHeightMm: batchSheetDims.heightMm,
              requestedDuplex: plan.request.duplexMode,
              autoPortraitDuplex: batchAutoPortrait,
              cellsRotatedLandscape: detectCellsMostlyRotatedLandscape(batchRawSheets, plan.layout),
              invertDuplexEdge: batchInvertDuplexEdge,
            });
            const batchSafePaperName = resolveCompatiblePrintPaperName({
              paperSize: plan.request.paperSize ?? plan.layout.paperSize,
              candidateName: plan.request.paperName,
              widthMm: batchDuplexPlan.active ? batchDuplexPlan.driverPaperWidthMm : batchSheetDims.widthMm,
              heightMm: batchDuplexPlan.active ? batchDuplexPlan.driverPaperHeightMm : batchSheetDims.heightMm,
              paperOptions: matchedPrinter?.capabilities.paperOptions,
            });
            const effectiveBatchRequest: PrintJobRequest = {
              ...plan.request,
              paperName: batchSafePaperName,
              orientation: batchDuplexPlan.active ? batchDuplexPlan.driverOrientation : plan.request.orientation,
              paperWidthMm: batchDuplexPlan.active ? batchDuplexPlan.driverPaperWidthMm : plan.request.paperWidthMm,
              paperHeightMm: batchDuplexPlan.active ? batchDuplexPlan.driverPaperHeightMm : plan.request.paperHeightMm,
              duplexMode: batchDuplexPlan.driverDuplexMode,
              autoPortraitDuplex: batchAutoPortrait,
              preferDirectGdi: batchPreferDirectGdi,
              invertDuplexEdge: batchInvertDuplexEdge,
              ...(batchDuplexPlan.detectedDirection
                ? { autoDetectedDuplexDirection: batchDuplexPlan.detectedDirection }
                : {}),
            };

            const { exportImposedPdf, renderPdfToSheetPngs } = await import('../engine/pdfService');
            const imposedPdfBytes = await exportImposedPdf({
              documents: currentJob.snapshotDocuments,
              pages: plan.targetPages,
              layout: plan.layout,
              effects: plan.effects,
              watermark: plan.watermark,
              pageNumbering: plan.pageNumbering,
              overlays: plan.overlays,
              allPages: plan.allPages,
              userName: liveState.settings.userName,
              forcePortraitSheetOrientation: batchDuplexPlan.rotateLandscapePdfToPortrait,
              onProgress: (pct) => {
                if (canceledBatchJobIds.has(jobId) || batchRunPaused) return;
                const mapped = 15 + Math.round(pct * 0.45);
                reportBatchPercent(mapped);
                set((s) => ({
                  batchQueue: s.batchQueue.map((item) =>
                    item.id === jobId ? { ...item, progressPercent: mapped } : item
                  ),
                }));
              },
            });

            if (canceledBatchJobIds.has(jobId) || batchRunPaused) continue;

            reportBatchPercent(65);
            set((s) => ({
              batchQueue: s.batchQueue.map((item) =>
                item.id === jobId ? { ...item, progressPercent: 65 } : item
              ),
            }));

            const sheetPngs = await renderPdfToSheetPngs(
              imposedPdfBytes,
              effectiveBatchRequest.dpi,
              (rendered, total) => {
                if (canceledBatchJobIds.has(jobId) || batchRunPaused) return;
                const mapped = 65 + Math.round((rendered / Math.max(1, total)) * 25);
                reportBatchPercent(mapped);
                set((s) => ({
                  batchQueue: s.batchQueue.map((item) =>
                    item.id === jobId ? { ...item, progressPercent: mapped } : item
                  ),
                }));
              },
              () => canceledBatchJobIds.has(jobId) || batchRunPaused,
              matchedPrinter?.isVirtual
                ? { format: 'png' }
                : { format: 'jpeg', jpegQuality: 0.94 }
            );

            if (canceledBatchJobIds.has(jobId) || batchRunPaused) continue;

            const totalSheetSides = Math.max(
              1,
              sheetPngs.length || plan.estimatedSheetSides
            );

            reportBatchPercent(92);
            set((s) => ({
              batchQueue: s.batchQueue.map((item) =>
                item.id === jobId ? { ...item, progressPercent: 92 } : item
              ),
            }));

            const spoolJob = await ipcBridge.submitPrintJob(
              effectiveBatchRequest,
              totalSheetSides,
              imposedPdfBytes,
              sheetPngs
            );

            completedCount++;
            reportBatchPercent(100);
            set((s) => ({
              batchQueue: s.batchQueue.map((item) =>
                item.id === jobId
                  ? {
                      ...item,
                      status: 'completed',
                      progressPercent: 100,
                      spoolerJobId: spoolJob.jobId,
                      completedAt: new Date().toISOString(),
                      errorMessage: undefined,
                    }
                  : item
              ),
            }));
          } catch (err) {
            if (canceledBatchJobIds.has(jobId)) {
              set((s) => ({
                batchQueue: s.batchQueue.map((item) =>
                  item.id === jobId
                    ? { ...item, status: 'canceled', progressPercent: 0 }
                    : item
                ),
              }));
            } else if (batchRunPaused) {
              set((s) => ({
                batchQueue: s.batchQueue.map((item) =>
                  item.id === jobId
                    ? { ...item, status: 'paused', progressPercent: 0 }
                    : item
                ),
              }));
            } else {
              failedCount++;
              lastFailureMessage = err instanceof Error ? err.message : String(err);
              set((s) => ({
                batchQueue: s.batchQueue.map((item) =>
                  item.id === jobId
                    ? {
                        ...item,
                        status: 'failed',
                        progressPercent: 0,
                        errorMessage: lastFailureMessage,
                      }
                    : item
                ),
              }));
            }
          }
        }

        if (completedCount > 0) {
          const refreshed = await ipcBridge
            .listSpoolerJobs(get().selectedPrinterName || undefined)
            .catch(() => null);
          if (refreshed) {
            set({ spoolerJobs: refreshed });
          }
        }
      } finally {
        ipcBridge.reportTaskProgress({ active: false, percent: 0 });
        set({ isBatchRunning: false });
      }

      const isFa = get().settings.language === 'fa';
      if (failedCount > 0) {
        get().addToast({
          type: 'error',
          title:
            completedCount > 0
              ? isFa
                ? `${completedCount} فایل چاپ شد، ${failedCount} فایل ناموفق بود`
                : `${completedCount} printed, ${failedCount} failed`
              : lastFailureMessage ||
                (isFa ? 'ارسال صف چاپ دسته‌ای ناموفق بود' : 'Batch print failed'),
        });
      } else if (completedCount > 0 && !batchRunPaused) {
        get().addToast({
          type: 'success',
          title: isFa
            ? `صف چاپ دسته‌ای تکمیل شد (${completedCount} فایل به پرینتر ارسال گردید)`
            : `Batch queue completed (${completedCount} job(s) sent)`,
        });
      }
    },

    pauseBatchQueue: () => {
      batchRunPaused = true;
      set((s) => ({
        isBatchRunning: false,
        batchQueue: s.batchQueue.map((b) =>
          b.status === 'processing' ? { ...b, status: 'paused' } : b
        ),
      }));
    },

    removeBatchJob: (id) => {
      canceledBatchJobIds.add(id);
      set((s) => {
        const nextQueue = s.batchQueue.filter((b) => b.id !== id);
        const nextSelected =
          s.batchSelectedJobId === id
            ? nextQueue[0]?.id ?? null
            : s.batchSelectedJobId;
        return {
          batchQueue: nextQueue,
          batchSelectedJobId: nextSelected,
        };
      });
    },

    retryFailedBatchJobs: () => {
      set((s) => ({
        batchQueue: s.batchQueue.map((b) =>
          b.status === 'failed' || b.status === 'paused' || b.status === 'canceled'
            ? {
                ...b,
                status: 'queued',
                progressPercent: 0,
                errorMessage: undefined,
                retryCount: b.retryCount + 1,
              }
            : b
        ),
      }));
      void get().runBatchQueue();
    },

    refreshVirtualPrinterStatus: async () => {
      try {
        const status = await ipcBridge.getVirtualPrinterStatus();
        set({ virtualPrinterStatus: status });
      } catch {
        // Ignore if unavailable outside desktop shell
      }
    },

    updateVirtualPrinterConfig: async (patch) => {
      set({ virtualPrinterBusy: true });
      try {
        const nextStatus = await ipcBridge.updateVirtualPrinterConfig(patch);
        set({ virtualPrinterStatus: nextStatus });
        const printers = get().printers;
        const matchVp = printers.find(
          (p) =>
            p.name.toLowerCase() ===
            nextStatus.config.printerName.toLowerCase()
        );
        if (matchVp) {
          set({
            printers: printers.map((p) =>
              p.name === matchVp.name
                ? {
                    ...p,
                    activeProfile: {
                      ...p.activeProfile,
                      paperSize: nextStatus.config.paperSize,
                      paperName:
                        nextStatus.config.paperSize !== 'Custom'
                          ? nextStatus.config.paperSize
                          : p.activeProfile.paperName,
                      paperWidthMm: nextStatus.config.paperWidthMm,
                      paperHeightMm: nextStatus.config.paperHeightMm,
                      orientation: nextStatus.config.orientation,
                      dpi: nextStatus.config.dpi,
                    },
                  }
                : p
            ),
          });
        }
      } finally {
        set({ virtualPrinterBusy: false });
      }
    },

    installVirtualPrinter: async () => {
      const isFa = get().settings.language === 'fa';
      set({ virtualPrinterBusy: true });
      try {
        const nextStatus = await ipcBridge.installVirtualPrinter();
        set({ virtualPrinterStatus: nextStatus });
        if (nextStatus.installedInWindows) {
          await get().retryPrinters();
          get().addToast({
            type: 'success',
            title: isFa
              ? `پرینتر مجازی «${nextStatus.config.printerName}» در ویندوز نصب شد`
              : `Installed "${nextStatus.config.printerName}" in Windows`,
            message: isFa
              ? 'اکنون از هر برنامه ویندوز می‌توانید روی این پرینتر چاپ بگیرید تا خودکار وارد PrintStudio Pro شود.'
              : 'You can now print from any Windows app to this printer to import directly into PrintStudio Pro.',
          });
        } else if (nextStatus.lastError) {
          get().addToast({
            type: 'error',
            title: isFa ? 'نصب پرینتر مجازی ناموفق بود' : 'Virtual Printer installation failed',
            message: nextStatus.lastError,
          });
        }
      } catch (err) {
        get().addToast({
          type: 'error',
          title: isFa ? 'نصب پرینتر مجازی ناموفق بود' : 'Virtual Printer installation failed',
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        set({ virtualPrinterBusy: false });
      }
    },

    uninstallVirtualPrinter: async () => {
      const isFa = get().settings.language === 'fa';
      set({ virtualPrinterBusy: true });
      try {
        const nextStatus = await ipcBridge.uninstallVirtualPrinter();
        set({ virtualPrinterStatus: nextStatus });
        await get().retryPrinters();
        get().addToast({
          type: 'info',
          title: isFa
            ? 'پرینتر مجازی از ویندوز حذف شد'
            : 'Windows Virtual Printer uninstalled',
        });
      } catch (err) {
        get().addToast({
          type: 'error',
          title: isFa ? 'حذف پرینتر مجازی ناموفق بود' : 'Virtual Printer uninstall failed',
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        set({ virtualPrinterBusy: false });
      }
    },

    handleIncomingVirtualPrinterJob: async (payload) => {
      if (!payload?.bytes || payload.bytes.byteLength === 0) return;
      const state = get();
      const isFa = state.settings.language === 'fa';
      const cfg = state.virtualPrinterStatus?.config;

      set((s) => ({
        virtualPrinterStatus: s.virtualPrinterStatus
          ? {
              ...s.virtualPrinterStatus,
              recentJobs: [
                payload.job,
                ...s.virtualPrinterStatus.recentJobs.filter((j) => j.id !== payload.job.id),
              ].slice(0, 25),
            }
          : s.virtualPrinterStatus,
      }));

      if (cfg && !cfg.autoImportToStudio) {
        state.addToast({
          type: 'info',
          title: isFa
            ? `فایل «${payload.fileName}» از پرینتر مجازی دریافت شد`
            : `Captured "${payload.fileName}" from Virtual Printer`,
        });
        return;
      }

      const rawCopy = new Uint8Array(payload.bytes.byteLength);
      rawCopy.set(payload.bytes);
      const file = new File([rawCopy], payload.fileName, {
        type: payload.mimeType || 'application/pdf',
      });
      if (typeof (file as { arrayBuffer?: unknown }).arrayBuffer !== 'function') {
        Object.defineProperty(file, 'arrayBuffer', {
          value: async () =>
            rawCopy.buffer.slice(rawCopy.byteOffset, rawCopy.byteOffset + rawCopy.byteLength),
        });
      }

      await state.importFiles([file]);

      if (cfg?.switchToStudioOnReceive ?? true) {
        set({ appMode: 'studio' });
      }

      state.addToast({
        type: 'success',
        title: isFa
          ? `فایل «${payload.fileName}» از پرینتر مجازی وارد استودیو شد`
          : `Added "${payload.fileName}" from Virtual Printer to workspace`,
        message: isFa
          ? `${payload.job.paperSize} • ${payload.job.orientation === 'landscape' ? 'افقی' : 'عمودی'} • ${payload.job.dpi} DPI`
          : `${payload.job.paperSize} · ${payload.job.orientation} · ${payload.job.dpi} DPI`,
      });
    },

    setActiveRibbonTab: (tab) => set({ activeRibbonTab: tab, workspaceDrawer: null }),
    setRibbonCollapsed: (collapsed) => {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('printstudio:ribbon-collapsed', collapsed ? '1' : '0');
        }
      } catch {
        // Ignore storage errors in restricted contexts
      }
      set({ ribbonCollapsed: collapsed });
    },
    setActiveInspectorTool: (tool) =>
      set((state) => {
        const nextRibbon: Partial<AppState> =
          tool === 'file' ||
          tool === 'layout' ||
          tool === 'effects' ||
          tool === 'crop' ||
          tool === 'pdf' ||
          tool === 'batch' ||
          tool === 'printers' ||
          tool === 'view'
            ? { activeRibbonTab: tool, workspaceDrawer: null, ribbonCollapsed: false }
            : tool === 'margins'
              ? { activeRibbonTab: 'layout', workspaceDrawer: null, ribbonCollapsed: false }
              : {};
        let nextSelectedOverlayId = state.selectedOverlayId;
        let nextSelectedOverlayIds = state.selectedOverlayIds;
        if (tool === 'text' || tool === 'numbering' || tool === 'image' || tool === 'shape') {
          const current = state.overlays.find((o) => o.id === state.selectedOverlayId);
          if (!current || current.kind !== tool) {
            const firstMatch = state.overlays.find((o) => o.kind === tool);
            if (firstMatch) {
              nextSelectedOverlayId = firstMatch.id;
              nextSelectedOverlayIds = firstMatch.groupId
                ? state.overlays.filter((o) => o.groupId === firstMatch.groupId).map((o) => o.id)
                : [firstMatch.id];
            }
          }
        }
        return {
          ...nextRibbon,
          activeInspectorTool: tool,
          inspectorCollapsed: false,
          selectedOverlayId: nextSelectedOverlayId,
          selectedOverlayIds: nextSelectedOverlayIds,
        };
      }),
    setInspectorCollapsed: (collapsed) => set({ inspectorCollapsed: collapsed }),
    setCanvasTool: (tool) => {
      const prev = get().canvasTool;
      if (prev === 'crop' && tool !== 'crop') {
        get().commitCropDrafts();
        set({ canvasTool: tool, cropLockedAspectRatio: null, cropAngleDrafts: {} });
        return;
      } else if (prev === 'perspective-crop' && tool !== 'perspective-crop') {
        const drafts = get().perspectiveDrafts;
        const pages = get().pages;
        const hasModified = Object.entries(drafts).some(([id, d]) => {
          const p = pages.find((item) => item.id === id);
          return !isPerspectiveDraftSameAsSource(p, d);
        });
        if (hasModified) {
          void get().applyPerspectiveCrop();
        } else if (Object.keys(drafts).length > 0) {
          set({ perspectiveDrafts: {} });
        }
      }
      set({ canvasTool: tool });
      if (tool === 'perspective-crop' && prev !== 'perspective-crop') {
        const s = get();
        const target =
          s.pages.find((p) => p.id === s.activePageId && p.isHighlighted) ??
          s.pages.find((p) => p.isHighlighted) ??
          s.pages[0];
        if (target && !s.perspectiveDrafts[target.id]) {
          const sheets = computeImpositionSheets(s.pages, s.layout);
          const matchingCell = sheets.flatMap((sh) => sh.cells).find((c) => c.page?.id === target.id);
          const effectiveRot =
            target.overrides?.perspectiveSource?.effectiveRotation ??
            matchingCell?.effectiveRotation ??
            target.rotation;
          const savedDraft = initialPerspectiveDraftForPage(target, effectiveRot);
          if (savedDraft) {
            set((curr) => ({
              perspectiveDrafts: {
                ...curr.perspectiveDrafts,
                [target.id]: savedDraft,
              },
            }));
          } else {
            void s.autoDetectPerspectiveDraft(target.id, { silent: true });
          }
        }
      }
    },
    setShowPreflight: (show) => set({ showPreflight: show }),
    triggerFitPage: () => set((state) => ({ fitPageNonce: state.fitPageNonce + 1 })),
    triggerFitWidth: () =>
      set((state) => ({
        zoomMode: 'fit-width',
        fitWidthNonce: state.fitWidthNonce + 1,
      })),
    setWorkspaceDrawer: (drawer) => set({ workspaceDrawer: drawer }),
    setSidebarTab: (tab) => set({ sidebarTab: tab }),
    setSidebarWidthPx: (widthPx) => {
      if (!Number.isFinite(widthPx)) return;
      const clamped = Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, Math.round(widthPx)));
      writeStoredNumber('printstudio:sidebar-width-px', clamped);
      set({ sidebarWidthPx: clamped });
    },
    setSidebarThumbnailSizePx: (sizePx) => {
      if (!Number.isFinite(sizePx)) return;
      const clamped = Math.max(THUMB_SIZE_MIN, Math.min(THUMB_SIZE_MAX, Math.round(sizePx)));
      writeStoredNumber('printstudio:sidebar-thumb-px', clamped);
      set({ sidebarThumbnailSizePx: clamped });
    },
    setActiveSheetIndex: (idx) => set({ activeSheetIndex: Math.max(0, idx) }),
    setPosterPreviewMode: (mode) =>
      set((state) => ({
        posterPreviewMode: mode,
        fitPageNonce:
          state.posterPreviewMode !== mode ? state.fitPageNonce + 1 : state.fitPageNonce,
      })),
    setActivePosterTileIndex: (idx) => set({ activePosterTileIndex: Math.max(0, idx) }),
    setZoomPercent: (zoom, mode = 'manual') =>
      set({
        zoomPercent: Math.max(5, Math.min(400, Math.round(zoom))),
        zoomMode: mode,
      }),
    setZoomMode: (mode) => set({ zoomMode: mode }),
    setViewMode: (mode) => set({ viewMode: mode }),
    setShowRulers: (show) => set({ showRulers: show }),
    setSnapEnabled: (enabled) => set({ snapEnabled: enabled }),
    setSnapToGridEnabled: (enabled) => set({ snapToGridEnabled: enabled }),
    setGridSizeMm: (sizeMm) =>
      set({
        gridSizeMm: Number.isFinite(sizeMm)
          ? Math.max(1, Math.min(50, Math.round(sizeMm * 10) / 10))
          : 5,
      }),
    setSmartGuidesEnabled: (enabled) => set({ smartGuidesEnabled: enabled }),
    setLoupeEnabled: (enabled) => set({ loupeEnabled: enabled }),
    setCornerMagnifierEnabled: (enabled) => set({ cornerMagnifierEnabled: enabled }),
    setTransparentMode: (enabled) => set({ transparentMode: enabled }),
    addSheetMeasurement: (sheetIndex, start, end) => {
      const id =
        globalThis.crypto?.randomUUID?.() ??
        `measure-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      set((state) => ({
        sheetMeasurements: [
          ...state.sheetMeasurements,
          { id, sheetIndex, start: { ...start }, end: { ...end } },
        ],
      }));
      return id;
    },
    removeSheetMeasurement: (id) =>
      set((state) => ({
        sheetMeasurements: state.sheetMeasurements.filter((m) => m.id !== id),
      })),
    clearSheetMeasurements: (sheetIndex) =>
      set((state) => ({
        sheetMeasurements:
          typeof sheetIndex === 'number'
            ? state.sheetMeasurements.filter((m) => m.sheetIndex !== sheetIndex)
            : [],
      })),

    setModalState: (modal, open) => {
      if (modal === 'counter') set({ showCounterModal: open, ...(open ? { counterModalInitialTab: 'calculator' } : {}) });
      if (modal === 'print') set({ showPrintModal: open });
      if (modal === 'settings') {
        set({
          showSettingsModal: open,
          ...(open ? {} : { settingsFocusSection: null }),
        });
      }
      if (modal === 'manualDuplex') set({ showManualDuplexModal: open });
      if (modal === 'split') set({ showSplitModal: open });
      if (modal === 'pageSetup') set({ showPageSetupModal: open });
      if (modal === 'tour') set({ showOnboardingTour: open });
      if (modal === 'shortcuts') set({ showShortcutsModal: open });
      if (modal === 'saveAs') set({ showSaveAsModal: open });
      if (modal === 'exportImages') {
        if (open) {
          void get().openExportImagesModal();
        } else {
          set({ showExportImagesModal: false, imageExportConflicts: [] });
        }
      }
      if (modal === 'customizeMenus') set({ showCustomizeMenusModal: open });
    },
    openCounterModal: (tab = 'calculator') => {
      set({ counterModalInitialTab: tab, showCounterModal: true });
    },
    openSettingsModal: (section = 'general') => {
      set((s) => ({
        showSettingsModal: true,
        settingsFocusSection: section,
        settingsFocusToken: s.settingsFocusToken + 1,
      }));
    },
    openSaveAsModal: (defaultFormat = 'pdf') => {
      set({ saveAsDefaultFormat: defaultFormat, showSaveAsModal: true });
    },
    setRibbonMenuConfig: (next) => {
      const normalized = normalizeRibbonMenuConfig(next);
      saveStoredRibbonMenuConfig(normalized);
      set({ ribbonMenuConfig: normalized });
    },
    addRibbonMenuItem: (menuId, itemId, targetIndex) => {
      const next = addRibbonItemToMenu(get().ribbonMenuConfig, menuId, itemId, targetIndex);
      saveStoredRibbonMenuConfig(next);
      set({ ribbonMenuConfig: next });
    },
    removeRibbonMenuItem: (menuId, itemId) => {
      const next = removeRibbonItemFromMenu(get().ribbonMenuConfig, menuId, itemId);
      saveStoredRibbonMenuConfig(next);
      set({ ribbonMenuConfig: next });
    },
    moveRibbonMenuItem: (menuId, itemId, delta) => {
      const next = moveRibbonItem(get().ribbonMenuConfig, menuId, itemId, delta);
      saveStoredRibbonMenuConfig(next);
      set({ ribbonMenuConfig: next });
    },
    reorderRibbonMenuItem: (menuId, fromIndex, toIndex) => {
      const next = reorderRibbonItem(get().ribbonMenuConfig, menuId, fromIndex, toIndex);
      saveStoredRibbonMenuConfig(next);
      set({ ribbonMenuConfig: next });
    },
    transferRibbonMenuItem: (fromMenu, toMenu, itemId, targetIndex) => {
      const next = transferRibbonItemBetweenMenus(
        get().ribbonMenuConfig,
        fromMenu,
        toMenu,
        itemId,
        targetIndex
      );
      saveStoredRibbonMenuConfig(next);
      set({ ribbonMenuConfig: next });
    },
    moveRibbonCategoryTab: (categoryId, delta) => {
      const next = moveRibbonCategory(get().ribbonMenuConfig, categoryId, delta);
      saveStoredRibbonMenuConfig(next);
      set({ ribbonMenuConfig: next });
    },
    reorderRibbonCategoryTabs: (fromIndex, toIndex) => {
      const next = reorderRibbonCategories(get().ribbonMenuConfig, fromIndex, toIndex);
      saveStoredRibbonMenuConfig(next);
      set({ ribbonMenuConfig: next });
    },
    resetRibbonMenuConfig: () => {
      const def = createDefaultRibbonMenuConfig();
      saveStoredRibbonMenuConfig(def);
      set({ ribbonMenuConfig: def });
    },
    openPageSetup: (tab = 'margins') => {
      set({ pageSetupInitialTab: tab, showPageSetupModal: true });
    },

    addToast: (toast) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
      setTimeout(() => {
        get().dismissToast(id);
      }, 4500);
    },

    dismissToast: (id) => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },
  };
});

/** Sidecar diagnostics must never be the thing that breaks an otherwise healthy workspace. */
async function safePrinterStatusNote(): Promise<string | null> {
  try {
    return await ipcBridge.getPrinterStatusNote();
  } catch {
    return null;
  }
}

// A single subscription covers printer selection, initialization, project restore and
// undo/redo. Results are keyed to the exact oriented media; old responses are discarded.
let printerMarginSequence = 0;
const marginKey = (state?: AppState | null) =>
  state
    ? JSON.stringify([
        state.selectedPrinterName,
        state.layout?.paperSize,
        state.layout?.orientation,
        state.layout?.customWidthMm,
        state.layout?.customHeightMm,
      ])
    : '';

function refreshPrinterMargins() {
  const state = useAppStore.getState();
  const sequence = ++printerMarginSequence;
  const key = marginKey(state);
  if (!state.selectedPrinterName) {
    useAppStore.setState({ printerMargins: { status: 'unavailable', reason: 'No printer selected' } });
    return;
  }
  const request = {
    printerName: state.selectedPrinterName,
    paperSize: state.layout.paperSize,
    orientation: state.layout.orientation,
    ...getSheetDimensionsMm(state.layout),
  };
  useAppStore.setState({ printerMargins: { status: 'loading' } });
  void ipcBridge
    .getPrinterMargins(request)
    .then((result) => {
      const current = useAppStore.getState();
      if (sequence !== printerMarginSequence || marginKey(current) !== key) return;
      const margins = result.status === 'available' ? result.marginsMm : null;
      const maxHardwareMargin = margins ? Math.max(margins.top, margins.right, margins.bottom, margins.left) : 0;
      const plausibleHardware =
        result.status !== 'available' ||
        result.source !== 'hardware' ||
        maxHardwareMargin === 0 ||
        maxHardwareMargin >= 0.5;
      const valid =
        margins &&
        plausibleHardware &&
        [margins.top, margins.right, margins.bottom, margins.left].every(
          (v) => Number.isFinite(v) && v >= 0
        ) &&
        margins.left + margins.right < request.widthMm &&
        margins.top + margins.bottom < request.heightMm;
      const safe: PrinterMarginResult =
        result.status === 'available' && !valid
          ? { status: 'unavailable', reason: plausibleHardware ? 'Invalid printer margins' : 'Driver reported implausibly small non-zero hardware margins' }
          : result;
      const activePrinter = current.printers.find((p) => p.name === current.selectedPrinterName);
      const minMargins = resolvePrinterMinMargins(safe, activePrinter);
      useAppStore.setState({
        printerMargins: safe,
        ...(safe.status === 'available'
          ? {
              layout: {
                ...current.layout,
                marginsMm: current.layout.marginMode === 'printer'
                  ? { ...(minMargins ?? safe.marginsMm) }
                  : clampMarginsToMin(current.layout.marginsMm, minMargins),
              },
            }
          : {}),
      });
    })
    .catch((error) => {
      if (sequence === printerMarginSequence && marginKey(useAppStore.getState()) === key)
        useAppStore.setState({
          printerMargins: {
            status: 'unavailable',
            reason: error instanceof Error ? error.message : String(error),
          },
        });
    });
}

let workspaceBackupRevision = 0;
let lastAutoBackupRevision = 0;

function buildPspProjectFile(state: AppState): PspProjectFile {
  const serializedDocs: SerializedSourceDocument[] = state.documents.map((doc) => {
    const { rawBytes, preDeskewRawBytes, ...rest } = doc;
    const rawBytesBase64 =
      rawBytes && rawBytes.byteLength > 0 ? uint8ArrayToBase64(rawBytes) : undefined;
    const preDeskewRawBytesBase64 =
      preDeskewRawBytes && preDeskewRawBytes.byteLength > 0
        ? uint8ArrayToBase64(preDeskewRawBytes)
        : undefined;
    return {
      ...rest,
      ...(rawBytesBase64 ? { rawBytesBase64 } : {}),
      ...(preDeskewRawBytesBase64 ? { preDeskewRawBytesBase64 } : {}),
    };
  });
  const serializedDocMap = new Map(serializedDocs.map((d) => [d.id, d]));
  const embeddedPages: PageItem[] = state.pages.map((p) => {
    const ownerDoc = serializedDocMap.get(p.documentId);
    const embeddedImageDataUrl =
      ownerDoc?.fileType === 'image' && ownerDoc.rawBytesBase64
        ? `data:${ownerDoc.mimeType || 'image/png'};base64,${ownerDoc.rawBytesBase64}`
        : undefined;
    const nextThumb =
      p.thumbnailDataUrl && !p.thumbnailDataUrl.startsWith('blob:')
        ? p.thumbnailDataUrl
        : embeddedImageDataUrl;
    let nextOverrides = p.overrides;
    if (p.overrides?.perspectiveSource?.thumbnailDataUrl?.startsWith('blob:')) {
      nextOverrides = {
        ...p.overrides,
        perspectiveSource: {
          ...p.overrides.perspectiveSource,
          thumbnailDataUrl: embeddedImageDataUrl,
        },
      };
    }
    return {
      ...p,
      ...(nextThumb ? { thumbnailDataUrl: nextThumb } : { thumbnailDataUrl: undefined }),
      ...(nextOverrides !== p.overrides ? { overrides: nextOverrides } : {}),
    };
  });

  return {
    version: '1.0.0',
    savedAt: new Date().toISOString(),
    appSettings: state.settings,
    layout: state.layout,
    effects: state.effects,
    watermark: state.watermark,
    pageNumbering: state.pageNumbering,
    overlays: state.overlays,
    documents: serializedDocs,
    pages: embeddedPages,
    bookmarks: state.bookmarks,
  };
}

useAppStore.subscribe((state, previous) => {
  if (previous && marginKey(state) !== marginKey(previous)) {
    refreshPrinterMargins();
  }
  if (
    previous &&
    (state.documents !== previous.documents ||
      state.pages !== previous.pages ||
      state.bookmarks !== previous.bookmarks ||
      state.layout !== previous.layout ||
      state.effects !== previous.effects ||
      state.watermark !== previous.watermark ||
      state.pageNumbering !== previous.pageNumbering ||
      state.overlays !== previous.overlays)
  ) {
    workspaceBackupRevision += 1;
  }
});

