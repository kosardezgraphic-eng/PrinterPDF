import { useState } from 'react';
import { ArrowLeftRight, Lock, RotateCcw, Unlock } from 'lucide-react';

export interface CropAspectPreset {
  id: string;
  labelFa: string;
  labelEn: string;
  width: number;
  height: number;
  titleFa: string;
  titleEn: string;
}

export const CROP_ASPECT_PRESETS: CropAspectPreset[] = [
  {
    id: 'a4-portrait',
    labelFa: 'A4 عمودی',
    labelEn: 'A4 P',
    width: 210,
    height: 297,
    titleFa: 'نسبت برگه A4 عمودی (210×297 میلی‌متر)',
    titleEn: 'A4 portrait (210×297 mm)',
  },
  {
    id: 'a4-landscape',
    labelFa: 'A4 افقی',
    labelEn: 'A4 L',
    width: 297,
    height: 210,
    titleFa: 'نسبت برگه A4 افقی (297×210 میلی‌متر)',
    titleEn: 'A4 landscape (297×210 mm)',
  },
  {
    id: '1:1',
    labelFa: '1:1',
    labelEn: '1:1',
    width: 1,
    height: 1,
    titleFa: 'مربع (1:1)',
    titleEn: 'Square (1:1)',
  },
  {
    id: '3:4',
    labelFa: '3:4',
    labelEn: '3:4',
    width: 3,
    height: 4,
    titleFa: 'عمودی کلاسیک (3:4)',
    titleEn: 'Portrait (3:4)',
  },
  {
    id: '4:3',
    labelFa: '4:3',
    labelEn: '4:3',
    width: 4,
    height: 3,
    titleFa: 'افقی کلاسیک (4:3)',
    titleEn: 'Landscape (4:3)',
  },
  {
    id: '2:3',
    labelFa: '2:3',
    labelEn: '2:3',
    width: 2,
    height: 3,
    titleFa: 'عکس عمودی (2:3)',
    titleEn: 'Photo portrait (2:3)',
  },
  {
    id: '3:2',
    labelFa: '3:2',
    labelEn: '3:2',
    width: 3,
    height: 2,
    titleFa: 'عکس افقی (3:2)',
    titleEn: 'Photo landscape (3:2)',
  },
  {
    id: '16:9',
    labelFa: '16:9',
    labelEn: '16:9',
    width: 16,
    height: 9,
    titleFa: 'عریض افقی (16:9)',
    titleEn: 'Widescreen (16:9)',
  },
  {
    id: '9:16',
    labelFa: '9:16',
    labelEn: '9:16',
    width: 9,
    height: 16,
    titleFa: 'عمودی استوری/موبایل (9:16)',
    titleEn: 'Vertical / Story (9:16)',
  },
  {
    id: 'card-landscape',
    labelFa: 'کارت افقی',
    labelEn: 'Card L',
    width: 85,
    height: 55,
    titleFa: 'کارت ویزیت/شناسایی افقی (85×55 میلی‌متر)',
    titleEn: 'ID / Business card landscape (85×55 mm)',
  },
  {
    id: 'card-portrait',
    labelFa: 'کارت عمودی',
    labelEn: 'Card P',
    width: 55,
    height: 85,
    titleFa: 'کارت ویزیت/شناسایی عمودی (55×85 میلی‌متر)',
    titleEn: 'ID / Business card portrait (55×85 mm)',
  },
];

/** Applies a centered crop, locks subsequent crop drags to that ratio, and adjusts crop rotation angle. */
export function AspectCropControls({
  language,
  disabled,
  lockedRatio = null,
  onLockChange,
  angleDeg = 0,
  onAngleChange,
  onApply,
}: {
  language: string;
  disabled: boolean;
  lockedRatio?: number | null;
  onLockChange?: (ratio: number | null) => void;
  angleDeg?: number;
  onAngleChange?: (angleDeg: number) => void;
  onApply: (ratio: number) => boolean;
}) {
  const [width, setWidth] = useState('1');
  const [height, setHeight] = useState('1');
  const [error, setError] = useState(false);
  const fa = language === 'fa';
  const w = Number(width);
  const h = Number(height);
  const valid =
    width.trim() !== '' &&
    height.trim() !== '' &&
    Number.isFinite(w) &&
    Number.isFinite(h) &&
    w > 0 &&
    h > 0;
  const isLocked = lockedRatio !== null && Number.isFinite(lockedRatio) && lockedRatio > 0;

  const applyPreset = (preset: CropAspectPreset) => {
    const ratio = preset.width / preset.height;
    setWidth(String(preset.width));
    setHeight(String(preset.height));
    const ok = onApply(ratio);
    setError(!ok);
    if (ok) {
      onLockChange?.(ratio);
    }
  };

  const matchedPreset = isLocked
    ? CROP_ASPECT_PRESETS.find(
        (preset) => Math.abs(lockedRatio! - preset.width / preset.height) < 0.002,
      )
    : undefined;
  const selectValue = !isLocked ? 'free' : (matchedPreset?.id ?? 'custom');

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-slate-700 dark:text-slate-200" data-aspect-crop>
      <label className="flex items-center gap-1">
        <span className="text-[11px] font-medium whitespace-nowrap">
          {fa ? 'نسبت ابعاد:' : 'Aspect ratio:'}
        </span>
        <select
          data-aspect-crop-presets
          aria-label={fa ? 'نسبت‌های آماده برش' : 'Crop aspect ratio presets'}
          disabled={disabled}
          value={selectValue}
          onChange={(e) => {
            const nextId = e.target.value;
            if (nextId === 'free') {
              onLockChange?.(null);
              setError(false);
              return;
            }
            const preset = CROP_ASPECT_PRESETS.find((item) => item.id === nextId);
            if (preset) {
              applyPreset(preset);
            }
          }}
          className={`h-6 rounded border px-1.5 text-[11px] font-semibold transition-colors focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-40 cursor-pointer ${
            isLocked
              ? 'border-sky-500 bg-sky-50 text-sky-900 dark:border-sky-400 dark:bg-sky-950/60 dark:text-sky-100'
              : 'border-slate-300 bg-white text-slate-800 hover:border-sky-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
          }`}
        >
          <option value="free">{fa ? 'آزاد (بدون قفل)' : 'Free (unlocked)'}</option>
          {CROP_ASPECT_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {fa
                ? preset.labelFa.includes(':')
                  ? `\u2066${preset.labelFa}\u2069`
                  : preset.labelFa
                : preset.labelEn}
            </option>
          ))}
          {isLocked && !matchedPreset && (
            <option value="custom">
              {fa ? `سفارشی (\u2066${width}:${height}\u2069)` : `Custom (${width}:${height})`}
            </option>
          )}
        </select>
      </label>
      <span className="hidden h-4 w-px bg-slate-300 dark:bg-slate-700 sm:inline-block" aria-hidden="true" />
      <span
        title={
          fa
            ? 'نسبت عرض به ارتفاع صفحه منبع، پیش از چرخش؛ برش از مرکز'
            : 'Source width to height before rotation; centered crop'
        }
      >
        {fa ? 'نسبت برش (منبع):' : 'Crop ratio (source):'}
      </span>
      <input
        aria-label={fa ? 'عرض نسبت برش' : 'Crop ratio width'}
        type="number"
        min="0.01"
        step="any"
        value={width}
        onChange={(e) => {
          setWidth(e.target.value);
          setError(false);
        }}
        className="w-14 rounded border border-slate-300 bg-white px-1 py-0.5 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
      />
      <button
        type="button"
        data-aspect-swap
        disabled={disabled}
        title={fa ? 'جابجایی عرض و ارتفاع (عمودی / افقی)' : 'Swap width and height'}
        aria-label={fa ? 'جابجایی عرض و ارتفاع نسبت برش' : 'Swap crop ratio width and height'}
        onClick={() => {
          setWidth(height);
          setHeight(width);
          setError(false);
          const nextW = Number(height);
          const nextH = Number(width);
          if (Number.isFinite(nextW) && Number.isFinite(nextH) && nextW > 0 && nextH > 0) {
            if (isLocked) {
              const swappedRatio = nextW / nextH;
              if (onApply(swappedRatio)) {
                onLockChange?.(swappedRatio);
              } else {
                setError(true);
              }
            }
          }
        }}
        className="flex h-6 w-6 items-center justify-center rounded border border-slate-300 bg-white text-slate-600 hover:border-sky-400 hover:text-sky-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 cursor-pointer"
      >
        <ArrowLeftRight className="h-3 w-3" aria-hidden="true" />
      </button>
      <input
        aria-label={fa ? 'ارتفاع نسبت برش' : 'Crop ratio height'}
        type="number"
        min="0.01"
        step="any"
        value={height}
        onChange={(e) => {
          setHeight(e.target.value);
          setError(false);
        }}
        className="w-14 rounded border border-slate-300 bg-white px-1 py-0.5 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
      />
      <button
        type="button"
        data-aspect-lock-toggle
        aria-pressed={isLocked}
        disabled={disabled || (!isLocked && !valid)}
        title={
          isLocked
            ? fa
              ? 'باز کردن قفل نسبت ابعاد'
              : 'Unlock aspect ratio'
            : fa
              ? 'قفل کردن روی همین نسبت ابعاد'
              : 'Lock crop box to this aspect ratio'
        }
        aria-label={
          isLocked
            ? fa
              ? 'باز کردن قفل نسبت ابعاد برش'
              : 'Unlock crop aspect ratio'
            : fa
              ? 'قفل کردن نسبت ابعاد برش'
              : 'Lock crop aspect ratio'
        }
        onClick={() => {
          if (isLocked) {
            onLockChange?.(null);
          } else if (valid) {
            onLockChange?.(w / h);
          }
        }}
        className={`flex h-6 w-6 items-center justify-center rounded border transition-colors disabled:opacity-40 cursor-pointer ${
          isLocked
            ? 'border-sky-500 bg-sky-600 text-white dark:border-sky-400 dark:bg-sky-500'
            : 'border-slate-300 bg-white text-slate-600 hover:border-sky-400 hover:text-sky-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
        }`}
      >
        {isLocked ? (
          <Lock className="h-3 w-3" aria-hidden="true" />
        ) : (
          <Unlock className="h-3 w-3" aria-hidden="true" />
        )}
      </button>
      <button
        type="button"
        disabled={disabled || !valid}
        onClick={() => {
          const ratio = w / h;
          const ok = onApply(ratio);
          setError(!ok);
          if (ok) {
            onLockChange?.(ratio);
          }
        }}
        className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-slate-800 hover:bg-slate-200 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600 cursor-pointer"
      >
        {fa ? 'اعمال برش مرکزی' : 'Apply centered crop'}
      </button>
      {onAngleChange && (
        <>
          <span className="hidden h-4 w-px bg-slate-300 dark:bg-slate-700 sm:inline-block" aria-hidden="true" />
          <div className="flex items-center gap-1.5" data-crop-angle-controls>
            <span className="text-[11px] font-medium whitespace-nowrap">
              {fa ? 'زاویه:' : 'Angle:'}
            </span>
            <input
              type="range"
              dir="ltr"
              data-crop-angle-slider
              aria-label={fa ? 'تنظیم زاویه برش' : 'Crop rotation angle slider'}
              min={-45}
              max={45}
              step={0.1}
              disabled={disabled}
              value={Math.max(-45, Math.min(45, angleDeg))}
              onChange={(e) => onAngleChange(Number(e.target.value))}
              className="h-1.5 w-24 cursor-pointer accent-amber-500 disabled:opacity-40"
            />
            <div className="flex items-center gap-0.5" dir="ltr">
              <input
                type="number"
                data-crop-angle-input
                aria-label={fa ? 'مقدار زاویه برش به درجه' : 'Crop rotation angle in degrees'}
                min={-180}
                max={180}
                step={0.1}
                disabled={disabled}
                value={Number.isFinite(angleDeg) ? Math.round(angleDeg * 100) / 100 : 0}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '' || raw === '-') {
                    onAngleChange(0);
                    return;
                  }
                  const parsed = Number(raw);
                  if (Number.isFinite(parsed)) {
                    onAngleChange(Math.max(-180, Math.min(180, parsed)));
                  }
                }}
                className="h-6 w-14 rounded border border-slate-300 bg-white px-1 text-center text-[11px] font-semibold tabular-nums text-slate-900 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">°</span>
            </div>
            {Math.abs(angleDeg) >= 0.01 && (
              <button
                type="button"
                data-crop-angle-reset
                disabled={disabled}
                title={fa ? 'بازنشانی زاویه به صفر' : 'Reset angle to 0°'}
                aria-label={fa ? 'بازنشانی زاویه برش' : 'Reset crop angle'}
                onClick={() => onAngleChange(0)}
                className="flex h-6 items-center gap-0.5 rounded border border-slate-300 bg-white px-1.5 text-[10.5px] font-semibold text-slate-700 hover:border-amber-400 hover:bg-amber-50 hover:text-amber-800 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span dir="ltr">0°</span>
              </button>
            )}
          </div>
        </>
      )}
      {error && (
        <span role="alert" className="text-amber-600 dark:text-amber-300">
          {fa ? 'این نسبت برای محدودهٔ برش فعلی ممکن نیست.' : 'Ratio cannot fit within the current crop.'}
        </span>
      )}
    </div>
  );
}
