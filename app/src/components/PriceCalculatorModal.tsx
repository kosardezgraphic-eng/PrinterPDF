import React, { useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  Layers,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_PRINT_PRICING_CONFIG,
  type PrintPricingConfig,
  type PrintRunTier,
  type SizeTariffRatesRials,
} from '@shared/models';
import { useAppStore } from '../store/useAppStore';
import {
  computeCounterSummary,
  computeManualPrintPriceQuote,
  computePrintPriceQuote,
  resolveEffectiveRateForTier,
  type QuoteColorModeOverride,
  type QuoteSideModeOverride,
  type QuoteSizeBasisOverride,
} from '../engine/counterEngine';
import { triggerBlobDownload } from '../engine/pdfHelpers';
import { formatLocalizedNumber } from '../i18n/shamsi';

type CalculatorTab = 'calculator' | 'tariffs' | 'files';
type CurrencyUnit = 'IRR' | 'TMN';

const COMMON_SIZE_ORDER = [
  'A5',
  'A4',
  'A3',
  'B5',
  'B4',
  'SRA3',
  'Letter',
  'Legal',
  'A2',
  'A1',
  'A0',
  'Custom',
];

function clonePricingConfig(cfg: PrintPricingConfig | undefined): PrintPricingConfig {
  const src = cfg ?? DEFAULT_PRINT_PRICING_CONFIG;
  const sizeRates: Record<string, SizeTariffRatesRials> = {};
  for (const [k, v] of Object.entries(src.sizeRates)) {
    sizeRates[k] = { ...v };
  }
  return {
    ...src,
    sizeRates,
    tiers: src.tiers.map((t) => ({
      ...t,
      ...(t.sizeRates
        ? {
            sizeRates: Object.fromEntries(
              Object.entries(t.sizeRates).map(([k, v]) => [k, { ...v }])
            ),
          }
        : {}),
    })),
  };
}

export const PriceCalculatorModal: React.FC<{
  initialTab?: CalculatorTab;
}> = ({ initialTab = 'calculator' }) => {
  const {
    documents,
    pages,
    layout,
    effects,
    settings,
    quickPrintCopies,
    showCounterModal,
    setModalState,
    setQuickPrintCopies,
    updateSettings,
  } = useAppStore();

  const lang = settings.language;
  const isFa = lang === 'fa';
  const pricingConfig = settings.pricingConfig ?? DEFAULT_PRINT_PRICING_CONFIG;

  const [activeTab, setActiveTab] = useState<CalculatorTab>(initialTab);
  const [currency, setCurrency] = useState<CurrencyUnit>('IRR');

  // Quote simulation state
  const [sourceMode, setSourceMode] = useState<'document' | 'manual'>(
    pages.length > 0 ? 'document' : 'manual'
  );
  const [copies, setCopies] = useState<number>(Math.max(1, quickPrintCopies || 1));
  const [colorOverride, setColorOverride] = useState<QuoteColorModeOverride>('auto');
  const [sideOverride, setSideOverride] = useState<QuoteSideModeOverride>('auto');
  const [paperOverride, setPaperOverride] = useState<string>('auto');
  const [sizeBasisOverride, setSizeBasisOverride] =
    useState<QuoteSizeBasisOverride>(pricingConfig.sizeBasis);

  // Manual quick-quote inputs
  const [manualSize, setManualSize] = useState<string>('A4');
  const [manualSideMode, setManualSideMode] = useState<'simplex' | 'duplex'>('simplex');
  const [manualColorPages, setManualColorPages] = useState<number>(10);
  const [manualBwPages, setManualBwPages] = useState<number>(0);

  // Tariff editor state
  const sortedTiers = useMemo(
    () => [...pricingConfig.tiers].sort((a, b) => a.minQty - b.minQty),
    [pricingConfig.tiers]
  );
  const [editingTierId, setEditingTierId] = useState<string>(
    sortedTiers[0]?.id ?? 'tier-1'
  );
  const [newSizeName, setNewSizeName] = useState<string>('');
  const [copiedQuote, setCopiedQuote] = useState(false);

  useEffect(() => {
    if (!showCounterModal) return;
    setActiveTab(initialTab);
    setSourceMode(pages.length > 0 ? 'document' : 'manual');
    setCopies(Math.max(1, quickPrintCopies || 1));
    setSizeBasisOverride(pricingConfig.sizeBasis);
    setEditingTierId(sortedTiers[0]?.id ?? 'tier-1');
  }, [showCounterModal]);

  useEffect(() => {
    if (!showCounterModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalState('counter', false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCounterModal, setModalState]);

  const summary = useMemo(
    () =>
      showCounterModal
        ? computeCounterSummary(documents, pages, layout, settings, {
            copies,
            effects,
          })
        : computeCounterSummary([], [], layout, settings),
    [showCounterModal, documents, pages, layout, settings, copies, effects]
  );

  const quote = useMemo(() => {
    if (!showCounterModal) return null;
    if (sourceMode === 'manual' || pages.length === 0) {
      return computeManualPrintPriceQuote({
        paperSize: manualSize,
        colorPages: manualColorPages,
        bwPages: manualBwPages,
        sideMode: manualSideMode,
        copies,
        pricingConfig,
      });
    }
    return computePrintPriceQuote(pages, layout, settings, {
      copies,
      colorModeOverride: colorOverride,
      sideModeOverride: sideOverride,
      paperSizeOverride: paperOverride,
      sizeBasisOverride,
      effects,
      pricingConfig,
    });
  }, [
    showCounterModal,
    sourceMode,
    pages,
    layout,
    settings,
    copies,
    colorOverride,
    sideOverride,
    paperOverride,
    sizeBasisOverride,
    effects,
    pricingConfig,
    manualSize,
    manualSideMode,
    manualColorPages,
    manualBwPages,
  ]);

  if (!showCounterModal || !quote) return null;

  const divisor = currency === 'TMN' ? 10 : 1;
  const currencyLabel =
    currency === 'TMN' ? (isFa ? 'تومان' : 'Toman') : isFa ? 'ریال' : 'IRR';

  const formatMoney = (rials: number): string => {
    const val = currency === 'TMN' ? Math.round(rials / 10) : Math.round(rials);
    return formatLocalizedNumber(val, lang);
  };

  const toInputMoney = (rials: number): number =>
    currency === 'TMN' ? Math.round(rials / 10) : Math.round(rials);

  const fromInputMoney = (raw: number): number => {
    const safe = Number.isFinite(raw) ? Math.max(0, raw) : 0;
    return Math.round(safe * divisor);
  };

  const orderedSizes = useMemo(() => {
    const keys = Object.keys(pricingConfig.sizeRates);
    const known = COMMON_SIZE_ORDER.filter((k) => keys.includes(k));
    const extras = keys.filter((k) => !COMMON_SIZE_ORDER.includes(k));
    return [...known, ...extras];
  }, [pricingConfig.sizeRates]);

  const editingTier =
    sortedTiers.find((t) => t.id === editingTierId) ?? sortedTiers[0];

  const commitPricingConfig = (nextConfig: PrintPricingConfig) => {
    const a4 = nextConfig.sizeRates.A4;
    updateSettings({
      pricingConfig: nextConfig,
      ...(a4
        ? {
            bwPageTariffRials: a4.bwSimplex,
            colorPageTariffRials: a4.colorSimplex,
          }
        : {}),
    });
  };

  const updateBaseOrCustomTierRate = (
    tier: PrintRunTier,
    sizeKey: string,
    field: keyof SizeTariffRatesRials,
    newRials: number
  ) => {
    const next = clonePricingConfig(pricingConfig);
    const isBaseTier = tier.minQty <= 1 && !tier.useCustomRates;
    if (isBaseTier) {
      const existing = next.sizeRates[sizeKey] ?? {
        ...DEFAULT_PRINT_PRICING_CONFIG.sizeRates.Custom,
      };
      next.sizeRates[sizeKey] = {
        ...existing,
        [field]: Math.max(0, Math.round(newRials)),
      };
    } else {
      const targetTier = next.tiers.find((t) => t.id === tier.id);
      if (!targetTier) return;
      targetTier.useCustomRates = true;
      if (!targetTier.sizeRates) targetTier.sizeRates = {};
      const fallback = next.sizeRates[sizeKey] ?? DEFAULT_PRINT_PRICING_CONFIG.sizeRates.Custom;
      const prevTierRates =
        targetTier.sizeRates[sizeKey] ?? {
          bwSimplex: resolveEffectiveRateForTier(next, targetTier, sizeKey, 'bw', 'simplex').effectiveRate,
          bwDuplex: resolveEffectiveRateForTier(next, targetTier, sizeKey, 'bw', 'duplex').effectiveRate,
          colorSimplex: resolveEffectiveRateForTier(next, targetTier, sizeKey, 'color', 'simplex').effectiveRate,
          colorDuplex: resolveEffectiveRateForTier(next, targetTier, sizeKey, 'color', 'duplex').effectiveRate,
        };
      targetTier.sizeRates[sizeKey] = {
        ...fallback,
        ...prevTierRates,
        [field]: Math.max(0, Math.round(newRials)),
      };
    }
    commitPricingConfig(next);
  };

  const updateTierPatch = (tierId: string, patch: Partial<PrintRunTier>) => {
    const next = clonePricingConfig(pricingConfig);
    next.tiers = next.tiers.map((t) => {
      if (t.id !== tierId) return t;
      const merged = { ...t, ...patch };
      if (patch.useCustomRates && !merged.sizeRates) {
        merged.sizeRates = {};
        for (const sz of Object.keys(next.sizeRates)) {
          merged.sizeRates[sz] = {
            bwSimplex: resolveEffectiveRateForTier(next, t, sz, 'bw', 'simplex').effectiveRate,
            bwDuplex: resolveEffectiveRateForTier(next, t, sz, 'bw', 'duplex').effectiveRate,
            colorSimplex: resolveEffectiveRateForTier(next, t, sz, 'color', 'simplex').effectiveRate,
            colorDuplex: resolveEffectiveRateForTier(next, t, sz, 'color', 'duplex').effectiveRate,
          };
        }
      }
      return merged;
    });
    next.tiers.sort((a, b) => a.minQty - b.minQty);
    commitPricingConfig(next);
  };

  const addTier = () => {
    const next = clonePricingConfig(pricingConfig);
    const maxMin = next.tiers.reduce((m, t) => Math.max(m, t.maxQty ?? t.minQty), 0);
    const newMin = maxMin + 1;
    const id = `tier-${Date.now()}`;
    next.tiers.push({
      id,
      labelFa: `تیراژ ${formatLocalizedNumber(newMin, 'fa')}+`,
      labelEn: `Run ${newMin}+`,
      minQty: newMin,
      maxQty: null,
      discountPercent: Math.min(60, (next.tiers[next.tiers.length - 1]?.discountPercent ?? 0) + 10),
      useCustomRates: false,
    });
    next.tiers.sort((a, b) => a.minQty - b.minQty);
    commitPricingConfig(next);
    setEditingTierId(id);
  };

  const deleteTier = (tierId: string) => {
    if (pricingConfig.tiers.length <= 1) return;
    const next = clonePricingConfig(pricingConfig);
    next.tiers = next.tiers.filter((t) => t.id !== tierId);
    commitPricingConfig(next);
    if (editingTierId === tierId && next.tiers[0]) {
      setEditingTierId(next.tiers[0].id);
    }
  };

  const addCustomSize = () => {
    const trimmed = newSizeName.trim().slice(0, 30);
    if (!trimmed) return;
    const next = clonePricingConfig(pricingConfig);
    if (!next.sizeRates[trimmed]) {
      next.sizeRates[trimmed] = { ...next.sizeRates.Custom };
      commitPricingConfig(next);
    }
    setNewSizeName('');
  };

  const removeCustomSize = (sizeKey: string) => {
    if (COMMON_SIZE_ORDER.includes(sizeKey)) return;
    const next = clonePricingConfig(pricingConfig);
    delete next.sizeRates[sizeKey];
    for (const tier of next.tiers) {
      if (tier.sizeRates) delete tier.sizeRates[sizeKey];
    }
    commitPricingConfig(next);
  };

  const resetPricingDefaults = () => {
    const fresh = clonePricingConfig(DEFAULT_PRINT_PRICING_CONFIG);
    commitPricingConfig(fresh);
    setEditingTierId(fresh.tiers[0].id);
  };

  const exportCounterCsv = () => {
    const quoteRows = [
      ['--- Print Price Quote ---'],
      ['Copies (Print Run)', String(quote.copies)],
      ['Matched Tier', isFa ? quote.matchedTier.labelFa : quote.matchedTier.labelEn],
      ['Physical Sheets', String(quote.totalPhysicalSheets)],
      ['Total Impressions', String(quote.totalImpressions)],
      ['Total Cost (IRR)', String(quote.totalCostRials)],
      [],
      ['Size', 'Color', 'Sides', 'Total Units', 'Base Rate (IRR)', 'Tier Rate (IRR)', 'Line Total (IRR)'],
      ...quote.lineItems.map((li) => [
        li.sizeLabel,
        li.colorMode,
        li.sideMode,
        String(li.totalUnits),
        String(li.baseUnitRateRials),
        String(li.effectiveUnitRateRials),
        String(li.lineTotalRials),
      ]),
      [],
      ['--- Document Breakdown ---'],
      ['File Name', 'Total Pages', 'Selected Pages', 'Color Pages', 'B&W Pages', 'Blank Pages'],
      ...summary.byFile.map((f) => [
        `"${f.documentName}"`,
        String(f.totalPages),
        String(f.selectedPages),
        String(f.colorPages),
        String(f.bwPages),
        String(f.blankPages),
      ]),
    ];
    const csvContent = '\uFEFF' + quoteRows.map((r) => r.join(',')).join('\n');
    triggerBlobDownload(
      csvContent,
      `PrintStudio-PriceQuote-${Date.now()}.csv`,
      'text/csv;charset=utf-8'
    );
  };

  const copyQuoteText = async () => {
    const tierLabel = isFa ? quote.matchedTier.labelFa : quote.matchedTier.labelEn;
    const lines = isFa
      ? [
          `پیش‌فاکتور چاپ (${tierLabel})`,
          `تیراژ: ${formatLocalizedNumber(quote.copies, 'fa')} نسخه • کل برگ: ${formatLocalizedNumber(quote.totalPhysicalSheets, 'fa')}`,
          ...quote.lineItems.map(
            (li) =>
              `- ${li.sizeLabel} | ${li.colorMode === 'color' ? 'رنگی' : 'سیاه‌وسفید'} | ${li.sideMode === 'duplex' ? 'پشت‌ورو' : 'تک‌رو'}: ${formatLocalizedNumber(li.totalUnits, 'fa')} × ${formatMoney(li.effectiveUnitRateRials)} = ${formatMoney(li.lineTotalRials)} ${currencyLabel}`
          ),
          ...(quote.setupFeeRials > 0
            ? [`- هزینه آماده‌سازی/صحافی: ${formatMoney(quote.setupFeeRials)} ${currencyLabel}`]
            : []),
          `مبلغ قابل پرداخت: ${formatMoney(quote.totalCostRials)} ${currencyLabel}`,
        ]
      : [
          `Print Price Quote (${tierLabel})`,
          `Print Run: ${quote.copies} copies · Physical Sheets: ${quote.totalPhysicalSheets}`,
          ...quote.lineItems.map(
            (li) =>
              `- ${li.sizeLabel} | ${li.colorMode.toUpperCase()} | ${li.sideMode}: ${li.totalUnits} × ${formatMoney(li.effectiveUnitRateRials)} = ${formatMoney(li.lineTotalRials)} ${currencyLabel}`
          ),
          ...(quote.setupFeeRials > 0
            ? [`- Setup Fee: ${formatMoney(quote.setupFeeRials)} ${currencyLabel}`]
            : []),
          `Total Payable: ${formatMoney(quote.totalCostRials)} ${currencyLabel}`,
        ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedQuote(true);
      setTimeout(() => setCopiedQuote(false), 1800);
    } catch {
      // Clipboard may be unavailable in headless tests
    }
  };

  const fieldCls =
    'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100';
  const numInputCls =
    'w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100';

  const COPY_PRESETS = [1, 10, 50, 100, 250, 500, 1000];

  return (
    <div
      data-price-calculator-modal
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 backdrop-blur-xs dark:bg-black/70"
    >
      <div
        dir={isFa ? 'rtl' : 'ltr'}
        className="flex max-h-[92vh] w-full max-w-5xl flex-col rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      >
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Calculator className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div>
              <h2 className="text-sm sm:text-base font-extrabold">
                {isFa
                  ? 'ابزار جامع محاسبه قیمت چاپ و شمارش صفحات'
                  : 'Print Price Calculator & Sheet Counter'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isFa
                  ? 'تعرفه اختصاصی رنگی و سیاه‌وسفید، سایزهای کاغذ، چاپ تک‌رو / پشت‌ورو و پله‌های تیراژ'
                  : 'Dedicated rates per paper size, color/B&W, simplex/duplex, and quantity tiers'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Currency Switch */}
            <div
              className="flex items-center rounded-lg bg-slate-100 p-0.5 text-[11px] dark:bg-slate-800"
              role="group"
              aria-label={isFa ? 'واحد پول' : 'Currency unit'}
            >
              <button
                type="button"
                data-currency-btn="IRR"
                onClick={() => setCurrency('IRR')}
                className={`rounded-md px-2.5 py-1 font-bold transition whitespace-nowrap cursor-pointer ${
                  currency === 'IRR'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
              >
                {isFa ? 'ریال' : 'IRR'}
              </button>
              <button
                type="button"
                data-currency-btn="TMN"
                onClick={() => setCurrency('TMN')}
                className={`rounded-md px-2.5 py-1 font-bold transition whitespace-nowrap cursor-pointer ${
                  currency === 'TMN'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
              >
                {isFa ? 'تومان' : 'Toman'}
              </button>
            </div>

            <button
              type="button"
              aria-label={isFa ? 'بستن' : 'Close'}
              onClick={() => setModalState('counter', false)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-5 py-2 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
            <button
              type="button"
              data-calc-tab="calculator"
              onClick={() => setActiveTab('calculator')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                activeTab === 'calculator'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              <Calculator className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>{isFa ? 'محاسبه قیمت و پیش‌فاکتور' : 'Price Calculator'}</span>
            </button>
            <button
              type="button"
              data-calc-tab="tariffs"
              onClick={() => setActiveTab('tariffs')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                activeTab === 'tariffs'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              <span>
                {isFa ? 'تعرفه‌ها (سایز، دورو و تیراژ)' : 'Tariff Matrix & Tiers'}
              </span>
            </button>
            <button
              type="button"
              data-calc-tab="files"
              onClick={() => setActiveTab('files')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                activeTab === 'files'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>{isFa ? 'تفکیک فایل‌ها و صفحات' : 'Files & Pages Breakdown'}</span>
            </button>
          </div>

          {activeTab === 'calculator' && (
            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
              <button
                type="button"
                data-quote-source="document"
                disabled={pages.length === 0}
                onClick={() => setSourceMode('document')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-bold transition whitespace-nowrap ${
                  pages.length === 0
                    ? 'opacity-45 cursor-not-allowed text-slate-500'
                    : sourceMode === 'document'
                      ? 'bg-white text-sky-700 shadow-xs dark:bg-slate-900 dark:text-sky-300 cursor-pointer'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 cursor-pointer'
                }`}
              >
                {isFa ? 'اسناد باز' : 'Active Document'}
              </button>
              <button
                type="button"
                data-quote-source="manual"
                onClick={() => setSourceMode('manual')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                  sourceMode === 'manual' || pages.length === 0
                    ? 'bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-300'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
              >
                {isFa ? 'محاسبه سریع دستی' : 'Manual Quote'}
              </button>
            </div>
          )}
        </div>

        {/* Main Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {activeTab === 'calculator' && (
            <>
              {/* Parameter Bar */}
              {sourceMode === 'document' && pages.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {isFa ? 'تیراژ (تعداد نسخه):' : 'Print Run (Copies):'}
                    </label>
                    <input
                      data-quote-copies
                      type="number"
                      min={1}
                      max={1000000}
                      value={copies}
                      onChange={(e) =>
                        setCopies(Math.max(1, Math.round(Number(e.target.value) || 1)))
                      }
                      className={numInputCls}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {isFa ? 'وضعیت رنگ:' : 'Color Mode:'}
                    </label>
                    <select
                      data-quote-color
                      value={colorOverride}
                      onChange={(e) =>
                        setColorOverride(e.target.value as QuoteColorModeOverride)
                      }
                      className={fieldCls}
                    >
                      <option value="auto">
                        {isFa ? 'خودکار (طبق فایل و افکت)' : 'Auto (Document & Effects)'}
                      </option>
                      <option value="color">{isFa ? 'همه رنگی' : 'All Color'}</option>
                      <option value="bw">
                        {isFa ? 'همه سیاه‌وسفید' : 'All Black & White'}
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {isFa ? 'تک‌رو / پشت‌ورو:' : 'Simplex / Duplex:'}
                    </label>
                    <select
                      data-quote-side
                      value={sideOverride}
                      onChange={(e) =>
                        setSideOverride(e.target.value as QuoteSideModeOverride)
                      }
                      className={fieldCls}
                    >
                      <option value="auto">
                        {isFa
                          ? `خودکار (${layout.duplexMode === 'none' ? 'تک‌رو' : 'پشت‌ورو'})`
                          : `Auto (${layout.duplexMode === 'none' ? 'Simplex' : 'Duplex'})`}
                      </option>
                      <option value="simplex">{isFa ? 'تک‌رو (Simplex)' : 'Simplex (1-Sided)'}</option>
                      <option value="duplex">{isFa ? 'پشت‌ورو (Duplex)' : 'Duplex (2-Sided)'}</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {isFa ? 'سایز کاغذ:' : 'Paper Size:'}
                    </label>
                    <select
                      data-quote-paper
                      value={paperOverride}
                      onChange={(e) => setPaperOverride(e.target.value)}
                      className={fieldCls}
                    >
                      <option value="auto">
                        {isFa ? 'خودکار (تشخیص سایز)' : 'Auto (Detected Size)'}
                      </option>
                      {orderedSizes.map((sz) => (
                        <option key={sz} value={sz}>
                          {sz}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {isFa ? 'مبنای محاسبه سایز:' : 'Sizing Basis:'}
                    </label>
                    <select
                      data-quote-size-basis
                      value={sizeBasisOverride}
                      onChange={(e) =>
                        setSizeBasisOverride(e.target.value as QuoteSizeBasisOverride)
                      }
                      className={fieldCls}
                    >
                      <option value="auto">
                        {isFa ? 'خودکار (۱-رو: صفحه / چیدمان: شیت)' : 'Auto (1-Up: Page / N-Up: Sheet)'}
                      </option>
                      <option value="sheet">
                        {isFa ? 'سایز کاغذ خروجی (چیدمان)' : 'Output Sheet Size'}
                      </option>
                      <option value="page">
                        {isFa ? 'سایز واقعی هر صفحه سند' : 'Source Page Size'}
                      </option>
                    </select>
                  </div>

                  {/* Quick Copy Presets */}
                  <div className="col-span-full flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {isFa ? 'تیراژ سریع:' : 'Quick Print Run:'}
                      </span>
                      {COPY_PRESETS.map((qty) => (
                        <button
                          key={qty}
                          type="button"
                          data-copy-preset={qty}
                          onClick={() => setCopies(qty)}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-bold tabular-nums transition cursor-pointer ${
                            copies === qty
                              ? 'bg-emerald-600 text-white'
                              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                          }`}
                        >
                          {formatLocalizedNumber(qty, lang)}
                        </button>
                      ))}
                    </div>
                    {copies !== quickPrintCopies && (
                      <button
                        type="button"
                        onClick={() => setQuickPrintCopies(copies)}
                        className="rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1 text-[11px] font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300 cursor-pointer"
                      >
                        {isFa
                          ? `تنظیم تعداد چاپ فوری به ${formatLocalizedNumber(copies, 'fa')}`
                          : `Sync Quick Print Copies (${copies})`}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {isFa ? 'سایز کاغذ:' : 'Paper Size:'}
                    </label>
                    <select
                      data-manual-size
                      value={manualSize}
                      onChange={(e) => setManualSize(e.target.value)}
                      className={fieldCls}
                    >
                      {orderedSizes.map((sz) => (
                        <option key={sz} value={sz}>
                          {sz}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {isFa ? 'حالت چاپ:' : 'Sides:'}
                    </label>
                    <select
                      data-manual-side
                      value={manualSideMode}
                      onChange={(e) =>
                        setManualSideMode(e.target.value as 'simplex' | 'duplex')
                      }
                      className={fieldCls}
                    >
                      <option value="simplex">{isFa ? 'تک‌رو (Simplex)' : 'Simplex (1-Sided)'}</option>
                      <option value="duplex">{isFa ? 'پشت‌ورو (Duplex)' : 'Duplex (2-Sided)'}</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {isFa ? 'صفحات رنگی (در هر نسخه):' : 'Color Pages (per copy):'}
                    </label>
                    <input
                      data-manual-color
                      type="number"
                      min={0}
                      max={100000}
                      value={manualColorPages}
                      onChange={(e) =>
                        setManualColorPages(Math.max(0, Math.round(Number(e.target.value) || 0)))
                      }
                      className={numInputCls}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {isFa ? 'صفحات سیاه‌وسفید (در هر نسخه):' : 'B&W Pages (per copy):'}
                    </label>
                    <input
                      data-manual-bw
                      type="number"
                      min={0}
                      max={100000}
                      value={manualBwPages}
                      onChange={(e) =>
                        setManualBwPages(Math.max(0, Math.round(Number(e.target.value) || 0)))
                      }
                      className={numInputCls}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {isFa ? 'تیراژ (تعداد نسخه):' : 'Print Run (Copies):'}
                    </label>
                    <input
                      data-quote-copies
                      type="number"
                      min={1}
                      max={1000000}
                      value={copies}
                      onChange={(e) =>
                        setCopies(Math.max(1, Math.round(Number(e.target.value) || 1)))
                      }
                      className={numInputCls}
                    />
                  </div>

                  <div className="col-span-full flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isFa ? 'تیراژ سریع:' : 'Quick Print Run:'}
                    </span>
                    {COPY_PRESETS.map((qty) => (
                      <button
                        key={qty}
                        type="button"
                        data-copy-preset={qty}
                        onClick={() => setCopies(qty)}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold tabular-nums transition cursor-pointer ${
                          copies === qty
                            ? 'bg-emerald-600 text-white'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {formatLocalizedNumber(qty, lang)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 4 Summary KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                  <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    {isFa
                      ? `جمع کل مبلغ (${currencyLabel})`
                      : `Total Payable (${currencyLabel})`}
                  </div>
                  <div
                    data-quote-total-cost
                    className="mt-1 text-xl font-black tabular-nums text-emerald-700 dark:text-emerald-400"
                  >
                    {formatMoney(quote.totalCostRials)}{' '}
                    <span className="text-xs font-bold">{currencyLabel}</span>
                  </div>
                  {quote.tierSavingsRials > 0 && (
                    <div className="mt-1 text-[10.5px] font-semibold text-emerald-800/80 dark:text-emerald-300/90 tabular-nums">
                      {isFa
                        ? `صرفه‌جویی تیراژ: ${formatMoney(quote.tierSavingsRials)} ${currencyLabel}`
                        : `Tier savings: ${formatMoney(quote.tierSavingsRials)} ${currencyLabel}`}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-sky-200 bg-sky-50 p-3.5 dark:border-sky-500/30 dark:bg-sky-500/10">
                  <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                    {isFa ? 'بازه تیراژ فعال' : 'Active Print Run Tier'}
                  </div>
                  <div
                    data-quote-active-tier
                    className="mt-1 text-sm font-extrabold text-sky-800 dark:text-sky-300"
                  >
                    {isFa ? quote.matchedTier.labelFa : quote.matchedTier.labelEn}
                  </div>
                  <div className="mt-1 text-[10.5px] text-sky-700/80 dark:text-sky-300/80 tabular-nums">
                    {pricingConfig.tierBasis === 'copies'
                      ? isFa
                        ? `مبنا: ${formatLocalizedNumber(quote.tierMatchedQuantity, 'fa')} نسخه`
                        : `Matched on ${quote.tierMatchedQuantity} copies`
                      : isFa
                        ? `مبنا: ${formatLocalizedNumber(quote.tierMatchedQuantity, 'fa')} واحد چاپ`
                        : `Matched on ${quote.tierMatchedQuantity} units`}
                    {!quote.matchedTier.useCustomRates && quote.matchedTier.discountPercent !== 0
                      ? ` · ${quote.matchedTier.discountPercent > 0 ? '-' : '+'}${Math.abs(quote.matchedTier.discountPercent)}%`
                      : quote.matchedTier.useCustomRates
                        ? isFa
                          ? ' · تعرفه اختصاصی'
                          : ' · Custom rates'
                        : ''}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {isFa ? 'فی هر نسخه / میانگین هر واحد' : 'Per Copy / Avg Unit'}
                  </div>
                  <div className="mt-1 text-lg font-black tabular-nums text-slate-900 dark:text-white">
                    {formatMoney(quote.perCopyCostRials)}{' '}
                    <span className="text-xs font-semibold text-slate-500">
                      {currencyLabel}
                    </span>
                  </div>
                  <div className="mt-1 text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {isFa
                      ? `میانگین هر واحد: ${formatMoney(quote.perUnitAvgCostRials)} ${currencyLabel}`
                      : `Avg per unit: ${formatMoney(quote.perUnitAvgCostRials)} ${currencyLabel}`}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {isFa ? 'حجم کاغذ و چاپ کل' : 'Total Paper & Impressions'}
                  </div>
                  <div className="mt-1 text-lg font-black tabular-nums text-slate-900 dark:text-white">
                    {formatLocalizedNumber(quote.totalPhysicalSheets, lang)}{' '}
                    <span className="text-xs font-semibold text-slate-500">
                      {isFa ? 'برگ کاغذ' : 'sheets'}
                    </span>
                  </div>
                  <div className="mt-1 text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {isFa
                      ? `${formatLocalizedNumber(quote.totalImpressions, 'fa')} روی چاپ · ${quote.effectiveDuplex ? 'پشت‌ورو' : 'تک‌رو'}`
                      : `${quote.totalImpressions} sides · ${quote.effectiveDuplex ? 'Duplex' : 'Simplex'}`}
                  </div>
                </div>
              </div>

              {/* Line Items Table */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="flex items-center justify-between bg-slate-100 px-3.5 py-2 dark:bg-slate-950">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    {isFa
                      ? 'ریز محاسبه قیمت بر اساس سایز، رنگی/سیاه‌وسفید و تک‌رو/پشت‌ورو'
                      : 'Itemized Breakdown by Size, Color Mode & Simplex/Duplex'}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {pricingConfig.duplexPricingBasis === 'per-sheet'
                      ? isFa
                        ? 'نرخ پشت‌ورو: به ازای هر برگ کامل'
                        : 'Duplex rate: per 2-sided sheet'
                      : isFa
                        ? 'نرخ پشت‌ورو: به ازای هر روی چاپ'
                        : 'Duplex rate: per side'}
                  </span>
                </div>
                {quote.lineItems.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    {isFa
                      ? 'صفحه‌ای برای محاسبه انتخاب نشده است. تعداد صفحات را در بالا وارد کنید یا صفحاتی را در سند انتخاب نمایید.'
                      : 'No pages selected for billing. Enter manual page counts above or select pages in the workspace.'}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-2 text-start">{isFa ? 'سایز' : 'Size'}</th>
                          <th className="px-3 py-2 text-start">{isFa ? 'نوع رنگ' : 'Color'}</th>
                          <th className="px-3 py-2 text-start">{isFa ? 'چاپ' : 'Sides'}</th>
                          <th className="px-3 py-2 text-center">{isFa ? 'تعداد واحد' : 'Units'}</th>
                          <th className="px-3 py-2 text-end">{isFa ? 'فی پایه' : 'Base Rate'}</th>
                          <th className="px-3 py-2 text-end">{isFa ? 'فی تیراژ' : 'Tier Rate'}</th>
                          <th className="px-3 py-2 text-end">{isFa ? 'جمع مبلغ' : 'Subtotal'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900/50">
                        {quote.lineItems.map((li) => (
                          <tr key={li.key} data-quote-line={li.key}>
                            <td className="px-3 py-2 font-bold">{li.sizeLabel}</td>
                            <td className="px-3 py-2">
                              <span
                                className={
                                  li.colorMode === 'color'
                                    ? 'font-bold text-sky-700 dark:text-sky-400'
                                    : 'font-semibold text-slate-700 dark:text-slate-300'
                                }
                              >
                                {li.colorMode === 'color'
                                  ? isFa
                                    ? 'رنگی'
                                    : 'Color'
                                  : isFa
                                    ? 'سیاه‌وسفید'
                                    : 'B&W'}
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              {li.sideMode === 'duplex'
                                ? isFa
                                  ? 'پشت‌ورو'
                                  : 'Duplex'
                                : isFa
                                  ? 'تک‌رو'
                                  : 'Simplex'}
                            </td>
                            <td className="px-3 py-2 text-center tabular-nums">
                              {formatLocalizedNumber(li.totalUnits, lang)}
                              {li.sideMode === 'duplex' && pricingConfig.duplexPricingBasis === 'per-sheet' && (
                                <span className="text-[10px] text-slate-400">
                                  {' '}
                                  ({formatLocalizedNumber(li.impressionsCount, lang)}{' '}
                                  {isFa ? 'رو' : 'sides'})
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-end tabular-nums text-slate-500 dark:text-slate-400">
                              {formatMoney(li.baseUnitRateRials)}
                            </td>
                            <td className="px-3 py-2 text-end tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                              {formatMoney(li.effectiveUnitRateRials)}
                            </td>
                            <td className="px-3 py-2 text-end tabular-nums font-extrabold">
                              {formatMoney(li.lineTotalRials)} {currencyLabel}
                            </td>
                          </tr>
                        ))}
                        {quote.setupFeeRials > 0 && (
                          <tr className="bg-slate-50/60 dark:bg-slate-950/40">
                            <td colSpan={6} className="px-3 py-2 font-semibold text-slate-600 dark:text-slate-300">
                              {isFa
                                ? 'هزینه ثابت آماده‌سازی / خدمات پس از چاپ'
                                : 'Fixed Setup / Finishing Fee'}
                            </td>
                            <td className="px-3 py-2 text-end tabular-nums font-bold">
                              {formatMoney(quote.setupFeeRials)} {currencyLabel}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Tier Comparison Matrix */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="flex items-center justify-between bg-slate-100 px-3.5 py-2 dark:bg-slate-950">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
                    <Layers className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    <span>
                      {isFa
                        ? 'مقایسه قیمت در تیراژهای مختلف (برای انتخاب، روی ردیف کلیک کنید)'
                        : 'Print Run Tier Comparison (click any row to preview that quantity)'}
                    </span>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                      <tr>
                        <th className="px-3 py-2 text-start">{isFa ? 'بازه تیراژ' : 'Tier'}</th>
                        <th className="px-3 py-2 text-center">{isFa ? 'تعداد نسخه نمونه' : 'Copies'}</th>
                        <th className="px-3 py-2 text-center">{isFa ? 'تعداد کل واحد' : 'Total Units'}</th>
                        <th className="px-3 py-2 text-end">{isFa ? 'فی هر نسخه' : 'Per Copy'}</th>
                        <th className="px-3 py-2 text-end">{isFa ? 'تخفیف' : 'Discount'}</th>
                        <th className="px-3 py-2 text-end">{isFa ? 'جمع کل' : 'Total Cost'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900/50">
                      {quote.tierComparisons.map((tc) => (
                        <tr
                          key={tc.tier.id}
                          data-tier-compare={tc.tier.id}
                          onClick={() => setCopies(tc.sampleCopies)}
                          className={`cursor-pointer transition ${
                            tc.isCurrentTier
                              ? 'bg-emerald-50/80 font-bold dark:bg-emerald-500/15'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <td className="px-3 py-2">
                            <span className="inline-flex items-center gap-1.5">
                              {tc.isCurrentTier && (
                                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                              )}
                              <span>{isFa ? tc.tier.labelFa : tc.tier.labelEn}</span>
                            </span>
                          </td>
                          <td className="px-3 py-2 text-center tabular-nums">
                            {formatLocalizedNumber(tc.sampleCopies, lang)}
                          </td>
                          <td className="px-3 py-2 text-center tabular-nums">
                            {formatLocalizedNumber(tc.totalBillableUnits, lang)}
                          </td>
                          <td className="px-3 py-2 text-end tabular-nums">
                            {formatMoney(tc.perCopyCostRials)} {currencyLabel}
                          </td>
                          <td className="px-3 py-2 text-end tabular-nums text-emerald-700 dark:text-emerald-400">
                            {tc.savingsPercentVsBase > 0
                              ? `${formatLocalizedNumber(tc.savingsPercentVsBase, lang)}%`
                              : '—'}
                          </td>
                          <td className="px-3 py-2 text-end tabular-nums font-extrabold">
                            {formatMoney(tc.totalCostRials)} {currencyLabel}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {activeTab === 'tariffs' && (
            <>
              {/* Global Pricing Policy Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    {isFa ? 'مبنای قیمت پشت‌ورو:' : 'Duplex Pricing Basis:'}
                  </label>
                  <select
                    data-tariff-duplex-basis
                    value={pricingConfig.duplexPricingBasis}
                    onChange={(e) => {
                      const next = clonePricingConfig(pricingConfig);
                      next.duplexPricingBasis = e.target.value as 'per-sheet' | 'per-side';
                      commitPricingConfig(next);
                    }}
                    className={fieldCls}
                  >
                    <option value="per-sheet">
                      {isFa ? 'قیمت کل هر برگ پشت‌ورو (۲ رو)' : 'Per 2-sided sheet'}
                    </option>
                    <option value="per-side">
                      {isFa ? 'قیمت هر رو (هر صفحه) در چاپ پشت‌ورو' : 'Per printed side'}
                    </option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    {isFa ? 'معیار تشخیص تیراژ:' : 'Tier Matching Basis:'}
                  </label>
                  <select
                    data-tariff-tier-basis
                    value={pricingConfig.tierBasis}
                    onChange={(e) => {
                      const next = clonePricingConfig(pricingConfig);
                      next.tierBasis = e.target.value as 'total-units' | 'copies';
                      commitPricingConfig(next);
                    }}
                    className={fieldCls}
                  >
                    <option value="total-units">
                      {isFa ? 'بر اساس تعداد کل برگ/واحد چاپ' : 'Total printed units'}
                    </option>
                    <option value="copies">
                      {isFa ? 'بر اساس تعداد نسخه (تیراژ سفارش)' : 'Print run copies'}
                    </option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    {isFa
                      ? `هزینه ثابت آماده‌سازی (${currencyLabel}):`
                      : `Fixed Setup Fee (${currencyLabel}):`}
                  </label>
                  <input
                    data-tariff-setup-fee
                    type="number"
                    min={0}
                    value={toInputMoney(pricingConfig.setupFeeRials ?? 0)}
                    onChange={(e) => {
                      const next = clonePricingConfig(pricingConfig);
                      next.setupFeeRials = fromInputMoney(Number(e.target.value));
                      commitPricingConfig(next);
                    }}
                    className={numInputCls}
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="button"
                    data-tariff-reset
                    onClick={resetPricingDefaults}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{isFa ? 'بازنشانی تعرفه پیش‌فرض' : 'Reset Default Tariffs'}</span>
                  </button>
                </div>
              </div>

              {/* Quantity Tiers Editor */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                    {isFa
                      ? '۱. انتخاب یا ویرایش بازه‌های تیراژ'
                      : '1. Select or Edit Quantity Tiers'}
                  </span>
                  <button
                    type="button"
                    data-add-tier
                    onClick={addTier}
                    className="flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-sky-500 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isFa ? 'افزودن پله تیراژ' : 'Add Tier'}</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {sortedTiers.map((tier) => {
                    const active = tier.id === editingTier?.id;
                    return (
                      <button
                        key={tier.id}
                        type="button"
                        data-tier-tab={tier.id}
                        onClick={() => setEditingTierId(tier.id)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                          active
                            ? 'border-sky-600 bg-sky-600 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {isFa ? tier.labelFa : tier.labelEn}
                        <span className="ms-1.5 text-[10px] opacity-85">
                          {tier.useCustomRates
                            ? isFa
                              ? '(نرخ اختصاصی)'
                              : '(Custom)'
                            : tier.discountPercent !== 0
                              ? `(${tier.discountPercent > 0 ? '-' : '+'}${Math.abs(tier.discountPercent)}%)`
                              : isFa
                                ? '(پایه)'
                                : '(Base)'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {editingTier && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950/50">
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                        {isFa ? 'نام پله تیراژ:' : 'Tier Label:'}
                      </label>
                      <input
                        data-tier-label
                        type="text"
                        value={isFa ? editingTier.labelFa : editingTier.labelEn}
                        onChange={(e) =>
                          updateTierPatch(
                            editingTier.id,
                            isFa ? { labelFa: e.target.value } : { labelEn: e.target.value }
                          )
                        }
                        className={fieldCls}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                        {isFa ? 'از تعداد (حداقل):' : 'Min Qty:'}
                      </label>
                      <input
                        data-tier-min
                        type="number"
                        min={1}
                        value={editingTier.minQty}
                        onChange={(e) =>
                          updateTierPatch(editingTier.id, {
                            minQty: Math.max(1, Math.round(Number(e.target.value) || 1)),
                          })
                        }
                        className={numInputCls}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                        {isFa ? 'تا تعداد (خالی = نامحدود):' : 'Max Qty (empty = ∞):'}
                      </label>
                      <input
                        data-tier-max
                        type="number"
                        min={editingTier.minQty}
                        placeholder="∞"
                        value={editingTier.maxQty ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          updateTierPatch(editingTier.id, {
                            maxQty:
                              raw === ''
                                ? null
                                : Math.max(editingTier.minQty, Math.round(Number(raw) || editingTier.minQty)),
                          });
                        }}
                        className={numInputCls}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                        {isFa ? 'تخفیف درصدی نسبت به پایه:' : 'Discount vs Base (%):'}
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          data-tier-discount
                          type="number"
                          min={-200}
                          max={95}
                          disabled={Boolean(editingTier.useCustomRates)}
                          value={editingTier.discountPercent}
                          onChange={(e) =>
                            updateTierPatch(editingTier.id, {
                              discountPercent: Number(e.target.value) || 0,
                            })
                          }
                          className={`${numInputCls} ${editingTier.useCustomRates ? 'opacity-50' : ''}`}
                        />
                        <button
                          type="button"
                          data-tier-custom-toggle
                          onClick={() =>
                            updateTierPatch(editingTier.id, {
                              useCustomRates: !editingTier.useCustomRates,
                            })
                          }
                          title={
                            isFa
                              ? 'تغییر بین درصد خودکار و وارد کردن قیمت اختصاصی برای هر سایز'
                              : 'Switch between percentage discount and exact per-size prices'
                          }
                          className={`rounded-lg border px-2 py-1 text-[10.5px] font-bold whitespace-nowrap cursor-pointer ${
                            editingTier.useCustomRates
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {editingTier.useCustomRates
                            ? isFa
                              ? 'نرخ اختصاصی'
                              : 'Custom'
                            : isFa
                              ? 'درصدی'
                              : '% Auto'}
                        </button>
                      </div>
                    </div>
                    <div className="flex items-end justify-end">
                      <button
                        type="button"
                        disabled={sortedTiers.length <= 1}
                        onClick={() => deleteTier(editingTier.id)}
                        className="flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-40 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{isFa ? 'حذف پله' : 'Delete Tier'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Per-Size Matrix Table */}
              {editingTier && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 px-3.5 py-2 dark:bg-slate-950">
                    <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                      {isFa
                        ? `۲. جدول قیمت سایزها — ${editingTier.labelFa} (${currencyLabel})`
                        : `2. Size & Mode Tariff Matrix — ${editingTier.labelEn} (${currencyLabel})`}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <input
                        data-new-size-input
                        type="text"
                        placeholder={isFa ? 'سایز جدید (مثلاً 10x15)...' : 'Add size (e.g. 10x15)...'}
                        value={newSizeName}
                        onChange={(e) => setNewSizeName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') addCustomSize();
                        }}
                        className="w-36 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        data-add-size-btn
                        onClick={addCustomSize}
                        className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{isFa ? 'افزودن سایز' : 'Add Size'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-2 text-start">{isFa ? 'سایز کاغذ' : 'Paper Size'}</th>
                          <th className="px-2.5 py-2 text-center">
                            {isFa ? 'سیاه‌وسفید تک‌رو' : 'B&W Simplex'}
                          </th>
                          <th className="px-2.5 py-2 text-center">
                            {isFa ? 'سیاه‌وسفید پشت‌ورو' : 'B&W Duplex'}
                          </th>
                          <th className="px-2.5 py-2 text-center text-sky-700 dark:text-sky-400">
                            {isFa ? 'رنگی تک‌رو' : 'Color Simplex'}
                          </th>
                          <th className="px-2.5 py-2 text-center text-sky-700 dark:text-sky-400">
                            {isFa ? 'رنگی پشت‌ورو' : 'Color Duplex'}
                          </th>
                          <th className="px-2 py-2 text-center w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900/50">
                        {orderedSizes.map((sizeKey) => {
                          const bwS = resolveEffectiveRateForTier(
                            pricingConfig,
                            editingTier,
                            sizeKey,
                            'bw',
                            'simplex'
                          ).effectiveRate;
                          const bwD = resolveEffectiveRateForTier(
                            pricingConfig,
                            editingTier,
                            sizeKey,
                            'bw',
                            'duplex'
                          ).effectiveRate;
                          const colS = resolveEffectiveRateForTier(
                            pricingConfig,
                            editingTier,
                            sizeKey,
                            'color',
                            'simplex'
                          ).effectiveRate;
                          const colD = resolveEffectiveRateForTier(
                            pricingConfig,
                            editingTier,
                            sizeKey,
                            'color',
                            'duplex'
                          ).effectiveRate;

                          const isCustomRow = !COMMON_SIZE_ORDER.includes(sizeKey);

                          return (
                            <tr key={sizeKey} data-tariff-row={sizeKey}>
                              <td className="px-3 py-1.5 font-extrabold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                                {sizeKey}
                              </td>
                              {(
                                [
                                  ['bwSimplex', bwS],
                                  ['bwDuplex', bwD],
                                  ['colorSimplex', colS],
                                  ['colorDuplex', colD],
                                ] as Array<[keyof SizeTariffRatesRials, number]>
                              ).map(([field, val]) => (
                                <td key={field} className="px-2 py-1.5">
                                  <input
                                    data-tariff-cell={`${sizeKey}-${field}`}
                                    type="number"
                                    min={0}
                                    value={toInputMoney(val)}
                                    onChange={(e) =>
                                      updateBaseOrCustomTierRate(
                                        editingTier,
                                        sizeKey,
                                        field,
                                        fromInputMoney(Number(e.target.value))
                                      )
                                    }
                                    className={numInputCls}
                                  />
                                </td>
                              ))}
                              <td className="px-2 py-1.5 text-center">
                                {isCustomRow && (
                                  <button
                                    type="button"
                                    onClick={() => removeCustomSize(sizeKey)}
                                    title={isFa ? 'حذف سایز' : 'Remove size'}
                                    className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}

          {activeTab === 'files' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isFa ? 'تعداد کل فایل‌ها / صفحات' : 'Total Files / Pages'}
                  </div>
                  <div className="mt-1 text-lg font-black tabular-nums">
                    {formatLocalizedNumber(summary.totalFiles, lang)} /{' '}
                    {formatLocalizedNumber(summary.totalPages, lang)}
                  </div>
                </div>
                <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 dark:border-sky-500/30 dark:bg-sky-500/10">
                  <div className="text-[11px] text-sky-700 dark:text-sky-300">
                    {isFa ? 'تعداد برگ کاغذ (۱ سری)' : 'Physical Paper Sheets (1x)'}
                  </div>
                  <div className="mt-1 text-lg font-black tabular-nums text-sky-700 dark:text-sky-400">
                    {formatLocalizedNumber(summary.totalPhysicalSheets, lang)}{' '}
                    <span className="text-xs font-normal">
                      ({summary.cellsPerSheet}-Up ·{' '}
                      {summary.isDuplex
                        ? isFa
                          ? 'دورو'
                          : 'Duplex'
                        : isFa
                          ? 'تک‌رو'
                          : 'Simplex'}
                      )
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isFa ? 'رنگی / سیاه‌وسفید / خالی' : 'Color / B&W / Blank'}
                  </div>
                  <div className="mt-1 text-base font-bold tabular-nums">
                    <span className="text-sky-600 dark:text-sky-400">
                      {formatLocalizedNumber(summary.colorPages, lang)}
                    </span>{' '}
                    / {formatLocalizedNumber(summary.bwPages, lang)} /{' '}
                    <span className="text-slate-500">
                      {formatLocalizedNumber(summary.blankPages, lang)}
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                    {isFa ? 'پوشش جوهر میانگین' : 'Avg Ink Coverage'}
                  </div>
                  <div className="mt-1 text-lg font-black tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatLocalizedNumber(summary.averageInkCoveragePercent, lang)}%
                  </div>
                </div>
              </div>

              <div className="max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-600 dark:bg-slate-950 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2 text-start">
                        {isFa ? 'نام فایل' : 'Document Name'}
                      </th>
                      <th className="px-3 py-2 text-center">{isFa ? 'کل صفحات' : 'Total'}</th>
                      <th className="px-3 py-2 text-center">
                        {isFa ? 'انتخاب‌شده' : 'Selected'}
                      </th>
                      <th className="px-3 py-2 text-center">{isFa ? 'رنگی' : 'Color'}</th>
                      <th className="px-3 py-2 text-center">{isFa ? 'سیاه‌وسفید' : 'B&W'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900/50">
                    {summary.byFile.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-4 py-6 text-center text-slate-500 dark:text-slate-400"
                        >
                          {isFa ? 'هیچ سندی باز نیست.' : 'No documents loaded.'}
                        </td>
                      </tr>
                    ) : (
                      summary.byFile.map((f) => (
                        <tr key={f.documentId}>
                          <td className="px-3 py-2 font-semibold">{f.documentName}</td>
                          <td className="px-3 py-2 text-center tabular-nums">
                            {formatLocalizedNumber(f.totalPages, lang)}
                          </td>
                          <td className="px-3 py-2 text-center tabular-nums font-bold text-sky-600 dark:text-sky-400">
                            {formatLocalizedNumber(f.selectedPages, lang)}
                          </td>
                          <td className="px-3 py-2 text-center tabular-nums">
                            {formatLocalizedNumber(f.colorPages, lang)}
                          </td>
                          <td className="px-3 py-2 text-center tabular-nums">
                            {formatLocalizedNumber(f.bwPages, lang)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {summary.byPaperSize.length > 0 && (
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-bold">
                    {isFa ? 'تفکیک سایز و جهت:' : 'By Size & Orientation:'}
                  </span>
                  {summary.byPaperSize.map((b, idx) => (
                    <React.Fragment key={`${b.sizeLabel}-${b.orientation}`}>
                      {idx > 0 && (
                        <span className="text-slate-400" aria-hidden="true">
                          ·
                        </span>
                      )}
                      <span className="tabular-nums">
                        {b.sizeLabel} ({b.orientation}):{' '}
                        <b>{formatLocalizedNumber(b.selectedPages, lang)}</b>
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={exportCounterCsv}
              className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              <Download className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <span>{isFa ? 'خروجی CSV پیش‌فاکتور' : 'Export CSV Quote'}</span>
            </button>
            <button
              type="button"
              onClick={copyQuoteText}
              className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              {copiedQuote ? (
                <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              )}
              <span>
                {copiedQuote
                  ? isFa
                    ? 'کپی شد'
                    : 'Copied'
                  : isFa
                    ? 'کپی متن پیش‌فاکتور'
                    : 'Copy Quote Text'}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setModalState('counter', false)}
            className="rounded-xl bg-sky-600 px-5 py-2 text-xs font-bold text-white hover:bg-sky-500 cursor-pointer"
          >
            {isFa ? 'بستن' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};
