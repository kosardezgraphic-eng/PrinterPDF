// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parsePresetTagsInput,
  sanitizePresetFolder,
  sanitizePresetTags,
  sanitizeSettingsPresetList,
  type SettingsPreset,
} from '@shared/models';
import {
  buildSheetPresetRows,
  collectPresetFolders,
  collectPresetTags,
  filterPresetRows,
  groupPresetRowsByFolder,
  PRESET_UNCATEGORIZED_FOLDER,
} from './sheetPresets';
import {
  DEFAULT_EFFECTS,
  DEFAULT_LAYOUT,
  DEFAULT_SETTINGS,
  useAppStore,
} from '../store/useAppStore';
import {
  getDefaultPageNumberSettings,
  getDefaultWatermarkSettings,
} from './watermarkEngine';
import { SettingsPresetMenu, SettingsPresetPanel } from '../components/SettingsPresets';

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function flush() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  useAppStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en' },
    layout: { ...DEFAULT_LAYOUT },
    effects: { ...DEFAULT_EFFECTS },
    watermark: getDefaultWatermarkSettings(),
    pageNumbering: getDefaultPageNumberSettings(),
    overlays: [],
    settingsPresets: [],
    editingPresetId: null,
    shortcutRecordingFor: null,
    showSettingsModal: false,
  } as never);
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  if (host) {
    host.remove();
    host = null;
  }
  vi.restoreAllMocks();
});

describe('preset folder and tag sanitizers', () => {
  it('normalizes folder names, strips hashes and dedupes tags, and parses Persian commas', () => {
    expect(sanitizePresetFolder('  Color   Jobs  ')).toBe('Color Jobs');
    expect(sanitizePresetFolder('x'.repeat(90))).toHaveLength(60);
    expect(sanitizePresetFolder(null)).toBe('');

    expect(sanitizePresetTags(['#A4', ' a4 ', '  Rush  Order ', '', '#duplex'])).toEqual([
      'A4',
      'Rush Order',
      'duplex',
    ]);
    expect(sanitizePresetTags(Array.from({ length: 20 }, (_, i) => `t${i}`))).toHaveLength(12);

    expect(parsePresetTagsInput('A4, #duplex، فوری; client\nA4')).toEqual([
      'A4',
      'duplex',
      'فوری',
      'client',
    ]);
  });

  it('keeps legacy presets without folder or tags valid', () => {
    const legacy: Partial<SettingsPreset>[] = [
      {
        id: 'legacy-1',
        name: 'Legacy Profile',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        layout: { ...DEFAULT_LAYOUT },
        effects: { ...DEFAULT_EFFECTS },
        watermark: getDefaultWatermarkSettings(),
        pageNumbering: getDefaultPageNumberSettings(),
      },
      {
        id: 'cat-1',
        name: 'Categorized',
        folder: '  Brochures  ',
        tags: ['#gloss', 'Gloss', 'A3'],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        layout: { ...DEFAULT_LAYOUT },
        effects: { ...DEFAULT_EFFECTS },
        watermark: getDefaultWatermarkSettings(),
        pageNumbering: getDefaultPageNumberSettings(),
      },
    ];
    const clean = sanitizeSettingsPresetList(legacy);
    expect(clean).toHaveLength(2);
    expect(clean[0].folder).toBeUndefined();
    expect(clean[0].tags).toBeUndefined();
    expect(clean[1].folder).toBe('Brochures');
    expect(clean[1].tags).toEqual(['gloss', 'A3']);
  });
});

describe('preset grouping and filtering helpers', () => {
  it('collects, filters, and groups presets by folder, uncategorized, tag, and query', () => {
    const s = useAppStore.getState();
    s.saveSettingsPreset('Flyer A4', undefined, { folder: 'Marketing', tags: ['color', 'rush'] });
    s.saveSettingsPreset('Manual B&W', undefined, { folder: 'Books', tags: ['duplex'] });
    s.saveSettingsPreset('Quick Draft');

    const rows = buildSheetPresetRows(useAppStore.getState().settingsPresets, false);
    expect(collectPresetFolders(rows)).toEqual(['Books', 'Marketing']);
    expect(collectPresetTags(rows)).toEqual(['color', 'duplex', 'rush']);

    // Unfiltered keeps built-in defaults first
    const allGroups = groupPresetRowsByFolder(filterPresetRows(rows, { folder: 'all' }), false);
    expect(allGroups.map((g) => g.label)).toEqual(['Defaults', 'Books', 'Marketing', 'Uncategorized']);

    // Folder filter hides defaults and returns matching presets only
    expect(filterPresetRows(rows, { folder: 'marketing' }).map((r) => r.name)).toEqual(['Flyer A4']);
    expect(filterPresetRows(rows, { folder: PRESET_UNCATEGORIZED_FOLDER }).map((r) => r.name)).toEqual(['Quick Draft']);
    expect(filterPresetRows(rows, { tag: 'RUSH' }).map((r) => r.name)).toEqual(['Flyer A4']);
    expect(filterPresetRows(rows, { query: 'books' }).map((r) => r.name)).toEqual(['Manual B&W']);
  });
});

describe('preset folder and tag store actions', () => {
  it('saves, edits, renames, and removes folders without deleting presets', () => {
    const store = useAppStore.getState();
    const id1 = store.saveSettingsPreset('Job 1', undefined, { folder: 'Color', tags: ['A4', 'rush'] }) as string;
    const id2 = store.saveSettingsPreset('Job 2', undefined, { folder: 'color', tags: ['A3'] }) as string;

    expect(useAppStore.getState().settingsPresets.find((p) => p.id === id1)?.folder).toBe('Color');
    expect(useAppStore.getState().settingsPresets.find((p) => p.id === id1)?.tags).toEqual(['A4', 'rush']);

    store.editSettingsPreset(id1, { folder: 'VIP Color', tags: ['glossy'] });
    expect(useAppStore.getState().settingsPresets.find((p) => p.id === id1)?.folder).toBe('VIP Color');
    expect(useAppStore.getState().settingsPresets.find((p) => p.id === id1)?.tags).toEqual(['glossy']);

    // Rename folder (case-insensitive)
    store.renamePresetFolder('color', 'CMYK Press');
    expect(useAppStore.getState().settingsPresets.find((p) => p.id === id2)?.folder).toBe('CMYK Press');
    expect(useAppStore.getState().settingsPresets.find((p) => p.id === id1)?.folder).toBe('VIP Color');

    // Delete folder moves presets to uncategorized rather than deleting them
    store.deletePresetFolder('CMYK Press');
    const afterDelete = useAppStore.getState().settingsPresets;
    expect(afterDelete).toHaveLength(2);
    expect(afterDelete.find((p) => p.id === id2)?.folder).toBeUndefined();

    // Clear tags explicitly
    store.editSettingsPreset(id1, { folder: '', tags: [] });
    const cleared = useAppStore.getState().settingsPresets.find((p) => p.id === id1)!;
    expect(cleared.folder).toBeUndefined();
    expect(cleared.tags).toBeUndefined();
  });
});

describe('SettingsPresetPanel and SettingsPresetMenu category UI', () => {
  it('creates, filters, searches, edits, renames, and unassigns folders and tags in the settings panel', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(React.createElement(SettingsPresetPanel)));
    await flush();

    // Create preset with folder and Persian-comma separated tags
    const nameInput = host.querySelector<HTMLInputElement>('input[data-preset-new-name]')!;
    const folderInput = host.querySelector<HTMLInputElement>('input[data-preset-new-folder]')!;
    const tagsInput = host.querySelector<HTMLInputElement>('input[data-preset-new-tags]')!;
    setInputValue(nameInput, 'Poster A3');
    setInputValue(folderInput, 'Posters');
    setInputValue(tagsInput, 'gloss، rush');
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-preset-save]')!.click();
    });
    await flush();

    const created = useAppStore.getState().settingsPresets[0];
    expect(created.name).toBe('Poster A3');
    expect(created.folder).toBe('Posters');
    expect(created.tags).toEqual(['gloss', 'rush']);

    // Add an uncategorized preset
    act(() => {
      useAppStore.getState().saveSettingsPreset('Plain A4');
    });
    await flush();

    // Sidebar shows folder and tag filters
    expect(host.querySelector('[data-preset-sidebar]')).toBeTruthy();
    expect(host.querySelector('[data-preset-folder-filter="Posters"]')).toBeTruthy();
    expect(host.querySelector('[data-preset-tag-filter="gloss"]')).toBeTruthy();

    // Filter by folder
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-preset-folder-filter="Posters"]')!.click();
    });
    expect(host.querySelectorAll('[data-preset-row]')).toHaveLength(1);
    expect(host.textContent).toContain('Poster A3');
    expect(host.textContent).not.toContain('Plain A4');

    // Clear and filter by search
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-preset-clear-filters]')!.click();
    });
    const searchInput = host.querySelector<HTMLInputElement>('input[data-preset-search]')!;
    setInputValue(searchInput, 'rush');
    expect(host.querySelectorAll('[data-preset-row]')).toHaveLength(1);
    expect(host.textContent).toContain('Poster A3');

    setInputValue(searchInput, 'does-not-exist');
    expect(host.querySelector('[data-preset-empty-filter]')).toBeTruthy();
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-preset-clear-filters]')!.click();
    });

    // Edit preset folder and tags
    act(() => {
      host!.querySelector<HTMLButtonElement>(`button[data-preset-edit="${created.id}"]`)!.click();
    });
    const editFolder = host.querySelector<HTMLInputElement>(`input[data-preset-folder="${created.id}"]`)!;
    const editTags = host.querySelector<HTMLInputElement>(`input[data-preset-tags="${created.id}"]`)!;
    setInputValue(editFolder, 'Large Format');
    setInputValue(editTags, 'matte, express');
    act(() => {
      host!.querySelector<HTMLButtonElement>(`button[data-preset-edit-done="${created.id}"]`)!.click();
    });
    const edited = useAppStore.getState().settingsPresets.find((p) => p.id === created.id)!;
    expect(edited.folder).toBe('Large Format');
    expect(edited.tags).toEqual(['matte', 'express']);

    // Rename folder in sidebar
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-preset-folder-rename="Large Format"]')!.click();
    });
    const renameInput = host.querySelector<HTMLInputElement>('input[data-preset-folder-rename-input="Large Format"]')!;
    setInputValue(renameInput, 'Wide Print');
    act(() => {
      renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(useAppStore.getState().settingsPresets.find((p) => p.id === created.id)?.folder).toBe('Wide Print');

    // Remove folder in sidebar — presets remain intact as uncategorized
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-preset-folder-delete="Wide Print"]')!.click();
    });
    expect(useAppStore.getState().settingsPresets).toHaveLength(2);
    expect(useAppStore.getState().settingsPresets.find((p) => p.id === created.id)?.folder).toBeUndefined();
  });

  it('shows folder and tag filters in SettingsPresetMenu while keeping defaults row first without edit button', async () => {
    useAppStore.getState().saveSettingsPreset('Card Batch', undefined, { folder: 'Cards', tags: ['thick'] });
    useAppStore.getState().saveSettingsPreset('Receipt', undefined, { folder: 'Office', tags: ['thermal'] });

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(React.createElement(SettingsPresetMenu)));
    await flush();

    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-preset-menu-trigger]')!.click();
    });
    const firstLi = host.querySelector('[data-preset-menu] li')!;
    expect(firstLi.querySelector('button[data-preset-builtin="true"]')).toBeTruthy();
    expect(firstLi.querySelector('button[data-preset-edit]')).toBeNull();

    // Filter by folder inside quick menu
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-preset-menu-folder="Cards"]')!.click();
    });
    expect(host.querySelectorAll('[data-preset-menu] button[data-preset-apply]')).toHaveLength(1);
    expect(host.querySelector('[data-preset-menu]')!.textContent).toContain('Card Batch');
    expect(host.querySelector('[data-preset-menu]')!.textContent).not.toContain('Receipt');

    // Filter by tag chip
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-preset-menu-folder="all"]')!.click();
    });
    act(() => {
      host!.querySelector<HTMLButtonElement>('button[data-preset-menu-tag="thermal"]')!.click();
    });
    expect(host.querySelectorAll('[data-preset-menu] button[data-preset-apply]')).toHaveLength(1);
    expect(host.querySelector('[data-preset-menu]')!.textContent).toContain('Receipt');
  });
});
