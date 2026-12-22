/**
 * PrintStudio Pro — Pure-TypeScript JPEG Decoder for CMYK / YCCK & ICC-Tagged Streams
 *
 * Supports Baseline (SOF0), Extended (SOF1), and Progressive (SOF2) JPEGs with arbitrary
 * subsampling, DRI restart markers, JFIF/EXIF DPI extraction, and exact 4-component CMYK/YCCK
 * channel extraction following Adobe APP14 transform rules:
 *  - APP14 transform 1 or 2: YCCK -> inverse YCbCr -> complement to 0..255 ink
 *  - APP14 transform 0 (Adobe CMYK): inverted samples -> 255 - sample ink
 *  - No APP14 segment (plain unmarked CMYK): 0 = 0% ink, 255 = 100% ink
 */

export type CmykPolarityFix = 'none' | 'invert-cmy' | 'invert-all';

export interface DecodedJpegResult {
  width: number;
  height: number;
  components: number;
  /** Uninverted 0..255 CMYK ink samples (0 = no ink, 255 = 100% ink) when components === 4 */
  cmyk?: Uint8Array;
  /** Straight RGBA bytes when components === 1 or 3 */
  rgba?: Uint8ClampedArray;
  dpiX?: number;
  dpiY?: number;
  adobeTransform: number | null;
  hasAdobeSegment: boolean;
  /** Polarity normalization applied when a 4-component JPEG exhibits inverted CMY or stripped APP14 inversion */
  cmykPolarityFix?: CmykPolarityFix;
}

const DCT_ZIGZAG = new Int32Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);

const DCT_COS1 = 4017;
const DCT_SIN1 = 799;
const DCT_COS3 = 3406;
const DCT_SIN3 = 2276;
const DCT_COS6 = 1567;
const DCT_SIN6 = 3784;
const DCT_SQRT2 = 5793;
const DCT_SQRT1D2 = 2896;

type HuffmanNode = number | HuffmanNode[];

interface JpegComponent {
  h: number;
  v: number;
  quantizationIdx: number;
  quantizationTable?: Int32Array;
  blocksPerColumn: number;
  blocksPerLine: number;
  blocks: Int32Array[][];
  pred: number;
  huffmanTableDC?: HuffmanNode[];
  huffmanTableAC?: HuffmanNode[];
}

interface JpegFrame {
  extended: boolean;
  progressive: boolean;
  precision: number;
  scanLines: number;
  samplesPerLine: number;
  components: Record<number, JpegComponent>;
  componentsOrder: number[];
  maxH: number;
  maxV: number;
  mcusPerLine: number;
  mcusPerColumn: number;
}

function buildHuffmanTable(codeLengths: Uint8Array, values: Uint8Array): HuffmanNode[] {
  let length = 16;
  while (length > 0 && !codeLengths[length - 1]) length--;
  const stack: Array<{ children: HuffmanNode[]; index: number }> = [{ children: [], index: 0 }];
  let k = 0;
  let p = stack[0];
  for (let i = 0; i < length; i++) {
    for (let j = 0; j < codeLengths[i]; j++) {
      p = stack.pop()!;
      p.children[p.index] = values[k];
      while (p.index > 0) {
        if (stack.length === 0) throw new Error('Invalid JPEG Huffman table');
        p = stack.pop()!;
      }
      p.index++;
      stack.push(p);
      while (stack.length <= i) {
        const q: { children: HuffmanNode[]; index: number } = { children: [], index: 0 };
        stack.push(q);
        p.children[p.index] = q.children;
        p = q;
      }
      k++;
    }
    if (i + 1 < length) {
      const q: { children: HuffmanNode[]; index: number } = { children: [], index: 0 };
      stack.push(q);
      p.children[p.index] = q.children;
      p = q;
    }
  }
  return stack[0].children;
}

function decodeScan(
  data: Uint8Array,
  offset: number,
  frame: JpegFrame,
  components: JpegComponent[],
  resetInterval: number,
  spectralStart: number,
  spectralEnd: number,
  successivePrev: number,
  successive: number
): number {
  const mcusPerLine = frame.mcusPerLine;
  const progressive = frame.progressive;
  const startOffset = offset;
  let bitsData = 0;
  let bitsCount = 0;

  function readBit(): number {
    if (bitsCount > 0) {
      bitsCount--;
      return (bitsData >> bitsCount) & 1;
    }
    bitsData = offset < data.length ? data[offset++] : 0;
    if (bitsData === 0xff) {
      const nextByte = offset < data.length ? data[offset++] : 0;
      if (nextByte !== 0) {
        throw new Error(`Unexpected JPEG marker 0x${((bitsData << 8) | nextByte).toString(16)}`);
      }
    }
    bitsCount = 7;
    return bitsData >>> 7;
  }

  function decodeHuffman(tree: HuffmanNode[] | undefined): number {
    if (!tree) throw new Error('Missing JPEG Huffman table');
    let node: HuffmanNode = tree;
    while (true) {
      const bit = readBit();
      node = (node as HuffmanNode[])[bit];
      if (typeof node === 'number') return node;
      if (node === undefined) throw new Error('Invalid JPEG Huffman sequence');
    }
  }

  function receive(length: number): number {
    let n = 0;
    while (length > 0) {
      n = (n << 1) | readBit();
      length--;
    }
    return n;
  }

  function receiveAndExtend(length: number): number {
    const n = receive(length);
    if (n >= 1 << (length - 1)) return n;
    return n + (-1 << length) + 1;
  }

  function decodeBaseline(component: JpegComponent, zz: Int32Array): void {
    const t = decodeHuffman(component.huffmanTableDC);
    const diff = t === 0 ? 0 : receiveAndExtend(t);
    zz[0] = component.pred += diff;
    let k = 1;
    while (k < 64) {
      const rs = decodeHuffman(component.huffmanTableAC);
      const s = rs & 15;
      const r = rs >> 4;
      if (s === 0) {
        if (r < 15) break;
        k += 16;
        continue;
      }
      k += r;
      if (k >= 64) break;
      const z = DCT_ZIGZAG[k];
      zz[z] = receiveAndExtend(s);
      k++;
    }
  }

  function decodeDCFirst(component: JpegComponent, zz: Int32Array): void {
    const t = decodeHuffman(component.huffmanTableDC);
    const diff = t === 0 ? 0 : receiveAndExtend(t) << successive;
    zz[0] = component.pred += diff;
  }

  function decodeDCSuccessive(_component: JpegComponent, zz: Int32Array): void {
    zz[0] |= readBit() << successive;
  }

  let eobrun = 0;
  function decodeACFirst(component: JpegComponent, zz: Int32Array): void {
    if (eobrun > 0) {
      eobrun--;
      return;
    }
    let k = spectralStart;
    const e = spectralEnd;
    while (k <= e) {
      const rs = decodeHuffman(component.huffmanTableAC);
      const s = rs & 15;
      const r = rs >> 4;
      if (s === 0) {
        if (r < 15) {
          eobrun = receive(r) + (1 << r) - 1;
          break;
        }
        k += 16;
        continue;
      }
      k += r;
      if (k > e) break;
      const z = DCT_ZIGZAG[k];
      zz[z] = receiveAndExtend(s) * (1 << successive);
      k++;
    }
  }

  let successiveACState = 0;
  let successiveACNextValue = 0;
  function decodeACSuccessive(component: JpegComponent, zz: Int32Array): void {
    let k = spectralStart;
    const e = spectralEnd;
    let r = 0;
    while (k <= e) {
      const z = DCT_ZIGZAG[k];
      const direction = zz[z] < 0 ? -1 : 1;
      switch (successiveACState) {
        case 0: {
          const rs = decodeHuffman(component.huffmanTableAC);
          const s = rs & 15;
          r = rs >> 4;
          if (s === 0) {
            if (r < 15) {
              eobrun = receive(r) + (1 << r);
              successiveACState = 4;
            } else {
              r = 16;
              successiveACState = 1;
            }
          } else {
            if (s !== 1) throw new Error('Invalid ACn encoding in JPEG');
            successiveACNextValue = receiveAndExtend(s);
            successiveACState = r ? 2 : 3;
          }
          continue;
        }
        case 1:
        case 2:
          if (zz[z]) {
            zz[z] += (readBit() << successive) * direction;
          } else {
            r--;
            if (r === 0) successiveACState = successiveACState === 2 ? 3 : 0;
          }
          break;
        case 3:
          if (zz[z]) {
            zz[z] += (readBit() << successive) * direction;
          } else {
            zz[z] = successiveACNextValue << successive;
            successiveACState = 0;
          }
          break;
        case 4:
          if (zz[z]) {
            zz[z] += (readBit() << successive) * direction;
          }
          break;
      }
      k++;
    }
    if (successiveACState === 4) {
      eobrun--;
      if (eobrun === 0) successiveACState = 0;
    }
  }

  function decodeMcu(
    component: JpegComponent,
    decodeFn: (c: JpegComponent, zz: Int32Array) => void,
    mcu: number,
    row: number,
    col: number
  ): void {
    const mcuRow = (mcu / mcusPerLine) | 0;
    const mcuCol = mcu % mcusPerLine;
    const blockRow = mcuRow * component.v + row;
    const blockCol = mcuCol * component.h + col;
    const rowArr = component.blocks[blockRow];
    if (!rowArr || !rowArr[blockCol]) return;
    decodeFn(component, rowArr[blockCol]);
  }

  function decodeBlock(
    component: JpegComponent,
    decodeFn: (c: JpegComponent, zz: Int32Array) => void,
    mcu: number
  ): void {
    const blockRow = (mcu / component.blocksPerLine) | 0;
    const blockCol = mcu % component.blocksPerLine;
    const rowArr = component.blocks[blockRow];
    if (!rowArr || !rowArr[blockCol]) return;
    decodeFn(component, rowArr[blockCol]);
  }

  const componentsLength = components.length;
  const decodeFn = progressive
    ? spectralStart === 0
      ? successivePrev === 0
        ? decodeDCFirst
        : decodeDCSuccessive
      : successivePrev === 0
        ? decodeACFirst
        : decodeACSuccessive
    : decodeBaseline;

  let mcu = 0;
  const mcuExpected =
    componentsLength === 1
      ? components[0].blocksPerLine * components[0].blocksPerColumn
      : mcusPerLine * frame.mcusPerColumn;
  if (!Number.isFinite(mcuExpected) || mcuExpected < 0) {
    throw new Error('Invalid MCU count in JPEG');
  }
  const interval = resetInterval || mcuExpected;

  while (mcu < mcuExpected) {
    for (let i = 0; i < componentsLength; i++) components[i].pred = 0;
    eobrun = 0;
    successiveACState = 0;

    if (componentsLength === 1) {
      const c = components[0];
      for (let n = 0; n < interval; n++) {
        decodeBlock(c, decodeFn, mcu);
        mcu++;
        if (mcu === mcuExpected) break;
      }
    } else {
      for (let n = 0; n < interval; n++) {
        for (let i = 0; i < componentsLength; i++) {
          const c = components[i];
          for (let j = 0; j < c.v; j++) {
            for (let k = 0; k < c.h; k++) {
              decodeMcu(c, decodeFn, mcu, j, k);
            }
          }
        }
        mcu++;
        if (mcu === mcuExpected) break;
      }
    }

    if (mcu === mcuExpected) {
      while (offset < data.length - 1) {
        if (data[offset] === 0xff && data[offset + 1] !== 0x00) break;
        offset++;
      }
    }

    bitsCount = 0;
    if (offset + 1 >= data.length) break;
    const marker = (data[offset] << 8) | data[offset + 1];
    if (marker >= 0xffd0 && marker <= 0xffd7) {
      offset += 2;
    } else {
      break;
    }
  }

  return offset - startOffset;
}

function buildComponentData(component: JpegComponent): Uint8Array[] {
  const lines: Uint8Array[] = [];
  const blocksPerLine = component.blocksPerLine;
  const blocksPerColumn = component.blocksPerColumn;
  const samplesPerLine = blocksPerLine << 3;
  const qt = component.quantizationTable;
  if (!qt) throw new Error('Missing JPEG quantization table');

  const R = new Int32Array(64);
  const r = new Uint8Array(64);

  function quantizeAndInverse(zz: Int32Array, dataOut: Uint8Array, p: Int32Array): void {
    for (let i = 0; i < 64; i++) p[i] = zz[i] * qt![i];

    for (let i = 0; i < 8; ++i) {
      const row = 8 * i;
      if (
        p[1 + row] === 0 &&
        p[2 + row] === 0 &&
        p[3 + row] === 0 &&
        p[4 + row] === 0 &&
        p[5 + row] === 0 &&
        p[6 + row] === 0 &&
        p[7 + row] === 0
      ) {
        const t = (DCT_SQRT2 * p[0 + row] + 512) >> 10;
        p[0 + row] = t;
        p[1 + row] = t;
        p[2 + row] = t;
        p[3 + row] = t;
        p[4 + row] = t;
        p[5 + row] = t;
        p[6 + row] = t;
        p[7 + row] = t;
        continue;
      }

      let v0 = (DCT_SQRT2 * p[0 + row] + 128) >> 8;
      let v1 = (DCT_SQRT2 * p[4 + row] + 128) >> 8;
      let v2 = p[2 + row];
      let v3 = p[6 + row];
      let v4 = (DCT_SQRT1D2 * (p[1 + row] - p[7 + row]) + 128) >> 8;
      let v7 = (DCT_SQRT1D2 * (p[1 + row] + p[7 + row]) + 128) >> 8;
      let v5 = p[3 + row] << 4;
      let v6 = p[5 + row] << 4;

      let t = (v0 - v1 + 1) >> 1;
      v0 = (v0 + v1 + 1) >> 1;
      v1 = t;
      t = (v2 * DCT_SIN6 + v3 * DCT_COS6 + 128) >> 8;
      v2 = (v2 * DCT_COS6 - v3 * DCT_SIN6 + 128) >> 8;
      v3 = t;
      t = (v4 - v6 + 1) >> 1;
      v4 = (v4 + v6 + 1) >> 1;
      v6 = t;
      t = (v7 + v5 + 1) >> 1;
      v5 = (v7 - v5 + 1) >> 1;
      v7 = t;

      t = (v0 - v3 + 1) >> 1;
      v0 = (v0 + v3 + 1) >> 1;
      v3 = t;
      t = (v1 - v2 + 1) >> 1;
      v1 = (v1 + v2 + 1) >> 1;
      v2 = t;
      t = (v4 * DCT_SIN3 + v7 * DCT_COS3 + 2048) >> 12;
      v4 = (v4 * DCT_COS3 - v7 * DCT_SIN3 + 2048) >> 12;
      v7 = t;
      t = (v5 * DCT_SIN1 + v6 * DCT_COS1 + 2048) >> 12;
      v5 = (v5 * DCT_COS1 - v6 * DCT_SIN1 + 2048) >> 12;
      v6 = t;

      p[0 + row] = v0 + v7;
      p[7 + row] = v0 - v7;
      p[1 + row] = v1 + v6;
      p[6 + row] = v1 - v6;
      p[2 + row] = v2 + v5;
      p[5 + row] = v2 - v5;
      p[3 + row] = v3 + v4;
      p[4 + row] = v3 - v4;
    }

    for (let col = 0; col < 8; ++col) {
      if (
        p[8 + col] === 0 &&
        p[16 + col] === 0 &&
        p[24 + col] === 0 &&
        p[32 + col] === 0 &&
        p[40 + col] === 0 &&
        p[48 + col] === 0 &&
        p[56 + col] === 0
      ) {
        const t = (DCT_SQRT2 * p[col] + 8192) >> 14;
        p[col] = t;
        p[8 + col] = t;
        p[16 + col] = t;
        p[24 + col] = t;
        p[32 + col] = t;
        p[40 + col] = t;
        p[48 + col] = t;
        p[56 + col] = t;
        continue;
      }

      let v0 = (DCT_SQRT2 * p[col] + 2048) >> 12;
      let v1 = (DCT_SQRT2 * p[32 + col] + 2048) >> 12;
      let v2 = p[16 + col];
      let v3 = p[48 + col];
      let v4 = (DCT_SQRT1D2 * (p[8 + col] - p[56 + col]) + 2048) >> 12;
      let v7 = (DCT_SQRT1D2 * (p[8 + col] + p[56 + col]) + 2048) >> 12;
      let v5 = p[24 + col];
      let v6 = p[40 + col];

      let t = (v0 - v1 + 1) >> 1;
      v0 = (v0 + v1 + 1) >> 1;
      v1 = t;
      t = (v2 * DCT_SIN6 + v3 * DCT_COS6 + 2048) >> 12;
      v2 = (v2 * DCT_COS6 - v3 * DCT_SIN6 + 2048) >> 12;
      v3 = t;
      t = (v4 - v6 + 1) >> 1;
      v4 = (v4 + v6 + 1) >> 1;
      v6 = t;
      t = (v7 + v5 + 1) >> 1;
      v5 = (v7 - v5 + 1) >> 1;
      v7 = t;

      t = (v0 - v3 + 1) >> 1;
      v0 = (v0 + v3 + 1) >> 1;
      v3 = t;
      t = (v1 - v2 + 1) >> 1;
      v1 = (v1 + v2 + 1) >> 1;
      v2 = t;
      t = (v4 * DCT_SIN3 + v7 * DCT_COS3 + 2048) >> 12;
      v4 = (v4 * DCT_COS3 - v7 * DCT_SIN3 + 2048) >> 12;
      v7 = t;
      t = (v5 * DCT_SIN1 + v6 * DCT_COS1 + 2048) >> 12;
      v5 = (v5 * DCT_COS1 - v6 * DCT_SIN1 + 2048) >> 12;
      v6 = t;

      p[col] = v0 + v7;
      p[56 + col] = v0 - v7;
      p[8 + col] = v1 + v6;
      p[48 + col] = v1 - v6;
      p[16 + col] = v2 + v5;
      p[40 + col] = v2 - v5;
      p[24 + col] = v3 + v4;
      p[32 + col] = v3 - v4;
    }

    for (let i = 0; i < 64; ++i) {
      const sample = 128 + ((p[i] + 8) >> 4);
      dataOut[i] = sample < 0 ? 0 : sample > 0xff ? 0xff : sample;
    }
  }

  for (let blockRow = 0; blockRow < blocksPerColumn; blockRow++) {
    const scanLine = blockRow << 3;
    for (let i = 0; i < 8; i++) lines.push(new Uint8Array(samplesPerLine));
    for (let blockCol = 0; blockCol < blocksPerLine; blockCol++) {
      quantizeAndInverse(component.blocks[blockRow][blockCol], r, R);
      let off = 0;
      const sample = blockCol << 3;
      for (let j = 0; j < 8; j++) {
        const line = lines[scanLine + j];
        for (let i = 0; i < 8; i++) line[sample + i] = r[off++];
      }
    }
  }
  return lines;
}

function clampByte(a: number): number {
  return a <= 0 ? 0 : a >= 255 ? 255 : Math.round(a);
}

/**
 * Detects non-standard 4-channel CMYK JPEG polarity errors by sampling up to 16,384 pixels:
 *  - 'invert-cmy': C, M, Y are inverted (255 - ink) while K is normal (e.g. non-standard YCCK
 *    where CMY were transformed to YCbCr without inversion while K was inverted, or unmarked CMYK
 *    with inverted CMY and normal K). Paper white shows up as ~300% CMY / ~0% K and CMY correlates
 *    strongly negatively with K without blowing up high-K pixels past physical press TAC if flipped.
 *  - 'invert-all': Unmarked 4-component JPEG (stripped APP14) that still holds Adobe-inverted
 *    samples across all four channels (paper white shows up near 400% TAC).
 */
export function detectCmykPolarityFix(
  cmyk: Uint8Array,
  hasAdobeSegment: boolean
): CmykPolarityFix {
  const pixelCount = Math.floor(cmyk.length / 4);
  if (pixelCount < 16) return 'none';

  const step = Math.max(1, Math.floor(pixelCount / 16384));
  let samples = 0;
  let sumCmy = 0;
  let sumK = 0;
  let sumCmy2 = 0;
  let sumK2 = 0;
  let sumCmyK = 0;
  let sumTac = 0;
  let highTacCount = 0;
  let highCmyLowKCount = 0;
  let invHighCmyLowKCount = 0;
  let lowKCount = 0;
  let lowKCmySum = 0;
  let lowKMinCmySum = 0;
  let highKCount = 0;
  let highKCmySum = 0;
  let highKInvBadTacCount = 0;

  for (let i = 0; i < pixelCount; i += step) {
    const off = i * 4;
    const c = cmyk[off];
    const m = cmyk[off + 1];
    const y = cmyk[off + 2];
    const k = cmyk[off + 3];
    const cmy = (c + m + y) / 3;
    const tac = c + m + y + k;

    samples++;
    sumCmy += cmy;
    sumK += k;
    sumCmy2 += cmy * cmy;
    sumK2 += k * k;
    sumCmyK += cmy * k;
    sumTac += tac;

    if (tac >= 900) highTacCount++;
    if (c >= 200 && m >= 200 && y >= 200 && k <= 40) highCmyLowKCount++;
    if (c <= 55 && m <= 55 && y <= 55 && k <= 40) invHighCmyLowKCount++;

    if (k <= 40) {
      lowKCount++;
      lowKCmySum += cmy;
      lowKMinCmySum += Math.min(c, m, y);
    } else if (k >= 120) {
      highKCount++;
      highKCmySum += cmy;
      const invTac = 765 - (c + m + y) + k;
      if (invTac >= 860) highKInvBadTacCount++;
    }
  }

  if (samples < 16) return 'none';

  const meanCmy = sumCmy / samples;
  const meanK = sumK / samples;
  const meanTac = sumTac / samples;
  const varCmy = Math.max(0, sumCmy2 / samples - meanCmy * meanCmy);
  const varK = Math.max(0, sumK2 / samples - meanK * meanK);
  const stdK = Math.sqrt(varK);
  const corr =
    varCmy > 25 && varK > 25 ? (sumCmyK / samples - meanCmy * meanK) / Math.sqrt(varCmy * varK) : 0;

  const highTacFrac = highTacCount / samples;
  const highCmyLowKFrac = highCmyLowKCount / samples;
  const invHighCmyLowKFrac = invHighCmyLowKCount / samples;
  const lowKFrac = lowKCount / samples;
  const highKFrac = highKCount / samples;
  const lowKCmy = lowKCount > 0 ? lowKCmySum / lowKCount : 0;
  const lowKMinCmy = lowKCount > 0 ? lowKMinCmySum / lowKCount : 0;
  const highKCmy = highKCount > 0 ? highKCmySum / highKCount : 0;
  const highKInvBadTacFrac = highKCount > 0 ? highKInvBadTacCount / highKCount : 0;

  // 1. Stripped-APP14 Adobe-inverted CMYK (all 4 channels inverted -> white lands near 400% TAC)
  if (
    !hasAdobeSegment &&
    highTacFrac >= 0.2 &&
    meanTac >= 660 &&
    lowKCount < samples * 0.9 &&
    stdK >= 15
  ) {
    return 'invert-all';
  }

  // 2. Non-standard CMY-inverted / K-normal CMYK (e.g. non-inverted YCbCr CMY + inverted K)
  // Guard against solid swatches (stdK >= 15/25) and normal vibrant posters with K-only black text
  // (lowKMinCmy elevated + inverting CMY must not push high-K pixels past physical press TAC).
  if (
    stdK >= 15 &&
    lowKFrac >= 0.02 &&
    highKFrac >= 0.02 &&
    highKInvBadTacFrac <= 0.15
  ) {
    const clearInvertedDoc =
      highCmyLowKFrac >= 0.25 &&
      invHighCmyLowKFrac < 0.02 &&
      lowKMinCmy >= 200;
    const clearInvertedPhoto =
      stdK >= 25 &&
      lowKCmy >= highKCmy + 45 &&
      ((highCmyLowKFrac >= 0.08 &&
        highCmyLowKFrac > invHighCmyLowKFrac * 2 &&
        lowKMinCmy >= 95 &&
        corr <= -0.35) ||
        (lowKMinCmy >= 55 && corr <= -0.45));
    if (clearInvertedDoc || clearInvertedPhoto) {
      return 'invert-cmy';
    }
  }

  return 'none';
}

function applyCmykPolarityFix(cmyk: Uint8Array, fix: CmykPolarityFix): void {
  if (fix === 'none') return;
  if (fix === 'invert-cmy') {
    for (let i = 0; i + 3 < cmyk.length; i += 4) {
      cmyk[i] = 255 - cmyk[i];
      cmyk[i + 1] = 255 - cmyk[i + 1];
      cmyk[i + 2] = 255 - cmyk[i + 2];
    }
  } else {
    for (let i = 0; i < cmyk.length; i++) {
      cmyk[i] = 255 - cmyk[i];
    }
  }
}

function parseExifDpi(exifPayload: Uint8Array): { dpiX?: number; dpiY?: number } {
  if (exifPayload.length < 14) return {};
  const tiff = exifPayload[0] === 0 ? 1 : 0; // after EXIF\0 (+optional NUL)
  const start = exifPayload[0] === 0x49 || exifPayload[0] === 0x4d ? 0 : tiff;
  if (start + 8 > exifPayload.length) return {};
  const dv = new DataView(exifPayload.buffer, exifPayload.byteOffset, exifPayload.byteLength);
  const order = dv.getUint16(start, false);
  if (order !== 0x4949 && order !== 0x4d4d) return {};
  const le = order === 0x4949;
  const u16 = (at: number) => (at + 2 <= exifPayload.length ? dv.getUint16(at, le) : 0);
  const u32 = (at: number) => (at + 4 <= exifPayload.length ? dv.getUint32(at, le) : 0);
  if (u16(start + 2) !== 0x2a) return {};
  const ifd = start + u32(start + 4);
  if (ifd + 2 > exifPayload.length) return {};
  const count = Math.min(48, u16(ifd));
  let xRes: number | undefined;
  let yRes: number | undefined;
  let unit = 2; // default inch

  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > exifPayload.length) break;
    const tag = u16(entry);
    const type = u16(entry + 2);
    if ((tag === 0x011a || tag === 0x011b) && type === 5) {
      const valOff = start + u32(entry + 8);
      if (valOff + 8 <= exifPayload.length) {
        const num = u32(valOff);
        const den = u32(valOff + 4);
        if (den > 0) {
          const val = num / den;
          if (tag === 0x011a) xRes = val;
          else yRes = val;
        }
      }
    } else if (tag === 0x0128) {
      unit = u16(entry + 8) || 2;
    }
  }
  const factor = unit === 3 ? 2.54 : 1;
  const dpiX = xRes && xRes > 5 && xRes < 4800 ? Math.round(xRes * factor) : undefined;
  const dpiY = yRes && yRes > 5 && yRes < 4800 ? Math.round(yRes * factor) : dpiX;
  return { dpiX, dpiY };
}

/**
 * Decodes JPEG streams (including CMYK/YCCK 4-component streams with or without APP14,
 * and 1/3-component Grayscale/YCbCr/RGB JPEGs) cleanly in pure TypeScript.
 */
export function decodeJpegRawSamples(data: Uint8Array): DecodedJpegResult {
  if (!data || data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) {
    throw new Error('Invalid JPEG stream');
  }

  let offset = 0;
  const readUint16 = (): number => {
    const v = (data[offset] << 8) | data[offset + 1];
    offset += 2;
    return v;
  };
  const readBlock = (): Uint8Array => {
    const len = readUint16();
    const end = Math.min(data.length, offset + Math.max(0, len - 2));
    const slice = data.subarray(offset, end);
    offset = end;
    return slice;
  };

  let jfif: { densityUnits: number; xDensity: number; yDensity: number } | undefined;
  let exifDpi: { dpiX?: number; dpiY?: number } = {};
  let adobe: { transformCode: number } | undefined;
  let frame: JpegFrame | undefined;
  let resetInterval = 0;
  const quantizationTables: Int32Array[] = [];
  const huffmanTablesDC: HuffmanNode[][] = [];
  const huffmanTablesAC: HuffmanNode[][] = [];

  readUint16(); // SOI
  let marker = readUint16();

  while (marker !== 0xffd9 && offset <= data.length) {
    if (marker === 0xff00) {
      if (offset + 2 > data.length) break;
      marker = readUint16();
      continue;
    }
    if ((marker >= 0xffe0 && marker <= 0xffef) || marker === 0xfffe) {
      const appData = readBlock();
      if (
        marker === 0xffe0 &&
        appData.length >= 12 &&
        appData[0] === 0x4a &&
        appData[1] === 0x46 &&
        appData[2] === 0x49 &&
        appData[3] === 0x46 &&
        appData[4] === 0
      ) {
        jfif = {
          densityUnits: appData[7],
          xDensity: (appData[8] << 8) | appData[9],
          yDensity: (appData[10] << 8) | appData[11],
        };
      } else if (
        marker === 0xffe1 &&
        appData.length >= 14 &&
        appData[0] === 0x45 &&
        appData[1] === 0x78 &&
        appData[2] === 0x69 &&
        appData[3] === 0x66 &&
        appData[4] === 0
      ) {
        exifDpi = parseExifDpi(appData.subarray(5));
      } else if (
        marker === 0xffee &&
        appData.length >= 12 &&
        appData[0] === 0x41 &&
        appData[1] === 0x64 &&
        appData[2] === 0x6f &&
        appData[3] === 0x62 &&
        appData[4] === 0x65
      ) {
        adobe = { transformCode: appData[11] };
      }
    } else if (marker === 0xffdb) {
      const len = readUint16();
      const end = Math.min(data.length, offset + len - 2);
      while (offset < end) {
        const spec = data[offset++];
        const table = new Int32Array(64);
        if (spec >> 4 === 0) {
          for (let j = 0; j < 64; j++) table[DCT_ZIGZAG[j]] = data[offset++];
        } else {
          for (let j = 0; j < 64; j++) table[DCT_ZIGZAG[j]] = readUint16();
        }
        quantizationTables[spec & 15] = table;
      }
    } else if (marker === 0xffc0 || marker === 0xffc1 || marker === 0xffc2) {
      readUint16();
      const precision = data[offset++];
      const scanLines = readUint16();
      const samplesPerLine = readUint16();
      const componentsCount = data[offset++];
      frame = {
        extended: marker === 0xffc1,
        progressive: marker === 0xffc2,
        precision,
        scanLines,
        samplesPerLine,
        components: {},
        componentsOrder: [],
        maxH: 0,
        maxV: 0,
        mcusPerLine: 0,
        mcusPerColumn: 0,
      };
      for (let i = 0; i < componentsCount; i++) {
        const id = data[offset];
        const h = data[offset + 1] >> 4;
        const v = data[offset + 1] & 15;
        const qId = data[offset + 2];
        offset += 3;
        frame.componentsOrder.push(id);
        frame.components[id] = {
          h: Math.max(1, h),
          v: Math.max(1, v),
          quantizationIdx: qId,
          blocksPerColumn: 0,
          blocksPerLine: 0,
          blocks: [],
          pred: 0,
        };
      }
      for (const id of frame.componentsOrder) {
        const c = frame.components[id];
        if (c.h > frame.maxH) frame.maxH = c.h;
        if (c.v > frame.maxV) frame.maxV = c.v;
      }
      frame.mcusPerLine = Math.ceil(frame.samplesPerLine / 8 / frame.maxH);
      frame.mcusPerColumn = Math.ceil(frame.scanLines / 8 / frame.maxV);
      for (const id of frame.componentsOrder) {
        const c = frame.components[id];
        c.blocksPerLine = Math.ceil((Math.ceil(frame.samplesPerLine / 8) * c.h) / frame.maxH);
        c.blocksPerColumn = Math.ceil((Math.ceil(frame.scanLines / 8) * c.v) / frame.maxV);
        const rowsMcu = frame.mcusPerColumn * c.v;
        const colsMcu = frame.mcusPerLine * c.h;
        for (let r = 0; r < rowsMcu; r++) {
          const row: Int32Array[] = [];
          for (let col = 0; col < colsMcu; col++) row.push(new Int32Array(64));
          c.blocks.push(row);
        }
      }
    } else if (marker === 0xffc4) {
      const len = readUint16();
      let i = 2;
      while (i < len && offset < data.length) {
        const spec = data[offset++];
        const lengths = new Uint8Array(16);
        let sum = 0;
        for (let j = 0; j < 16; j++) sum += lengths[j] = data[offset++];
        const vals = new Uint8Array(sum);
        for (let j = 0; j < sum; j++) vals[j] = data[offset++];
        i += 17 + sum;
        const target = spec >> 4 === 0 ? huffmanTablesDC : huffmanTablesAC;
        target[spec & 15] = buildHuffmanTable(lengths, vals);
      }
    } else if (marker === 0xffdd) {
      readUint16();
      resetInterval = readUint16();
    } else if (marker === 0xffdc) {
      readUint16();
      readUint16();
    } else if (marker === 0xffda) {
      if (!frame) throw new Error('JPEG SOS before SOF');
      readUint16();
      const selCount = data[offset++];
      const comps: JpegComponent[] = [];
      for (let i = 0; i < selCount; i++) {
        const id = data[offset++];
        const c = frame.components[id];
        if (!c) throw new Error(`Unknown JPEG component ${id}`);
        const spec = data[offset++];
        c.huffmanTableDC = huffmanTablesDC[spec >> 4];
        c.huffmanTableAC = huffmanTablesAC[spec & 15];
        comps.push(c);
      }
      const spectralStart = data[offset++];
      const spectralEnd = data[offset++];
      const approx = data[offset++];
      offset += decodeScan(
        data,
        offset,
        frame,
        comps,
        resetInterval,
        spectralStart,
        spectralEnd,
        approx >> 4,
        approx & 15
      );
    } else if (marker === 0xffff) {
      if (data[offset] !== 0xff) offset--;
    } else if (marker >= 0xffc0 && marker <= 0xfffe) {
      // Skip any other unknown length-prefixed marker cleanly
      readBlock();
    } else {
      break;
    }

    if (offset + 2 > data.length) break;
    marker = readUint16();
  }

  if (!frame) throw new Error('JPEG stream contains no image frame');
  for (const id of frame.componentsOrder) {
    const c = frame.components[id];
    c.quantizationTable = quantizationTables[c.quantizationIdx];
    if (!c.quantizationTable) throw new Error(`Missing quantization table ${c.quantizationIdx}`);
  }

  const width = frame.samplesPerLine;
  const height = frame.scanLines;
  const comps = frame.componentsOrder.map((id) => {
    const c = frame.components[id];
    return {
      lines: buildComponentData(c),
      scaleX: c.h / frame.maxH,
      scaleY: c.v / frame.maxV,
    };
  });

  let dpiX = exifDpi.dpiX;
  let dpiY = exifDpi.dpiY;
  if (!dpiX && jfif && jfif.xDensity > 0 && jfif.yDensity > 0) {
    if (jfif.densityUnits === 1) {
      dpiX = jfif.xDensity;
      dpiY = jfif.yDensity;
    } else if (jfif.densityUnits === 2) {
      dpiX = Math.round(jfif.xDensity * 2.54);
      dpiY = Math.round(jfif.yDensity * 2.54);
    }
  }

  if (comps.length === 4) {
    const cmyk = new Uint8Array(width * height * 4);
    const hasAdobe = Boolean(adobe);
    const transform = adobe ? adobe.transformCode : null;
    const isYcck = hasAdobe && transform !== 0; // transform 1 or 2 -> YCCK
    const isAdobeInverted = hasAdobe && transform === 0; // Adobe inverted CMYK (255 = 0% ink)

    const [c0, c1, c2, c3] = comps;
    let outPtr = 0;
    for (let y = 0; y < height; y++) {
      const l0 = c0.lines[(y * c0.scaleY) | 0];
      const l1 = c1.lines[(y * c1.scaleY) | 0];
      const l2 = c2.lines[(y * c2.scaleY) | 0];
      const l3 = c3.lines[(y * c3.scaleY) | 0];
      for (let x = 0; x < width; x++) {
        const s0 = l0[(x * c0.scaleX) | 0];
        const s1 = l1[(x * c1.scaleX) | 0];
        const s2 = l2[(x * c2.scaleX) | 0];
        const s3 = l3[(x * c3.scaleX) | 0];
        if (isYcck) {
          // YCCK stores inverted C, M, Y encoded via ITU YCbCr plus inverted K
          cmyk[outPtr++] = 255 - clampByte(s0 + 1.402 * (s2 - 128));
          cmyk[outPtr++] = 255 - clampByte(s0 - 0.3441363 * (s1 - 128) - 0.71413636 * (s2 - 128));
          cmyk[outPtr++] = 255 - clampByte(s0 + 1.772 * (s1 - 128));
          cmyk[outPtr++] = 255 - s3;
        } else if (isAdobeInverted) {
          cmyk[outPtr++] = 255 - s0;
          cmyk[outPtr++] = 255 - s1;
          cmyk[outPtr++] = 255 - s2;
          cmyk[outPtr++] = 255 - s3;
        } else {
          // Unmarked 4-component plain CMYK: 0 = 0% ink, 255 = 100% ink
          cmyk[outPtr++] = s0;
          cmyk[outPtr++] = s1;
          cmyk[outPtr++] = s2;
          cmyk[outPtr++] = s3;
        }
      }
    }
    const cmykPolarityFix = detectCmykPolarityFix(cmyk, hasAdobe);
    if (cmykPolarityFix !== 'none') {
      applyCmykPolarityFix(cmyk, cmykPolarityFix);
    }
    return {
      width,
      height,
      components: 4,
      cmyk,
      dpiX,
      dpiY,
      adobeTransform: transform,
      hasAdobeSegment: hasAdobe,
      cmykPolarityFix,
    };
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  if (comps.length === 1) {
    const c0 = comps[0];
    let ptr = 0;
    for (let y = 0; y < height; y++) {
      const l0 = c0.lines[(y * c0.scaleY) | 0];
      for (let x = 0; x < width; x++) {
        const v = l0[(x * c0.scaleX) | 0];
        rgba[ptr++] = v;
        rgba[ptr++] = v;
        rgba[ptr++] = v;
        rgba[ptr++] = 255;
      }
    }
  } else if (comps.length === 3) {
    const useYCbCr = jfif ? true : adobe ? adobe.transformCode !== 0 : true;
    const [c0, c1, c2] = comps;
    let ptr = 0;
    for (let y = 0; y < height; y++) {
      const l0 = c0.lines[(y * c0.scaleY) | 0];
      const l1 = c1.lines[(y * c1.scaleY) | 0];
      const l2 = c2.lines[(y * c2.scaleY) | 0];
      for (let x = 0; x < width; x++) {
        const s0 = l0[(x * c0.scaleX) | 0];
        const s1 = l1[(x * c1.scaleX) | 0];
        const s2 = l2[(x * c2.scaleX) | 0];
        if (!useYCbCr) {
          rgba[ptr++] = s0;
          rgba[ptr++] = s1;
          rgba[ptr++] = s2;
        } else {
          rgba[ptr++] = clampByte(s0 + 1.402 * (s2 - 128));
          rgba[ptr++] = clampByte(s0 - 0.3441363 * (s1 - 128) - 0.71413636 * (s2 - 128));
          rgba[ptr++] = clampByte(s0 + 1.772 * (s1 - 128));
        }
        rgba[ptr++] = 255;
      }
    }
  }

  return {
    width,
    height,
    components: comps.length,
    rgba,
    dpiX,
    dpiY,
    adobeTransform: adobe ? adobe.transformCode : null,
    hasAdobeSegment: Boolean(adobe),
  };
}

/**
 * Applies EXIF orientation (1..8) cleanly to an RGBA buffer.
 */
export function applyExifOrientationToRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  orientation: number
): { rgba: Uint8ClampedArray; width: number; height: number } {
  if (orientation <= 1 || orientation > 8) {
    return { rgba, width, height };
  }
  const swap = orientation >= 5;
  const outW = swap ? height : width;
  const outH = swap ? width : height;
  const out = new Uint8ClampedArray(outW * outH * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let dx = x;
      let dy = y;
      switch (orientation) {
        case 2: dx = width - 1 - x; dy = y; break;
        case 3: dx = width - 1 - x; dy = height - 1 - y; break;
        case 4: dx = x; dy = height - 1 - y; break;
        case 5: dx = y; dy = x; break;
        case 6: dx = height - 1 - y; dy = x; break;
        case 7: dx = height - 1 - y; dy = width - 1 - x; break;
        case 8: dx = y; dy = width - 1 - x; break;
      }
      const src = (y * width + x) * 4;
      const dst = (dy * outW + dx) * 4;
      out[dst] = rgba[src];
      out[dst + 1] = rgba[src + 1];
      out[dst + 2] = rgba[src + 2];
      out[dst + 3] = rgba[src + 3];
    }
  }

  return { rgba: out, width: outW, height: outH };
}
