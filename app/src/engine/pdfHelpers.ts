/**
 * PrintStudio Pro — Lightweight PDF/Document Helpers (Zero Heavy Dependencies)
 * Keeps SVG blank-page thumbnail generation, blob downloads, page-range parsing,
 * and file-type matching out of the heavy pdf-lib / pdfjs-dist / decoder bundles.
 */

export const ACCEPTED_IMAGE_EXTENSIONS_REGEX =
  /\.(jpe?g|png|webp|bmp|gif|tiff?|psd|heic|heif|svg)$/i;
export const ACCEPTED_DOCUMENT_EXTENSIONS_REGEX =
  /\.(pdf|jpe?g|png|webp|bmp|gif|tiff?|psd|heic|heif|svg)$/i;
export const ACCEPTED_IMAGE_INPUT_ACCEPT =
  'image/*,.tif,.tiff,.psd,.webp,.heic,.heif,.bmp,.svg';
export const ACCEPTED_DOCUMENT_INPUT_ACCEPT =
  '.pdf,image/*,.tif,.tiff,.psd,.webp,.heic,.heif,.bmp,.svg';

export function findPdfHeaderOffset(bytes: Uint8Array, maxScan = 4096): number {
  if (!bytes || bytes.length < 5) return -1;
  const limit = Math.min(bytes.length - 5, maxScan);
  for (let i = 0; i <= limit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return i;
    }
  }
  return -1;
}

export function hasPdfSignature(bytes: Uint8Array): boolean {
  return findPdfHeaderOffset(bytes) >= 0;
}

export function sanitizePdfBytes(bytes: Uint8Array): Uint8Array {
  const offset = findPdfHeaderOffset(bytes);
  if (offset > 0) {
    return bytes.slice(offset);
  }
  return bytes;
}

export function normalizePdfRotation(angle: unknown): 0 | 90 | 180 | 270 {
  const num = Number(angle);
  if (!Number.isFinite(num)) return 0;
  const snapped = ((Math.round(num / 90) * 90) % 360 + 360) % 360;
  return snapped === 90 || snapped === 180 || snapped === 270 ? snapped : 0;
}

export function clampPdfPageSizePt(
  widthPt: number,
  heightPt: number
): { widthPt: number; heightPt: number } {
  const safeW = Number.isFinite(widthPt) && widthPt > 0 ? widthPt : 595.28;
  const safeH = Number.isFinite(heightPt) && heightPt > 0 ? heightPt : 841.89;
  const maxDimPt = 20000;
  if (safeW > maxDimPt || safeH > maxDimPt) {
    const scale = Math.min(maxDimPt / safeW, maxDimPt / safeH);
    return {
      widthPt: Math.max(1, safeW * scale),
      heightPt: Math.max(1, safeH * scale),
    };
  }
  return {
    widthPt: Math.max(1, safeW),
    heightPt: Math.max(1, safeH),
  };
}

export function isSupportedImageFileNameOrType(name: string, mimeType = ''): boolean {
  const lowerType = (mimeType || '').toLowerCase();
  if (lowerType.startsWith('image/')) return true;
  if (lowerType === 'application/x-photoshop' || lowerType === 'application/photoshop') return true;
  return ACCEPTED_IMAGE_EXTENSIONS_REGEX.test(name || '');
}

export function isSupportedDocumentFileNameOrType(name: string, mimeType = ''): boolean {
  const lowerType = (mimeType || '').toLowerCase();
  if (lowerType === 'application/pdf' || /\.pdf$/i.test(name || '')) return true;
  return isSupportedImageFileNameOrType(name, mimeType);
}

export function decodedPageToDataUrl(page: {
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
}): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < page.bytes.length; i += CHUNK) {
    const sub = page.bytes.subarray(i, Math.min(page.bytes.length, i + CHUNK));
    binary += String.fromCharCode(...sub);
  }
  const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(page.bytes).toString('base64');
  return `data:${page.mimeType};base64,${b64}`;
}

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generates a crisp SVG data URL thumbnail for blank or synthesized pages.
 */
export function buildCrispPageSvgDataUrl(opts: {
  title: string;
  subtitle: string;
  pageNumber: number;
  totalPages: number;
  widthMm: number;
  heightMm: number;
  colorProfile: 'color' | 'grayscale' | 'blank';
  accentColor: string;
  lines: string[];
}): string {
  if (opts.colorProfile === 'blank') {
    const blankSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" width="210" height="297">
      <rect width="210" height="297" fill="#ffffff"/>
      <rect x="8" y="8" width="194" height="281" fill="none" stroke="#e2e8f0" stroke-dasharray="4 4"/>
      <text x="105" y="150" text-anchor="middle" fill="#94a3b8" font-family="sans-serif" font-size="10">صفحه خالی / Blank Page</text>
    </svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(blankSvg)}`;
  }

  const w = Math.round(opts.widthMm);
  const h = Math.round(opts.heightMm);
  const primary = opts.colorProfile === 'grayscale' ? '#334155' : opts.accentColor;
  const secondary = opts.colorProfile === 'grayscale' ? '#64748b' : '#0284c7';

  const lineElements = opts.lines
    .slice(0, 7)
    .map(
      (txt, idx) =>
        `<text x="${w - 16}" y="${78 + idx * 18}" text-anchor="end" fill="#1e293b" font-family="Tahoma, sans-serif" font-size="8.5">${escapeXml(
          txt
        )}</text>`
    )
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <rect width="${w}" height="${h}" fill="#ffffff"/>
    <rect x="10" y="10" width="${w - 20}" height="32" rx="4" fill="${primary}" fill-opacity="0.12" stroke="${primary}" stroke-width="1"/>
    <text x="${w - 16}" y="25" text-anchor="end" fill="${primary}" font-family="Tahoma, sans-serif" font-weight="bold" font-size="10">${escapeXml(
      opts.title
    )}</text>
    <text x="${w - 16}" y="37" text-anchor="end" fill="#475569" font-family="Tahoma, sans-serif" font-size="7.5">${escapeXml(
      opts.subtitle
    )}</text>
    <line x1="14" y1="54" x2="${w - 14}" y2="54" stroke="${primary}" stroke-width="0.75" stroke-opacity="0.4"/>
    ${lineElements}
    <rect x="14" y="${h - 78}" width="${w - 28}" height="44" rx="4" fill="${secondary}" fill-opacity="0.08" stroke="${secondary}" stroke-width="0.8"/>
    <circle cx="36" cy="${h - 56}" r="12" fill="${primary}" fill-opacity="0.2" stroke="${primary}" stroke-width="1.2"/>
    <path d="M 56 ${h - 46} L 76 ${h - 66} L 96 ${h - 52} L 122 ${h - 70} L ${w - 24} ${h - 46}" fill="none" stroke="${primary}" stroke-width="1.5"/>
    <text x="${w / 2}" y="${h - 14}" text-anchor="middle" fill="#64748b" font-family="sans-serif" font-size="8">Page ${
      opts.pageNumber
    } / ${opts.totalPages} • ${w}×${h}mm</text>
  </svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Helper to trigger browser/Electron file download of generated PDF or .prsp bytes.
 */
export function triggerBlobDownload(
  bytes: Uint8Array | string,
  fileName: string,
  mimeType = 'application/pdf'
): void {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }
  const safeBytes =
    typeof bytes === 'string'
      ? bytes
      : bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes.buffer as ArrayBuffer)
        : (bytes.slice().buffer as ArrayBuffer);
  const blob = new Blob([safeBytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Parses a human page/sheet range expression like "1-3, 5, 8-10" into 1-based indices.
 */
export function parsePageRangeText(rangeText: string, maxNumber: number): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const part of rangeText.split(/[,،;\s]+/)) {
    const token = part.trim();
    if (!token) continue;
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const a = Math.max(1, Math.min(maxNumber, Number(rangeMatch[1])));
      const b = Math.max(1, Math.min(maxNumber, Number(rangeMatch[2])));
      const step = a <= b ? 1 : -1;
      for (let i = a; step > 0 ? i <= b : i >= b; i += step) {
        if (!seen.has(i)) {
          seen.add(i);
          out.push(i);
        }
      }
      continue;
    }
    if (/^\d+$/.test(token)) {
      const num = Number(token);
      if (num >= 1 && num <= maxNumber && !seen.has(num)) {
        seen.add(num);
        out.push(num);
      }
    }
  }
  return out;
}
