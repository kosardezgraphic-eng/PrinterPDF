import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Boxes,
  Calculator,
  ChevronDown,
  Contrast,
  Crop,
  Eraser,
  FileDown,
  FolderOpen,
  FlipHorizontal2,
  Hash,
  ImageDown,
  ImagePlus,
  Info,
  Keyboard,
  Languages,
  LayoutGrid,
  Magnet,
  Maximize2,
  Moon,
  MousePointer2,
  Printer,
  Puzzle,
  Ruler,
  Save,
  Scaling,
  ScanSearch,
  Scissors,
  Search,
  Settings,
  SlidersHorizontal,
  Square,
  Stamp,
  Sun,
  SunDim,
  SunMedium,
  Type,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { useAppStore, type InspectorToolId } from '../store/useAppStore';

interface FeatureActionItem {
  id: string;
  labelFa: string;
  labelEn: string;
  categoryFa: string;
  categoryEn: string;
  keywords: string[];
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  run: () => void;
}

function normalizeSearch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\u064A\u0649]/g, 'ی')
    .replace(/\u0643/g, 'ک')
    .replace(/\u200c/g, ' ')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const PerspectiveIcon: React.FC<{ className?: string }> = ({ className = 'h-3.5 w-3.5' }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <polygon points="5,4 19,6 21,20 3,18" />
    <circle cx="5" cy="4" r="1.6" fill="currentColor" />
    <circle cx="19" cy="6" r="1.6" fill="currentColor" />
    <circle cx="21" cy="20" r="1.6" fill="currentColor" />
    <circle cx="3" cy="18" r="1.6" fill="currentColor" />
  </svg>
);

export const FeatureSearchBox: React.FC = () => {
  const { settings } = useAppStore();
  const isFa = settings.language === 'fa';
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const openStudioTool = (tool: InspectorToolId) => {
    const s = useAppStore.getState();
    if (s.appMode !== 'studio') s.setAppMode('studio');
    if (tool !== 'eraser' && s.eraseTool !== 'off') s.setEraseTool('off');
    if (tool !== 'crop' && (s.canvasTool === 'crop' || s.canvasTool === 'perspective-crop')) {
      s.setCanvasTool('move');
    }
    s.setActiveInspectorTool(tool);
  };

  const features = useMemo<FeatureActionItem[]>(
    () => [
      {
        id: 'print-dialog',
        labelFa: 'پنجره چاپ کامل',
        labelEn: 'Full Print Dialog',
        categoryFa: 'چاپ',
        categoryEn: 'Print',
        keywords: ['print', 'dialog', 'چاپ', 'پرینت', 'ارسال', 'پشت رو', 'دورو', 'duplex'],
        icon: Printer,
        iconColor: 'text-sky-600 dark:text-sky-400',
        run: () => useAppStore.getState().setModalState('print', true),
      },
      {
        id: 'quick-print',
        labelFa: 'چاپ سریع و مستقیم',
        labelEn: 'Quick Print',
        categoryFa: 'چاپ',
        categoryEn: 'Print',
        keywords: ['quick print', 'silent', 'چاپ سریع', 'فوری', 'مستقیم'],
        icon: Zap,
        iconColor: 'text-amber-500',
        run: () => {
          void useAppStore.getState().silentPrintNow();
        },
      },
      {
        id: 'printer-settings',
        labelFa: 'تنظیمات پرینتر و سازگاری',
        labelEn: 'Printer Settings',
        categoryFa: 'تنظیمات',
        categoryEn: 'Settings',
        keywords: ['printer', 'settings', 'hardware', 'sharp', 'gdi', 'پرینتر', 'تنظیمات پرینتر', 'سخت افزار', 'شارپ', 'درایور', 'لبه', 'دورو', 'سینی', 'tray'],
        icon: SlidersHorizontal,
        iconColor: 'text-sky-600 dark:text-sky-400',
        run: () => useAppStore.getState().openSettingsModal('printers'),
      },
      {
        id: 'crop',
        labelFa: 'برش و کراپ (زاویه و نسبت ابعاد)',
        labelEn: 'Crop, Ratio & Angle',
        categoryFa: 'ابزار',
        categoryEn: 'Tools',
        keywords: ['crop', 'trim', 'ratio', 'angle', 'rotate', 'کراپ', 'برش', 'زاویه', 'چرخش', 'نسبت ابعاد', 'a4'],
        icon: Crop,
        iconColor: 'text-amber-600 dark:text-amber-400',
        run: () => {
          openStudioTool('crop');
          useAppStore.getState().setCanvasTool('crop');
        },
      },
      {
        id: 'perspective-crop',
        labelFa: 'کراپ پرسپکتیو (رفع کجی عکس)',
        labelEn: 'Perspective Crop',
        categoryFa: 'ابزار',
        categoryEn: 'Tools',
        keywords: ['perspective', 'skew', 'warp', 'scan', 'پرسپکتیو', 'کراپ پرسپکتیو', 'کجی', 'اسکن', 'صاف کردن'],
        icon: PerspectiveIcon,
        iconColor: 'text-indigo-600 dark:text-indigo-400',
        run: () => {
          openStudioTool('crop');
          useAppStore.getState().setCanvasTool('perspective-crop');
        },
      },
      {
        id: 'effects',
        labelFa: 'نور، کنتراست و افکت‌ها',
        labelEn: 'Brightness, Contrast & Effects',
        categoryFa: 'افکت',
        categoryEn: 'Effects',
        keywords: ['brightness', 'contrast', 'gamma', 'grayscale', 'bw', 'effects', 'light', 'نور', 'روشنایی', 'کنتراست', 'گاما', 'افکت', 'سیاه سفید', 'سیاه و سفید', 'خاکستری', 'فیلتر'],
        icon: SunMedium,
        iconColor: 'text-amber-500',
        run: () => openStudioTool('effects'),
      },
      {
        id: 'contrast',
        labelFa: 'تنظیم کنتراست تصویر',
        labelEn: 'Image Contrast',
        categoryFa: 'افکت',
        categoryEn: 'Effects',
        keywords: ['contrast', 'کنتراست', 'شفافیت', 'نور'],
        icon: Contrast,
        iconColor: 'text-violet-500',
        run: () => openStudioTool('effects'),
      },
      {
        id: 'shadow-balance',
        labelFa: 'حذف سایه و یکدست‌سازی نور',
        labelEn: 'Auto Shadow Removal',
        categoryFa: 'افکت',
        categoryEn: 'Effects',
        keywords: ['shadow', 'balance', 'lighting', 'سایه', 'حذف سایه', 'یکدست', 'اسکن', 'نور'],
        icon: SunDim,
        iconColor: 'text-cyan-600 dark:text-cyan-400',
        run: () => {
          openStudioTool('effects');
          void useAppStore.getState().autoBalanceShadowLighting();
        },
      },
      {
        id: 'invert',
        labelFa: 'معکوس رنگ (نگاتیو)',
        labelEn: 'Invert Colors (Negative)',
        categoryFa: 'افکت',
        categoryEn: 'Effects',
        keywords: ['invert', 'negative', 'وارونه', 'معکوس', 'نگاتیو'],
        icon: Wand2,
        iconColor: 'text-fuchsia-600 dark:text-fuchsia-400',
        run: () => useAppStore.getState().toggleGlobalInvert(),
      },
      {
        id: 'eraser',
        labelFa: 'پاک‌کن روی تصویر',
        labelEn: 'Image Eraser',
        categoryFa: 'ابزار',
        categoryEn: 'Tools',
        keywords: ['eraser', 'erase', 'clean', 'brush', 'پاک کن', 'پاک', 'حذف لکه', 'براش'],
        icon: Eraser,
        iconColor: 'text-rose-500',
        run: () => openStudioTool('eraser'),
      },
      {
        id: 'text',
        labelFa: 'افزودن متن',
        labelEn: 'Add Text',
        categoryFa: 'ابزار',
        categoryEn: 'Tools',
        keywords: ['text', 'font', 'label', 'متن', 'نوشته', 'فونت'],
        icon: Type,
        iconColor: 'text-sky-600 dark:text-sky-400',
        run: () => openStudioTool('text'),
      },
      {
        id: 'watermark',
        labelFa: 'واترمارک (ته‌نقش)',
        labelEn: 'Watermark',
        categoryFa: 'ابزار',
        categoryEn: 'Tools',
        keywords: ['watermark', 'stamp', 'واترمارک', 'ته نقش', 'مهر'],
        icon: Stamp,
        iconColor: 'text-teal-600 dark:text-teal-400',
        run: () => openStudioTool('watermark'),
      },
      {
        id: 'numbering',
        labelFa: 'شماره‌گذاری صفحه',
        labelEn: 'Page Numbering',
        categoryFa: 'ابزار',
        categoryEn: 'Tools',
        keywords: ['number', 'numbering', 'page number', 'شماره', 'شماره صفحه', 'شماره گذاری'],
        icon: Hash,
        iconColor: 'text-emerald-600 dark:text-emerald-400',
        run: () => openStudioTool('numbering'),
      },
      {
        id: 'shape',
        labelFa: 'افزودن شکل هندسی',
        labelEn: 'Add Shape',
        categoryFa: 'ابزار',
        categoryEn: 'Tools',
        keywords: ['shape', 'rectangle', 'circle', 'line', 'شکل', 'مستطیل', 'دایره', 'خط'],
        icon: Square,
        iconColor: 'text-indigo-500',
        run: () => openStudioTool('shape'),
      },
      {
        id: 'image-overlay',
        labelFa: 'افزودن تصویر / لوگو روی صفحه',
        labelEn: 'Insert Image / Logo',
        categoryFa: 'ابزار',
        categoryEn: 'Tools',
        keywords: ['image', 'logo', 'overlay', 'تصویر', 'عکس', 'لوگو', 'امضا'],
        icon: ImagePlus,
        iconColor: 'text-sky-500',
        run: () => openStudioTool('image'),
      },
      {
        id: 'layout',
        labelFa: 'چیدمان و N-Up شیت',
        labelEn: 'Layout & N-Up Grid',
        categoryFa: 'چیدمان',
        categoryEn: 'Layout',
        keywords: ['layout', 'grid', 'nup', 'sheet', 'چیدمان', 'شیت', 'گرید', 'دولی', 'چند تایی', 'تکرار'],
        icon: LayoutGrid,
        iconColor: 'text-indigo-600 dark:text-indigo-400',
        run: () => openStudioTool('layout'),
      },
      {
        id: 'margins',
        labelFa: 'حاشیه‌ها و فاصله بین صفحات',
        labelEn: 'Margins & Gutters',
        categoryFa: 'چیدمان',
        categoryEn: 'Layout',
        keywords: ['margin', 'gutter', 'spacing', 'حاشیه', 'فاصله', 'لبه'],
        icon: Scaling,
        iconColor: 'text-indigo-500',
        run: () => openStudioTool('margins'),
      },
      {
        id: 'page-setup',
        labelFa: 'تنظیمات صفحه و اندازه کاغذ',
        labelEn: 'Page Setup & Paper Size',
        categoryFa: 'چیدمان',
        categoryEn: 'Layout',
        keywords: ['page setup', 'paper size', 'a4', 'a3', 'کاغذ', 'اندازه کاغذ', 'تنظیم صفحه', 'افقی', 'عمودی'],
        icon: Maximize2,
        iconColor: 'text-indigo-600 dark:text-indigo-400',
        run: () => useAppStore.getState().setModalState('pageSetup', true),
      },
      {
        id: 'booklet',
        labelFa: 'چاپ جزوه و کتابچه (Booklet)',
        labelEn: 'Booklet Imposition',
        categoryFa: 'چیدمان',
        categoryEn: 'Layout',
        keywords: ['booklet', 'signature', 'جزوه', 'کتابچه', 'صحافی', 'تاکردن', 'منگنه'],
        icon: BookOpen,
        iconColor: 'text-sky-600 dark:text-sky-400',
        run: () => openStudioTool('booklet'),
      },
      {
        id: 'poster',
        labelFa: 'چاپ پوستر پازلی',
        labelEn: 'Poster Tiling',
        categoryFa: 'چیدمان',
        categoryEn: 'Layout',
        keywords: ['poster', 'tile', 'tiling', 'پوستر', 'پازل', 'بزرگ', 'چند برگه'],
        icon: Puzzle,
        iconColor: 'text-amber-600 dark:text-amber-400',
        run: () => openStudioTool('poster'),
      },
      {
        id: 'mirror',
        labelFa: 'چاپ معکوس آینه‌ای',
        labelEn: 'Mirror Print',
        categoryFa: 'چیدمان',
        categoryEn: 'Layout',
        keywords: ['mirror', 'flip', 'transfer', 'آینه', 'آینه ای', 'ترانسفر', 'تیشرت', 'لیوان'],
        icon: FlipHorizontal2,
        iconColor: 'text-fuchsia-600 dark:text-fuchsia-400',
        run: () => useAppStore.getState().toggleMirrorPrint(),
      },
      {
        id: 'select-move',
        labelFa: 'ابزار انتخاب و جابه‌جایی',
        labelEn: 'Select & Move Tool',
        categoryFa: 'ابزار',
        categoryEn: 'Tools',
        keywords: ['move', 'select', 'pointer', 'انتخاب', 'جابجایی', 'حرکت'],
        icon: MousePointer2,
        iconColor: 'text-sky-600 dark:text-sky-400',
        run: () => {
          const s = useAppStore.getState();
          if (s.appMode !== 'studio') s.setAppMode('studio');
          s.setEraseTool('off');
          s.setCanvasTool('move');
        },
      },
      {
        id: 'measure',
        labelFa: 'خط‌کش و اندازه‌گیری روی برگه',
        labelEn: 'Measure Tool / Rulers',
        categoryFa: 'نمایش',
        categoryEn: 'View',
        keywords: ['ruler', 'measure', 'خط کش', 'اندازه گیری', 'میلی متر'],
        icon: Ruler,
        iconColor: 'text-emerald-600 dark:text-emerald-400',
        run: () => {
          const s = useAppStore.getState();
          s.setShowRulers(!s.showRulers);
        },
      },
      {
        id: 'snap',
        labelFa: 'روشن / خاموش کردن اسنپ',
        labelEn: 'Toggle Snap Guides',
        categoryFa: 'نمایش',
        categoryEn: 'View',
        keywords: ['snap', 'magnet', 'guide', 'اسنپ', 'آهنربا', 'تراز', 'راهنما'],
        icon: Magnet,
        iconColor: 'text-emerald-600 dark:text-emerald-400',
        run: () => {
          const s = useAppStore.getState();
          s.setSnapEnabled(!s.snapEnabled);
        },
      },
      {
        id: 'loupe',
        labelFa: 'ذره‌بین بررسی جزئیات',
        labelEn: 'Toggle Sheet Loupe',
        categoryFa: 'نمایش',
        categoryEn: 'View',
        keywords: ['loupe', 'zoom', 'magnifier', 'ذره بین', 'بزرگنمایی', 'زوم'],
        icon: Search,
        iconColor: 'text-emerald-600 dark:text-emerald-400',
        run: () => {
          const s = useAppStore.getState();
          s.setLoupeEnabled(!s.loupeEnabled);
        },
      },
      {
        id: 'preflight',
        labelFa: 'بررسی قبل از چاپ (Preflight)',
        labelEn: 'Preflight Check',
        categoryFa: 'نمایش',
        categoryEn: 'View',
        keywords: ['preflight', 'check', 'error', 'پری فلایت', 'بررسی', 'کنترل', 'کیفیت'],
        icon: Activity,
        iconColor: 'text-rose-500',
        run: () => {
          const s = useAppStore.getState();
          s.setShowPreflight(!s.showPreflight);
        },
      },
      {
        id: 'ribbon-collapse',
        labelFa: 'جمع یا باز کردن منوی ریبون',
        labelEn: 'Collapse / Expand Ribbon',
        categoryFa: 'نمایش',
        categoryEn: 'View',
        keywords: ['ribbon', 'collapse', 'expand', 'ریبون', 'منو', 'جمع کردن', 'بستن منو', 'فضای بیشتر'],
        icon: ChevronDown,
        iconColor: 'text-slate-600 dark:text-slate-300',
        run: () => {
          const s = useAppStore.getState();
          s.setRibbonCollapsed(!s.ribbonCollapsed);
        },
      },
      {
        id: 'mode-batch',
        labelFa: 'چاپ دسته‌ای (Batch Print)',
        labelEn: 'Batch Print Workspace',
        categoryFa: 'بخش‌ها',
        categoryEn: 'Modes',
        keywords: ['batch', 'queue', 'چاپ دسته ای', 'دسته ای', 'صف'],
        icon: Boxes,
        iconColor: 'text-sky-600 dark:text-sky-400',
        run: () => useAppStore.getState().setAppMode('batch'),
      },
      {
        id: 'mode-ticket',
        labelFa: 'شماره‌گذاری قبض و فرم',
        labelEn: 'Ticket Numbering Workspace',
        categoryFa: 'بخش‌ها',
        categoryEn: 'Modes',
        keywords: ['ticket', 'form', 'receipt', 'قبض', 'شماره قبض', 'فرم', 'پرفراژ'],
        icon: Hash,
        iconColor: 'text-emerald-600 dark:text-emerald-400',
        run: () => useAppStore.getState().setAppMode('ticket'),
      },
      {
        id: 'mode-litho',
        labelFa: 'لیتوگرافی و پیش‌چاپ افست',
        labelEn: 'Lithography & Prepress',
        categoryFa: 'بخش‌ها',
        categoryEn: 'Modes',
        keywords: ['lithography', 'offset', 'plate', 'cmyk', 'icc', 'لیتوگرافی', 'افست', 'زینک', 'تفکیک رنگ'],
        icon: ScanSearch,
        iconColor: 'text-amber-600 dark:text-amber-400',
        run: () => useAppStore.getState().setAppMode('lithography'),
      },
      {
        id: 'save-pdf',
        labelFa: 'ذخیره خروجی PDF',
        labelEn: 'Save Output PDF',
        categoryFa: 'خروجی',
        categoryEn: 'Export',
        keywords: ['pdf', 'export', 'save pdf', 'پی دی اف', 'ذخیره', 'خروجی'],
        icon: FileDown,
        iconColor: 'text-emerald-600 dark:text-emerald-400',
        run: () => {
          void useAppStore.getState().exportMergedOrImposedPdf(false);
        },
      },
      {
        id: 'export-images',
        labelFa: 'ذخیره صفحات به‌صورت تصویر',
        labelEn: 'Export Pages as Images',
        categoryFa: 'خروجی',
        categoryEn: 'Export',
        keywords: ['export image', 'jpg', 'png', 'webp', 'tiff', 'خروجی عکس', 'تصویر', 'ذخیره عکس'],
        icon: ImageDown,
        iconColor: 'text-sky-600 dark:text-sky-400',
        run: () => {
          void useAppStore.getState().openExportImagesModal();
        },
      },
      {
        id: 'save-project',
        labelFa: 'ذخیره پروژه (.prsp)',
        labelEn: 'Save Project (.prsp)',
        categoryFa: 'فایل',
        categoryEn: 'File',
        keywords: ['save', 'project', 'prsp', 'ذخیره پروژه', 'پروژه'],
        icon: Save,
        iconColor: 'text-sky-600 dark:text-sky-400',
        run: () => useAppStore.getState().savePspProject(),
      },
      {
        id: 'open-project',
        labelFa: 'باز کردن پروژه (.prsp)',
        labelEn: 'Open Project (.prsp)',
        categoryFa: 'فایل',
        categoryEn: 'File',
        keywords: ['open', 'project', 'prsp', 'باز کردن', 'پروژه'],
        icon: FolderOpen,
        iconColor: 'text-amber-500',
        run: () => window.dispatchEvent(new CustomEvent('printstudio:open-psp')),
      },
      {
        id: 'split-pages',
        labelFa: 'تقسیم صفحات (Split)',
        labelEn: 'Split Pages',
        categoryFa: 'فایل',
        categoryEn: 'File',
        keywords: ['split', 'divide', 'تقسیم', 'جدا کردن'],
        icon: Scissors,
        iconColor: 'text-indigo-500',
        run: () => useAppStore.getState().setModalState('split', true),
      },
      {
        id: 'price-calculator',
        labelFa: 'محاسبه‌گر قیمت و تعرفه چاپ',
        labelEn: 'Price Calculator & Tariffs',
        categoryFa: 'ابزار',
        categoryEn: 'Tools',
        keywords: ['price', 'cost', 'calculator', 'tariff', 'قیمت', 'تعرفه', 'محاسبه', 'ماشین حساب', 'فاکتور'],
        icon: Calculator,
        iconColor: 'text-emerald-600 dark:text-emerald-400',
        run: () => useAppStore.getState().openCounterModal('calculator'),
      },
      {
        id: 'settings',
        labelFa: 'تنظیمات عمومی برنامه',
        labelEn: 'Application Settings',
        categoryFa: 'تنظیمات',
        categoryEn: 'Settings',
        keywords: ['settings', 'preferences', 'backup', 'تنظیمات', 'بکاپ', 'پشتیبان', 'عمومی'],
        icon: Settings,
        iconColor: 'text-slate-600 dark:text-slate-300',
        run: () => useAppStore.getState().openSettingsModal('general'),
      },
      {
        id: 'shortcuts',
        labelFa: 'میانبرهای کیبورد',
        labelEn: 'Keyboard Shortcuts',
        categoryFa: 'راهنما',
        categoryEn: 'Help',
        keywords: ['shortcut', 'hotkey', 'keyboard', 'f1', 'میانبر', 'کلید', 'کیبورد'],
        icon: Keyboard,
        iconColor: 'text-sky-600 dark:text-sky-400',
        run: () => useAppStore.getState().setModalState('shortcuts', true),
      },
      {
        id: 'language',
        labelFa: 'تغییر زبان (فارسی / انگلیسی)',
        labelEn: 'Switch Language (FA / EN)',
        categoryFa: 'تنظیمات',
        categoryEn: 'Settings',
        keywords: ['language', 'persian', 'english', 'rtl', 'زبان', 'فارسی', 'انگلیسی'],
        icon: Languages,
        iconColor: 'text-indigo-500',
        run: () => {
          const s = useAppStore.getState();
          s.updateSettings({ language: s.settings.language === 'fa' ? 'en' : 'fa' });
        },
      },
      {
        id: 'theme',
        labelFa: 'تغییر تم روشن / تیره',
        labelEn: 'Toggle Light / Dark Theme',
        categoryFa: 'تنظیمات',
        categoryEn: 'Settings',
        keywords: ['theme', 'dark', 'light', 'تم', 'روشن', 'تیره', 'دارک'],
        icon: settings.theme === 'dark' ? Sun : Moon,
        iconColor: settings.theme === 'dark' ? 'text-amber-400' : 'text-slate-700',
        run: () => {
          const s = useAppStore.getState();
          s.updateSettings({ theme: s.settings.theme === 'dark' ? 'light' : 'dark' });
        },
      },
      {
        id: 'tour',
        labelFa: 'راهنمای شروع سریع',
        labelEn: 'Quick Start Tour',
        categoryFa: 'راهنما',
        categoryEn: 'Help',
        keywords: ['tour', 'help', 'guide', 'راهنما', 'آموزش', 'تور'],
        icon: Info,
        iconColor: 'text-emerald-600 dark:text-emerald-400',
        run: () => useAppStore.getState().setModalState('tour', true),
      },
    ],
    [settings.theme]
  );

  const normalizedQuery = normalizeSearch(query);
  const matches = useMemo(() => {
    if (!normalizedQuery) return [];
    const tokens = normalizedQuery.split(' ').filter(Boolean);
    return features.filter((item) => {
      const haystack = normalizeSearch(
        `${item.labelFa} ${item.labelEn} ${item.categoryFa} ${item.categoryEn} ${item.keywords.join(' ')}`
      );
      return tokens.every((tok) => haystack.includes(tok));
    }).slice(0, 10);
  }, [features, normalizedQuery]);

  useEffect(() => {
    setActiveIndex(0);
  }, [normalizedQuery]);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const executeItem = (item: FeatureActionItem) => {
    item.run();
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div
      ref={containerRef}
      dir={isFa ? 'rtl' : 'ltr'}
      data-feature-search-box
      className="relative flex items-center shrink-0"
    >
      <div className="flex h-7 w-[155px] sm:w-[190px] xl:w-[220px] items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 transition-colors focus-within:border-sky-400 focus-within:bg-white focus-within:ring-2 focus-within:ring-sky-500/20 dark:border-slate-700 dark:bg-slate-800/80 dark:focus-within:border-sky-500 dark:focus-within:bg-slate-900">
        <Search className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          data-feature-search-input
          value={query}
          aria-label={isFa ? 'جست‌وجوی قابلیت‌ها' : 'Search features'}
          placeholder={isFa ? 'جست‌وجوی قابلیت...' : 'Search tools...'}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setQuery('');
              setOpen(false);
              inputRef.current?.blur();
            } else if (e.key === 'ArrowDown' && matches.length > 0) {
              e.preventDefault();
              setActiveIndex((i) => (i + 1) % matches.length);
            } else if (e.key === 'ArrowUp' && matches.length > 0) {
              e.preventDefault();
              setActiveIndex((i) => (i - 1 + matches.length) % matches.length);
            } else if (e.key === 'Enter' && matches.length > 0) {
              e.preventDefault();
              executeItem(matches[Math.min(activeIndex, matches.length - 1)]);
            }
          }}
          className="w-full min-w-0 bg-transparent text-[11px] font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500"
        />
        {query ? (
          <button
            type="button"
            aria-label={isFa ? 'پاک کردن جست‌وجو' : 'Clear search'}
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        ) : (
          <kbd className="hidden xl:inline-block rounded border border-slate-200 bg-white px-1 py-0 text-[9px] font-mono font-semibold text-slate-400 dark:border-slate-700 dark:bg-slate-800">
            ^K
          </kbd>
        )}
      </div>

      {open && normalizedQuery.length > 0 && (
        <div
          data-feature-search-results
          role="listbox"
          className="absolute top-full end-0 mt-1.5 w-[270px] sm:w-[300px] overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl z-50 dark:border-slate-700 dark:bg-slate-900"
        >
          {matches.length === 0 ? (
            <div className="px-3 py-3 text-center text-[11px] text-slate-500 dark:text-slate-400">
              {isFa ? 'قابلیتی با این نام پیدا نشد.' : 'No matching feature found.'}
            </div>
          ) : (
            <div className="max-h-[300px] space-y-0.5 overflow-y-auto">
              {matches.map((item, idx) => {
                const Icon = item.icon;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    data-feature-search-result={item.id}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => executeItem(item)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-[11px] font-semibold transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-sky-50 text-sky-900 dark:bg-sky-500/20 dark:text-sky-100'
                        : 'text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white shadow-2xs dark:border-slate-700 dark:bg-slate-800">
                      <Icon className={`h-4 w-4 ${item.iconColor}`} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {isFa ? item.labelFa : item.labelEn}
                    </span>
                    <span className="shrink-0 text-[9.5px] font-medium text-slate-400 dark:text-slate-500">
                      {isFa ? item.categoryFa : item.categoryEn}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
