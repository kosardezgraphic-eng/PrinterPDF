/**
 * PrintStudio Pro — Vector Font Loader & PDF Embedding Cache
 * Resolves bundled Persian/Latin OpenType/TrueType/WOFF fonts (Vazirmatn, Shabnam, Sahel,
 * Liberation Sans) and optional desktop OS fonts for true vector PDF text embedding.
 */

import type { PDFDocument, PDFFont, PDFName, PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { ipcBridge } from './ipcBridge';

export interface FontkitGlyph {
  id: number;
  advanceWidth: number;
  codePoints?: number[];
}

export interface FontkitPosition {
  xAdvance: number;
  yAdvance: number;
  xOffset: number;
  yOffset: number;
}

export interface FontkitFontLike {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  capHeight?: number;
  italicAngle?: number;
  hasGlyphForCodePoint(codePoint: number): boolean;
  layout(text: string): { glyphs: FontkitGlyph[]; positions: FontkitPosition[] };
}

export interface CustomFontEmbedderLike {
  font: FontkitFontLike;
  subset?: {
    includeGlyph(glyph: FontkitGlyph): number;
  };
  glyphs?: FontkitGlyph[];
  glyphIdMap?: Map<number, number>;
  glyphCache?: { invalidate(): void };
}

export interface EmbeddedVectorFont {
  id: string;
  pdfFont: PDFFont;
  embedder: CustomFontEmbedderLike;
  fkFont: FontkitFontLike;
  isNativeBold: boolean;
  isNativeItalic: boolean;
  upm: number;
  fontKeyByPage: WeakMap<PDFPage, PDFName>;
}

type BundledFaceId =
  | 'vazirmatn-arabic-regular'
  | 'vazirmatn-arabic-bold'
  | 'vazirmatn-latin-regular'
  | 'vazirmatn-latin-bold'
  | 'shabnam-regular'
  | 'shabnam-bold'
  | 'sahel-regular'
  | 'sahel-bold'
  | 'liberation-regular'
  | 'liberation-bold'
  | 'liberation-italic'
  | 'liberation-bolditalic';

const BUNDLED_FACE_NODE_PATHS: Record<BundledFaceId, string> = {
  'vazirmatn-arabic-regular': 'node_modules/@fontsource/vazirmatn/files/vazirmatn-arabic-400-normal.woff',
  'vazirmatn-arabic-bold': 'node_modules/@fontsource/vazirmatn/files/vazirmatn-arabic-700-normal.woff',
  'vazirmatn-latin-regular': 'node_modules/@fontsource/vazirmatn/files/vazirmatn-latin-400-normal.woff',
  'vazirmatn-latin-bold': 'node_modules/@fontsource/vazirmatn/files/vazirmatn-latin-700-normal.woff',
  'shabnam-regular': 'node_modules/shabnam-font/dist/Shabnam.ttf',
  'shabnam-bold': 'node_modules/shabnam-font/dist/Shabnam-Bold.ttf',
  'sahel-regular': 'node_modules/sahel-font/dist/Sahel.ttf',
  'sahel-bold': 'node_modules/sahel-font/dist/Sahel-Bold.ttf',
  'liberation-regular': 'node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf',
  'liberation-bold': 'node_modules/pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf',
  'liberation-italic': 'node_modules/pdfjs-dist/standard_fonts/LiberationSans-Italic.ttf',
  'liberation-bolditalic': 'node_modules/pdfjs-dist/standard_fonts/LiberationSans-BoldItalic.ttf',
};

const bundledVazirmatnFonts =
  typeof import.meta.glob === 'function'
    ? import.meta.glob<string>('../../../node_modules/@fontsource/vazirmatn/files/vazirmatn-{arabic,latin}-{400,700}-normal.woff', {
        eager: false,
        query: '?url&inline',
        import: 'default',
      })
    : {};

const bundledShabnamFonts =
  typeof import.meta.glob === 'function'
    ? import.meta.glob<string>('../../../node_modules/shabnam-font/dist/Shabnam{,-Bold}.ttf', {
        eager: false,
        query: '?url&inline',
        import: 'default',
      })
    : {};

const bundledSahelFonts =
  typeof import.meta.glob === 'function'
    ? import.meta.glob<string>('../../../node_modules/sahel-font/dist/Sahel{,-Bold}.ttf', {
        eager: false,
        query: '?url&inline',
        import: 'default',
      })
    : {};

const bundledLiberationFonts =
  typeof import.meta.glob === 'function'
    ? import.meta.glob<string>('../../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-*.ttf', {
        eager: false,
        query: '?url&inline',
        import: 'default',
      })
    : {};

const ALL_BUNDLED_GLOBS: Record<string, () => Promise<string>> = {
  ...bundledVazirmatnFonts,
  ...bundledShabnamFonts,
  ...bundledSahelFonts,
  ...bundledLiberationFonts,
};

const rawFontBytesCache = new Map<string, Promise<Uint8Array | null>>();
const registeredFontkitDocs = new WeakSet<PDFDocument>();
const docFaceCache = new WeakMap<PDFDocument, Map<string, Promise<EmbeddedVectorFont | null>>>();
const docChainCache = new WeakMap<PDFDocument, Map<string, Promise<EmbeddedVectorFont[]>>>();

function decodeDataUrlBytes(url: string): Uint8Array | null {
  if (!url.startsWith('data:')) return null;
  const commaIdx = url.indexOf(',');
  if (commaIdx < 0) return null;
  const meta = url.slice(0, commaIdx);
  const payload = url.slice(commaIdx + 1);
  if (/;base64/i.test(meta)) {
    const bin = atob(payload);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }
  const decoded = decodeURIComponent(payload);
  return new TextEncoder().encode(decoded);
}

async function loadBundledFontBytes(faceId: BundledFaceId): Promise<Uint8Array | null> {
  const existing = rawFontBytesCache.get(faceId);
  if (existing) return existing;

  const task = (async (): Promise<Uint8Array | null> => {
    const relPath = BUNDLED_FACE_NODE_PATHS[faceId];
    const fileName = relPath.split('/').pop() ?? '';

    const globEntry = Object.entries(ALL_BUNDLED_GLOBS).find(([key]) =>
      key.endsWith(`/${fileName}`)
    );
    if (globEntry) {
      try {
        const loader = globEntry[1];
        const assetUrl = typeof loader === 'function' ? await loader() : String(loader);
        const inlineBytes = decodeDataUrlBytes(assetUrl);
        if (inlineBytes && inlineBytes.byteLength > 0) {
          return inlineBytes;
        }
        if (typeof fetch === 'function' && /^(https?:|file:|blob:|data:|\.)/i.test(assetUrl)) {
          const resp = await fetch(assetUrl);
          if (resp.ok) {
            const buf = new Uint8Array(await resp.arrayBuffer());
            if (buf.byteLength > 0) return buf;
          }
        }
      } catch {
        // Fall through to Node filesystem lookup for Vitest / SSR
      }
    }

    if (typeof process !== 'undefined' && process.versions?.node) {
      try {
        const fs = await import('node:fs/promises');
        const path = await import('node:path');
        const abs = path.resolve(process.cwd(), relPath);
        const raw = await fs.readFile(abs);
        return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      } catch {
        // Ignore missing filesystem font
      }
    }
    return null;
  })();

  rawFontBytesCache.set(faceId, task);
  return task;
}

function ensureFontkitRegistered(doc: PDFDocument): void {
  if (!registeredFontkitDocs.has(doc)) {
    doc.registerFontkit(fontkit as never);
    registeredFontkitDocs.add(doc);
  }
}

async function embedFontBytesIntoDoc(
  doc: PDFDocument,
  cacheKey: string,
  bytes: Uint8Array,
  isNativeBold: boolean,
  isNativeItalicHint = false
): Promise<EmbeddedVectorFont | null> {
  try {
    ensureFontkitRegistered(doc);
    const pdfFont = await doc.embedFont(bytes, { subset: true });
    const embedder = (pdfFont as unknown as { embedder?: CustomFontEmbedderLike }).embedder;
    const fkFont = embedder?.font;
    if (!embedder || !fkFont || typeof fkFont.layout !== 'function') {
      return null;
    }
    const italicAngle = Number(fkFont.italicAngle ?? 0);
    const isNativeItalic = isNativeItalicHint || Math.abs(italicAngle) > 0.5;
    return {
      id: cacheKey,
      pdfFont,
      embedder,
      fkFont,
      isNativeBold,
      isNativeItalic,
      upm: Math.max(1, fkFont.unitsPerEm || 1000),
      fontKeyByPage: new WeakMap(),
    };
  } catch {
    return null;
  }
}

async function getOrEmbedBundledFace(
  doc: PDFDocument,
  faceId: BundledFaceId
): Promise<EmbeddedVectorFont | null> {
  let map = docFaceCache.get(doc);
  if (!map) {
    map = new Map();
    docFaceCache.set(doc, map);
  }
  const cacheKey = `bundled:${faceId}`;
  let pending = map.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const bytes = await loadBundledFontBytes(faceId);
      if (!bytes || bytes.byteLength === 0) return null;
      const isBold = faceId.endsWith('bold') || faceId.endsWith('bolditalic');
      const isItalic = faceId.endsWith('italic');
      return embedFontBytesIntoDoc(doc, cacheKey, bytes, isBold, isItalic);
    })();
    map.set(cacheKey, pending);
  }
  return pending;
}

async function getOrEmbedSystemFace(
  doc: PDFDocument,
  family: string,
  bold: boolean,
  italic: boolean
): Promise<EmbeddedVectorFont | null> {
  const clean = family.trim();
  if (!clean) return null;
  let map = docFaceCache.get(doc);
  if (!map) {
    map = new Map();
    docFaceCache.set(doc, map);
  }
  const cacheKey = `system:${clean.toLowerCase()}|${bold ? 1 : 0}|${italic ? 1 : 0}`;
  let pending = map.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const bytes = await ipcBridge.readSystemFontBytes(clean, bold, italic);
      if (!bytes || bytes.byteLength === 0) return null;
      return embedFontBytesIntoDoc(doc, cacheKey, bytes, bold, italic);
    })();
    map.set(cacheKey, pending);
  }
  return pending;
}

function getBundledFaceOrder(
  family: string,
  bold: boolean,
  italic: boolean
): { faces: BundledFaceId[]; trySystemFirst: boolean } {
  const norm = family.trim().replace(/^["']|["']$/g, '').toLowerCase();
  const vAr: BundledFaceId = bold ? 'vazirmatn-arabic-bold' : 'vazirmatn-arabic-regular';
  const vLat: BundledFaceId = bold ? 'vazirmatn-latin-bold' : 'vazirmatn-latin-regular';
  const sh: BundledFaceId = bold ? 'shabnam-bold' : 'shabnam-regular';
  const sa: BundledFaceId = bold ? 'sahel-bold' : 'sahel-regular';
  const lib: BundledFaceId =
    bold && italic
      ? 'liberation-bolditalic'
      : bold
        ? 'liberation-bold'
        : italic
          ? 'liberation-italic'
          : 'liberation-regular';

  if (!norm || norm === 'vazirmatn' || norm === 'vazir') {
    return { faces: [vAr, vLat, sh, lib], trySystemFirst: false };
  }
  if (norm === 'shabnam') {
    return { faces: [sh, vAr, vLat, lib], trySystemFirst: false };
  }
  if (norm === 'sahel') {
    return { faces: [sa, vAr, vLat, lib], trySystemFirst: false };
  }
  if (
    norm === 'arial' ||
    norm === 'helvetica' ||
    norm === 'inter' ||
    norm === 'liberation sans' ||
    norm === 'sans-serif'
  ) {
    return { faces: [lib, vAr, vLat, sh], trySystemFirst: false };
  }
  return { faces: [vAr, vLat, sh, lib], trySystemFirst: true };
}

/**
 * Resolves an ordered fallback chain of embedded vector fonts for the requested
 * family + weight + slant on `doc`, cached per document for 1,000+ ticket batches.
 */
export async function resolveVectorFontChain(
  doc: PDFDocument,
  fontFamily: string,
  bold: boolean,
  italic: boolean
): Promise<EmbeddedVectorFont[]> {
  let chainCache = docChainCache.get(doc);
  if (!chainCache) {
    chainCache = new Map();
    docChainCache.set(doc, chainCache);
  }
  const cacheKey = `${fontFamily.trim().toLowerCase()}|${bold ? 1 : 0}|${italic ? 1 : 0}`;
  let pending = chainCache.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const { faces, trySystemFirst } = getBundledFaceOrder(fontFamily, bold, italic);
      const out: EmbeddedVectorFont[] = [];
      if (trySystemFirst) {
        const sys = await getOrEmbedSystemFace(doc, fontFamily, bold, italic);
        if (sys) out.push(sys);
      }
      const bundledResults = await Promise.all(faces.map((f) => getOrEmbedBundledFace(doc, f)));
      for (const b of bundledResults) {
        if (b && !out.includes(b)) out.push(b);
      }
      return out;
    })();
    chainCache.set(cacheKey, pending);
  }
  return pending;
}

/** Ensures the embedded vector font dictionary is registered once per page. */
export function ensurePageVectorFontKey(page: PDFPage, font: EmbeddedVectorFont): PDFName {
  let key = font.fontKeyByPage.get(page);
  if (!key) {
    key = page.node.newFontDictionary(font.pdfFont.name, font.pdfFont.ref);
    font.fontKeyByPage.set(page, key);
  }
  return key;
}

/** Registers a glyph in `CustomFontSubsetEmbedder` (or raw GID) and returns 4-digit hex code. */
export function registerVectorGlyphId(font: EmbeddedVectorFont, glyph: FontkitGlyph): number {
  const { embedder } = font;
  if (embedder.subset && embedder.glyphs && embedder.glyphIdMap) {
    const sid = embedder.subset.includeGlyph(glyph);
    embedder.glyphs[sid - 1] = glyph;
    embedder.glyphIdMap.set(glyph.id, sid);
    embedder.glyphCache?.invalidate();
    (font.pdfFont as unknown as { modified?: boolean }).modified = true;
    return sid;
  }
  return glyph.id;
}
