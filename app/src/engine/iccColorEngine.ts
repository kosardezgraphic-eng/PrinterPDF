/**
 * PrintStudio Pro — ICC Color Profile Detection, Binary Parser & Color-Managed sRGB Transform
 *
 * Extracts embedded ICC profiles from JPEG (multi-chunk APP2), PNG (iCCP zlib), TIFF (tag 34675),
 * PSD (imageResources.iccProfile), WebP (RIFF ICCP), and HEIC/HEIF (ISO-BMFF colr), parses
 * ICC v2 & v4 profiles (Matrix/TRC, Gray kTRC, mft1, mft2, mAB), and transforms CMYK, wide-gamut RGB,
 * Grayscale, and Lab pixels into accurate color-managed sRGB for preview, PDF export, and print.
 */

import type { ImageColorProfileInfo } from '@shared/models';
import { cmykValuesToSrgb, OFFSET_ICC_PROFILES } from './lithographyColor';
import { inspectJpeg, inspectPng } from './imageFormat';

export type IccColorSpace = 'RGB' | 'CMYK' | 'Grayscale' | 'Lab';

export type ParsedCurve =
  | { kind: 'identity' }
  | { kind: 'gamma'; gamma: number }
  | { kind: 'lut'; values: Float32Array }
  | {
      kind: 'para';
      funcType: number;
      g: number;
      a: number;
      b: number;
      c: number;
      d: number;
      e: number;
      f: number;
    };

export interface ParsedLut {
  kind: 'mft1' | 'mft2' | 'mAB';
  inChannels: number;
  outChannels: number;
  gridPoints: number[]; // length === inChannels
  inCurves?: ParsedCurve[]; // A curves (mAB) or input 1D tables (mft1/mft2)
  mCurves?: ParsedCurve[]; // M curves (mAB)
  outCurves?: ParsedCurve[]; // B curves (mAB) or output 1D tables (mft1/mft2)
  matrix?: Float64Array; // 3x3 (9) or 3x4 (12 with offsets)
  clut: Float32Array; // normalized [0..1]
}

export interface ParsedIccProfile {
  version: string;
  versionMajor: number;
  deviceClass: string;
  colorSpace: IccColorSpace;
  pcs: 'XYZ' | 'Lab' | string;
  renderingIntent: number;
  description: string;
  whitePoint?: [number, number, number];
  rXYZ?: [number, number, number];
  gXYZ?: [number, number, number];
  bXYZ?: [number, number, number];
  rTRC?: ParsedCurve;
  gTRC?: ParsedCurve;
  bTRC?: ParsedCurve;
  kTRC?: ParsedCurve;
  a2b0?: ParsedLut;
  a2b1?: ParsedLut;
  isStandardSrgb: boolean;
  standardHint?: string;
}

/* ============================================================================
 * Binary Helpers
 * ========================================================================== */

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  const end = Math.min(bytes.length, offset + length);
  for (let i = offset; i < end; i++) {
    const code = bytes[i];
    if (code === 0) break;
    if (code >= 32 && code <= 126) out += String.fromCharCode(code);
  }
  return out.trim();
}

function readRawTagSig(bytes: Uint8Array, offset: number): string {
  if (offset + 4 > bytes.length) return '';
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  if (offset + 2 > bytes.length) return 0;
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readS15Fixed16(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  const raw =
    (bytes[offset] << 24) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3];
  return raw / 65536;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function clamp255(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/* ============================================================================
 * Container ICC Extractors (JPEG, PNG, WebP, HEIC)
 * ========================================================================== */

const ICC_MARKER = [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0x00]; // "ICC_PROFILE\0"

export function extractJpegIccProfile(bytes: Uint8Array): Uint8Array | undefined {
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.byteLength;
  const chunks = new Map<number, Uint8Array>();
  let totalExpected = 0;

  let offset = 2;
  while (offset + 4 <= end) {
    while (offset < end && bytes[offset] !== 0xff) offset++;
    while (offset < end && bytes[offset] === 0xff) offset++;
    if (offset >= end) break;
    const marker = bytes[offset++];
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) continue;
    if (offset + 2 > end) break;
    const length = view.getUint16(offset, false);
    const start = offset + 2;
    if (length < 2 || start + length - 2 > end) break;
    if (marker === 0xda) break; // SOS

    if (marker === 0xe2 && length - 2 >= 14) {
      let match = true;
      for (let i = 0; i < ICC_MARKER.length; i++) {
        if (bytes[start + i] !== ICC_MARKER[i]) {
          match = false;
          break;
        }
      }
      if (match) {
        const seqNo = bytes[start + 12];
        const total = bytes[start + 13];
        if (seqNo >= 1 && total >= 1 && seqNo <= total) {
          totalExpected = Math.max(totalExpected, total);
          chunks.set(seqNo, bytes.subarray(start + 14, start + length - 2));
        }
      }
    }

    offset = start + length - 2;
  }

  if (chunks.size === 0 || totalExpected === 0) return undefined;
  const ordered: Uint8Array[] = [];
  let totalBytes = 0;
  for (let i = 1; i <= totalExpected; i++) {
    const part = chunks.get(i);
    if (!part) return undefined;
    ordered.push(part);
    totalBytes += part.length;
  }
  const out = new Uint8Array(totalBytes);
  let ptr = 0;
  for (const part of ordered) {
    out.set(part, ptr);
    ptr += part.length;
  }
  return out.length >= 128 ? out : undefined;
}

async function inflateZlibBytes(compressed: Uint8Array): Promise<Uint8Array | undefined> {
  if (!compressed || compressed.length === 0) return undefined;
  try {
    const pakoMod = (await import('pako')) as unknown as {
      default?: { inflate?: (data: Uint8Array) => Uint8Array };
      inflate?: (data: Uint8Array) => Uint8Array;
    };
    const inflateFn = pakoMod.default?.inflate ?? pakoMod.inflate;
    if (typeof inflateFn === 'function') {
      return inflateFn(compressed);
    }
  } catch {
    // Fall through to DecompressionStream
  }
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const stream = new Blob([new Uint8Array(compressed)])
        .stream()
        .pipeThrough(new DecompressionStream('deflate'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export async function extractPngIccProfile(
  bytes: Uint8Array
): Promise<{ iccBytes?: Uint8Array; profileName?: string; hasSrgbChunk: boolean }> {
  if (!bytes || bytes.length < 33) return { hasSrgbChunk: false };
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) return { hasSrgbChunk: false };

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let hasSrgbChunk = false;

  while (offset + 12 <= bytes.length) {
    const len = view.getUint32(offset, false);
    if (offset + 12 + len > bytes.length) break;
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    if (type === 'sRGB') {
      hasSrgbChunk = true;
    } else if (type === 'iCCP' && len > 3) {
      const start = offset + 8;
      const chunkEnd = start + len;
      let nulIdx = -1;
      for (let p = start; p < Math.min(chunkEnd, start + 80); p++) {
        if (bytes[p] === 0) {
          nulIdx = p;
          break;
        }
      }
      if (nulIdx > start && nulIdx + 2 < chunkEnd) {
        const profileName = readAscii(bytes, start, nulIdx - start);
        const compMethod = bytes[nulIdx + 1];
        if (compMethod === 0) {
          const iccBytes = await inflateZlibBytes(bytes.subarray(nulIdx + 2, chunkEnd));
          if (iccBytes && iccBytes.length >= 128) {
            return { iccBytes, profileName, hasSrgbChunk };
          }
        }
      }
    } else if (type === 'IDAT' || type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }

  return { hasSrgbChunk };
}

export function extractWebpIccProfile(bytes: Uint8Array): Uint8Array | undefined {
  if (
    !bytes ||
    bytes.length < 16 ||
    bytes[0] !== 0x52 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 ||
    bytes[9] !== 0x45 ||
    bytes[10] !== 0x42 ||
    bytes[11] !== 0x50
  ) {
    return undefined;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourCC = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    if (dataStart + size > bytes.length) break;
    if (fourCC === 'ICCP' && size >= 128) {
      return bytes.subarray(dataStart, dataStart + size);
    }
    offset = dataStart + size + (size & 1);
  }
  return undefined;
}

export function extractHeicColorMetadata(bytes: Uint8Array): {
  iccBytes?: Uint8Array;
  cicpPrimaries?: number;
  cicpTransfer?: number;
} {
  if (!bytes || bytes.length < 16) return {};
  const result: { iccBytes?: Uint8Array; cicpPrimaries?: number; cicpTransfer?: number } = {};

  const walkBoxes = (start: number, end: number, depth: number) => {
    if (depth > 8 || result.iccBytes) return;
    let offset = start;
    while (offset + 8 <= end) {
      let boxSize = readUint32BE(bytes, offset);
      const boxType = readRawTagSig(bytes, offset + 4);
      let headerSize = 8;
      if (boxSize === 1 && offset + 16 <= end) {
        const hi = readUint32BE(bytes, offset + 8);
        const lo = readUint32BE(bytes, offset + 12);
        boxSize = hi * 0x100000000 + lo;
        headerSize = 16;
      } else if (boxSize === 0) {
        boxSize = end - offset;
      }
      if (boxSize < headerSize || offset + boxSize > end) break;
      const bodyStart = offset + headerSize;
      const bodyEnd = offset + boxSize;

      if (boxType === 'colr' && bodyStart + 4 <= bodyEnd) {
        const colourType = readRawTagSig(bytes, bodyStart);
        if ((colourType === 'prof' || colourType === 'rICC') && bodyEnd - (bodyStart + 4) >= 128) {
          result.iccBytes = bytes.subarray(bodyStart + 4, bodyEnd);
          return;
        }
        if (colourType === 'nclx' && bodyStart + 10 <= bodyEnd) {
          result.cicpPrimaries = readUint16BE(bytes, bodyStart + 4);
          result.cicpTransfer = readUint16BE(bytes, bodyStart + 6);
        }
      } else if (boxType === 'meta') {
        // 'meta' is a FullBox with 4 bytes version/flags before child boxes
        if (bodyStart + 4 <= bodyEnd) {
          walkBoxes(bodyStart + 4, bodyEnd, depth + 1);
        }
      } else if (boxType === 'iprp' || boxType === 'ipco') {
        walkBoxes(bodyStart, bodyEnd, depth + 1);
      }

      offset += boxSize;
    }
  };

  walkBoxes(0, bytes.length, 0);
  return result;
}

/* ============================================================================
 * ICC Profile Parser (v2 & v4)
 * ========================================================================== */

function parseCurve(bytes: Uint8Array, offset: number, maxEnd: number): ParsedCurve | undefined {
  if (offset + 12 > maxEnd) return undefined;
  const sig = readRawTagSig(bytes, offset);
  if (sig === 'curv') {
    const count = readUint32BE(bytes, offset + 8);
    if (count === 0) return { kind: 'identity' };
    if (count === 1 && offset + 14 <= maxEnd) {
      const gamma = readUint16BE(bytes, offset + 12) / 256;
      return { kind: 'gamma', gamma: gamma > 0 ? gamma : 1 };
    }
    const available = Math.min(count, Math.floor((maxEnd - (offset + 12)) / 2));
    if (available < 2) return { kind: 'identity' };
    const values = new Float32Array(available);
    for (let i = 0; i < available; i++) {
      values[i] = readUint16BE(bytes, offset + 12 + i * 2) / 65535;
    }
    return { kind: 'lut', values };
  }
  if (sig === 'para' && offset + 16 <= maxEnd) {
    const funcType = readUint16BE(bytes, offset + 8);
    const paramAt = (idx: number): number =>
      offset + 12 + idx * 4 + 4 <= maxEnd ? readS15Fixed16(bytes, offset + 12 + idx * 4) : 0;
    const g = paramAt(0) || 1;
    const a = funcType >= 1 ? paramAt(1) : 1;
    const b = funcType >= 1 ? paramAt(2) : 0;
    const c = funcType >= 2 ? paramAt(3) : 0;
    const d = funcType >= 3 ? paramAt(4) : 0;
    const e = funcType >= 4 ? paramAt(5) : 0;
    const f = funcType >= 4 ? paramAt(6) : 0;
    // Notice ICC spec param order for type 2/3/4:
    // type 1: g, a, b -> c=0, d=-b/a
    // type 2: g, a, b, c -> e=c, f=c
    // type 3: g, a, b, c, d -> y = (ax+b)^g if x>=d else cx
    // type 4: g, a, b, c, d, e, f
    return { kind: 'para', funcType, g, a, b, c, d, e, f };
  }
  return undefined;
}

function evalCurve(curve: ParsedCurve | undefined, x: number): number {
  const v = clamp01(x);
  if (!curve || curve.kind === 'identity') return v;
  if (curve.kind === 'gamma') {
    return Math.pow(v, curve.gamma);
  }
  if (curve.kind === 'lut') {
    const len = curve.values.length;
    if (len === 0) return v;
    if (len === 1) return curve.values[0];
    const scaled = v * (len - 1);
    const i0 = Math.min(len - 2, Math.floor(scaled));
    const frac = scaled - i0;
    return curve.values[i0] * (1 - frac) + curve.values[i0 + 1] * frac;
  }
  const { funcType, g, a, b, c, d, e, f } = curve;
  if (funcType === 0) return Math.pow(v, g);
  if (funcType === 1) {
    const thr = a !== 0 ? -b / a : 0;
    return v >= thr ? Math.pow(Math.max(0, a * v + b), g) : 0;
  }
  if (funcType === 2) {
    const thr = a !== 0 ? -b / a : 0;
    return v >= thr ? Math.pow(Math.max(0, a * v + b), g) + c : c;
  }
  if (funcType === 3) {
    return v >= d ? Math.pow(Math.max(0, a * v + b), g) : c * v;
  }
  if (funcType === 4) {
    return v >= d ? Math.pow(Math.max(0, a * v + b), g) + e : c * v + f;
  }
  return v;
}

function curveByteLength(bytes: Uint8Array, offset: number, maxEnd: number): number {
  if (offset + 12 > maxEnd) return 0;
  const sig = readRawTagSig(bytes, offset);
  let len = 0;
  if (sig === 'curv') {
    const count = readUint32BE(bytes, offset + 8);
    len = 12 + count * 2;
  } else if (sig === 'para') {
    const funcType = readUint16BE(bytes, offset + 8);
    const paramCounts = [1, 3, 4, 5, 7];
    const pCount = paramCounts[funcType] ?? 1;
    len = 12 + pCount * 4;
  }
  // Curves in mAB/mBA are padded to 4-byte boundaries
  return len > 0 ? (len + 3) & ~3 : 0;
}

function parseLut(bytes: Uint8Array, offset: number, size: number): ParsedLut | undefined {
  const maxEnd = Math.min(bytes.length, offset + size);
  if (offset + 48 > maxEnd) return undefined;
  const sig = readRawTagSig(bytes, offset);

  if (sig === 'mft1' || sig === 'mft2') {
    const inChannels = bytes[offset + 8];
    const outChannels = bytes[offset + 9];
    const gridPt = bytes[offset + 10];
    if (inChannels < 1 || inChannels > 8 || outChannels < 1 || outChannels > 8 || gridPt < 2) {
      return undefined;
    }

    const matrix = new Float64Array(9);
    for (let i = 0; i < 9; i++) {
      matrix[i] = readS15Fixed16(bytes, offset + 12 + i * 4);
    }

    const is16 = sig === 'mft2';
    const inEntries = is16 ? Math.max(2, readUint16BE(bytes, offset + 48)) : 256;
    const outEntries = is16 ? Math.max(2, readUint16BE(bytes, offset + 50)) : 256;
    let ptr = is16 ? offset + 52 : offset + 48;

    const readVal = (pos: number): number =>
      is16 ? readUint16BE(bytes, pos) / 65535 : bytes[pos] / 255;
    const step = is16 ? 2 : 1;

    const inCurves: ParsedCurve[] = [];
    for (let ch = 0; ch < inChannels; ch++) {
      const values = new Float32Array(inEntries);
      for (let i = 0; i < inEntries; i++) {
        if (ptr + step > maxEnd) return undefined;
        values[i] = readVal(ptr);
        ptr += step;
      }
      inCurves.push({ kind: 'lut', values });
    }

    let clutCount = outChannels;
    const gridPoints: number[] = [];
    for (let ch = 0; ch < inChannels; ch++) {
      clutCount *= gridPt;
      gridPoints.push(gridPt);
    }
    if (clutCount > 4_000_000 || ptr + clutCount * step > maxEnd) return undefined;
    const clut = new Float32Array(clutCount);
    for (let i = 0; i < clutCount; i++) {
      clut[i] = readVal(ptr);
      ptr += step;
    }

    const outCurves: ParsedCurve[] = [];
    for (let ch = 0; ch < outChannels; ch++) {
      const values = new Float32Array(outEntries);
      for (let i = 0; i < outEntries; i++) {
        if (ptr + step > maxEnd) break;
        values[i] = readVal(ptr);
        ptr += step;
      }
      outCurves.push({ kind: 'lut', values });
    }

    return {
      kind: sig,
      inChannels,
      outChannels,
      gridPoints,
      inCurves,
      outCurves,
      matrix,
      clut,
    };
  }

  if (sig === 'mAB ' && offset + 32 <= maxEnd) {
    const inChannels = bytes[offset + 8];
    const outChannels = bytes[offset + 9];
    if (inChannels < 1 || inChannels > 8 || outChannels < 1 || outChannels > 8) {
      return undefined;
    }

    const bCurveOff = readUint32BE(bytes, offset + 12);
    const matOff = readUint32BE(bytes, offset + 16);
    const mCurveOff = readUint32BE(bytes, offset + 20);
    const clutOff = readUint32BE(bytes, offset + 24);
    const aCurveOff = readUint32BE(bytes, offset + 28);

    const parseCurveArray = (relOff: number, count: number): ParsedCurve[] | undefined => {
      if (!relOff) return undefined;
      let ptr = offset + relOff;
      const curves: ParsedCurve[] = [];
      for (let i = 0; i < count; i++) {
        const c = parseCurve(bytes, ptr, maxEnd);
        const cLen = curveByteLength(bytes, ptr, maxEnd);
        if (!c || cLen <= 0) return undefined;
        curves.push(c);
        ptr += cLen;
      }
      return curves;
    };

    const inCurves = parseCurveArray(aCurveOff, inChannels);
    const mCurves = parseCurveArray(mCurveOff, outChannels);
    const outCurves = parseCurveArray(bCurveOff, outChannels);

    let matrix: Float64Array | undefined;
    if (matOff && offset + matOff + 48 <= maxEnd) {
      matrix = new Float64Array(12);
      for (let i = 0; i < 12; i++) {
        matrix[i] = readS15Fixed16(bytes, offset + matOff + i * 4);
      }
    }

    if (!clutOff || offset + clutOff + 20 > maxEnd) {
      return undefined;
    }
    const gridPoints: number[] = [];
    let clutCount = outChannels;
    for (let ch = 0; ch < inChannels; ch++) {
      const gp = bytes[offset + clutOff + ch];
      if (gp < 2) return undefined;
      gridPoints.push(gp);
      clutCount *= gp;
    }
    const precision = bytes[offset + clutOff + 16];
    const step = precision === 2 ? 2 : 1;
    let ptr = offset + clutOff + 20;
    if (clutCount > 4_000_000 || ptr + clutCount * step > maxEnd) return undefined;
    const clut = new Float32Array(clutCount);
    for (let i = 0; i < clutCount; i++) {
      clut[i] = step === 2 ? readUint16BE(bytes, ptr) / 65535 : bytes[ptr] / 255;
      ptr += step;
    }

    return {
      kind: 'mAB',
      inChannels,
      outChannels,
      gridPoints,
      inCurves,
      mCurves,
      outCurves,
      matrix,
      clut,
    };
  }

  return undefined;
}

/** Multi-linear interpolation across 1D..4D CLUTs (fast stack/unrolled 4D path for CMYK). */
function evalClut(lut: ParsedLut, inputs: number[]): number[] {
  const { inChannels, outChannels, gridPoints, clut } = lut;
  if (inChannels === 4) {
    const g0 = gridPoints[0];
    const g1 = gridPoints[1];
    const g2 = gridPoints[2];
    const g3 = gridPoints[3];
    const x0 = clamp01(inputs[0]) * (g0 - 1);
    const x1 = clamp01(inputs[1]) * (g1 - 1);
    const x2 = clamp01(inputs[2]) * (g2 - 1);
    const x3 = clamp01(inputs[3]) * (g3 - 1);

    const i0 = Math.min(g0 - 2, Math.floor(x0));
    const i1 = Math.min(g1 - 2, Math.floor(x1));
    const i2 = Math.min(g2 - 2, Math.floor(x2));
    const i3 = Math.min(g3 - 2, Math.floor(x3));

    const f0 = x0 - i0;
    const f1 = x1 - i1;
    const f2 = x2 - i2;
    const f3 = x3 - i3;

    const s3 = outChannels;
    const s2 = g3 * s3;
    const s1 = g2 * s2;
    const s0 = g1 * s1;
    const base = i0 * s0 + i1 * s1 + i2 * s2 + i3 * s3;

    const w0a = 1 - f0;
    const w1a = 1 - f1;
    const w2a = 1 - f2;
    const w3a = 1 - f3;

    const out = new Array<number>(outChannels).fill(0);
    for (let o = 0; o < outChannels; o++) {
      const p = base + o;
      const c000 = clut[p] * w3a + clut[p + s3] * f3;
      const c001 = clut[p + s2] * w3a + clut[p + s2 + s3] * f3;
      const c010 = clut[p + s1] * w3a + clut[p + s1 + s3] * f3;
      const c011 = clut[p + s1 + s2] * w3a + clut[p + s1 + s2 + s3] * f3;
      const c100 = clut[p + s0] * w3a + clut[p + s0 + s3] * f3;
      const c101 = clut[p + s0 + s2] * w3a + clut[p + s0 + s2 + s3] * f3;
      const c110 = clut[p + s0 + s1] * w3a + clut[p + s0 + s1 + s3] * f3;
      const c111 = clut[p + s0 + s1 + s2] * w3a + clut[p + s0 + s1 + s2 + s3] * f3;

      const c00 = c000 * w2a + c001 * f2;
      const c01 = c010 * w2a + c011 * f2;
      const c10 = c100 * w2a + c101 * f2;
      const c11 = c110 * w2a + c111 * f2;

      const c0 = c00 * w1a + c01 * f1;
      const c1 = c10 * w1a + c11 * f1;
      out[o] = c0 * w0a + c1 * f0;
    }
    return out;
  }

  if (inChannels === 3) {
    const g0 = gridPoints[0];
    const g1 = gridPoints[1];
    const g2 = gridPoints[2];
    const x0 = clamp01(inputs[0]) * (g0 - 1);
    const x1 = clamp01(inputs[1]) * (g1 - 1);
    const x2 = clamp01(inputs[2]) * (g2 - 1);
    const i0 = Math.min(g0 - 2, Math.floor(x0));
    const i1 = Math.min(g1 - 2, Math.floor(x1));
    const i2 = Math.min(g2 - 2, Math.floor(x2));
    const f0 = x0 - i0;
    const f1 = x1 - i1;
    const f2 = x2 - i2;
    const s2 = outChannels;
    const s1 = g2 * s2;
    const s0 = g1 * s1;
    const base = i0 * s0 + i1 * s1 + i2 * s2;
    const w0a = 1 - f0;
    const w1a = 1 - f1;
    const w2a = 1 - f2;
    const out = new Array<number>(outChannels).fill(0);
    for (let o = 0; o < outChannels; o++) {
      const p = base + o;
      const c00 = clut[p] * w2a + clut[p + s2] * f2;
      const c01 = clut[p + s1] * w2a + clut[p + s1 + s2] * f2;
      const c10 = clut[p + s0] * w2a + clut[p + s0 + s2] * f2;
      const c11 = clut[p + s0 + s1] * w2a + clut[p + s0 + s1 + s2] * f2;
      out[o] = (c00 * w1a + c01 * f1) * w0a + (c10 * w1a + c11 * f1) * f0;
    }
    return out;
  }

  // Generic N-dimensional interpolation
  const idx = new Int32Array(inChannels);
  const frac = new Float64Array(inChannels);
  const stride = new Int32Array(inChannels);
  let accStride = outChannels;
  for (let ch = inChannels - 1; ch >= 0; ch--) {
    stride[ch] = accStride;
    accStride *= gridPoints[ch];
    const scaled = clamp01(inputs[ch]) * (gridPoints[ch] - 1);
    idx[ch] = Math.min(gridPoints[ch] - 2, Math.floor(scaled));
    frac[ch] = scaled - idx[ch];
  }
  const corners = 1 << inChannels;
  const out = new Array<number>(outChannels).fill(0);
  for (let mask = 0; mask < corners; mask++) {
    let offset = 0;
    let weight = 1;
    for (let ch = 0; ch < inChannels; ch++) {
      const hi = (mask >> ch) & 1;
      offset += (idx[ch] + hi) * stride[ch];
      weight *= hi ? frac[ch] : 1 - frac[ch];
    }
    for (let o = 0; o < outChannels; o++) {
      out[o] += clut[offset + o] * weight;
    }
  }
  return out;
}

function evalLut(lut: ParsedLut, inputs: number[]): number[] {
  let ch = new Array<number>(lut.inChannels);
  for (let i = 0; i < lut.inChannels; i++) {
    const raw = inputs[i] ?? 0;
    ch[i] = lut.inCurves ? evalCurve(lut.inCurves[i], raw) : clamp01(raw);
  }

  // In mft1/mft2 the 3x3 matrix is applied before input tables ONLY for 3-channel XYZ inputs;
  // for 4-channel CMYK profiles the matrix is identity and ignored. In mAB, matrix is after M curves.
  if (lut.kind !== 'mAB' && lut.matrix && lut.inChannels === 3 && lut.matrix.length >= 9) {
    const m = lut.matrix;
    const x = ch[0];
    const y = ch[1];
    const z = ch[2];
    const isIdentity =
      Math.abs(m[0] - 1) < 1e-4 &&
      Math.abs(m[4] - 1) < 1e-4 &&
      Math.abs(m[8] - 1) < 1e-4 &&
      Math.abs(m[1]) < 1e-4 &&
      Math.abs(m[2]) < 1e-4 &&
      Math.abs(m[3]) < 1e-4 &&
      Math.abs(m[5]) < 1e-4 &&
      Math.abs(m[6]) < 1e-4 &&
      Math.abs(m[7]) < 1e-4;
    if (!isIdentity) {
      ch = [
        m[0] * x + m[1] * y + m[2] * z,
        m[3] * x + m[4] * y + m[5] * z,
        m[6] * x + m[7] * y + m[8] * z,
      ];
    }
  }

  let out = evalClut(lut, ch);

  if (lut.kind === 'mAB' && lut.mCurves && out.length >= 3) {
    out = out.map((v, idx) => evalCurve(lut.mCurves![idx], v));
  }

  if (lut.kind === 'mAB' && lut.matrix && lut.matrix.length >= 12 && out.length >= 3) {
    const m = lut.matrix;
    const x = out[0];
    const y = out[1];
    const z = out[2];
    out = [
      m[0] * x + m[1] * y + m[2] * z + m[9],
      m[3] * x + m[4] * y + m[5] * z + m[10],
      m[6] * x + m[7] * y + m[8] * z + m[11],
    ];
  }

  if (lut.outCurves) {
    out = out.map((v, idx) => evalCurve(lut.outCurves![idx], v));
  }
  return out;
}

/* ============================================================================
 * PCS (XYZ D50 / Lab D50) -> Linear sRGB & sRGB
 * ========================================================================== */

function xyzD50ToLinearSrgb(x: number, y: number, z: number): [number, number, number] {
  // Bradford D50 [0.9642, 1.0000, 0.8249] -> D65 [0.95047, 1.00000, 1.08883] * XYZ_D65->sRGB
  const r = 3.1338561 * x - 1.6168667 * y - 0.4906146 * z;
  const g = -0.9787684 * x + 1.9161415 * y + 0.033454 * z;
  const b = 0.0719453 * x - 0.2289914 * y + 1.4052427 * z;
  return [r, g, b];
}

const LAB_DELTA = 6 / 29;
const LAB_F_SCALE = 3 * LAB_DELTA * LAB_DELTA; // 108/841
const LAB_OFFSET = 4 / 29; // 16/116

function labFInv(t: number): number {
  return t > LAB_DELTA ? t * t * t : LAB_F_SCALE * (t - LAB_OFFSET);
}

function labD50ToXyzD50(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;
  return [0.9642 * labFInv(fx), 1.0 * labFInv(fy), 0.8249 * labFInv(fz)];
}

function linearToSrgbByte(lin: number): number {
  const c = clamp01(lin);
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return clamp255(s * 255);
}

function pcsNormalizedToSrgb(
  pcs: string,
  lutKind: ParsedLut['kind'],
  v0: number,
  v1: number,
  v2: number
): [number, number, number] {
  let x: number;
  let y: number;
  let z: number;
  if (pcs === 'Lab') {
    let L: number;
    let a: number;
    let b: number;
    if (lutKind === 'mft2') {
      // ICC v2 16-bit CIELAB PCS encoding: 0x0000..0xff00 -> 0..100, 0x8000 -> 0
      L = v0 * (65535 / 65280) * 100;
      a = v1 * (65535 / 256) - 128;
      b = v2 * (65535 / 256) - 128;
    } else {
      // ICC v4 (mAB) & 8-bit (mft1) CIELAB PCS encoding: 0..1 -> 0..100, 0..255 - 128
      L = v0 * 100;
      a = v1 * 255 - 128;
      b = v2 * 255 - 128;
    }
    [x, y, z] = labD50ToXyzD50(L, a, b);
  } else {
    // ICC XYZ PCS encoding (u1Fixed15: 0x8000 = 1.0)
    const scale = lutKind === 'mft1' ? 255 / 128 : 65535 / 32768;
    x = v0 * scale;
    y = v1 * scale;
    z = v2 * scale;
  }
  const [rl, gl, bl] = xyzD50ToLinearSrgb(x, y, z);
  return [linearToSrgbByte(rl), linearToSrgbByte(gl), linearToSrgbByte(bl)];
}

function detectStandardProfileHint(description: string, profile: Partial<ParsedIccProfile>): {
  isStandardSrgb: boolean;
  standardHint?: string;
} {
  const desc = (description || '').toLowerCase();
  if (profile.colorSpace === 'RGB') {
    if (
      /\bsrgb\b/.test(desc) &&
      !desc.includes('linear') &&
      !desc.includes('scrgb') &&
      !desc.includes('p3') &&
      !desc.includes('adobe')
    ) {
      return { isStandardSrgb: true, standardHint: 'sRGB' };
    }
    if (desc.includes('display p3') || desc.includes('p3 d65') || desc.includes('apple p3')) {
      return { isStandardSrgb: false, standardHint: 'Display P3' };
    }
    if (desc.includes('adobe rgb') || desc.includes('adobergb') || desc.includes('adobe (1998)')) {
      return { isStandardSrgb: false, standardHint: 'Adobe RGB (1998)' };
    }
    if (desc.includes('prophoto') || desc.includes('romm')) {
      return { isStandardSrgb: false, standardHint: 'ProPhoto RGB' };
    }
    // Check D50-adapted sRGB primaries numerically even when description tag is generic/blank
    if (profile.rXYZ && profile.gXYZ && profile.bXYZ && profile.rTRC && !profile.a2b0) {
      const close = (a: [number, number, number], b: [number, number, number]) =>
        Math.abs(a[0] - b[0]) < 0.018 &&
        Math.abs(a[1] - b[1]) < 0.018 &&
        Math.abs(a[2] - b[2]) < 0.018;
      if (
        close(profile.rXYZ, [0.4361, 0.2225, 0.0139]) &&
        close(profile.gXYZ, [0.3851, 0.7169, 0.0971]) &&
        close(profile.bXYZ, [0.1431, 0.0606, 0.7141])
      ) {
        const mid = evalCurve(profile.rTRC, 0.5);
        if (Math.abs(mid - 0.214) < 0.03) {
          return { isStandardSrgb: true, standardHint: 'sRGB' };
        }
      }
    }
    return { isStandardSrgb: false };
  }

  if (profile.colorSpace === 'CMYK') {
    if (desc.includes('fogra39') || desc.includes('iso coated v2')) {
      return { isStandardSrgb: false, standardHint: 'ISO Coated v2 (FOGRA39)' };
    }
    if (desc.includes('fogra51') || desc.includes('pso coated v3')) {
      return { isStandardSrgb: false, standardHint: 'PSO Coated v3 (FOGRA51)' };
    }
    if (desc.includes('swop')) {
      return { isStandardSrgb: false, standardHint: 'US Web Coated (SWOP)' };
    }
    if (desc.includes('gracol')) {
      return { isStandardSrgb: false, standardHint: 'GRACoL 2013' };
    }
    if (desc.includes('japan color')) {
      return { isStandardSrgb: false, standardHint: 'Japan Color' };
    }
  }

  return { isStandardSrgb: false };
}

function readMlucText(bytes: Uint8Array, tagOffset: number, tagSize: number): string {
  const maxEnd = Math.min(bytes.length, tagOffset + tagSize);
  if (tagOffset + 28 > maxEnd) return '';
  const recCount = Math.min(32, readUint32BE(bytes, tagOffset + 8));
  const recLen = readUint32BE(bytes, tagOffset + 12);
  let best = '';
  for (let i = 0; i < recCount; i++) {
    const recOff = tagOffset + 16 + i * (recLen || 12);
    if (recOff + 12 > maxEnd) break;
    const langCode = readRawTagSig(bytes, recOff);
    const strLen = readUint32BE(bytes, recOff + 4);
    const strOff = readUint32BE(bytes, recOff + 8);
    const start = tagOffset + strOff;
    const end = Math.min(maxEnd, start + strLen);
    if (end <= start) continue;
    let decoded = '';
    if (typeof TextDecoder !== 'undefined') {
      try {
        decoded = new TextDecoder('utf-16be').decode(bytes.subarray(start, end));
      } catch {
        decoded = '';
      }
    }
    if (!decoded) {
      for (let p = start; p + 1 < end; p += 2) {
        const ch = (bytes[p] << 8) | bytes[p + 1];
        if (ch >= 32) decoded += String.fromCharCode(ch);
      }
    }
    decoded = decoded.replace(/\u0000+$/g, '').trim();
    if (!decoded) continue;
    if (!best || langCode === 'enUS') {
      best = decoded;
      if (langCode === 'enUS') break;
    }
  }
  return best;
}

export function parseIccProfile(bytes: Uint8Array): ParsedIccProfile | undefined {
  if (!bytes || bytes.length < 132) return undefined;
  const acsp = readRawTagSig(bytes, 36);
  if (acsp !== 'acsp') return undefined;

  const versionMajor = bytes[8];
  const versionMinor = (bytes[9] >> 4) & 0x0f;
  const version = `${versionMajor}.${versionMinor}`;
  const deviceClass = readRawTagSig(bytes, 12);
  const rawCs = readAscii(bytes, 16, 4);
  const pcs = readAscii(bytes, 20, 4) || 'XYZ';
  const renderingIntent = readUint32BE(bytes, 64) & 0xffff;

  const colorSpace: IccColorSpace =
    rawCs === 'CMYK'
      ? 'CMYK'
      : rawCs === 'GRAY'
        ? 'Grayscale'
        : rawCs === 'Lab'
          ? 'Lab'
          : 'RGB';

  const tagCount = Math.min(256, readUint32BE(bytes, 128));
  let description = '';
  let whitePoint: [number, number, number] | undefined;
  let rXYZ: [number, number, number] | undefined;
  let gXYZ: [number, number, number] | undefined;
  let bXYZ: [number, number, number] | undefined;
  let rTRC: ParsedCurve | undefined;
  let gTRC: ParsedCurve | undefined;
  let bTRC: ParsedCurve | undefined;
  let kTRC: ParsedCurve | undefined;
  let a2b0: ParsedLut | undefined;
  let a2b1: ParsedLut | undefined;

  const readXyzTag = (off: number, size: number): [number, number, number] | undefined => {
    if (size < 20 || off + 20 > bytes.length) return undefined;
    return [
      readS15Fixed16(bytes, off + 8),
      readS15Fixed16(bytes, off + 12),
      readS15Fixed16(bytes, off + 16),
    ];
  };

  for (let i = 0; i < tagCount; i++) {
    const entryOff = 132 + i * 12;
    if (entryOff + 12 > bytes.length) break;
    const tagSig = readRawTagSig(bytes, entryOff);
    const tagOffset = readUint32BE(bytes, entryOff + 4);
    const tagSize = readUint32BE(bytes, entryOff + 8);
    if (tagOffset + tagSize > bytes.length || tagSize < 12) continue;

    if (tagSig === 'desc') {
      const tagType = readRawTagSig(bytes, tagOffset);
      if (tagType === 'desc' && tagSize >= 12) {
        const strLen = readUint32BE(bytes, tagOffset + 8);
        const text = readAscii(bytes, tagOffset + 12, Math.min(strLen, tagSize - 12));
        if (text) description = text;
      } else if (tagType === 'mluc') {
        const text = readMlucText(bytes, tagOffset, tagSize);
        if (text) description = text;
      }
    } else if (tagSig === 'wtpt') {
      whitePoint = readXyzTag(tagOffset, tagSize);
    } else if (tagSig === 'rXYZ') {
      rXYZ = readXyzTag(tagOffset, tagSize);
    } else if (tagSig === 'gXYZ') {
      gXYZ = readXyzTag(tagOffset, tagSize);
    } else if (tagSig === 'bXYZ') {
      bXYZ = readXyzTag(tagOffset, tagSize);
    } else if (tagSig === 'rTRC') {
      rTRC = parseCurve(bytes, tagOffset, tagOffset + tagSize);
    } else if (tagSig === 'gTRC') {
      gTRC = parseCurve(bytes, tagOffset, tagOffset + tagSize);
    } else if (tagSig === 'bTRC') {
      bTRC = parseCurve(bytes, tagOffset, tagOffset + tagSize);
    } else if (tagSig === 'kTRC') {
      kTRC = parseCurve(bytes, tagOffset, tagOffset + tagSize);
    } else if (tagSig === 'A2B0') {
      a2b0 = parseLut(bytes, tagOffset, tagSize);
    } else if (tagSig === 'A2B1') {
      a2b1 = parseLut(bytes, tagOffset, tagSize);
    }
  }

  const partial: Partial<ParsedIccProfile> = {
    colorSpace,
    rXYZ,
    gXYZ,
    bXYZ,
    rTRC,
    a2b0,
  };
  const hint = detectStandardProfileHint(description, partial);

  return {
    version,
    versionMajor,
    deviceClass,
    colorSpace,
    pcs,
    renderingIntent,
    description: description || hint.standardHint || `${colorSpace} ICC v${version}`,
    whitePoint,
    rXYZ,
    gXYZ,
    bXYZ,
    rTRC,
    gTRC,
    bTRC,
    kTRC,
    a2b0,
    a2b1,
    isStandardSrgb: hint.isStandardSrgb,
    standardHint: hint.standardHint,
  };
}

/* ============================================================================
 * Color-Managed Pixel Conversion Pipelines -> sRGB RGBA
 * ========================================================================== */

/**
 * Converts CMYK pixels (either 8-bit 0..255 or 16-bit 0..65535) to color-managed sRGB RGBA.
 * Uses the embedded ICC profile's A2B0/A2B1 LUT when present, and falls back to calibrated
 * offset press ink transmittance (FOGRA39) instead of naive (1-C)*(1-K).
 */
export function convertCmykToSrgbRgba(
  samples: Uint8Array | Uint16Array,
  width: number,
  height: number,
  options: {
    iccProfile?: ParsedIccProfile;
    invertedAdobe?: boolean;
    bitsPerChannel?: 8 | 16;
    channelsPerPixel?: number; // 4 (CMYK) or >=5 (CMYK + Alpha + optional spots)
    hasAlpha?: boolean;
    unpremultiplyWhite?: boolean;
  } = {}
): Uint8ClampedArray {
  const pixelCount = Math.max(1, width * height);
  const out = new Uint8ClampedArray(pixelCount * 4);
  const bits = options.bitsPerChannel ?? (samples instanceof Uint16Array ? 16 : 8);
  const maxVal = bits === 16 ? 65535 : 255;
  const stride = Math.max(4, options.channelsPerPixel ?? 4);
  const hasAlpha = Boolean(options.hasAlpha && stride >= 5);
  const inverted = Boolean(options.invertedAdobe);
  const unpremul = Boolean(options.unpremultiplyWhite && hasAlpha);

  const prof = options.iccProfile;
  const lut = prof?.colorSpace === 'CMYK' ? prof.a2b1 ?? prof.a2b0 : undefined;
  const pcs = prof?.pcs ?? 'Lab';

  // Exact 262,144-entry direct-mapped cache keyed by packed (C8<<24)|(M8<<16)|(Y8<<8)|K8
  // Eliminates redundant 4D quad-linear LUT evaluations on repeated CMYK colors with zero quantization error.
  const CACHE_MASK = 0x3ffff;
  const cacheKeys = new Uint32Array(CACHE_MASK + 1);
  const cacheVals = new Uint32Array(CACHE_MASK + 1);
  cacheKeys.fill(0xffffffff);

  const toInk01 = (raw: number, alpha01: number): number => {
    let ink = inverted ? 1 - raw / maxVal : raw / maxVal;
    if (unpremul && alpha01 > 0 && alpha01 < 0.999) {
      ink = clamp01(ink / alpha01);
    }
    return clamp01(ink);
  };

  for (let i = 0; i < pixelCount; i++) {
    const srcOff = i * stride;
    const dstOff = i * 4;
    if (srcOff + 3 >= samples.length) break;

    const alpha01 = hasAlpha && srcOff + 4 < samples.length ? clamp01(samples[srcOff + 4] / maxVal) : 1;
    const c01 = toInk01(samples[srcOff], alpha01);
    const m01 = toInk01(samples[srcOff + 1], alpha01);
    const y01 = toInk01(samples[srcOff + 2], alpha01);
    const k01 = toInk01(samples[srcOff + 3], alpha01);

    let r: number;
    let g: number;
    let b: number;

    if (bits === 8 && !unpremul) {
      const c8 = Math.round(c01 * 255) & 0xff;
      const m8 = Math.round(m01 * 255) & 0xff;
      const y8 = Math.round(y01 * 255) & 0xff;
      const k8 = Math.round(k01 * 255) & 0xff;
      const key = ((c8 << 24) | (m8 << 16) | (y8 << 8) | k8) >>> 0;
      const slot = (((c8 * 73856093) ^ (m8 * 19349663) ^ (y8 * 83492791) ^ (k8 * 2654435761)) >>> 0) & CACHE_MASK;

      if (cacheKeys[slot] === key && key !== 0xffffffff) {
        const packed = cacheVals[slot];
        r = (packed >>> 16) & 0xff;
        g = (packed >>> 8) & 0xff;
        b = packed & 0xff;
      } else {
        if (lut && lut.inChannels === 4 && lut.outChannels >= 3) {
          const pcsOut = evalLut(lut, [c01, m01, y01, k01]);
          [r, g, b] = pcsNormalizedToSrgb(pcs, lut.kind, pcsOut[0], pcsOut[1], pcsOut[2]);
        } else {
          [r, g, b] = cmykValuesToSrgb(
            c01 * 100,
            m01 * 100,
            y01 * 100,
            k01 * 100,
            OFFSET_ICC_PROFILES.FOGRA39
          );
        }
        if (key !== 0xffffffff) {
          cacheKeys[slot] = key;
          cacheVals[slot] = (r << 16) | (g << 8) | b;
        }
      }
    } else if (lut && lut.inChannels === 4 && lut.outChannels >= 3) {
      const pcsOut = evalLut(lut, [c01, m01, y01, k01]);
      [r, g, b] = pcsNormalizedToSrgb(pcs, lut.kind, pcsOut[0], pcsOut[1], pcsOut[2]);
    } else {
      [r, g, b] = cmykValuesToSrgb(
        c01 * 100,
        m01 * 100,
        y01 * 100,
        k01 * 100,
        OFFSET_ICC_PROFILES.FOGRA39
      );
    }

    out[dstOff] = r;
    out[dstOff + 1] = g;
    out[dstOff + 2] = b;
    out[dstOff + 3] = clamp255(alpha01 * 255);
  }

  return out;
}

/**
 * Converts wide-gamut / non-sRGB ICC-tagged RGBA pixels (Adobe RGB, Display P3, ProPhoto RGB,
 * or 3D-LUT RGB profiles) into sRGB RGBA.
 */
export function convertRgbRgbaWithIcc(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  iccProfile: ParsedIccProfile
): Uint8ClampedArray {
  if (iccProfile.isStandardSrgb) {
    return rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba);
  }
  const pixelCount = Math.max(1, width * height);
  const out = new Uint8ClampedArray(pixelCount * 4);

  const hasMatrixTrc = Boolean(
    iccProfile.rXYZ && iccProfile.gXYZ && iccProfile.bXYZ && iccProfile.rTRC
  );
  const lut = iccProfile.colorSpace === 'RGB' ? iccProfile.a2b1 ?? iccProfile.a2b0 : undefined;

  if (!hasMatrixTrc && !lut) {
    out.set(rgba.subarray(0, out.length));
    return out;
  }

  // Precompute 256-entry TRC LUTs for Matrix/TRC speed
  let rTrcLut: Float32Array | undefined;
  let gTrcLut: Float32Array | undefined;
  let bTrcLut: Float32Array | undefined;
  let m00 = 0, m01 = 0, m02 = 0;
  let m10 = 0, m11 = 0, m12 = 0;
  let m20 = 0, m21 = 0, m22 = 0;

  if (hasMatrixTrc && iccProfile.rXYZ && iccProfile.gXYZ && iccProfile.bXYZ) {
    rTrcLut = new Float32Array(256);
    gTrcLut = new Float32Array(256);
    bTrcLut = new Float32Array(256);
    const rC = iccProfile.rTRC!;
    const gC = iccProfile.gTRC ?? rC;
    const bC = iccProfile.bTRC ?? rC;
    for (let v = 0; v < 256; v++) {
      const f = v / 255;
      rTrcLut[v] = evalCurve(rC, f);
      gTrcLut[v] = evalCurve(gC, f);
      bTrcLut[v] = evalCurve(bC, f);
    }

    // Compose (RGB_lin -> XYZ_D50) with (XYZ_D50 -> sRGB_lin) into one 3x3 matrix
    const [rx, ry, rz] = iccProfile.rXYZ;
    const [gx, gy, gz] = iccProfile.gXYZ;
    const [bx, by, bz] = iccProfile.bXYZ;
    const [sr0, sg0, sb0] = xyzD50ToLinearSrgb(rx, ry, rz);
    const [sr1, sg1, sb1] = xyzD50ToLinearSrgb(gx, gy, gz);
    const [sr2, sg2, sb2] = xyzD50ToLinearSrgb(bx, by, bz);
    m00 = sr0; m01 = sr1; m02 = sr2;
    m10 = sg0; m11 = sg1; m12 = sg2;
    m20 = sb0; m21 = sb1; m22 = sb2;
  }

  for (let i = 0; i < pixelCount; i++) {
    const off = i * 4;
    if (off + 3 >= rgba.length) break;
    const r8 = rgba[off];
    const g8 = rgba[off + 1];
    const b8 = rgba[off + 2];

    if (rTrcLut && gTrcLut && bTrcLut) {
      const rl = rTrcLut[r8];
      const gl = gTrcLut[g8];
      const bl = bTrcLut[b8];
      out[off] = linearToSrgbByte(m00 * rl + m01 * gl + m02 * bl);
      out[off + 1] = linearToSrgbByte(m10 * rl + m11 * gl + m12 * bl);
      out[off + 2] = linearToSrgbByte(m20 * rl + m21 * gl + m22 * bl);
    } else if (lut && lut.inChannels === 3 && lut.outChannels >= 3) {
      const pcsOut = evalLut(lut, [r8 / 255, g8 / 255, b8 / 255]);
      const [sr, sg, sb] = pcsNormalizedToSrgb(
        iccProfile.pcs,
        lut.kind,
        pcsOut[0],
        pcsOut[1],
        pcsOut[2]
      );
      out[off] = sr;
      out[off + 1] = sg;
      out[off + 2] = sb;
    } else {
      out[off] = r8;
      out[off + 1] = g8;
      out[off + 2] = b8;
    }
    out[off + 3] = rgba[off + 3];
  }

  return out;
}

/**
 * Converts Lab-tagged RGBA (or 8-bit/16-bit Lab) into sRGB RGBA.
 */
export function convertLabSamplesToSrgbRgba(
  samples: Uint8Array | Uint16Array,
  width: number,
  height: number,
  channelsPerPixel = 3,
  bitsPerChannel: 8 | 16 = samples instanceof Uint16Array ? 16 : 8
): Uint8ClampedArray {
  const pixelCount = Math.max(1, width * height);
  const out = new Uint8ClampedArray(pixelCount * 4);
  const maxVal = bitsPerChannel === 16 ? 65535 : 255;

  for (let i = 0; i < pixelCount; i++) {
    const srcOff = i * channelsPerPixel;
    const dstOff = i * 4;
    if (srcOff + 2 >= samples.length) break;

    const L = (samples[srcOff] / maxVal) * 100;
    // Signed or +128 biased a*, b*
    const rawA = samples[srcOff + 1];
    const rawB = samples[srcOff + 2];
    const half = bitsPerChannel === 16 ? 32768 : 128;
    const a = ((rawA >= half ? rawA - maxVal - 1 : rawA) / maxVal) * 255;
    const b = ((rawB >= half ? rawB - maxVal - 1 : rawB) / maxVal) * 255;
    const [x, y, z] = labD50ToXyzD50(L, a, b);
    const [rl, gl, bl] = xyzD50ToLinearSrgb(x, y, z);
    out[dstOff] = linearToSrgbByte(rl);
    out[dstOff + 1] = linearToSrgbByte(gl);
    out[dstOff + 2] = linearToSrgbByte(bl);
    out[dstOff + 3] =
      channelsPerPixel >= 4 && srcOff + 3 < samples.length
        ? clamp255((samples[srcOff + 3] / maxVal) * 255)
        : 255;
  }

  return out;
}

/**
 * Converts Grayscale samples with an optional Gray ICC kTRC curve into sRGB RGBA.
 */
export function convertGrayToSrgbRgba(
  samples: Uint8Array | Uint16Array,
  width: number,
  height: number,
  options: {
    iccProfile?: ParsedIccProfile;
    bitsPerChannel?: 8 | 16;
    channelsPerPixel?: number;
    invertedWhiteIsZero?: boolean;
  } = {}
): Uint8ClampedArray {
  const pixelCount = Math.max(1, width * height);
  const out = new Uint8ClampedArray(pixelCount * 4);
  const bits = options.bitsPerChannel ?? (samples instanceof Uint16Array ? 16 : 8);
  const maxVal = bits === 16 ? 65535 : 255;
  const stride = Math.max(1, options.channelsPerPixel ?? 1);
  const kTrc = options.iccProfile?.kTRC;

  for (let i = 0; i < pixelCount; i++) {
    const srcOff = i * stride;
    const dstOff = i * 4;
    if (srcOff >= samples.length) break;
    let v = clamp01(samples[srcOff] / maxVal);
    if (options.invertedWhiteIsZero) v = 1 - v;
    const grayByte = kTrc ? linearToSrgbByte(evalCurve(kTrc, v)) : clamp255(v * 255);
    out[dstOff] = grayByte;
    out[dstOff + 1] = grayByte;
    out[dstOff + 2] = grayByte;
    out[dstOff + 3] =
      stride >= 2 && srcOff + 1 < samples.length
        ? clamp255((samples[srcOff + 1] / maxVal) * 255)
        : 255;
  }

  return out;
}

/**
 * High-level helper to build displayable ImageColorProfileInfo metadata for UI & documents.
 */
export function buildColorProfileInfo(params: {
  sourceColorSpace: ImageColorProfileInfo['sourceColorSpace'];
  iccBytes?: Uint8Array;
  parsedProfile?: ParsedIccProfile;
  convertedToSrgb: boolean;
  fallbackName?: string;
}): ImageColorProfileInfo {
  const parsed =
    params.parsedProfile ?? (params.iccBytes ? parseIccProfile(params.iccBytes) : undefined);
  return {
    sourceColorSpace: parsed?.colorSpace ?? params.sourceColorSpace,
    iccProfileName: parsed?.description || params.fallbackName,
    hasEmbeddedIcc: Boolean(parsed || params.iccBytes),
    iccVersion: parsed?.version,
    pcs: parsed?.pcs,
    standardHint: parsed?.standardHint,
    convertedToSrgb: params.convertedToSrgb,
  };
}

/**
 * Formats a concise localized color profile line for sidebar badges / preview lines.
 */
export function formatColorProfileLabel(
  info: ImageColorProfileInfo | undefined,
  lang: 'fa' | 'en' = 'fa'
): string {
  if (!info) return '';
  if (info.hasEmbeddedIcc && info.iccProfileName) {
    return `${info.sourceColorSpace} · ${info.iccProfileName}`;
  }
  if (info.sourceColorSpace === 'CMYK') {
    return lang === 'fa'
      ? 'CMYK · کالیبره‌شده (FOGRA39)'
      : 'CMYK · Calibrated (FOGRA39)';
  }
  return info.sourceColorSpace;
}

/**
 * Fast header-only color profile detection for arbitrary image bytes (JPEG, PNG, WebP, HEIC).
 */
export async function detectImageColorProfileFromBytes(
  bytes: Uint8Array,
  formatHint?: 'png' | 'jpeg' | 'webp' | 'heic' | 'tiff' | 'psd'
): Promise<{
  iccBytes?: Uint8Array;
  parsed?: ParsedIccProfile;
  sourceColorSpace: ImageColorProfileInfo['sourceColorSpace'];
}> {
  if (formatHint === 'jpeg' || (!formatHint && bytes[0] === 0xff && bytes[1] === 0xd8)) {
    const info = inspectJpeg(bytes);
    const iccBytes = extractJpegIccProfile(bytes);
    const parsed = iccBytes ? parseIccProfile(iccBytes) : undefined;
    const cs: ImageColorProfileInfo['sourceColorSpace'] =
      parsed?.colorSpace ??
      (info?.components === 4 ? 'CMYK' : info?.components === 1 ? 'Grayscale' : 'RGB');
    return { iccBytes, parsed, sourceColorSpace: cs };
  }
  if (formatHint === 'png' || (!formatHint && bytes[0] === 0x89 && bytes[1] === 0x50)) {
    const pngInfo = inspectPng(bytes);
    const pngIcc = await extractPngIccProfile(bytes);
    const parsed = pngIcc.iccBytes ? parseIccProfile(pngIcc.iccBytes) : undefined;
    const cs: ImageColorProfileInfo['sourceColorSpace'] =
      parsed?.colorSpace ??
      (pngInfo && (pngInfo.colorType === 0 || pngInfo.colorType === 4) ? 'Grayscale' : 'RGB');
    return { iccBytes: pngIcc.iccBytes, parsed, sourceColorSpace: cs };
  }
  if (formatHint === 'webp') {
    const iccBytes = extractWebpIccProfile(bytes);
    const parsed = iccBytes ? parseIccProfile(iccBytes) : undefined;
    return { iccBytes, parsed, sourceColorSpace: parsed?.colorSpace ?? 'RGB' };
  }
  if (formatHint === 'heic') {
    const meta = extractHeicColorMetadata(bytes);
    const parsed = meta.iccBytes ? parseIccProfile(meta.iccBytes) : undefined;
    return { iccBytes: meta.iccBytes, parsed, sourceColorSpace: parsed?.colorSpace ?? 'RGB' };
  }
  return { sourceColorSpace: 'RGB' };
}
