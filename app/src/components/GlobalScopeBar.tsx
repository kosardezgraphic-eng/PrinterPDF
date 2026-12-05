import React from 'react';
import { useAppStore, type PageEditScope } from '../store/useAppStore';
import { formatLocalizedNumber } from '../i18n/shamsi';

interface GlobalScopeBarProps {
  variant?: 'toolbar' | 'compact';
  className?: string;
}

export const GlobalScopeBar: React.FC<GlobalScopeBarProps> = ({
  variant = 'toolbar',
  className = '',
}) => {
  const {
    editScope,
    setEditScope,
    effects,
    layout,
    pages,
    settings,
  } = useAppStore();

  const lang = settings.language;
  const isFa = lang === 'fa';
  const isStepRepeat = layout.placementMode === 'step-and-repeat';
  const highlightedCount = pages.filter((p) => p.isHighlighted).length;
  const activeScope: PageEditScope = effects.scope === 'all' ? 'all' : editScope;

  const options: Array<{
    value: PageEditScope;
    label: string;
    title: string;
    badge?: string;
  }> = [
    {
      value: 'current',
      label: isStepRepeat
        ? (isFa ? 'این سلول' : 'This cell')
        : (isFa ? 'این تصویر' : 'This image'),
      title: isStepRepeat
        ? (isFa
            ? 'اعمال تغییرات فقط روی همین سلول (جداگانه در تکرار)'
            : 'Apply edits to this cell only (independent in repeat)')
        : (isFa
            ? 'اعمال تغییرات فقط روی همین تصویر'
            : 'Apply edits to the current image only'),
    },
    {
      value: 'selected',
      label: isFa ? 'انتخاب‌شده‌ها' : 'Selected',
      title: isFa
        ? 'اعمال تغییرات روی تصاویر انتخاب‌شده در سایدبار'
        : 'Apply edits to thumbnails selected in sidebar',
      badge:
        highlightedCount > 1
          ? formatLocalizedNumber(highlightedCount, lang)
          : undefined,
    },
    {
      value: 'all',
      label: isFa ? 'همه' : 'All',
      title: isFa
        ? 'اعمال یکپارچه روی تمام تصاویر و سلول‌ها'
        : 'Apply uniformly across all images and cells',
    },
  ];

  const isCompact = variant === 'compact';

  return (
    <div
      data-global-scope-bar
      data-active-scope={activeScope}
      className={`inline-flex items-center gap-1.5 ${className}`}
    >
      <span className="shrink-0 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300">
        {isFa ? 'اعمال روی:' : 'Apply to:'}
      </span>
      <div
        role="radiogroup"
        aria-label={isFa ? 'دامنه اعمال تغییرات' : 'Edit scope'}
        className={`inline-flex items-center rounded-lg border border-slate-200 bg-slate-100/90 p-0.5 dark:border-slate-700 dark:bg-slate-800/90 ${
          isCompact ? 'text-[10.5px]' : 'text-[11px]'
        }`}
      >
        {options.map((opt) => {
          const isActive = activeScope === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={isActive}
              data-scope-option={opt.value}
              title={opt.title}
              onClick={() => setEditScope(opt.value)}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                isActive
                  ? 'bg-sky-600 text-white shadow-xs dark:bg-sky-500'
                  : 'text-slate-700 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700/70 dark:hover:text-white'
              }`}
            >
              <span>{opt.label}</span>
              {opt.badge && (
                <span
                  className={`rounded-full px-1 text-[9.5px] leading-4 tabular-nums ${
                    isActive
                      ? 'bg-white/25 text-white'
                      : 'bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200'
                  }`}
                >
                  {opt.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
