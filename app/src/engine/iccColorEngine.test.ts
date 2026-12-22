import { describe, expect, it } from 'vitest';
import pako from 'pako';
import UTIF from 'utif';
import { writePsdUint8Array } from 'ag-psd';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { PDFDocument } from 'pdf-lib';
import {
  buildColorProfileInfo,
  convertCmykToSrgbRgba,
  convertRgbRgbaWithIcc,
  extractHeicColorMetadata,
  extractJpegIccProfile,
  extractPngIccProfile,
  extractWebpIccProfile,
  parseIccProfile,
} from './iccColorEngine';
import { decodeJpegRawSamples, detectCmykPolarityFix } from './jpegCmykDecoder';
import { decodeUniversalImageToPages } from './universalImageDecoder';
import { exportImposedPdf, importFilesBatch } from './pdfService';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT } from '../store/useAppStore';
import { getDefaultPageNumberSettings, getDefaultWatermarkSettings } from './watermarkEngine';

/* ============================================================================
 * Binary ICC Profile Builders for Deterministic Unit & Integration Tests
 * ========================================================================== */

function writeU16BE(buf: Uint8Array, off: number, v: number) {
  buf[off] = (v >> 8) & 0xff;
  buf[off + 1] = v & 0xff;
}

function writeU32BE(buf: Uint8Array, off: number, v: number) {
  buf[off] = (v >>> 24) & 0xff;
  buf[off + 1] = (v >>> 16) & 0xff;
  buf[off + 2] = (v >>> 8) & 0xff;
  buf[off + 3] = v & 0xff;
}

function writeS15Fixed16BE(buf: Uint8Array, off: number, val: number) {
  const raw = Math.round(val * 65536) | 0;
  writeU32BE(buf, off, raw >>> 0);
}

function writeAscii(buf: Uint8Array, off: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    buf[off + i] = text.charCodeAt(i) & 0x7f;
  }
}

function buildIccFromTags(
  opts: {
    versionMajor?: number;
    colorSpace: 'RGB ' | 'CMYK' | 'GRAY';
    pcs: 'XYZ ' | 'Lab ';
    tags: Array<{ sig: string; data: Uint8Array }>;
  }
): Uint8Array {
  const headerSize = 128;
  const tableSize = 4 + opts.tags.length * 12;
  let dataCursor = headerSize + tableSize;
  const alignedEntries = opts.tags.map((t) => {
    const off = dataCursor;
    const padded = (t.data.length + 3) & ~3;
    dataCursor += padded;
    return { ...t, off, padded };
  });

  const out = new Uint8Array(dataCursor);
  writeU32BE(out, 0, dataCursor);
  writeAscii(out, 4, 'PRNT');
  out[8] = opts.versionMajor ?? 2;
  out[9] = 0x40;
  writeAscii(out, 12, 'mntr');
  writeAscii(out, 16, opts.colorSpace);
  writeAscii(out, 20, opts.pcs);
  writeAscii(out, 36, 'acsp');
  // D50 illuminant
  writeS15Fixed16BE(out, 68, 0.9642);
  writeS15Fixed16BE(out, 72, 1.0);
  writeS15Fixed16BE(out, 76, 0.8249);

  writeU32BE(out, 128, alignedEntries.length);
  for (let i = 0; i < alignedEntries.length; i++) {
    const e = alignedEntries[i];
    const row = 132 + i * 12;
    writeAscii(out, row, e.sig);
    writeU32BE(out, row + 4, e.off);
    writeU32BE(out, row + 8, e.data.length);
    out.set(e.data, e.off);
  }
  return out;
}

function makeDescTag(text: string): Uint8Array {
  const bytes = new Uint8Array(12 + text.length + 1 + 78);
  writeAscii(bytes, 0, 'desc');
  writeU32BE(bytes, 8, text.length + 1);
  writeAscii(bytes, 12, text);
  return bytes;
}

function makeMlucTag(text: string): Uint8Array {
  const bytes = new Uint8Array(28 + text.length * 2);
  writeAscii(bytes, 0, 'mluc');
  writeU32BE(bytes, 8, 1);
  writeU32BE(bytes, 12, 12);
  writeAscii(bytes, 16, 'enUS');
  writeU32BE(bytes, 20, text.length * 2);
  writeU32BE(bytes, 24, 28);
  for (let i = 0; i < text.length; i++) {
    writeU16BE(bytes, 28 + i * 2, text.charCodeAt(i));
  }
  return bytes;
}

function makeXyzTag(x: number, y: number, z: number): Uint8Array {
  const bytes = new Uint8Array(20);
  writeAscii(bytes, 0, 'XYZ ');
  writeS15Fixed16BE(bytes, 8, x);
  writeS15Fixed16BE(bytes, 12, y);
  writeS15Fixed16BE(bytes, 16, z);
  return bytes;
}

function makeGammaCurvTag(gamma: number): Uint8Array {
  const bytes = new Uint8Array(14);
  writeAscii(bytes, 0, 'curv');
  writeU32BE(bytes, 8, 1);
  writeU16BE(bytes, 12, Math.round(gamma * 256));
  return bytes;
}

function makeAdobeRgbIcc(): Uint8Array {
  // Adobe RGB (1998) D50-adapted primaries + gamma 2.2
  return buildIccFromTags({
    colorSpace: 'RGB ',
    pcs: 'XYZ ',
    tags: [
      { sig: 'desc', data: makeDescTag('Adobe RGB (1998)') },
      { sig: 'wtpt', data: makeXyzTag(0.9505, 1.0, 1.089) },
      { sig: 'rXYZ', data: makeXyzTag(0.6097, 0.3111, 0.0195) },
      { sig: 'gXYZ', data: makeXyzTag(0.2053, 0.6257, 0.0609) },
      { sig: 'bXYZ', data: makeXyzTag(0.1492, 0.0632, 0.7446) },
      { sig: 'rTRC', data: makeGammaCurvTag(2.2) },
      { sig: 'gTRC', data: makeGammaCurvTag(2.2) },
      { sig: 'bTRC', data: makeGammaCurvTag(2.2) },
    ],
  });
}

function makeSrgbIccWithoutName(): Uint8Array {
  return buildIccFromTags({
    colorSpace: 'RGB ',
    pcs: 'XYZ ',
    tags: [
      { sig: 'desc', data: makeDescTag('Generic Monitor Profile') },
      { sig: 'rXYZ', data: makeXyzTag(0.4361, 0.2225, 0.0139) },
      { sig: 'gXYZ', data: makeXyzTag(0.3851, 0.7169, 0.0971) },
      { sig: 'bXYZ', data: makeXyzTag(0.1431, 0.0606, 0.7141) },
      { sig: 'rTRC', data: makeGammaCurvTag(2.2) },
      { sig: 'gTRC', data: makeGammaCurvTag(2.2) },
      { sig: 'bTRC', data: makeGammaCurvTag(2.2) },
    ],
  });
}

/**
 * Builds a minimal valid ICC CMYK profile using an mft1 (8-bit 4->3 Lab) A2B0 LUT
 * that maps pure Cyan [1,0,0,0] -> muted press teal-cyan (L=58, a=-28, b=-38) instead of neon #00ffff.
 */
function makeCmykMft1LabIcc(name = 'Test Coated CMYK (FOGRA39)'): Uint8Array {
  const inCh = 4;
  const outCh = 3;
  const grid = 2; // 2^4 = 16 corners
  const lutLen = 48 + inCh * 256 + 16 * outCh + outCh * 256;
  const lut = new Uint8Array(lutLen);
  writeAscii(lut, 0, 'mft1');
  lut[8] = inCh;
  lut[9] = outCh;
  lut[10] = grid;
  // Identity 3x3 matrix
  writeS15Fixed16BE(lut, 12, 1);
  writeS15Fixed16BE(lut, 28, 1);
  writeS15Fixed16BE(lut, 44, 1);

  let ptr = 48;
  // Input tables (linear 0..255)
  for (let ch = 0; ch < inCh; ch++) {
    for (let i = 0; i < 256; i++) lut[ptr++] = i;
  }

  // CLUT corners in Lab (L = 0..255->0..100, a/b = val - 128)
  for (let c = 0; c < 2; c++) {
    for (let m = 0; m < 2; m++) {
      for (let y = 0; y < 2; y++) {
        for (let k = 0; k < 2; k++) {
          let L = 98;
          let a = 0;
          let b = 0;
          if (c === 1 && m === 0 && y === 0 && k === 0) {
            // Calibrated press Cyan -> realistic muted cyan-blue, NOT neon (0,255,255)
            L = 58;
            a = -28;
            b = -38;
          } else if (c === 0 && m === 1 && y === 0 && k === 0) {
            L = 48;
            a = 68;
            b = -4;
          } else if (c === 0 && m === 0 && y === 1 && k === 0) {
            L = 90;
            a = -4;
            b = 85;
          } else {
            L = Math.max(8, 98 - (c * 24 + m * 32 + y * 6 + k * 75));
          }
          lut[ptr++] = Math.max(0, Math.min(255, Math.round((L / 100) * 255)));
          lut[ptr++] = Math.max(0, Math.min(255, Math.round(a + 128)));
          lut[ptr++] = Math.max(0, Math.min(255, Math.round(b + 128)));
        }
      }
    }
  }

  // Output tables (linear 0..255)
  for (let ch = 0; ch < outCh; ch++) {
    for (let i = 0; i < 256; i++) lut[ptr++] = i;
  }

  return buildIccFromTags({
    versionMajor: 2,
    colorSpace: 'CMYK',
    pcs: 'Lab ',
    tags: [
      { sig: 'desc', data: makeDescTag(name) },
      { sig: 'wtpt', data: makeXyzTag(0.9642, 1.0, 0.8249) },
      { sig: 'A2B0', data: lut },
    ],
  });
}

/**
 * Builds an ICC v4 CMYK profile using mluc + mAB (lutAToBType) mapping to XYZ D50.
 */
function makeCmykV4MabXyzIcc(name = 'Test V4 Coated CMYK'): Uint8Array {
  const bCurve = new Uint8Array(12); // curv count=0 identity
  writeAscii(bCurve, 0, 'curv');
  const bCurvesLen = 3 * 12;

  const clutHeader = 20;
  const clutPoints = 16 * 3 * 2; // u16
  const clutOff = 32 + bCurvesLen;
  const mAB = new Uint8Array(clutOff + clutHeader + clutPoints);
  writeAscii(mAB, 0, 'mAB ');
  mAB[8] = 4;
  mAB[9] = 3;
  writeU32BE(mAB, 12, 32); // bCurveOff
  writeU32BE(mAB, 24, clutOff); // clutOff

  for (let i = 0; i < 3; i++) mAB.set(bCurve, 32 + i * 12);

  mAB[clutOff] = 2;
  mAB[clutOff + 1] = 2;
  mAB[clutOff + 2] = 2;
  mAB[clutOff + 3] = 2;
  mAB[clutOff + 16] = 2; // precision 2 = u16

  let ptr = clutOff + 20;
  for (let c = 0; c < 2; c++) {
    for (let m = 0; m < 2; m++) {
      for (let y = 0; y < 2; y++) {
        for (let k = 0; k < 2; k++) {
          let x = 0.9642;
          let yy = 1.0;
          let z = 0.8249;
          if (c === 1 && m === 0 && y === 0 && k === 0) {
            // Cyan chromaticity in D50 XYZ
            x = 0.16;
            yy = 0.25;
            z = 0.62;
          } else if (c === 1 || m === 1 || y === 1 || k === 1) {
            x = 0.04;
            yy = 0.04;
            z = 0.04;
          }
          writeU16BE(mAB, ptr, Math.min(65535, Math.round(x * 32768)));
          writeU16BE(mAB, ptr + 2, Math.min(65535, Math.round(yy * 32768)));
          writeU16BE(mAB, ptr + 4, Math.min(65535, Math.round(z * 32768)));
          ptr += 6;
        }
      }
    }
  }

  return buildIccFromTags({
    versionMajor: 4,
    colorSpace: 'CMYK',
    pcs: 'XYZ ',
    tags: [
      { sig: 'desc', data: makeMlucTag(name) },
      { sig: 'wtpt', data: makeXyzTag(0.9642, 1.0, 0.8249) },
      { sig: 'A2B0', data: mAB },
    ],
  });
}

/* ============================================================================
 * Minimal Uncompressed Baseline 4-Component JPEG Builder (for real JPEG decode tests)
 * ========================================================================== */

/**
 * Creates a valid Baseline SOF0 JPEG stream with explicit constant pixel values per component
 * (using flat DC quant table=1 so constant 8x8 block pixels survive roundtrip accurately!).
 */
function buildConstantBlockJpeg(
  width: number,
  height: number,
  samples: number[], // length 4 for CMYK or 3 for YCbCr
  opts: { adobeTransform?: number | null; iccProfile?: Uint8Array } = {}
): Uint8Array {
  const comps = samples.length;
  const parts: number[] = [0xff, 0xd8];

  // Multi-chunk APP2 ICC_PROFILE if provided
  if (opts.iccProfile) {
    const half = Math.ceil(opts.iccProfile.length / 2);
    const chunks = [opts.iccProfile.subarray(0, half), opts.iccProfile.subarray(half)];
    // Deliberately write chunk #2 BEFORE chunk #1 to test out-of-order reassembly!
    for (const seq of [2, 1]) {
      const part = chunks[seq - 1];
      const segLen = 2 + 12 + 2 + part.length;
      parts.push(0xff, 0xe2, (segLen >> 8) & 0xff, segLen & 0xff);
      for (const ch of 'ICC_PROFILE\0') parts.push(ch.charCodeAt(0));
      parts.push(seq, chunks.length, ...part);
    }
  }

  // APP14 Adobe (12-byte payload: "Adobe", version 0x0064, flags0, flags1, transform)
  if (opts.adobeTransform !== null && opts.adobeTransform !== undefined) {
    parts.push(0xff, 0xee, 0x00, 0x0e);
    for (const ch of 'Adobe') parts.push(ch.charCodeAt(0));
    parts.push(0x00, 0x64, 0x00, 0x00, 0x00, 0x00, opts.adobeTransform);
  }

  // DQT (table 0, all 1s -> lossless quantization for flat 8x8 DC!)
  parts.push(0xff, 0xdb, 0x00, 0x43, 0x00);
  for (let i = 0; i < 64; i++) parts.push(1);

  // SOF0
  const sofLen = 8 + comps * 3;
  parts.push(0xff, 0xc0, (sofLen >> 8) & 0xff, sofLen & 0xff, 8);
  parts.push((height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff, comps);
  for (let c = 0; c < comps; c++) {
    parts.push(c + 1, 0x11, 0);
  }

  // DHT DC table 0: length-8 codes -> symbols [0..11] for diff magnitude bits 0..11
  const dcSymbols = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const dhtDcLen = 2 + 1 + 16 + dcSymbols.length;
  parts.push(0xff, 0xc4, (dhtDcLen >> 8) & 0xff, dhtDcLen & 0xff, 0x00);
  for (let i = 1; i <= 16; i++) parts.push(i === 8 ? dcSymbols.length : 0);
  parts.push(...dcSymbols);

  // DHT AC table 0: 1-bit EOB symbol 0x00 (code = 0)
  const dhtAcLen = 2 + 1 + 16 + 1;
  parts.push(0xff, 0xc4, (dhtAcLen >> 8) & 0xff, dhtAcLen & 0xff, 0x10);
  for (let i = 1; i <= 16; i++) parts.push(i === 1 ? 1 : 0);
  parts.push(0x00);

  // SOS
  const sosLen = 6 + comps * 2;
  parts.push(0xff, 0xda, (sosLen >> 8) & 0xff, sosLen & 0xff, comps);
  for (let c = 0; c < comps; c++) parts.push(c + 1, 0x00);
  parts.push(0, 63, 0);

  // Bitwriter for MCUs
  let bitBuf = 0;
  let bitCount = 0;
  const writeBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bitBuf = (bitBuf << 1) | ((val >> i) & 1);
      bitCount++;
      if (bitCount === 8) {
        parts.push(bitBuf);
        if (bitBuf === 0xff) parts.push(0x00);
        bitBuf = 0;
        bitCount = 0;
      }
    }
  };

  const mcuCols = Math.ceil(width / 8);
  const mcuRows = Math.ceil(height / 8);
  const prevPred = new Array(comps).fill(0);

  for (let r = 0; r < mcuRows; r++) {
    for (let col = 0; col < mcuCols; col++) {
      for (let c = 0; c < comps; c++) {
        // JPEG level-shift is -128, DC factor is *8 -> target DC = (sample - 128) * 8
        const dcTarget = (samples[c] - 128) * 8;
        const diff = dcTarget - prevPred[c];
        prevPred[c] = dcTarget;
        if (diff === 0) {
          writeBits(0, 8); // symbol 0 (code 0x00 in 8 bits)
        } else {
          const absD = Math.abs(diff);
          const s = Math.floor(Math.log2(absD)) + 1;
          writeBits(s, 8); // symbol s -> code s (since codes are 0..8 for 8-bit lengths!)
          const bits = diff > 0 ? diff : diff + (1 << s) - 1;
          writeBits(bits, s);
        }
        // AC EOB (1-bit '0')
        writeBits(0, 1);
      }
    }
  }

  if (bitCount > 0) {
    bitBuf = (bitBuf << (8 - bitCount)) | ((1 << (8 - bitCount)) - 1);
    parts.push(bitBuf);
    if (bitBuf === 0xff) parts.push(0x00);
  }

  parts.push(0xff, 0xd9);
  return new Uint8Array(parts);
}

/* ============================================================================
 * Tests
 * ========================================================================== */

describe('ICC Color Profile Engine & CMYK / Wide-Gamut Decoding', () => {
  it('extracts multi-chunk out-of-order JPEG ICC, PNG iCCP, WebP ICCP, and HEIC colr profiles', async () => {
    const icc = makeCmykMft1LabIcc('MultiChunk FOGRA39');

    // 1. Out-of-order multi-chunk JPEG APP2 ICC_PROFILE
    const jpg = buildConstantBlockJpeg(8, 8, [0, 255, 255, 255], {
      adobeTransform: 0,
      iccProfile: icc,
    });
    const extractedJpg = extractJpegIccProfile(jpg);
    expect(extractedJpg).toBeDefined();
    expect(extractedJpg!.length).toBe(icc.length);
    expect(parseIccProfile(extractedJpg!)?.description).toBe('MultiChunk FOGRA39');

    // 2. PNG iCCP chunk
    const compressedIcc = pako.deflate(icc);
    const profName = 'FOGRA39\0';
    const iccpPayload = new Uint8Array(profName.length + 1 + compressedIcc.length);
    for (let i = 0; i < profName.length; i++) iccpPayload[i] = profName.charCodeAt(i);
    iccpPayload[profName.length] = 0;
    iccpPayload.set(compressedIcc, profName.length + 1);
    const fakePng = new Uint8Array(8 + 12 + iccpPayload.length + 12);
    fakePng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const pdv = new DataView(fakePng.buffer);
    pdv.setUint32(8, iccpPayload.length, false);
    fakePng.set([0x69, 0x43, 0x43, 0x50], 12); // 'iCCP'
    fakePng.set(iccpPayload, 16);
    const iendOff = 20 + iccpPayload.length;
    pdv.setUint32(iendOff, 0, false);
    fakePng.set([0x49, 0x45, 0x4e, 0x44], iendOff + 4);
    const extractedPng = await extractPngIccProfile(fakePng);
    expect(extractedPng.iccBytes?.length).toBe(icc.length);
    expect(extractedPng.profileName).toBe('FOGRA39');

    // 3. WebP RIFF ICCP chunk
    const riff = new Uint8Array(12 + 8 + icc.length);
    riff.set([0x52, 0x49, 0x46, 0x46], 0);
    new DataView(riff.buffer).setUint32(4, riff.length - 8, true);
    riff.set([0x57, 0x45, 0x42, 0x50], 8);
    riff.set([0x49, 0x43, 0x43, 0x50], 12);
    new DataView(riff.buffer).setUint32(16, icc.length, true);
    riff.set(icc, 20);
    expect(extractWebpIccProfile(riff)?.length).toBe(icc.length);

    // 4. HEIC ISO-BMFF meta -> iprp -> ipco -> colr('prof')
    const colrSize = 12 + icc.length;
    const ipcoSize = 8 + colrSize;
    const iprpSize = 8 + ipcoSize;
    const metaSize = 12 + iprpSize;
    const heic = new Uint8Array(metaSize);
    writeU32BE(heic, 0, metaSize);
    writeAscii(heic, 4, 'meta');
    writeU32BE(heic, 12, iprpSize);
    writeAscii(heic, 16, 'iprp');
    writeU32BE(heic, 20, ipcoSize);
    writeAscii(heic, 24, 'ipco');
    writeU32BE(heic, 28, colrSize);
    writeAscii(heic, 32, 'colr');
    writeAscii(heic, 36, 'prof');
    heic.set(icc, 40);
    expect(extractHeicColorMetadata(heic).iccBytes?.length).toBe(icc.length);
  });

  it('parses ICC v2 Matrix/TRC & mft1 and ICC v4 mluc + mAB profiles accurately', () => {
    const adobeIcc = makeAdobeRgbIcc();
    const parsedAdobe = parseIccProfile(adobeIcc)!;
    expect(parsedAdobe.colorSpace).toBe('RGB');
    expect(parsedAdobe.isStandardSrgb).toBe(false);
    expect(parsedAdobe.standardHint).toBe('Adobe RGB (1998)');

    // Saturated Adobe RGB Green (0, 255, 0) has wider gamut -> clamped/mapped cleanly in sRGB without overflow
    const adobePx = new Uint8ClampedArray([0, 255, 0, 255, 255, 0, 0, 255]);
    const srgbFromAdobe = convertRgbRgbaWithIcc(adobePx, 2, 1, parsedAdobe);
    // Adobe RGB pure Red (255,0,0) in sRGB has lower red/more accurate gamut (unlike prophoto) or saturated -> green stays dominant
    expect(srgbFromAdobe[1]).toBeGreaterThan(230);
    expect(srgbFromAdobe[4]).toBeGreaterThan(220);

    // Numeric sRGB detection even when description is generic
    const genericSrgb = parseIccProfile(makeSrgbIccWithoutName())!;
    expect(genericSrgb.isStandardSrgb).toBe(true);

    // ICC v4 mAB + mluc CMYK profile
    const v4Bytes = makeCmykV4MabXyzIcc('Custom V4 Press');
    const parsedV4 = parseIccProfile(v4Bytes)!;
    expect(parsedV4.versionMajor).toBe(4);
    expect(parsedV4.description).toBe('Custom V4 Press');
    expect(parsedV4.colorSpace).toBe('CMYK');
    expect(parsedV4.a2b0?.kind).toBe('mAB');

    // Pure Cyan [255, 0, 0, 0] via v4 mAB XYZ should NOT produce exaggerated neon (0, 255, 255)
    const cmykPx = new Uint8Array([255, 0, 0, 0, 0, 0, 0, 0]);
    const rgbaV4 = convertCmykToSrgbRgba(cmykPx, 2, 1, { iccProfile: parsedV4 });
    expect(rgbaV4[0]).toBeLessThan(80);
    expect(rgbaV4[1]).toBeGreaterThan(100);
    expect(rgbaV4[1]).toBeLessThan(200); // NOT 255 neon green!
    expect(rgbaV4[2]).toBeGreaterThan(160);
    // Paper white [0, 0, 0, 0] -> white
    expect(rgbaV4[4]).toBeGreaterThan(245);
    expect(rgbaV4[5]).toBeGreaterThan(245);
    expect(rgbaV4[6]).toBeGreaterThan(245);
  });

  it('decodes CMYK TIFF (with & without ICC) using calibrated ink colors instead of UTIF naive neon RGB', async () => {
    // Construct a minimal valid CMYK TIFF (PhotometricInterpretation=5) for pure Cyan [255,0,0,0]
    const w = 4;
    const h = 4;
    const cmykData = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      cmykData[i * 4] = 255; // 100% Cyan
      cmykData[i * 4 + 1] = 0;
      cmykData[i * 4 + 2] = 0;
      cmykData[i * 4 + 3] = 0;
    }
    const icc = makeCmykMft1LabIcc('ISO Coated v2 Test');

    // Build little-endian TIFF with ImageWidth, ImageLength, BitsPerSample, Compression, Photometric(5), StripOffsets, SamplesPerPixel(4), RowsPerStrip, StripByteCounts, ICC(34675)
    const ifdCount = 10;
    const ifdStart = 8;
    const ifdSize = 2 + ifdCount * 12 + 4;
    const bpsOff = ifdStart + ifdSize; // 8 bytes
    const iccOff = bpsOff + 8;
    const dataOff = iccOff + icc.length;
    const tiff = new Uint8Array(dataOff + cmykData.length);
    const dv = new DataView(tiff.buffer);
    tiff[0] = 0x49;
    tiff[1] = 0x49; // II little-endian
    dv.setUint16(2, 42, true);
    dv.setUint32(4, ifdStart, true);
    dv.setUint16(ifdStart, ifdCount, true);

    const writeTag = (idx: number, tag: number, type: number, count: number, val: number) => {
      const p = ifdStart + 2 + idx * 12;
      dv.setUint16(p, tag, true);
      dv.setUint16(p + 2, type, true);
      dv.setUint32(p + 4, count, true);
      dv.setUint32(p + 8, val, true);
    };
    writeTag(0, 256, 4, 1, w);
    writeTag(1, 257, 4, 1, h);
    writeTag(2, 258, 3, 4, bpsOff);
    writeTag(3, 259, 3, 1, 1); // None
    writeTag(4, 262, 3, 1, 5); // CMYK
    writeTag(5, 273, 4, 1, dataOff);
    writeTag(6, 277, 3, 1, 4); // SamplesPerPixel
    writeTag(7, 278, 4, 1, h);
    writeTag(8, 279, 4, 1, cmykData.length);
    writeTag(9, 34675, 7, icc.length, iccOff);
    dv.setUint16(bpsOff, 8, true);
    dv.setUint16(bpsOff + 2, 8, true);
    dv.setUint16(bpsOff + 4, 8, true);
    dv.setUint16(bpsOff + 6, 8, true);
    tiff.set(icc, iccOff);
    tiff.set(cmykData, dataOff);

    const pages = await decodeUniversalImageToPages(tiff, 'cyan.tif', 'image/tiff');
    expect(pages).toHaveLength(1);
    expect(pages[0].colorSpace).toBe('CMYK');
    expect(pages[0].colorProfileInfo?.hasEmbeddedIcc).toBe(true);
    expect(pages[0].colorProfileInfo?.iccProfileName).toBe('ISO Coated v2 Test');
    expect(pages[0].colorProfileInfo?.convertedToSrgb).toBe(true);

    // Inspect decoded pixel color via @napi-rs/canvas to verify it's NOT neon (0, 255, 255)
    const img = await loadImage(Buffer.from(pages[0].bytes));
    const c = createCanvas(4, 4);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, 1, 1).data;
    expect(px[0]).toBeLessThan(60); // Low red
    expect(px[1]).toBeLessThan(180); // Much darker than neon 255!
    expect(px[2]).toBeGreaterThan(150);
  });

  it('decodes CMYK JPEG (YCCK transform=2, Adobe transform=0, unmarked) with ICC and preserves CMYK metadata in import/PDF roundtrip', async () => {
    const icc = makeCmykMft1LabIcc('Japan Color 2001 Coated');

    // 1. Adobe inverted CMYK JPEG (transform=0, 100% Cyan = [0, 255, 255, 255] raw sample)
    const cmykAdobeJpg = buildConstantBlockJpeg(8, 8, [0, 255, 255, 255], {
      adobeTransform: 0,
      iccProfile: icc,
    });
    const rawDecoded = decodeJpegRawSamples(cmykAdobeJpg);
    expect(rawDecoded.components).toBe(4);
    expect(rawDecoded.cmyk![0]).toBeGreaterThan(248); // Uninverted 100% Cyan ink
    expect(rawDecoded.cmyk![1]).toBeLessThan(8);
    expect(rawDecoded.cmyk![2]).toBeLessThan(8);
    expect(rawDecoded.cmyk![3]).toBeLessThan(8);

    // 2. Unmarked 4-component plain CMYK JPEG (!adobe, 100% Yellow = [0, 0, 255, 0])
    const plainCmykJpg = buildConstantBlockJpeg(8, 8, [0, 0, 255, 0], {
      adobeTransform: null,
    });
    const plainDecoded = decodeJpegRawSamples(plainCmykJpg);
    expect(plainDecoded.cmyk![0]).toBeLessThan(8);
    expect(plainDecoded.cmyk![2]).toBeGreaterThan(248);

    // 3. YCCK JPEG (APP14 transform=2, paper white: C=0,M=0,Y=0,K=0 -> YCbCr(255,128,128) and K_inv=255)
    const ycckWhiteJpg = buildConstantBlockJpeg(8, 8, [255, 128, 128, 255], {
      adobeTransform: 2,
      iccProfile: icc,
    });
    const ycckDecoded = decodeJpegRawSamples(ycckWhiteJpg);
    expect(ycckDecoded.cmyk![0]).toBeLessThan(8);
    expect(ycckDecoded.cmyk![1]).toBeLessThan(8);
    expect(ycckDecoded.cmyk![2]).toBeLessThan(8);
    expect(ycckDecoded.cmyk![3]).toBeLessThan(8);

    // 4. Full importFilesBatch + exportImposedPdf roundtrip on CMYK JPEG
    const cmykFile = new File([new Uint8Array(cmykAdobeJpg)], 'flyer-cmyk.jpg', {
      type: 'image/jpeg',
    });
    const batch = await importFilesBatch([cmykFile]);
    expect(batch.documents).toHaveLength(1);
    expect(batch.pages).toHaveLength(1);
    expect(batch.documents[0].colorProfileInfo?.sourceColorSpace).toBe('CMYK');
    expect(batch.documents[0].colorProfileInfo?.iccProfileName).toBe('Japan Color 2001 Coated');
    expect(batch.documents[0].colorProfileInfo?.convertedToSrgb).toBe(true);
    expect(batch.pages[0].colorProfileInfo?.sourceColorSpace).toBe('CMYK');
    expect(batch.pages[0].previewLines?.join(' ')).toContain('Japan Color 2001 Coated');

    const pdfBytes = await exportImposedPdf({
      documents: batch.documents,
      pages: batch.pages.map((p) => ({ ...p, selectedForPrint: true })),
      layout: DEFAULT_LAYOUT,
      effects: DEFAULT_EFFECTS,
      watermark: getDefaultWatermarkSettings(),
      pageNumbering: getDefaultPageNumberSettings(),
      userName: 'test',
    });
    const pdf = await PDFDocument.load(pdfBytes);
    expect(pdf.getPageCount()).toBe(1);
  });

  it('decodes ICC-tagged Adobe RGB PSD without losing color management', async () => {
    const adobeIcc = makeAdobeRgbIcc();
    const rgba = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < 64; i++) {
      rgba[i * 4] = 0;
      rgba[i * 4 + 1] = 220;
      rgba[i * 4 + 2] = 0;
      rgba[i * 4 + 3] = 255;
    }
    const psdBytes = writePsdUint8Array({
      width: 8,
      height: 8,
      imageData: { width: 8, height: 8, data: rgba },
      imageResources: {
        iccProfile: adobeIcc,
      },
      children: [{ name: 'BG', imageData: { width: 8, height: 8, data: rgba } }],
    });

    const pages = await decodeUniversalImageToPages(psdBytes, 'poster.psd');
    expect(pages).toHaveLength(1);
    expect(pages[0].formatLabel).toBe('PSD');
    expect(pages[0].colorSpace).toBe('RGB');
    expect(pages[0].colorProfileInfo?.hasEmbeddedIcc).toBe(true);
    expect(pages[0].colorProfileInfo?.iccProfileName).toBe('Adobe RGB (1998)');
    expect(pages[0].colorProfileInfo?.convertedToSrgb).toBe(true);
    expect(
      buildColorProfileInfo({
        sourceColorSpace: 'CMYK',
        convertedToSrgb: true,
      }).sourceColorSpace
    ).toBe('CMYK');
  });

  it('decodes CMYK PSD raw composite channels via embedded ICC without ag-psd hardcoded SWOP distortion', async () => {
    const icc = makeCmykMft1LabIcc('Coated FOGRA39 (ISO 12647-2:2004)');
    // Build a valid CMYK (colorMode=4) 2x2 PSD with ICC resource (tag 0x040f = 1039) and raw composite Cyan (0=100% ink, 255=0% ink)
    const w = 2;
    const h = 2;
    const iccPaddedLen = icc.length + (icc.length & 1);
    // 8BIM resource block: '8BIM'(4) + id(2=1039) + name(2=0,0) + size(4) + data(iccPaddedLen)
    const resLen = 4 + 2 + 2 + 4 + iccPaddedLen;
    // Composite: compression(2=0) + 4 planar channels of 4 bytes each
    // 100% Cyan in Photoshop composite CMYK = [C=0, M=255, Y=255, K=255]
    const compLen = 2 + 4 * w * h;
    const headerLen = 26 + 4 + 4 + resLen + 4 + compLen; // header(26) + colorModeData(4) + imageResourcesLen(4)+res + layerInfoLen(4) + composite
    const psd = new Uint8Array(headerLen);
    const dv = new DataView(psd.buffer);

    writeAscii(psd, 0, '8BPS');
    dv.setUint16(4, 1, false); // version 1
    dv.setUint16(12, 4, false); // channels = 4
    dv.setUint32(14, h, false);
    dv.setUint32(18, w, false);
    dv.setUint16(22, 8, false); // depth = 8
    dv.setUint16(24, 4, false); // colorMode = 4 (CMYK)

    let ptr = 26;
    dv.setUint32(ptr, 0, false); // Color mode data length = 0
    ptr += 4;
    dv.setUint32(ptr, resLen, false); // Image resources length
    ptr += 4;
    writeAscii(psd, ptr, '8BIM');
    dv.setUint16(ptr + 4, 1039, false); // ICC profile resource ID
    dv.setUint16(ptr + 6, 0, false); // empty pascal string
    dv.setUint32(ptr + 8, icc.length, false);
    psd.set(icc, ptr + 12);
    ptr += resLen;

    dv.setUint32(ptr, 0, false); // Layer & mask info length = 0
    ptr += 4;

    dv.setUint16(ptr, 0, false); // compression = 0 (Raw)
    ptr += 2;
    // Channel 0 (C): 0 = 100% Cyan ink
    psd.fill(0, ptr, ptr + w * h);
    ptr += w * h;
    // Channels 1,2,3 (M, Y, K): 255 = 0% ink
    psd.fill(255, ptr, ptr + 3 * w * h);

    const pages = await decodeUniversalImageToPages(psd, 'brochure-cmyk.psd');
    expect(pages).toHaveLength(1);
    expect(pages[0].formatLabel).toBe('PSD');
    expect(pages[0].colorSpace).toBe('CMYK');
    expect(pages[0].colorProfileInfo?.hasEmbeddedIcc).toBe(true);
    expect(pages[0].colorProfileInfo?.iccProfileName).toBe('Coated FOGRA39 (ISO 12647-2:2004)');
    expect(pages[0].colorProfileInfo?.convertedToSrgb).toBe(true);

    const img = await loadImage(Buffer.from(pages[0].bytes));
    const c = createCanvas(2, 2);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, 1, 1).data;
    expect(px[0]).toBeLessThan(60);
    expect(px[1]).toBeLessThan(180); // Muted press cyan from embedded Lab LUT, not neon 255
    expect(px[2]).toBeGreaterThan(150);
  });

  it('recovers non-standard CMY-inverted/K-normal and stripped-APP14 CMYK JPEGs without false positives', () => {
    type P = [number, number, number, number];
    const make = (mix: Array<[P, number]>): Uint8Array => {
      const arr: number[] = [];
      for (const [p, count] of mix) for (let i = 0; i < count; i++) arr.push(p[0], p[1], p[2], p[3]);
      return new Uint8Array(arr);
    };
    const invCMY = (p: P): P => [255 - p[0], 255 - p[1], 255 - p[2], p[3]];
    const invAll = (p: P): P => [255 - p[0], 255 - p[1], 255 - p[2], 255 - p[3]];

    const WHITE: P = [0, 0, 0, 0];
    const SUIT: P = [190, 170, 170, 225];
    const SKIN: P = [30, 85, 105, 0];
    const GOLD: P = [25, 75, 230, 10];
    const PALM: P = [195, 50, 240, 25];
    const RED: P = [0, 240, 240, 0];
    const KBLACK: P = [0, 0, 0, 255];

    // Should recover CMY-inverted / K-normal (matches the reported label screenshot)
    expect(
      detectCmykPolarityFix(
        make([
          [invCMY(WHITE), 35],
          [invCMY(SUIT), 30],
          [invCMY(SKIN), 10],
          [invCMY(GOLD), 15],
          [invCMY(PALM), 5],
          [invCMY(RED), 5],
        ]),
        true
      )
    ).toBe('invert-cmy');

    // Should recover full-bleed CMY-inverted / K-normal portrait with 0% white margin
    expect(
      detectCmykPolarityFix(
        make([
          [invCMY(SUIT), 45],
          [invCMY(SKIN), 15],
          [invCMY(GOLD), 20],
          [invCMY(PALM), 10],
          [invCMY(RED), 10],
        ]),
        true
      )
    ).toBe('invert-cmy');

    // Should recover white-paper + K-only black text document with inverted CMY
    expect(
      detectCmykPolarityFix(
        make([
          [invCMY(WHITE), 80],
          [invCMY(KBLACK), 20],
        ]),
        true
      )
    ).toBe('invert-cmy');

    // Should recover stripped-APP14 Adobe-inverted CMYK (all 4 channels inverted)
    expect(
      detectCmykPolarityFix(
        make([
          [invAll(WHITE), 35],
          [invAll(SUIT), 30],
          [invAll(SKIN), 10],
          [invAll(GOLD), 15],
          [invAll(PALM), 5],
          [invAll(RED), 5],
        ]),
        false
      )
    ).toBe('invert-all');

    // Must NOT trigger on normal CMYK images, vibrant posters w/ K-only text, or solid swatches
    expect(
      detectCmykPolarityFix(
        make([
          [WHITE, 35],
          [SUIT, 30],
          [SKIN, 10],
          [GOLD, 15],
          [PALM, 5],
          [RED, 5],
        ]),
        true
      )
    ).toBe('none');
    expect(
      detectCmykPolarityFix(
        make([
          [RED, 50],
          [[240, 120, 0, 0], 25],
          [KBLACK, 25],
        ]),
        true
      )
    ).toBe('none');
    expect(
      detectCmykPolarityFix(
        make([
          [WHITE, 85],
          [KBLACK, 15],
        ]),
        true
      )
    ).toBe('none');
    expect(detectCmykPolarityFix(make([[SUIT, 60], [WHITE, 20], [RED, 20]]), true)).toBe('none');
    expect(detectCmykPolarityFix(make([[[255, 255, 255, 0], 100]]), false)).toBe('none');
    expect(detectCmykPolarityFix(make([[[0, 0, 255, 0], 100]]), false)).toBe('none');

    // End-to-end: build a multi-MCU YCCK JPEG where CMY were NOT inverted before YCbCr while K was
    // inverted (white block: Y=0,Cb=128,Cr=128,K'=255; rich-black block: Y=175,Cb=128,Cr=128,K'=30)
    const blockSamples: number[][] = [
      ...Array.from({ length: 12 }, () => [0, 128, 128, 255]), // white paper
      ...Array.from({ length: 8 }, () => [175, 128, 128, 30]), // dark rich black
    ];
    const width = blockSamples.length * 8;
    const height = 8;
    const parts: number[] = [0xff, 0xd8];
    // APP14 Adobe segment with version high byte 0x02 (also tests relaxed APP14 matching)
    parts.push(0xff, 0xee, 0x00, 0x0e);
    for (const ch of 'Adobe') parts.push(ch.charCodeAt(0));
    parts.push(0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 2);
    parts.push(0xff, 0xdb, 0x00, 0x43, 0x00);
    for (let i = 0; i < 64; i++) parts.push(1);
    parts.push(0xff, 0xc0, 0x00, 8 + 4 * 3, 8, 0, height, (width >> 8) & 0xff, width & 0xff, 4);
    for (let c = 0; c < 4; c++) parts.push(c + 1, 0x11, 0);
    const dcSymbols = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    parts.push(0xff, 0xc4, 0x00, 2 + 1 + 16 + dcSymbols.length, 0x00);
    for (let i = 1; i <= 16; i++) parts.push(i === 8 ? dcSymbols.length : 0);
    parts.push(...dcSymbols);
    parts.push(0xff, 0xc4, 0x00, 2 + 1 + 16 + 1, 0x10);
    for (let i = 1; i <= 16; i++) parts.push(i === 1 ? 1 : 0);
    parts.push(0x00);
    parts.push(0xff, 0xda, 0x00, 6 + 4 * 2, 4);
    for (let c = 0; c < 4; c++) parts.push(c + 1, 0x00);
    parts.push(0, 63, 0);
    let bitBuf = 0;
    let bitCount = 0;
    const writeBits = (val: number, len: number) => {
      for (let i = len - 1; i >= 0; i--) {
        bitBuf = (bitBuf << 1) | ((val >> i) & 1);
        bitCount++;
        if (bitCount === 8) {
          parts.push(bitBuf);
          if (bitBuf === 0xff) parts.push(0x00);
          bitBuf = 0;
          bitCount = 0;
        }
      }
    };
    const prevPred = [0, 0, 0, 0];
    for (const smp of blockSamples) {
      for (let c = 0; c < 4; c++) {
        const dcTarget = (smp[c] - 128) * 8;
        const diff = dcTarget - prevPred[c];
        prevPred[c] = dcTarget;
        if (diff === 0) {
          writeBits(0, 8);
        } else {
          const s = Math.floor(Math.log2(Math.abs(diff))) + 1;
          writeBits(s, 8);
          writeBits(diff > 0 ? diff : diff + (1 << s) - 1, s);
        }
        writeBits(0, 1);
      }
    }
    if (bitCount > 0) {
      bitBuf = (bitBuf << (8 - bitCount)) | ((1 << (8 - bitCount)) - 1);
      parts.push(bitBuf);
      if (bitBuf === 0xff) parts.push(0x00);
    }
    parts.push(0xff, 0xd9);

    const decoded = decodeJpegRawSamples(new Uint8Array(parts));
    expect(decoded.hasAdobeSegment).toBe(true);
    expect(decoded.adobeTransform).toBe(2);
    expect(decoded.cmykPolarityFix).toBe('invert-cmy');
    // First block (white paper) recovered to ~[0, 0, 0, 0]
    expect(decoded.cmyk![0]).toBeLessThan(8);
    expect(decoded.cmyk![1]).toBeLessThan(8);
    expect(decoded.cmyk![2]).toBeLessThan(8);
    expect(decoded.cmyk![3]).toBeLessThan(8);
    // Last block (rich black) recovered to ~[175, 175, 175, 225]
    const lastPxOff = (width - 1) * 4;
    expect(decoded.cmyk![lastPxOff]).toBeGreaterThan(165);
    expect(decoded.cmyk![lastPxOff + 1]).toBeGreaterThan(165);
    expect(decoded.cmyk![lastPxOff + 2]).toBeGreaterThan(165);
    expect(decoded.cmyk![lastPxOff + 3]).toBeGreaterThan(215);
  });
});
