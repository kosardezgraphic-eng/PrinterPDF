import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Eye,
  FolderOpen,
  GripVertical,
  LayoutGrid,
  LayoutList,
  Move,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import {
  ALL_RIBBON_MENU_IDS,
  RIBBON_ITEM_CATALOG,
  getHiddenRibbonItems,
  getRibbonItemDefinition,
  isItemActiveInAnyMenu,
  isRibbonConfigDefault,
  type RibbonCategoryId,
  type RibbonItemGroup,
  type RibbonItemId,
  type RibbonMenuId,
} from '../engine/ribbonCustomization';
import { t } from '../i18n/translations';

export interface RibbonCustomizeModalProps {
  open: boolean;
  initialMenuId?: RibbonMenuId;
  onClose: () => void;
  onStartInlineEdit?: () => void;
}

type CatalogFilter = 'all' | 'hidden' | RibbonItemGroup;

const MENU_TAB_ICONS: Record<
  RibbonMenuId,
  React.ComponentType<{ className?: string }>
> = {
  file: FolderOpen,
  layout: LayoutGrid,
  tools: Wand2,
  view: Eye,
  quick: Zap,
};

export const RibbonCustomizeModal: React.FC<RibbonCustomizeModalProps> = ({
  open,
  initialMenuId = 'quick',
  onClose,
  onStartInlineEdit,
}) => {
  const {
    settings,
    ribbonMenuConfig,
    addRibbonMenuItem,
    removeRibbonMenuItem,
    moveRibbonMenuItem,
    reorderRibbonMenuItem,
    transferRibbonMenuItem,
    moveRibbonCategoryTab,
    reorderRibbonCategoryTabs,
    resetRibbonMenuConfig,
  } = useAppStore();

  const [selectedMenu, setSelectedMenu] = useState<RibbonMenuId>(initialMenuId);
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [catDragIndex, setCatDragIndex] = useState<number | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedMenu(initialMenuId);
    }
  }, [open, initialMenuId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const lang = settings.language;
  const isFa = lang === 'fa';
  const tr = t(lang);
  const topLabels = tr.shell.topRibbon;

  const menuLabel = (menuId: RibbonMenuId): string => {
    switch (menuId) {
      case 'quick':
        return isFa ? 'دسترسی سریع (Quick)' : 'Quick Strip';
      case 'file':
        return topLabels.catFile;
      case 'layout':
        return topLabels.catLayout;
      case 'tools':
        return topLabels.catTools;
      case 'view':
        return topLabels.catView;
    }
  };

  const categoryLabel = (catId: RibbonCategoryId): string => menuLabel(catId);

  const hiddenItems = useMemo(
    () => getHiddenRibbonItems(ribbonMenuConfig),
    [ribbonMenuConfig]
  );
  const hiddenIds = useMemo(() => new Set(hiddenItems.map((i) => i.id)), [hiddenItems]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return RIBBON_ITEM_CATALOG.filter((item) => {
      if (catalogFilter === 'hidden' && !hiddenIds.has(item.id)) return false;
      if (
        catalogFilter !== 'all' &&
        catalogFilter !== 'hidden' &&
        item.group !== catalogFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.labelEn.toLowerCase().includes(q) ||
        item.labelFa.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [catalogFilter, hiddenIds, searchQuery]);

  if (!open) return null;

  const activeItems = ribbonMenuConfig.menus[selectedMenu] ?? [];
  const activeSet = new Set(activeItems);
  const isDefault = isRibbonConfigDefault(ribbonMenuConfig);

  const filterTabs: Array<{ id: CatalogFilter; label: string }> = [
    { id: 'all', label: isFa ? 'همه ابزارها' : 'All' },
    {
      id: 'hidden',
      label: isFa ? `حذف‌شده (${hiddenItems.length})` : `Hidden (${hiddenItems.length})`,
    },
    { id: 'file', label: topLabels.catFile },
    { id: 'layout', label: topLabels.catLayout },
    { id: 'tools', label: topLabels.catTools },
    { id: 'view', label: topLabels.catView },
    { id: 'adjustments', label: isFa ? 'تنظیمات تصویر' : 'Adjustments' },
  ];

  return (
    <div
      data-ribbon-customize-modal
      onClick={onClose}
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs dark:bg-black/75"
    >
      <div
        dir={isFa ? 'rtl' : 'ltr'}
        role="dialog"
        aria-modal="true"
        aria-label={isFa ? 'شخصی‌سازی منوها و ریبون' : 'Customize Menus & Ribbon'}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <LayoutList className="h-5 w-5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold truncate">
                {isFa
                  ? 'شخصی‌سازی منوها (حذف، اضافه و جابجایی)'
                  : 'Customize Menus (Add, Remove & Reorder)'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {isFa
                  ? 'هر منو را انتخاب کنید، ابزارهای دلخواه را اضافه یا حذف کنید، ترتیب آن‌ها را تغییر دهید یا بین منوها جابجا نمایید.'
                  : 'Pick any menu to add or remove commands, reorder items by dragging or arrows, or transfer items across menus.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            data-customize-menus-close
            aria-label={isFa ? 'بستن' : 'Close'}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Category Tab Ordering Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
          <span className="font-bold text-slate-700 dark:text-slate-200">
            {isFa ? 'ترتیب تب‌های منو:' : 'Category Tab Order:'}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {ribbonMenuConfig.categoryOrder.map((catId, index) => {
              const CatIcon = MENU_TAB_ICONS[catId];
              return (
              <div
                key={catId}
                draggable
                data-customize-category-item={catId}
                onDragStart={() => setCatDragIndex(index)}
                onDragOver={(e) => {
                  e.preventDefault();
                }}
                onDrop={() => {
                  if (catDragIndex !== null && catDragIndex !== index) {
                    reorderRibbonCategoryTabs(catDragIndex, index);
                  }
                  setCatDragIndex(null);
                }}
                onDragEnd={() => setCatDragIndex(null)}
                className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold shadow-2xs dark:border-slate-700 dark:bg-slate-800 cursor-grab"
              >
                <GripVertical className="h-3 w-3 text-slate-400 shrink-0" aria-hidden="true" />
                <CatIcon className="h-3 w-3 text-slate-500 dark:text-slate-300 shrink-0" aria-hidden="true" />
                <span>{categoryLabel(catId)}</span>
                <button
                  type="button"
                  data-customize-cat-move-prev={catId}
                  disabled={index === 0}
                  onClick={() => moveRibbonCategoryTab(catId, -1)}
                  title={isFa ? 'انتقال به چپ / قبل' : 'Move earlier'}
                  className="rounded p-0.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer"
                >
                  {isFa ? <ArrowRight className="h-3 w-3" /> : <ArrowLeft className="h-3 w-3" />}
                </button>
                <button
                  type="button"
                  data-customize-cat-move-next={catId}
                  disabled={index === ribbonMenuConfig.categoryOrder.length - 1}
                  onClick={() => moveRibbonCategoryTab(catId, 1)}
                  title={isFa ? 'انتقال به راست / بعد' : 'Move later'}
                  className="rounded p-0.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer"
                >
                  {isFa ? <ArrowLeft className="h-3 w-3" /> : <ArrowRight className="h-3 w-3" />}
                </button>
              </div>
              );
            })}
          </div>
        </div>

        {/* Target Menu Selector Bar */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 px-5 py-2.5 dark:border-slate-800">
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 me-1">
            {isFa ? 'انتخاب منو برای ویرایش:' : 'Editing Menu:'}
          </span>
          {ALL_RIBBON_MENU_IDS.map((menuId) => {
            const active = selectedMenu === menuId;
            const count = ribbonMenuConfig.menus[menuId]?.length ?? 0;
            const MenuIcon = MENU_TAB_ICONS[menuId];
            return (
              <button
                key={menuId}
                type="button"
                data-customize-menu-tab={menuId}
                aria-pressed={active}
                onClick={() => setSelectedMenu(menuId)}
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-bold transition cursor-pointer ${
                  active
                    ? 'border-sky-500 bg-sky-600 text-white shadow-xs dark:bg-sky-500'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <MenuIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{menuLabel(menuId)}</span>
                <span
                  className={`rounded-full px-1.5 py-0 text-[10px] tabular-nums ${
                    active
                      ? 'bg-white/25 text-white'
                      : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Two-Pane Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden p-5 md:grid-cols-2">
          {/* Left Pane: All Available & Removed Items */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="border-b border-slate-200 p-3 dark:border-slate-800">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                  {isFa ? 'ابزارهای موجود و حذف‌شده' : 'Available & Hidden Commands'}
                </h3>
                <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                  {filteredCatalog.length}
                </span>
              </div>

              <div className="relative mb-2">
                <Search className="pointer-events-none absolute top-1/2 start-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  data-customize-search
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isFa ? 'جستجوی ابزار...' : 'Search commands...'}
                  className="h-8 w-full rounded-lg border border-slate-300 bg-white ps-8 pe-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {filterTabs.map((ft) => (
                  <button
                    key={ft.id}
                    type="button"
                    data-customize-filter={ft.id}
                    onClick={() => setCatalogFilter(ft.id)}
                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition cursor-pointer ${
                      catalogFilter === ft.id
                        ? 'bg-sky-600 text-white dark:bg-sky-500'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {ft.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
              {filteredCatalog.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  {isFa ? 'ابزاری با این فیلتر پیدا نشد.' : 'No commands match this filter.'}
                </div>
              ) : (
                filteredCatalog.map((item) => {
                  const alreadyInSelected = activeSet.has(item.id);
                  const placedMenus = isItemActiveInAnyMenu(ribbonMenuConfig, item.id);
                  const displayName = isFa ? item.labelFa : item.labelEn;
                  return (
                    <div
                      key={item.id}
                      data-customize-catalog-item={item.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-slate-800 dark:text-slate-100 truncate">
                          {displayName}
                        </div>
                        <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                          {placedMenus.length === 0 ? (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                              {isFa ? 'حذف‌شده (مخفی)' : 'Hidden'}
                            </span>
                          ) : (
                            <span>
                              {isFa ? 'در:' : 'In:'}{' '}
                              {placedMenus.map((m) => menuLabel(m)).join(' · ')}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        data-customize-add-item={item.id}
                        disabled={alreadyInSelected}
                        onClick={() => addRibbonMenuItem(selectedMenu, item.id)}
                        className={`flex h-7 shrink-0 items-center gap-1 rounded-md px-2.5 text-[11px] font-bold transition ${
                          alreadyInSelected
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 cursor-default'
                            : 'bg-sky-600 text-white hover:bg-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400 cursor-pointer'
                        }`}
                      >
                        {alreadyInSelected ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{isFa ? 'موجود' : 'Added'}</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{isFa ? 'افزودن' : 'Add'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane: Items Currently in Selected Menu */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 p-3 dark:border-slate-800">
              <div>
                <h3 className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                  {isFa
                    ? `چیدمان فعلی: ${menuLabel(selectedMenu)}`
                    : `Items in ${menuLabel(selectedMenu)}`}
                </h3>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  {isFa
                    ? 'با کشیدن و رها کردن، فلش‌ها یا لیست مقصد، ترتیب و جایگاه را تغییر دهید.'
                    : 'Drag rows, use arrows, move to another menu, or remove items.'}
                </p>
              </div>
              <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200 tabular-nums">
                {activeItems.length}
              </span>
            </div>

            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
              {activeItems.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  {isFa
                    ? 'این منو فعلاً خالی است. از ستون کناری ابزار اضافه کنید یا به پیش‌فرض برگردانید.'
                    : 'This menu is currently empty. Add commands from the left pane or reset to defaults.'}
                </div>
              ) : (
                activeItems.map((itemId, index) => {
                  const def = getRibbonItemDefinition(itemId);
                  const displayName = def
                    ? isFa
                      ? def.labelFa
                      : def.labelEn
                    : itemId;
                  return (
                    <div
                      key={itemId}
                      draggable
                      data-customize-active-item={itemId}
                      onDragStart={() => setDragIndex(index)}
                      onDragOver={(e) => {
                        e.preventDefault();
                      }}
                      onDrop={() => {
                        if (dragIndex !== null && dragIndex !== index) {
                          reorderRibbonMenuItem(selectedMenu, dragIndex, index);
                        }
                        setDragIndex(null);
                      }}
                      onDragEnd={() => setDragIndex(null)}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs shadow-2xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <GripVertical
                          className="h-4 w-4 text-slate-400 shrink-0 cursor-grab"
                          aria-hidden="true"
                        />
                        <span className="font-mono text-[10px] text-slate-400 w-4 text-center tabular-nums shrink-0">
                          {index + 1}
                        </span>
                        <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
                          {displayName}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          data-customize-move-up={itemId}
                          disabled={index === 0}
                          aria-label={isFa ? `انتقال ${displayName} به بالا` : `Move ${displayName} up`}
                          title={isFa ? 'جابجایی به بالا / قبل' : 'Move up'}
                          onClick={() => moveRibbonMenuItem(selectedMenu, itemId, -1)}
                          className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          data-customize-move-down={itemId}
                          disabled={index === activeItems.length - 1}
                          aria-label={isFa ? `انتقال ${displayName} به پایین` : `Move ${displayName} down`}
                          title={isFa ? 'جابجایی به پایین / بعد' : 'Move down'}
                          onClick={() => moveRibbonMenuItem(selectedMenu, itemId, 1)}
                          className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>

                        <select
                          data-customize-transfer={itemId}
                          aria-label={
                            isFa
                              ? `انتقال ${displayName} به منوی دیگر`
                              : `Move ${displayName} to another menu`
                          }
                          title={isFa ? 'انتقال به منوی دیگر' : 'Move to menu'}
                          value={selectedMenu}
                          onChange={(e) => {
                            const targetMenu = e.target.value as RibbonMenuId;
                            if (targetMenu !== selectedMenu) {
                              transferRibbonMenuItem(selectedMenu, targetMenu, itemId);
                            }
                          }}
                          className="h-7 max-w-[104px] rounded border border-slate-200 bg-slate-50 px-1.5 text-[10px] font-semibold text-slate-700 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
                        >
                          {ALL_RIBBON_MENU_IDS.map((m) => (
                            <option key={m} value={m}>
                              {m === selectedMenu
                                ? menuLabel(m)
                                : isFa
                                  ? `← ${menuLabel(m)}`
                                  : `→ ${menuLabel(m)}`}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          data-customize-remove-item={itemId}
                          aria-label={isFa ? `حذف ${displayName}` : `Remove ${displayName}`}
                          title={isFa ? 'حذف از این منو' : 'Remove from menu'}
                          onClick={() => removeRibbonMenuItem(selectedMenu, itemId)}
                          className="rounded border border-rose-200 bg-rose-50 p-1 text-rose-600 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-900/40 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-ribbon-customize-reset
              disabled={isDefault}
              onClick={() => resetRibbonMenuConfig()}
              className="flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-45 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-300 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isFa ? 'بازنشانی منوها به پیش‌فرض' : 'Reset Menus to Default'}</span>
            </button>

            {onStartInlineEdit && (
              <button
                type="button"
                data-customize-start-inline
                onClick={() => {
                  onClose();
                  onStartInlineEdit();
                }}
                className="flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-500/30 dark:bg-sky-950/30 dark:text-sky-300 cursor-pointer"
              >
                <Move className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {isFa ? 'ویرایش و کشیدن مستقیم روی ریبون' : 'Drag & Edit Directly on Ribbon'}
                </span>
              </button>
            )}
          </div>

          <button
            type="button"
            data-customize-menus-done
            onClick={onClose}
            className="rounded-xl bg-sky-600 px-5 py-1.5 text-xs font-bold text-white hover:bg-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400 cursor-pointer"
          >
            {isFa ? 'تایید و بستن' : 'Done'}
          </button>
        </div>
      </div>
    </div>
  );
};
