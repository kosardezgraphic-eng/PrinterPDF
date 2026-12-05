import {
  STANDARD_PAPER_SIZES,
  type PageItem,
  type PageOrientation,
  type PaperSizeId,
  type SourceDocument,
} from '@shared/models';

export type StandardPaperSizeId = Exclude<PaperSizeId, 'Custom'>;

export interface DriverPaperOptionLike {
  id: PaperSizeId;
  name: string;
  widthMm: number;
  heightMm: number;
}

export interface PaperSizeMatch {
  paperSize: StandardPaperSizeId;
  label: string;
  standardWidthMm: number;
  standardHeightMm: number;
  orientation: PageOrientation;
  detectedWidthMm: number;
  detectedHeightMm: number;
  deltaMm: number;
  maxEdgeDiffMm: number;
  isExactMatch: boolean;
}

export interface PdfPaperRecommendation extends PaperSizeMatch {
  pdfPageCount: number;
  matchingPageCount: number;
  hasMixedSizes: boolean;
  sourceDocName?: string;
}

const STANDARD_PAPER_ENTRIES = Object.values(STANDARD_PAPER_SIZES);

/**
 * Computes effective displayed page size in mm after accounting for intrinsic 90/270 rotation.
 */
export function getEffectivePageDimensionsMm(
  page: Pick<PageItem, 'widthMm' | 'heightMm' | 'rotation'>
): { widthMm: number; heightMm: number; orientation: PageOrientation } {
  const rotated = page.rotation === 90 || page.rotation === 270;
  const rawW = Number.isFinite(page.widthMm) && page.widthMm > 0 ? page.widthMm : 210;
  const rawH = Number.isFinite(page.heightMm) && page.heightMm > 0 ? page.heightMm : 297;
  const widthMm = rotated ? rawH : rawW;
  const heightMm = rotated ? rawW : rawH;
  const orientation: PageOrientation = widthMm > heightMm + 0.5 ? 'landscape' : 'portrait';
  return {
    widthMm: Math.round(widthMm * 10) / 10,
    heightMm: Math.round(heightMm * 10) / 10,
    orientation,
  };
}

/**
 * Matches an arbitrary page width/height (in mm) to the closest standard paper size preset.
 */
export function recommendPaperSizeForDimensions(
  widthMm: number,
  heightMm: number
): PaperSizeMatch {
  const safeW = Number.isFinite(widthMm) && widthMm > 0 ? widthMm : 210;
  const safeH = Number.isFinite(heightMm) && heightMm > 0 ? heightMm : 297;
  const orientation: PageOrientation = safeW > safeH + 0.5 ? 'landscape' : 'portrait';
  const shortMm = Math.min(safeW, safeH);
  const longMm = Math.max(safeW, safeH);

  let bestEntry = STANDARD_PAPER_ENTRIES[4]; // A4 fallback
  let bestDelta = Number.POSITIVE_INFINITY;
  let bestMaxEdge = Number.POSITIVE_INFINITY;

  for (const entry of STANDARD_PAPER_ENTRIES) {
    const stdShort = Math.min(entry.widthMm, entry.heightMm);
    const stdLong = Math.max(entry.widthMm, entry.heightMm);
    const dShort = Math.abs(shortMm - stdShort);
    const dLong = Math.abs(longMm - stdLong);
    const delta = Math.hypot(dShort, dLong);
    const maxEdge = Math.max(dShort, dLong);
    if (
      delta < bestDelta - 0.01 ||
      (Math.abs(delta - bestDelta) <= 0.01 && maxEdge < bestMaxEdge)
    ) {
      bestEntry = entry;
      bestDelta = delta;
      bestMaxEdge = maxEdge;
    }
  }

  return {
    paperSize: bestEntry.id as StandardPaperSizeId,
    label: bestEntry.label,
    standardWidthMm: bestEntry.widthMm,
    standardHeightMm: bestEntry.heightMm,
    orientation,
    detectedWidthMm: Math.round(safeW * 10) / 10,
    detectedHeightMm: Math.round(safeH * 10) / 10,
    deltaMm: Math.round(bestDelta * 10) / 10,
    maxEdgeDiffMm: Math.round(bestMaxEdge * 10) / 10,
    isExactMatch: bestMaxEdge <= 2.5,
  };
}

/**
 * Detects the dominant page size across imported PDF documents and recommends
 * the closest standard paper size preset & orientation.
 */
export function detectPdfPaperRecommendation(
  documents: ReadonlyArray<SourceDocument>,
  pages: ReadonlyArray<PageItem>
): PdfPaperRecommendation | null {
  const pdfDocs = documents.filter((d) => d.fileType === 'pdf');
  const pdfDocIds = new Set(pdfDocs.map((d) => d.id));
  const pdfDocNames = new Map(pdfDocs.map((d) => [d.id, d.name]));

  const candidatePages = pages.filter((p) => {
    if (!(p.widthMm > 0 && p.heightMm > 0)) return false;
    if (pdfDocIds.size > 0) return pdfDocIds.has(p.documentId);
    return (p.documentName ?? '').toLowerCase().endsWith('.pdf');
  });

  if (candidatePages.length === 0) return null;

  const contentPages = candidatePages.filter((p) => !p.isBlankPage);
  const inspectedPages = contentPages.length > 0 ? contentPages : candidatePages;

  interface Bucket {
    match: PaperSizeMatch;
    count: number;
    firstIndex: number;
    hasHighlight: boolean;
    docId: string;
  }

  const buckets = new Map<string, Bucket>();
  const distinctSignatures = new Set<string>();

  inspectedPages.forEach((page, index) => {
    const eff = getEffectivePageDimensionsMm(page);
    const match = recommendPaperSizeForDimensions(eff.widthMm, eff.heightMm);
    const key = `${match.paperSize}:${match.orientation}`;
    distinctSignatures.add(
      `${match.paperSize}:${Math.round(eff.widthMm)}x${Math.round(eff.heightMm)}:${eff.orientation}`
    );

    const existing = buckets.get(key);
    if (existing) {
      existing.count += 1;
      if (page.isHighlighted) existing.hasHighlight = true;
    } else {
      buckets.set(key, {
        match,
        count: 1,
        firstIndex: index,
        hasHighlight: Boolean(page.isHighlighted),
        docId: page.documentId,
      });
    }
  });

  let winner: Bucket | null = null;
  for (const bucket of buckets.values()) {
    if (!winner) {
      winner = bucket;
      continue;
    }
    if (bucket.count > winner.count) {
      winner = bucket;
    } else if (bucket.count === winner.count) {
      if (bucket.hasHighlight && !winner.hasHighlight) {
        winner = bucket;
      } else if (bucket.hasHighlight === winner.hasHighlight && bucket.firstIndex < winner.firstIndex) {
        winner = bucket;
      }
    }
  }

  if (!winner) return null;

  const uniqueDocIds = new Set(inspectedPages.map((p) => p.documentId));
  const singleDocName =
    uniqueDocIds.size === 1
      ? pdfDocNames.get(winner.docId) ?? inspectedPages[0]?.documentName
      : undefined;

  return {
    ...winner.match,
    pdfPageCount: inspectedPages.length,
    matchingPageCount: winner.count,
    hasMixedSizes: buckets.size > 1 || distinctSignatures.size > 1,
    ...(singleDocName ? { sourceDocName: singleDocName } : {}),
  };
}

const PAPER_NAME_ALIASES: Record<StandardPaperSizeId, string[]> = {
  A0: ['a0', 'iso a0'],
  A1: ['a1', 'iso a1'],
  A2: ['a2', 'iso a2'],
  A3: ['a3', 'iso a3'],
  A4: ['a4', 'iso a4'],
  A5: ['a5', 'iso a5'],
  A6: ['a6', 'iso a6'],
  B4: ['b4', 'jis b4', 'iso b4'],
  B5: ['b5', 'jis b5', 'iso b5'],
  Letter: ['letter', 'us letter', 'na letter', 'north america letter'],
  Legal: ['legal', 'us legal', 'na legal'],
};

/**
 * Finds the best matching printer driver paper option for a recommended standard paper size.
 */
export function findDriverPaperOptionForPreset<T extends DriverPaperOptionLike>(
  recommended: StandardPaperSizeId,
  paperOptions: ReadonlyArray<T>
): T | undefined {
  if (paperOptions.length === 0) return undefined;

  const exactById = paperOptions.find((o) => o.id === recommended);
  if (exactById) return exactById;

  const aliases = PAPER_NAME_ALIASES[recommended];
  const exactByAlias = paperOptions.find((o) => {
    const normalized = o.name.trim().toLowerCase();
    return aliases.some((alias) => normalized === alias || normalized.includes(alias));
  });
  if (exactByAlias) return exactByAlias;

  const std = STANDARD_PAPER_SIZES[recommended];
  const stdShort = Math.min(std.widthMm, std.heightMm);
  const stdLong = Math.max(std.widthMm, std.heightMm);

  let closest: T | undefined;
  let closestDist = 4.0; // max 4 mm tolerance to avoid matching wildly wrong driver papers
  for (const opt of paperOptions) {
    const oShort = Math.min(opt.widthMm, opt.heightMm);
    const oLong = Math.max(opt.widthMm, opt.heightMm);
    const dist = Math.hypot(oShort - stdShort, oLong - stdLong);
    if (dist <= closestDist) {
      closestDist = dist;
      closest = opt;
    }
  }
  return closest;
}

/**
 * Checks whether the active print configuration already matches the recommended preset & orientation.
 */
export function isPrintConfigMatchingRecommendation(
  current: {
    paperSize?: PaperSizeId | string;
    widthMm?: number;
    heightMm?: number;
    orientation?: PageOrientation;
  },
  recommendation: PdfPaperRecommendation
): boolean {
  const orientationMatches = !current.orientation || current.orientation === recommendation.orientation;
  if (!orientationMatches) return false;

  if (current.paperSize && current.paperSize === recommendation.paperSize) {
    return true;
  }

  if (
    typeof current.widthMm === 'number' &&
    typeof current.heightMm === 'number' &&
    current.widthMm > 0 &&
    current.heightMm > 0
  ) {
    const cShort = Math.min(current.widthMm, current.heightMm);
    const cLong = Math.max(current.widthMm, current.heightMm);
    const rShort = Math.min(recommendation.standardWidthMm, recommendation.standardHeightMm);
    const rLong = Math.max(recommendation.standardWidthMm, recommendation.standardHeightMm);
    return Math.abs(cShort - rShort) <= 2.5 && Math.abs(cLong - rLong) <= 2.5;
  }

  return false;
}
