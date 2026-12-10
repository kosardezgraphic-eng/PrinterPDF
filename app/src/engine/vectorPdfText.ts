/**
 * PrintStudio Pro — True Vector PDF Text Shaping, BiDi & Rendering Engine
 * Renders Persian/Arabic (OpenType GSUB contextual forms & GPOS marks), Latin,
 * and mixed numbers/punctuation as native vector PDF text operators (BT/Tm/Tj)
 * using embedded subsetted fonts instead of rasterizing text to PNGs.
 */

import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFPage,
  clip,
  concatTransformationMatrix,
  endPath,
  fill,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setFillingRgbColor,
  setFontAndSize,
  setGraphicsState,
  setTextMatrix,
  beginText,
  endText,
  showText,
} from 'pdf-lib';
import type { PageOverlayText, TextScriptRange } from '@shared/models';
import {
  ensurePageVectorFontKey,
  registerVectorGlyphId,
  resolveVectorFontChain,
  type EmbeddedVectorFont,
  type FontkitGlyph,
} from './vectorFontLoader';

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  alpha: number;
}

const NAMED_COLORS: Record<string, [number, number, number]> = {
  black: [0, 0, 0],
  white: [1, 1, 1],
  red: [1, 0, 0],
  green: [0, 0.502, 0],
  blue: [0, 0, 1],
  yellow: [1, 1, 0],
  cyan: [0, 1, 1],
  aqua: [0, 1, 1],
  magenta: [1, 0, 1],
  fuchsia: [1, 0, 1],
  gray: [0.502, 0.502, 0.502],
  grey: [0.502, 0.502, 0.502],
  silver: [0.753, 0.753, 0.753],
  maroon: [0.502, 0, 0],
  navy: [0, 0, 0.502],
  teal: [0, 0.502, 0.502],
  olive: [0.502, 0.502, 0],
  purple: [0.502, 0, 0.502],
  orange: [1, 0.647, 0],
  lime: [0, 1, 0],
};

export function parseCssColorRgba(color: string): RgbaColor | null {
  const trimmed = color.trim();
  if (!trimmed || trimmed.toLowerCase() === 'transparent') return null;
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (/^[0-9a-f]{3}$/i.test(hex)) {
      return {
        r: parseInt(hex[0] + hex[0], 16) / 255,
        g: parseInt(hex[1] + hex[1], 16) / 255,
        b: parseInt(hex[2] + hex[2], 16) / 255,
        alpha: 1,
      };
    }
    if (/^[0-9a-f]{6}$/i.test(hex)) {
      return {
        r: parseInt(hex.slice(0, 2), 16) / 255,
        g: parseInt(hex.slice(2, 4), 16) / 255,
        b: parseInt(hex.slice(4, 6), 16) / 255,
        alpha: 1,
      };
    }
    if (/^[0-9a-f]{8}$/i.test(hex)) {
      return {
        r: parseInt(hex.slice(0, 2), 16) / 255,
        g: parseInt(hex.slice(2, 4), 16) / 255,
        b: parseInt(hex.slice(4, 6), 16) / 255,
        alpha: parseInt(hex.slice(6, 8), 16) / 255,
      };
    }
    return null;
  }
  const rgbMatch = trimmed.match(
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d*(?:\.\d+)?%?))?\s*\)$/i
  );
  if (rgbMatch) {
    const r = Math.max(0, Math.min(255, Number(rgbMatch[1]))) / 255;
    const g = Math.max(0, Math.min(255, Number(rgbMatch[2]))) / 255;
    const b = Math.max(0, Math.min(255, Number(rgbMatch[3]))) / 255;
    let alpha = 1;
    if (rgbMatch[4] !== undefined) {
      alpha = rgbMatch[4].endsWith('%')
        ? Math.max(0, Math.min(100, Number(rgbMatch[4].slice(0, -1)))) / 100
        : Math.max(0, Math.min(1, Number(rgbMatch[4])));
    }
    return { r, g, b, alpha };
  }
  const named = NAMED_COLORS[trimmed.toLowerCase()];
  if (named) {
    return { r: named[0], g: named[1], b: named[2], alpha: 1 };
  }
  return null;
}

const pageAlphaGStates = new WeakMap<PDFPage, Map<number, PDFName>>();

function getOrCreateAlphaGState(doc: PDFDocument, page: PDFPage, alpha: number): PDFName | null {
  const clamped = Math.max(0, Math.min(1, alpha));
  if (clamped >= 0.999) return null;
  const rounded = Math.round(clamped * 1000) / 1000;
  let map = pageAlphaGStates.get(page);
  if (!map) {
    map = new Map();
    pageAlphaGStates.set(page, map);
  }
  let key = map.get(rounded);
  if (!key) {
    const dict = doc.context.obj({ Type: 'ExtGState', ca: rounded, CA: rounded });
    key = page.node.newExtGState('GS', dict);
    map.set(rounded, key);
  }
  return key;
}

function toHex4(n: number): string {
  const clamped = Math.max(0, Math.min(0xffff, n | 0));
  return clamped.toString(16).padStart(4, '0');
}

type BidiClass = 'R' | 'L' | 'AN' | 'EN' | 'ES' | 'ET' | 'CS' | 'WS' | 'ON';

const MIRROR_BRACKET_CHAR: Record<string, string> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '<': '>',
  '>': '<',
  '«': '»',
  '»': '«',
};

function classifyBidiChar(cp: number): BidiClass {
  if (
    cp === 0x0020 ||
    cp === 0x00a0 ||
    cp === 0x0009 ||
    (cp >= 0x2000 && cp <= 0x200b)
  ) {
    return 'WS';
  }
  if (cp >= 0x0030 && cp <= 0x0039) return 'EN';
  if ((cp >= 0x0660 && cp <= 0x0669) || (cp >= 0x06f0 && cp <= 0x06f9)) return 'AN';
  if (cp === 0x002b || cp === 0x002d || cp === 0x2212) return 'ES';
  if (
    cp === 0x0025 ||
    cp === 0x0024 ||
    cp === 0x20ac ||
    cp === 0x00a3 ||
    cp === 0x00a5 ||
    cp === 0xfdfc ||
    cp === 0x066a ||
    cp === 0x2030 ||
    cp === 0x0023 ||
    cp === 0x00b0
  ) {
    return 'ET';
  }
  if (
    cp === 0x002c ||
    cp === 0x002e ||
    cp === 0x003a ||
    cp === 0x002f ||
    cp === 0x060c ||
    cp === 0x066b ||
    cp === 0x066c
  ) {
    return 'CS';
  }
  if (
    (cp >= 0x0590 && cp <= 0x08ff) ||
    (cp >= 0xfb1d && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfeff)
  ) {
    return 'R';
  }
  if (
    (cp >= 0x0041 && cp <= 0x005a) ||
    (cp >= 0x0061 && cp <= 0x007a) ||
    (cp >= 0x00c0 && cp <= 0x02af) ||
    (cp >= 0x0370 && cp <= 0x058f) ||
    (cp >= 0x0900 && cp <= 0x1fff) ||
    (cp >= 0x2c00 && cp <= 0xd7af)
  ) {
    return 'L';
  }
  return 'ON';
}

function isArabicLetterOrMark(cp: number): boolean {
  if ((cp >= 0x0660 && cp <= 0x0669) || (cp >= 0x06f0 && cp <= 0x06f9)) return false;
  if (cp === 0x060c || cp === 0x061b || cp === 0x061f || cp === 0x066a || cp === 0x066b || cp === 0x066c) {
    return false;
  }
  return (
    (cp >= 0x0610 && cp <= 0x06ff) ||
    (cp >= 0x0750 && cp <= 0x077f) ||
    (cp >= 0x08a0 && cp <= 0x08ff) ||
    (cp >= 0xfb50 && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfeff) ||
    cp === 0x200c ||
    cp === 0x200d
  );
}

function isCombiningArabicMark(cp: number): boolean {
  return (cp >= 0x064b && cp <= 0x065f) || cp === 0x0670 || (cp >= 0x06d6 && cp <= 0x06ed);
}

interface BidiUnit {
  char: string;
  cp: number;
  script: 'super' | 'sub' | null;
  cls: BidiClass;
  resolved: 'R' | 'L' | 'AN' | 'EN';
  level: number;
}

interface PositionedGlyph {
  font: EmbeddedVectorFont;
  glyph: FontkitGlyph;
  sid: number;
  fontSizePt: number;
  script: 'super' | 'sub' | null;
  xAdvancePt: number;
  xOffsetPt: number;
  yOffsetPt: number;
  canBatch: boolean;
}

export interface ShapedTextLine {
  glyphs: PositionedGlyph[];
  totalWidthPt: number;
}

function pickFontForCodePoint(chain: EmbeddedVectorFont[], cp: number): EmbeddedVectorFont {
  for (const font of chain) {
    try {
      if (font.fkFont.hasGlyphForCodePoint(cp)) return font;
    } catch {
      // ignore invalid codepoints
    }
  }
  return chain[0];
}

function resolveVisualLineUnits(
  lineText: string,
  baseRtl: boolean,
  lineStartOffset: number,
  ranges: TextScriptRange[]
): BidiUnit[][] {
  if (!lineText.length) return [];

  const scriptByUtf16: Array<'super' | 'sub' | null> = Array(lineText.length).fill(null);
  for (const r of ranges) {
    if (r.end <= lineStartOffset || r.start >= lineStartOffset + lineText.length) continue;
    const from = Math.max(0, r.start - lineStartOffset);
    const to = Math.min(lineText.length, r.end - lineStartOffset);
    for (let j = from; j < to; j++) {
      scriptByUtf16[j] = r.script;
    }
  }

  const units: BidiUnit[] = [];
  for (let i = 0; i < lineText.length; ) {
    const cp = lineText.codePointAt(i) ?? 0x20;
    const charLen = cp > 0xffff ? 2 : 1;
    const ch = lineText.slice(i, i + charLen);
    const cls = classifyBidiChar(cp);
    units.push({
      char: ch,
      cp,
      script: scriptByUtf16[i] ?? null,
      cls,
      resolved: baseRtl ? 'R' : 'L',
      level: baseRtl ? 1 : 0,
    });
    i += charLen;
  }

  const n = units.length;
  const types: BidiClass[] = units.map((u) => u.cls);

  // Weak rule W2: EN preceded strongly by R becomes AN? In Persian/Arabic numbers, Latin ASCII 0-9 stay LTR too!
  // We keep both EN and AN at LTR embedding level when surrounded appropriately.
  // W4: single ES/CS between identical numeric classes becomes that numeric class (e.g. 1403/09/19, 12-34, 3.14)
  for (let i = 1; i < n - 1; i++) {
    if ((types[i] === 'CS' || types[i] === 'ES') && (types[i - 1] === 'EN' || types[i - 1] === 'AN')) {
      if (types[i + 1] === types[i - 1]) {
        types[i] = types[i - 1];
      }
    }
  }
  // W5: terminators adjacent to EN/AN adopt the number type ($100, 50%, ۵۰٪)
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < n; i++) {
      if (types[i] !== 'ET') continue;
      const prev = i > 0 ? types[i - 1] : null;
      const next = i + 1 < n ? types[i + 1] : null;
      if (prev === 'EN' || prev === 'AN') {
        types[i] = prev;
        changed = true;
      } else if (next === 'EN' || next === 'AN') {
        types[i] = next;
        changed = true;
      }
    }
  }
  // W6: remaining separators/terminators become neutral ON
  for (let i = 0; i < n; i++) {
    if (types[i] === 'ES' || types[i] === 'ET' || types[i] === 'CS') {
      types[i] = 'ON';
    }
  }

  // N1/N2: Resolve neutrals & whitespace
  const baseStrong: 'R' | 'L' = baseRtl ? 'R' : 'L';
  const strongDirOf = (c: BidiClass): 'R' | 'L' | 'AN' | 'EN' | null => {
    if (c === 'R') return 'R';
    if (c === 'L') return 'L';
    if (c === 'EN') return 'EN';
    if (c === 'AN') return 'AN';
    return null;
  };
  const sameSideDir = (d: 'R' | 'L' | 'AN' | 'EN'): 'R' | 'L' => (d === 'R' ? 'R' : 'L');

  for (let i = 0; i < n; ) {
    const s = strongDirOf(types[i]);
    if (s) {
      units[i].resolved = s;
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && !strongDirOf(types[j])) j++;
    const leftDir = i > 0 ? sameSideDir(units[i - 1].resolved) : baseStrong;
    const rightStrong = j < n ? strongDirOf(types[j]) : null;
    const rightDir = rightStrong ? sameSideDir(rightStrong) : baseStrong;
    const fillDir: 'R' | 'L' = leftDir === rightDir ? leftDir : baseStrong;
    for (let k = i; k < j; k++) {
      units[k].resolved = fillDir;
    }
    i = j;
  }

  // Assign embedding levels
  let maxLevel = baseRtl ? 1 : 0;
  for (const u of units) {
    if (u.resolved === 'R') {
      u.level = 1;
    } else {
      u.level = baseRtl ? 2 : 0;
    }
    if (u.level > maxLevel) maxLevel = u.level;
    if (u.level % 2 === 1 && MIRROR_BRACKET_CHAR[u.char]) {
      u.char = MIRROR_BRACKET_CHAR[u.char];
      u.cp = u.char.codePointAt(0) ?? u.cp;
    }
  }

  // Group into contiguous level runs and apply UAX#9 L2 reordering
  const runs: BidiUnit[][] = [];
  for (const u of units) {
    const last = runs[runs.length - 1];
    if (last && last[0].level === u.level) {
      last.push(u);
    } else {
      runs.push([u]);
    }
  }

  for (let lvl = maxLevel; lvl >= 1; lvl--) {
    let i = 0;
    while (i < runs.length) {
      if (runs[i][0].level < lvl) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < runs.length && runs[j][0].level >= lvl) j++;
      if (j - i > 1) {
        const reversed = runs.slice(i, j).reverse();
        for (let k = 0; k < reversed.length; k++) {
          runs[i + k] = reversed[k];
        }
      }
      i = j;
    }
  }

  return runs;
}

/**
 * Shapes a single line (or inline token) into positioned PDF glyphs in visual
 * left-to-right order using the provided vector font chain.
 */
export function shapeLineVectorGlyphs(
  lineText: string,
  baseRtl: boolean,
  lineStartOffset: number,
  ranges: TextScriptRange[],
  chain: EmbeddedVectorFont[],
  baseSizePt: number,
  letterSpacingPt: number,
  wordSpacingPt: number
): ShapedTextLine {
  if (!lineText.length || chain.length === 0) {
    return { glyphs: [], totalWidthPt: 0 };
  }

  const visualLevelRuns = resolveVisualLineUnits(lineText, baseRtl, lineStartOffset, ranges);
  const outGlyphs: PositionedGlyph[] = [];
  let totalWidthPt = 0;

  for (const levelRun of visualLevelRuns) {
    const isRtlRun = levelRun[0].level % 2 === 1;

    // Partition levelRun into font + script + shaping-mode sub-segments
    type SubSeg = {
      font: EmbeddedVectorFont;
      script: 'super' | 'sub' | null;
      hasArabicLetters: boolean;
      hasArabicDigits: boolean;
      units: BidiUnit[];
    };

    const subSegs: SubSeg[] = [];
    for (let idx = 0; idx < levelRun.length; idx++) {
      const u = levelRun[idx];
      let chosenFont = pickFontForCodePoint(chain, u.cp);
      if (isCombiningArabicMark(u.cp) && subSegs.length > 0) {
        const prevFont = subSegs[subSegs.length - 1].font;
        if (prevFont.fkFont.hasGlyphForCodePoint(u.cp)) {
          chosenFont = prevFont;
        }
      }
      const isArabLetter = isArabicLetterOrMark(u.cp);
      const isAnDigit = u.cls === 'AN';

      const prevSeg = subSegs[subSegs.length - 1];
      const compatible =
        prevSeg &&
        prevSeg.font === chosenFont &&
        prevSeg.script === u.script &&
        !(isAnDigit && prevSeg.hasArabicLetters) &&
        !(isArabLetter && prevSeg.hasArabicDigits);

      if (compatible) {
        prevSeg.units.push(u);
        if (isArabLetter) prevSeg.hasArabicLetters = true;
        if (isAnDigit) prevSeg.hasArabicDigits = true;
      } else {
        subSegs.push({
          font: chosenFont,
          script: u.script,
          hasArabicLetters: isArabLetter,
          hasArabicDigits: isAnDigit,
          units: [u],
        });
      }
    }

    // Sub-segments inside an RTL run are ordered visually right-to-left (reverse logical subSeg order)
    const orderedSubSegs = isRtlRun ? subSegs.slice().reverse() : subSegs;

    for (const seg of orderedSubSegs) {
      const effectiveSizePt = seg.script ? baseSizePt * 0.65 : baseSizePt;
      const scale = effectiveSizePt / seg.font.upm;

      const emitLayout = (textStr: string, sourceUnitsForSpaceCheck?: BidiUnit[]) => {
        if (!textStr) return;
        const laidOut = seg.font.fkFont.layout(textStr);
        const glyphs = laidOut.glyphs;
        const positions = laidOut.positions;
        for (let gi = 0; gi < glyphs.length; gi++) {
          const g = glyphs[gi];
          const p = positions[gi] ?? { xAdvance: g.advanceWidth, yAdvance: 0, xOffset: 0, yOffset: 0 };
          const sid = registerVectorGlyphId(seg.font, g);
          const cpList = g.codePoints;
          const isSpace =
            (cpList && cpList.length === 1 && (cpList[0] === 0x20 || cpList[0] === 0x00a0)) ||
            (sourceUnitsForSpaceCheck &&
              sourceUnitsForSpaceCheck.length === 1 &&
              sourceUnitsForSpaceCheck[0].cls === 'WS');
          const hasAdvance = p.xAdvance > 0 || g.advanceWidth > 0;
          const extraSpace = (hasAdvance ? letterSpacingPt : 0) + (isSpace ? wordSpacingPt : 0);
          const xAdvancePt = p.xAdvance * scale + extraSpace;
          const xOffsetPt = p.xOffset * scale;
          const yOffsetPt = p.yOffset * scale;
          const canBatch =
            Math.abs(xOffsetPt) < 0.001 &&
            Math.abs(yOffsetPt) < 0.001 &&
            Math.abs(extraSpace) < 0.001 &&
            p.xAdvance === g.advanceWidth;

          outGlyphs.push({
            font: seg.font,
            glyph: g,
            sid,
            fontSizePt: effectiveSizePt,
            script: seg.script,
            xAdvancePt,
            xOffsetPt,
            yOffsetPt,
            canBatch,
          });
          totalWidthPt += xAdvancePt;
        }
      };

      if (isRtlRun) {
        if (seg.hasArabicLetters) {
          // Contiguous Arabic/Persian run -> fontkit shapes GSUB + GPOS and returns glyphs in visual LTR order
          emitLayout(seg.units.map((u) => u.char).join(''));
        } else {
          // RTL neutrals/spaces: emit in reverse visual order per character so fontkit won't mis-detect script
          for (let ui = seg.units.length - 1; ui >= 0; ui--) {
            emitLayout(seg.units[ui].char, [seg.units[ui]]);
          }
        }
      } else if (seg.hasArabicDigits) {
        // LTR numeric run containing Persian/Arabic-Indic digits ('۵۰', '۱۴۰۳/۰۹/۱۹'):
        // Shape each character in forward LTR order because fontkit reverses multi-char 'arab' strings!
        for (let ui = 0; ui < seg.units.length; ui++) {
          emitLayout(seg.units[ui].char, [seg.units[ui]]);
        }
      } else {
        emitLayout(seg.units.map((u) => u.char).join(''));
      }
    }
  }

  return { glyphs: outGlyphs, totalWidthPt: Math.max(0, totalWidthPt) };
}

interface WrappedLine {
  text: string;
  start: number;
  end: number;
  isLastInPara: boolean;
}

function wrapTextVectorLines(
  fullText: string,
  maxWidthPt: number,
  baseRtl: boolean,
  ranges: TextScriptRange[],
  chain: EmbeddedVectorFont[],
  sizePt: number,
  letterPt: number,
  wordPt: number,
  wrapWords: boolean
): WrappedLine[] {
  const lines: WrappedLine[] = [];
  const paragraphs = fullText.split('\n');
  let offset = 0;

  const measureSlice = (slice: string, sliceStart: number): number => {
    if (!slice.length) return 0;
    return shapeLineVectorGlyphs(
      slice,
      baseRtl,
      sliceStart,
      ranges,
      chain,
      sizePt,
      letterPt,
      wordPt
    ).totalWidthPt;
  };

  for (let p = 0; p < paragraphs.length; p++) {
    const para = paragraphs[p];
    const paraStart = offset;
    if (!wrapWords || para.length === 0 || measureSlice(para, paraStart) <= maxWidthPt + 0.5) {
      lines.push({ text: para, start: paraStart, end: paraStart + para.length, isLastInPara: true });
      offset += para.length + 1;
      continue;
    }

    const tokens: Array<{ text: string; start: number; end: number; isSpace: boolean }> = [];
    const tokenRe = /\s+|\S+/g;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(para)) !== null) {
      tokens.push({
        text: m[0],
        start: paraStart + m.index,
        end: paraStart + m.index + m[0].length,
        isSpace: /^\s+$/.test(m[0]),
      });
    }

    let curTokens: typeof tokens = [];
    const flushLine = (isLastInPara: boolean) => {
      while (!isLastInPara && curTokens.length > 0 && curTokens[curTokens.length - 1].isSpace) {
        curTokens.pop();
      }
      if (curTokens.length === 0) {
        lines.push({ text: '', start: paraStart, end: paraStart, isLastInPara });
        return;
      }
      lines.push({
        text: curTokens.map((t) => t.text).join(''),
        start: curTokens[0].start,
        end: curTokens[curTokens.length - 1].end,
        isLastInPara,
      });
      curTokens = [];
    };

    for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
      const tok = tokens[tIdx];
      if (curTokens.length === 0 && tok.isSpace) continue;

      const candidateText = curTokens.map((t) => t.text).join('') + tok.text;
      const candidateStart = curTokens.length > 0 ? curTokens[0].start : tok.start;
      if (curTokens.length > 0 && !tok.isSpace && measureSlice(candidateText, candidateStart) > maxWidthPt + 0.5) {
        flushLine(false);
      }

      if (curTokens.length === 0 && !tok.isSpace && measureSlice(tok.text, tok.start) > maxWidthPt + 0.5) {
        let charStart = 0;
        while (charStart < tok.text.length) {
          let charEnd = charStart + 1;
          while (
            charEnd < tok.text.length &&
            measureSlice(tok.text.slice(charStart, charEnd + 1), tok.start + charStart) <= maxWidthPt + 0.5
          ) {
            charEnd++;
          }
          const segText = tok.text.slice(charStart, charEnd);
          const isFinalChunk = charEnd >= tok.text.length && tIdx === tokens.length - 1;
          lines.push({
            text: segText,
            start: tok.start + charStart,
            end: tok.start + charEnd,
            isLastInPara: isFinalChunk,
          });
          charStart = charEnd;
        }
        continue;
      }

      curTokens.push(tok);
    }

    if (curTokens.length > 0 || lines.length === 0 || lines[lines.length - 1].end < paraStart) {
      flushLine(true);
    } else if (lines.length > 0) {
      lines[lines.length - 1].isLastInPara = true;
    }

    offset += para.length + 1;
  }

  return lines.length > 0 ? lines : [{ text: '', start: 0, end: 0, isLastInPara: true }];
}

function computeBaselinePdfY(
  boxHeightPt: number,
  yTopDown: number,
  size: number,
  isNumberingBox: boolean,
  hasScriptOnLine: boolean,
  glyph: PositionedGlyph
): number {
  const upm = glyph.font.upm;
  const fk = glyph.font.fkFont;
  const rawAsc = (fk.ascent || upm * 0.8) / upm;
  const rawCap = fk.capHeight && fk.capHeight > 0 ? fk.capHeight / upm : Math.min(0.82, Math.max(0.68, rawAsc));
  const glyphSize = glyph.fontSizePt;

  if (isNumberingBox) {
    const scriptOffsetDown = glyph.script === 'super' ? -size * 0.3 : glyph.script === 'sub' ? size * 0.3 : 0;
    const baselineYDown = yTopDown + scriptOffsetDown + rawCap * 0.5 * glyphSize;
    return boxHeightPt - baselineYDown;
  }

  const topBaseOffset =
    glyph.script === 'super'
      ? 0
      : glyph.script === 'sub'
        ? size * 0.45
        : hasScriptOnLine
          ? size * 0.18
          : 0;
  const ascNorm = Math.min(0.88, Math.max(0.68, rawAsc));
  const baselineYDown = yTopDown + topBaseOffset + ascNorm * glyphSize;
  return boxHeightPt - baselineYDown;
}

const ITALIC_SHEAR_TAN = Math.tan((12 * Math.PI) / 180);

function emitShapedGlyphsOperators(
  doc: PDFDocument,
  page: PDFPage,
  shaped: ShapedTextLine,
  startX: number,
  hScale: number,
  wantItalic: boolean,
  textColor: RgbaColor,
  textAlpha: number,
  resolveBaselineY: (glyph: PositionedGlyph) => number
): void {
  if (shaped.glyphs.length === 0) return;

  const ops = [pushGraphicsState()];
  const gsKey = getOrCreateAlphaGState(doc, page, textAlpha);
  if (gsKey) ops.push(setGraphicsState(gsKey));
  ops.push(setFillingRgbColor(textColor.r, textColor.g, textColor.b));
  ops.push(beginText());

  let lastFontKey: PDFName | null = null;
  let lastSizePt = -1;
  let penX = startX;

  for (let i = 0; i < shaped.glyphs.length; ) {
    const g0 = shaped.glyphs[i];
    const fontKey = ensurePageVectorFontKey(page, g0.font);
    if (fontKey !== lastFontKey || Math.abs(g0.fontSizePt - lastSizePt) > 0.001) {
      ops.push(setFontAndSize(fontKey, g0.fontSizePt));
      lastFontKey = fontKey;
      lastSizePt = g0.fontSizePt;
    }
    const baseY = resolveBaselineY(g0);
    const shear = wantItalic && !g0.font.isNativeItalic ? ITALIC_SHEAR_TAN : 0;

    if (g0.canBatch) {
      let hex = toHex4(g0.sid);
      let batchAdv = g0.xAdvancePt * hScale;
      let j = i + 1;
      while (j < shaped.glyphs.length) {
        const gj = shaped.glyphs[j];
        if (
          !gj.canBatch ||
          gj.font !== g0.font ||
          Math.abs(gj.fontSizePt - g0.fontSizePt) > 0.001 ||
          gj.script !== g0.script
        ) {
          break;
        }
        hex += toHex4(gj.sid);
        batchAdv += gj.xAdvancePt * hScale;
        j++;
      }
      ops.push(setTextMatrix(hScale, 0, hScale * shear, 1, penX, baseY));
      ops.push(showText(PDFHexString.of(hex)));
      penX += batchAdv;
      i = j;
    } else {
      const drawX = penX + g0.xOffsetPt * hScale;
      const drawY = baseY + g0.yOffsetPt;
      ops.push(setTextMatrix(hScale, 0, hScale * shear, 1, drawX, drawY));
      ops.push(showText(PDFHexString.of(toHex4(g0.sid))));
      penX += g0.xAdvancePt * hScale;
      i++;
    }
  }

  ops.push(endText());
  ops.push(popGraphicsState());
  page.pushOperators(...ops);
}

export interface VectorTextOverlayPlacement {
  renderText: PageOverlayText;
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  parentXPt: number;
  parentYPt: number;
  parentWidthPt: number;
  parentHeightPt: number;
  parentRotationDeg: number;
  clipPt?: { x: number; y: number; width: number; height: number };
}

/**
 * Draws an editable text or numbering overlay onto `page` using true vector PDF glyphs
 * and vector background/underline rectangles inside the overlay's exact box transform.
 */
export async function drawVectorTextOverlay(
  doc: PDFDocument,
  page: PDFPage,
  placement: VectorTextOverlayPlacement
): Promise<void> {
  const { renderText: item, widthPt: w, heightPt: h } = placement;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;

  const boxOpacity = Number.isFinite(item.opacity) ? Math.max(0, Math.min(1, item.opacity)) : 1;
  if (boxOpacity <= 0) return;

  const chain = await resolveVectorFontChain(doc, item.fontFamily, item.bold, item.italic);
  if (chain.length === 0) return;

  const lineHeight = Math.max(0.8, Math.min(3, item.lineHeight ?? 1.25));
  const requestedSize = Math.max(8, Math.min(80, item.fontSize));
  const letterPt = Math.max(-2, Math.min(20, item.letterSpacingPt ?? 0));
  const wordPt = Math.max(-2, Math.min(40, item.wordSpacingPt ?? 0));
  const rtl = /[\u0590-\u08ff]/.test(item.text);
  const ranges = item.scriptRanges ?? [];
  const explicitLines = Math.max(1, item.text.split('\n').length);
  const isNumberingBox = item.verticalAlign === 'middle';
  const size =
    isNumberingBox && h > 0
      ? Math.max(1, Math.min(requestedSize, (h * 0.88) / (explicitLines * lineHeight)))
      : requestedSize;
  const inset = isNumberingBox ? Math.min(w * 0.08, Math.max(size * 0.35, 2)) : 0;
  const textWidth = Math.max(1, w - inset * 2);

  const wrappedLines = wrapTextVectorLines(
    item.text,
    textWidth,
    rtl,
    ranges,
    chain,
    size,
    letterPt,
    wordPt,
    !isNumberingBox
  );
  const lineCount = Math.max(1, wrappedLines.length);
  const verticalOffset = isNumberingBox ? (h - lineCount * size * lineHeight) / 2 + size / 2 : 0;

  const bgColor =
    item.backgroundColor && item.backgroundColor !== 'transparent'
      ? parseCssColorRgba(item.backgroundColor)
      : null;
  const textColor = parseCssColorRgba(item.color) ?? { r: 0, g: 0, b: 0, alpha: 1 };
  const textAlpha = Math.max(0, Math.min(1, boxOpacity * textColor.alpha));

  // Outer placement transform: parent clip, parent rotation, overlay box origin + box rotation + box clip
  const outerOps = [pushGraphicsState()];
  if (placement.clipPt) {
    const c = placement.clipPt;
    outerOps.push(rectangle(c.x, c.y, c.width, c.height), clip(), endPath());
  }
  const parentAngle = (-placement.parentRotationDeg * Math.PI) / 180;
  if (parentAngle) {
    const pcx = placement.parentXPt + placement.parentWidthPt / 2;
    const pcy = placement.parentYPt + placement.parentHeightPt / 2;
    const pc = Math.cos(parentAngle);
    const ps = Math.sin(parentAngle);
    outerOps.push(
      concatTransformationMatrix(
        pc,
        ps,
        -ps,
        pc,
        pcx - pc * pcx + ps * pcy,
        pcy - ps * pcx - pc * pcy
      )
    );
  }
  const cx = placement.xPt + w / 2;
  const cy = placement.yPt + h / 2;
  const angle = (-item.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const boxOriginX = cx - (cos * w) / 2 + (sin * h) / 2;
  const boxOriginY = cy - (sin * w) / 2 - (cos * h) / 2;
  outerOps.push(concatTransformationMatrix(cos, sin, -sin, cos, boxOriginX, boxOriginY));
  outerOps.push(rectangle(0, 0, w, h), clip(), endPath());
  page.pushOperators(...outerOps);

  // Background fill
  if (bgColor && bgColor.alpha > 0) {
    const bgAlpha = Math.max(0, Math.min(1, boxOpacity * bgColor.alpha));
    const bgOps = [pushGraphicsState()];
    const bgGs = getOrCreateAlphaGState(doc, page, bgAlpha);
    if (bgGs) bgOps.push(setGraphicsState(bgGs));
    bgOps.push(setFillingRgbColor(bgColor.r, bgColor.g, bgColor.b), rectangle(0, 0, w, h), fill(), popGraphicsState());
    page.pushOperators(...bgOps);
  }

  const drawUnderlineRect = (ux: number, yTopDown: number, uw: number) => {
    if (!item.underline || uw <= 0) return;
    const thickness = Math.max(0.75, size * 0.06);
    const uy = h - (yTopDown + (isNumberingBox ? size * 0.55 : size)) - thickness;
    const uOps = [pushGraphicsState()];
    const uGs = getOrCreateAlphaGState(doc, page, textAlpha);
    if (uGs) uOps.push(setGraphicsState(uGs));
    uOps.push(setFillingRgbColor(textColor.r, textColor.g, textColor.b), rectangle(ux, uy, uw, thickness), fill(), popGraphicsState());
    page.pushOperators(...uOps);
  };

  wrappedLines.forEach((vl, index) => {
    const yTopDown = verticalOffset + index * size * lineHeight;
    const line = vl.text;
    const lineStart = vl.start;
    if (!line.length) return;

    const lineHasScript = ranges.some((r) => r.start < lineStart + line.length && r.end > lineStart);

    // Justify full wrapped lines across textWidth
    if (item.align === 'justify' && !vl.isLastInPara) {
      const words: Array<{ text: string; offset: number; shaped: ShapedTextLine }> = [];
      const wordRe = /\S+/g;
      let wm: RegExpExecArray | null;
      while ((wm = wordRe.exec(line)) !== null) {
        const wText = wm[0];
        const wOffset = lineStart + wm.index;
        const wRtl = /[\u0590-\u08ff]/.test(wText) || rtl;
        const shapedWord = shapeLineVectorGlyphs(wText, wRtl, wOffset, ranges, chain, size, letterPt, 0);
        words.push({ text: wText, offset: wOffset, shaped: shapedWord });
      }
      if (words.length > 1) {
        const totalWordW = words.reduce((sum, wk) => sum + wk.shaped.totalWidthPt, 0);
        if (totalWordW < textWidth) {
          const gap = (textWidth - totalWordW) / (words.length - 1);
          let cursor = rtl ? inset + textWidth : inset;
          for (const wk of words) {
            const wordLeft = rtl ? cursor - wk.shaped.totalWidthPt : cursor;
            emitShapedGlyphsOperators(
              doc,
              page,
              wk.shaped,
              wordLeft,
              1,
              item.italic,
              textColor,
              textAlpha,
              (g) => computeBaselinePdfY(h, yTopDown, size, isNumberingBox, lineHasScript, g)
            );
            cursor += rtl ? -(wk.shaped.totalWidthPt + gap) : wk.shaped.totalWidthPt + gap;
          }
          drawUnderlineRect(inset, yTopDown, textWidth);
          return;
        }
      }
    }

    const shapedLine = shapeLineVectorGlyphs(
      line,
      rtl,
      lineStart,
      ranges,
      chain,
      size,
      letterPt,
      wordPt
    );
    const measuredW = shapedLine.totalWidthPt;
    const hScale = measuredW > textWidth && measuredW > 0 ? textWidth / measuredW : 1;
    const drawnW = measuredW * hScale;

    const effectiveAlign: 'left' | 'center' | 'right' =
      item.align === 'justify' ? (rtl ? 'right' : 'left') : item.align;
    const leftX =
      effectiveAlign === 'right'
        ? inset + textWidth - drawnW
        : effectiveAlign === 'center'
          ? (w - drawnW) / 2
          : inset;

    emitShapedGlyphsOperators(
      doc,
      page,
      shapedLine,
      leftX,
      hScale,
      item.italic,
      textColor,
      textAlpha,
      (g) => computeBaselinePdfY(h, yTopDown, size, isNumberingBox, lineHasScript, g)
    );
    drawUnderlineRect(leftX, yTopDown, drawnW);
  });

  page.pushOperators(popGraphicsState());
}

/**
 * Draws a single-line vector text label/watermark at `(xPt, yPt)` supporting
 * Persian/Arabic RTL shaping, English, rotation, opacity, and horizontal alignment.
 */
export async function drawVectorTextString(
  doc: PDFDocument,
  page: PDFPage,
  opts: {
    text: string;
    xPt: number;
    yPt: number;
    sizePt: number;
    fontFamily: string;
    bold?: boolean;
    italic?: boolean;
    color: { r: number; g: number; b: number };
    opacity?: number;
    rotateDeg?: number;
    align?: 'left' | 'center' | 'right';
  }
): Promise<void> {
  if (!opts.text) return;
  const chain = await resolveVectorFontChain(
    doc,
    opts.fontFamily,
    Boolean(opts.bold),
    Boolean(opts.italic)
  );
  if (chain.length === 0) return;

  const rtl = /[\u0590-\u08ff]/.test(opts.text);
  const shaped = shapeLineVectorGlyphs(opts.text, rtl, 0, [], chain, opts.sizePt, 0, 0);
  if (shaped.glyphs.length === 0) return;

  const alpha = Math.max(0, Math.min(1, opts.opacity ?? 1));
  if (alpha <= 0) return;

  const offsetX =
    opts.align === 'center'
      ? -shaped.totalWidthPt / 2
      : opts.align === 'right'
        ? -shaped.totalWidthPt
        : 0;
  const rad = ((opts.rotateDeg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(cos, sin, -sin, cos, opts.xPt, opts.yPt)
  );
  emitShapedGlyphsOperators(
    doc,
    page,
    shaped,
    offsetX,
    1,
    Boolean(opts.italic),
    { ...opts.color, alpha: 1 },
    alpha,
    () => 0
  );
  page.pushOperators(popGraphicsState());
}
