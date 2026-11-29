// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PageItem, SourceDocument } from '@shared/models';
import { Ribbon } from '../components/Ribbon';
import { DEFAULT_EFFECTS, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';
import { DEFAULT_SHADOW_BALANCE } from './shadowRemoval';

describe('Shadow & lighting balance UI controls', () => {
  let host: HTMLDivElement;
  let root: Root;

  const sampleDoc: SourceDocument = {
    id: 'doc-1',
    name: 'mobile-photo.jpg',
    filePath: 'mobile-photo.jpg',
    fileSize: 120,
    fileType: 'image',
    mimeType: 'image/png',
    pageCount: 1,
    createdAt: '',
  };

  const samplePage: PageItem = {
    id: 'page-1',
    documentId: 'doc-1',
    documentName: 'mobile-photo.jpg',
    sourcePageNumber: 1,
    widthMm: 210,
    heightMm: 297,
    rotation: 0,
    selectedForPrint: true,
    isHighlighted: true,
    isBlankPage: false,
    colorProfile: 'color',
    inkCoveragePercent: 22,
  };

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, language: 'fa' },
      documents: [sampleDoc],
      pages: [samplePage],
      activePageId: 'page-1',
      activeRibbonTab: 'effects',
      ribbonCollapsed: false,
      effects: { ...DEFAULT_EFFECTS, shadowBalance: { ...DEFAULT_SHADOW_BALANCE } },
      toasts: [],
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it('toggles shadow balance, renders editable sliders, supports per-page editing, and resets cleanly', async () => {
    await act(async () => {
      root.render(
        React.createElement(Ribbon, {
          panelMode: true,
          onOpenWatermarkPanel: () => undefined,
          onOpenBookletPanel: () => undefined,
        })
      );
    });

    const toggle = host.querySelector<HTMLButtonElement>('[data-shadow-balance-toggle]');
    expect(toggle).toBeTruthy();
    expect(host.querySelector('[data-shadow-slider="strength"]')).toBeNull();

    // Turning on triggers automatic shadow & illumination balancing and reveals sliders
    await act(async () => {
      toggle!.click();
    });

    expect(useAppStore.getState().effects.shadowBalance?.enabled).toBe(true);
    const strengthSlider = host.querySelector<HTMLInputElement>('[data-shadow-slider="strength"]');
    const whiteSlider = host.querySelector<HTMLInputElement>('[data-shadow-slider="whitePoint"]');
    const radiusSlider = host.querySelector<HTMLInputElement>('[data-shadow-slider="radius"]');
    const claritySlider = host.querySelector<HTMLInputElement>('[data-shadow-slider="textClarity"]');

    expect(strengthSlider).toBeTruthy();
    expect(whiteSlider).toBeTruthy();
    expect(radiusSlider).toBeTruthy();
    expect(claritySlider).toBeTruthy();

    // Edit global strength & whitePoint via UI
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(strengthSlider, '62');
      strengthSlider!.dispatchEvent(new Event('input', { bubbles: true }));
      strengthSlider!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(useAppStore.getState().effects.shadowBalance?.strength).toBe(62);
    expect(useAppStore.getState().effects.shadowBalance?.auto).toBe(false);

    // Enable per-page customization for page-1
    const perPageBtn = host.querySelector<HTMLButtonElement>('[data-shadow-per-page-toggle]');
    expect(perPageBtn).toBeTruthy();
    await act(async () => {
      perPageBtn!.click();
    });
    expect(useAppStore.getState().pages[0].overrides?.shadowBalance?.strength).toBe(62);

    // Slider edit now updates only page-1 override, leaving global strength untouched
    await act(async () => {
      const slider = host.querySelector<HTMLInputElement>('[data-shadow-slider="strength"]')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(slider, '88');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(useAppStore.getState().pages[0].overrides?.shadowBalance?.strength).toBe(88);
    expect(useAppStore.getState().effects.shadowBalance?.strength).toBe(62);

    // Reset clears per-page override back to global
    const resetBtn = host.querySelector<HTMLButtonElement>('[data-shadow-reset]')!;
    await act(async () => {
      resetBtn.click();
    });
    expect(useAppStore.getState().pages[0].overrides?.shadowBalance).toBeUndefined();
  });
});
