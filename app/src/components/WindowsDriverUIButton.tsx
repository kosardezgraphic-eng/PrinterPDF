import React from 'react';
import { Loader2, SlidersHorizontal } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export interface WindowsDriverUIButtonProps {
  printerName?: string | null;
  variant?: 'icon' | 'compact' | 'button' | 'toolbar';
  stopPropagation?: boolean;
  className?: string;
  /** Optional extra data attribute hook (e.g. QuickBar's data-open-printer-settings). */
  dataOpenPrinterSettings?: boolean;
}

/**
 * Single unified entry point across the entire application for opening the native
 * Windows Driver UI (Printing Preferences) and syncing every change immediately
 * back into the selected printer profile, layout, and dialogs.
 */
export const WindowsDriverUIButton: React.FC<WindowsDriverUIButtonProps> = ({
  printerName,
  variant = 'button',
  stopPropagation = false,
  className,
  dataOpenPrinterSettings = false,
}) => {
  const isFa = useAppStore((s) => s.settings.language === 'fa');
  const openingName = useAppStore((s) => s.openingPrinterPrefsName);
  const openPrinterPreferences = useAppStore((s) => s.openPrinterPreferences);

  const cleanName = printerName?.trim() ?? '';
  const isBusy = Boolean(openingName);
  const isOpeningThis =
    Boolean(cleanName) &&
    Boolean(openingName) &&
    openingName!.trim().toLowerCase() === cleanName.toLowerCase();
  const disabled = !cleanName || isBusy;

  const shortLabel = isFa ? 'درایور ویندوز' : 'Windows Driver UI';
  const fullLabel = isFa ? 'تنظیمات درایور ویندوز' : 'Windows Driver UI';
  const tooltip = cleanName
    ? isFa
      ? `باز کردن تنظیمات درایور ویندوز (${cleanName}) و اعمال فوری تمام تغییرات در برنامه`
      : `Open Windows Driver UI (${cleanName}) and apply all changes immediately`
    : isFa
      ? 'پرینتری متصل یا انتخاب نشده است'
      : 'No live printer selected';

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (stopPropagation) event.stopPropagation();
    if (!cleanName || isBusy) return;
    void openPrinterPreferences(cleanName);
  };

  const defaultClassName =
    variant === 'icon'
      ? 'flex h-5 items-center justify-center rounded px-1 text-slate-600 hover:bg-slate-200 hover:text-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-emerald-300 transition cursor-pointer'
      : variant === 'compact'
        ? 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25 whitespace-nowrap shrink-0 cursor-pointer transition-colors'
        : variant === 'toolbar'
          ? 'inline-flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-emerald-500/40 dark:bg-emerald-600/15 dark:text-emerald-300 dark:hover:bg-emerald-600/25 whitespace-nowrap shrink-0 cursor-pointer transition-colors'
          : 'inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-50 px-2.5 py-2 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed dark:border-emerald-500/40 dark:bg-emerald-600/15 dark:text-emerald-300 dark:hover:bg-emerald-600/25 whitespace-nowrap shrink-0 cursor-pointer transition-colors';

  const Icon = isOpeningThis ? Loader2 : SlidersHorizontal;
  const iconCls = `${variant === 'toolbar' ? 'h-4 w-4' : 'h-3.5 w-3.5'} shrink-0 ${isOpeningThis ? 'animate-spin' : ''}`;

  return (
    <button
      type="button"
      data-windows-driver-ui
      data-open-printer-settings={dataOpenPrinterSettings ? '' : undefined}
      disabled={disabled}
      aria-busy={isOpeningThis || undefined}
      aria-label={isFa ? 'باز کردن درایور ویندوز' : 'Windows Driver UI'}
      title={tooltip}
      onClick={handleClick}
      className={className ?? defaultClassName}
    >
      <Icon className={iconCls} aria-hidden="true" />
      {variant !== 'icon' && (
        <span>{variant === 'toolbar' ? fullLabel : shortLabel}</span>
      )}
    </button>
  );
};
