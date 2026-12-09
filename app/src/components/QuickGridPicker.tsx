import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Grid3X3 } from 'lucide-react';
import { formatLocalizedNumber } from '../i18n/shamsi';

export interface QuickGridPickerProps {
  rows: number;
  cols: number;
  language: string;
  onSelect: (rows: number, cols: number) => void;
  maxRows?: number;
  maxCols?: number;
  disabled?: boolean;
  compact?: boolean;
}

export const QuickGridPicker: React.FC<QuickGridPickerProps> = ({
  rows,
  cols,
  language,
  onSelect,
  maxRows = 8,
  maxCols = 10,
  disabled = false,
  compact = false,
}) => {
  const isFa = language === 'fa';
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState<{ rows: number; cols: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const popoverWidth = Math.max(204, maxCols * 20 + 24);
  const popoverHeight = maxRows * 20 + 66;

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(
        window.innerWidth - popoverWidth - 8,
        isFa ? rect.right - popoverWidth : rect.left
      )
    );
    const top =
      rect.bottom + popoverHeight <= window.innerHeight - 8
        ? rect.bottom + 4
        : Math.max(8, rect.top - popoverHeight - 4);
    setCoords({ top, left });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, isFa, maxRows, maxCols]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
      setHovered(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        setHovered(null);
      }
    };
    const onResize = () => updatePosition();
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const previewRows = hovered?.rows ?? rows;
  const previewCols = hovered?.cols ?? cols;
  const previewTotal = previewRows * previewCols;

  return (
    <div className="relative inline-flex shrink-0">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-quick-grid-trigger
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={isFa ? 'ایجاد سریع حالت جدولی' : 'Quick Table Grid'}
        title={isFa ? 'انتخاب سریع تعداد ردیف و ستون جدول با ماوس' : 'Quickly pick table rows & columns'}
        onClick={() => {
          setHovered(null);
          setOpen((prev) => !prev);
        }}
        className={`flex items-center gap-1 rounded-lg border font-semibold transition whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
          compact ? 'h-[30px] px-2 text-[10.5px]' : 'h-[30px] px-2 text-[11px]'
        } ${
          open
            ? 'border-amber-500 bg-amber-50 text-amber-800 dark:border-amber-400 dark:bg-amber-500/20 dark:text-amber-200'
            : 'border-slate-300 bg-white text-slate-700 hover:border-sky-500/60 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
        }`}
      >
        <Grid3X3 className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
        <span>{isFa ? 'جدول سریع' : 'Grid'}</span>
        <ChevronDown className="h-3 w-3 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            data-quick-grid-popover
            role="dialog"
            aria-label={isFa ? 'انتخاب سریع جدول' : 'Insert Grid Table'}
            dir={isFa ? 'rtl' : 'ltr'}
            style={{ top: coords.top, left: coords.left, width: popoverWidth }}
            className="fixed z-[9999] overflow-hidden rounded-xl border border-slate-200 bg-white text-xs text-slate-800 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            <div
              data-quick-grid-header
              className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-800 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-200"
            >
              <span>
                {hovered
                  ? isFa
                    ? `جدول ${formatLocalizedNumber(hovered.rows, 'fa')}×${formatLocalizedNumber(hovered.cols, 'fa')}`
                    : `${hovered.rows}×${hovered.cols} Table`
                  : isFa
                    ? 'انتخاب سریع جدول'
                    : 'Quick Table'}
              </span>
              <span
                dir="ltr"
                className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800 tabular-nums dark:bg-sky-500/20 dark:text-sky-300"
              >
                {formatLocalizedNumber(previewTotal, isFa ? 'fa' : 'en')}{' '}
                {isFa ? 'سلول' : previewTotal === 1 ? 'cell' : 'cells'}
              </span>
            </div>

            <div
              className="p-2.5"
              onMouseLeave={() => setHovered(null)}
            >
              <div
                className="grid gap-[2px]"
                style={{
                  gridTemplateColumns: `repeat(${maxCols}, minmax(0, 1fr))`,
                }}
              >
                {Array.from({ length: maxRows }, (_, rIdx) =>
                  Array.from({ length: maxCols }, (_, cIdx) => {
                    const r = rIdx + 1;
                    const c = cIdx + 1;
                    const isHoverSelected = Boolean(hovered && r <= hovered.rows && c <= hovered.cols);
                    const isCurrentLayout = !hovered && r <= rows && c <= cols;
                    return (
                      <button
                        key={`${r}-${c}`}
                        type="button"
                        data-quick-grid-cell={`${r}-${c}`}
                        data-quick-grid-active={isHoverSelected ? 'true' : undefined}
                        aria-label={
                          isFa
                            ? `${formatLocalizedNumber(r, 'fa')} ردیف در ${formatLocalizedNumber(c, 'fa')} ستون (${formatLocalizedNumber(r * c, 'fa')} سلول)`
                            : `${r} rows by ${c} columns (${r * c} cells)`
                        }
                        onMouseEnter={() => setHovered({ rows: r, cols: c })}
                        onFocus={() => setHovered({ rows: r, cols: c })}
                        onClick={() => {
                          onSelect(r, c);
                          setOpen(false);
                          setHovered(null);
                        }}
                        className={`h-[18px] w-full rounded-[2px] border transition-colors cursor-pointer ${
                          isHoverSelected
                            ? 'border-amber-500 bg-amber-100 dark:border-amber-400 dark:bg-amber-500/35'
                            : isCurrentLayout
                              ? 'border-sky-400 bg-sky-50 dark:border-sky-500/70 dark:bg-sky-500/20'
                              : 'border-slate-300 bg-white hover:border-amber-400 dark:border-slate-600 dark:bg-slate-800'
                        }`}
                      />
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
