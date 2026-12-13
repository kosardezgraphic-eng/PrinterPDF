// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageItem, SourceDocument } from '@shared/models';
import { DEFAULT_LAYOUT, useAppStore } from '../store/useAppStore';
import { QuickBar } from '../components/QuickBar';
import { TopToolRibbon } from '../components/TopToolRibbon';
import { ModalsAndToasts } from '../components/Modals';

vi.mock('./imageExportService', async () => {
  const actual = await vi.importActual<typeof import('./imageExportService')>('./imageExportService');
  return {
    ...actual,
    renderWorkspaceToImageFiles: vi.fn(async ({ pages, layout, activePageId, options }) => {
      const scope = actual.getExportScopeResolution({ pages, layout, activePageId, options });
      const names = actual.buildImageExportFilenames(
        options.filenamePrefix,
        scope.outputCount,
        options.format
      );
      return {
        files: names.map((fileName) => ({
          fileName,
          bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        })),
        actualTotalBytes: names.length * 4,
        averageBytesPerImage: 4,
        resolvedDimensions: actual.resolveExportTargetDimensions({
          baseWidthMm: 210,
          baseHeightMm: 297,
          options,
        }),
      };
    }),
  };
});

describe('ExportImagesModal UI, folder selection, live estimates & entry buttons', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    localStorage.clear();

    const pages: PageItem[] = [1, 2, 3].map((n) => ({
      id: `p${n}`,
      documentId: 'doc-ui',
      documentName: 'Brochure.pdf',
      sourcePageNumber: n,
      widthMm: 210,
      heightMm: 297,
      rotation: 0,
      selectedForPrint: true,
      isHighlighted: n === 1,
      isBlankPage: false,
      colorProfile: 'color',
      inkCoveragePercent: 18,
    }));

    const doc: SourceDocument = {
      id: 'doc-ui',
      name: 'Brochure.pdf',
      filePath: 'Brochure.pdf',
      fileSize: 2048,
      fileType: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 3,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    useAppStore.setState({
      documents: [doc],
      pages,
      activePageId: 'p1',
      layout: { ...DEFAULT_LAYOUT, paperSize: 'A4', rows: 1, cols: 1, duplexMode: 'none' },
      showExportImagesModal: false,
      showSaveAsModal: false,
      imageExportFolderPath: '',
      imageExportConflicts: [],
      settings: {
        ...useAppStore.getState().settings,
        language: 'fa',
        unit: 'cm',
      },
    });
  });

  afterEach(() => {
    delete (window as unknown as { printStudioAPI?: unknown }).printStudioAPI;
    container.remove();
  });

  it('opens Export Images modal from QuickBar and Ribbon, updates pixel dimensions & estimated file size live, and writes via Electron IPC', async () => {
    const selectImageExportFolder = vi.fn(async () => 'C:\\Exports\\Catalog');
    const checkImageExportConflicts = vi
      .fn()
      .mockResolvedValueOnce(['Brochure-001.jpg'])
      .mockResolvedValue([]);
    const writeImageExportFiles = vi.fn(
      async (folderPath: string, files: Array<{ fileName: string }>, _overwriteMode: string) => ({
        folderPath,
        writtenFiles: files.map((f) => `${folderPath}\\${f.fileName}`),
        skippedFiles: [] as string[],
      })
    );
    const openImageExportFolder = vi.fn(async () => true);

    (window as unknown as { printStudioAPI: unknown }).printStudioAPI = {
      isElectron: true,
      saveSettings: vi.fn(async () => true),
      getDefaultImageExportFolder: vi.fn(async () => 'C:\\Users\\Test\\Documents\\PrintStudio Pro\\Images'),
      selectImageExportFolder,
      checkImageExportConflicts,
      writeImageExportFiles,
      openImageExportFolder,
    };

    const root = createRoot(container);
    act(() => {
      root.render(
        React.createElement(
          'div',
          null,
          React.createElement(QuickBar),
          React.createElement(TopToolRibbon),
          React.createElement(ModalsAndToasts)
        )
      );
    });

    const quickBtn = container.querySelector<HTMLButtonElement>('[data-quickbar-export-images]')!;
    expect(quickBtn).not.toBeNull();
    const ribbonBtn = container.querySelector<HTMLButtonElement>('[data-ribbon-action="save-as-images"]')!;
    expect(ribbonBtn).not.toBeNull();

    await act(async () => {
      quickBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const modal = container.querySelector('[data-export-images-modal]');
    expect(modal).not.toBeNull();
    expect(container.querySelector('[data-export-images-pixel-dims]')?.textContent).toContain('2480 × 3508 px');

    const perSizeAt300 = container.querySelector('[data-export-images-per-size]')?.textContent ?? '';
    expect(perSizeAt300.length).toBeGreaterThan(2);

    // Change DPI to 150 and verify pixel dims + estimated size change immediately
    const dpiInput = container.querySelector<HTMLInputElement>('[data-export-images-dpi]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(dpiInput, '150');
      dpiInput.dispatchEvent(new Event('input', { bubbles: true }));
      dpiInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(container.querySelector('[data-export-images-pixel-dims]')?.textContent).toContain('1240 × 1754 px');
    const perSizeAt150 = container.querySelector('[data-export-images-per-size]')?.textContent ?? '';
    expect(perSizeAt150).not.toBe(perSizeAt300);

    // Browse destination folder
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-export-images-browse]')!.click();
      await Promise.resolve();
    });
    expect(selectImageExportFolder).toHaveBeenCalledTimes(1);
    expect(container.querySelector<HTMLInputElement>('[data-export-images-folder]')?.value).toBe(
      'C:\\Exports\\Catalog'
    );

    // Submit with overwrite='ask' -> detects conflict banner inline
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-export-images-submit]')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-export-images-conflict-banner]')).not.toBeNull();

    // Click Overwrite button on conflict banner -> renders & writes 3 files
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-export-images-conflict-overwrite]')!.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(writeImageExportFiles).toHaveBeenCalledTimes(1);
    const [writtenFolder, writtenFiles, mode] = writeImageExportFiles.mock.calls[0];
    expect(writtenFolder).toBe('C:\\Exports\\Catalog');
    expect(writtenFiles).toHaveLength(3);
    expect(mode).toBe('overwrite');

    act(() => root.unmount());
  });
});
