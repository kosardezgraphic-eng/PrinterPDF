// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PageItem } from '@shared/models';
import {
  computeAutoPackPlan,
  computeMultiImageAutoPackPlan,
  getPageDisplayDimensionsMm,
  resolveAutoPackTargetDimensions,
} from './autoPack';
import { computeImpositionSheets } from './layoutEngine';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';
import { Ribbon } from '../components/Ribbon';

function makePage(overrides: Partial<PageItem> = {}): PageItem {
  return {
    id: overrides.id ?? 'p1',
    documentId: overrides.documentId ?? 'doc1',
    documentName: overrides.documentName ?? 'photo.jpg',
    sourcePageNumber: overrides.sourcePageNumber ?? 1,
    widthMm: overrides.widthMm ?? 150,
    heightMm: overrides.heightMm ?? 200,
    rotation: overrides.rotation ?? 0,
    selectedForPrint: overrides.selectedForPrint ?? true,
    isHighlighted: overrides.isHighlighted ?? true,
    isBlankPage: overrides.isBlankPage ?? false,
    colorProfile: overrides.colorProfile ?? 'color',
    inkCoveragePercent: overrides.inkCoveragePercent ?? 40,
    ...overrides,
  };
}

function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Auto-Pack geometry engine', () => {
  it('computes proportional height from width and vice-versa when aspect ratio is locked', () => {
    const byWidth = resolveAutoPackTargetDimensions({
      sourceWidthMm: 150,
      sourceHeightMm: 200,
      driver: 'width',
      targetWidthMm: 30,
      lockAspect: true,
    });
    expect(byWidth).toEqual({ widthMm: 30, heightMm: 40 });

    const byHeight = resolveAutoPackTargetDimensions({
      sourceWidthMm: 150,
      sourceHeightMm: 200,
      driver: 'height',
      targetHeightMm: 60,
      lockAspect: true,
    });
    expect(byHeight).toEqual({ widthMm: 45, heightMm: 60 });

    const unlocked = resolveAutoPackTargetDimensions({
      sourceWidthMm: 150,
      sourceHeightMm: 200,
      driver: 'width',
      targetWidthMm: 50,
      targetHeightMm: 90,
      lockAspect: false,
    });
    expect(unlocked).toEqual({ widthMm: 50, heightMm: 90 });
  });

  it('accounts for crop and 90-degree rotation in display dimensions', () => {
    const page = makePage({
      widthMm: 100,
      heightMm: 200,
      rotation: 90,
      overrides: { cropBoxMm: { top: 0, right: 0, bottom: 50, left: 0 } },
    });
    const dims = getPageDisplayDimensionsMm(page);
    // Cropped unrotated: 100 x 150 -> rotated 90°: 150 x 100
    expect(dims.widthMm).toBe(150);
    expect(dims.heightMm).toBe(100);
    expect(dims.aspectRatio).toBeCloseTo(1.5, 4);
  });

  it('packs exact uniform passport photo count when rotation is locked and upgrades to 38 when auto-rotate optimizes mixed strips', () => {
    const uniformPlan = computeAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      itemWidthMm: 30,
      itemHeightMm: 40,
      horizontalGapMm: 4,
      verticalGapMm: 4,
      allowRotateForMax: false,
      centerOnSheet: true,
    });
    expect(uniformPlan.fits).toBe(true);
    expect(uniformPlan.cols).toBe(6);
    expect(uniformPlan.rows).toBe(6);
    expect(uniformPlan.totalPerSheet).toBe(36);
    expect(uniformPlan.rotated90).toBe(false);
    expect(uniformPlan.cellWidthMm).toBe(30);
    expect(uniformPlan.cellHeightMm).toBe(40);
    expect(uniformPlan.marginsMm).toEqual({ top: 18.5, right: 5, bottom: 18.5, left: 5 });

    const optimalPlan = computeAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      itemWidthMm: 30,
      itemHeightMm: 40,
      horizontalGapMm: 4,
      verticalGapMm: 4,
      allowRotateForMax: true,
      centerOnSheet: true,
    });
    expect(optimalPlan.fits).toBe(true);
    expect(optimalPlan.totalPerSheet).toBe(38);
    expect(optimalPlan.isHybrid).toBe(true);
  });

  it('rotates 90 degrees automatically when rotation fits more copies on the sheet', () => {
    // Pure uniform 90° win: 130x190mm on A4 (200x287 printable) -> 1x1=1 unrotated, 1x2=2 rotated 90°
    const uniformRotateInput = {
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      itemWidthMm: 130,
      itemHeightMm: 190,
      horizontalGapMm: 3,
      verticalGapMm: 3,
      centerOnSheet: true,
    };
    const withoutRotate = computeAutoPackPlan({ ...uniformRotateInput, allowRotateForMax: false });
    expect(withoutRotate.rotated90).toBe(false);
    expect(withoutRotate.totalPerSheet).toBe(1);

    const withRotate = computeAutoPackPlan({ ...uniformRotateInput, allowRotateForMax: true });
    expect(withRotate.rotated90).toBe(true);
    expect(withRotate.isHybrid).toBe(false);
    expect(withRotate.cols).toBe(1);
    expect(withRotate.rows).toBe(2);
    expect(withRotate.totalPerSheet).toBe(2);
    expect(withRotate.cellWidthMm).toBe(190);
    expect(withRotate.cellHeightMm).toBe(130);

    // Optimal mixed rotation packs 11 copies of 50x85mm instead of 9 or 10
    const mixedPlan = computeAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      itemWidthMm: 50,
      itemHeightMm: 85,
      horizontalGapMm: 3,
      verticalGapMm: 3,
      allowRotateForMax: true,
      centerOnSheet: true,
    });
    expect(mixedPlan.totalPerSheet).toBe(11);
    expect(mixedPlan.isHybrid).toBe(true);
  });

  it('supports dense packing beyond 10x10 (up to 50x50)', () => {
    const plan = computeAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      itemWidthMm: 12,
      itemHeightMm: 12,
      horizontalGapMm: 2,
      verticalGapMm: 2,
      allowRotateForMax: true,
      centerOnSheet: true,
    });
    expect(plan.fits).toBe(true);
    expect(plan.cols).toBe(14);
    expect(plan.rows).toBe(20);
    expect(plan.totalPerSheet).toBe(280);
  });

  it('reports fits=false when item exceeds printable area', () => {
    const plan = computeAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
      itemWidthMm: 205,
      itemHeightMm: 100,
      horizontalGapMm: 2,
      verticalGapMm: 2,
      allowRotateForMax: false,
      centerOnSheet: true,
    });
    expect(plan.fits).toBe(false);
    expect(plan.totalPerSheet).toBe(0);
  });

  it('finds hybrid mixed-orientation layouts that pack strictly more items than any uniform grid', () => {
    // Business card 85x55mm on A4 (210x297) with 5mm margin & 2mm gap:
    // Pure 0° fits 2x5=10, Pure 90° fits 3x3=9, Hybrid (1x5 unrotated + 2x3 rotated 90°) fits 11.
    const cardsPlan = computeAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      itemWidthMm: 85,
      itemHeightMm: 55,
      horizontalGapMm: 2,
      verticalGapMm: 2,
      allowRotateForMax: true,
      centerOnSheet: true,
    });
    expect(cardsPlan.fits).toBe(true);
    expect(cardsPlan.isHybrid).toBe(true);
    expect(cardsPlan.totalPerSheet).toBe(11);
    expect(cardsPlan.slots).toHaveLength(11);

    // 120x70mm on A4 with 5mm margin & 2mm gap:
    // Pure 0° fits 1x4=4, Pure 90° fits 2x2=4, Hybrid fits 6.
    const flyerPlan = computeAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      itemWidthMm: 120,
      itemHeightMm: 70,
      horizontalGapMm: 2,
      verticalGapMm: 2,
      allowRotateForMax: true,
      centerOnSheet: true,
    });
    expect(flyerPlan.fits).toBe(true);
    expect(flyerPlan.isHybrid).toBe(true);
    expect(flyerPlan.totalPerSheet).toBe(6);
    expect(flyerPlan.slots).toHaveLength(6);

    // When allowMixedOrientation is false while allowRotateForMax is true, enforce a normal regular grid (no mixed 0°+90°)
    const regularCardsGrid = computeAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      itemWidthMm: 85,
      itemHeightMm: 55,
      horizontalGapMm: 2,
      verticalGapMm: 2,
      allowRotateForMax: true,
      allowMixedOrientation: false,
      centerOnSheet: true,
    });
    expect(regularCardsGrid.fits).toBe(true);
    expect(regularCardsGrid.isHybrid).toBe(false);
    expect(regularCardsGrid.cols).toBe(2);
    expect(regularCardsGrid.rows).toBe(5);
    expect(regularCardsGrid.totalPerSheet).toBe(10);
    expect(regularCardsGrid.slots).toBeUndefined();

    // Regular grid still allows rotating ALL items uniformly 90° when that fits more than 0° (e.g. 130x190mm => 1x2=2)
    const regularUniformRotated = computeAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      itemWidthMm: 130,
      itemHeightMm: 190,
      horizontalGapMm: 3,
      verticalGapMm: 3,
      allowRotateForMax: true,
      allowMixedOrientation: false,
      centerOnSheet: true,
    });
    expect(regularUniformRotated.fits).toBe(true);
    expect(regularUniformRotated.isHybrid).toBe(false);
    expect(regularUniformRotated.rotated90).toBe(true);
    expect(regularUniformRotated.cols).toBe(1);
    expect(regularUniformRotated.rows).toBe(2);
    expect(regularUniformRotated.totalPerSheet).toBe(2);
  });
});

describe('Auto-Pack store integration & imposition output', () => {
  beforeEach(() => {
    useAppStore.setState({
      pages: [
        makePage({ id: 'p1', documentName: 'portrait.jpg', widthMm: 300, heightMm: 400, selectedForPrint: true, isHighlighted: true }),
        makePage({ id: 'p2', documentName: 'other.jpg', widthMm: 210, heightMm: 297, selectedForPrint: true, isHighlighted: false }),
      ],
      activePageId: 'p1',
      layout: { ...DEFAULT_LAYOUT, paperSize: 'A4', orientation: 'portrait', duplexMode: 'none', rows: 1, cols: 1 },
      settings: { ...DEFAULT_SETTINGS, language: 'en', unit: 'mm' },
      printerMargins: { status: 'unavailable', reason: 'test' },
    });
  });

  it('packs selected image with exact cell sizes and exact spacing in computed imposition sheets, and supports Undo', () => {
    const plan = useAppStore.getState().autoPackPageOnSheet({
      pageId: 'p1',
      widthMm: 30,
      heightMm: 40,
      lockAspect: true,
      horizontalGapMm: 4,
      verticalGapMm: 6,
      outerMarginMm: 5,
      allowRotateForMax: false,
      centerOnSheet: true,
      onlySelectedPage: true,
    });

    expect(plan?.fits).toBe(true);
    expect(plan?.totalPerSheet).toBe(36);

    const state = useAppStore.getState();
    expect(state.pages[0].selectedForPrint).toBe(true);
    expect(state.pages[1].selectedForPrint).toBe(false);
    expect(state.layout.placementMode).toBe('step-and-repeat');
    expect(state.layout.cols).toBe(6);
    expect(state.layout.rows).toBe(6);

    const sheets = computeImpositionSheets(state.pages, state.layout);
    expect(sheets).toHaveLength(1);
    expect(sheets[0].cells).toHaveLength(36);

    const c0 = sheets[0].cells.find((c) => c.row === 0 && c.col === 0)!;
    const c1 = sheets[0].cells.find((c) => c.row === 0 && c.col === 1)!;
    const r1c0 = sheets[0].cells.find((c) => c.row === 1 && c.col === 0)!;
    expect(c0.contentWidthMm).toBeCloseTo(30, 1);
    expect(c0.contentHeightMm).toBeCloseTo(40, 1);
    expect(c1.contentXMm - (c0.contentXMm + c0.contentWidthMm)).toBeCloseTo(4, 1);
    expect(r1c0.contentYMm - (c0.contentYMm + c0.contentHeightMm)).toBeCloseTo(6, 1);

    useAppStore.getState().undo();
    const restored = useAppStore.getState();
    expect(restored.layout.rows).toBe(1);
    expect(restored.layout.cols).toBe(1);
    expect(restored.pages[1].selectedForPrint).toBe(true);
  });

  it('handles dense packs > 10x10 in computeImpositionSheets after store action', () => {
    const plan = useAppStore.getState().autoPackPageOnSheet({
      pageId: 'p1',
      widthMm: 15,
      heightMm: 20,
      lockAspect: true,
      horizontalGapMm: 2,
      verticalGapMm: 2,
      outerMarginMm: 5,
      allowRotateForMax: false,
      centerOnSheet: true,
      onlySelectedPage: true,
    });
    expect(plan?.cols).toBe(11);
    expect(plan?.rows).toBe(13);
    expect(plan?.totalPerSheet).toBe(143);

    const state = useAppStore.getState();
    const sheets = computeImpositionSheets(state.pages, state.layout);
    expect(sheets[0].cells).toHaveLength(143);
    expect(sheets[0].cells[0].contentWidthMm).toBeCloseTo(15, 1);
    expect(sheets[0].cells[0].contentHeightMm).toBeCloseTo(20, 1);
  });

  it('places hybrid mixed-orientation slots cleanly in computeImpositionSheets without overlap', () => {
    useAppStore.setState((s) => ({
      pages: [makePage({ id: 'card', widthMm: 85, heightMm: 55, selectedForPrint: true, isHighlighted: true })],
      activePageId: 'card',
      layout: { ...s.layout, paperSize: 'A4', orientation: 'portrait' },
    }));

    const plan = useAppStore.getState().autoPackPageOnSheet({
      pageId: 'card',
      widthMm: 85,
      heightMm: 55,
      lockAspect: true,
      horizontalGapMm: 2,
      verticalGapMm: 2,
      outerMarginMm: 5,
      allowRotateForMax: true,
      centerOnSheet: true,
      onlySelectedPage: true,
    });

    expect(plan?.totalPerSheet).toBe(11);
    const state = useAppStore.getState();
    const sheets = computeImpositionSheets(state.pages, state.layout);
    expect(sheets).toHaveLength(1);
    expect(sheets[0].cells).toHaveLength(11);

    const cells = sheets[0].cells;
    for (let i = 0; i < cells.length; i++) {
      const a = cells[i];
      expect(a.cellXMm).toBeGreaterThanOrEqual(4.99);
      expect(a.cellYMm).toBeGreaterThanOrEqual(4.99);
      expect(a.cellXMm + a.cellWidthMm).toBeLessThanOrEqual(205.01);
      expect(a.cellYMm + a.cellHeightMm).toBeLessThanOrEqual(292.01);
      for (let j = i + 1; j < cells.length; j++) {
        const b = cells[j];
        const overlapsX = a.cellXMm < b.cellXMm + b.cellWidthMm - 0.01 && a.cellXMm + a.cellWidthMm > b.cellXMm + 0.01;
        const overlapsY = a.cellYMm < b.cellYMm + b.cellHeightMm - 0.01 && a.cellYMm + a.cellHeightMm > b.cellYMm + 0.01;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }
  });

  it('does not double-rotate a page when Auto-Pack is re-applied after tweaking margins/gaps', () => {
    const first = useAppStore.getState().autoPackPageOnSheet({
      pageId: 'p1',
      widthMm: 130,
      heightMm: 190,
      lockAspect: false,
      horizontalGapMm: 3,
      verticalGapMm: 3,
      outerMarginMm: 5,
      allowRotateForMax: true,
      centerOnSheet: true,
      onlySelectedPage: true,
    });
    expect(first?.rotated90).toBe(true);
    expect(useAppStore.getState().pages[0].rotation).toBe(90);

    // Second apply (e.g. changing outer margin from 5 to 6) must remain at 90°, not 180°
    const second = useAppStore.getState().autoPackPageOnSheet({
      pageId: 'p1',
      widthMm: 130,
      heightMm: 190,
      lockAspect: false,
      horizontalGapMm: 3,
      verticalGapMm: 3,
      outerMarginMm: 6,
      allowRotateForMax: true,
      centerOnSheet: true,
      onlySelectedPage: true,
    });
    expect(second?.rotated90).toBe(true);
    expect(useAppStore.getState().pages[0].rotation).toBe(90);

    // Applying an unrotated 0° uniform plan restores base rotation cleanly
    const third = useAppStore.getState().autoPackPageOnSheet({
      pageId: 'p1',
      widthMm: 30,
      heightMm: 40,
      lockAspect: true,
      horizontalGapMm: 4,
      verticalGapMm: 4,
      outerMarginMm: 5,
      allowRotateForMax: true,
      centerOnSheet: true,
      onlySelectedPage: true,
    });
    expect(third?.rotated90).toBe(false);
    expect(useAppStore.getState().pages[0].rotation).toBe(0);
  });
});

describe('AutoPackPanel UI integration', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    useAppStore.setState({
      activeRibbonTab: 'layout',
      ribbonCollapsed: false,
      pages: [makePage({ id: 'p1', widthMm: 300, heightMm: 400, selectedForPrint: true, isHighlighted: true })],
      activePageId: 'p1',
      layout: { ...DEFAULT_LAYOUT, paperSize: 'A4', orientation: 'portrait', duplexMode: 'none', rows: 1, cols: 1 },
      settings: { ...DEFAULT_SETTINGS, language: 'en', unit: 'mm' },
      printerMargins: { status: 'unavailable', reason: 'test' },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        React.createElement(Ribbon, {
          onOpenWatermarkPanel: () => {},
          onOpenBookletPanel: () => {},
        })
      )
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('updates proportional length on width entry, previews max count, and applies layout on click', () => {
    const widthInput = container.querySelector<HTMLInputElement>('[data-auto-pack-width]')!;
    const heightInput = container.querySelector<HTMLInputElement>('[data-auto-pack-height]')!;
    const gapHInput = container.querySelector<HTMLInputElement>('[data-auto-pack-gap-h]')!;
    const gapVInput = container.querySelector<HTMLInputElement>('[data-auto-pack-gap-v]')!;
    const marginInput = container.querySelector<HTMLInputElement>('[data-auto-pack-margin]')!;
    const badge = container.querySelector<HTMLElement>('[data-auto-pack-preview-badge]')!;
    const applyBtn = container.querySelector<HTMLButtonElement>('[data-auto-pack-apply]')!;

    setInput(marginInput, '5');
    setInput(gapHInput, '4');
    expect(gapVInput.value).toBe('4');

    setInput(widthInput, '30');
    expect(heightInput.value).toBe('40');
    expect(badge.textContent).toContain('38/sheet');

    // Toggle Auto-rotate 90° off -> uniform 6×6 = 36/sheet
    const autoRotateCheckbox = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    ).find((el) => el.parentElement?.textContent?.includes('Auto-rotate 90'))!;
    act(() => {
      autoRotateCheckbox.click();
    });
    expect(badge.textContent).toContain('6×6 = 36/sheet');

    act(() => {
      applyBtn.click();
    });

    const state = useAppStore.getState();
    expect(state.layout.rows).toBe(6);
    expect(state.layout.cols).toBe(6);
    expect(state.layout.horizontalGutterMm).toBe(4);
    expect(state.layout.verticalGutterMm).toBe(4);
  });

  it('supports width-only or length-only entry with cleared blank dimension, cleared zero spacing, and hybrid preview', () => {
    const widthInput = container.querySelector<HTMLInputElement>('[data-auto-pack-width]')!;
    const heightInput = container.querySelector<HTMLInputElement>('[data-auto-pack-height]')!;
    const lockBtn = container.querySelector<HTMLButtonElement>('[data-auto-pack-lock-aspect]')!;
    const gapHInput = container.querySelector<HTMLInputElement>('[data-auto-pack-gap-h]')!;
    const gapVInput = container.querySelector<HTMLInputElement>('[data-auto-pack-gap-v]')!;
    const marginInput = container.querySelector<HTMLInputElement>('[data-auto-pack-margin]')!;
    const badge = container.querySelector<HTMLElement>('[data-auto-pack-preview-badge]')!;
    const applyBtn = container.querySelector<HTMLButtonElement>('[data-auto-pack-apply]')!;

    setInput(marginInput, '5');
    setInput(gapHInput, '');
    expect(gapVInput.value).toBe('');

    // Width-only entry even when aspect lock is toggled off (clear height completely)
    act(() => {
      lockBtn.click(); // unlock
    });
    setInput(heightInput, '');
    setInput(widthInput, '30');
    // Un-entered height automatically computes proportionally as 40mm from 300x400 source -> 46/sheet optimal mixed (vs 42 uniform)
    expect(badge.textContent).toContain('46/sheet (Mixed 0°+90°)');

    // Length-only entry (clear width, type 40 in height) -> still computes proportional 30mm width => 46/sheet
    setInput(widthInput, '');
    setInput(heightInput, '40');
    expect(badge.textContent).toContain('46/sheet (Mixed 0°+90°)');

    // Custom width + height yielding optimal hybrid 11/sheet
    setInput(gapHInput, '2');
    setInput(widthInput, '85');
    setInput(heightInput, '55');
    expect(badge.textContent).toContain('11/sheet');

    act(() => {
      applyBtn.click();
    });

    const state = useAppStore.getState();
    const sheets = computeImpositionSheets(state.pages, state.layout);
    expect(sheets[0].cells).toHaveLength(11);
  });

  it('spreads pieces to maximum mutual distance and enables cut lines when requested in UI', () => {
    const plan = computeAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      itemWidthMm: 50,
      itemHeightMm: 80,
      horizontalGapMm: 2,
      verticalGapMm: 2,
      allowRotateForMax: false,
      centerOnSheet: true,
      maximizeSpacing: true,
    });
    expect(plan.fits).toBe(true);
    // 200mm width -> 3 cols * 50mm = 150mm, 50mm slack across 2 gaps = 25mm equal gutter, pinned to 5mm margin
    expect(plan.cols).toBe(3);
    expect(plan.rows).toBe(3);
    expect(plan.horizontalGutterMm).toBe(25);
    expect(plan.verticalGutterMm).toBe(23.5);
    expect(plan.marginsMm).toEqual({ top: 5, right: 5, bottom: 5, left: 5 });

    // Hybrid mixed packing also expands gaps across printable area
    const hybridSpread = computeAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      itemWidthMm: 85,
      itemHeightMm: 55,
      horizontalGapMm: 2,
      verticalGapMm: 2,
      allowRotateForMax: true,
      centerOnSheet: true,
      maximizeSpacing: true,
    });
    expect(hybridSpread.isHybrid).toBe(true);
    expect(hybridSpread.totalPerSheet).toBe(11);
    const maxRight = Math.max(...hybridSpread.slots!.map((s) => s.xMm + s.widthMm));
    const maxBottom = Math.max(...hybridSpread.slots!.map((s) => s.yMm + s.heightMm));
    expect(maxRight).toBeCloseTo(200, 1);
    expect(maxBottom).toBeCloseTo(287, 1);

    // UI checkboxes wire maximizeSpacing + addCutLines into apply
    const widthInput = container.querySelector<HTMLInputElement>('[data-auto-pack-width]')!;
    const heightInput = container.querySelector<HTMLInputElement>('[data-auto-pack-height]')!;
    const lockBtn = container.querySelector<HTMLButtonElement>('[data-auto-pack-lock-aspect]')!;
    const maxSpaceCb = container.querySelector<HTMLInputElement>('[data-auto-pack-max-spacing]')!;
    const cutLinesCb = container.querySelector<HTMLInputElement>('[data-auto-pack-cut-lines]')!;
    const applyBtn = container.querySelector<HTMLButtonElement>('[data-auto-pack-apply]')!;

    act(() => lockBtn.click());
    setInput(widthInput, '50');
    setInput(heightInput, '80');
    act(() => {
      if (!maxSpaceCb.checked) maxSpaceCb.click();
      if (!cutLinesCb.checked) cutLinesCb.click();
    });
    act(() => applyBtn.click());

    const after = useAppStore.getState();
    expect(after.layout.showCropMarks).toBe(true);
    expect(after.layout.horizontalGutterMm).toBeGreaterThan(20);
  });

  it('toggles between mixed vertical+horizontal max-count mode and normal regular grid via UI option', () => {
    const widthInput = container.querySelector<HTMLInputElement>('[data-auto-pack-width]')!;
    const heightInput = container.querySelector<HTMLInputElement>('[data-auto-pack-height]')!;
    const lockBtn = container.querySelector<HTMLButtonElement>('[data-auto-pack-lock-aspect]')!;
    const gapHInput = container.querySelector<HTMLInputElement>('[data-auto-pack-gap-h]')!;
    const marginInput = container.querySelector<HTMLInputElement>('[data-auto-pack-margin]')!;
    const badge = container.querySelector<HTMLElement>('[data-auto-pack-preview-badge]')!;
    const mixedCheckbox = container.querySelector<HTMLInputElement>('[data-auto-pack-mixed-orientation]')!;
    const applyBtn = container.querySelector<HTMLButtonElement>('[data-auto-pack-apply]')!;

    expect(mixedCheckbox).not.toBeNull();
    expect(mixedCheckbox.checked).toBe(true);

    act(() => lockBtn.click());
    setInput(marginInput, '5');
    setInput(gapHInput, '2');
    setInput(widthInput, '85');
    setInput(heightInput, '55');
    expect(badge.textContent).toContain('11/sheet (Mixed 0°+90°)');

    // Turn off mixed vertical+horizontal max-count -> normal 2x5 regular grid = 10/sheet
    act(() => mixedCheckbox.click());
    expect(mixedCheckbox.checked).toBe(false);
    expect(badge.textContent).toContain('2×5 = 10/sheet');

    act(() => applyBtn.click());
    const state = useAppStore.getState();
    expect(state.layout.rows).toBe(5);
    expect(state.layout.cols).toBe(2);
    expect(state.layout.customCells).toBeUndefined();
  });
});

describe('Multi-image Auto-Pack (mixed own sizes & uniform multi)', () => {
  it('packs heterogeneous images into minimum sheets with no overlap, respecting gaps and oversized scaling', () => {
    const plan = computeMultiImageAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      horizontalGapMm: 4,
      verticalGapMm: 4,
      allowRotateForMax: true,
      centerOnSheet: false,
      items: [
        { id: 'img-a', widthMm: 90, heightMm: 120 },
        { id: 'img-b', widthMm: 90, heightMm: 120 },
        { id: 'img-c', widthMm: 180, heightMm: 80 },
        { id: 'img-d', widthMm: 60, heightMm: 60 },
        // Oversized 400x200 image must scale proportionally to fit printable 200x287
        { id: 'img-huge', widthMm: 400, heightMm: 200 },
      ],
    });

    expect(plan.fits).toBe(true);
    expect(plan.totalItems).toBe(5);
    expect(plan.slots).toHaveLength(5);
    // First 4 images easily fit together on sheet 0 (approx height 120 + 4 + 80 = 204 <= 287), huge scales onto next sheet
    expect(plan.totalSheets).toBeLessThanOrEqual(2);

    const hugeSlot = plan.slots.find((s) => s.pageId === 'img-huge')!;
    expect(hugeSlot).toBeDefined();
    expect(hugeSlot.widthMm).toBeLessThanOrEqual(200.01);
    expect(hugeSlot.heightMm).toBeLessThanOrEqual(287.01);
    // Smaller images preserve exact original size (not shrunken alongside oversized photo)
    const smallD = plan.slots.find((s) => s.pageId === 'img-d')!;
    expect(smallD.widthMm).toBeCloseTo(60, 1);
    expect(smallD.heightMm).toBeCloseTo(60, 1);

    // Zero overlap on every sheet within printable bounds (slots are relative to marginsMm left/top)
    for (let sheetIdx = 0; sheetIdx < plan.totalSheets; sheetIdx++) {
      const sheetSlots = plan.slots.filter((s) => (s.sheetIndex ?? 0) === sheetIdx);
      for (let i = 0; i < sheetSlots.length; i++) {
        const a = sheetSlots[i];
        expect(a.xMm).toBeGreaterThanOrEqual(0);
        expect(a.yMm).toBeGreaterThanOrEqual(0);
        expect(a.xMm + a.widthMm).toBeLessThanOrEqual(200.01);
        expect(a.yMm + a.heightMm).toBeLessThanOrEqual(287.01);
        for (let j = i + 1; j < sheetSlots.length; j++) {
          const b = sheetSlots[j];
          const ox = a.xMm < b.xMm + b.widthMm - 0.01 && a.xMm + a.widthMm > b.xMm + 0.01;
          const oy = a.yMm < b.yMm + b.heightMm - 0.01 && a.yMm + a.heightMm > b.yMm + 0.01;
          expect(ox && oy).toBe(false);
        }
      }
    }
  });

  it('auto-rotates wide images 90° when needed to pack onto fewer sheets', () => {
    // Two 140x90 images on A4 (200x287): unrotated only 1 per row (140+140>200) -> 2 rows (180 height).
    // Plus another 140x90: 3*90 + 2*4 = 278 <= 287 fits 3 vertically, whereas 4 items:
    // Rotated 90° => 90x140 fits 2 side-by-side (90+4+90=184<=200) and 2 rows (140+4+140=284<=287) => 4 on 1 sheet!
    const items = [
      { id: 'r1', widthMm: 140, heightMm: 90 },
      { id: 'r2', widthMm: 140, heightMm: 90 },
      { id: 'r3', widthMm: 140, heightMm: 90 },
      { id: 'r4', widthMm: 140, heightMm: 90 },
    ];

    const noRotate = computeMultiImageAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      horizontalGapMm: 4,
      verticalGapMm: 4,
      allowRotateForMax: false,
      centerOnSheet: false,
      items,
    });
    expect(noRotate.totalSheets).toBe(2);

    const withRotate = computeMultiImageAutoPackPlan({
      sheetWidthMm: 210,
      sheetHeightMm: 297,
      baseMarginsMm: { top: 5, right: 5, bottom: 5, left: 5 },
      horizontalGapMm: 4,
      verticalGapMm: 4,
      allowRotateForMax: true,
      centerOnSheet: false,
      items,
    });
    expect(withRotate.totalSheets).toBe(1);
    expect(withRotate.rotatedCount).toBe(4);
  });

  it('computes imposition sheets and supports store autoPackPageOnSheet (multi-mixed & multi-uniform) + Undo + UI flow', () => {
    const pA = makePage({ id: 'pa', documentName: 'a.jpg', widthMm: 80, heightMm: 100, selectedForPrint: true, isHighlighted: true });
    const pB = makePage({ id: 'pb', documentName: 'b.jpg', widthMm: 100, heightMm: 60, selectedForPrint: true, isHighlighted: false });
    const pC = makePage({ id: 'pc', documentName: 'c.jpg', widthMm: 190, heightMm: 150, selectedForPrint: false, isHighlighted: false });

    useAppStore.setState({
      activeRibbonTab: 'layout',
      ribbonCollapsed: false,
      pages: [pA, pB, pC],
      activePageId: 'pa',
      layout: { ...DEFAULT_LAYOUT, paperSize: 'A4', orientation: 'portrait', duplexMode: 'none', rows: 1, cols: 1, customCells: undefined },
      settings: { ...DEFAULT_SETTINGS, language: 'en', unit: 'mm' },
      printerMargins: { status: 'unavailable', reason: 'test' },
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() =>
        root.render(
          React.createElement(Ribbon, {
            onOpenWatermarkPanel: () => {},
            onOpenBookletPanel: () => {},
          })
        )
      );

      const modeMixedBtn = container.querySelector<HTMLButtonElement>('[data-auto-pack-mode="multi-mixed"]')!;
      expect(modeMixedBtn).not.toBeNull();
      act(() => modeMixedBtn.click());

      expect(container.querySelector('[data-auto-pack-multi-info]')).not.toBeNull();
      expect(container.querySelector('[data-auto-pack-width]')).toBeNull();
      const badge = container.querySelector<HTMLElement>('[data-auto-pack-preview-badge]')!;
      expect(badge.textContent).toContain('3 images');

      const applyBtn = container.querySelector<HTMLButtonElement>('[data-auto-pack-apply]')!;
      act(() => applyBtn.click());

      const afterMixed = useAppStore.getState();
      expect(afterMixed.layout.placementMode).toBe('sequential');
      expect(afterMixed.layout.uniqueScale).toBe(false);
      expect(afterMixed.layout.customCells?.length).toBe(3);
      expect(afterMixed.pages.every((p) => p.selectedForPrint)).toBe(true);

      const sheets = computeImpositionSheets(afterMixed.pages, afterMixed.layout);
      expect(sheets.length).toBeGreaterThanOrEqual(1);
      const placedIds = sheets.flatMap((s) => s.cells.map((c) => c.page?.id));
      expect(placedIds).toEqual(expect.arrayContaining(['pa', 'pb', 'pc']));

      // Undo restores pre-pack state
      act(() => useAppStore.getState().undo());
      const undone = useAppStore.getState();
      expect(undone.layout.customCells).toBeUndefined();
      expect(undone.pages.find((p) => p.id === 'pc')?.selectedForPrint).toBe(false);

      // Direct store multi-uniform call packs all target images sequentially into uniform slots
      const uniformMulti = useAppStore.getState().autoPackPageOnSheet({
        mode: 'multi-uniform',
        pageId: 'pa',
        targetPageIds: ['pa', 'pb', 'pc'],
        widthMm: 85,
        heightMm: 55,
        lockAspect: false,
        horizontalGapMm: 4,
        verticalGapMm: 4,
        outerMarginMm: 5,
        allowRotateForMax: true,
        centerOnSheet: true,
      });
      expect(uniformMulti?.fits).toBe(true);
      const afterUniform = useAppStore.getState();
      expect(afterUniform.layout.placementMode).toBe('sequential');
      const uniformSheets = computeImpositionSheets(afterUniform.pages, afterUniform.layout);
      expect(uniformSheets).toHaveLength(1);
      expect(uniformSheets[0].cells.filter((c) => c.page).map((c) => c.page?.id)).toEqual([
        'pa',
        'pb',
        'pc',
      ]);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});
