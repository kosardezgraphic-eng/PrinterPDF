// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isAssignableShortcut, sanitizeAppSettings, type PspProjectFile } from '@shared/models';
import { SessionStore } from '../../../electron/sessionStore';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT, DEFAULT_SETTINGS } from '../store/useAppStore';
import { getDefaultPageNumberSettings, getDefaultWatermarkSettings } from './watermarkEngine';

const tempDirs: string[] = [];

async function makeTempStore() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'psp-autobackup-'));
  tempDirs.push(base);
  const userDataDir = path.join(base, 'userData');
  const docsDir = path.join(base, 'Documents');
  return {
    base,
    docsDir,
    store: new SessionStore(userDataDir, docsDir),
  };
}

function makeSampleProject(): PspProjectFile {
  return {
    version: '1.0.0',
    savedAt: '2026-12-13T10:00:00.000Z',
    appSettings: { ...DEFAULT_SETTINGS },
    layout: { ...DEFAULT_LAYOUT },
    effects: { ...DEFAULT_EFFECTS },
    watermark: getDefaultWatermarkSettings(),
    pageNumbering: getDefaultPageNumberSettings(),
    overlays: [],
    documents: [],
    pages: [],
    bookmarks: [],
  };
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0, tempDirs.length).map((dir) => fs.rm(dir, { recursive: true, force: true }))
  );
});

describe('Documents auto-backup folder, retention cleanup, and settings', () => {
  it('defaults auto-backup to enabled every 10 minutes with 7-day retention and reserves Ctrl+Shift+A / Ctrl+Alt+S', () => {
    expect(DEFAULT_SETTINGS.autoBackupEnabled).toBe(true);
    expect(DEFAULT_SETTINGS.autoBackupIntervalMinutes).toBe(10);
    expect(DEFAULT_SETTINGS.autoBackupRetentionDays).toBe(7);

    expect(
      sanitizeAppSettings({
        autoBackupEnabled: false,
        autoBackupIntervalMinutes: 15.6,
        autoBackupRetentionDays: 30,
      })
    ).toEqual({
      autoBackupEnabled: false,
      autoBackupIntervalMinutes: 16,
      autoBackupRetentionDays: 30,
    });

    expect(
      sanitizeAppSettings({
        autoBackupIntervalMinutes: 0,
        autoBackupRetentionDays: -5,
      })
    ).toEqual({
      autoBackupIntervalMinutes: 1,
      autoBackupRetentionDays: 0,
    });

    expect(isAssignableShortcut('Ctrl+Shift+A')).toBe(false);
    expect(isAssignableShortcut('Ctrl+Alt+S')).toBe(false);
  });

  it('writes readable .prsp JSON backups inside Documents/PrintStudio Pro/AutoBackups and cleans up files older than retentionDays', async () => {
    const { docsDir, store } = await makeTempStore();
    const expectedDir = path.join(docsDir, 'PrintStudio Pro', 'AutoBackups');
    expect(store.getAutoBackupDir()).toBe(expectedDir);

    const project = makeSampleProject();
    const now = new Date('2026-12-13T12:00:00.000Z');
    const oldTime = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
    const freshTime = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

    // Seed one old backup (10 days old) and one recent backup (2 days old)
    await fs.mkdir(expectedDir, { recursive: true });
    const oldFile = path.join(expectedDir, 'old-job_2026-12-03_10-00-00.prsp');
    const recentFile = path.join(expectedDir, 'recent-job_2026-12-11_10-00-00.prsp');
    await fs.writeFile(oldFile, JSON.stringify(project), 'utf8');
    await fs.writeFile(recentFile, JSON.stringify(project), 'utf8');
    await fs.utimes(oldFile, oldTime, oldTime);
    await fs.utimes(recentFile, freshTime, freshTime);

    const written = await store.writeDocumentAutoBackup(project, {
      projectName: 'exam-sheet.pdf',
      retentionDays: 7,
      now,
    });
    expect(written.ok).toBe(true);
    expect(written.backupDir).toBe(expectedDir);
    expect(written.fileName).toMatch(/^exam-sheet\.pdf_|^exam-sheet_/);
    expect(written.fileName?.endsWith('.prsp')).toBe(true);
    expect(written.deletedOldCount).toBe(1);

    // Old backup should be deleted; recent + newly created backup remain
    await expect(fs.access(oldFile)).rejects.toThrow();
    await expect(fs.access(recentFile)).resolves.toBeUndefined();
    const parsedWritten = JSON.parse(await fs.readFile(written.filePath!, 'utf8')) as PspProjectFile;
    expect(parsedWritten.version).toBe('1.0.0');

    const stats = await store.getAutoBackupStats();
    expect(stats.fileCount).toBe(2);
    expect(stats.backupDir).toBe(expectedDir);

    // Retention = 0 never deletes backups
    const noPrune = await store.cleanupAutoBackups(0, now.getTime());
    expect(noPrune.deletedCount).toBe(0);
    expect(noPrune.remainingCount).toBe(2);
  });
});
