import type { AppLanguage } from '@shared/models';

export interface ShortcutEntry {
  id: string;
  keys: string;
  labelFa: string;
  labelEn: string;
}

export interface ShortcutGroup {
  id: string;
  titleFa: string;
  titleEn: string;
  items: ShortcutEntry[];
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    id: 'files',
    titleFa: 'فایل‌ها، چاپ و خروجی',
    titleEn: 'Files, Print & Export',
    items: [
      { id: 'add-file', keys: 'Ctrl+O', labelFa: 'افزودن فایل (PDF / تصویر)', labelEn: 'Add PDF or image files' },
      { id: 'paste-clipboard', keys: 'Ctrl+V', labelFa: 'چسباندن تصویر از کلیپ‌بورد', labelEn: 'Paste image from clipboard' },
      { id: 'close-all', keys: 'Ctrl+W', labelFa: 'بستن همه (پاک‌سازی میز کار)', labelEn: 'Close all files' },
      { id: 'save-project', keys: 'Ctrl+S', labelFa: 'ذخیره پروژه (.prsp)', labelEn: 'Save project (.prsp)' },
      { id: 'save-project-as', keys: 'Ctrl+Shift+A', labelFa: 'ذخیره با نام پروژه (.prsp)', labelEn: 'Save project as (.prsp)' },
      { id: 'save-pdf', keys: 'Ctrl+Alt+S', labelFa: 'ذخیره خروجی PDF', labelEn: 'Save as PDF file' },
      { id: 'view-pdf', keys: 'Ctrl+Alt+P', labelFa: 'مشاهده پیش‌نمایش PDF', labelEn: 'View PDF preview' },
      { id: 'open-project', keys: 'Ctrl+Shift+O', labelFa: 'باز کردن پروژه (.prsp)', labelEn: 'Open project (.prsp)' },
      { id: 'quick-print', keys: 'Ctrl+P', labelFa: 'چاپ سریع (Quick Print)', labelEn: 'Quick Print' },
      { id: 'full-print', keys: 'Ctrl+Shift+P', labelFa: 'پنجره تنظیمات کامل چاپ', labelEn: 'Full Print Dialog' },
      { id: 'orientation', keys: '/', labelFa: 'تغییر جهت عمودی / افقی', labelEn: 'Toggle Portrait / Landscape' },
      { id: 'duplex-1', keys: '1', labelFa: 'چاپ یک‌رو', labelEn: '1-sided (Simplex)' },
      { id: 'duplex-2', keys: '2', labelFa: 'چاپ دورو (لبه بلند)', labelEn: '2-sided (Long edge)' },
      { id: 'duplex-3', keys: '3', labelFa: 'چاپ دورو (لبه کوتاه)', labelEn: '2-sided (Short edge)' },
      { id: 'copies-inc', keys: '+', labelFa: 'افزایش تعداد نسخه‌ها (+۱)', labelEn: 'Increase print copies (+1)' },
      { id: 'copies-dec', keys: '-', labelFa: 'کاهش تعداد نسخه‌ها (-۱)', labelEn: 'Decrease print copies (-1)' },
    ],
  },
  {
    id: 'pages',
    titleFa: 'صفحات، چرخش و چیدمان',
    titleEn: 'Pages, Rotation & Layout',
    items: [
      { id: 'first-page', keys: 'Home', labelFa: 'رفتن به صفحه اول', labelEn: 'Go to first page' },
      { id: 'last-page', keys: 'End', labelFa: 'رفتن به صفحه آخر', labelEn: 'Go to last page' },
      { id: 'duplicate', keys: 'Ctrl+D', labelFa: 'تکثیر صفحات انتخاب‌شده', labelEn: 'Duplicate selected pages' },
      { id: 'blank-page', keys: 'Shift+Insert', labelFa: 'ایجاد صفحه سفید', labelEn: 'Insert blank page' },
      { id: 'select-all', keys: 'Ctrl+A', labelFa: 'انتخاب همه صفحات برای چاپ', labelEn: 'Select all pages for print' },
      { id: 'rotate-ccw', keys: 'Ctrl+→', labelFa: 'چرخش ۹۰ درجه پادساعتگرد', labelEn: 'Rotate 90° CCW' },
      { id: 'rotate-cw', keys: 'Ctrl+←', labelFa: 'چرخش ۹۰ درجه ساعتگرد', labelEn: 'Rotate 90° CW' },
      { id: 'rotate-180', keys: 'Ctrl+↓', labelFa: 'چرخش ۱۸۰ درجه', labelEn: 'Rotate 180°' },
      { id: 'grid-repeat', keys: 'Ctrl+R', labelFa: 'تکرار تصویر در حالت جدولی', labelEn: 'Repeat image in grid mode' },
      { id: 'grid-single', keys: 'Ctrl+L', labelFa: 'تک تصویر (ترتیبی) در حالت جدولی', labelEn: 'Single / sequential in grid mode' },
      { id: 'nudge', keys: '← ↑ → ↓', labelFa: 'جابه‌جایی پیکسل‌به‌پیکسل تصویر (Shift: ۱۰ پیکسل)', labelEn: 'Nudge image pixel-by-pixel (Shift: 10px)' },
      { id: 'delete', keys: 'Delete', labelFa: 'حذف لایه یا صفحات انتخاب‌شده', labelEn: 'Delete selected overlay or pages' },
      { id: 'undo', keys: 'Ctrl+Z', labelFa: 'واگرد آخرین تغییر', labelEn: 'Undo' },
      { id: 'redo', keys: 'Ctrl+Y', labelFa: 'ازنو (بازگردانی تغییر)', labelEn: 'Redo' },
    ],
  },
  {
    id: 'view-tools',
    titleFa: 'ابزارها، افکت‌ها و نمایش',
    titleEn: 'Tools, Effects & View',
    items: [
      { id: 'tool-move', keys: 'V', labelFa: 'انتخاب و جابه‌جایی', labelEn: 'Select & Move' },
      { id: 'tool-crop', keys: 'C', labelFa: 'برش (Crop)', labelEn: 'Crop' },
      { id: 'tool-perspective', keys: 'P', labelFa: 'برش پرسپکتیو', labelEn: 'Perspective Crop' },
      { id: 'tool-layout', keys: 'L', labelFa: 'چیدمان (Layout)', labelEn: 'Layout' },
      { id: 'tool-eraser', keys: 'E', labelFa: 'پاک‌کن (Eraser)', labelEn: 'Eraser' },
      { id: 'tool-text', keys: 'T', labelFa: 'متن (Text)', labelEn: 'Text' },
      { id: 'tool-shapes', keys: 'S', labelFa: 'شکل‌ها (Shapes)', labelEn: 'Shapes' },
      { id: 'tool-watermark', keys: 'W', labelFa: 'واترمارک (Watermark)', labelEn: 'Watermark' },
      { id: 'tool-effects', keys: 'F', labelFa: 'افکت‌ها (Effects)', labelEn: 'Effects' },
      { id: 'tool-measure', keys: 'M', labelFa: 'اندازه‌گیری (Measure)', labelEn: 'Measure' },
      { id: 'grayscale', keys: 'G', labelFa: 'سیاه‌وسفید (Grayscale)', labelEn: 'Toggle Grayscale' },
      { id: 'mirror', keys: 'I', labelFa: 'آینه‌ای (Mirror)', labelEn: 'Toggle Mirror' },
      { id: 'invert', keys: 'Ctrl+I', labelFa: 'معکوس رنگ کل سند (Invert)', labelEn: 'Toggle color invert' },
      { id: 'fit-page', keys: 'Ctrl+0', labelFa: 'جاگیری کامل صفحه در نما', labelEn: 'Fit page to view' },
      { id: 'rulers', keys: 'Ctrl+G', labelFa: 'نمایش / مخفی کردن خط‌کش‌ها', labelEn: 'Toggle rulers' },
      { id: 'snap', keys: 'Ctrl+M', labelFa: 'حالت آهن‌ربایی خطوط راهنما', labelEn: 'Toggle magnetic snap' },
      { id: 'reset', keys: 'Alt+F6', labelFa: 'بازنشانی تمام تنظیمات به پیش‌فرض', labelEn: 'Reset all settings to defaults' },
      { id: 'shortcuts', keys: 'F1 / Ctrl+/', labelFa: 'نمایش لیست میانبرهای کیبورد', labelEn: 'Show keyboard shortcuts' },
    ],
  },
];

export function formatTooltipWithShortcut(label: string, shortcut?: string): string {
  if (!shortcut) return label;
  return `${label} (${shortcut})`;
}

export function getShortcutDescription(entry: ShortcutEntry, lang: AppLanguage): string {
  return lang === 'fa' ? entry.labelFa : entry.labelEn;
}
