// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PRINT_PRICING_CONFIG,
  sanitizeAppSettings,
  type LayoutSettings,
  type PageItem,
  type PrintPricingConfig,
} from '@shared/models';
import {
  computeCounterSummary,
  computeManualPrintPriceQuote,
  computePrintPriceQuote,
} from './counterEngine';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';
import { PriceCalculatorModal } from '../components/PriceCalculatorModal';

function makePage(
  id: string,
  colorProfile: 'color' | 'grayscale' | 'blank',
  widthMm = 210,
  heightMm = 297
): PageItem {
  return {
    id,
    documentId: 'doc-1',
    documentName: 'QuoteJob.pdf',
    sourcePageNumber: 1,
    widthMm,
    heightMm,
    rotation: 0,
    selectedForPrint: true,
    isHighlighted: false,
    isBlankPage: colorProfile === 'blank',
    colorProfile,
    inkCoveragePercent: colorProfile === 'blank' ? 0 : 20,
  };
}

describe('Granular Print Price Calculator Engine', () => {
  const baseLayout: LayoutSettings = {
    ...DEFAULT_LAYOUT,
    paperSize: 'A4',
    rows: 1,
    cols: 1,
    duplexMode: 'none',
  };

  it('prices different paper sizes, color vs B&W, and simplex vs duplex using dedicated tariffs', () => {
    // Mixed 1-Up document: 2 A4 Color, 2 A4 B&W, 2 A3 Color
    const pages = [
      makePage('p1', 'color', 210, 297),
      makePage('p2', 'color', 210, 297),
      makePage('p3', 'grayscale', 210, 297),
      makePage('p4', 'grayscale', 210, 297),
      makePage('p5', 'color', 297, 420),
      makePage('p6', 'color', 297, 420),
    ];

    const simplexQuote = computePrintPriceQuote(pages, baseLayout, DEFAULT_SETTINGS, {
      copies: 1,
    });
    // Tier 1 (1-50): A4 Color Simplex = 65,000*2 (130k) + A4 BW Simplex = 15,000*2 (30k) + A3 Color Simplex = 130,000*2 (260k) = 420,000
    expect(simplexQuote.effectiveDuplex).toBe(false);
    expect(simplexQuote.totalPhysicalSheets).toBe(6);
    expect(simplexQuote.totalCostRials).toBe(420_000);

    // Same job in Duplex ('long-edge', per-sheet):
    // A4 pairs into 1 Color duplex sheet (115,000) + 1 BW duplex sheet (26,000)
    // A3 pairs into 1 Color duplex sheet (230,000)
    // Total = 371,000 IRR
    const duplexQuote = computePrintPriceQuote(
      pages,
      { ...baseLayout, duplexMode: 'long-edge' },
      DEFAULT_SETTINGS,
      { copies: 1 }
    );
    expect(duplexQuote.effectiveDuplex).toBe(true);
    expect(duplexQuote.totalPhysicalSheets).toBe(3);
    expect(duplexQuote.totalCostRials).toBe(371_000);
  });

  it('handles mixed color+B&W duplex sheets, trailing odd simplex sheets, and per-side duplex basis', () => {
    // 3 A4 pages in Duplex:
    // Sheet 1 = Front Color + Back B&W -> 0.5*colorDuplex + 0.5*bwDuplex
    // Sheet 2 = Front Color only -> 1*colorSimplex
    const pages = [
      makePage('p1', 'color', 210, 297),
      makePage('p2', 'grayscale', 210, 297),
      makePage('p3', 'color', 210, 297),
    ];

    const perSheetQuote = computePrintPriceQuote(
      pages,
      { ...baseLayout, duplexMode: 'long-edge' },
      DEFAULT_SETTINGS
    );
    // 0.5*115,000 (57,500) + 0.5*26,000 (13,000) + 65,000 = 135,500
    expect(perSheetQuote.totalPhysicalSheets).toBe(2);
    expect(perSheetQuote.totalCostRials).toBe(135_500);

    // When duplexPricingBasis === 'per-side' with custom duplex per-side rates:
    const customConfig: PrintPricingConfig = {
      ...DEFAULT_PRINT_PRICING_CONFIG,
      duplexPricingBasis: 'per-side',
      sizeRates: {
        ...DEFAULT_PRINT_PRICING_CONFIG.sizeRates,
        A4: {
          bwSimplex: 15_000,
          bwDuplex: 12_000,
          colorSimplex: 65_000,
          colorDuplex: 55_000,
        },
      },
    };
    const perSideQuote = computePrintPriceQuote(
      pages,
      { ...baseLayout, duplexMode: 'long-edge' },
      { ...DEFAULT_SETTINGS, pricingConfig: customConfig }
    );
    // Sheet 1 (2 duplex sides): 1*55,000 + 1*12,000 = 67,000; Sheet 2 (trailing single side): 65,000 => 132,000
    expect(perSideQuote.totalCostRials).toBe(132_000);
  });

  it('applies quantity tiers (discount % and custom exact per-tier rates) and setup fees', () => {
    const pages = [makePage('p1', 'color', 210, 297)];

    // 10 copies -> Tier 1 (1-50): 10 * 65,000 = 650,000
    const q10 = computePrintPriceQuote(pages, baseLayout, DEFAULT_SETTINGS, { copies: 10 });
    expect(q10.matchedTier.id).toBe('tier-1');
    expect(q10.totalCostRials).toBe(650_000);

    // 100 copies -> Tier 2 (51-200, 15% off): 100 * (65,000 * 0.85 = 55,250) = 5,525,000
    const q100 = computePrintPriceQuote(pages, baseLayout, DEFAULT_SETTINGS, { copies: 100 });
    expect(q100.matchedTier.id).toBe('tier-2');
    expect(q100.totalCostRials).toBe(5_525_000);
    expect(q100.tierSavingsRials).toBe(975_000);

    // Custom exact rate override for tier-2 A4 colorSimplex = 48,000 + setupFee 100,000
    const customTierConfig: PrintPricingConfig = {
      ...DEFAULT_PRINT_PRICING_CONFIG,
      setupFeeRials: 100_000,
      tiers: DEFAULT_PRINT_PRICING_CONFIG.tiers.map((t) =>
        t.id === 'tier-2'
          ? {
              ...t,
              useCustomRates: true,
              sizeRates: {
                A4: {
                  bwSimplex: 11_000,
                  bwDuplex: 19_000,
                  colorSimplex: 48_000,
                  colorDuplex: 88_000,
                },
              },
            }
          : t
      ),
    };
    const q100Custom = computePrintPriceQuote(
      pages,
      baseLayout,
      { ...DEFAULT_SETTINGS, pricingConfig: customTierConfig },
      { copies: 100 }
    );
    expect(q100Custom.matchedTier.id).toBe('tier-2');
    expect(q100Custom.totalCostRials).toBe(100 * 48_000 + 100_000);
  });

  it('bills color pages at B&W tariff when Grayscale effect is active and keeps computeCounterSummary synced', () => {
    const pages = [makePage('p1', 'color', 210, 297)];
    const summary = computeCounterSummary([], pages, baseLayout, DEFAULT_SETTINGS, {
      copies: 2,
      effects: { enabled: true, grayscale: true, blackAndWhite: false, scope: 'all' },
    });
    // Grayscale forces B&W A4 Simplex (15,000) * 2 = 30,000
    expect(summary.estimatedCostRials).toBe(30_000);
  });

  it('supports manual quick quote calculation without loaded documents and sanitizes persisted pricingConfig', () => {
    const manual = computeManualPrintPriceQuote({
      paperSize: 'A3',
      colorPages: 4,
      bwPages: 0,
      sideMode: 'duplex',
      copies: 100, // 2 sheets/copy * 100 = 200 sheets -> Tier 2 (15% off)
      pricingConfig: DEFAULT_PRINT_PRICING_CONFIG,
    });
    // Base A3 colorDuplex = 230,000; Tier 2 (15% off) = 195,500; 200 sheets * 195,500 = 39,100,000
    expect(manual.matchedTier.id).toBe('tier-2');
    expect(manual.totalPhysicalSheets).toBe(200);
    expect(manual.totalCostRials).toBe(39_100_000);

    const sanitized = sanitizeAppSettings({
      pricingConfig: {
        duplexPricingBasis: 'per-side',
        tierBasis: 'copies',
        sizeBasis: 'sheet',
        setupFeeRials: 25_000,
        sizeRates: {
          '10x15\u0000': { bwSimplex: 5000, bwDuplex: 9000, colorSimplex: 18000, colorDuplex: 32000 },
        },
        tiers: [
          { id: 't1', labelFa: 'خُرد', labelEn: 'Small', minQty: 1, maxQty: 20, discountPercent: 0 },
          { id: 't2', labelFa: 'عمده', labelEn: 'Bulk', minQty: 21, maxQty: null, discountPercent: 25, useCustomRates: true, sizeRates: { A4: { bwSimplex: 9000, bwDuplex: 16000, colorSimplex: 40000, colorDuplex: 75000 } } },
        ],
      },
    });
    expect(sanitized.pricingConfig?.duplexPricingBasis).toBe('per-side');
    expect(sanitized.pricingConfig?.tierBasis).toBe('copies');
    expect(sanitized.pricingConfig?.sizeRates['10x15']?.colorSimplex).toBe(18000);
    expect(sanitized.pricingConfig?.tiers).toHaveLength(2);
    expect(sanitized.pricingConfig?.tiers[1]?.sizeRates?.A4?.colorDuplex).toBe(75000);
  });
});

describe('PriceCalculatorModal UI integration', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    localStorage.clear();

    useAppStore.setState({
      documents: [],
      pages: [makePage('p1', 'color', 210, 297)],
      layout: { ...DEFAULT_LAYOUT, paperSize: 'A4', rows: 1, cols: 1, duplexMode: 'none' },
      quickPrintCopies: 1,
      showCounterModal: true,
      counterModalInitialTab: 'calculator',
      settings: {
        ...DEFAULT_SETTINGS,
        language: 'en',
        pricingConfig: DEFAULT_PRINT_PRICING_CONFIG,
      },
    });
  });

  afterEach(() => {
    container.remove();
  });

  it('switches print runs, currency, and updates custom size/duplex tariffs live in store', async () => {
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(PriceCalculatorModal, { initialTab: 'calculator' }));
    });

    const totalEl = () => container.querySelector('[data-quote-total-cost]')?.textContent ?? '';
    expect(totalEl()).toContain('65,000');

    // Click 100 copy preset -> jumps into Tier 2 (51-200)
    const preset100 = container.querySelector('[data-copy-preset="100"]') as HTMLButtonElement;
    await act(async () => {
      preset100.click();
    });
    expect(container.querySelector('[data-quote-active-tier]')?.textContent).toContain('Medium Run');
    expect(totalEl()).toContain('5,525,000');

    // Toggle currency to Toman (divides Rials by 10)
    const tmnBtn = container.querySelector('[data-currency-btn="TMN"]') as HTMLButtonElement;
    await act(async () => {
      tmnBtn.click();
    });
    expect(totalEl()).toContain('552,500');

    // Switch back to IRR and open Tariff Matrix tab
    const irrBtn = container.querySelector('[data-currency-btn="IRR"]') as HTMLButtonElement;
    const tariffTab = container.querySelector('[data-calc-tab="tariffs"]') as HTMLButtonElement;
    await act(async () => {
      irrBtn.click();
      tariffTab.click();
    });

    // Update Tier 1 A4 Color Simplex price to 80,000
    const a4ColorInput = container.querySelector(
      '[data-tariff-cell="A4-colorSimplex"]'
    ) as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(a4ColorInput, '80000');
      a4ColorInput.dispatchEvent(new Event('input', { bubbles: true }));
      a4ColorInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(useAppStore.getState().settings.pricingConfig?.sizeRates.A4.colorSimplex).toBe(80_000);
    expect(useAppStore.getState().settings.colorPageTariffRials).toBe(80_000);

    // Return to calculator tab and verify quote reflects 80,000 base rate * 100 * 0.85 = 6,800,000
    const calcTab = container.querySelector('[data-calc-tab="calculator"]') as HTMLButtonElement;
    await act(async () => {
      calcTab.click();
    });
    expect(totalEl()).toContain('6,800,000');

    await act(async () => {
      root.unmount();
    });
  });

  it('supports quick manual quoting when no document is loaded', async () => {
    useAppStore.setState({ pages: [] });
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(PriceCalculatorModal, { initialTab: 'calculator' }));
    });

    // Default manual quote starts at A4, 10 color pages, simplex, 1 copy => 650,000 IRR
    expect(container.querySelector('[data-quote-total-cost]')?.textContent).toContain('650,000');

    // Switch paper size to A3 and side mode to duplex -> 10 pages = 5 sheets * 230,000 = 1,150,000
    const sizeSelect = container.querySelector('[data-manual-size]') as HTMLSelectElement;
    const sideSelect = container.querySelector('[data-manual-side]') as HTMLSelectElement;
    await act(async () => {
      sizeSelect.value = 'A3';
      sizeSelect.dispatchEvent(new Event('change', { bubbles: true }));
      sideSelect.value = 'duplex';
      sideSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(container.querySelector('[data-quote-total-cost]')?.textContent).toContain('1,150,000');

    await act(async () => {
      root.unmount();
    });
  });
});
