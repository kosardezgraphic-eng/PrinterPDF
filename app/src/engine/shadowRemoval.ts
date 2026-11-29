import type { ShadowBalanceSettings } from '@shared/models';

export const DEFAULT_SHADOW_BALANCE: ShadowBalanceSettings = {
  enabled: false,
  auto: true,
  strength: 75,
  radius: 14,
  whitePoint: 75,
  textClarity: 30,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function normalizeShadowBalance(
  sb?: Partial<ShadowBalanceSettings> | null
): ShadowBalanceSettings {
  return {
    enabled: Boolean(sb?.enabled),
    auto: sb?.auto !== undefined ? Boolean(sb.auto) : DEFAULT_SHADOW_BALANCE.auto,
    strength:
      typeof sb?.strength === 'number' && Number.isFinite(sb.strength)
        ? clamp(Math.round(sb.strength), 0, 100)
        : DEFAULT_SHADOW_BALANCE.strength,
    radius:
      typeof sb?.radius === 'number' && Number.isFinite(sb.radius)
        ? clamp(Math.round(sb.radius), 4, 30)
        : DEFAULT_SHADOW_BALANCE.radius,
    whitePoint:
      typeof sb?.whitePoint === 'number' && Number.isFinite(sb.whitePoint)
        ? clamp(Math.round(sb.whitePoint), 0, 100)
        : DEFAULT_SHADOW_BALANCE.whitePoint,
    textClarity:
      typeof sb?.textClarity === 'number' && Number.isFinite(sb.textClarity)
        ? clamp(Math.round(sb.textClarity), 0, 100)
        : DEFAULT_SHADOW_BALANCE.textClarity,
  };
}

export interface IlluminationAnalysis {
  hasUnevenLighting: boolean;
  /** 0..1 score indicating severity of shadows/uneven illumination */
  shadowSeverity: number;
  minPaperLuminance: number;
  maxPaperLuminance: number;
  medianPaperLuminance: number;
  recommended: ShadowBalanceSettings;
}

/**
 * O(N) 1D sliding window extremum (max or min) along a strided line using a monotonic deque.
 */
function slidingExtremumLine(
  src: Float32Array,
  dst: Float32Array,
  offset: number,
  stride: number,
  length: number,
  radius: number,
  deque: Int32Array,
  isMax: boolean
): void {
  if (length <= 0) return;
  const r = Math.max(1, radius);
  let head = 0;
  let tail = 0;

  // Prime deque with initial window [0 .. min(length - 1, r)]
  const primeEnd = Math.min(length - 1, r);
  for (let i = 0; i <= primeEnd; i++) {
    const val = src[offset + i * stride];
    while (
      tail > head &&
      (isMax
        ? src[offset + deque[tail - 1] * stride] <= val
        : src[offset + deque[tail - 1] * stride] >= val)
    ) {
      tail--;
    }
    deque[tail++] = i;
  }

  for (let x = 0; x < length; x++) {
    const leftBound = x - r;
    if (head < tail && deque[head] < leftBound) {
      head++;
    }
    const rightBound = x + r;
    if (rightBound < length && rightBound > primeEnd) {
      const val = src[offset + rightBound * stride];
      while (
        tail > head &&
        (isMax
          ? src[offset + deque[tail - 1] * stride] <= val
          : src[offset + deque[tail - 1] * stride] >= val)
      ) {
        tail--;
      }
      deque[tail++] = rightBound;
    }
    dst[offset + x * stride] = src[offset + deque[head] * stride];
  }
}

function morphExtrema2D(
  buf: Float32Array,
  tmp: Float32Array,
  w: number,
  h: number,
  radius: number,
  deque: Int32Array,
  isMax: boolean
): void {
  for (let y = 0; y < h; y++) {
    slidingExtremumLine(buf, tmp, y * w, 1, w, radius, deque, isMax);
  }
  for (let x = 0; x < w; x++) {
    slidingExtremumLine(tmp, buf, x, w, h, radius, deque, isMax);
  }
}

function boxBlur2D(
  buf: Float32Array,
  tmp: Float32Array,
  w: number,
  h: number,
  radius: number
): void {
  const r = Math.max(1, radius);
  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let sum = 0;
    let count = 0;
    const initEnd = Math.min(w - 1, r);
    for (let x = 0; x <= initEnd; x++) {
      sum += buf[rowOff + x];
      count++;
    }
    for (let x = 0; x < w; x++) {
      tmp[rowOff + x] = sum / count;
      const leave = x - r;
      if (leave >= 0) {
        sum -= buf[rowOff + leave];
        count--;
      }
      const enter = x + r + 1;
      if (enter < w) {
        sum += buf[rowOff + enter];
        count++;
      }
    }
  }
  // Vertical pass
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let count = 0;
    const initEnd = Math.min(h - 1, r);
    for (let y = 0; y <= initEnd; y++) {
      sum += tmp[y * w + x];
      count++;
    }
    for (let y = 0; y < h; y++) {
      buf[y * w + x] = sum / count;
      const leave = y - r;
      if (leave >= 0) {
        sum -= tmp[leave * w + x];
        count--;
      }
      const enter = y + r + 1;
      if (enter < h) {
        sum += tmp[enter * w + x];
        count++;
      }
    }
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Analyzes local paper illumination across grid patches of a document image
 * and returns adaptive, editable shadow-balancing parameters.
 */
export function analyzePageIllumination(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): IlluminationAnalysis {
  if (width < 8 || height < 8 || rgba.length < width * height * 4) {
    return {
      hasUnevenLighting: false,
      shadowSeverity: 0,
      minPaperLuminance: 245,
      maxPaperLuminance: 245,
      medianPaperLuminance: 245,
      recommended: { ...DEFAULT_SHADOW_BALANCE, enabled: true, auto: true },
    };
  }

  const maxSide = 128;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const w = Math.max(16, Math.round(width * scale));
  const h = Math.max(16, Math.round(height * scale));
  const lum = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor((y * height) / h);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor((x * width) / w);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * width) / w));
      let acc = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (sy * width + sx) * 4;
          acc += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
          cnt++;
        }
      }
      lum[y * w + x] = cnt > 0 ? acc / cnt : 255;
    }
  }

  const gridCols = Math.min(8, Math.max(3, Math.floor(w / 10)));
  const gridRows = Math.min(8, Math.max(3, Math.floor(h / 10)));
  const blockBgLums: number[] = [];
  const blockContrasts: number[] = [];

  for (let gy = 0; gy < gridRows; gy++) {
    const y0 = Math.floor((gy * h) / gridRows);
    const y1 = Math.floor(((gy + 1) * h) / gridRows);
    for (let gx = 0; gx < gridCols; gx++) {
      const x0 = Math.floor((gx * w) / gridCols);
      const x1 = Math.floor(((gx + 1) * w) / gridCols);
      const vals: number[] = [];
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          vals.push(lum[y * w + x]);
        }
      }
      if (vals.length < 4) continue;
      vals.sort((a, b) => a - b);
      const p90 = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.9))];
      const p10 = vals[Math.floor(vals.length * 0.1)];
      // Exclude pure black exterior borders when judging paper illumination
      if (p90 >= 22) {
        blockBgLums.push(p90);
        blockContrasts.push(p90 - p10);
      }
    }
  }

  if (blockBgLums.length === 0) {
    return {
      hasUnevenLighting: false,
      shadowSeverity: 0,
      minPaperLuminance: 245,
      maxPaperLuminance: 245,
      medianPaperLuminance: 245,
      recommended: { ...DEFAULT_SHADOW_BALANCE, enabled: true, auto: true },
    };
  }

  blockBgLums.sort((a, b) => a - b);
  const lowIdx = Math.min(blockBgLums.length - 1, Math.floor(blockBgLums.length * 0.08));
  const highIdx = Math.min(blockBgLums.length - 1, Math.floor(blockBgLums.length * 0.92));
  const midIdx = Math.floor(blockBgLums.length * 0.5);

  const minPaperLuminance = Math.round(blockBgLums[lowIdx]);
  const maxPaperLuminance = Math.round(blockBgLums[highIdx]);
  const medianPaperLuminance = Math.round(blockBgLums[midIdx]);
  const unevenness = Math.max(0, maxPaperLuminance - minPaperLuminance);

  // Measure median contrast in patches that actually have ink (contrast > 15)
  const inkedContrasts = blockContrasts.filter((c) => c > 15).sort((a, b) => a - b);
  const lowContrast =
    inkedContrasts.length > 0
      ? inkedContrasts[Math.floor(inkedContrasts.length * 0.25)]
      : 80;

  const rangeFactor = clamp(unevenness / 140, 0, 1);
  const dimFactor = clamp((195 - medianPaperLuminance) / 110, 0, 1);
  const shadowSeverity = clamp(Math.max(rangeFactor, dimFactor * 0.75), 0, 1);
  const hasUnevenLighting = unevenness >= 28 || medianPaperLuminance < 185;

  const strength = hasUnevenLighting
    ? clamp(Math.round(58 + shadowSeverity * 34), 50, 94)
    : 52;
  const whitePoint = clamp(
    Math.round(68 + dimFactor * 16 + rangeFactor * 8),
    60,
    90
  );
  const lowContrastBoost = clamp((90 - lowContrast) / 70, 0, 1);
  const textClarity = clamp(
    Math.round(24 + shadowSeverity * 18 + lowContrastBoost * 16),
    18,
    58
  );
  const radius = unevenness >= 65 ? 16 : unevenness >= 35 ? 14 : 12;

  return {
    hasUnevenLighting,
    shadowSeverity,
    minPaperLuminance,
    maxPaperLuminance,
    medianPaperLuminance,
    recommended: {
      enabled: true,
      auto: true,
      strength,
      radius,
      whitePoint,
      textClarity,
    },
  };
}

/**
 * Spatial illumination balancing & shadow removal for mobile-captured documents.
 * Estimates the smooth local paper background per channel via downsampled morphological
 * closing (dilate -> erode) + multi-pass box blur, normalizes local lighting evenly,
 * and enhances ink legibility while preserving colors of stamps/signatures/graphics.
 */
export function balanceDocumentIlluminationRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rawOptions?: Partial<ShadowBalanceSettings>
): Uint8ClampedArray {
  const options = normalizeShadowBalance(rawOptions);
  if (
    !options.enabled ||
    options.strength <= 0 ||
    width < 8 ||
    height < 8 ||
    rgba.length < width * height * 4
  ) {
    return new Uint8ClampedArray(rgba);
  }

  // Downsample to a fast working illumination grid (max 240px side) using area averaging
  const maxGridSide = 240;
  const gridScale = Math.min(1, maxGridSide / Math.max(width, height));
  const gw = Math.max(12, Math.round(width * gridScale));
  const gh = Math.max(12, Math.round(height * gridScale));
  const gridCount = gw * gh;

  const rBg = new Float32Array(gridCount);
  const gBg = new Float32Array(gridCount);
  const bBg = new Float32Array(gridCount);

  for (let gy = 0; gy < gh; gy++) {
    const sy0 = Math.floor((gy * height) / gh);
    const sy1 = Math.max(sy0 + 1, Math.floor(((gy + 1) * height) / gh));
    for (let gx = 0; gx < gw; gx++) {
      const sx0 = Math.floor((gx * width) / gw);
      const sx1 = Math.max(sx0 + 1, Math.floor(((gx + 1) * width) / gw));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const rowOff = sy * width;
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (rowOff + sx) * 4;
          sr += rgba[i];
          sg += rgba[i + 1];
          sb += rgba[i + 2];
          cnt++;
        }
      }
      const di = gy * gw + gx;
      const inv = cnt > 0 ? 1 / cnt : 1;
      rBg[di] = sr * inv;
      gBg[di] = sg * inv;
      bBg[di] = sb * inv;
    }
  }

  // Radius in grid pixels as % of min grid dimension
  const morphRadius = Math.max(
    2,
    Math.min(Math.floor(Math.min(gw, gh) * 0.35), Math.round((options.radius / 100) * Math.min(gw, gh) * 0.65))
  );
  const blurRadius = Math.max(2, Math.round(morphRadius * 0.85));

  const tmp = new Float32Array(gridCount);
  const deque = new Int32Array(Math.max(gw, gh) + 4);

  // Morphological closing (Dilate -> Erode) fills dark text strokes with surrounding paper light,
  // then 2-pass separable box blur yields a silky C1-smooth illumination surface.
  for (const ch of [rBg, gBg, bBg]) {
    morphExtrema2D(ch, tmp, gw, gh, morphRadius, deque, true);
    morphExtrema2D(ch, tmp, gw, gh, Math.max(1, Math.round(morphRadius * 0.45)), deque, false);
    boxBlur2D(ch, tmp, gw, gh, blurRadius);
    boxBlur2D(ch, tmp, gw, gh, blurRadius);
  }

  const wTarget = 216 + (options.whitePoint / 100) * 39; // 216..255
  const alphaStrength = options.strength / 100;
  const inkGammaBase = 1 + (options.textClarity / 100) * 1.15;
  const paperSnapBase = clamp(0.18 + (options.whitePoint / 100) * 0.48, 0, 0.72);
  const maxGain = 4.6;

  const out = new Uint8ClampedArray(rgba.length);
  const scaleX = width > 1 ? (gw - 1) / (width - 1) : 0;
  const scaleY = height > 1 ? (gh - 1) / (height - 1) : 0;

  // Precompute x bilinear indices and weights so inner loop stays fast
  const x0Arr = new Int32Array(width);
  const x1Arr = new Int32Array(width);
  const fxArr = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const gx = x * scaleX;
    const i0 = Math.min(gw - 1, Math.floor(gx));
    const i1 = Math.min(gw - 1, i0 + 1);
    x0Arr[x] = i0;
    x1Arr[x] = i1;
    fxArr[x] = gx - i0;
  }

  for (let y = 0; y < height; y++) {
    const gy = y * scaleY;
    const y0 = Math.min(gh - 1, Math.floor(gy));
    const y1 = Math.min(gh - 1, y0 + 1);
    const fy = gy - y0;
    const ify = 1 - fy;
    const row0Off = y0 * gw;
    const row1Off = y1 * gw;
    const pxRowOff = y * width;

    for (let x = 0; x < width; x++) {
      const x0 = x0Arr[x];
      const x1 = x1Arr[x];
      const fx = fxArr[x];
      const ifx = 1 - fx;

      const w00 = ifx * ify;
      const w10 = fx * ify;
      const w01 = ifx * fy;
      const w11 = fx * fy;

      const idx00 = row0Off + x0;
      const idx10 = row0Off + x1;
      const idx01 = row1Off + x0;
      const idx11 = row1Off + x1;

      const bgR = rBg[idx00] * w00 + rBg[idx10] * w10 + rBg[idx01] * w01 + rBg[idx11] * w11;
      const bgG = gBg[idx00] * w00 + gBg[idx10] * w10 + gBg[idx01] * w01 + gBg[idx11] * w11;
      const bgB = bBg[idx00] * w00 + bBg[idx10] * w10 + bBg[idx01] * w01 + bBg[idx11] * w11;

      const pi = (pxRowOff + x) * 4;
      const r = rgba[pi];
      const g = rgba[pi + 1];
      const b = rgba[pi + 2];
      const a = rgba[pi + 3];

      const yBg = 0.2126 * bgR + 0.7152 * bgG + 0.0722 * bgB;
      // Protect near-black borders/backgrounds outside the page from sensor-noise amplification
      const weight = alphaStrength * smoothstep(10, 44, yBg);

      if (weight <= 0.001) {
        out[pi] = r;
        out[pi + 1] = g;
        out[pi + 2] = b;
        out[pi + 3] = a;
        continue;
      }

      const lumGain = Math.min(maxGain, wTarget / Math.max(18, yBg));
      const gainR = lumGain * 0.3 + Math.min(maxGain, wTarget / Math.max(18, bgR)) * 0.7;
      const gainG = lumGain * 0.3 + Math.min(maxGain, wTarget / Math.max(18, bgG)) * 0.7;
      const gainB = lumGain * 0.3 + Math.min(maxGain, wTarget / Math.max(18, bgB)) * 0.7;

      const keep = 1 - weight;
      const rMix = r * (keep + weight * gainR);
      const gMix = g * (keep + weight * gainG);
      const bMix = b * (keep + weight * gainB);

      const yMix = 0.2126 * rMix + 0.7152 * gMix + 0.0722 * bMix;
      const maxC = Math.max(rMix, gMix, bMix);
      const minC = Math.min(rMix, gMix, bMix);
      const sat = maxC > 1 ? (maxC - minC) / Math.max(255, maxC) : 0;

      // Apply ink crispness to dark strokes while preserving saturated colored stamps/logos
      const u = clamp(yMix / wTarget, 0, 1.25);
      let uAdj = u;
      if (u < 0.88) {
        const effGamma = 1 + (inkGammaBase - 1) * weight * (1 - Math.min(0.75, sat * 1.1));
        uAdj = Math.pow(u / 0.88, effGamma) * 0.88;
      } else if (u < 1.0) {
        const snap = paperSnapBase * weight * smoothstep(0.88, 0.99, u);
        uAdj = u + (1.0 - u) * snap;
      } else {
        // Compress bright specular peaks gracefully into target paper range
        uAdj = 1.0 + (u - 1.0) * 0.35;
      }

      const yTarget = clamp(uAdj * wTarget, 0, 255);
      const yScale = yMix > 0.5 ? yTarget / yMix : 1;

      out[pi] = clamp(Math.round(rMix * yScale), 0, 255);
      out[pi + 1] = clamp(Math.round(gMix * yScale), 0, 255);
      out[pi + 2] = clamp(Math.round(bMix * yScale), 0, 255);
      out[pi + 3] = a;
    }
  }

  return out;
}
