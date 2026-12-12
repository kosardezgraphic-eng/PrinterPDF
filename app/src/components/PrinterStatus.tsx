import { useEffect } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Wrench,
} from 'lucide-react';
import type { PrinterDiagnosticsResult } from '@shared/models';
import { useAppStore } from '../store/useAppStore';

/**
 * Retry control that sits next to any printer picker. The list is only ever as good as the
 * sidecar call behind it, so refreshing has to be one click away rather than an app restart.
 */
export function PrinterRetryButton({ compact = false }: { compact?: boolean }) {
  const retryPrinters = useAppStore((s) => s.retryPrinters);
  const isRefreshing = useAppStore((s) => s.isRefreshingPrinters);
  const isFa = useAppStore((s) => s.settings.language === 'fa');

  const label = isFa ? 'تلاش مجدد برای خواندن پرینترها' : 'Retry reading printers';

  return (
    <button
      type="button"
      onClick={() => void retryPrinters()}
      disabled={isRefreshing}
      title={label}
      aria-label={label}
      className={`flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-progress disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer ${
        compact ? 'p-1.5' : 'px-3 py-2 text-xs'
      }`}
    >
      <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
      {!compact && (isFa ? 'تلاش مجدد' : 'Retry')}
    </button>
  );
}

/**
 * Explains why the printer list is empty or stale. An empty select is never a diagnosis: this
 * prints the sidecar's own words (missing PrinterService.exe, unreachable named pipe, dead or
 * failed-to-start service, spooler error) so the fix is obvious.
 */
export function PrinterServiceStatus() {
  const printers = useAppStore((s) => s.printers);
  const error = useAppStore((s) => s.printerServiceError);
  const note = useAppStore((s) => s.printerServiceNote);
  const isFa = useAppStore((s) => s.settings.language === 'fa');

  const message = error ?? note;
  const show = printers.length === 0 || Boolean(error);
  if (!show) return null;

  const text =
    message ??
    (isFa
      ? 'سرویس چاپگر فهرست خالی برگرداند: ویندوز پرینتری نصب نکرده یا Spooler آن را نمی‌بیند.'
      : 'The print service returned an empty list: Windows has no printers installed, or the spooler does not see them.');

  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs leading-5 text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
      <div className="min-w-0 space-y-2">
        <p className="font-bold text-amber-950 dark:text-amber-100">
          {isFa ? 'فهرست پرینترها خوانده نشد' : 'The printer list could not be read'}
        </p>
        <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words font-sans text-[11px] text-amber-800 dark:text-amber-200/90">
          {text}
        </pre>
        <p className="text-[11px] text-amber-700 dark:text-amber-200/70">
          {isFa
            ? 'هیچ پرینتر جعلی نمایش داده نمی‌شود. برای شناسایی پرینترهای واقعی ویندوز، برنامه را روی ویندوز با npm run electron:dev یا npm run dev اجرا کنید.'
            : 'No fake printers are shown. On Windows run npm run electron:dev (or npm run dev locally on Windows) to read real Windows printers.'}
        </p>
        <PrinterRetryButton />
      </div>
    </div>
  );
}

/**
 * Live printer readiness & troubleshooting card: verifies Spooler, device online status,
 * network port reachability, stuck queue jobs, and sidecar pipe health with one-click fixes.
 */
export function PrinterDiagnosticsCard({
  printerName,
  diagnostics,
  autoCheckOnMount = false,
  compact = false,
}: {
  printerName: string;
  diagnostics?: PrinterDiagnosticsResult | null;
  autoCheckOnMount?: boolean;
  compact?: boolean;
}) {
  const diagnosePrinter = useAppStore((s) => s.diagnosePrinter);
  const isDiagnosing = useAppStore((s) => s.isDiagnosingPrinter);
  const isFa = useAppStore((s) => s.settings.language === 'fa');

  const activeDiag =
    diagnostics && diagnostics.printerName === printerName ? diagnostics : null;

  useEffect(() => {
    if (!autoCheckOnMount || !printerName) return;
    if (activeDiag) return;
    void diagnosePrinter(printerName);
  }, [autoCheckOnMount, printerName, activeDiag, diagnosePrinter]);

  if (!printerName) return null;

  const isHealthy = Boolean(activeDiag?.isReady && activeDiag.issues.length === 0);
  const hasBlockingError = Boolean(
    activeDiag &&
      (!activeDiag.isReady || activeDiag.issues.some((i) => i.severity === 'error'))
  );

  const containerTone = !activeDiag
    ? 'border-slate-200 bg-slate-50/80 text-slate-700 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-200'
    : isHealthy
      ? 'border-emerald-300/80 bg-emerald-50/75 text-emerald-950 dark:border-emerald-500/35 dark:bg-emerald-950/25 dark:text-emerald-100'
      : hasBlockingError
        ? 'border-rose-300 bg-rose-50/85 text-rose-950 dark:border-rose-500/40 dark:bg-rose-950/30 dark:text-rose-100'
        : 'border-amber-300 bg-amber-50/85 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-100';

  return (
    <div
      data-printer-diagnostics-card
      className={`rounded-xl border ${compact ? 'p-2.5' : 'p-3'} text-[11px] leading-relaxed ${containerTone}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {!activeDiag ? (
            <Activity className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
          ) : isHealthy ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <AlertTriangle
              className={`h-4 w-4 shrink-0 ${
                hasBlockingError
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            />
          )}
          <div className="min-w-0">
            <div className="font-bold truncate">
              {!activeDiag
                ? isFa
                  ? 'بررسی فعال بودن و سلامت پرینتر'
                  : 'Printer Readiness & Diagnostics'
                : isFa
                  ? activeDiag.summaryFa
                  : activeDiag.summaryEn}
            </div>
            {activeDiag && (
              <div className="text-[10px] opacity-80 tabular-nums">
                {isFa
                  ? `وضعیت: ${activeDiag.status} • صف چاپ: ${activeDiag.jobsInQueue} • Spooler: ${
                      activeDiag.spoolerRunning ? 'فعال' : 'متوقف'
                    }${
                      activeDiag.networkReachable !== null &&
                      activeDiag.networkReachable !== undefined
                        ? ` • شبکه: ${activeDiag.networkReachable ? 'متصل' : 'قطع'}`
                        : ''
                    }${
                      activeDiag.checkDurationMs !== undefined
                        ? ` (${activeDiag.checkDurationMs}ms)`
                        : ''
                    }`
                  : `Status: ${activeDiag.status} • Queue: ${activeDiag.jobsInQueue} • Spooler: ${
                      activeDiag.spoolerRunning ? 'Running' : 'Stopped'
                    }${
                      activeDiag.networkReachable !== null &&
                      activeDiag.networkReachable !== undefined
                        ? ` • Network: ${activeDiag.networkReachable ? 'Reachable' : 'Unreachable'}`
                        : ''
                    }${
                      activeDiag.checkDurationMs !== undefined
                        ? ` (${activeDiag.checkDurationMs}ms)`
                        : ''
                    }`}
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          data-printer-diagnose-btn
          disabled={isDiagnosing}
          onClick={() => void diagnosePrinter(printerName)}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[10.5px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap cursor-pointer"
        >
          <RefreshCw className={`h-3 w-3 ${isDiagnosing ? 'animate-spin' : ''}`} />
          <span>
            {isDiagnosing
              ? isFa
                ? 'در حال بررسی...'
                : 'Checking...'
              : isFa
                ? 'بررسی و عیب‌یابی'
                : 'Diagnose'}
          </span>
        </button>
      </div>

      {activeDiag && activeDiag.issues.length > 0 && (
        <div className="mt-2 space-y-1.5 border-t border-current/15 pt-2">
          {activeDiag.issues.map((issue) => (
            <div
              key={issue.code}
              data-printer-issue={issue.code}
              className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-current/15 bg-white/75 px-2.5 py-1.5 dark:bg-slate-950/55"
            >
              <div className="min-w-0 flex-1">
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  {isFa ? issue.titleFa : issue.titleEn}
                </div>
                <div className="text-[10.5px] text-slate-600 dark:text-slate-300">
                  {isFa ? issue.detailFa : issue.detailEn}
                </div>
              </div>
              {issue.fixAction && (
                <button
                  type="button"
                  data-printer-fix-action={issue.fixAction}
                  disabled={isDiagnosing}
                  onClick={() => void diagnosePrinter(printerName, issue.fixAction)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
                >
                  <Wrench className="h-3 w-3" />
                  <span>
                    {isFa
                      ? issue.fixLabelFa || 'رفع خودکار'
                      : issue.fixLabelEn || 'Auto Fix'}
                  </span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

