// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PageItem,
  PageOverlayNumbering,
  PageOverlayShape,
  PageOverlayText,
} from '@shared/models';
import { computeImpositionSheets } from './layoutEngine';
import { computeCellTransformForBox } from './pageGeometry';
import { PreviewWorkspace } from '../components/PreviewWorkspace';
import { ToolPanel } from '../components/ToolPanel';
import { TextControlPanel } from '../components/TextControlPanel';
import { NumberingControlPanel } from '../components/NumberingControlPanel';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';

const makePage = (id = 'p1', widthMm = 100, heightMm = 150): PageItem => ({
  id,
  documentId: 'doc1',
  documentName: 'photo.png',
  sourcePageNumber: 1,
  widthMm,
  heightMm,
  rotation: 0,
  selectedForPrint: true,
  isHighlighted: true,
  isBlankPage: false,
  colorProfile: 'color',
  inkCoveragePercent: 0,
});

const baseLayout = {
  ...DEFAULT_LAYOUT,
  paperSize: 'Custom' as const,
  customWidthMm: 220,
  customHeightMm: 300,
  rows: 1,
  cols: 2,
  duplexMode: 'none' as const,
  marginMode: 'custom' as const,
  marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
  horizontalGutterMm: 10,
  verticalGutterMm: 0,
  autoRotateToFit: false,
  showCellBorders: false,
  rulerGuides: [],
  cellOverrides: {},
};

let root: Root;
let host: HTMLDivElement;

function setInput(selector: string, value: string | number) {
  const el = host.querySelector<HTMLInputElement>(selector)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return el;
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useAppStore.setState({
    pages: [makePage('p1'), makePage('p2')],
    documents: [],
    bookmarks: [],
    overlays: [],
    selectedOverlayId: null,
    selectedOverlayIds: [],
    textEdit: null,
    settings: { ...DEFAULT_SETTINGS, language: 'en', unit: 'mm' },
    layout: { ...baseLayout },
    activePageId: 'p1',
    activeSheetIndex: 0,
    activeOccurrenceKey: null,
    activeInspectorTool: 'image',
    canvasTool: 'move',
    editScope: 'current',
    viewMode: 'single',
    toasts: [],
  } as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('Numeric Size, Position & Rotation Controls across Images, Shapes, Text & Numbering', () => {
  it('computes exact PageTransform for target content box X, Y, Width, Height & Lock Aspect', () => {
    const pages = [makePage('p1', 80, 120)];
    const initialCell = computeImpositionSheets(pages, baseLayout)[0].cells[0];

    const resizedLocked = computeCellTransformForBox(
      initialCell,
      { widthMm: initialCell.contentWidthMm * 0.5 },
      { lockAspect: true, changedAxis: 'width' }
    );
    const updated1 = computeImpositionSheets(
      [{ ...pages[0], overrides: { transform: resizedLocked } }],
      baseLayout
    )[0].cells[0];
    expect(updated1.contentXMm).toBeCloseTo(initialCell.contentXMm, 2);
    expect(updated1.contentYMm).toBeCloseTo(initialCell.contentYMm, 2);
    expect(updated1.contentWidthMm).toBeCloseTo(initialCell.contentWidthMm * 0.5, 2);
    expect(updated1.contentHeightMm).toBeCloseTo(initialCell.contentHeightMm * 0.5, 2);

    const movedAndRotated = computeCellTransformForBox(
      updated1,
      { xMm: 25, yMm: 45, rotationDeg: 18 },
      { lockAspect: false }
    );
    const updated2 = computeImpositionSheets(
      [{ ...pages[0], overrides: { transform: movedAndRotated } }],
      baseLayout
    )[0].cells[0];
    expect(updated2.contentXMm).toBeCloseTo(25, 2);
    expect(updated2.contentYMm).toBeCloseTo(45, 2);
    expect(updated2.contentWidthMm).toBeCloseTo(updated1.contentWidthMm, 2);
    expect(updated2.contentHeightMm).toBeCloseTo(updated1.contentHeightMm, 2);
    expect(updated2.transform?.rotationDeg).toBe(18);
  });

  it('edits imported cell image X, Y, Width, Height, Lock Aspect & Rotation via canvas toolbar and Image inspector panel', () => {
    const firstCell = computeImpositionSheets(useAppStore.getState().pages, useAppStore.getState().layout)[0].cells[0];
    act(() => {
      useAppStore.setState({ activeOccurrenceKey: firstCell.occurrenceKey! } as never);
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(PreviewWorkspace, { onCursorMoveMm: () => {} }),
          React.createElement(ToolPanel)
        )
      );
    });

    expect(host.querySelector('[data-studio-transform-controls]')).toBeTruthy();
    expect(host.querySelector('[data-cell-transform-panel]')).toBeTruthy();

    setInput('[data-studio-pos-x]', '32');
    setInput('[data-studio-pos-y]', '48');
    let after = computeImpositionSheets(useAppStore.getState().pages, useAppStore.getState().layout)[0].cells[0];
    expect(after.contentXMm).toBeCloseTo(32, 1);
    expect(after.contentYMm).toBeCloseTo(48, 1);

    // Unlock aspect in panel and resize width independently
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-panel-lock-aspect]')!.click();
    });
    setInput('[data-panel-size-w]', '55');
    setInput('[data-panel-size-h]', '70');
    setInput('[data-panel-rotation]', '22.5');

    after = computeImpositionSheets(useAppStore.getState().pages, useAppStore.getState().layout)[0].cells[0];
    expect(after.contentWidthMm).toBeCloseTo(55, 1);
    expect(after.contentHeightMm).toBeCloseTo(70, 1);
    expect(after.transform?.rotationDeg).toBeCloseTo(22.5, 1);

    // Verify unit conversion when switching to cm
    act(() => {
      useAppStore.getState().updateSettings({ unit: 'cm' });
    });
    const xInputCm = host.querySelector<HTMLInputElement>('[data-studio-pos-x]')!;
    expect(Number(xInputCm.value)).toBeCloseTo(3.2, 2);
    setInput('[data-studio-pos-x]', '6.5');
    after = computeImpositionSheets(useAppStore.getState().pages, useAppStore.getState().layout)[0].cells[0];
    expect(after.contentXMm).toBeCloseTo(65, 1);
  });

  it('updates selected shape and overlay geometry directly from the Studio canvas toolbar', () => {
    const shape: PageOverlayShape = {
      id: 'sh1',
      kind: 'shape',
      type: 'rectangle',
      target: 'sheet',
      targetScope: 'all',
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 10,
      yPercent: 10,
      widthPercent: 25,
      heightPercent: 20,
      opacity: 1,
      rotation: 0,
      fillColor: 'transparent',
      strokeColor: '#000000',
      strokeWidth: 1,
      strokeStyle: 'solid',
      borderRadius: 0,
      lockAspect: false,
    };
    act(() => {
      useAppStore.setState({ overlays: [shape], selectedOverlayId: 'sh1' } as never);
      root.render(React.createElement(PreviewWorkspace, { onCursorMoveMm: () => {} }));
    });

    setInput('[data-studio-pos-x]', '44');
    setInput('[data-studio-pos-y]', '75');
    setInput('[data-studio-size-w]', '110');
    setInput('[data-studio-size-h]', '60');
    setInput('[data-studio-rotation]', '45');

    const updated = useAppStore.getState().overlays[0] as PageOverlayShape;
    expect((updated.xPercent / 100) * 220).toBeCloseTo(44, 1);
    expect((updated.yPercent / 100) * 300).toBeCloseTo(75, 1);
    expect((updated.widthPercent / 100) * 220).toBeCloseTo(110, 1);
    expect((updated.heightPercent / 100) * 300).toBeCloseTo(60, 1);
    expect(updated.rotation).toBe(45);
  });

  it('allows numeric X, Y, Width, Height, Rotation and smooth negative typing in TextControlPanel & NumberingControlPanel', () => {
    const textOverlay: PageOverlayText = {
      id: 'txt1',
      kind: 'text',
      target: 'sheet',
      targetScope: 'all',
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 10,
      yPercent: 10,
      widthPercent: 40,
      heightPercent: 15,
      opacity: 1,
      rotation: 0,
      text: 'Sample',
      fontSize: 16,
      fontFamily: 'Inter',
      color: '#000000',
      bold: false,
      italic: false,
      underline: false,
      align: 'center',
    };
    const numOverlay: PageOverlayNumbering = {
      id: 'num1',
      kind: 'numbering',
      enabled: true,
      target: 'sheet',
      targetScope: 'all',
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 20,
      yPercent: 20,
      widthPercent: 20,
      heightPercent: 10,
      opacity: 1,
      rotation: 0,
      fontSize: 14,
      fontFamily: 'Inter',
      color: '#000000',
      bold: false,
      italic: false,
      format: 'english',
      template: '{page}',
      startOffset: 1,
      padZeros: 0,
      customScript: '',
    };

    act(() => {
      useAppStore.setState({ overlays: [textOverlay, numOverlay], selectedOverlayId: 'txt1' } as never);
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(TextControlPanel),
          React.createElement(NumberingControlPanel)
        )
      );
    });

    // Simulate focused user typing "-" then "-11" cleanly without jumping
    const textX = host.querySelector<HTMLInputElement>('[data-text-x]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      textX.focus();
    });
    act(() => {
      setter.call(textX, '');
      textX.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(textX.value).toBe('');
    act(() => {
      setter.call(textX, '-11');
      textX.dispatchEvent(new Event('input', { bubbles: true }));
      textX.blur();
    });

    setInput('[data-text-y]', '30');
    setInput('[aria-label="Text box width (mm)"]', '88');
    setInput('[aria-label="Text box height (mm)"]', '24');
    setInput('[data-text-rotation-input]', '90');

    const storedText = useAppStore.getState().overlays[0] as PageOverlayText;
    expect((storedText.xPercent / 100) * 220).toBeCloseTo(-11, 1);
    expect((storedText.yPercent / 100) * 300).toBeCloseTo(30, 1);
    expect((storedText.widthPercent / 100) * 220).toBeCloseTo(88, 1);
    expect((storedText.heightPercent / 100) * 300).toBeCloseTo(24, 1);
    expect(storedText.rotation).toBe(90);

    // Switch selection to Numbering overlay
    act(() => {
      useAppStore.setState({ selectedOverlayId: 'num1' } as never);
    });

    setInput('[data-numbering-x]', '15');
    setInput('[data-numbering-y]', '270');
    setInput('[aria-label="Number box width (mm)"]', '44');
    setInput('[aria-label="Number box height (mm)"]', '18');
    setInput('[data-numbering-rotation-input]', '270');

    const storedNum = useAppStore.getState().overlays[1] as PageOverlayNumbering;
    expect((storedNum.xPercent / 100) * 220).toBeCloseTo(15, 1);
    expect((storedNum.yPercent / 100) * 300).toBeCloseTo(270, 1);
    expect((storedNum.widthPercent / 100) * 220).toBeCloseTo(44, 1);
    expect((storedNum.heightPercent / 100) * 300).toBeCloseTo(18, 1);
    expect(storedNum.rotation).toBe(270);
  });
});
