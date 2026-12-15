import React, { useState } from 'react';
import { Lock, RotateCcw, RotateCw, Unlock } from 'lucide-react';
import type {
  ComputedCellPlacement,
  ComputedSheetSide,
  MeasurementUnit,
  PageOverlay,
  PageTransform,
} from '@shared/models';
import {
  computeCellTransformForBox,
  formatUnitShort,
  mmToUnitValue,
  unitStepValue,
  unitValueToMm,
} from '../engine/pageGeometry';
import { overlayPanelFrame } from '../engine/overlayGeometry';
import { NumericInput } from './NumericInput';

interface CanvasTransformControlsProps {
  variant: 'bar' | 'panel';
  sheet: ComputedSheetSide;
  selectedCell?: ComputedCellPlacement;
  selectedOverlay?: PageOverlay;
  activePageId?: string | null;
  unit: MeasurementUnit;
  language: 'fa' | 'en';
  onCommitCellTransform: (pageId: string, occurrenceKey: string | undefined, next: PageTransform) => void;
  onResetCellTransform?: (pageId: string, occurrenceKey: string | undefined) => void;
  onRotate90?: (delta: 90 | 180 | 270) => void;
  onUpdateOverlay: (id: string, patch: Partial<PageOverlay>) => void;
}

export const CanvasTransformControls: React.FC<CanvasTransformControlsProps> = ({
  variant,
  sheet,
  selectedCell,
  selectedOverlay,
  activePageId,
  unit,
  language,
  onCommitCellTransform,
  onResetCellTransform,
  onRotate90,
  onUpdateOverlay,
}) => {
  const [cellLockAspect, setCellLockAspect] = useState(true);
  const isFa = language === 'fa';
  const unitLabel = formatUnitShort(unit, isFa);
  const unitCode = unit === 'inch' ? 'in' : unit;
  const stepVal = unitStepValue(unit);
  const decimals = unit === 'inch' ? 3 : 2;

  if (!selectedOverlay && !selectedCell?.page) return null;

  let xMm = 0;
  let yMm = 0;
  let wMm = 0;
  let hMm = 0;
  let rotDeg = 0;
  let lockAspect = true;
  let minDimMm = 0.5;
  let hasCustomCellTransform = false;

  const overlayFrame = selectedOverlay
    ? overlayPanelFrame(sheet, selectedOverlay, activePageId ?? selectedCell?.page?.id ?? null)
    : null;

  if (selectedOverlay && overlayFrame) {
    const boxW = Math.max(0.1, overlayFrame.boxWidthMm);
    const boxH = Math.max(0.1, overlayFrame.boxHeightMm);
    xMm = (selectedOverlay.xPercent / 100) * boxW;
    yMm = (selectedOverlay.yPercent / 100) * boxH;
    wMm = (selectedOverlay.widthPercent / 100) * boxW;
    hMm = (selectedOverlay.heightPercent / 100) * boxH;
    rotDeg = selectedOverlay.rotation ?? 0;
    lockAspect =
      selectedOverlay.kind === 'numbering'
        ? (selectedOverlay.lockAspect ?? true)
        : !!selectedOverlay.lockAspect;
    minDimMm = selectedOverlay.kind === 'text' ? 5 : selectedOverlay.kind === 'numbering' ? 4 : 0.5;
  } else if (selectedCell?.page) {
    xMm = selectedCell.contentXMm;
    yMm = selectedCell.contentYMm;
    wMm = selectedCell.contentWidthMm;
    hMm = selectedCell.contentHeightMm;
    rotDeg = selectedCell.transform?.rotationDeg ?? 0;
    lockAspect = cellLockAspect;
    const t = selectedCell.transform;
    hasCustomCellTransform = Boolean(
      t && (Math.abs(t.x) > 1e-4 || Math.abs(t.y) > 1e-4 || Math.abs(t.scaleX - 1) > 1e-4 || Math.abs(t.scaleY - 1) > 1e-4 || Math.abs(t.rotationDeg ?? 0) > 1e-2)
    );
  }

  const commitAxis = (field: 'x' | 'y' | 'w' | 'h' | 'rot', rawUnitValue: number) => {
    if (!Number.isFinite(rawUnitValue)) return;

    if (selectedOverlay && overlayFrame) {
      const boxW = Math.max(0.1, overlayFrame.boxWidthMm);
      const boxH = Math.max(0.1, overlayFrame.boxHeightMm);
      if (field === 'rot') {
        const normalized = Math.round((((rawUnitValue % 360) + 360) % 360) * 10) / 10;
        onUpdateOverlay(selectedOverlay.id, { rotation: normalized });
        return;
      }
      const nextMm = unitValueToMm(rawUnitValue, unit);
      if (field === 'x') {
        onUpdateOverlay(selectedOverlay.id, { xPercent: (nextMm / boxW) * 100 });
        return;
      }
      if (field === 'y') {
        onUpdateOverlay(selectedOverlay.id, { yPercent: (nextMm / boxH) * 100 });
        return;
      }

      const clampedMm = Math.max(minDimMm, nextMm);
      const ratio = hMm > 0 ? wMm / hMm : 1;
      let nextWidthPct = selectedOverlay.widthPercent;
      let nextHeightPct = selectedOverlay.heightPercent;
      if (field === 'w') {
        nextWidthPct = (clampedMm / boxW) * 100;
        if (lockAspect) {
          nextHeightPct = (clampedMm / Math.max(1e-4, ratio) / boxH) * 100;
        }
      } else {
        nextHeightPct = (clampedMm / boxH) * 100;
        if (lockAspect) {
          nextWidthPct = ((clampedMm * ratio) / boxW) * 100;
        }
      }

      if (selectedOverlay.kind === 'text' || selectedOverlay.kind === 'numbering') {
        onUpdateOverlay(selectedOverlay.id, {
          widthPercent: Math.max(1, nextWidthPct),
          heightPercent: Math.max(1, nextHeightPct),
        });
      } else {
        onUpdateOverlay(selectedOverlay.id, {
          widthPercent: Math.max(0.1, nextWidthPct),
          heightPercent: Math.max(0.1, nextHeightPct),
        });
      }
      return;
    }

    if (selectedCell?.page) {
      if (field === 'rot') {
        const nextTransform = computeCellTransformForBox(selectedCell, { rotationDeg: rawUnitValue });
        onCommitCellTransform(selectedCell.page.id, selectedCell.occurrenceKey, nextTransform);
        return;
      }
      const nextMm = unitValueToMm(rawUnitValue, unit);
      const nextTransform =
        field === 'x'
          ? computeCellTransformForBox(selectedCell, { xMm: nextMm }, { lockAspect })
          : field === 'y'
            ? computeCellTransformForBox(selectedCell, { yMm: nextMm }, { lockAspect })
            : field === 'w'
              ? computeCellTransformForBox(
                  selectedCell,
                  { widthMm: Math.max(0.5, nextMm) },
                  { lockAspect, changedAxis: 'width' }
                )
              : computeCellTransformForBox(
                  selectedCell,
                  { heightMm: Math.max(0.5, nextMm) },
                  { lockAspect, changedAxis: 'height' }
                );
      onCommitCellTransform(selectedCell.page.id, selectedCell.occurrenceKey, nextTransform);
    }
  };

  const toggleLockAspect = () => {
    if (selectedOverlay) {
      onUpdateOverlay(selectedOverlay.id, { lockAspect: !lockAspect });
    } else {
      setCellLockAspect((prev) => !prev);
    }
  };

  const xVal = mmToUnitValue(xMm, unit);
  const yVal = mmToUnitValue(yMm, unit);
  const wVal = mmToUnitValue(wMm, unit);
  const hVal = mmToUnitValue(hMm, unit);
  const minUnitDim = mmToUnitValue(minDimMm, unit);

  if (variant === 'panel') {
    const cls =
      'w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 tabular-nums focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100';
    return (
      <div
        data-cell-transform-panel
        className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/50"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold text-slate-800 dark:text-slate-100">
              {isFa ? `اندازه و مکان (${unitLabel})` : `Size & position (${unitCode})`}
            </div>
            {selectedCell?.page && (
              <div className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                {selectedCell.page.documentName} · #{selectedCell.page.sourcePageNumber}
              </div>
            )}
          </div>
          {selectedCell?.page && onResetCellTransform && (
            <button
              type="button"
              disabled={!hasCustomCellTransform}
              onClick={() => onResetCellTransform(selectedCell.page!.id, selectedCell.occurrenceKey)}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{isFa ? 'بازنشانی' : 'Reset'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-1.5">
          <label className="block space-y-0.5">
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              {isFa ? `عرض (${unitLabel})` : `Width (${unitCode})`}
            </span>
            <NumericInput
              data-panel-size-w
              aria-label={isFa ? 'عرض تصویر انتخاب‌شده' : 'Selected image width'}
              value={wVal}
              decimals={decimals}
              min={minUnitDim}
              step={stepVal}
              onCommit={(val) => commitAxis('w', val)}
              className={cls}
            />
          </label>
          <button
            type="button"
            data-panel-lock-aspect
            aria-pressed={lockAspect}
            title={isFa ? 'قفل نسبت ابعاد' : 'Lock aspect ratio'}
            aria-label={isFa ? 'تغییر قفل نسبت ابعاد تصویر' : 'Toggle image aspect ratio lock'}
            onClick={toggleLockAspect}
            className={`mb-0.5 flex h-7 w-7 items-center justify-center rounded border cursor-pointer ${
              lockAspect
                ? 'border-sky-500 bg-sky-50 text-sky-700 dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
                : 'border-slate-300 bg-white text-slate-500 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-400'
            }`}
          >
            {lockAspect ? <Lock className="h-3.5 w-3.5" aria-hidden="true" /> : <Unlock className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
          <label className="block space-y-0.5">
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              {isFa ? `ارتفاع (${unitLabel})` : `Height (${unitCode})`}
            </span>
            <NumericInput
              data-panel-size-h
              aria-label={isFa ? 'ارتفاع تصویر انتخاب‌شده' : 'Selected image height'}
              value={hVal}
              decimals={decimals}
              min={minUnitDim}
              step={stepVal}
              onCommit={(val) => commitAxis('h', val)}
              className={cls}
            />
          </label>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <label className="block space-y-0.5">
            <span className="text-[10px] text-slate-500 dark:text-slate-400">X ({unitCode})</span>
            <NumericInput
              data-panel-pos-x
              aria-label={isFa ? 'موقعیت X تصویر انتخاب‌شده' : 'Selected image X'}
              value={xVal}
              decimals={decimals}
              step={stepVal}
              onCommit={(val) => commitAxis('x', val)}
              className={cls}
            />
          </label>
          <label className="block space-y-0.5">
            <span className="text-[10px] text-slate-500 dark:text-slate-400">Y ({unitCode})</span>
            <NumericInput
              data-panel-pos-y
              aria-label={isFa ? 'موقعیت Y تصویر انتخاب‌شده' : 'Selected image Y'}
              value={yVal}
              decimals={decimals}
              step={stepVal}
              onCommit={(val) => commitAxis('y', val)}
              className={cls}
            />
          </label>
          <label className="block space-y-0.5">
            <span className="text-[10px] text-slate-500 dark:text-slate-400">{isFa ? 'چرخش (°)' : 'Angle (°)'}</span>
            <NumericInput
              data-panel-rotation
              aria-label={isFa ? 'زاویه چرخش تصویر انتخاب‌شده' : 'Selected image rotation'}
              value={rotDeg}
              decimals={1}
              min={-360}
              max={360}
              step={1}
              onCommit={(val) => commitAxis('rot', val)}
              className={cls}
            />
          </label>
        </div>
        {onRotate90 && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              data-panel-rotate-ccw-90
              title={isFa ? 'چرخش ۹۰ درجه پادساعتگرد' : 'Rotate 90° CCW'}
              aria-label={isFa ? 'چرخش ۹۰ درجه پادساعتگرد' : 'Rotate 90° CCW'}
              onClick={() => onRotate90(270)}
              className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{isFa ? '۹۰° پادساعتگرد' : '90° CCW'}</span>
            </button>
            <button
              type="button"
              data-panel-rotate-90
              title={isFa ? 'چرخش ۹۰ درجه ساعتگرد' : 'Rotate 90° CW'}
              aria-label={isFa ? 'چرخش ۹۰ درجه ساعتگرد' : 'Rotate 90° CW'}
              onClick={() => onRotate90(90)}
              className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <RotateCw className="h-3 w-3" aria-hidden="true" />
              <span>{isFa ? '۹۰° ساعتگرد' : '90° CW'}</span>
            </button>
            <button
              type="button"
              data-panel-rotate-180
              title={isFa ? 'چرخش ۱۸۰ درجه' : 'Rotate 180°'}
              aria-label={isFa ? 'چرخش ۱۸۰ درجه' : 'Rotate 180°'}
              onClick={() => onRotate90(180)}
              className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <span>{isFa ? '۱۸۰°' : '180°'}</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  const barInputCls =
    'w-14 rounded border border-slate-300 bg-white px-1 py-0.5 text-[10.5px] font-medium tabular-nums text-slate-800 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100';

  return (
    <div
      data-studio-transform-controls
      className="flex flex-wrap items-center gap-1 border-s border-sky-200 ps-1.5 dark:border-sky-800/70"
    >
      <label className="flex items-center gap-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
        <span>X</span>
        <NumericInput
          data-studio-pos-x
          aria-label={isFa ? `مختصات X (${unitLabel})` : `X position (${unitCode})`}
          value={xVal}
          decimals={decimals}
          step={stepVal}
          onCommit={(val) => commitAxis('x', val)}
          className={barInputCls}
        />
      </label>
      <label className="flex items-center gap-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
        <span>Y</span>
        <NumericInput
          data-studio-pos-y
          aria-label={isFa ? `مختصات Y (${unitLabel})` : `Y position (${unitCode})`}
          value={yVal}
          decimals={decimals}
          step={stepVal}
          onCommit={(val) => commitAxis('y', val)}
          className={barInputCls}
        />
      </label>
      <label className="flex items-center gap-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
        <span>W</span>
        <NumericInput
          data-studio-size-w
          aria-label={isFa ? `عرض (${unitLabel})` : `Width (${unitCode})`}
          value={wVal}
          decimals={decimals}
          min={minUnitDim}
          step={stepVal}
          onCommit={(val) => commitAxis('w', val)}
          className={barInputCls}
        />
      </label>
      <button
        type="button"
        data-studio-lock-aspect
        aria-pressed={lockAspect}
        title={isFa ? 'قفل نسبت ابعاد' : 'Lock aspect ratio'}
        aria-label={isFa ? 'تغییر قفل نسبت ابعاد در نوار ابزار' : 'Toggle canvas bar aspect ratio lock'}
        onClick={toggleLockAspect}
        className={`flex h-5 w-5 items-center justify-center rounded border cursor-pointer ${
          lockAspect
            ? 'border-sky-500 bg-sky-100 text-sky-700 dark:border-sky-400 dark:bg-sky-500/25 dark:text-sky-200'
            : 'border-slate-300 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
        }`}
      >
        {lockAspect ? <Lock className="h-2.5 w-2.5" aria-hidden="true" /> : <Unlock className="h-2.5 w-2.5" aria-hidden="true" />}
      </button>
      <label className="flex items-center gap-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
        <span>H</span>
        <NumericInput
          data-studio-size-h
          aria-label={isFa ? `ارتفاع (${unitLabel})` : `Height (${unitCode})`}
          value={hVal}
          decimals={decimals}
          min={minUnitDim}
          step={stepVal}
          onCommit={(val) => commitAxis('h', val)}
          className={barInputCls}
        />
      </label>
      <span className="text-[9.5px] font-medium text-slate-500 dark:text-slate-400">{unitLabel}</span>
      <label className="flex items-center gap-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
        <span>°</span>
        <NumericInput
          data-studio-rotation
          aria-label={isFa ? 'چرخش (درجه)' : 'Rotation (deg)'}
          value={rotDeg}
          decimals={1}
          min={-360}
          max={360}
          step={1}
          onCommit={(val) => commitAxis('rot', val)}
          className="w-12 rounded border border-slate-300 bg-white px-1 py-0.5 text-[10.5px] font-medium tabular-nums text-slate-800 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        />
      </label>
    </div>
  );
};
