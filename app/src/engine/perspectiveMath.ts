/**
 * Pure Perspective Quad Geometry & Planar Homography Math (Zero Heavy Dependencies)
 * Used synchronously by PreviewWorkspace, PageCanvasCell, and Store state actions
 * without bundling scanBoundaryDetector, universalImageDecoder, or pdfjs-dist on startup.
 */
import type { PageRotation } from '@shared/models';

export interface NormalizedPoint {
  x: number;
  y: number;
}

export type PerspectiveCornerKey = 'tl' | 'tr' | 'br' | 'bl';

export interface PerspectiveQuad {
  tl: NormalizedPoint;
  tr: NormalizedPoint;
  br: NormalizedPoint;
  bl: NormalizedPoint;
}

export type PerspectiveAspectPreset =
  | 'auto'
  | 'a4-portrait'
  | 'a4-landscape'
  | 'a5-portrait'
  | 'a5-landscape'
  | 'card-landscape'
  | 'card-portrait'
  | 'square'
  | 'custom';

export interface PerspectiveAspectOption {
  id: PerspectiveAspectPreset;
  labelFa: string;
  labelEn: string;
  ratio?: number;
  fixedMm?: { widthMm: number; heightMm: number };
}

export const PERSPECTIVE_ASPECT_OPTIONS: PerspectiveAspectOption[] = [
  { id: 'auto', labelFa: 'خودکار (تشخیص از ۴ نقطه)', labelEn: 'Auto (from 4 corners)' },
  {
    id: 'a4-portrait',
    labelFa: 'A4 عمودی (۲۱۰×۲۹۷)',
    labelEn: 'A4 Portrait (210×297 mm)',
    ratio: 210 / 297,
    fixedMm: { widthMm: 210, heightMm: 297 },
  },
  {
    id: 'a4-landscape',
    labelFa: 'A4 افقی (۲۹۷×۲۱۰)',
    labelEn: 'A4 Landscape (297×210 mm)',
    ratio: 297 / 210,
    fixedMm: { widthMm: 297, heightMm: 210 },
  },
  {
    id: 'a5-portrait',
    labelFa: 'A5 عمودی (۱۴۸×۲۱۰)',
    labelEn: 'A5 Portrait (148×210 mm)',
    ratio: 148 / 210,
    fixedMm: { widthMm: 148, heightMm: 210 },
  },
  {
    id: 'a5-landscape',
    labelFa: 'A5 افقی (۲۱۰×۱۴۸)',
    labelEn: 'A5 Landscape (210×148 mm)',
    ratio: 210 / 148,
    fixedMm: { widthMm: 210, heightMm: 148 },
  },
  {
    id: 'card-landscape',
    labelFa: 'کارت ویزیت/شناسایی افقی (۸۵×۵۵)',
    labelEn: 'ID / Business Card (85×55 mm)',
    ratio: 85 / 55,
    fixedMm: { widthMm: 85, heightMm: 55 },
  },
  {
    id: 'card-portrait',
    labelFa: 'کارت ویزیت/شناسایی عمودی (۵۵×۸۵)',
    labelEn: 'Card Portrait (55×85 mm)',
    ratio: 55 / 85,
    fixedMm: { widthMm: 55, heightMm: 85 },
  },
  {
    id: 'square',
    labelFa: 'مربع ۱:۱',
    labelEn: 'Square 1:1',
    ratio: 1,
  },
  {
    id: 'custom',
    labelFa: 'نسبت / ابعاد سفارشی',
    labelEn: 'Custom ratio',
  },
];

export const DEFAULT_PERSPECTIVE_QUAD: PerspectiveQuad = {
  tl: { x: 0, y: 0 },
  tr: { x: 1, y: 0 },
  br: { x: 1, y: 1 },
  bl: { x: 0, y: 1 },
};

export function clonePerspectiveQuad(quad: PerspectiveQuad): PerspectiveQuad {
  return {
    tl: { ...quad.tl },
    tr: { ...quad.tr },
    br: { ...quad.br },
    bl: { ...quad.bl },
  };
}

export const PERSPECTIVE_OUTSIDE_MARGIN = 0.5;

export function clampPoint01(p: NormalizedPoint): NormalizedPoint {
  return {
    x: Number.isFinite(p.x) ? Math.max(0, Math.min(1, p.x)) : 0,
    y: Number.isFinite(p.y) ? Math.max(0, Math.min(1, p.y)) : 0,
  };
}

export function clampPerspectivePoint(
  p: NormalizedPoint,
  margin = PERSPECTIVE_OUTSIDE_MARGIN
): NormalizedPoint {
  const min = -margin;
  const max = 1 + margin;
  return {
    x: Number.isFinite(p.x) ? Math.max(min, Math.min(max, p.x)) : 0,
    y: Number.isFinite(p.y) ? Math.max(min, Math.min(max, p.y)) : 0,
  };
}

export function orderCornersClockwise(pts: NormalizedPoint[]): PerspectiveQuad {
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
  const sorted = pts
    .slice()
    .sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let tlIdx = 0;
  let bestScore = Infinity;
  for (let i = 0; i < 4; i++) {
    const score = sorted[i].x + sorted[i].y;
    if (score < bestScore) {
      bestScore = score;
      tlIdx = i;
    }
  }
  return {
    tl: clampPoint01(sorted[tlIdx]),
    tr: clampPoint01(sorted[(tlIdx + 1) % 4]),
    br: clampPoint01(sorted[(tlIdx + 2) % 4]),
    bl: clampPoint01(sorted[(tlIdx + 3) % 4]),
  };
}

export function isDefaultPerspectiveQuad(quad: PerspectiveQuad, eps = 1e-3): boolean {
  return (
    Math.abs(quad.tl.x) < eps &&
    Math.abs(quad.tl.y) < eps &&
    Math.abs(quad.tr.x - 1) < eps &&
    Math.abs(quad.tr.y) < eps &&
    Math.abs(quad.br.x - 1) < eps &&
    Math.abs(quad.br.y - 1) < eps &&
    Math.abs(quad.bl.x) < eps &&
    Math.abs(quad.bl.y - 1) < eps
  );
}

export function isConvexQuad(quad: PerspectiveQuad, minArea = 1e-4): boolean {
  const pts = [quad.tl, quad.tr, quad.br, quad.bl];
  let sign = 0;
  let twiceArea = 0;
  for (let i = 0; i < 4; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % 4];
    const p2 = pts[(i + 2) % 4];
    const dx1 = p1.x - p0.x;
    const dy1 = p1.y - p0.y;
    const dx2 = p2.x - p1.x;
    const dy2 = p2.y - p1.y;
    const cross = dx1 * dy2 - dy1 * dx2;
    if (Math.abs(cross) < 1e-7) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
    twiceArea += p0.x * p1.y - p1.x * p0.y;
  }
  return Math.abs(twiceArea) * 0.5 >= minArea;
}

export function displayPointToSource(pt: NormalizedPoint, rotation: PageRotation): NormalizedPoint {
  switch (rotation) {
    case 90:
      return { x: pt.y, y: 1 - pt.x };
    case 180:
      return { x: 1 - pt.x, y: 1 - pt.y };
    case 270:
      return { x: 1 - pt.y, y: pt.x };
    default:
      return { ...pt };
  }
}

export function sourcePointToDisplay(pt: NormalizedPoint, rotation: PageRotation): NormalizedPoint {
  switch (rotation) {
    case 90:
      return { x: 1 - pt.y, y: pt.x };
    case 180:
      return { x: 1 - pt.x, y: 1 - pt.y };
    case 270:
      return { x: pt.y, y: 1 - pt.x };
    default:
      return { ...pt };
  }
}

export function displayQuadToSourceQuad(quad: PerspectiveQuad, rotation: PageRotation): PerspectiveQuad {
  return {
    tl: displayPointToSource(quad.tl, rotation),
    tr: displayPointToSource(quad.tr, rotation),
    br: displayPointToSource(quad.br, rotation),
    bl: displayPointToSource(quad.bl, rotation),
  };
}

export interface ProjectiveHomography {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  g: number;
  h: number;
}

export function solveUnitSquareToQuadHomography(quad: PerspectiveQuad): ProjectiveHomography {
  const { tl, tr, br, bl } = quad;
  const x0 = tl.x, y0 = tl.y;
  const x1 = tr.x, y1 = tr.y;
  const x2 = br.x, y2 = br.y;
  const x3 = bl.x, y3 = bl.y;

  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;

  if (Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) {
    return {
      a: x1 - x0,
      b: x3 - x0,
      c: x0,
      d: y1 - y0,
      e: y3 - y0,
      f: y0,
      g: 0,
      h: 0,
    };
  }

  const denom = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(denom) < 1e-12) {
    return {
      a: x1 - x0,
      b: x3 - x0,
      c: x0,
      d: y1 - y0,
      e: y3 - y0,
      f: y0,
      g: 0,
      h: 0,
    };
  }

  const g = (dx3 * dy2 - dx2 * dy3) / denom;
  const h = (dx1 * dy3 - dx3 * dy1) / denom;
  return {
    a: x1 - x0 + g * x1,
    b: x3 - x0 + h * x3,
    c: x0,
    d: y1 - y0 + g * y1,
    e: y3 - y0 + h * y3,
    f: y0,
    g,
    h,
  };
}

export function evaluateHomography(H: ProjectiveHomography, u: number, v: number): NormalizedPoint {
  const w = H.g * u + H.h * v + 1;
  if (Math.abs(w) < 1e-12) return { x: H.c, y: H.f };
  return {
    x: (H.a * u + H.b * v + H.c) / w,
    y: (H.d * u + H.e * v + H.f) / w,
  };
}
