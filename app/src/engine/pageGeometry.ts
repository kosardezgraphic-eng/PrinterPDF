import type {
  ComputedCellPlacement,
  MeasurementUnit,
  PageItem,
  PagePerPageOverrides,
  PageRotation,
  PageTransform,
} from '@shared/models';

export interface Insets { top: number; right: number; bottom: number; left: number }
export const ZERO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
export const IDENTITY_TRANSFORM = { x: 0, y: 0, scaleX: 1, scaleY: 1 };
export type Handle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';
export interface Rect { x: number; y: number; width: number; height: number }

/** Crop in fractions of the unrotated source dimensions. */
export function pageCropFractions(page: PageItem, cropBoxOverride?: PagePerPageOverrides['cropBoxMm']): Insets {
  const crop = cropBoxOverride ?? page.overrides?.cropBoxMm ?? ZERO_INSETS;
  const width = Math.max(page.widthMm, 0.01), height = Math.max(page.heightMm, 0.01);
  return normalizeInsets({ top: crop.top / height, right: crop.right / width, bottom: crop.bottom / height, left: crop.left / width });
}
export function normalizeInsets(insets: Insets): Insets {
  const clamp = (v: number) => Number.isFinite(v) ? Math.max(0, Math.min(0.98, v)) : 0;
  let { top, right, bottom, left } = { top: clamp(insets.top), right: clamp(insets.right), bottom: clamp(insets.bottom), left: clamp(insets.left) };
  if (left + right > 0.98) { const scale = 0.98 / (left + right); left *= scale; right *= scale; }
  if (top + bottom > 0.98) { const scale = 0.98 / (top + bottom); top *= scale; bottom *= scale; }
  return { top, right, bottom, left };
}
export function rotateInsets(value: Insets, angle: PageRotation): Insets {
  switch (angle) {
    case 90: return { top: value.left, right: value.top, bottom: value.right, left: value.bottom };
    case 180: return { top: value.bottom, right: value.left, bottom: value.top, left: value.right };
    case 270: return { top: value.right, right: value.bottom, bottom: value.left, left: value.top };
    default: return { ...value };
  }
}
export function cropToMm(page: PageItem, crop: Insets): NonNullable<PagePerPageOverrides['cropBoxMm']> {
  const v = normalizeInsets(crop);
  return { top: v.top * page.heightMm, right: v.right * page.widthMm, bottom: v.bottom * page.heightMm, left: v.left * page.widthMm };
}
/** Resize a rectangle, keeping the opposite edge fixed. */
export function resizeRect(rect: Rect, handle: Handle, dx: number, dy: number, minimum = 8): Rect {
  let { x, y, width, height } = rect;
  if (handle.includes('e')) width = Math.max(minimum, rect.width + dx);
  if (handle.includes('s')) height = Math.max(minimum, rect.height + dy);
  if (handle.includes('w')) { width = Math.max(minimum, rect.width - dx); x = rect.x + rect.width - width; }
  if (handle.includes('n')) { height = Math.max(minimum, rect.height - dy); y = rect.y + rect.height - height; }
  return { x, y, width, height };
}
/** Corner handles scale proportionally around the opposite corner; edge handles remain one-dimensional. */
export function resizeProportionally(rect: Rect, handle: Handle, dx: number, dy: number, minimum = 8): Rect {
  if (handle.length === 1) return resizeRect(rect, handle, dx, dy, minimum);
  const sx = handle.includes('e') ? 1 : -1;
  const sy = handle.includes('s') ? 1 : -1;
  const denominator = rect.width * rect.width + rect.height * rect.height;
  const factor = Math.max(minimum / rect.width, minimum / rect.height,
    1 + (sx * dx * rect.width + sy * dy * rect.height) / Math.max(1, denominator));
  const width = rect.width * factor, height = rect.height * factor;
  return { x: sx < 0 ? rect.x + rect.width - width : rect.x,
    y: sy < 0 ? rect.y + rect.height - height : rect.y, width, height };
}
/** Adjust crop by dragging the visible boundary; outward movement reveals previously cropped pixels. */
export function dragCrop(crop: Insets, rotation: PageRotation, handle: Handle, dx: number, dy: number, displayWidth: number, displayHeight: number): Insets {
  const c = rotateInsets(crop, rotation);
  const visibleW = 1 - c.left - c.right, visibleH = 1 - c.top - c.bottom;
  const fx = dx / Math.max(1, displayWidth) * visibleW, fy = dy / Math.max(1, displayHeight) * visibleH;
  if (handle.includes('w')) c.left = Math.max(0, Math.min(0.98 - c.right, c.left + fx));
  if (handle.includes('e')) c.right = Math.max(0, Math.min(0.98 - c.left, c.right - fx));
  if (handle.includes('n')) c.top = Math.max(0, Math.min(0.98 - c.bottom, c.top + fy));
  if (handle.includes('s')) c.bottom = Math.max(0, Math.min(0.98 - c.top, c.bottom - fy));
  return normalizeInsets(rotateInsets(c, ((360 - rotation) % 360) as PageRotation));
}

/** Adjust crop handles directly over a full uncropped display box (1:1 pointer motion across full image).
 * When `lockedRatio` (source width / source height) is provided, corner and edge drags preserve that ratio. */
export function dragFullCrop(
  crop: Insets,
  rotation: PageRotation,
  handle: Handle,
  dx: number,
  dy: number,
  fullDisplayWidth: number,
  fullDisplayHeight: number,
  lockedRatio?: number | null
): Insets {
  const c = rotateInsets(crop, rotation);
  const W = Math.max(1, fullDisplayWidth);
  const H = Math.max(1, fullDisplayHeight);

  if (lockedRatio && Number.isFinite(lockedRatio) && lockedRatio > 0) {
    const displayRatio = rotation % 180 !== 0 ? 1 / lockedRatio : lockedRatio;
    const x0 = c.left * W;
    const x1 = (1 - c.right) * W;
    const y0 = c.top * H;
    const y1 = (1 - c.bottom) * H;
    const curW = Math.max(1, x1 - x0);
    const curH = Math.max(1, y1 - y0);
    const minW = 0.02 * W;
    const minH = 0.02 * H;
    const tMin = Math.max(minW / displayRatio, minH);

    let nx0 = x0;
    let nx1 = x1;
    let ny0 = y0;
    let ny1 = y1;

    if (handle.length === 2) {
      const sx = handle.includes('w') ? -1 : 1;
      const sy = handle.includes('n') ? -1 : 1;
      const ax = sx < 0 ? x1 : x0;
      const ay = sy < 0 ? y1 : y0;
      const maxW = sx > 0 ? W - ax : ax;
      const maxH = sy > 0 ? H - ay : ay;
      const tMax = Math.min(maxW / displayRatio, maxH);
      const propW = curW + sx * dx;
      const propH = curH + sy * dy;
      const rawT = (propW * displayRatio + propH) / (displayRatio * displayRatio + 1);
      const t = tMax >= tMin ? Math.max(tMin, Math.min(tMax, rawT)) : Math.max(0, tMax);
      const newW = t * displayRatio;
      const newH = t;
      nx0 = sx > 0 ? ax : ax - newW;
      nx1 = sx > 0 ? ax + newW : ax;
      ny0 = sy > 0 ? ay : ay - newH;
      ny1 = sy > 0 ? ay + newH : ay;
    } else if (handle === 'e' || handle === 'w') {
      const sx = handle === 'w' ? -1 : 1;
      const ax = sx < 0 ? x1 : x0;
      const cy = (y0 + y1) / 2;
      const maxW = sx > 0 ? W - ax : ax;
      const tMax = Math.min(maxW / displayRatio, H);
      const rawT = (curW + sx * dx) / displayRatio;
      const t = tMax >= tMin ? Math.max(tMin, Math.min(tMax, rawT)) : Math.max(0, tMax);
      const newW = t * displayRatio;
      const newH = t;
      nx0 = sx > 0 ? ax : ax - newW;
      nx1 = sx > 0 ? ax + newW : ax;
      ny0 = Math.max(0, Math.min(H - newH, cy - newH / 2));
      ny1 = ny0 + newH;
    } else {
      const sy = handle === 'n' ? -1 : 1;
      const ay = sy < 0 ? y1 : y0;
      const cx = (x0 + x1) / 2;
      const maxH = sy > 0 ? H - ay : ay;
      const tMax = Math.min(W / displayRatio, maxH);
      const rawT = curH + sy * dy;
      const t = tMax >= tMin ? Math.max(tMin, Math.min(tMax, rawT)) : Math.max(0, tMax);
      const newW = t * displayRatio;
      const newH = t;
      ny0 = sy > 0 ? ay : ay - newH;
      ny1 = sy > 0 ? ay + newH : ay;
      nx0 = Math.max(0, Math.min(W - newW, cx - newW / 2));
      nx1 = nx0 + newW;
    }

    return normalizeInsets(
      rotateInsets(
        {
          left: nx0 / W,
          right: 1 - nx1 / W,
          top: ny0 / H,
          bottom: 1 - ny1 / H,
        },
        ((360 - rotation) % 360) as PageRotation
      )
    );
  }

  const fx = dx / W;
  const fy = dy / H;
  if (handle.includes('w')) c.left = Math.max(0, Math.min(0.98 - c.right, c.left + fx));
  if (handle.includes('e')) c.right = Math.max(0, Math.min(0.98 - c.left, c.right - fx));
  if (handle.includes('n')) c.top = Math.max(0, Math.min(0.98 - c.bottom, c.top + fy));
  if (handle.includes('s')) c.bottom = Math.max(0, Math.min(0.98 - c.top, c.bottom - fy));
  return normalizeInsets(rotateInsets(c, ((360 - rotation) % 360) as PageRotation));
}

/** Pan the crop window inside a full uncropped display box while preserving its width and height. */
export function panFullCrop(
  crop: Insets,
  rotation: PageRotation,
  dx: number,
  dy: number,
  fullDisplayWidth: number,
  fullDisplayHeight: number
): Insets {
  const c = rotateInsets(crop, rotation);
  const fx = dx / Math.max(1, fullDisplayWidth);
  const fy = dy / Math.max(1, fullDisplayHeight);
  const shiftX = Math.max(-c.left, Math.min(c.right, fx));
  const shiftY = Math.max(-c.top, Math.min(c.bottom, fy));
  c.left += shiftX;
  c.right -= shiftX;
  c.top += shiftY;
  c.bottom -= shiftY;
  return normalizeInsets(rotateInsets(c, ((360 - rotation) % 360) as PageRotation));
}

/** Define a crop rectangle directly from arbitrary pointer start and end points inside a full uncropped display box.
 * When `lockedRatio` (source width / source height) is provided, the drawn rectangle matches that aspect ratio. */
export function marqueeFullCrop(
  rotation: PageRotation,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  fullDisplayWidth: number,
  fullDisplayHeight: number,
  lockedRatio?: number | null
): Insets {
  const w = Math.max(1, fullDisplayWidth);
  const h = Math.max(1, fullDisplayHeight);
  const sx = Math.max(0, Math.min(w, startX));
  const sy = Math.max(0, Math.min(h, startY));
  const ex = Math.max(0, Math.min(w, endX));
  const ey = Math.max(0, Math.min(h, endY));

  let left: number;
  let right: number;
  let top: number;
  let bottom: number;

  if (lockedRatio && Number.isFinite(lockedRatio) && lockedRatio > 0) {
    const displayRatio = rotation % 180 !== 0 ? 1 / lockedRatio : lockedRatio;
    const dirX = ex >= sx ? 1 : -1;
    const dirY = ey >= sy ? 1 : -1;
    const maxW = dirX > 0 ? w - sx : sx;
    const maxH = dirY > 0 ? h - sy : sy;
    const minW = 0.02 * w;
    const minH = 0.02 * h;
    const rawW = Math.abs(ex - sx);
    const rawH = Math.abs(ey - sy);
    const tMin = Math.max(minW / displayRatio, minH);
    const tMax = Math.min(maxW / displayRatio, maxH);
    const rawT = (rawW * displayRatio + rawH) / (displayRatio * displayRatio + 1);
    const t = tMax >= tMin ? Math.max(tMin, Math.min(tMax, rawT)) : Math.max(0, tMax);
    const boxW = t * displayRatio;
    const boxH = t;
    const x0 = dirX > 0 ? sx : sx - boxW;
    const x1 = dirX > 0 ? sx + boxW : sx;
    const y0 = dirY > 0 ? sy : sy - boxH;
    const y1 = dirY > 0 ? sy + boxH : sy;
    left = x0 / w;
    right = 1 - x1 / w;
    top = y0 / h;
    bottom = 1 - y1 / h;
  } else {
    left = Math.min(sx, ex) / w;
    right = 1 - Math.max(sx, ex) / w;
    top = Math.min(sy, ey) / h;
    bottom = 1 - Math.max(sy, ey) / h;

    if (left + right > 0.98) {
      if (ex >= sx) right = Math.max(0, 0.98 - left);
      else left = Math.max(0, 0.98 - right);
    }
    if (top + bottom > 0.98) {
      if (ey >= sy) bottom = Math.max(0, 0.98 - top);
      else top = Math.max(0, 0.98 - bottom);
    }
  }

  return normalizeInsets(rotateInsets({ top, right, bottom, left }, ((360 - rotation) % 360) as PageRotation));
}

/** Largest centered rectangle of the requested source-width/source-height ratio inside the existing crop.
 * Returns null when it cannot be represented with the engine's 2% minimum remaining size. */
export function centeredAspectCrop(page: PageItem, ratio: number, cropBoxOverride?: PagePerPageOverrides['cropBoxMm']): Insets | null {
  if (!Number.isFinite(ratio) || ratio <= 0 || !Number.isFinite(page.widthMm) || !Number.isFinite(page.heightMm) || page.widthMm <= 0 || page.heightMm <= 0) return null;
  const crop = pageCropFractions(page, cropBoxOverride);
  const width = page.widthMm * (1 - crop.left - crop.right);
  const height = page.heightMm * (1 - crop.top - crop.bottom);
  const newWidth = Math.min(width, height * ratio);
  const newHeight = Math.min(height, width / ratio);
  if (newWidth < page.widthMm * 0.02 - 1e-8 || newHeight < page.heightMm * 0.02 - 1e-8) return null;
  const horizontalInset = (width - newWidth) / (2 * page.widthMm);
  const verticalInset = (height - newHeight) / (2 * page.heightMm);
  return normalizeInsets({left:crop.left + horizontalInset, right:crop.right + horizontalInset,
    top:crop.top + verticalInset, bottom:crop.bottom + verticalInset});
}

/** Clockwise angle used by CSS/screen coordinates, normalized for persistence. */
export function normalizeAngle(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  return ((degrees + 180) % 360 + 360) % 360 - 180;
}
export function rotateVector(x: number, y: number, degrees: number) {
  const radians = degrees * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
  return { x: cos * x - sin * y, y: sin * x + cos * y };
}
export function rotationFromPointer(initial: number, centerX: number, centerY: number,
  startX: number, startY: number, x: number, y: number, snap: boolean): number {
  if (Math.hypot(startX-centerX,startY-centerY) < 0.001 || Math.hypot(x-centerX,y-centerY) < 0.001) return normalizeAngle(initial);
  const start = Math.atan2(startY-centerY,startX-centerX), end = Math.atan2(y-centerY,x-centerX);
  const angle = initial + (end-start)*180/Math.PI;
  return normalizeAngle(snap ? Math.round(angle / 45) * 45 : angle);
}
/** Axis-aligned bounds of the rotated content, for preflight clipping warnings. */
export function rotatedBounds(rect: Rect, angle: number): Rect {
  const r=normalizeAngle(angle)*Math.PI/180, c=Math.abs(Math.cos(r)), s=Math.abs(Math.sin(r));
  const width=rect.width*c+rect.height*s, height=rect.width*s+rect.height*c;
  return {x:rect.x+(rect.width-width)/2,y:rect.y+(rect.height-height)/2,width,height};
}

export function unitFactorFromMm(unit: MeasurementUnit): number {
  if (unit === 'cm') return 0.1;
  if (unit === 'inch') return 1 / 25.4;
  return 1;
}

export function mmToUnitValue(mm: number, unit: MeasurementUnit): number {
  return mm * unitFactorFromMm(unit);
}

export function unitValueToMm(value: number, unit: MeasurementUnit): number {
  const factor = unitFactorFromMm(unit);
  return factor > 0 ? value / factor : value;
}

export function unitStepValue(unit: MeasurementUnit): number {
  if (unit === 'inch') return 0.05;
  if (unit === 'cm') return 0.1;
  return 0.5;
}

export function formatUnitShort(unit: MeasurementUnit, isFa: boolean): string {
  if (unit === 'cm') return isFa ? 'س‌م' : 'cm';
  if (unit === 'inch') return isFa ? 'اینچ' : 'in';
  return isFa ? 'م‌م' : 'mm';
}

/**
 * Computes an exact `PageTransform` so a cell's rendered content box lands at the requested
 * sheet position (`xMm`, `yMm`), size (`widthMm`, `heightMm`), and `rotationDeg`, keeping
 * the top-left corner anchored whenever only width or height is changed.
 */
export function computeCellTransformForBox(
  cell: Pick<
    ComputedCellPlacement,
    'contentXMm' | 'contentYMm' | 'contentWidthMm' | 'contentHeightMm' | 'cellWidthMm' | 'cellHeightMm' | 'transform'
  >,
  next: Partial<{ xMm: number; yMm: number; widthMm: number; heightMm: number; rotationDeg: number }>,
  options?: { lockAspect?: boolean; changedAxis?: 'width' | 'height' }
): PageTransform {
  const baseTransform: PageTransform = cell.transform ?? IDENTITY_TRANSFORM;
  const curScaleX = Math.max(0.05, Math.min(10, baseTransform.scaleX || 1));
  const curScaleY = Math.max(0.05, Math.min(10, baseTransform.scaleY || 1));
  const curW = Math.max(0.1, cell.contentWidthMm);
  const curH = Math.max(0.1, cell.contentHeightMm);
  const baseW = Math.max(0.1, curW / curScaleX);
  const baseH = Math.max(0.1, curH / curScaleY);
  const ratio = curW / curH;

  let nextW = curW;
  let nextH = curH;
  const clampScaleDim = (val: number, baseDim: number) =>
    Math.max(Math.max(0.1, baseDim * 0.05), Math.min(baseDim * 10, val));

  if (options?.lockAspect && (options.changedAxis === 'width' || options.changedAxis === 'height')) {
    if (options.changedAxis === 'width' && next.widthMm !== undefined && Number.isFinite(next.widthMm)) {
      const minW = Math.max(0.1, baseW * 0.05, baseH * 0.05 * ratio);
      const maxW = Math.max(minW, Math.min(baseW * 10, baseH * 10 * ratio));
      nextW = Math.max(minW, Math.min(maxW, next.widthMm));
      nextH = nextW / ratio;
    } else if (options.changedAxis === 'height' && next.heightMm !== undefined && Number.isFinite(next.heightMm)) {
      const minH = Math.max(0.1, baseH * 0.05, (baseW * 0.05) / ratio);
      const maxH = Math.max(minH, Math.min(baseH * 10, (baseW * 10) / ratio));
      nextH = Math.max(minH, Math.min(maxH, next.heightMm));
      nextW = nextH * ratio;
    }
  } else {
    if (next.widthMm !== undefined && Number.isFinite(next.widthMm)) {
      nextW = clampScaleDim(next.widthMm, baseW);
    }
    if (next.heightMm !== undefined && Number.isFinite(next.heightMm)) {
      nextH = clampScaleDim(next.heightMm, baseH);
    }
  }

  const nextX = next.xMm !== undefined && Number.isFinite(next.xMm) ? next.xMm : cell.contentXMm;
  const nextY = next.yMm !== undefined && Number.isFinite(next.yMm) ? next.yMm : cell.contentYMm;

  const cellW = Math.max(0.01, cell.cellWidthMm);
  const cellH = Math.max(0.01, cell.cellHeightMm);
  const deltaX = nextX - cell.contentXMm;
  const deltaY = nextY - cell.contentYMm;
  const deltaW = nextW - curW;
  const deltaH = nextH - curH;

  return {
    x: Math.round((baseTransform.x + (deltaX + deltaW / 2) / cellW) * 100000) / 100000,
    y: Math.round((baseTransform.y + (deltaY + deltaH / 2) / cellH) * 100000) / 100000,
    scaleX: Math.round(Math.max(0.05, Math.min(10, nextW / baseW)) * 100000) / 100000,
    scaleY: Math.round(Math.max(0.05, Math.min(10, nextH / baseH)) * 100000) / 100000,
    rotationDeg:
      next.rotationDeg !== undefined && Number.isFinite(next.rotationDeg)
        ? Math.round(normalizeAngle(next.rotationDeg) * 10) / 10
        : baseTransform.rotationDeg,
  };
}

/**
 * Converts an axis-aligned display-space crop rectangle (`rotCrop`) and a clockwise
 * image preview rotation (`angleDeg`) into the exact normalized [0..1] display-space
 * quadrilateral on the unrotated image.
 *
 * Rotates in physical units (`dispWidthMm` × `dispHeightMm`) so non-square pages never shear.
 */
export function rotatedCropBoxToDisplayQuad(
  rotCrop: Insets,
  dispWidthMm: number,
  dispHeightMm: number,
  angleDeg: number
): {
  tl: { x: number; y: number };
  tr: { x: number; y: number };
  br: { x: number; y: number };
  bl: { x: number; y: number };
} {
  const w = Math.max(1e-6, dispWidthMm);
  const h = Math.max(1e-6, dispHeightMm);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const rad = (-angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const mapCorner = (nx: number, ny: number) => {
    const dx = nx * w - cx;
    const dy = ny * h - cy;
    return {
      x: (cx + dx * cos - dy * sin) / w,
      y: (cy + dx * sin + dy * cos) / h,
    };
  };

  const l = rotCrop.left;
  const r = 1 - rotCrop.right;
  const t = rotCrop.top;
  const b = 1 - rotCrop.bottom;

  return {
    tl: mapCorner(l, t),
    tr: mapCorner(r, t),
    br: mapCorner(r, b),
    bl: mapCorner(l, b),
  };
}
