/**
 * PrintStudio Pro — Instant Page/Sheet Counter & Granular Price Calculator Engine (B1 - B2)
 * Computes files, pages, selected pages, N-Up & Duplex physical sheets,
 * paper size/orientation breakdown, ink coverage, and multi-size / simplex-duplex / tiered print pricing.
 */

import {
  DEFAULT_PRINT_PRICING_CONFIG,
  type AppSettings,
  type CounterSummary,
  type EffectsSettings,
  type FileCountSummary,
  type LayoutSettings,
  type PageItem,
  type PaperBreakdownItem,
  type PrintPricingConfig,
  type PrintRunTier,
  type SizeTariffRatesRials,
  type SourceDocument,
} from '@shared/models';
import { computeImpositionSheets, getSheetDimensionsMm } from './layoutEngine';

export function classifyPaperSizeLabel(widthMm: number, heightMm: number): string {
  const short = Math.min(widthMm, heightMm);
  const long = Math.max(widthMm, heightMm);

  const match = (w: number, h: number) =>
    Math.abs(short - w) <= 4 && Math.abs(long - h) <= 4;

  if (match(210, 297)) return 'A4';
  if (match(297, 420)) return 'A3';
  if (match(320, 450)) return 'SRA3';
  if (match(148, 210)) return 'A5';
  if (match(105, 148)) return 'A6';
  if (match(420, 594)) return 'A2';
  if (match(594, 841)) return 'A1';
  if (match(841, 1189)) return 'A0';
  if (match(250, 353)) return 'B4';
  if (match(176, 250)) return 'B5';
  if (match(215.9, 279.4)) return 'Letter';
  if (match(215.9, 355.6)) return 'Legal';
  return `${Math.round(short)}×${Math.round(long)} mm`;
}

export type QuoteColorModeOverride = 'auto' | 'color' | 'bw';
export type QuoteSideModeOverride = 'auto' | 'simplex' | 'duplex';
export type QuoteSizeBasisOverride = 'auto' | 'sheet' | 'page';

export interface PrintQuoteOptions {
  /** Number of copies / print run (تیراژ). Defaults to 1. */
  copies?: number;
  /** Override color mode for quick quoting ('auto' follows file & effects). */
  colorModeOverride?: QuoteColorModeOverride;
  /** Override simplex/duplex for quick quoting ('auto' follows layout.duplexMode). */
  sideModeOverride?: QuoteSideModeOverride;
  /** Override paper size label ('auto' follows detected sheet/page sizes, e.g. 'A4', 'A3'). */
  paperSizeOverride?: string;
  /** Override size basis ('auto' | 'sheet' | 'page'). */
  sizeBasisOverride?: QuoteSizeBasisOverride;
  /** Optional EffectsSettings so grayscale/B&W effects bill as B&W. */
  effects?: Partial<Pick<EffectsSettings, 'enabled' | 'grayscale' | 'blackAndWhite' | 'scope' | 'targetPageIds'>>;
  /** Optional pricing config override. */
  pricingConfig?: PrintPricingConfig;
}

export interface ManualQuoteInput {
  paperSize: string;
  colorPages: number;
  bwPages: number;
  sideMode: 'simplex' | 'duplex';
  copies: number;
  pricingConfig?: PrintPricingConfig;
}

export interface QuoteLineItem {
  key: string;
  sizeLabel: string;
  colorMode: 'color' | 'bw';
  sideMode: 'simplex' | 'duplex';
  /** Billable units per 1 copy (physical sheets when per-sheet, sides/pages when per-side or simplex) */
  unitsPerCopy: number;
  /** Total billable units across all copies */
  totalUnits: number;
  /** Total printed impressions/pages across all copies */
  impressionsCount: number;
  /** Tier-1 base rate per unit in Rials */
  baseUnitRateRials: number;
  /** Effective unit rate after applying the matched quantity tier */
  effectiveUnitRateRials: number;
  /** Subtotal for this line item in Rials */
  lineTotalRials: number;
}

export interface TierComparisonItem {
  tier: PrintRunTier;
  sampleCopies: number;
  totalBillableUnits: number;
  perCopyCostRials: number;
  totalCostRials: number;
  savingsPercentVsBase: number;
  isCurrentTier: boolean;
}

export interface PrintPriceQuote {
  copies: number;
  effectiveSizeBasis: 'sheet' | 'page';
  effectiveDuplex: boolean;
  sheetsPerCopy: number;
  impressionsPerCopy: number;
  totalBillableUnits: number;
  totalPhysicalSheets: number;
  totalImpressions: number;
  matchedTier: PrintRunTier;
  tierMatchedQuantity: number;
  lineItems: QuoteLineItem[];
  subtotalBeforeSetupRials: number;
  setupFeeRials: number;
  basePriceTotalRials: number;
  tierSavingsRials: number;
  totalCostRials: number;
  perCopyCostRials: number;
  perUnitAvgCostRials: number;
  tierComparisons: TierComparisonItem[];
}

function getEffectivePageColor(
  page: PageItem,
  colorOverride: QuoteColorModeOverride,
  effects?: PrintQuoteOptions['effects']
): 'color' | 'bw' | 'blank' {
  if (page.colorProfile === 'blank' || page.isBlankPage) return 'blank';
  if (colorOverride === 'color') return 'color';
  if (colorOverride === 'bw') return 'bw';

  if (page.overrides?.grayscale || page.overrides?.threshold) {
    return 'bw';
  }
  if (effects?.enabled && (effects.grayscale || effects.blackAndWhite)) {
    if (effects.scope !== 'selected') return 'bw';
    const targetIds = effects.targetPageIds;
    if (targetIds ? targetIds.includes(page.id) : page.isHighlighted) {
      return 'bw';
    }
  }
  return page.colorProfile === 'color' ? 'color' : 'bw';
}

export function resolveSizeBaseRates(
  pricingConfig: PrintPricingConfig,
  sizeLabel: string
): SizeTariffRatesRials {
  return (
    pricingConfig.sizeRates[sizeLabel] ??
    pricingConfig.sizeRates.Custom ??
    DEFAULT_PRINT_PRICING_CONFIG.sizeRates.Custom
  );
}

export function resolveEffectiveRateForTier(
  pricingConfig: PrintPricingConfig,
  tier: PrintRunTier,
  sizeLabel: string,
  colorMode: 'color' | 'bw',
  sideMode: 'simplex' | 'duplex'
): { baseRate: number; effectiveRate: number } {
  const baseRates = resolveSizeBaseRates(pricingConfig, sizeLabel);
  const pick = (r: SizeTariffRatesRials): number => {
    if (colorMode === 'color') {
      return sideMode === 'duplex' ? r.colorDuplex : r.colorSimplex;
    }
    return sideMode === 'duplex' ? r.bwDuplex : r.bwSimplex;
  };
  const baseRate = pick(baseRates);
  if (tier.useCustomRates && tier.sizeRates) {
    const customSizeRates = tier.sizeRates[sizeLabel] ?? tier.sizeRates.Custom;
    if (customSizeRates) {
      return { baseRate, effectiveRate: pick(customSizeRates) };
    }
  }
  const multiplier = Math.max(0, 1 - tier.discountPercent / 100);
  return {
    baseRate,
    effectiveRate: Math.round(baseRate * multiplier),
  };
}

export function matchQuantityTier(
  tiers: PrintRunTier[],
  quantity: number
): PrintRunTier {
  const sorted = [...tiers].sort((a, b) => a.minQty - b.minQty);
  if (sorted.length === 0) {
    return DEFAULT_PRINT_PRICING_CONFIG.tiers[0];
  }
  const safeQty = Math.max(1, Math.round(quantity));
  const exact = sorted.find(
    (t) => safeQty >= t.minQty && (t.maxQty === null || safeQty <= t.maxQty)
  );
  if (exact) return exact;
  if (safeQty < sorted[0].minQty) return sorted[0];
  return sorted[sorted.length - 1];
}

interface RawUnitAccumulator {
  sizeLabel: string;
  colorMode: 'color' | 'bw';
  sideMode: 'simplex' | 'duplex';
  unitsPerCopy: number;
  impressionsPerCopy: number;
}

function finalizeQuoteFromAccumulators(
  accumulators: RawUnitAccumulator[],
  sheetsPerCopy: number,
  impressionsPerCopy: number,
  effectiveSizeBasis: 'sheet' | 'page',
  effectiveDuplex: boolean,
  copies: number,
  pricingConfig: PrintPricingConfig
): PrintPriceQuote {
  const safeCopies = Math.max(1, Math.round(copies));
  const unitsPerCopyTotal = accumulators.reduce((s, a) => s + a.unitsPerCopy, 0);
  const totalBillableUnits = Number((unitsPerCopyTotal * safeCopies).toFixed(4));
  const totalPhysicalSheets = sheetsPerCopy * safeCopies;
  const totalImpressions = impressionsPerCopy * safeCopies;

  const sortedTiers = [...pricingConfig.tiers].sort((a, b) => a.minQty - b.minQty);
  const tierList =
    sortedTiers.length > 0 ? sortedTiers : DEFAULT_PRINT_PRICING_CONFIG.tiers;

  const computeForCopiesAndTier = (qtyCopies: number, tier: PrintRunTier) => {
    const lineItems: QuoteLineItem[] = accumulators.map((acc) => {
      const { baseRate, effectiveRate } = resolveEffectiveRateForTier(
        pricingConfig,
        tier,
        acc.sizeLabel,
        acc.colorMode,
        acc.sideMode
      );
      const totalUnits = Number((acc.unitsPerCopy * qtyCopies).toFixed(4));
      const impressionsCount = acc.impressionsPerCopy * qtyCopies;
      const lineTotalRials = Math.round(totalUnits * effectiveRate);
      return {
        key: `${acc.sizeLabel}|${acc.colorMode}|${acc.sideMode}`,
        sizeLabel: acc.sizeLabel,
        colorMode: acc.colorMode,
        sideMode: acc.sideMode,
        unitsPerCopy: acc.unitsPerCopy,
        totalUnits,
        impressionsCount,
        baseUnitRateRials: baseRate,
        effectiveUnitRateRials: effectiveRate,
        lineTotalRials,
      };
    });

    const subtotalBeforeSetupRials = lineItems.reduce(
      (sum, li) => sum + li.lineTotalRials,
      0
    );
    const baseSubtotal = lineItems.reduce(
      (sum, li) => sum + Math.round(li.totalUnits * li.baseUnitRateRials),
      0
    );
    const setupFeeRials =
      totalUnitsFromAccumulators(accumulators, qtyCopies) > 0
        ? Math.max(0, Math.round(pricingConfig.setupFeeRials ?? 0))
        : 0;
    const totalCostRials = subtotalBeforeSetupRials + setupFeeRials;
    const basePriceTotalRials = baseSubtotal + setupFeeRials;
    return {
      lineItems,
      subtotalBeforeSetupRials,
      setupFeeRials,
      basePriceTotalRials,
      totalCostRials,
    };
  };

  const tierMatchedQuantity =
    pricingConfig.tierBasis === 'copies'
      ? safeCopies
      : Math.max(1, Math.round(totalBillableUnits));
  const matchedTier = matchQuantityTier(tierList, tierMatchedQuantity);
  const active = computeForCopiesAndTier(safeCopies, matchedTier);

  const tierSavingsRials = Math.max(
    0,
    active.basePriceTotalRials - active.totalCostRials
  );
  const perCopyCostRials = Math.round(active.totalCostRials / safeCopies);
  const perUnitAvgCostRials =
    totalBillableUnits > 0
      ? Math.round(active.subtotalBeforeSetupRials / totalBillableUnits)
      : 0;

  const tierComparisons: TierComparisonItem[] = tierList.map((tier) => {
    const isCurrentTier = tier.id === matchedTier.id;
    const sampleCopies = isCurrentTier
      ? safeCopies
      : pricingConfig.tierBasis === 'copies'
        ? Math.max(1, tier.minQty)
        : unitsPerCopyTotal > 0
          ? Math.max(1, Math.ceil(tier.minQty / unitsPerCopyTotal))
          : Math.max(1, tier.minQty);
    const calc = computeForCopiesAndTier(sampleCopies, tier);
    const sampleUnits = Number((unitsPerCopyTotal * sampleCopies).toFixed(4));
    const savingsPercentVsBase =
      calc.basePriceTotalRials > 0
        ? Number(
            (
              ((calc.basePriceTotalRials - calc.totalCostRials) /
                calc.basePriceTotalRials) *
              100
            ).toFixed(1)
          )
        : 0;
    return {
      tier,
      sampleCopies,
      totalBillableUnits: sampleUnits,
      perCopyCostRials: Math.round(calc.totalCostRials / sampleCopies),
      totalCostRials: calc.totalCostRials,
      savingsPercentVsBase,
      isCurrentTier,
    };
  });

  return {
    copies: safeCopies,
    effectiveSizeBasis,
    effectiveDuplex,
    sheetsPerCopy,
    impressionsPerCopy,
    totalBillableUnits,
    totalPhysicalSheets,
    totalImpressions,
    matchedTier,
    tierMatchedQuantity,
    lineItems: active.lineItems,
    subtotalBeforeSetupRials: active.subtotalBeforeSetupRials,
    setupFeeRials: active.setupFeeRials,
    basePriceTotalRials: active.basePriceTotalRials,
    tierSavingsRials,
    totalCostRials: active.totalCostRials,
    perCopyCostRials,
    perUnitAvgCostRials,
    tierComparisons,
  };
}

function totalUnitsFromAccumulators(
  accumulators: RawUnitAccumulator[],
  copies: number
): number {
  return accumulators.reduce((sum, a) => sum + a.unitsPerCopy * copies, 0);
}

/**
 * Full multi-size, simplex/duplex, color/B&W, and quantity-tier price calculation
 * from the active workspace documents, pages, imposition layout, and effects.
 */
export function computePrintPriceQuote(
  pages: PageItem[],
  layout: LayoutSettings,
  settings: Pick<
    AppSettings,
    'bwPageTariffRials' | 'colorPageTariffRials' | 'duplexDiscountPercent' | 'pricingConfig'
  >,
  options?: PrintQuoteOptions
): PrintPriceQuote {
  const pricingConfig = settings.pricingConfig ?? DEFAULT_PRINT_PRICING_CONFIG;
  const copies = Math.max(1, Math.round(options?.copies ?? 1));
  const colorOverride = options?.colorModeOverride ?? 'auto';
  const sideOverride = options?.sideModeOverride ?? 'auto';
  const paperOverride =
    options?.paperSizeOverride && options.paperSizeOverride !== 'auto'
      ? options.paperSizeOverride
      : undefined;

  const isImposed =
    Boolean(layout.booklet?.enabled) ||
    Boolean(layout.poster?.enabled) ||
    Boolean(layout.customCells && layout.customCells.length > 0) ||
    layout.rows * layout.cols > 1;

  const requestedBasis = options?.sizeBasisOverride ?? pricingConfig.sizeBasis ?? 'auto';
  const effectiveSizeBasis: 'sheet' | 'page' =
    requestedBasis === 'auto' ? (isImposed ? 'sheet' : 'page') : requestedBasis;

  const effectiveDuplex =
    sideOverride === 'auto'
      ? layout.duplexMode !== 'none'
      : sideOverride === 'duplex';

  const accumMap = new Map<string, RawUnitAccumulator>();
  const addAcc = (
    sizeLabel: string,
    colorMode: 'color' | 'bw',
    sideMode: 'simplex' | 'duplex',
    unitsPerCopy: number,
    impressionsPerCopy: number
  ) => {
    if (unitsPerCopy <= 0 && impressionsPerCopy <= 0) return;
    const key = `${sizeLabel}|${colorMode}|${sideMode}`;
    const existing = accumMap.get(key) ?? {
      sizeLabel,
      colorMode,
      sideMode,
      unitsPerCopy: 0,
      impressionsPerCopy: 0,
    };
    existing.unitsPerCopy += unitsPerCopy;
    existing.impressionsPerCopy += impressionsPerCopy;
    accumMap.set(key, existing);
  };

  let sheetsPerCopy = 0;
  let impressionsPerCopy = 0;

  if (effectiveSizeBasis === 'sheet') {
    const effectiveLayout: LayoutSettings =
      sideOverride === 'auto'
        ? layout
        : {
            ...layout,
            duplexMode:
              sideOverride === 'duplex'
                ? layout.duplexMode === 'none'
                  ? 'long-edge'
                  : layout.duplexMode
                : 'none',
          };
    const sheets = computeImpositionSheets(pages, effectiveLayout);
    const populatedSides = sheets.filter((side) =>
      side.cells.some((c) => c.page !== null)
    );
    impressionsPerCopy = populatedSides.length;
    sheetsPerCopy = effectiveDuplex
      ? Math.ceil(populatedSides.length / 2)
      : populatedSides.length;

    const dims = getSheetDimensionsMm(layout);
    const sheetSizeLabel =
      paperOverride ??
      (layout.paperSize !== 'Custom'
        ? layout.paperSize
        : classifyPaperSizeLabel(dims.widthMm, dims.heightMm));

    const classifySide = (
      side: (typeof populatedSides)[number]
    ): 'color' | 'bw' | 'blank' => {
      let hasBw = false;
      for (const cell of side.cells) {
        if (!cell.page) continue;
        const c = getEffectivePageColor(cell.page, colorOverride, options?.effects);
        if (c === 'color') return 'color';
        if (c === 'bw') hasBw = true;
      }
      return hasBw ? 'bw' : 'blank';
    };

    if (!effectiveDuplex) {
      for (const side of populatedSides) {
        const sc = classifySide(side);
        if (sc === 'blank') continue;
        addAcc(sheetSizeLabel, sc, 'simplex', 1, 1);
      }
    } else {
      // Group populated sides into physical sheet pairs (front/back)
      const bySheetNum = new Map<
        number,
        { front?: (typeof populatedSides)[number]; back?: (typeof populatedSides)[number] }
      >();
      for (const side of populatedSides) {
        const entry = bySheetNum.get(side.sheetNumber) ?? {};
        if (side.side === 'back') entry.back = side;
        else entry.front = side;
        bySheetNum.set(side.sheetNumber, entry);
      }
      for (const pair of bySheetNum.values()) {
        const fColor = pair.front ? classifySide(pair.front) : 'blank';
        const bColor = pair.back ? classifySide(pair.back) : 'blank';
        if (fColor === 'blank' && bColor === 'blank') continue;

        if (fColor !== 'blank' && bColor !== 'blank') {
          // Both sides printed -> true duplex sheet
          if (pricingConfig.duplexPricingBasis === 'per-side') {
            addAcc(sheetSizeLabel, fColor, 'duplex', 1, 1);
            addAcc(sheetSizeLabel, bColor, 'duplex', 1, 1);
          } else {
            if (fColor === bColor) {
              addAcc(sheetSizeLabel, fColor, 'duplex', 1, 2);
            } else {
              addAcc(sheetSizeLabel, fColor, 'duplex', 0.5, 1);
              addAcc(sheetSizeLabel, bColor, 'duplex', 0.5, 1);
            }
          }
        } else {
          // Single populated face on a duplex pass (odd trailing side) -> simplex charge
          const onlyColor = fColor !== 'blank' ? fColor : bColor;
          if (onlyColor !== 'blank') {
            addAcc(sheetSizeLabel, onlyColor, 'simplex', 1, 1);
          }
        }
      }
    }
  } else {
    // 'page' basis: pair/count selected pages by their own paper size (or override)
    const selectedNonBlank = pages
      .filter((p) => p.selectedForPrint)
      .map((p) => {
        const isRot = p.rotation === 90 || p.rotation === 270;
        const effW = isRot ? p.heightMm : p.widthMm;
        const effH = isRot ? p.widthMm : p.heightMm;
        const sizeLabel = paperOverride ?? classifyPaperSizeLabel(effW, effH);
        const color = getEffectivePageColor(p, colorOverride, options?.effects);
        return { page: p, sizeLabel, color };
      })
      .filter((entry) => entry.color !== 'blank');

    impressionsPerCopy = selectedNonBlank.length;

    if (!effectiveDuplex) {
      sheetsPerCopy = selectedNonBlank.length;
      for (const item of selectedNonBlank) {
        if (item.color === 'blank') continue;
        addAcc(item.sizeLabel, item.color, 'simplex', 1, 1);
      }
    } else {
      // Group consecutive pages by paper size so mixed A4+A3 jobs pair cleanly within each paper size
      const bySize = new Map<string, Array<'color' | 'bw'>>();
      for (const item of selectedNonBlank) {
        if (item.color === 'blank') continue;
        const list = bySize.get(item.sizeLabel) ?? [];
        list.push(item.color);
        bySize.set(item.sizeLabel, list);
      }
      for (const [sizeLabel, list] of bySize.entries()) {
        sheetsPerCopy += Math.ceil(list.length / 2);
        for (let i = 0; i < list.length; i += 2) {
          const front = list[i];
          const back = list[i + 1];
          if (back) {
            if (pricingConfig.duplexPricingBasis === 'per-side') {
              addAcc(sizeLabel, front, 'duplex', 1, 1);
              addAcc(sizeLabel, back, 'duplex', 1, 1);
            } else if (front === back) {
              addAcc(sizeLabel, front, 'duplex', 1, 2);
            } else {
              addAcc(sizeLabel, front, 'duplex', 0.5, 1);
              addAcc(sizeLabel, back, 'duplex', 0.5, 1);
            }
          } else {
            addAcc(sizeLabel, front, 'simplex', 1, 1);
          }
        }
      }
    }
  }

  const accumulators = Array.from(accumMap.values());
  return finalizeQuoteFromAccumulators(
    accumulators,
    sheetsPerCopy,
    impressionsPerCopy,
    effectiveSizeBasis,
    effectiveDuplex,
    copies,
    pricingConfig
  );
}

/**
 * Computes an instant price quote for manual inputs (even when no file is loaded in workspace).
 */
export function computeManualPrintPriceQuote(
  input: ManualQuoteInput
): PrintPriceQuote {
  const pricingConfig = input.pricingConfig ?? DEFAULT_PRINT_PRICING_CONFIG;
  const colorCount = Math.max(0, Math.round(input.colorPages));
  const bwCount = Math.max(0, Math.round(input.bwPages));
  const totalPages = colorCount + bwCount;
  const copies = Math.max(1, Math.round(input.copies));
  const isDuplex = input.sideMode === 'duplex';

  const accumulators: RawUnitAccumulator[] = [];
  if (!isDuplex) {
    if (colorCount > 0) {
      accumulators.push({
        sizeLabel: input.paperSize,
        colorMode: 'color',
        sideMode: 'simplex',
        unitsPerCopy: colorCount,
        impressionsPerCopy: colorCount,
      });
    }
    if (bwCount > 0) {
      accumulators.push({
        sizeLabel: input.paperSize,
        colorMode: 'bw',
        sideMode: 'simplex',
        unitsPerCopy: bwCount,
        impressionsPerCopy: bwCount,
      });
    }
    return finalizeQuoteFromAccumulators(
      accumulators,
      totalPages,
      totalPages,
      'page',
      false,
      copies,
      pricingConfig
    );
  }

  // Duplex manual input: pair total pages into duplex sheets + optional trailing single page
  const duplexPairs = Math.floor(totalPages / 2);
  const hasTrailingSimplex = totalPages % 2 === 1;
  // Distribute color/bw across pairs cleanly: pair color pages first, then mixed, then bw
  let remColor = colorCount;
  let remBw = bwCount;
  let colorDuplexUnits = 0;
  let colorDuplexImpr = 0;
  let bwDuplexUnits = 0;
  let bwDuplexImpr = 0;

  for (let i = 0; i < duplexPairs; i++) {
    const a: 'color' | 'bw' = remColor > 0 ? (remColor--, 'color') : (remBw--, 'bw');
    const b: 'color' | 'bw' = remColor > 0 ? (remColor--, 'color') : (remBw--, 'bw');
    if (pricingConfig.duplexPricingBasis === 'per-side') {
      if (a === 'color') { colorDuplexUnits += 1; colorDuplexImpr += 1; } else { bwDuplexUnits += 1; bwDuplexImpr += 1; }
      if (b === 'color') { colorDuplexUnits += 1; colorDuplexImpr += 1; } else { bwDuplexUnits += 1; bwDuplexImpr += 1; }
    } else if (a === b) {
      if (a === 'color') { colorDuplexUnits += 1; colorDuplexImpr += 2; }
      else { bwDuplexUnits += 1; bwDuplexImpr += 2; }
    } else {
      colorDuplexUnits += 0.5;
      colorDuplexImpr += 1;
      bwDuplexUnits += 0.5;
      bwDuplexImpr += 1;
    }
  }

  if (colorDuplexUnits > 0) {
    accumulators.push({
      sizeLabel: input.paperSize,
      colorMode: 'color',
      sideMode: 'duplex',
      unitsPerCopy: colorDuplexUnits,
      impressionsPerCopy: colorDuplexImpr,
    });
  }
  if (bwDuplexUnits > 0) {
    accumulators.push({
      sizeLabel: input.paperSize,
      colorMode: 'bw',
      sideMode: 'duplex',
      unitsPerCopy: bwDuplexUnits,
      impressionsPerCopy: bwDuplexImpr,
    });
  }
  if (hasTrailingSimplex) {
    const tailColor: 'color' | 'bw' = remColor > 0 ? 'color' : 'bw';
    accumulators.push({
      sizeLabel: input.paperSize,
      colorMode: tailColor,
      sideMode: 'simplex',
      unitsPerCopy: 1,
      impressionsPerCopy: 1,
    });
  }

  return finalizeQuoteFromAccumulators(
    accumulators,
    Math.ceil(totalPages / 2),
    totalPages,
    'page',
    true,
    copies,
    pricingConfig
  );
}

export function computeCounterSummary(
  documents: SourceDocument[],
  pages: PageItem[],
  layout: LayoutSettings,
  settings: Pick<
    AppSettings,
    'bwPageTariffRials' | 'colorPageTariffRials' | 'duplexDiscountPercent' | 'pricingConfig'
  >,
  options?: Pick<PrintQuoteOptions, 'copies' | 'effects'>
): CounterSummary {
  const selectedPagesList = pages.filter((p) => p.selectedForPrint);
  const highlightedPagesList = pages.filter((p) => p.isHighlighted);

  const colorPages = selectedPagesList.filter((p) => p.colorProfile === 'color').length;
  const bwPages = selectedPagesList.filter((p) => p.colorProfile === 'grayscale').length;
  const blankPages = selectedPagesList.filter(
    (p) => p.colorProfile === 'blank' || p.isBlankPage
  ).length;

  const sheets = computeImpositionSheets(pages, layout);
  const populatedSides = sheets.filter((side) =>
    side.cells.some((c) => c.page !== null)
  );
  const totalImpressions = populatedSides.length;
  const isDuplex = layout.duplexMode !== 'none';
  const totalPhysicalSheets = isDuplex
    ? Math.ceil(populatedSides.length / 2)
    : populatedSides.length;

  const cellsPerSheet =
    !layout.booklet?.enabled && layout.customCells && layout.customCells.length > 0
      ? layout.customCells.some((s) => s.sheetIndex !== undefined)
        ? Math.max(1, ...populatedSides.map((side) => side.cells.length))
        : layout.customCells.length
      : Math.max(1, layout.rows * layout.cols);

  const totalInk = selectedPagesList.reduce(
    (acc, p) => acc + (p.inkCoveragePercent || 0),
    0
  );
  const averageInkCoveragePercent =
    selectedPagesList.length > 0
      ? Number((totalInk / selectedPagesList.length).toFixed(1))
      : 0;

  // Breakdown by paper size + orientation
  const sizeMap = new Map<string, PaperBreakdownItem>();
  for (const page of pages) {
    const isRotated = page.rotation === 90 || page.rotation === 270;
    const effW = isRotated ? page.heightMm : page.widthMm;
    const effH = isRotated ? page.widthMm : page.heightMm;
    const orientation = effW > effH ? 'landscape' : 'portrait';
    const sizeLabel = classifyPaperSizeLabel(effW, effH);
    const key = `${sizeLabel}-${orientation}`;

    const existing = sizeMap.get(key) ?? {
      sizeLabel,
      orientation,
      totalPages: 0,
      selectedPages: 0,
      colorPages: 0,
      bwPages: 0,
      blankPages: 0,
    };

    existing.totalPages += 1;
    if (page.selectedForPrint) {
      existing.selectedPages += 1;
      if (page.colorProfile === 'color') existing.colorPages += 1;
      else if (page.colorProfile === 'grayscale') existing.bwPages += 1;
      else existing.blankPages += 1;
    }
    sizeMap.set(key, existing);
  }

  // Breakdown by file
  const byFile: FileCountSummary[] = documents.map((doc) => {
    const docPages = pages.filter((p) => p.documentId === doc.id);
    const sel = docPages.filter((p) => p.selectedForPrint);
    return {
      documentId: doc.id,
      documentName: doc.name,
      fileSize: doc.fileSize,
      totalPages: docPages.length,
      selectedPages: sel.length,
      colorPages: sel.filter((p) => p.colorProfile === 'color').length,
      bwPages: sel.filter((p) => p.colorProfile === 'grayscale').length,
      blankPages: sel.filter((p) => p.colorProfile === 'blank' || p.isBlankPage).length,
    };
  });

  // Granular pricing when pricingConfig is provided, otherwise preserve legacy formula
  let estimatedCostRials: number;
  if (settings.pricingConfig) {
    const quote = computePrintPriceQuote(pages, layout, settings, {
      copies: options?.copies ?? 1,
      effects: options?.effects,
      pricingConfig: settings.pricingConfig,
    });
    estimatedCostRials = quote.totalCostRials;
  } else {
    const rawCost =
      colorPages * settings.colorPageTariffRials +
      bwPages * settings.bwPageTariffRials;
    const discountMultiplier = isDuplex
      ? Math.max(0, 1 - settings.duplexDiscountPercent / 100)
      : 1;
    estimatedCostRials = Math.round(rawCost * discountMultiplier);
  }

  return {
    totalFiles: documents.length,
    totalPages: pages.length,
    selectedPages: selectedPagesList.length,
    highlightedPages: highlightedPagesList.length,
    colorPages,
    bwPages,
    blankPages,
    totalImpressions,
    totalPhysicalSheets,
    cellsPerSheet,
    isDuplex,
    averageInkCoveragePercent,
    estimatedCostRials,
    byPaperSize: Array.from(sizeMap.values()),
    byFile,
  };
}
