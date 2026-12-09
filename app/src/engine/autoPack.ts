import { pageCropFractions } from './pageGeometry';
import type { CustomCellSlot, MarginsMm, MeasurementUnit, PageItem } from '@shared/models';

export const MAX_IMPOSITION_GRID = 50;
export const MIN_PACK_ITEM_MM = 5;
export const MAX_PACK_ITEM_MM = 2000;

const round2 = (value: number): number => Math.round(value * 100) / 100;
const floor2 = (value: number): number => Math.floor(value * 100 + 1e-6) / 100;
const clampDim = (value: number): number =>
  Math.max(MIN_PACK_ITEM_MM, Math.min(MAX_PACK_ITEM_MM, value));

export function convertUnitToMm(value: number, unit: MeasurementUnit): number {
  if (!Number.isFinite(value)) return 0;
  switch (unit) {
    case 'cm':
      return value * 10;
    case 'inch':
      return value * 25.4;
    case 'mm':
    default:
      return value;
  }
}

export function getPageDisplayDimensionsMm(
  page: Pick<PageItem, 'widthMm' | 'heightMm' | 'rotation' | 'overrides'>
): {
  widthMm: number;
  heightMm: number;
  aspectRatio: number;
} {
  const crop = pageCropFractions(page as PageItem);
  const croppedW = Math.max(1, page.widthMm * (1 - crop.left - crop.right));
  const croppedH = Math.max(1, page.heightMm * (1 - crop.top - crop.bottom));
  const isRot90 = page.rotation === 90 || page.rotation === 270;
  const widthMm = isRot90 ? croppedH : croppedW;
  const heightMm = isRot90 ? croppedW : croppedH;
  return {
    widthMm: round2(widthMm),
    heightMm: round2(heightMm),
    aspectRatio: widthMm / Math.max(0.1, heightMm),
  };
}

export function resolveAutoPackTargetDimensions(params: {
  sourceWidthMm: number;
  sourceHeightMm: number;
  driver: 'width' | 'height';
  targetWidthMm?: number;
  targetHeightMm?: number;
  lockAspect: boolean;
}): { widthMm: number; heightMm: number } {
  const ratio = Math.max(0.05, params.sourceWidthMm) / Math.max(0.05, params.sourceHeightMm);
  const rawW = params.targetWidthMm ?? params.sourceWidthMm;
  const rawH = params.targetHeightMm ?? params.sourceHeightMm;

  if (!params.lockAspect) {
    return {
      widthMm: round2(clampDim(Number.isFinite(rawW) ? rawW : params.sourceWidthMm)),
      heightMm: round2(clampDim(Number.isFinite(rawH) ? rawH : params.sourceHeightMm)),
    };
  }

  if (params.driver === 'width') {
    const widthMm = clampDim(Number.isFinite(rawW) ? rawW : params.sourceWidthMm);
    const heightMm = clampDim(widthMm / ratio);
    return {
      widthMm: round2(widthMm),
      heightMm: round2(heightMm),
    };
  }

  const heightMm = clampDim(Number.isFinite(rawH) ? rawH : params.sourceHeightMm);
  const widthMm = clampDim(heightMm * ratio);
  return {
    widthMm: round2(widthMm),
    heightMm: round2(heightMm),
  };
}

export interface AutoPackPlanInput {
  sheetWidthMm: number;
  sheetHeightMm: number;
  baseMarginsMm: MarginsMm;
  itemWidthMm: number;
  itemHeightMm: number;
  horizontalGapMm: number;
  verticalGapMm: number;
  allowRotateForMax: boolean;
  /** Mix 0° and 90° strips on the same sheet for maximum count; false enforces a uniform regular grid. */
  allowMixedOrientation?: boolean;
  centerOnSheet: boolean;
  /** Distribute fitted pieces across the full printable area so spacing between neighbors is maximized. */
  maximizeSpacing?: boolean;
}

export interface AutoPackPlan {
  fits: boolean;
  rows: number;
  cols: number;
  totalPerSheet: number;
  rotated90: boolean;
  isHybrid: boolean;
  slots?: CustomCellSlot[];
  cellWidthMm: number;
  cellHeightMm: number;
  horizontalGutterMm: number;
  verticalGutterMm: number;
  marginsMm: MarginsMm;
  utilizationPercent: number;
}

interface PackZone {
  x: number;
  y: number;
  cols: number;
  rows: number;
  w: number;
  h: number;
  rotated90: boolean;
}

interface PackCandidate {
  total: number;
  zonesCount: number;
  primaryRotated90: boolean;
  rows: number;
  cols: number;
  cellW: number;
  cellH: number;
  usedW: number;
  usedH: number;
  zones: PackZone[];
}

function fitCount(avail: number, item: number, gap: number): number {
  const eps = 1e-4;
  if (item > avail + eps || item <= 0) return 0;
  return Math.min(MAX_IMPOSITION_GRID, Math.max(0, Math.floor((avail + gap + eps) / (item + gap))));
}

function spanLen(count: number, item: number, gap: number): number {
  return count <= 0 ? 0 : count * item + (count - 1) * gap;
}

function bestUniformZone(
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  w0: number,
  h0: number,
  gx: number,
  gy: number,
  allowRotate: boolean,
  preferRotated: boolean
): PackZone | null {
  const c0 = fitCount(boxW, w0, gx);
  const r0 = fitCount(boxH, h0, gy);
  const t0 = c0 * r0;

  let c90 = 0;
  let r90 = 0;
  let t90 = 0;
  if (allowRotate && Math.abs(w0 - h0) > 0.01) {
    c90 = fitCount(boxW, h0, gx);
    r90 = fitCount(boxH, w0, gy);
    t90 = c90 * r90;
  }

  if (t0 === 0 && t90 === 0) return null;
  const pick90 = t90 > t0 || (t90 === t0 && preferRotated && t90 > 0);
  return pick90
    ? { x: boxX, y: boxY, cols: c90, rows: r90, w: h0, h: w0, rotated90: true }
    : { x: boxX, y: boxY, cols: c0, rows: r0, w: w0, h: h0, rotated90: false };
}

function isBetterCandidate(a: PackCandidate, b: PackCandidate | null): boolean {
  if (!b) return true;
  if (a.total !== b.total) return a.total > b.total;
  if (a.zonesCount !== b.zonesCount) return a.zonesCount < b.zonesCount;
  if (a.zonesCount === 1 && b.zonesCount === 1 && a.primaryRotated90 !== b.primaryRotated90) {
    return !a.primaryRotated90;
  }
  const areaA = a.usedW * a.usedH;
  const areaB = b.usedW * b.usedH;
  return areaA < areaB - 1e-3;
}

export function computeAutoPackPlan(input: AutoPackPlanInput): AutoPackPlan {
  const baseMargins: MarginsMm = {
    top: Math.max(0, Number.isFinite(input.baseMarginsMm.top) ? input.baseMarginsMm.top : 0),
    right: Math.max(0, Number.isFinite(input.baseMarginsMm.right) ? input.baseMarginsMm.right : 0),
    bottom: Math.max(0, Number.isFinite(input.baseMarginsMm.bottom) ? input.baseMarginsMm.bottom : 0),
    left: Math.max(0, Number.isFinite(input.baseMarginsMm.left) ? input.baseMarginsMm.left : 0),
  };

  const sheetW = Math.max(10, input.sheetWidthMm);
  const sheetH = Math.max(10, input.sheetHeightMm);
  const availW = Math.max(0, sheetW - baseMargins.left - baseMargins.right);
  const availH = Math.max(0, sheetH - baseMargins.top - baseMargins.bottom);
  const gx = Math.max(0, Math.min(200, Number.isFinite(input.horizontalGapMm) ? input.horizontalGapMm : 0));
  const gy = Math.max(0, Math.min(200, Number.isFinite(input.verticalGapMm) ? input.verticalGapMm : 0));
  const w0 = round2(clampDim(Number.isFinite(input.itemWidthMm) ? input.itemWidthMm : MIN_PACK_ITEM_MM));
  const h0 = round2(clampDim(Number.isFinite(input.itemHeightMm) ? input.itemHeightMm : MIN_PACK_ITEM_MM));

  let best: PackCandidate | null = null;

  const tryRegister = (zonesRaw: PackZone[]) => {
    const zones = zonesRaw.filter((z) => z.cols > 0 && z.rows > 0);
    if (zones.length === 0) return;
    let total = 0;
    let maxRight = 0;
    let maxBottom = 0;
    for (const z of zones) {
      total += z.cols * z.rows;
      maxRight = Math.max(maxRight, z.x + spanLen(z.cols, z.w, gx));
      maxBottom = Math.max(maxBottom, z.y + spanLen(z.rows, z.h, gy));
    }
    if (total <= 0 || total > MAX_IMPOSITION_GRID * MAX_IMPOSITION_GRID) return;
    const primary = zones[0];
    const candidate: PackCandidate = {
      total,
      zonesCount: zones.length,
      primaryRotated90: primary.rotated90,
      rows: zones.length === 1 ? primary.rows : Math.max(1, Math.min(MAX_IMPOSITION_GRID, zones.reduce((m, z) => Math.max(m, z.rows), 1))),
      cols: zones.length === 1 ? primary.cols : Math.max(1, Math.min(MAX_IMPOSITION_GRID, Math.ceil(total / Math.max(1, zones.reduce((m, z) => Math.max(m, z.rows), 1))))),
      cellW: primary.w,
      cellH: primary.h,
      usedW: maxRight,
      usedH: maxBottom,
      zones,
    };
    if (isBetterCandidate(candidate, best)) {
      best = candidate;
    }
  };

  // 1) Uniform 0° and 90° grids
  {
    const c0 = fitCount(availW, w0, gx);
    const r0 = fitCount(availH, h0, gy);
    if (c0 > 0 && r0 > 0) {
      tryRegister([{ x: 0, y: 0, cols: c0, rows: r0, w: w0, h: h0, rotated90: false }]);
    }
    if (input.allowRotateForMax && Math.abs(w0 - h0) > 0.01) {
      const c90 = fitCount(availW, h0, gx);
      const r90 = fitCount(availH, w0, gy);
      if (c90 > 0 && r90 > 0) {
        tryRegister([{ x: 0, y: 0, cols: c90, rows: r90, w: h0, h: w0, rotated90: true }]);
      }
    }
  }

  // 2) Hybrid mixed-orientation 2-zone & 3-zone guillotine partitions
  const allowMixed = (input.allowMixedOrientation ?? true) && input.allowRotateForMax;
  if (allowMixed && Math.abs(w0 - h0) > 0.01 && availW > 0 && availH > 0) {
    for (const baseRotated of [false, true]) {
      const bw = baseRotated ? h0 : w0;
      const bh = baseRotated ? w0 : h0;
      const ow = baseRotated ? w0 : h0;
      const oh = baseRotated ? h0 : w0;
      const maxC = fitCount(availW, bw, gx);
      const maxR = fitCount(availH, bh, gy);
      if (maxC <= 0 || maxR <= 0) continue;

      for (let c1 = 1; c1 <= maxC; c1++) {
        const wA = spanLen(c1, bw, gx);
        const remW = availW - wA - gx;
        for (let r1 = 1; r1 <= maxR; r1++) {
          const hA = spanLen(r1, bh, gy);
          const remH = availH - hA - gy;

          const primary: PackZone = {
            x: 0,
            y: 0,
            cols: c1,
            rows: r1,
            w: bw,
            h: bh,
            rotated90: baseRotated,
          };

          // Vertical guillotine split: Right full-height strip + optional Bottom-Left strip under Primary
          const rightFull =
            remW > 0
              ? bestUniformZone(wA + gx, 0, remW, availH, w0, h0, gx, gy, true, !baseRotated)
              : null;
          const bottomLeft =
            remH > 0
              ? bestUniformZone(0, hA + gy, wA, remH, w0, h0, gx, gy, true, !baseRotated)
              : null;

          if (rightFull && bottomLeft) {
            tryRegister([primary, rightFull, bottomLeft]);
          } else if (rightFull) {
            tryRegister([primary, rightFull]);
          } else if (bottomLeft) {
            tryRegister([primary, bottomLeft]);
          }

          // Horizontal guillotine split: Bottom full-width strip + optional Right-Top strip beside Primary
          const bottomFull =
            remH > 0
              ? bestUniformZone(0, hA + gy, availW, remH, w0, h0, gx, gy, true, !baseRotated)
              : null;
          const rightTop =
            remW > 0
              ? bestUniformZone(wA + gx, 0, remW, hA, w0, h0, gx, gy, true, !baseRotated)
              : null;

          if (bottomFull && rightTop) {
            tryRegister([primary, bottomFull, rightTop]);
          } else if (bottomFull) {
            tryRegister([primary, bottomFull]);
          }
        }
      }
    }
  }

  const chosen = best as PackCandidate | null;
  if (!chosen || chosen.total <= 0) {
    return {
      fits: false,
      rows: 1,
      cols: 1,
      totalPerSheet: 0,
      rotated90: false,
      isHybrid: false,
      cellWidthMm: round2(w0),
      cellHeightMm: round2(h0),
      horizontalGutterMm: round2(gx),
      verticalGutterMm: round2(gy),
      marginsMm: baseMargins,
      utilizationPercent: 0,
    };
  }

  const isHybrid = chosen.zones.length > 1;
  let finalGx = gx;
  let finalGy = gy;
  let finalUsedW = chosen.usedW;
  let finalUsedH = chosen.usedH;
  let slots: CustomCellSlot[] | undefined;

  if (isHybrid) {
    slots = [];
    let cellIndex = 0;
    for (let zIdx = 0; zIdx < chosen.zones.length; zIdx++) {
      const z = chosen.zones[zIdx];
      for (let r = 0; r < z.rows; r++) {
        for (let c = 0; c < z.cols; c++) {
          slots.push({
            cellIndex,
            row: zIdx * 100 + r,
            col: c,
            xMm: round2(z.x + c * (z.w + gx)),
            yMm: round2(z.y + r * (z.h + gy)),
            widthMm: round2(z.w),
            heightMm: round2(z.h),
            rotated90: z.rotated90,
          });
          cellIndex++;
        }
      }
    }

    if (input.maximizeSpacing && slots.length > 1) {
      const positiveX = slots.filter((s) => s.xMm > 0);
      if (positiveX.length > 0 && availW > finalUsedW) {
        const maxStartX = Math.max(...positiveX.map((s) => s.xMm));
        const maxExpandX = Math.min(
          ...positiveX.map((s) => (availW - s.widthMm - s.xMm) / (s.xMm / maxStartX))
        );
        const expandX = Math.max(0, floor2(Math.min(availW - finalUsedW, maxExpandX)));
        if (expandX > 0) {
          slots = slots.map((s) => ({
            ...s,
            xMm: round2(s.xMm + expandX * (s.xMm / maxStartX)),
          }));
          finalUsedW = round2(Math.max(...slots.map((s) => s.xMm + s.widthMm)));
        }
      }

      const positiveY = slots.filter((s) => s.yMm > 0);
      if (positiveY.length > 0 && availH > finalUsedH) {
        const maxStartY = Math.max(...positiveY.map((s) => s.yMm));
        const maxExpandY = Math.min(
          ...positiveY.map((s) => (availH - s.heightMm - s.yMm) / (s.yMm / maxStartY))
        );
        const expandY = Math.max(0, floor2(Math.min(availH - finalUsedH, maxExpandY)));
        if (expandY > 0) {
          slots = slots.map((s) => ({
            ...s,
            yMm: round2(s.yMm + expandY * (s.yMm / maxStartY)),
          }));
          finalUsedH = round2(Math.max(...slots.map((s) => s.yMm + s.heightMm)));
        }
      }
    }
  } else if (input.maximizeSpacing) {
    const z = chosen.zones[0];
    if (z.cols > 1) {
      finalGx = Math.max(gx, floor2((availW - z.cols * z.w) / (z.cols - 1)));
      finalUsedW = round2(spanLen(z.cols, z.w, finalGx));
    }
    if (z.rows > 1) {
      finalGy = Math.max(gy, floor2((availH - z.rows * z.h) / (z.rows - 1)));
      finalUsedH = round2(spanLen(z.rows, z.h, finalGy));
    }
  }

  const leftoverW = Math.max(0, availW - finalUsedW);
  const leftoverH = Math.max(0, availH - finalUsedH);

  const spreadX = Boolean(
    input.maximizeSpacing && (isHybrid ? (slots?.some((s) => s.xMm > 0) ?? false) : chosen.cols > 1)
  );
  const spreadY = Boolean(
    input.maximizeSpacing && (isHybrid ? (slots?.some((s) => s.yMm > 0) ?? false) : chosen.rows > 1)
  );

  const left = round2(
    input.centerOnSheet && !spreadX ? baseMargins.left + leftoverW / 2 : baseMargins.left
  );
  const right = Math.max(baseMargins.right, floor2(sheetW - left - finalUsedW));
  const top = round2(
    input.centerOnSheet && !spreadY ? baseMargins.top + leftoverH / 2 : baseMargins.top
  );
  const bottom = Math.max(baseMargins.bottom, floor2(sheetH - top - finalUsedH));

  const utilizationPercent =
    Math.round(((chosen.total * w0 * h0) / Math.max(1, sheetW * sheetH)) * 1000) / 10;

  return {
    fits: true,
    rows: chosen.rows,
    cols: chosen.cols,
    totalPerSheet: chosen.total,
    rotated90: chosen.primaryRotated90,
    isHybrid,
    ...(slots ? { slots } : {}),
    cellWidthMm: round2(chosen.cellW),
    cellHeightMm: round2(chosen.cellH),
    horizontalGutterMm: round2(finalGx),
    verticalGutterMm: round2(finalGy),
    marginsMm: { top, right, bottom, left },
    utilizationPercent,
  };
}

export interface MultiImageAutoPackItem {
  id: string;
  widthMm: number;
  heightMm: number;
}

export interface MultiImageAutoPackInput {
  sheetWidthMm: number;
  sheetHeightMm: number;
  baseMarginsMm: MarginsMm;
  items: MultiImageAutoPackItem[];
  horizontalGapMm: number;
  verticalGapMm: number;
  allowRotateForMax: boolean;
  centerOnSheet: boolean;
  maximizeSpacing?: boolean;
}

export interface MultiImageAutoPackPlan {
  fits: boolean;
  totalItems: number;
  totalSheets: number;
  slots: CustomCellSlot[];
  marginsMm: MarginsMm;
  horizontalGutterMm: number;
  verticalGutterMm: number;
  utilizationPercent: number;
  rotatedCount: number;
}

interface FreeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface MultiPlacedItem {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotated90: boolean;
}

function pruneFreeRects(rects: FreeRect[]): FreeRect[] {
  const out: FreeRect[] = [];
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    if (a.w < MIN_PACK_ITEM_MM - 0.1 || a.h < MIN_PACK_ITEM_MM - 0.1) continue;
    let contained = false;
    for (let j = 0; j < rects.length; j++) {
      if (i === j) continue;
      const b = rects[j];
      if (
        a.x >= b.x - 1e-4 &&
        a.y >= b.y - 1e-4 &&
        a.x + a.w <= b.x + b.w + 1e-4 &&
        a.y + a.h <= b.y + b.h + 1e-4
      ) {
        if (
          j < i ||
          a.w < b.w - 1e-4 ||
          a.h < b.h - 1e-4 ||
          a.x > b.x + 1e-4 ||
          a.y > b.y + 1e-4
        ) {
          contained = true;
          break;
        }
      }
    }
    if (!contained) out.push(a);
  }
  return out.length > 350 ? out.slice(0, 350) : out;
}

function splitAndPruneFreeRects(freeRects: FreeRect[], px: number, py: number, pw: number, ph: number): FreeRect[] {
  const next: FreeRect[] = [];
  const pRight = px + pw;
  const pBottom = py + ph;

  for (const r of freeRects) {
    const rRight = r.x + r.w;
    const rBottom = r.y + r.h;
    if (px >= rRight - 1e-4 || pRight <= r.x + 1e-4 || py >= rBottom - 1e-4 || pBottom <= r.y + 1e-4) {
      next.push(r);
      continue;
    }
    if (px > r.x + 1e-4) {
      next.push({ x: r.x, y: r.y, w: px - r.x, h: r.h });
    }
    if (pRight < rRight - 1e-4) {
      next.push({ x: pRight, y: r.y, w: rRight - pRight, h: r.h });
    }
    if (py > r.y + 1e-4) {
      next.push({ x: r.x, y: r.y, w: r.w, h: py - r.y });
    }
    if (pBottom < rBottom - 1e-4) {
      next.push({ x: r.x, y: pBottom, w: r.w, h: rBottom - pBottom });
    }
  }
  return pruneFreeRects(next);
}

function runMaxRectsPacking(
  orderedItems: Array<{ id: string; w: number; h: number }>,
  availW: number,
  availH: number,
  gx: number,
  gy: number,
  allowRotateForMax: boolean,
  orientationMode: 'natural' | 'prefer-narrow' | 'prefer-wide' = 'natural'
): Array<MultiPlacedItem[]> {
  const binW = availW + gx;
  const binH = availH + gy;
  const bins: Array<{ freeRects: FreeRect[]; items: MultiPlacedItem[] }> = [];

  for (const item of orderedItems) {
    let bestBinIdx = -1;
    let bestX = 0;
    let bestY = 0;
    let bestW = item.w;
    let bestH = item.h;
    let bestRot = false;
    let bestShortSide = Infinity;
    let bestLongSide = Infinity;

    const candidates: Array<{ w: number; h: number; rotated90: boolean }> = [
      { w: item.w, h: item.h, rotated90: false },
    ];
    if (allowRotateForMax && Math.abs(item.w - item.h) > 0.01) {
      candidates.push({ w: item.h, h: item.w, rotated90: true });
    }

    for (let bIdx = 0; bIdx < bins.length; bIdx++) {
      const bin = bins[bIdx];
      for (const fr of bin.freeRects) {
        for (const cand of candidates) {
          if (cand.w > availW + 1e-3 || cand.h > availH + 1e-3) continue;
          const reqW = cand.w + gx;
          const reqH = cand.h + gy;
          if (reqW <= fr.w + 1e-4 && reqH <= fr.h + 1e-4 && fr.x + cand.w <= availW + 1e-3 && fr.y + cand.h <= availH + 1e-3) {
            const leftH = Math.abs(fr.w - reqW);
            const leftV = Math.abs(fr.h - reqH);
            const shortSide = Math.min(leftH, leftV);
            const longSide = Math.max(leftH, leftV);
            const better =
              bestBinIdx === -1 ||
              bIdx < bestBinIdx ||
              (bIdx === bestBinIdx &&
                (shortSide < bestShortSide - 1e-3 ||
                  (Math.abs(shortSide - bestShortSide) <= 1e-3 &&
                    (longSide < bestLongSide - 1e-3 ||
                      (Math.abs(longSide - bestLongSide) <= 1e-3 &&
                        (fr.y < bestY - 1e-3 ||
                          (Math.abs(fr.y - bestY) <= 1e-3 && (!cand.rotated90 && bestRot))))))));
            if (better) {
              bestBinIdx = bIdx;
              bestX = fr.x;
              bestY = fr.y;
              bestW = cand.w;
              bestH = cand.h;
              bestRot = cand.rotated90;
              bestShortSide = shortSide;
              bestLongSide = longSide;
            }
          }
        }
      }
      if (bestBinIdx !== -1) break;
    }

    if (bestBinIdx === -1) {
      let cand0: { w: number; h: number; rotated90: boolean } = {
        w: item.w,
        h: item.h,
        rotated90: false,
      };
      if (allowRotateForMax && Math.abs(item.w - item.h) > 0.01) {
        const fitsUnrot = item.w <= availW + 1e-3 && item.h <= availH + 1e-3;
        const fitsRot = item.h <= availW + 1e-3 && item.w <= availH + 1e-3;
        if (!fitsUnrot && fitsRot) {
          cand0 = { w: item.h, h: item.w, rotated90: true };
        } else if (fitsRot && orientationMode === 'prefer-narrow' && item.w > item.h) {
          cand0 = { w: item.h, h: item.w, rotated90: true };
        } else if (fitsRot && orientationMode === 'prefer-wide' && item.h > item.w) {
          cand0 = { w: item.h, h: item.w, rotated90: true };
        }
      }
      const freeRects = splitAndPruneFreeRects(
        [{ x: 0, y: 0, w: binW, h: binH }],
        0,
        0,
        cand0.w + gx,
        cand0.h + gy
      );
      bins.push({
        freeRects,
        items: [{ id: item.id, x: 0, y: 0, w: cand0.w, h: cand0.h, rotated90: cand0.rotated90 }],
      });
    } else {
      const targetBin = bins[bestBinIdx];
      targetBin.items.push({
        id: item.id,
        x: bestX,
        y: bestY,
        w: bestW,
        h: bestH,
        rotated90: bestRot,
      });
      targetBin.freeRects = splitAndPruneFreeRects(
        targetBin.freeRects,
        bestX,
        bestY,
        bestW + gx,
        bestH + gy
      );
    }
  }

  return bins.map((b) => b.items);
}

/**
 * Packs multiple heterogeneous images (each with its own size/aspect) onto the fewest sheets
 * using 2D MaxRects bin packing with optional 90-degree rotation, margins, gaps, and centering.
 */
export function computeMultiImageAutoPackPlan(input: MultiImageAutoPackInput): MultiImageAutoPackPlan {
  const baseMargins: MarginsMm = {
    top: Math.max(0, Number.isFinite(input.baseMarginsMm.top) ? input.baseMarginsMm.top : 0),
    right: Math.max(0, Number.isFinite(input.baseMarginsMm.right) ? input.baseMarginsMm.right : 0),
    bottom: Math.max(0, Number.isFinite(input.baseMarginsMm.bottom) ? input.baseMarginsMm.bottom : 0),
    left: Math.max(0, Number.isFinite(input.baseMarginsMm.left) ? input.baseMarginsMm.left : 0),
  };

  const sheetW = Math.max(10, input.sheetWidthMm);
  const sheetH = Math.max(10, input.sheetHeightMm);
  const availW = Math.max(10, sheetW - baseMargins.left - baseMargins.right);
  const availH = Math.max(10, sheetH - baseMargins.top - baseMargins.bottom);
  const gx = Math.max(0, Math.min(200, Number.isFinite(input.horizontalGapMm) ? input.horizontalGapMm : 0));
  const gy = Math.max(0, Math.min(200, Number.isFinite(input.verticalGapMm) ? input.verticalGapMm : 0));

  if (input.items.length === 0) {
    return {
      fits: false,
      totalItems: 0,
      totalSheets: 0,
      slots: [],
      marginsMm: baseMargins,
      horizontalGutterMm: round2(gx),
      verticalGutterMm: round2(gy),
      utilizationPercent: 0,
      rotatedCount: 0,
    };
  }

  // Normalize each image's dimensions so oversized images scale down proportionally to fit printable bounds.
  const normalized = input.items.map((item) => {
    const rawW = clampDim(Number.isFinite(item.widthMm) ? item.widthMm : MIN_PACK_ITEM_MM);
    const rawH = clampDim(Number.isFinite(item.heightMm) ? item.heightMm : MIN_PACK_ITEM_MM);
    const fits0 = rawW <= availW + 0.01 && rawH <= availH + 0.01;
    const fits90 = input.allowRotateForMax && rawH <= availW + 0.01 && rawW <= availH + 0.01;
    if (fits0 || fits90) {
      return { id: item.id, w: round2(rawW), h: round2(rawH) };
    }
    const scale0 = Math.min(availW / rawW, availH / rawH);
    const scale90 = input.allowRotateForMax ? Math.min(availW / rawH, availH / rawW) : 0;
    const bestScale = Math.max(0.01, Math.max(scale0, scale90));
    return {
      id: item.id,
      w: floor2(rawW * bestScale),
      h: floor2(rawH * bestScale),
    };
  });

  const orderings: Array<Array<{ id: string; w: number; h: number }>> = [
    normalized,
    normalized.slice().sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h),
    normalized.slice().sort((a, b) => b.w * b.h - a.w * a.h || Math.max(b.w, b.h) - Math.max(a.w, a.h)),
    normalized.slice().sort((a, b) => b.h - a.h || b.w - a.w),
  ];

  let bestBins: Array<MultiPlacedItem[]> = [];
  let bestScore = { sheets: Infinity, lastUsedH: Infinity, rotCount: Infinity };
  const orientationModes: Array<'natural' | 'prefer-narrow' | 'prefer-wide'> =
    input.allowRotateForMax ? ['natural', 'prefer-narrow', 'prefer-wide'] : ['natural'];

  for (const ordering of orderings) {
    for (const orientMode of orientationModes) {
      const candidateBins = runMaxRectsPacking(
        ordering,
        availW,
        availH,
        gx,
        gy,
        input.allowRotateForMax,
        orientMode
      );
      const lastBin = candidateBins[candidateBins.length - 1] ?? [];
      const lastUsedH = lastBin.length > 0 ? Math.max(...lastBin.map((p) => p.y + p.h)) : 0;
      const rotCount = candidateBins.reduce(
        (sum, bin) => sum + bin.filter((p) => p.rotated90).length,
        0
      );
      const isBetter =
        candidateBins.length < bestScore.sheets ||
        (candidateBins.length === bestScore.sheets &&
          (lastUsedH < bestScore.lastUsedH - 0.5 ||
            (Math.abs(lastUsedH - bestScore.lastUsedH) <= 0.5 && rotCount < bestScore.rotCount)));
      if (isBetter) {
        bestBins = candidateBins;
        bestScore = { sheets: candidateBins.length, lastUsedH, rotCount };
      }
    }
  }

  const slots: CustomCellSlot[] = [];
  let globalCellIdx = 0;
  let totalArea = 0;
  let rotatedCount = 0;

  for (let sheetIdx = 0; sheetIdx < bestBins.length; sheetIdx++) {
    let sheetItems = bestBins[sheetIdx].map((p) => ({ ...p }));
    if (sheetItems.length === 0) continue;

    let usedW = Math.max(...sheetItems.map((p) => p.x + p.w));
    let usedH = Math.max(...sheetItems.map((p) => p.y + p.h));

    if (input.maximizeSpacing && sheetItems.length > 1) {
      const positiveX = sheetItems.filter((s) => s.x > 0.01);
      if (positiveX.length > 0 && availW > usedW) {
        const maxStartX = Math.max(...positiveX.map((s) => s.x));
        const maxExpandX = Math.min(
          ...positiveX.map((s) => (availW - s.w - s.x) / (s.x / maxStartX))
        );
        const expandX = Math.max(0, floor2(Math.min(availW - usedW, maxExpandX)));
        if (expandX > 0) {
          sheetItems = sheetItems.map((s) => ({
            ...s,
            x: round2(s.x + expandX * (s.x / maxStartX)),
          }));
          usedW = round2(Math.max(...sheetItems.map((s) => s.x + s.w)));
        }
      }

      const positiveY = sheetItems.filter((s) => s.y > 0.01);
      if (positiveY.length > 0 && availH > usedH) {
        const maxStartY = Math.max(...positiveY.map((s) => s.y));
        const maxExpandY = Math.min(
          ...positiveY.map((s) => (availH - s.h - s.y) / (s.y / maxStartY))
        );
        const expandY = Math.max(0, floor2(Math.min(availH - usedH, maxExpandY)));
        if (expandY > 0) {
          sheetItems = sheetItems.map((s) => ({
            ...s,
            y: round2(s.y + expandY * (s.y / maxStartY)),
          }));
          usedH = round2(Math.max(...sheetItems.map((s) => s.y + s.h)));
        }
      }
    }

    if (input.centerOnSheet) {
      const hasMaxSpacingX = Boolean(input.maximizeSpacing && sheetItems.some((s) => s.x > 0.01));
      const hasMaxSpacingY = Boolean(input.maximizeSpacing && sheetItems.some((s) => s.y > 0.01));
      const shiftX = hasMaxSpacingX ? 0 : Math.max(0, round2((availW - usedW) / 2));
      const shiftY = hasMaxSpacingY ? 0 : Math.max(0, round2((availH - usedH) / 2));
      if (shiftX > 0 || shiftY > 0) {
        sheetItems = sheetItems.map((s) => ({
          ...s,
          x: round2(s.x + shiftX),
          y: round2(s.y + shiftY),
        }));
      }
    }

    for (let colIdx = 0; colIdx < sheetItems.length; colIdx++) {
      const p = sheetItems[colIdx];
      totalArea += p.w * p.h;
      if (p.rotated90) rotatedCount++;
      slots.push({
        cellIndex: globalCellIdx++,
        row: sheetIdx,
        col: colIdx,
        xMm: round2(p.x),
        yMm: round2(p.y),
        widthMm: round2(p.w),
        heightMm: round2(p.h),
        rotated90: p.rotated90,
        sheetIndex: sheetIdx,
        pageId: p.id,
      });
    }
  }

  const totalSheets = bestBins.length;
  const utilizationPercent =
    Math.round((totalArea / Math.max(1, totalSheets * sheetW * sheetH)) * 1000) / 10;

  return {
    fits: slots.length > 0,
    totalItems: normalized.length,
    totalSheets,
    slots,
    marginsMm: baseMargins,
    horizontalGutterMm: round2(gx),
    verticalGutterMm: round2(gy),
    utilizationPercent,
    rotatedCount,
  };
}

