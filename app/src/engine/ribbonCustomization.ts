export type RibbonCategoryId = 'file' | 'layout' | 'tools' | 'view';

export type RibbonMenuId = 'quick' | RibbonCategoryId;

export type RibbonItemGroup = 'file' | 'layout' | 'tools' | 'view' | 'adjustments';

export type RibbonItemId =
  | 'reset'
  | 'profiles'
  | 'add-files'
  | 'paste-clipboard'
  | 'blank-page'
  | 'duplicate-page'
  | 'delete-page'
  | 'close-all'
  | 'open-project'
  | 'save-project'
  | 'save-as'
  | 'save-as-images'
  | 'save-as-pdf'
  | 'view-pdf'
  | 'pdf'
  | 'batch'
  | 'send-to-lithography'
  | 'pdf-image-handling'
  | 'pdf-compression'
  | 'custom-layout'
  | 'auto-pack'
  | 'margins'
  | 'margin-canvas'
  | 'page-setup'
  | 'booklet'
  | 'poster'
  | 'mirror-print'
  | 'select-move'
  | 'crop'
  | 'perspective-crop'
  | 'effects'
  | 'text'
  | 'page-number'
  | 'shapes'
  | 'image'
  | 'watermark'
  | 'eraser'
  | 'measure'
  | 'view'
  | 'fit-page'
  | 'loupe'
  | 'light-table'
  | 'snap'
  | 'smart-guides'
  | 'rulers'
  | 'grid-snap'
  | 'preflight'
  | 'printers'
  | 'diagnostics'
  | 'grayscale'
  | 'black-text'
  | 'bw-threshold'
  | 'brightness'
  | 'contrast'
  | 'gamma';

export interface RibbonItemDefinition {
  id: RibbonItemId;
  group: RibbonItemGroup;
  defaultMenu: RibbonMenuId;
  labelEn: string;
  labelFa: string;
}

export interface RibbonMenuConfig {
  version: 1;
  categoryOrder: RibbonCategoryId[];
  menus: Record<RibbonMenuId, RibbonItemId[]>;
}

export const RIBBON_MENU_STORAGE_KEY = 'printstudio:ribbon-menu-config';

export const DEFAULT_RIBBON_CATEGORY_ORDER: RibbonCategoryId[] = [
  'file',
  'layout',
  'tools',
  'view',
];

export const ALL_RIBBON_MENU_IDS: RibbonMenuId[] = [
  'quick',
  'file',
  'layout',
  'tools',
  'view',
];

export const RIBBON_ITEM_CATALOG: RibbonItemDefinition[] = [
  // File items
  { id: 'reset', group: 'file', defaultMenu: 'file', labelEn: 'Reset', labelFa: 'بازنشانی' },
  { id: 'profiles', group: 'file', defaultMenu: 'file', labelEn: 'Profiles', labelFa: 'پروفایل شیت' },
  { id: 'add-files', group: 'file', defaultMenu: 'file', labelEn: 'Add Files', labelFa: 'افزودن فایل' },
  { id: 'paste-clipboard', group: 'file', defaultMenu: 'file', labelEn: 'Paste', labelFa: 'چسباندن' },
  { id: 'blank-page', group: 'file', defaultMenu: 'file', labelEn: 'BlankPage', labelFa: 'صفحه سفید' },
  { id: 'duplicate-page', group: 'file', defaultMenu: 'file', labelEn: 'Duplicate Page', labelFa: 'تکثیر صفحه' },
  { id: 'delete-page', group: 'file', defaultMenu: 'file', labelEn: 'Delete', labelFa: 'حذف' },
  { id: 'close-all', group: 'file', defaultMenu: 'file', labelEn: 'CloseAll', labelFa: 'بستن همه' },
  { id: 'open-project', group: 'file', defaultMenu: 'file', labelEn: 'Open .prsp', labelFa: 'باز کردن پروژه' },
  { id: 'save-project', group: 'file', defaultMenu: 'file', labelEn: 'Save .prsp', labelFa: 'ذخیره پروژه' },
  { id: 'save-as', group: 'file', defaultMenu: 'file', labelEn: 'Save As...', labelFa: 'ذخیره با نام...' },
  { id: 'save-as-images', group: 'file', defaultMenu: 'file', labelEn: 'Save Images', labelFa: 'خروجی تصویر' },
  { id: 'save-as-pdf', group: 'file', defaultMenu: 'file', labelEn: 'Save As PDF', labelFa: 'ذخیره PDF' },
  { id: 'view-pdf', group: 'file', defaultMenu: 'file', labelEn: 'View PDF', labelFa: 'مشاهده PDF' },
  { id: 'pdf', group: 'file', defaultMenu: 'file', labelEn: 'PDF Tools', labelFa: 'ابزار PDF' },
  { id: 'batch', group: 'file', defaultMenu: 'file', labelEn: 'Batch', labelFa: 'چاپ دسته‌ای' },
  { id: 'send-to-lithography', group: 'file', defaultMenu: 'file', labelEn: 'To Litho', labelFa: 'ارسال به لیتوگرافی' },
  { id: 'pdf-image-handling', group: 'file', defaultMenu: 'file', labelEn: 'PDF Image Quality', labelFa: 'کیفیت تصاویر PDF' },
  { id: 'pdf-compression', group: 'file', defaultMenu: 'file', labelEn: 'PDF Compression', labelFa: 'فشرده‌سازی PDF' },

  // Layout items
  { id: 'custom-layout', group: 'layout', defaultMenu: 'layout', labelEn: 'CustomLayout', labelFa: 'چیدمان صفحه‌بندی' },
  { id: 'auto-pack', group: 'layout', defaultMenu: 'layout', labelEn: 'Auto-Pack', labelFa: 'چیدمان ابعاد' },
  { id: 'margins', group: 'layout', defaultMenu: 'layout', labelEn: 'Margins', labelFa: 'حاشیه‌ها' },
  { id: 'margin-canvas', group: 'layout', defaultMenu: 'layout', labelEn: 'Margin', labelFa: 'حاشیه روی برگه' },
  { id: 'page-setup', group: 'layout', defaultMenu: 'layout', labelEn: 'Page Setup', labelFa: 'تنظیمات صفحه' },
  { id: 'booklet', group: 'layout', defaultMenu: 'layout', labelEn: 'Booklet', labelFa: 'کتابچه' },
  { id: 'poster', group: 'layout', defaultMenu: 'layout', labelEn: 'Poster', labelFa: 'پوستر' },
  { id: 'mirror-print', group: 'layout', defaultMenu: 'layout', labelEn: 'Mirror', labelFa: 'آینه‌ای' },

  // Tools items
  { id: 'select-move', group: 'tools', defaultMenu: 'tools', labelEn: 'Select & Move', labelFa: 'انتخاب و جابه‌جایی' },
  { id: 'crop', group: 'tools', defaultMenu: 'tools', labelEn: 'Crop', labelFa: 'برش' },
  { id: 'perspective-crop', group: 'tools', defaultMenu: 'tools', labelEn: 'Perspective', labelFa: 'رفع کجی' },
  { id: 'effects', group: 'tools', defaultMenu: 'tools', labelEn: 'Effects', labelFa: 'افکت‌ها' },
  { id: 'text', group: 'tools', defaultMenu: 'tools', labelEn: 'Text', labelFa: 'متن' },
  { id: 'page-number', group: 'tools', defaultMenu: 'tools', labelEn: 'Page Number', labelFa: 'شماره صفحه' },
  { id: 'shapes', group: 'tools', defaultMenu: 'tools', labelEn: 'Shapes', labelFa: 'اشکال' },
  { id: 'image', group: 'tools', defaultMenu: 'tools', labelEn: 'Image', labelFa: 'تصویر' },
  { id: 'watermark', group: 'tools', defaultMenu: 'tools', labelEn: 'Watermark', labelFa: 'واترمارک' },
  { id: 'eraser', group: 'tools', defaultMenu: 'tools', labelEn: 'Eraser', labelFa: 'پاک‌کن' },
  { id: 'measure', group: 'tools', defaultMenu: 'tools', labelEn: 'Measure', labelFa: 'خط‌کش اندازه‌گیری' },

  // View items
  { id: 'view', group: 'view', defaultMenu: 'view', labelEn: 'View', labelFa: 'حالت نمایش' },
  { id: 'fit-page', group: 'view', defaultMenu: 'view', labelEn: 'Fit Page', labelFa: 'جاگیری کامل' },
  { id: 'loupe', group: 'view', defaultMenu: 'view', labelEn: 'Loupe', labelFa: 'ذره‌بین' },
  { id: 'light-table', group: 'view', defaultMenu: 'view', labelEn: 'Light Table', labelFa: 'میز نور' },
  { id: 'snap', group: 'view', defaultMenu: 'view', labelEn: 'Snap', labelFa: 'آهن‌ربا' },
  { id: 'smart-guides', group: 'view', defaultMenu: 'view', labelEn: 'Smart Guides', labelFa: 'راهنمای بنفش' },
  { id: 'rulers', group: 'view', defaultMenu: 'view', labelEn: 'Rulers', labelFa: 'خط‌کش' },
  { id: 'grid-snap', group: 'view', defaultMenu: 'view', labelEn: 'Grid Snap', labelFa: 'شبکه' },
  { id: 'preflight', group: 'view', defaultMenu: 'view', labelEn: 'Preflight', labelFa: 'پیش‌بررسی' },
  { id: 'printers', group: 'view', defaultMenu: 'view', labelEn: 'Printers', labelFa: 'پرینترها' },
  { id: 'diagnostics', group: 'view', defaultMenu: 'view', labelEn: 'Diagnostics', labelFa: 'تشخیص خطاها' },

  // Quick Adjustments
  { id: 'grayscale', group: 'adjustments', defaultMenu: 'quick', labelEn: 'Grayscale', labelFa: 'سیاه‌وسفید' },
  { id: 'black-text', group: 'adjustments', defaultMenu: 'quick', labelEn: 'Black Text', labelFa: 'متن مشکی' },
  { id: 'bw-threshold', group: 'adjustments', defaultMenu: 'quick', labelEn: 'B&W Threshold', labelFa: 'آستانه B&W' },
  { id: 'brightness', group: 'adjustments', defaultMenu: 'quick', labelEn: 'Brightness', labelFa: 'روشنایی' },
  { id: 'contrast', group: 'adjustments', defaultMenu: 'quick', labelEn: 'Contrast', labelFa: 'کنتراست' },
  { id: 'gamma', group: 'adjustments', defaultMenu: 'quick', labelEn: 'Gamma', labelFa: 'گاما' },
];

const CATALOG_MAP = new Map<RibbonItemId, RibbonItemDefinition>(
  RIBBON_ITEM_CATALOG.map((item) => [item.id, item])
);

export function getRibbonItemDefinition(id: RibbonItemId): RibbonItemDefinition | undefined {
  return CATALOG_MAP.get(id);
}

export function isValidRibbonItemId(id: unknown): id is RibbonItemId {
  return typeof id === 'string' && CATALOG_MAP.has(id as RibbonItemId);
}

export const DEFAULT_RIBBON_MENUS: Record<RibbonMenuId, RibbonItemId[]> = {
  quick: [
    'reset',
    'select-move',
    'crop',
    'perspective-crop',
    'effects',
    'custom-layout',
    'margins',
    'grayscale',
    'black-text',
    'bw-threshold',
    'brightness',
    'contrast',
    'gamma',
  ],
  file: [
    'reset',
    'profiles',
    'add-files',
    'paste-clipboard',
    'blank-page',
    'duplicate-page',
    'delete-page',
    'close-all',
    'open-project',
    'save-project',
    'save-as',
    'save-as-images',
    'save-as-pdf',
    'view-pdf',
    'pdf-image-handling',
    'pdf-compression',
    'pdf',
    'batch',
    'send-to-lithography',
  ],
  layout: [
    'custom-layout',
    'auto-pack',
    'margins',
    'margin-canvas',
    'page-setup',
    'booklet',
    'poster',
    'mirror-print',
  ],
  tools: [
    'select-move',
    'crop',
    'perspective-crop',
    'effects',
    'text',
    'page-number',
    'shapes',
    'image',
    'watermark',
    'eraser',
    'measure',
  ],
  view: [
    'view',
    'fit-page',
    'loupe',
    'light-table',
    'snap',
    'smart-guides',
    'rulers',
    'grid-snap',
    'preflight',
    'printers',
    'diagnostics',
  ],
};

export function createDefaultRibbonMenuConfig(): RibbonMenuConfig {
  return {
    version: 1,
    categoryOrder: [...DEFAULT_RIBBON_CATEGORY_ORDER],
    menus: {
      quick: [...DEFAULT_RIBBON_MENUS.quick],
      file: [...DEFAULT_RIBBON_MENUS.file],
      layout: [...DEFAULT_RIBBON_MENUS.layout],
      tools: [...DEFAULT_RIBBON_MENUS.tools],
      view: [...DEFAULT_RIBBON_MENUS.view],
    },
  };
}

function dedupeItems(raw: unknown): RibbonItemId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<RibbonItemId>();
  const result: RibbonItemId[] = [];
  for (const entry of raw) {
    if (isValidRibbonItemId(entry) && !seen.has(entry)) {
      seen.add(entry);
      result.push(entry);
    }
  }
  return result;
}

export function normalizeRibbonMenuConfig(raw: unknown): RibbonMenuConfig {
  const defaults = createDefaultRibbonMenuConfig();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }
  const obj = raw as {
    categoryOrder?: unknown;
    menus?: Partial<Record<RibbonMenuId, unknown>>;
  };

  // Preserve category order while ensuring all 4 categories exist exactly once
  const validCategories = new Set<RibbonCategoryId>(DEFAULT_RIBBON_CATEGORY_ORDER);
  const categoryOrder: RibbonCategoryId[] = [];
  if (Array.isArray(obj.categoryOrder)) {
    for (const c of obj.categoryOrder) {
      if (
        typeof c === 'string' &&
        validCategories.has(c as RibbonCategoryId) &&
        !categoryOrder.includes(c as RibbonCategoryId)
      ) {
        categoryOrder.push(c as RibbonCategoryId);
      }
    }
  }
  for (const c of DEFAULT_RIBBON_CATEGORY_ORDER) {
    if (!categoryOrder.includes(c)) {
      categoryOrder.push(c);
    }
  }

  const normalizeFilePdfGroup = (items: RibbonItemId[]): RibbonItemId[] => {
    const viewPdfIdx = items.indexOf('view-pdf');
    const imgIdx = items.indexOf('pdf-image-handling');
    const compIdx = items.indexOf('pdf-compression');
    const lithoIdx = items.indexOf('send-to-lithography');
    // Upgrade legacy default ordering where pdf-image-handling & pdf-compression trailed after send-to-lithography
    if (
      viewPdfIdx >= 0 &&
      lithoIdx > viewPdfIdx &&
      imgIdx === items.length - 2 &&
      compIdx === items.length - 1
    ) {
      const stripped: RibbonItemId[] = items.filter(
        (id) => id !== 'pdf-image-handling' && id !== 'pdf-compression'
      );
      const nextAnchor = stripped.indexOf('view-pdf');
      stripped.splice(nextAnchor + 1, 0, 'pdf-image-handling', 'pdf-compression');
      return stripped;
    }
    return items;
  };

  const rawMenus = obj.menus && typeof obj.menus === 'object' ? obj.menus : {};
  const menus: Record<RibbonMenuId, RibbonItemId[]> = {
    quick: Array.isArray(rawMenus.quick) ? dedupeItems(rawMenus.quick) : [...defaults.menus.quick],
    file: Array.isArray(rawMenus.file)
      ? normalizeFilePdfGroup(dedupeItems(rawMenus.file))
      : [...defaults.menus.file],
    layout: Array.isArray(rawMenus.layout) ? dedupeItems(rawMenus.layout) : [...defaults.menus.layout],
    tools: Array.isArray(rawMenus.tools) ? dedupeItems(rawMenus.tools) : [...defaults.menus.tools],
    view: Array.isArray(rawMenus.view) ? dedupeItems(rawMenus.view) : [...defaults.menus.view],
  };

  return {
    version: 1,
    categoryOrder,
    menus,
  };
}

export function loadStoredRibbonMenuConfig(): RibbonMenuConfig {
  try {
    if (typeof localStorage === 'undefined') {
      return createDefaultRibbonMenuConfig();
    }
    const raw = localStorage.getItem(RIBBON_MENU_STORAGE_KEY);
    if (!raw) return createDefaultRibbonMenuConfig();
    return normalizeRibbonMenuConfig(JSON.parse(raw));
  } catch {
    return createDefaultRibbonMenuConfig();
  }
}

export function saveStoredRibbonMenuConfig(config: RibbonMenuConfig): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RIBBON_MENU_STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // ignore storage write failures
  }
}

export function addRibbonItemToMenu(
  config: RibbonMenuConfig,
  menuId: RibbonMenuId,
  itemId: RibbonItemId,
  targetIndex?: number
): RibbonMenuConfig {
  if (!isValidRibbonItemId(itemId)) return config;
  const current = config.menus[menuId] ?? [];
  if (current.includes(itemId)) {
    if (typeof targetIndex !== 'number') return config;
    const fromIdx = current.indexOf(itemId);
    return reorderRibbonItem(config, menuId, fromIdx, targetIndex);
  }
  const nextList = [...current];
  const insertAt =
    typeof targetIndex === 'number'
      ? Math.max(0, Math.min(nextList.length, targetIndex))
      : nextList.length;
  nextList.splice(insertAt, 0, itemId);
  return {
    ...config,
    menus: {
      ...config.menus,
      [menuId]: nextList,
    },
  };
}

export function removeRibbonItemFromMenu(
  config: RibbonMenuConfig,
  menuId: RibbonMenuId,
  itemId: RibbonItemId
): RibbonMenuConfig {
  const current = config.menus[menuId] ?? [];
  if (!current.includes(itemId)) return config;
  return {
    ...config,
    menus: {
      ...config.menus,
      [menuId]: current.filter((id) => id !== itemId),
    },
  };
}

export function reorderRibbonItem(
  config: RibbonMenuConfig,
  menuId: RibbonMenuId,
  fromIndex: number,
  toIndex: number
): RibbonMenuConfig {
  const current = config.menus[menuId] ?? [];
  if (
    fromIndex < 0 ||
    fromIndex >= current.length ||
    toIndex < 0 ||
    toIndex >= current.length ||
    fromIndex === toIndex
  ) {
    return config;
  }
  const nextList = [...current];
  const [moved] = nextList.splice(fromIndex, 1);
  nextList.splice(toIndex, 0, moved);
  return {
    ...config,
    menus: {
      ...config.menus,
      [menuId]: nextList,
    },
  };
}

export function moveRibbonItem(
  config: RibbonMenuConfig,
  menuId: RibbonMenuId,
  itemId: RibbonItemId,
  delta: -1 | 1
): RibbonMenuConfig {
  const current = config.menus[menuId] ?? [];
  const idx = current.indexOf(itemId);
  if (idx === -1) return config;
  return reorderRibbonItem(config, menuId, idx, idx + delta);
}

export function transferRibbonItemBetweenMenus(
  config: RibbonMenuConfig,
  fromMenu: RibbonMenuId,
  toMenu: RibbonMenuId,
  itemId: RibbonItemId,
  targetIndex?: number
): RibbonMenuConfig {
  if (!isValidRibbonItemId(itemId)) return config;
  if (fromMenu === toMenu) {
    if (typeof targetIndex !== 'number') return config;
    const fromIdx = (config.menus[fromMenu] ?? []).indexOf(itemId);
    if (fromIdx === -1) return config;
    return reorderRibbonItem(config, fromMenu, fromIdx, targetIndex);
  }
  const withoutSource = removeRibbonItemFromMenu(config, fromMenu, itemId);
  return addRibbonItemToMenu(withoutSource, toMenu, itemId, targetIndex);
}

export function reorderRibbonCategories(
  config: RibbonMenuConfig,
  fromIndex: number,
  toIndex: number
): RibbonMenuConfig {
  const order = config.categoryOrder;
  if (
    fromIndex < 0 ||
    fromIndex >= order.length ||
    toIndex < 0 ||
    toIndex >= order.length ||
    fromIndex === toIndex
  ) {
    return config;
  }
  const next = [...order];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return {
    ...config,
    categoryOrder: next,
  };
}

export function moveRibbonCategory(
  config: RibbonMenuConfig,
  categoryId: RibbonCategoryId,
  delta: -1 | 1
): RibbonMenuConfig {
  const idx = config.categoryOrder.indexOf(categoryId);
  if (idx === -1) return config;
  return reorderRibbonCategories(config, idx, idx + delta);
}

export function isItemActiveInAnyMenu(
  config: RibbonMenuConfig,
  itemId: RibbonItemId
): RibbonMenuId[] {
  return ALL_RIBBON_MENU_IDS.filter((menuId) => config.menus[menuId].includes(itemId));
}

export function getHiddenRibbonItems(config: RibbonMenuConfig): RibbonItemDefinition[] {
  const visible = new Set<RibbonItemId>();
  for (const menuId of ALL_RIBBON_MENU_IDS) {
    for (const id of config.menus[menuId]) {
      visible.add(id);
    }
  }
  return RIBBON_ITEM_CATALOG.filter((item) => !visible.has(item.id));
}

export function getAvailableItemsForMenu(
  config: RibbonMenuConfig,
  menuId: RibbonMenuId
): RibbonItemDefinition[] {
  const existing = new Set(config.menus[menuId] ?? []);
  return RIBBON_ITEM_CATALOG.filter((item) => !existing.has(item.id));
}

export function isRibbonConfigDefault(config: RibbonMenuConfig): boolean {
  const def = createDefaultRibbonMenuConfig();
  if (config.categoryOrder.join(',') !== def.categoryOrder.join(',')) return false;
  for (const menuId of ALL_RIBBON_MENU_IDS) {
    if (config.menus[menuId].join(',') !== def.menus[menuId].join(',')) {
      return false;
    }
  }
  return true;
}
