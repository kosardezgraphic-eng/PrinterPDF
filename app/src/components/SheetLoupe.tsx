import React from 'react';
import type {
  ComputedSheetSide,
  LayoutSettings,
  MarginsMm,
  MeasurementUnit,
  PageItem,
  PageNumberSettings,
  WatermarkSettings,
} from '@shared/models';
import { convertMmToUnit, sortCellsByLayer } from '../engine/layoutEngine';
import { measurement } from '../engine/sheetInteraction';
import type { PageEditScope, SheetMeasurementLine } from '../store/useAppStore';
import { PageCanvasCell } from './PageCanvasCell';
import { TextOverlayLayer } from './TextOverlayLayer';

export const LOUPE_SIZE_PX = 176;
export const LOUPE_ZOOM = 2.5;

const NOOP_CURRENT_PAGE = () => {};

export interface LoupeCursorCoords {
  sheetIndex: number;
  xPx: number;
  yPx: number;
  xMm: number;
  yMm: number;
  xPercent: number;
  yPercent: number;
}

interface SheetLoupeContentProps {
  sheetSide: ComputedSheetSide;
  pairedBackSide?: ComputedSheetSide | null;
  layout: LayoutSettings;
  watermark: WatermarkSettings;
  pageNumbering: PageNumberSettings;
  resolvedWatermarkText: string;
  pageNumText: string;
  pages: PageItem[];
  pageNumbers: Map<string, number>;
  totalSheets: number;
  editScope: PageEditScope;
  loupePxPerMm: number;
  zoomWidthPx: number;
  zoomHeightPx: number;
  showGrid: boolean;
  gridSizeMm: number;
  marginsMm: MarginsMm;
  measurements: SheetMeasurementLine[];
  isPosterMasterSheet: boolean;
}

const SheetLoupeContent = React.memo(function SheetLoupeContent({
  sheetSide,
  pairedBackSide,
  layout,
  watermark,
  pageNumbering,
  resolvedWatermarkText,
  pageNumText,
  pages,
  pageNumbers,
  totalSheets,
  editScope,
  loupePxPerMm,
  zoomWidthPx,
  zoomHeightPx,
  showGrid,
  gridSizeMm,
  marginsMm,
  measurements,
  isPosterMasterSheet,
}: SheetLoupeContentProps) {
  return (
    <div
      style={{ width: zoomWidthPx, height: zoomHeightPx }}
      className="relative bg-white"
    >
      {/* Alignment Grid */}
      {showGrid && gridSizeMm > 0 && !isPosterMasterSheet && (() => {
        const patternId = `ps-loupe-grid-${sheetSide.sideIndex}`;
        const majorPatternId = `ps-loupe-grid-major-${sheetSide.sideIndex}`;
        const majorStep = gridSizeMm >= 10 ? gridSizeMm * 2 : gridSizeMm * 5;
        return (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-[13]"
            width="100%"
            height="100%"
            viewBox={`0 0 ${sheetSide.widthMm} ${sheetSide.heightMm}`}
            preserveAspectRatio="none"
          >
            <defs>
              <pattern id={patternId} width={gridSizeMm} height={gridSizeMm} patternUnits="userSpaceOnUse">
                <path
                  d={`M ${gridSizeMm} 0 L 0 0 0 ${gridSizeMm}`}
                  fill="none"
                  stroke="rgba(14, 165, 233, 0.24)"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
              </pattern>
              <pattern id={majorPatternId} width={majorStep} height={majorStep} patternUnits="userSpaceOnUse">
                <rect width={majorStep} height={majorStep} fill={`url(#${patternId})`} />
                <path
                  d={`M ${majorStep} 0 L 0 0 0 ${majorStep}`}
                  fill="none"
                  stroke="rgba(2, 132, 199, 0.38)"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
              </pattern>
            </defs>
            <rect width={sheetSide.widthMm} height={sheetSide.heightMm} fill={`url(#${majorPatternId})`} />
          </svg>
        );
      })()}

      {/* Configured margin dashed guide */}
      {!isPosterMasterSheet && (
        <div
          style={{
            left: marginsMm.left * loupePxPerMm,
            top: marginsMm.top * loupePxPerMm,
            right: marginsMm.right * loupePxPerMm,
            bottom: marginsMm.bottom * loupePxPerMm,
          }}
          className="pointer-events-none absolute z-10 border border-dashed border-slate-500/65"
        />
      )}

      <div
        className="pointer-events-none absolute inset-0"
        style={layout.mirrorPrint ? { transform: 'scaleX(-1)' } : undefined}
      >
        {pairedBackSide &&
          pairedBackSide.cells.map((backCell) => {
            if (!backCell.page?.thumbnailDataUrl) return null;
            return (
              <div
                key={`loupe-ghost-${backCell.cellIndex}`}
                style={{
                  left: backCell.contentXMm * loupePxPerMm,
                  top: backCell.contentYMm * loupePxPerMm,
                  width: backCell.contentWidthMm * loupePxPerMm,
                  height: backCell.contentHeightMm * loupePxPerMm,
                  transform: 'scaleX(-1)',
                  opacity: 0.18,
                }}
                className="pointer-events-none absolute overflow-hidden"
              >
                <img
                  src={backCell.page.thumbnailDataUrl}
                  alt=""
                  className="h-full w-full object-fill"
                />
              </div>
            );
          })}

        {sortCellsByLayer(sheetSide.cells).map((cell) => {
          const cellLeft = cell.cellXMm * loupePxPerMm;
          const cellTop = cell.cellYMm * loupePxPerMm;
          const cellW = cell.cellWidthMm * loupePxPerMm;
          const cellH = cell.cellHeightMm * loupePxPerMm;
          return (
            <React.Fragment key={`loupe-cell-${cell.cellIndex}`}>
              <div
                style={{ left: cellLeft, top: cellTop, width: cellW, height: cellH }}
                className={`pointer-events-none absolute ${
                  layout.showCellBorders ? 'border border-slate-300/80' : ''
                }`}
              >
                {layout.showCropMarks && (
                  <>
                    <span className="absolute -top-3 -left-3 h-3 w-3 border-r border-b border-slate-800" />
                    <span className="absolute -top-3 -right-3 h-3 w-3 border-l border-b border-slate-800" />
                    <span className="absolute -bottom-3 -left-3 h-3 w-3 border-r border-t border-slate-800" />
                    <span className="absolute -bottom-3 -right-3 h-3 w-3 border-l border-t border-slate-800" />
                  </>
                )}
              </div>
              {cell.page && (
                <PageCanvasCell
                  cell={cell}
                  sheetIndex={sheetSide.sideIndex - 1}
                  readOnly={true}
                  isActive={false}
                  pxPerMm={loupePxPerMm}
                  tool="move"
                  scope={editScope}
                  spaceDown={false}
                  onCurrentPage={NOOP_CURRENT_PAGE}
                />
              )}
            </React.Fragment>
          );
        })}

        <TextOverlayLayer
          sheet={sheetSide}
          totalSheets={totalSheets}
          pages={pages}
          pageIndices={pageNumbers}
          pxPerMm={loupePxPerMm}
          enabled={false}
          previewOnly={true}
        />

        {watermark.enabled && resolvedWatermarkText && (
          <div
            style={{ opacity: watermark.opacity }}
            className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
          >
            {watermark.tiled ? (
              <div className="grid grid-cols-3 gap-24 p-10">
                {Array.from({ length: 9 }, (_, tIdx) => (
                  <span
                    key={tIdx}
                    style={{
                      color: watermark.colorHex,
                      transform: `rotate(${watermark.rotationDeg}deg)`,
                      fontSize: `${Math.max(11, watermark.fontSizePt * 0.55) * LOUPE_ZOOM}px`,
                    }}
                    className="font-black whitespace-nowrap select-none"
                  >
                    {resolvedWatermarkText}
                  </span>
                ))}
              </div>
            ) : (
              <span
                style={{
                  color: watermark.colorHex,
                  transform: `rotate(${watermark.rotationDeg}deg)`,
                  fontSize: `${Math.max(16, watermark.fontSizePt * 0.9) * LOUPE_ZOOM}px`,
                }}
                className="font-black tracking-wide whitespace-nowrap select-none"
              >
                {resolvedWatermarkText}
              </span>
            )}
          </div>
        )}

        {pageNumbering.enabled && pageNumText && (
          <div
            style={{
              bottom: Math.max(4, pageNumbering.marginMm * loupePxPerMm * 0.6),
            }}
            className="pointer-events-none absolute inset-x-0 z-[26] flex justify-center"
          >
            <span
              style={{ fontSize: `${10 * LOUPE_ZOOM}px` }}
              className="rounded bg-white/85 px-4 py-1 font-mono font-bold text-slate-700 shadow-xs"
            >
              {pageNumText}
            </span>
          </div>
        )}
      </div>

      {/* Magnified measurement lines */}
      {measurements.length > 0 && (
        <svg
          className="pointer-events-none absolute inset-0 z-30 h-full w-full overflow-visible"
          viewBox={`0 0 ${sheetSide.widthMm} ${sheetSide.heightMm}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {measurements.map((item) => {
            const info = measurement(item.start, item.end);
            const len = info.distance;
            const nx = len > 0.001 ? -info.dy / len : 0;
            const ny = len > 0.001 ? info.dx / len : 1;
            const capHalf = 2.6;
            return (
              <g key={`loupe-m-${item.id}`}>
                <line
                  x1={item.start.x}
                  y1={item.start.y}
                  x2={item.end.x}
                  y2={item.end.y}
                  stroke="#e11d48"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
                <line
                  x1={item.start.x - nx * capHalf}
                  y1={item.start.y - ny * capHalf}
                  x2={item.start.x + nx * capHalf}
                  y2={item.start.y + ny * capHalf}
                  stroke="#e11d48"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
                <line
                  x1={item.end.x - nx * capHalf}
                  y1={item.end.y - ny * capHalf}
                  x2={item.end.x + nx * capHalf}
                  y2={item.end.y + ny * capHalf}
                  stroke="#e11d48"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
});

export interface SheetLoupeProps {
  sheetSide: ComputedSheetSide;
  pairedBackSide?: ComputedSheetSide | null;
  layout: LayoutSettings;
  watermark: WatermarkSettings;
  pageNumbering: PageNumberSettings;
  resolvedWatermarkText: string;
  pageNumText: string;
  pages: PageItem[];
  pageNumbers: Map<string, number>;
  totalSheets: number;
  editScope: PageEditScope;
  basePxPerMm: number;
  unit: MeasurementUnit;
  showGrid: boolean;
  gridSizeMm: number;
  marginsMm: MarginsMm;
  measurements: SheetMeasurementLine[];
  coords: LoupeCursorCoords;
  sheetWidthPx: number;
  sheetHeightPx: number;
}

export function SheetLoupe({
  sheetSide,
  pairedBackSide,
  layout,
  watermark,
  pageNumbering,
  resolvedWatermarkText,
  pageNumText,
  pages,
  pageNumbers,
  totalSheets,
  editScope,
  basePxPerMm,
  unit,
  showGrid,
  gridSizeMm,
  marginsMm,
  measurements,
  coords,
  sheetWidthPx,
  sheetHeightPx,
}: SheetLoupeProps) {
  const isPosterMasterSheet = Boolean(sheetSide.cells[0]?.posterMaster);
  const loupePxPerMm = basePxPerMm * LOUPE_ZOOM;
  const zoomWidthPx = Math.round(sheetWidthPx * LOUPE_ZOOM);
  const zoomHeightPx = Math.round(sheetHeightPx * LOUPE_ZOOM);
  const radius = LOUPE_SIZE_PX / 2;
  const offsetX = radius - coords.xPx * LOUPE_ZOOM;
  const offsetY = radius - coords.yPx * LOUPE_ZOOM;

  return (
    <div
      data-loupe-lens
      aria-hidden="true"
      style={{
        left: coords.xPx,
        top: coords.yPx,
        width: LOUPE_SIZE_PX,
        height: LOUPE_SIZE_PX,
        transform: 'translate(-50%, -50%)',
      }}
      className="pointer-events-none absolute z-[45] select-none"
    >
      {/* Magnifying glass handle extending down-right at 45° */}
      <div
        data-loupe-handle
        style={{
          left: '82%',
          top: '82%',
          transform: 'rotate(45deg)',
          transformOrigin: '0 50%',
        }}
        className="pointer-events-none absolute flex items-center"
      >
        <div className="h-3 w-3.5 rounded-l-sm bg-gradient-to-b from-slate-300 via-slate-100 to-slate-500 shadow" />
        <div className="h-4.5 w-14 rounded-r-full border border-slate-700 bg-gradient-to-b from-slate-700 via-slate-900 to-slate-950 shadow-xl" />
      </div>

      {/* Circular optical glass lens */}
      <div
        className="relative h-full w-full overflow-hidden rounded-full border-[4px] border-slate-800 bg-slate-200 shadow-[0_16px_42px_rgba(15,23,42,0.55)] ring-2 ring-sky-400/85 dark:border-slate-200 dark:bg-slate-800"
      >
        {/* Magnified sheet viewport */}
        <div
          data-loupe-zoom-stage
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            transform: `translate3d(${offsetX}px, ${offsetY}px, 0)`,
            willChange: 'transform',
          }}
        >
          <SheetLoupeContent
            sheetSide={sheetSide}
            pairedBackSide={pairedBackSide}
            layout={layout}
            watermark={watermark}
            pageNumbering={pageNumbering}
            resolvedWatermarkText={resolvedWatermarkText}
            pageNumText={pageNumText}
            pages={pages}
            pageNumbers={pageNumbers}
            totalSheets={totalSheets}
            editScope={editScope}
            loupePxPerMm={loupePxPerMm}
            zoomWidthPx={zoomWidthPx}
            zoomHeightPx={zoomHeightPx}
            showGrid={showGrid}
            gridSizeMm={gridSizeMm}
            marginsMm={marginsMm}
            measurements={measurements}
            isPosterMasterSheet={isPosterMasterSheet}
          />
        </div>

        {/* Subtle optical glass sheen & lens inner shadow */}
        <div
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{
            boxShadow: 'inset 0 0 18px rgba(15, 23, 42, 0.22), inset 0 2px 6px rgba(255, 255, 255, 0.45)',
            background:
              'radial-gradient(circle at 30% 25%, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.03) 45%, rgba(15,23,42,0.12) 100%)',
          }}
        />

        {/* Precision center crosshair */}
        <svg
          width={LOUPE_SIZE_PX}
          height={LOUPE_SIZE_PX}
          viewBox={`0 0 ${LOUPE_SIZE_PX} ${LOUPE_SIZE_PX}`}
          className="pointer-events-none absolute inset-0"
        >
          <line x1={radius} y1={8} x2={radius} y2={radius - 9} stroke="rgba(14, 165, 233, 0.7)" strokeWidth={1} />
          <line x1={radius} y1={radius + 9} x2={radius} y2={LOUPE_SIZE_PX - 26} stroke="rgba(14, 165, 233, 0.7)" strokeWidth={1} />
          <line x1={8} y1={radius} x2={radius - 9} y2={radius} stroke="rgba(14, 165, 233, 0.7)" strokeWidth={1} />
          <line x1={radius + 9} y1={radius} x2={LOUPE_SIZE_PX - 8} y2={radius} stroke="rgba(14, 165, 233, 0.7)" strokeWidth={1} />
          <circle cx={radius} cy={radius} r={7} fill="none" stroke="rgba(225, 29, 72, 0.85)" strokeWidth={1.2} />
        </svg>

        {/* Bottom magnification & live coordinate badge */}
        <div
          dir="ltr"
          className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-slate-700/80 bg-slate-950/88 px-2 py-0.5 font-mono text-[9.5px] font-bold text-sky-300 shadow tabular-nums"
        >
          {LOUPE_ZOOM}× · {convertMmToUnit(coords.xMm, unit)},{convertMmToUnit(coords.yMm, unit)} {unit}
        </div>
      </div>
    </div>
  );
}
