// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RIBBON_MENU_STORAGE_KEY,
  addRibbonItemToMenu,
  createDefaultRibbonMenuConfig,
  getHiddenRibbonItems,
  loadStoredRibbonMenuConfig,
  moveRibbonCategory,
  moveRibbonItem,
  normalizeRibbonMenuConfig,
  removeRibbonItemFromMenu,
  reorderRibbonItem,
  saveStoredRibbonMenuConfig,
  transferRibbonItemBetweenMenus,
} from './ribbonCustomization';
import { TopToolRibbon } from '../components/TopToolRibbon';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT, DEFAULT_SETTINGS, useAppStore } from '../store/useAppStore';

describe('ribbonCustomization pure engine', () => {
  it('adds, removes, reorders, transfers across menus, and reorders category tabs without duplicates', () => {
    let config = createDefaultRibbonMenuConfig();

    // Add 'watermark' to quick strip
    config = addRibbonItemToMenu(config, 'quick', 'watermark');
    expect(config.menus.quick[config.menus.quick.length - 1]).toBe('watermark');

    // Adding the same item again does not duplicate it in the same menu
    const afterDup = addRibbonItemToMenu(config, 'quick', 'watermark');
    expect(afterDup.menus.quick.filter((id) => id === 'watermark')).toHaveLength(1);

    // Move item within menu
    config = moveRibbonItem(config, 'quick', 'watermark', -1);
    expect(config.menus.quick[config.menus.quick.length - 2]).toBe('watermark');

    // Reorder by explicit indices
    const firstQuick = config.menus.quick[0];
    config = reorderRibbonItem(config, 'quick', 0, 2);
    expect(config.menus.quick[2]).toBe(firstQuick);

    // Remove item from quick & tools -> appears in hidden catalog
    config = removeRibbonItemFromMenu(config, 'quick', 'watermark');
    config = removeRibbonItemFromMenu(config, 'tools', 'watermark');
    expect(getHiddenRibbonItems(config).some((item) => item.id === 'watermark')).toBe(true);

    // Add it back and transfer from view to file
    config = transferRibbonItemBetweenMenus(config, 'view', 'file', 'loupe', 1);
    expect(config.menus.view).not.toContain('loupe');
    expect(config.menus.file[1]).toBe('loupe');

    // Reorder category tabs
    config = moveRibbonCategory(config, 'layout', -1);
    expect(config.categoryOrder).toEqual(['layout', 'file', 'tools', 'view']);
  });

  it('persists custom layouts in localStorage and preserves intentionally empty menus', () => {
    localStorage.removeItem(RIBBON_MENU_STORAGE_KEY);
    let config = createDefaultRibbonMenuConfig();
    for (const id of [...config.menus.quick]) {
      config = removeRibbonItemFromMenu(config, 'quick', id);
    }
    expect(config.menus.quick).toEqual([]);
    saveStoredRibbonMenuConfig(config);

    const restored = loadStoredRibbonMenuConfig();
    expect(restored.menus.quick).toEqual([]);
    expect(restored.menus.file.length).toBeGreaterThan(10);

    // Corrupted JSON falls back cleanly to shipped defaults
    const normalizedInvalid = normalizeRibbonMenuConfig('invalid');
    expect(normalizedInvalid.menus.quick.length).toBeGreaterThan(5);

    // Legacy file menu order migrates PDF export controls into one contiguous group
    const legacyFileOrder = [
      'reset',
      'profiles',
      'add-files',
      'save-as-pdf',
      'view-pdf',
      'pdf',
      'batch',
      'send-to-lithography',
      'pdf-image-handling',
      'pdf-compression',
    ];
    const migrated = normalizeRibbonMenuConfig({ menus: { file: legacyFileOrder } });
    const viewIdx = migrated.menus.file.indexOf('view-pdf');
    expect(migrated.menus.file.slice(viewIdx - 1, viewIdx + 3)).toEqual([
      'save-as-pdf',
      'view-pdf',
      'pdf-image-handling',
      'pdf-compression',
    ]);
  });
});

describe('TopToolRibbon & RibbonCustomizeModal interactive workflow', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    localStorage.removeItem(RIBBON_MENU_STORAGE_KEY);
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    useAppStore.setState({
      pages: [],
      documents: [],
      overlays: [],
      effects: { ...DEFAULT_EFFECTS },
      layout: { ...DEFAULT_LAYOUT },
      settings: { ...DEFAULT_SETTINGS, language: 'en', theme: 'light' },
      ribbonMenuConfig: createDefaultRibbonMenuConfig(),
      showCustomizeMenusModal: false,
    });
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    localStorage.removeItem(RIBBON_MENU_STORAGE_KEY);
    container.remove();
  });

  it('supports adding, removing, reordering, transferring, inline editing, and resetting menus', () => {
    const root = createRoot(container);
    act(() => {
      root.render(React.createElement(TopToolRibbon));
    });

    // Open Customize Menus modal
    const customizeBtn = container.querySelector<HTMLButtonElement>('[data-ribbon-customize-toggle]')!;
    expect(customizeBtn).not.toBeNull();
    act(() => customizeBtn.click());

    const modal = container.querySelector('[data-ribbon-customize-modal]')!;
    expect(modal).not.toBeNull();

    // Select 'tools' menu and remove 'watermark'
    const toolsTab = modal.querySelector<HTMLButtonElement>('[data-customize-menu-tab="tools"]')!;
    act(() => toolsTab.click());
    const removeWatermarkBtn = modal.querySelector<HTMLButtonElement>('[data-customize-remove-item="watermark"]')!;
    act(() => removeWatermarkBtn.click());

    const toolsPanel = container.querySelector('[data-ribbon-category-panel="tools"]')!;
    expect(toolsPanel.querySelector('[data-ribbon-tool="watermark"]')).toBeNull();

    // Switch filter to 'hidden' and verify watermark appears there
    const hiddenFilterBtn = modal.querySelector<HTMLButtonElement>('[data-customize-filter="hidden"]')!;
    act(() => hiddenFilterBtn.click());
    expect(modal.querySelector('[data-customize-catalog-item="watermark"]')).not.toBeNull();

    // Select 'quick' menu tab and add 'watermark' to Quick strip
    const quickMenuTab = modal.querySelector<HTMLButtonElement>('[data-customize-menu-tab="quick"]')!;
    act(() => quickMenuTab.click());
    const addWatermarkBtn = modal.querySelector<HTMLButtonElement>('[data-customize-add-item="watermark"]')!;
    act(() => addWatermarkBtn.click());

    const quickStrip = container.querySelector('[data-ribbon-quick-access]')!;
    expect(quickStrip.querySelector('[data-ribbon-tool="watermark"]')).not.toBeNull();

    // Transfer 'watermark' from quick back to tools
    const transferSelect = modal.querySelector<HTMLSelectElement>('[data-customize-transfer="watermark"]')!;
    act(() => {
      transferSelect.value = 'tools';
      transferSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(quickStrip.querySelector('[data-ribbon-tool="watermark"]')).toBeNull();
    expect(toolsPanel.querySelector('[data-ribbon-tool="watermark"]')).not.toBeNull();

    // Reorder category tabs: move 'view' earlier twice
    const moveViewPrev = modal.querySelector<HTMLButtonElement>('[data-customize-cat-move-prev="view"]')!;
    act(() => moveViewPrev.click());
    expect(useAppStore.getState().ribbonMenuConfig.categoryOrder).toEqual(['file', 'layout', 'view', 'tools']);

    // Close modal -> switch to inline arrangement mode -> move 'reset' right inside quick
    const doneBtn = modal.querySelector<HTMLButtonElement>('[data-customize-menus-done]')!;
    act(() => doneBtn.click());
    expect(container.querySelector('[data-ribbon-customize-modal]')).toBeNull();

    const inlineToggle = container.querySelector<HTMLButtonElement>('[data-ribbon-inline-edit-toggle]')!;
    act(() => inlineToggle.click());
    expect(container.querySelector('[data-ribbon-inline-banner]')).not.toBeNull();

    const initialFirstQuick = useAppStore.getState().ribbonMenuConfig.menus.quick[0];
    expect(initialFirstQuick).toBe('reset');
    const inlineMoveNext = container.querySelector<HTMLButtonElement>(
      '[data-ribbon-editable-menu="quick"] [data-ribbon-inline-next="reset"]'
    )!;
    act(() => inlineMoveNext.click());
    expect(useAppStore.getState().ribbonMenuConfig.menus.quick[1]).toBe('reset');

    // Open customizer via inline "+ Add" button and Reset Menus to Default
    const inlineAddQuick = container.querySelector<HTMLButtonElement>('[data-ribbon-inline-add="quick"]')!;
    act(() => inlineAddQuick.click());
    const resetMenusBtn = container.querySelector<HTMLButtonElement>('[data-ribbon-customize-reset]')!;
    act(() => resetMenusBtn.click());

    const defaults = createDefaultRibbonMenuConfig();
    expect(useAppStore.getState().ribbonMenuConfig).toEqual(defaults);
    expect(loadStoredRibbonMenuConfig()).toEqual(defaults);

    act(() => root.unmount());
  });

  it('collapses and expands the top ribbon body, expands on tab click, toggles on double-click, and persists state', () => {
    localStorage.clear();
    useAppStore.setState({
      ribbonCollapsed: false,
      ribbonMenuConfig: createDefaultRibbonMenuConfig(),
      showCustomizeMenusModal: false,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(React.createElement(TopToolRibbon));
    });

    const ribbon = container.querySelector('[data-top-tool-ribbon]')!;
    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-ribbon-collapse-toggle]')!;
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('[data-ribbon-panel-shell]')).not.toBeNull();

    // Collapse via toggle button
    act(() => toggleBtn.click());
    expect(useAppStore.getState().ribbonCollapsed).toBe(true);
    expect(localStorage.getItem('printstudio:ribbon-collapsed')).toBe('1');
    expect(ribbon.getAttribute('data-ribbon-collapsed')).toBe('true');
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[data-ribbon-panel-shell]')).toBeNull();
    // Quick access strip & category tabs remain accessible
    expect(container.querySelector('[data-ribbon-quick-access]')).not.toBeNull();
    expect(container.querySelector('[data-ribbon-category-tabs]')).not.toBeNull();

    // Clicking a category tab while collapsed switches to it and expands the ribbon
    const toolsTab = container.querySelector<HTMLButtonElement>('[data-ribbon-category="tools"]')!;
    act(() => toolsTab.click());
    expect(useAppStore.getState().ribbonCollapsed).toBe(false);
    expect(localStorage.getItem('printstudio:ribbon-collapsed')).toBe('0');
    expect(container.querySelector('[data-ribbon-panel-shell]')?.getAttribute('data-ribbon-active-theme')).toBe('tools');

    // Double-clicking a category tab toggles collapse
    act(() => {
      toolsTab.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(useAppStore.getState().ribbonCollapsed).toBe(true);
    expect(container.querySelector('[data-ribbon-panel-shell]')).toBeNull();

    act(() => root.unmount());
    container.remove();
  });
});
