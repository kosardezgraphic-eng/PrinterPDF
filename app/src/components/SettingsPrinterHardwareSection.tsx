import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Plus,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Star,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { PrinterDiagnosticsCard, PrinterRetryButton } from './PrinterStatus';
import {
  STANDARD_PAPER_SIZES,
  findSavedPrinterConfigKey,
  getSavedPrinterHardwareConfig,
  isSharpOrLegacyPclPrinter,
  mergeSavedHardwareIntoProfile,
  type DuplexMode,
  type PageOrientation,
  type PaperSizeId,
  type PrinterInfo,
  type SavedPrinterHardwareConfig,
} from '@shared/models';

const FALLBACK_TRAYS = ['Auto Select', 'Tray 1', 'Tray 2', 'Tray 3', 'Bypass Tray', 'Manual Feed'];
const FALLBACK_MEDIA_TYPES = ['Plain Paper', 'Thick Paper', 'Heavyweight', 'Glossy Photo', 'Matte Photo', 'Cardstock', 'Labels', 'Envelope'];
const FALLBACK_DPIS = [300, 600, 1200];

export const SettingsPrinterHardwareSection: React.FC = () => {
  const {
    settings,
    printers,
    selectedPrinterName,
    savePrinterHardwareDefault,
    resetPrinterHardwareDefault,
    setAppDefaultPrinter,
    openPrinterPreferences,
    printerDiagnostics,
  } = useAppStore();

  const isFa = settings.language === 'fa';
  const defaultPrinterKey = (settings.defaultPrinterName ?? '').trim().toLowerCase();

  const entries = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        live?: PrinterInfo;
        saved?: SavedPrinterHardwareConfig;
        isAppDefault: boolean;
      }
    >();

    for (const p of printers) {
      const saved = getSavedPrinterHardwareConfig(settings, p.name);
      const isAppDefault = defaultPrinterKey
        ? p.name.trim().toLowerCase() === defaultPrinterKey
        : Boolean(p.isDefault);
      map.set(p.name.trim().toLowerCase(), {
        name: p.name,
        live: p,
        saved,
        isAppDefault,
      });
    }

    for (const [savedName, savedCfg] of Object.entries(settings.printerHardwareDefaults ?? {})) {
      const lower = savedName.trim().toLowerCase();
      if (!lower || map.has(lower)) continue;
      map.set(lower, {
        name: savedName,
        saved: savedCfg,
        isAppDefault: defaultPrinterKey ? lower === defaultPrinterKey : false,
      });
    }

    const rawDefault = (settings.defaultPrinterName ?? '').trim();
    if (rawDefault && !map.has(rawDefault.toLowerCase())) {
      map.set(rawDefault.toLowerCase(), {
        name: rawDefault,
        saved: getSavedPrinterHardwareConfig(settings, rawDefault),
        isAppDefault: true,
      });
    }

    return Array.from(map.values());
  }, [printers, settings, defaultPrinterKey]);

  const [editingPrinterName, setEditingPrinterName] = useState<string>(
    () => selectedPrinterName || entries[0]?.name || ''
  );
  const [manualPrinterName, setManualPrinterName] = useState('');

  const prevSelectedRef = React.useRef(selectedPrinterName);
  useEffect(() => {
    if (prevSelectedRef.current === selectedPrinterName) return;
    prevSelectedRef.current = selectedPrinterName;
    if (
      selectedPrinterName &&
      entries.some((e) => e.name.toLowerCase() === selectedPrinterName.toLowerCase())
    ) {
      setEditingPrinterName(selectedPrinterName);
    }
  }, [selectedPrinterName, entries]);

  useEffect(() => {
    if (entries.length === 0) {
      if (editingPrinterName) setEditingPrinterName('');
      return;
    }
    const stillExists = entries.some(
      (e) => e.name.toLowerCase() === editingPrinterName.toLowerCase()
    );
    if (!stillExists) {
      const preferred =
        entries.find((e) => e.name.toLowerCase() === selectedPrinterName.toLowerCase()) ??
        entries.find((e) => e.isAppDefault) ??
        entries[0];
      setEditingPrinterName(preferred?.name ?? '');
    }
  }, [entries, editingPrinterName, selectedPrinterName]);

  const activeEntry =
    entries.find((e) => e.name.toLowerCase() === editingPrinterName.toLowerCase()) ??
    entries[0];

  const livePrinter = activeEntry?.live;
  const savedConfig = activeEntry
    ? getSavedPrinterHardwareConfig(settings, activeEntry.name)
    : undefined;
  const effectiveProfile = activeEntry
    ? livePrinter
      ? mergeSavedHardwareIntoProfile(livePrinter, savedConfig)
      : {
          printerName: activeEntry.name,
          paperSize: savedConfig?.paperSize ?? ('A4' as PaperSizeId),
          paperName: savedConfig?.paperName ?? savedConfig?.paperSize ?? 'A4',
          paperWidthMm: savedConfig?.paperWidthMm ?? 210,
          paperHeightMm: savedConfig?.paperHeightMm ?? 297,
          tray: savedConfig?.tray ?? 'Auto Select',
          mediaType: savedConfig?.mediaType ?? 'Plain Paper',
          duplexMode: savedConfig?.duplexMode ?? ('none' as DuplexMode),
          orientation: savedConfig?.orientation ?? ('portrait' as PageOrientation),
          colorMode: savedConfig?.colorMode ?? ('color' as const),
          dpi: savedConfig?.dpi ?? 600,
          quality: savedConfig?.quality ?? ('normal' as const),
          collate: savedConfig?.collate ?? true,
          staple: savedConfig?.staple,
          outputBin: savedConfig?.outputBin,
          holePunch: savedConfig?.holePunch,
          fold: savedConfig?.fold,
          borderless: savedConfig?.borderless ?? false,
        }
    : null;

  const caps = livePrinter?.capabilities;
  const paperOptions = caps?.paperOptions?.length
    ? caps.paperOptions
    : (
        caps?.supportedPapers ??
        (Object.keys(STANDARD_PAPER_SIZES) as PaperSizeId[])
      ).map((id) => {
        const d =
          id !== 'Custom'
            ? STANDARD_PAPER_SIZES[id]
            : { widthMm: 210, heightMm: 297 };
        return { id, name: String(id), widthMm: d.widthMm, heightMm: d.heightMm };
      });

  const selectedPaperValue = useMemo(() => {
    if (!effectiveProfile) return 'A4';
    const byName = paperOptions.find(
      (o) =>
        effectiveProfile.paperName &&
        o.name.toLowerCase() === effectiveProfile.paperName.toLowerCase()
    );
    if (byName) return byName.name;
    const byId = paperOptions.find((o) => o.id === effectiveProfile.paperSize);
    return byId?.name ?? paperOptions[0]?.name ?? effectiveProfile.paperSize;
  }, [effectiveProfile, paperOptions]);

  const trays = caps?.supportedTrays?.length ? caps.supportedTrays : FALLBACK_TRAYS;
  const mediaTypes = caps?.supportedMediaTypes?.length
    ? caps.supportedMediaTypes
    : FALLBACK_MEDIA_TYPES;
  const dpis = caps?.supportedDpi?.length ? caps.supportedDpi : FALLBACK_DPIS;
  const qualities = caps?.supportedQualities?.length
    ? caps.supportedQualities
    : (['draft', 'normal', 'high'] as const);

  const hasSavedOverride = activeEntry
    ? Boolean(findSavedPrinterConfigKey(settings.printerHardwareDefaults, activeEntry.name))
    : false;
  const autoPortraitEnabled = Boolean(savedConfig?.autoPortraitDuplex);
  const preferDirectGdiEnabled = Boolean(savedConfig?.preferDirectGdi);
  const invertDuplexEdgeEnabled = Boolean(savedConfig?.invertDuplexEdge);
  const isSharpOrLegacy = activeEntry
    ? isSharpOrLegacyPclPrinter(activeEntry.name, livePrinter?.driverName)
    : false;

  const handleAddPrinterByName = () => {
    const trimmed = manualPrinterName.trim();
    if (!trimmed) return;
    void savePrinterHardwareDefault(trimmed, {
      paperSize: 'A4',
      orientation: 'portrait',
      duplexMode: 'none',
    });
    setEditingPrinterName(trimmed);
    setManualPrinterName('');
  };

  const selectCls =
    'w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white';

  return (
    <section
      data-settings-printer-hardware-section
      className="rounded-xl border border-slate-200 bg-slate-50/75 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/60"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          <SlidersHorizontal className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs font-extrabold text-slate-900 dark:text-white">
              {isFa
                ? 'مدیریت پیش‌فرض پرینترها، تنظیمات سخت‌افزاری و پشت‌وروی عمودی خودکار'
                : 'Printer Hardware Defaults, App Default Printer & Auto Portrait-Duplex'}
            </h3>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              {isFa
                ? 'تنظیمات این بخش فقط مخصوص همین برنامه هستند و تنظیمات پیش‌فرض پرینتر در ویندوز را تغییر نمی‌دهند.'
                : 'Settings here apply only inside PrintStudio and never change Windows default printer settings.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-1">
            <input
              type="text"
              data-settings-add-printer-input
              value={manualPrinterName}
              onChange={(e) => setManualPrinterName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddPrinterByName();
                }
              }}
              placeholder={isFa ? 'افزودن پرینتر با نام دقیق...' : 'Add printer by exact name...'}
              className="w-40 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button
              type="button"
              data-settings-add-printer-btn
              onClick={handleAddPrinterByName}
              disabled={!manualPrinterName.trim()}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2 py-1 text-[11px] font-bold text-sky-700 hover:bg-sky-100 disabled:opacity-40 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300 cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>{isFa ? 'افزودن' : 'Add'}</span>
            </button>
          </div>
          <PrinterRetryButton compact />
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 p-4 text-center text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400">
          {isFa
            ? 'هیچ پرینتری در لیست نیست. دکمه تلاش مجدد را بزنید یا نام پرینتر را در کادر بالا وارد کنید.'
            : 'No printers available yet. Click Retry or add a printer by exact name above.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          {/* Left Pane: Printer List */}
          <div className="md:col-span-5 space-y-1.5 max-h-[340px] overflow-y-auto pe-1">
            {entries.map((entry) => {
              const isSelected =
                activeEntry &&
                entry.name.toLowerCase() === activeEntry.name.toLowerCase();
              const entryProfile = entry.live
                ? mergeSavedHardwareIntoProfile(entry.live, entry.saved)
                : entry.saved;
              const entryAutoPortrait = Boolean(entry.saved?.autoPortraitDuplex);
              const entryDirectGdi = Boolean(entry.saved?.preferDirectGdi);
              const entryInvertDuplex = Boolean(entry.saved?.invertDuplexEdge);

              return (
                <div
                  key={entry.name}
                  data-settings-printer-item={entry.name}
                  onClick={() => setEditingPrinterName(entry.name)}
                  className={`rounded-xl border p-2.5 transition cursor-pointer ${
                    isSelected
                      ? 'border-sky-500 bg-sky-50/90 shadow-xs dark:border-sky-400 dark:bg-sky-950/40'
                      : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/80 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Printer className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                        <span className="truncate font-bold text-slate-900 dark:text-slate-100">
                          {entry.name}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                        {entry.isAppDefault && (
                          <span
                            data-settings-default-badge={entry.name}
                            className="inline-flex items-center gap-0.5 rounded bg-emerald-100 px-1.5 py-0.5 font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                          >
                            <Star className="h-2.5 w-2.5 fill-current" />
                            <span>{isFa ? 'پیش‌فرض برنامه' : 'App Default'}</span>
                          </span>
                        )}
                        {entryAutoPortrait && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-bold text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-300">
                            {isFa ? 'دوروی عمودی خودکار' : 'Portrait-Auto'}
                          </span>
                        )}
                        {entryDirectGdi && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                            {isFa ? 'GDI سازگار' : 'Direct GDI'}
                          </span>
                        )}
                        {entryInvertDuplex && (
                          <span className="rounded bg-rose-100 px-1.5 py-0.5 font-bold text-rose-800 dark:bg-rose-500/20 dark:text-rose-300">
                            {isFa ? 'لبه معکوس' : 'Flip Swap'}
                          </span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 font-semibold ${
                            entry.live
                              ? entry.live.status === 'Ready'
                                ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                              : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {entry.live ? entry.live.status : isFa ? 'ذخیره‌شده (آفلاین)' : 'Saved (Offline)'}
                        </span>
                      </div>
                      <div className="mt-1 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                        {entryProfile?.paperName || entryProfile?.paperSize || 'A4'} ·{' '}
                        {entryProfile?.orientation || 'portrait'} ·{' '}
                        {entryProfile?.duplexMode || 'none'} ·{' '}
                        {entryProfile?.dpi || 600} DPI
                      </div>
                    </div>

                    <button
                      type="button"
                      data-settings-set-default-printer={entry.name}
                      onClick={(e) => {
                        e.stopPropagation();
                        void setAppDefaultPrinter(entry.name);
                      }}
                      title={isFa ? 'تنظیم به عنوان پرینتر پیش‌فرض برنامه' : 'Set as application default printer'}
                      className={`shrink-0 rounded-lg border px-2 py-1 text-[10px] font-bold transition cursor-pointer ${
                        entry.isAppDefault
                          ? 'border-emerald-400 bg-emerald-50 text-emerald-700 dark:border-emerald-500/50 dark:bg-emerald-500/20 dark:text-emerald-200'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {entry.isAppDefault
                        ? isFa ? 'پیش‌فرض ✓' : 'Default ✓'
                        : isFa ? 'تنظیم پیش‌فرض' : 'Set Default'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Pane: Selected Printer Hardware Defaults Editor */}
          {activeEntry && effectiveProfile && (
            <div
              data-settings-printer-editor
              className="md:col-span-7 flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900/90"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 dark:border-slate-800">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Cpu className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="truncate text-xs font-extrabold text-slate-900 dark:text-white">
                      {activeEntry.name}
                    </span>
                  </div>
                  {livePrinter && (
                    <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {livePrinter.driverName} • {livePrinter.portName}
                    </div>
                  )}
                </div>

                {!activeEntry.isAppDefault ? (
                  <button
                    type="button"
                    onClick={() => void setAppDefaultPrinter(activeEntry.name)}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/60 bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300 cursor-pointer"
                  >
                    <Star className="h-3 w-3" />
                    <span>{isFa ? 'پیش‌فرض برنامه شود' : 'Make App Default'}</span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-100 px-2.5 py-1 text-[10px] font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    <span>{isFa ? 'پرینتر پیش‌فرض برنامه' : 'Application Default Printer'}</span>
                  </span>
                )}
              </div>

              {/* Hardware Settings Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {isFa ? 'اندازه کاغذ درایور' : 'Driver Paper Size'}
                  </span>
                  <select
                    dir="ltr"
                    data-settings-hw-paper
                    value={selectedPaperValue}
                    onChange={(e) => {
                      const opt = paperOptions.find(
                        (o) => o.name === e.target.value || String(o.id) === e.target.value
                      );
                      if (!opt) return;
                      void savePrinterHardwareDefault(activeEntry.name, {
                        paperSize: opt.id,
                        paperName: opt.name,
                        paperWidthMm: Math.min(opt.widthMm, opt.heightMm),
                        paperHeightMm: Math.max(opt.widthMm, opt.heightMm),
                      });
                    }}
                    className={`${selectCls} tabular-nums`}
                  >
                    {paperOptions.map((o) => (
                      <option key={`${o.id}-${o.name}`} value={o.name}>
                        {o.name} ({Math.round(o.widthMm)}×{Math.round(o.heightMm)} mm)
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {isFa ? 'جهت صفحه پیش‌فرض' : 'Default Orientation'}
                  </span>
                  <select
                    data-settings-hw-orientation
                    value={effectiveProfile.orientation}
                    onChange={(e) =>
                      void savePrinterHardwareDefault(activeEntry.name, {
                        orientation: e.target.value as PageOrientation,
                      })
                    }
                    className={selectCls}
                  >
                    <option value="portrait">{isFa ? 'عمودی (Portrait)' : 'Portrait'}</option>
                    <option value="landscape">{isFa ? 'افقی (Landscape)' : 'Landscape'}</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {isFa ? 'حالت دورو (Duplex)' : 'Default Duplex'}
                  </span>
                  <select
                    data-settings-hw-duplex
                    aria-label={isFa ? 'چاپ دورو سخت‌افزاری' : 'Hardware Duplex'}
                    value={effectiveProfile.duplexMode}
                    onChange={(e) =>
                      void savePrinterHardwareDefault(activeEntry.name, {
                        duplexMode: e.target.value as DuplexMode,
                      })
                    }
                    className={selectCls}
                  >
                    <option value="none">{isFa ? 'تک‌رو (Simplex)' : 'Simplex (none)'}</option>
                    <option value="long-edge">{isFa ? 'دورو لبه بلند (Long-Edge)' : 'Long-Edge'}</option>
                    <option value="short-edge">{isFa ? 'دورو لبه کوتاه (Short-Edge)' : 'Short-Edge'}</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {isFa ? 'سینی کاغذ (Tray)' : 'Paper Tray'}
                  </span>
                  <select
                    data-settings-hw-tray
                    value={effectiveProfile.tray}
                    onChange={(e) =>
                      void savePrinterHardwareDefault(activeEntry.name, {
                        tray: e.target.value,
                      })
                    }
                    className={selectCls}
                  >
                    {trays.map((tr) => (
                      <option key={tr} value={tr}>
                        {tr}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {isFa ? 'جنس کاغذ (Media)' : 'Media Type'}
                  </span>
                  <select
                    data-settings-hw-media
                    value={effectiveProfile.mediaType}
                    onChange={(e) =>
                      void savePrinterHardwareDefault(activeEntry.name, {
                        mediaType: e.target.value,
                      })
                    }
                    className={selectCls}
                  >
                    {mediaTypes.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {isFa ? 'رزولوشن (DPI)' : 'Resolution (DPI)'}
                  </span>
                  <select
                    data-settings-hw-dpi
                    value={effectiveProfile.dpi}
                    onChange={(e) =>
                      void savePrinterHardwareDefault(activeEntry.name, {
                        dpi: Number(e.target.value),
                      })
                    }
                    className={`${selectCls} tabular-nums`}
                  >
                    {dpis.map((d) => (
                      <option key={d} value={d}>
                        {d} DPI
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {isFa ? 'کیفیت چاپ' : 'Print Quality'}
                  </span>
                  <select
                    data-settings-hw-quality
                    value={effectiveProfile.quality}
                    onChange={(e) =>
                      void savePrinterHardwareDefault(activeEntry.name, {
                        quality: e.target.value as 'draft' | 'normal' | 'high',
                      })
                    }
                    className={selectCls}
                  >
                    {qualities.map((q) => (
                      <option key={q} value={q}>
                        {q}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {isFa ? 'حالت رنگ' : 'Color Mode'}
                  </span>
                  <select
                    data-settings-hw-color
                    disabled={caps ? !caps.supportsColor : false}
                    value={
                      caps && !caps.supportsColor
                        ? 'monochrome'
                        : effectiveProfile.colorMode
                    }
                    onChange={(e) =>
                      void savePrinterHardwareDefault(activeEntry.name, {
                        colorMode: e.target.value as 'color' | 'grayscale' | 'monochrome',
                      })
                    }
                    className={`${selectCls} disabled:opacity-50`}
                  >
                    {(!caps || caps.supportsColor) && (
                      <option value="color">{isFa ? 'رنگی (Color)' : 'Color'}</option>
                    )}
                    <option value="grayscale">{isFa ? 'خاکستری (Grayscale)' : 'Grayscale'}</option>
                    <option value="monochrome">{isFa ? 'سیاه‌وسفید (Mono)' : 'Monochrome'}</option>
                  </select>
                </label>

                {((caps?.supportedOutputBins?.length ?? 0) > 0 || savedConfig?.outputBin) && (
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      {isFa ? 'سینی خروجی' : 'Output Bin'}
                    </span>
                    <select
                      data-settings-hw-output-bin
                      value={effectiveProfile.outputBin ?? ''}
                      onChange={(e) =>
                        void savePrinterHardwareDefault(activeEntry.name, {
                          outputBin: e.target.value || undefined,
                        })
                      }
                      className={selectCls}
                    >
                      <option value="">{isFa ? 'پیش‌فرض' : 'Default'}</option>
                      {(caps?.supportedOutputBins ?? []).map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {((caps?.supportedStapleModes?.length ?? 0) > 1 || caps?.supportsStaple) && (
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      {isFa ? 'منگنه (Staple)' : 'Staple'}
                    </span>
                    <select
                      data-settings-hw-staple
                      value={effectiveProfile.staple ?? 'None'}
                      onChange={(e) =>
                        void savePrinterHardwareDefault(activeEntry.name, {
                          staple: e.target.value,
                        })
                      }
                      className={selectCls}
                    >
                      {(caps?.supportedStapleModes ?? ['None', 'TopLeft']).map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {(caps?.supportedHolePunchModes?.length ?? 0) > 1 && (
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      {isFa ? 'پانچ (Hole Punch)' : 'Hole Punch'}
                    </span>
                    <select
                      data-settings-hw-hole-punch
                      value={effectiveProfile.holePunch ?? 'None'}
                      onChange={(e) =>
                        void savePrinterHardwareDefault(activeEntry.name, {
                          holePunch: e.target.value,
                        })
                      }
                      className={selectCls}
                    >
                      {caps!.supportedHolePunchModes!.map((hp) => (
                        <option key={hp} value={hp}>
                          {hp}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {(caps?.supportedFoldModes?.length ?? 0) > 1 && (
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      {isFa ? 'تا کردن (Fold)' : 'Fold'}
                    </span>
                    <select
                      data-settings-hw-fold
                      value={effectiveProfile.fold ?? 'None'}
                      onChange={(e) =>
                        void savePrinterHardwareDefault(activeEntry.name, {
                          fold: e.target.value,
                        })
                      }
                      className={selectCls}
                    >
                      {caps!.supportedFoldModes!.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4 text-[11px]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    data-settings-hw-collate
                    checked={effectiveProfile.collate ?? true}
                    onChange={(e) =>
                      void savePrinterHardwareDefault(activeEntry.name, {
                        collate: e.target.checked,
                      })
                    }
                    className="accent-sky-600"
                  />
                  <span>{isFa ? 'مرتب‌سازی دسته‌ها (Collate)' : 'Collate'}</span>
                </label>
                {(!caps || caps.supportsBorderless) && (
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      data-settings-hw-borderless
                      checked={Boolean(effectiveProfile.borderless)}
                      onChange={(e) =>
                        void savePrinterHardwareDefault(activeEntry.name, {
                          borderless: e.target.checked,
                        })
                      }
                      className="accent-sky-600"
                    />
                    <span>{isFa ? 'چاپ بدون حاشیه (Borderless)' : 'Borderless'}</span>
                  </label>
                )}
              </div>

              {/* Dedicated Auto Portrait-Duplex & Driver Compatibility Settings */}
              <div className="space-y-2.5 rounded-xl border border-indigo-200 bg-indigo-50/75 p-3 dark:border-indigo-500/35 dark:bg-indigo-950/35">
                {isSharpOrLegacy && !(autoPortraitEnabled && preferDirectGdiEnabled) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/70 bg-amber-50 px-2.5 py-1.5 text-[10.5px] text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200">
                    <span>
                      {isFa
                        ? 'درایور Sharp / PCL6 شناسایی شد؛ فعال‌سازی حالت سازگار می‌تواند خطای ارسال و برعکس شدن پشت‌ورو را برطرف کند.'
                        : 'Sharp / PCL6 driver detected; enabling compatibility mode helps prevent stalled jobs and flipped duplex backs.'}
                    </span>
                    <button
                      type="button"
                      data-settings-apply-compat-preset
                      onClick={() =>
                        void savePrinterHardwareDefault(activeEntry.name, {
                          autoPortraitDuplex: true,
                          preferDirectGdi: true,
                        })
                      }
                      className="shrink-0 rounded-md bg-amber-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-amber-500 cursor-pointer"
                    >
                      {isFa ? 'اعمال حالت سازگار' : 'Apply Safe Mode'}
                    </button>
                  </div>
                )}

                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    data-settings-auto-portrait-duplex
                    checked={autoPortraitEnabled}
                    onChange={(e) =>
                      void savePrinterHardwareDefault(activeEntry.name, {
                        autoPortraitDuplex: e.target.checked,
                      })
                    }
                    className="mt-0.5 h-4 w-4 accent-indigo-600 shrink-0"
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="font-bold text-indigo-950 dark:text-indigo-200">
                      {isFa
                        ? 'در نظر گرفتن همه برگه‌ها به‌صورت عمودی در چاپ پشت و رو + تشخیص خودکار عمودی/افقی توسط نرم‌افزار'
                        : 'Treat all duplex sheets as Portrait & auto-detect Vertical/Horizontal flip in software'}
                    </div>
                    <p className="text-[10.5px] leading-relaxed text-indigo-900/80 dark:text-indigo-200/80">
                      {isFa
                        ? 'با زدن این تیک، برای پرینتر همیشه کاغذ عمودی ارسال می‌شود و خود نرم‌افزار بر اساس چیدمان صفحات تشخیص می‌دهد پشت‌وروی درایور به‌صورت عمودی (لبه بلند) باشد یا افقی (لبه کوتاه) و شیت‌های افقی را پیش از چاپ می‌چرخاند تا پشت برگه سروته نشود.'
                        : 'When checked, PrintStudio always sends Portrait sheets to this printer driver, automatically picks Long-Edge (Vertical) vs Short-Edge (Horizontal) duplex from sheet/page orientation, and rotates Landscape sheets onto Portrait pages so backs never print upside-down.'}
                    </p>
                  </div>
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 border-t border-indigo-200/70 pt-2.5 dark:border-indigo-500/25">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      data-settings-prefer-direct-gdi
                      checked={preferDirectGdiEnabled}
                      onChange={(e) =>
                        void savePrinterHardwareDefault(activeEntry.name, {
                          preferDirectGdi: e.target.checked,
                        })
                      }
                      className="mt-0.5 h-3.5 w-3.5 accent-amber-600 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-indigo-950 dark:text-indigo-100">
                        {isFa ? 'ارسال مستقیم سازگار (GDI)' : 'Direct GDI Compatibility'}
                      </div>
                      <p className="text-[10px] leading-snug text-indigo-900/75 dark:text-indigo-200/75">
                        {isFa
                          ? 'مناسب پرینترهایی مثل Sharp MX-3140N که در ارسال XPS خطا می‌دهند یا گیر می‌کنند.'
                          : 'Bypasses XPS/PrintTicket for drivers like Sharp MX-3140N that stall or reject jobs.'}
                      </p>
                    </div>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      data-settings-invert-duplex-edge
                      checked={invertDuplexEdgeEnabled}
                      onChange={(e) =>
                        void savePrinterHardwareDefault(activeEntry.name, {
                          invertDuplexEdge: e.target.checked,
                        })
                      }
                      className="mt-0.5 h-3.5 w-3.5 accent-rose-600 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-indigo-950 dark:text-indigo-100">
                        {isFa ? 'معکوس کردن لبه پشت‌ورو' : 'Swap Duplex Flip Edge'}
                      </div>
                      <p className="text-[10px] leading-snug text-indigo-900/75 dark:text-indigo-200/75">
                        {isFa
                          ? 'اگر پشت برگه این پرینتر سروته چاپ می‌شود، لبه بلند و کوتاه را جابه‌جا ارسال می‌کند.'
                          : 'Swaps long-edge and short-edge flags if this printer flips backs upside-down.'}
                      </p>
                    </div>
                  </label>
                </div>
              </div>

              {/* Live Printer Readiness & Troubleshooting */}
              <PrinterDiagnosticsCard
                printerName={activeEntry.name}
                diagnostics={
                  printerDiagnostics?.printerName === activeEntry.name
                    ? printerDiagnostics
                    : null
                }
                compact
              />

              {/* Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  {livePrinter && (
                    <button
                      type="button"
                      onClick={() => void openPrinterPreferences(livePrinter.name)}
                      className="rounded-lg border border-emerald-400/50 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300 cursor-pointer"
                    >
                      {isFa ? 'باز کردن درایور ویندوز (اختیاری)' : 'Windows Driver UI (Optional)'}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  data-settings-reset-printer-hw
                  disabled={!hasSavedOverride}
                  onClick={() => resetPrinterHardwareDefault(activeEntry.name)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{isFa ? 'بازنشانی پیش‌فرض این پرینتر' : 'Reset Printer Defaults'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
