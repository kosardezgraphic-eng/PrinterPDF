/**
 * Pure Prepress Preflight Rules Engine (Zero Heavy PDF Library Dependencies)
 * Evaluated synchronously by useAppStore when sliders/thresholds change without
 * pulling pdf-lib or pdfjs-dist into the main startup bundle.
 */
import type {
  LithoDocumentMetadata,
  LithoPreflightItem,
  LithoPreflightReport,
} from '@shared/models';
import { formatShamsiDate } from '../i18n/shamsi';

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Produces human-friendly Iranian print-shop Preflight checks (Error / Warning / Pass).
 */
export function runLithographyPreflight(
  metadata: LithoDocumentMetadata,
  tacThresholdPercent = 300,
  wasAutoFixed = false
): LithoPreflightReport {
  const items: LithoPreflightItem[] = [];

  // 1) Embedded Fonts
  if (metadata.unembeddedFonts.length > 0) {
    items.push({
      id: 'fonts-embedded',
      titleFa: 'بررسی فونت‌های فایل (Embed)',
      titleEn: 'Embedded Fonts Check',
      severity: 'error',
      summaryFa: `${metadata.unembeddedFonts.length} فونت در فایل ذخیره (Embed) نشده است`,
      summaryEn: `${metadata.unembeddedFonts.length} font(s) are not embedded`,
      explanationFa:
        'فونت‌هایی که داخل PDF تعبیه نشده‌اند ممکن است در دستگاه لیتوگرافی یا RIP به هم بریزند. در نرم‌افزار مبدا (مثل ایلاستریتور یا ایندیزاین) متن‌ها را Convert / Outline کنید یا با گزینه Embed All Fonts خروجی بگیرید.',
      explanationEn:
        'Unembedded fonts may substitute or shift glyphs at the RIP. Outline fonts or re-export with all fonts embedded.',
      affectedPages: metadata.pages.map((p) => p.pageNumber),
      autoFixable: false,
      detailMetrics: metadata.unembeddedFonts.join('، '),
    });
  } else {
    items.push({
      id: 'fonts-embedded',
      titleFa: 'بررسی فونت‌های فایل (Embed)',
      titleEn: 'Embedded Fonts Check',
      severity: 'pass',
      summaryFa: `تمام فونت‌ها (${metadata.embeddedFontsCount} فونت) به‌درستی تعبیه یا منحنی شده‌اند`,
      summaryEn: `All fonts (${metadata.embeddedFontsCount}) are embedded or outlined`,
      explanationFa: 'تداخلی در نمایش و تفکیک متن‌ها روی زینک ایجاد نخواهد شد.',
      explanationEn: 'Fonts are safely embedded.',
      affectedPages: [],
      autoFixable: false,
    });
  }

  // 2) Image DPI (< 300 DPI)
  const lowResPages = metadata.pages.filter((p) => p.lowResImages.length > 0);
  if (lowResPages.length > 0) {
    const lowest = Math.min(
      ...lowResPages.flatMap((p) => p.lowResImages.map((img) => img.dpi))
    );
    items.push({
      id: 'image-dpi',
      titleFa: 'کیفیت و رزولوشن تصاویر (حداقل ۳۰۰ dpi)',
      titleEn: 'Effective Image Resolution (>= 300 DPI)',
      severity: lowest < 200 ? 'error' : 'warning',
      summaryFa: `تصاویر با وضوح پایین (حداقل ${lowest} dpi) در ${lowResPages.length} صفحه یافت شد`,
      summaryEn: `Low-resolution image(s) found (min ${lowest} DPI)`,
      explanationFa:
        'برای چاپ افست با ترام ۱۷۵ خط، تصاویر باید حداقل ۳۰۰ dpi مؤثر در اندازه واقعی چاپ باشند تا شطرنجی یا مات نشوند.',
      explanationEn:
        'Offset printing requires >= 300 effective DPI at final placed size.',
      affectedPages: lowResPages.map((p) => p.pageNumber),
      autoFixable: false,
      detailMetrics: lowResPages
        .flatMap((p) => p.lowResImages.map((img) => `ص${p.pageNumber}: ${img.dpi}dpi`))
        .join(' · '),
    });
  } else {
    const hasImgs = metadata.pages.some((p) => p.imageCount > 0);
    items.push({
      id: 'image-dpi',
      titleFa: 'کیفیت و رزولوشن تصاویر (حداقل ۳۰۰ dpi)',
      titleEn: 'Effective Image Resolution (>= 300 DPI)',
      severity: 'pass',
      summaryFa: hasImgs
        ? 'وضوح مؤثر تمام تصاویر بالای ۳۰۰ dpi و مناسب پلیت است'
        : 'تصویر پیکسلی کم‌کیفیت در کار وجود ندارد (وکتور/استاندارد)',
      summaryEn: 'All raster images meet 300 DPI threshold',
      explanationFa: 'کیفیت تصاویر برای چاپ افست روی کاغذ گلاسه و تحریر مطلوب است.',
      explanationEn: 'Effective DPI verified.',
      affectedPages: [],
      autoFixable: false,
    });
  }

  // 3) Bleed (>= 3mm)
  const noBleedPages = metadata.pages.filter((p) => !p.hasMinBleed3Mm);
  if (noBleedPages.length > 0) {
    const minBleed = Math.min(...noBleedPages.map((p) => p.minBleedMm));
    items.push({
      id: 'bleed',
      titleFa: 'حاشیه برش / بلیـد (حداقل ۳ میلی‌متر)',
      titleEn: 'Bleed Margin (>= 3 mm)',
      severity: 'error',
      summaryFa: `بلید ۳ میلی‌متری یا TrimBox/BleedBox استاندارد در ${noBleedPages.length} صفحه وجود ندارد`,
      summaryEn: `Missing >= 3 mm bleed or TrimBox/BleedBox on ${noBleedPages.length} page(s)`,
      explanationFa:
        'نبود بلید باعث می‌شود پس از برش گیوتین لبه کار سفید بیفتد. با «رفع خودکار»، حاشیه برش ۳ میلی‌متری به‌صورت ایمن به صفحات اضافه می‌شود.',
      explanationEn:
        'Without 3 mm bleed, guillotine trim tolerance leaves white paper edges. Auto-fix can generate TrimBox and 3 mm bleed.',
      affectedPages: noBleedPages.map((p) => p.pageNumber),
      autoFixable: true,
      detailMetrics: `کمترین بلید فعلی: ${round2(minBleed)} mm`,
    });
  } else {
    items.push({
      id: 'bleed',
      titleFa: 'حاشیه برش / بلیـد (حداقل ۳ میلی‌متر)',
      titleEn: 'Bleed Margin (>= 3 mm)',
      severity: 'pass',
      summaryFa: 'تمامی صفحات دارای TrimBox و حداقل ۳ میلی‌متر بلید استاندارد هستند',
      summaryEn: 'All pages have TrimBox and >= 3 mm BleedBox',
      explanationFa: 'فضای کافی برای خطای برش گیوتین وجود دارد.',
      explanationEn: '3 mm bleed verified.',
      affectedPages: [],
      autoFixable: true,
    });
  }

  // 4) RGB / Lab Content
  const rgbPages = metadata.pages.filter((p) => p.hasRgbOrLab);
  if (rgbPages.length > 0) {
    items.push({
      id: 'rgb-lab',
      titleFa: 'فضای رنگی کار (عدم وجود RGB یا Lab در کار افست)',
      titleEn: 'RGB / Lab Content Check',
      severity: 'error',
      summaryFa: `محتوای RGB یا Lab در ${rgbPages.length} صفحه وجود دارد (باید CMYK شود)`,
      summaryEn: `RGB or Lab content detected on ${rgbPages.length} page(s)`,
      explanationFa:
        'چاپ افست فقط با مرکب CMYK انجام می‌شود. رنگ‌های RGB به‌خصوص آبی‌ها و سبزهای تند پس از تبدیل در RIP کدر می‌شوند. دکمه «رفع خودکار» آن‌ها را مطابق پروفایل ICC انتخابی (مثل FOGRA39) تبدیل می‌کند.',
      explanationEn:
        'Offset presses print CMYK. Auto-fix converts RGB/Lab objects to calibrated CMYK using the active ICC profile.',
      affectedPages: rgbPages.map((p) => p.pageNumber),
      autoFixable: true,
      detailMetrics: metadata.colorSpaces.join(' · '),
    });
  } else {
    items.push({
      id: 'rgb-lab',
      titleFa: 'فضای رنگی کار (عدم وجود RGB یا Lab در کار افست)',
      titleEn: 'RGB / Lab Content Check',
      severity: 'pass',
      summaryFa: `فایل کاملاً در فضای چاپ (${metadata.overallColorMode}) است و رنگ RGB ندارد`,
      summaryEn: `Color space verified (${metadata.overallColorMode})`,
      explanationFa: 'رنگ‌ها مستقیماً روی پلیت‌های C/M/Y/K تفکیک می‌شوند.',
      explanationEn: 'No RGB or Lab objects detected.',
      affectedPages: [],
      autoFixable: true,
    });
  }

  // 5) TAC Limit
  const tacPages = metadata.pages.filter(
    (p) => p.estimatedMaxTacPercent > tacThresholdPercent
  );
  if (tacPages.length > 0) {
    const peak = Math.max(...tacPages.map((p) => p.estimatedMaxTacPercent));
    items.push({
      id: 'tac-limit',
      titleFa: `مجموع جوهر کل — TAC (سقف مجاز ${tacThresholdPercent}٪)`,
      titleEn: `Total Ink Coverage / TAC (Max ${tacThresholdPercent}%)`,
      severity: peak > tacThresholdPercent + 25 ? 'error' : 'warning',
      summaryFa: `در ${tacPages.length} صفحه مجموع جوهر تا ${peak}٪ می‌رسد (بیش از حد مجاز ${tacThresholdPercent}٪)`,
      summaryEn: `Peak TAC reaches ${peak}% (exceeds ${tacThresholdPercent}%)`,
      explanationFa:
        'مرکب بیش از حد باعث دیر خشک شدن، پشت‌زدگی (Set-off) روی کاغذ و چسبیدن برگه‌ها به هم می‌شود. در بخش رنگ (GCR/UCR) یا با «رفع خودکار» جوهر مازاد را کنترل کنید.',
      explanationEn:
        'Excessive ink causes drying failure and set-off on press. Auto-fix applies GCR/TAC clamping.',
      affectedPages: tacPages.map((p) => p.pageNumber),
      autoFixable: true,
      detailMetrics: `اوج جوهر: ${peak}%`,
    });
  } else {
    const peak = Math.max(0, ...metadata.pages.map((p) => p.estimatedMaxTacPercent));
    items.push({
      id: 'tac-limit',
      titleFa: `مجموع جوهر کل — TAC (سقف مجاز ${tacThresholdPercent}٪)`,
      titleEn: `Total Ink Coverage / TAC (Max ${tacThresholdPercent}%)`,
      severity: 'pass',
      summaryFa: `مجموع جوهر در تمام صفحات ایمن است (حداکثر ${peak || 0}٪ ≤ ${tacThresholdPercent}٪)`,
      summaryEn: `TAC within limit (max ${peak || 0}% <= ${tacThresholdPercent}%)`,
      explanationFa: 'خطر پشت‌زدگی و له‌شدگی ترام بر اثر جوهر زیاد وجود ندارد.',
      explanationEn: 'Ink load is safe for offset press.',
      affectedPages: [],
      autoFixable: true,
    });
  }

  // 6) Hairline Strokes
  const hairlinePages = metadata.pages.filter((p) => p.hairlineCount > 0);
  if (hairlinePages.length > 0) {
    const count = hairlinePages.reduce((s, p) => s + p.hairlineCount, 0);
    items.push({
      id: 'hairline',
      titleFa: 'خطوط بسیار نازک (Hairline زیر ۰.۲۵ پوینت)',
      titleEn: 'Hairline Strokes (< 0.25 pt)',
      severity: 'warning',
      summaryFa: `${count} خط خیلی نازک در ${hairlinePages.length} صفحه دیده شد که ممکن است روی زینک محو شود`,
      summaryEn: `${count} hairline stroke(s) (< 0.25 pt) found`,
      explanationFa:
        'خطوط زیر ۰.۲۵ pt در پلیت‌سازی یا هنگام چاپ افست ناپدید یا بریده‌بریده می‌شوند. با «رفع خودکار»، ضخامت آن‌ها حداقل به ۰.۲۵ pt افزایش می‌یابد.',
      explanationEn:
        'Hairlines break down on litho plates. Auto-fix bumps strokes < 0.25 pt to 0.25 pt.',
      affectedPages: hairlinePages.map((p) => p.pageNumber),
      autoFixable: true,
    });
  } else {
    items.push({
      id: 'hairline',
      titleFa: 'خطوط بسیار نازک (Hairline زیر ۰.۲۵ پوینت)',
      titleEn: 'Hairline Strokes (< 0.25 pt)',
      severity: 'pass',
      summaryFa: 'تمام خطوط و کادرها دارای ضخامت استاندارد قابل چاپ روی زینک هستند',
      summaryEn: 'No sub-0.25pt hairline strokes detected',
      explanationFa: 'خطوط در نوردهی زینک سالم باقی می‌مانند.',
      explanationEn: 'Stroke weights verified.',
      affectedPages: [],
      autoFixable: true,
    });
  }

  // 7) Transparency & Suspicious Overprint
  const transPages = metadata.pages.filter((p) => p.hasTransparency || p.hasSuspiciousOverprint);
  if (transPages.length > 0) {
    const hasOverprintRisk = transPages.some((p) => p.hasSuspiciousOverprint);
    items.push({
      id: 'transparency-overprint',
      titleFa: 'شفافیت (Transparency) و Overprint مشکوک',
      titleEn: 'Transparency & Suspicious Overprint',
      severity: hasOverprintRisk ? 'error' : 'warning',
      summaryFa: hasOverprintRisk
        ? `Overprint سفید یا مشکوک در ${transPages.length} صفحه وجود دارد (خطر حذف شدن در چاپ!)`
        : `شفافیت زنده (Transparency) در ${transPages.length} صفحه وجود دارد — برای PDF/X-1a باید تخت شود`,
      summaryEn: hasOverprintRisk
        ? 'Suspicious white/knockout Overprint detected'
        : 'Live transparency found; flatten before PDF/X-1a',
      explanationFa:
        'اگر روی متن یا کادر سفید Overprint روشن باشد، در چاپ افست کاملاً ناپدید می‌شود! همچنین شفافیت‌ها در خروجی PDF/X-1a باید Flatten شوند تا نتیجه غیرمنتظره روی زینک ندهد.',
      explanationEn:
        'White overprint causes objects to vanish on plate separation. Transparency should be flattened for PDF/X-1a.',
      affectedPages: transPages.map((p) => p.pageNumber),
      autoFixable: true,
    });
  } else {
    items.push({
      id: 'transparency-overprint',
      titleFa: 'شفافیت (Transparency) و Overprint مشکوک',
      titleEn: 'Transparency & Suspicious Overprint',
      severity: 'pass',
      summaryFa: 'مورد مشکوکی در Overprint یا تداخل شفافیت مشاهده نشد',
      summaryEn: 'No suspicious overprint or transparency conflicts',
      explanationFa: 'ترتیب قرارگیری مرکب‌ها روی هم امن است.',
      explanationEn: 'Overprint/transparency clean.',
      affectedPages: [],
      autoFixable: true,
    });
  }

  const errorCount = items.filter((i) => i.severity === 'error').length;
  const warningCount = items.filter((i) => i.severity === 'warning').length;
  const passCount = items.filter((i) => i.severity === 'pass').length;

  return {
    checkedAtIso: new Date().toISOString(),
    shamsiDate: formatShamsiDate(new Date(), true),
    tacThresholdPercent,
    items,
    errorCount,
    warningCount,
    passCount,
    isReadyForPress: errorCount === 0,
    wasAutoFixed,
  };
}
