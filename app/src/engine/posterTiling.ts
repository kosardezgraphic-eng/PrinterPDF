import {
  STANDARD_PAPER_SIZES,
  type ComputedSheetSide,
  type LayoutSettings,
  type PageItem,
  type PosterSettings,
} from '@shared/models';
import { IDENTITY_TRANSFORM, pageCropFractions } from './pageGeometry';

export const DEFAULT_POSTER_SETTINGS: PosterSettings = {
  enabled: false,
  sizingMode: 'paper',
  targetPaperSize: 'A1',
  targetWidthMm: 594,
  targetHeightMm: 841,
  targetOrientation: 'auto',
  rows: 3,
  cols: 3,
  scalePercent: 300,
  overlapMm: 10,
  showCutMarks: true,
  showTileLabels: true,
};

export interface PosterPagePlan {
  rows: number;
  cols: number;
  totalTiles: number;
  sheetWidthMm: number;
  sheetHeightMm: number;
  printableWidthMm: number;
  printableHeightMm: number;
  overlapMm: number;
  stepXMm: number;
  stepYMm: number;
  gridWidthMm: number;
  gridHeightMm: number;
  assembledWidthMm: number;
  assembledHeightMm: number;
  offsetInGridXMm: number;
  offsetInGridYMm: number;
  scaleFactor: number;
  sourceWidthMm: number;
  sourceHeightMm: number;
}

export function normalizePosterSettings(poster?: Partial<PosterSettings>): PosterSettings {
  const merged = { ...DEFAULT_POSTER_SETTINGS, ...(poster ?? {}) };
  return {
    enabled: Boolean(merged.enabled),
    sizingMode:
      merged.sizingMode === 'grid' || merged.sizingMode === 'scale' || merged.sizingMode === 'paper'
        ? merged.sizingMode
        : 'paper',
    targetPaperSize: merged.targetPaperSize || 'A1',
    targetWidthMm: Math.max(50, Math.min(5000, Number(merged.targetWidthMm) || 594)),
    targetHeightMm: Math.max(50, Math.min(5000, Number(merged.targetHeightMm) || 841)),
    targetOrientation:
      merged.targetOrientation === 'portrait' || merged.targetOrientation === 'landscape'
        ? merged.targetOrientation
        : 'auto',
    rows: Math.max(1, Math.min(20, Math.floor(Number(merged.rows) || 1))),
    cols: Math.max(1, Math.min(20, Math.floor(Number(merged.cols) || 1))),
    scalePercent: Math.max(50, Math.min(2000, Number(merged.scalePercent) || 100)),
    overlapMm: Math.max(0, Math.min(40, Number.isFinite(Number(merged.overlapMm)) ? Number(merged.overlapMm) : 10)),
    showCutMarks: merged.showCutMarks !== false,
    showTileLabels: merged.showTileLabels !== false,
  };
}

export function resolvePosterTargetBoxMm(
  poster: PosterSettings,
  sourceWidthMm: number,
  sourceHeightMm: number
): { widthMm: number; heightMm: number } {
  const base =
    poster.targetPaperSize === 'Custom'
      ? { widthMm: poster.targetWidthMm, heightMm: poster.targetHeightMm }
      : STANDARD_PAPER_SIZES[poster.targetPaperSize] ?? STANDARD_PAPER_SIZES.A1;

  const shortSide = Math.min(base.widthMm, base.heightMm);
  const longSide = Math.max(base.widthMm, base.heightMm);

  if (poster.targetOrientation === 'landscape') {
    return { widthMm: longSide, heightMm: shortSide };
  }
  if (poster.targetOrientation === 'portrait') {
    return { widthMm: shortSide, heightMm: longSide };
  }
  // 'auto': match source page aspect ratio to minimize wasted blank space
  return sourceWidthMm > sourceHeightMm
    ? { widthMm: longSide, heightMm: shortSide }
    : { widthMm: shortSide, heightMm: longSide };
}

export function computePosterSheetDimensionsMm(layout: LayoutSettings): {
  widthMm: number;
  heightMm: number;
} {
  let baseWidth = layout.customWidthMm;
  let baseHeight = layout.customHeightMm;
  if (layout.paperSize !== 'Custom') {
    const std = STANDARD_PAPER_SIZES[layout.paperSize];
    baseWidth = std.widthMm;
    baseHeight = std.heightMm;
  }
  const shortSide = Math.min(baseWidth, baseHeight);
  const longSide = Math.max(baseWidth, baseHeight);
  return layout.orientation === 'landscape'
    ? { widthMm: longSide, heightMm: shortSide }
    : { widthMm: shortSide, heightMm: longSide };
}

export function getOrientedSourceDimensionsMm(page: PageItem): {
  widthMm: number;
  heightMm: number;
} {
  const crop = pageCropFractions(page);
  const croppedW = Math.max(1, page.widthMm * (1 - crop.left - crop.right));
  const croppedH = Math.max(1, page.heightMm * (1 - crop.top - crop.bottom));
  const rotated90 = page.rotation === 90 || page.rotation === 270;
  return {
    widthMm: rotated90 ? croppedH : croppedW,
    heightMm: rotated90 ? croppedW : croppedH,
  };
}

function tilesNeededForSpan(spanMm: number, printableMm: number, stepMm: number): number {
  if (spanMm <= printableMm + 0.05) return 1;
  return Math.max(1, Math.min(20, 1 + Math.ceil((spanMm - printableMm - 0.05) / Math.max(5, stepMm))));
}

export function computePosterPagePlan(
  page: PageItem,
  layout: LayoutSettings
): PosterPagePlan {
  const poster = normalizePosterSettings(layout.poster);
  const { widthMm: sheetWidthMm, heightMm: sheetHeightMm } = computePosterSheetDimensionsMm(layout);
  const marginLeft = Math.max(0, layout.marginsMm.left);
  const marginRight = Math.max(0, layout.marginsMm.right);
  const marginTop = Math.max(0, layout.marginsMm.top);
  const marginBottom = Math.max(0, layout.marginsMm.bottom);

  const printableWidthMm = Math.max(10, sheetWidthMm - marginLeft - marginRight);
  const printableHeightMm = Math.max(10, sheetHeightMm - marginTop - marginBottom);

  const maxAllowedOverlap = Math.max(0, Math.min(40, Math.min(printableWidthMm, printableHeightMm) * 0.45));
  const overlapMm = Math.min(maxAllowedOverlap, poster.overlapMm);
  const stepXMm = Math.max(5, printableWidthMm - overlapMm);
  const stepYMm = Math.max(5, printableHeightMm - overlapMm);

  const { widthMm: sourceWidthMm, heightMm: sourceHeightMm } = getOrientedSourceDimensionsMm(page);

  let cols = 1;
  let rows = 1;
  let scaleFactor = 1;
  let assembledWidthMm = sourceWidthMm;
  let assembledHeightMm = sourceHeightMm;

  if (poster.sizingMode === 'grid') {
    cols = poster.cols;
    rows = poster.rows;
    const targetGridW = (cols - 1) * stepXMm + printableWidthMm;
    const targetGridH = (rows - 1) * stepYMm + printableHeightMm;
    scaleFactor = Math.min(targetGridW / sourceWidthMm, targetGridH / sourceHeightMm);
    assembledWidthMm = sourceWidthMm * scaleFactor;
    assembledHeightMm = sourceHeightMm * scaleFactor;
  } else if (poster.sizingMode === 'scale') {
    scaleFactor = poster.scalePercent / 100;
    assembledWidthMm = sourceWidthMm * scaleFactor;
    assembledHeightMm = sourceHeightMm * scaleFactor;
    cols = tilesNeededForSpan(assembledWidthMm, printableWidthMm, stepXMm);
    rows = tilesNeededForSpan(assembledHeightMm, printableHeightMm, stepYMm);
  } else {
    const targetBox = resolvePosterTargetBoxMm(poster, sourceWidthMm, sourceHeightMm);
    scaleFactor = Math.min(targetBox.widthMm / sourceWidthMm, targetBox.heightMm / sourceHeightMm);
    assembledWidthMm = sourceWidthMm * scaleFactor;
    assembledHeightMm = sourceHeightMm * scaleFactor;
    cols = tilesNeededForSpan(assembledWidthMm, printableWidthMm, stepXMm);
    rows = tilesNeededForSpan(assembledHeightMm, printableHeightMm, stepYMm);
  }

  const gridWidthMm = (cols - 1) * stepXMm + printableWidthMm;
  const gridHeightMm = (rows - 1) * stepYMm + printableHeightMm;
  const offsetInGridXMm = (gridWidthMm - assembledWidthMm) / 2;
  const offsetInGridYMm = (gridHeightMm - assembledHeightMm) / 2;

  return {
    rows,
    cols,
    totalTiles: rows * cols,
    sheetWidthMm,
    sheetHeightMm,
    printableWidthMm,
    printableHeightMm,
    overlapMm,
    stepXMm,
    stepYMm,
    gridWidthMm,
    gridHeightMm,
    assembledWidthMm,
    assembledHeightMm,
    offsetInGridXMm,
    offsetInGridYMm,
    scaleFactor,
    sourceWidthMm,
    sourceHeightMm,
  };
}

export function posterOccurrenceKey(pageId: string): string {
  return JSON.stringify(['poster', pageId]);
}

export function resolvePosterMasterContentPlacement(
  page: PageItem,
  plan: PosterPagePlan,
  layout: LayoutSettings
) {
  const occurrenceKey = posterOccurrenceKey(page.id);
  const override = layout.cellOverrides?.[occurrenceKey];
  const transform = override?.transform ?? page.overrides?.transform ?? IDENTITY_TRANSFORM;
  const clampedScaleX = Math.max(0.05, Math.min(10, transform.scaleX));
  const clampedScaleY = Math.max(0.05, Math.min(10, transform.scaleY));
  const contentWidthMm = plan.assembledWidthMm * clampedScaleX;
  const contentHeightMm = plan.assembledHeightMm * clampedScaleY;
  const contentXMm =
    plan.offsetInGridXMm +
    (plan.assembledWidthMm - contentWidthMm) / 2 +
    transform.x * plan.gridWidthMm;
  const contentYMm =
    plan.offsetInGridYMm +
    (plan.assembledHeightMm - contentHeightMm) / 2 +
    transform.y * plan.gridHeightMm;

  return {
    occurrenceKey,
    override,
    transform,
    contentXMm,
    contentYMm,
    contentWidthMm,
    contentHeightMm,
    effectiveScaleFactor: plan.scaleFactor * Math.max(clampedScaleX, clampedScaleY),
  };
}

/**
 * Generates one Master Poster Sheet per active source page showing the full assembled
 * puzzle grid (`gridWidthMm × gridHeightMm`) so the user sees all tile divisions at once
 * and can freely move, resize, rotate, crop, or annotate the artwork across tiles.
 */
export function computePosterMasterSheets(
  activePages: PageItem[],
  layout: LayoutSettings
): ComputedSheetSide[] {
  if (activePages.length === 0) return [];
  const poster = normalizePosterSettings(layout.poster);
  const marginsMm = {
    top: Math.max(0, layout.marginsMm.top),
    right: Math.max(0, layout.marginsMm.right),
    bottom: Math.max(0, layout.marginsMm.bottom),
    left: Math.max(0, layout.marginsMm.left),
  };
  const paperSizeLabel =
    layout.paperSize === 'Custom'
      ? `${Math.round(layout.customWidthMm)}×${Math.round(layout.customHeightMm)}mm`
      : layout.paperSize;

  return activePages.map((page, pageIdx) => {
    const plan = computePosterPagePlan(page, layout);
    const placed = resolvePosterMasterContentPlacement(page, plan, layout);

    return {
      sheetNumber: pageIdx + 1,
      side: 'front' as const,
      sideIndex: pageIdx + 1,
      widthMm: plan.gridWidthMm,
      heightMm: plan.gridHeightMm,
      marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
      cells: [
        {
          cellIndex: 0,
          row: 0,
          col: 0,
          page,
          globalPageNumber: pageIdx + 1,
          cellXMm: 0,
          cellYMm: 0,
          cellWidthMm: plan.gridWidthMm,
          cellHeightMm: plan.gridHeightMm,
          contentXMm: placed.contentXMm,
          contentYMm: placed.contentYMm,
          contentWidthMm: placed.contentWidthMm,
          contentHeightMm: placed.contentHeightMm,
          scaleFactor: placed.effectiveScaleFactor,
          effectiveRotation: page.rotation,
          occurrenceKey: placed.occurrenceKey,
          transform: placed.transform,
          zIndex: placed.override?.zIndex ?? 0,
          allowOverflow: true,
          posterMaster: {
            rows: plan.rows,
            cols: plan.cols,
            sheetWidthMm: plan.sheetWidthMm,
            sheetHeightMm: plan.sheetHeightMm,
            printableWidthMm: plan.printableWidthMm,
            printableHeightMm: plan.printableHeightMm,
            marginsMm,
            overlapMm: plan.overlapMm,
            stepXMm: plan.stepXMm,
            stepYMm: plan.stepYMm,
            assembledWidthMm: plan.assembledWidthMm,
            assembledHeightMm: plan.assembledHeightMm,
            gridWidthMm: plan.gridWidthMm,
            gridHeightMm: plan.gridHeightMm,
            showCutMarks: poster.showCutMarks,
            showTileLabels: poster.showTileLabels,
            paperSizeLabel,
          },
        },
      ],
    };
  });
}

export function computePosterImpositionSheets(
  activePages: PageItem[],
  layout: LayoutSettings
): ComputedSheetSide[] {
  if (activePages.length === 0) return [];
  const poster = normalizePosterSettings(layout.poster);
  const marginsMm = {
    top: Math.max(0, layout.marginsMm.top),
    right: Math.max(0, layout.marginsMm.right),
    bottom: Math.max(0, layout.marginsMm.bottom),
    left: Math.max(0, layout.marginsMm.left),
  };

  const sheets: ComputedSheetSide[] = [];
  let runningSideIdx = 1;

  activePages.forEach((page, pageIdx) => {
    const plan = computePosterPagePlan(page, layout);
    const placed = resolvePosterMasterContentPlacement(page, plan, layout);
    const clipBoxMm = {
      x: marginsMm.left,
      y: marginsMm.top,
      width: plan.printableWidthMm,
      height: plan.printableHeightMm,
    };

    for (let r = 0; r < plan.rows; r++) {
      for (let c = 0; c < plan.cols; c++) {
        const contentXMm = marginsMm.left + placed.contentXMm - c * plan.stepXMm;
        const contentYMm = marginsMm.top + placed.contentYMm - r * plan.stepYMm;

        sheets.push({
          sheetNumber: runningSideIdx,
          side: 'front',
          sideIndex: runningSideIdx,
          widthMm: plan.sheetWidthMm,
          heightMm: plan.sheetHeightMm,
          marginsMm,
          cells: [
            {
              cellIndex: 0,
              row: r,
              col: c,
              page,
              globalPageNumber: pageIdx + 1,
              cellXMm: clipBoxMm.x,
              cellYMm: clipBoxMm.y,
              cellWidthMm: clipBoxMm.width,
              cellHeightMm: clipBoxMm.height,
              contentXMm,
              contentYMm,
              contentWidthMm: placed.contentWidthMm,
              contentHeightMm: placed.contentHeightMm,
              scaleFactor: placed.effectiveScaleFactor,
              effectiveRotation: page.rotation,
              occurrenceKey: placed.occurrenceKey,
              transform: placed.transform,
              zIndex: placed.override?.zIndex ?? 0,
              allowOverflow: false,
              clipBoxMm,
              posterTile: {
                row: r + 1,
                col: c + 1,
                rows: plan.rows,
                cols: plan.cols,
                overlapMm: plan.overlapMm,
                overlapEdgesMm: {
                  top: r > 0 ? plan.overlapMm : 0,
                  right: c < plan.cols - 1 ? plan.overlapMm : 0,
                  bottom: r < plan.rows - 1 ? plan.overlapMm : 0,
                  left: c > 0 ? plan.overlapMm : 0,
                },
                assembledWidthMm: placed.contentWidthMm,
                assembledHeightMm: placed.contentHeightMm,
                gridWidthMm: plan.gridWidthMm,
                gridHeightMm: plan.gridHeightMm,
                showCutMarks: poster.showCutMarks,
                showTileLabels: poster.showTileLabels,
              },
            },
          ],
        });

        runningSideIdx += 1;
      }
    }
  });

  return sheets;
}
