/** Navigation helpers shared by the preview and its tests. */
export const WHEEL_THROTTLE_MS = 180;
export const PREVIEW_PX_PER_MM = 1.95;

export function wheelSheetStep(deltaY: number, now: number, lastStep: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0 || now - lastStep < WHEEL_THROTTLE_MS) return 0;
  return deltaY > 0 ? 1 : -1;
}

/** Switch sheets only after the viewport has reached the requested vertical edge. */
export function isAtWheelEdge(deltaY: number, scrollTop: number, scrollHeight: number, clientHeight: number): boolean {
  if (!Number.isFinite(deltaY) || deltaY === 0 || !Number.isFinite(scrollTop) || !Number.isFinite(scrollHeight) || !Number.isFinite(clientHeight)) return false;
  const max = Math.max(0, scrollHeight - clientHeight);
  // Browsers can report subpixel scroll positions and rounded dimensions.
  return deltaY > 0 ? scrollTop >= max - 1 : scrollTop <= 1;
}

export function fitPageZoom(viewWidth: number, viewHeight: number, paperWidthMm: number, paperHeightMm: number, rulers: boolean): number {
  if (paperWidthMm <= 0 || paperHeightMm <= 0) return 100;
  // Workspace padding on both sides, the sheet badge, ruler and the gap.
  const width = Math.max(1, viewWidth - 48 - (rulers ? 28 : 0));
  const height = Math.max(1, viewHeight - 48 - 32 - (rulers ? 24 : 0));
  return Math.max(5, Math.min(400, Math.floor(Math.min(width / paperWidthMm, height / paperHeightMm) / PREVIEW_PX_PER_MM * 100)));
}

/** Maximize zoom so the sheet's horizontal width fills the viewport width cleanly without horizontal overflow. */
export function fitWidthZoom(
  viewWidth: number,
  paperWidthMm: number,
  rulers: boolean,
  sheetsAcross = 1
): number {
  if (paperWidthMm <= 0 || viewWidth <= 0) return 100;
  const count = Math.max(1, Math.floor(sheetsAcross));
  const totalRulers = rulers ? 28 * count : 0;
  const totalGap = count > 1 ? 32 * (count - 1) : 0;
  // Workspace horizontal padding (48px) + scrollbar clearance (16px) + rulers + multi-sheet gaps
  const availWidth = Math.max(1, viewWidth - 48 - 16 - totalRulers - totalGap);
  const totalPaperWidthMm = paperWidthMm * count;
  return Math.max(
    5,
    Math.min(400, Math.floor((availWidth / totalPaperWidthMm) / PREVIEW_PX_PER_MM * 100))
  );
}

export interface AnchoredZoomScrollInput {
  scrollLeft: number;
  scrollTop: number;
  anchorViewportX: number;
  anchorViewportY: number;
  prevZoom: number;
  nextZoom: number;
  maxScrollLeft?: number;
  maxScrollTop?: number;
}

/**
 * Computes the next scroll offsets that keep the content point currently under
 * `(anchorViewportX, anchorViewportY)` pinned at the exact same viewport pixel
 * when zooming from `prevZoom` to `nextZoom`.
 */
export function computeAnchoredZoomScroll(input: AnchoredZoomScrollInput): {
  scrollLeft: number;
  scrollTop: number;
} {
  const { scrollLeft, scrollTop, anchorViewportX, anchorViewportY, prevZoom, nextZoom, maxScrollLeft, maxScrollTop } = input;
  if (!(prevZoom > 0) || !(nextZoom > 0) || prevZoom === nextZoom) {
    return { scrollLeft, scrollTop };
  }
  const scale = nextZoom / prevZoom;
  const contentX = scrollLeft + anchorViewportX;
  const contentY = scrollTop + anchorViewportY;
  let nextLeft = contentX * scale - anchorViewportX;
  let nextTop = contentY * scale - anchorViewportY;
  if (!Number.isFinite(nextLeft)) nextLeft = scrollLeft;
  if (!Number.isFinite(nextTop)) nextTop = scrollTop;
  nextLeft = Math.max(0, nextLeft);
  nextTop = Math.max(0, nextTop);
  if (typeof maxScrollLeft === 'number' && Number.isFinite(maxScrollLeft)) {
    nextLeft = Math.min(Math.max(0, maxScrollLeft), nextLeft);
  }
  if (typeof maxScrollTop === 'number' && Number.isFinite(maxScrollTop)) {
    nextTop = Math.min(Math.max(0, maxScrollTop), nextTop);
  }
  return { scrollLeft: nextLeft, scrollTop: nextTop };
}
