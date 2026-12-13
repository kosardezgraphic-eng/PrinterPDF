import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { sanitizeSettingsPresetList } from '../shared/models.js';
import type {
  AutoBackupCleanupResult,
  AutoBackupStatus,
  AutoBackupWriteResult,
} from '../shared/ipc-channels.js';
import type {
  AppSettings,
  LithoJobPreset,
  LithoPlateSizePreset,
  PspProjectFile,
  SettingsPreset,
  VirtualPrinterConfig,
} from '../shared/models.js';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const DAY_MS = 24 * 60 * 60 * 1000;

function formatBackupTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

function sanitizeBackupBaseName(raw?: string): string {
  const stripped = String(raw || '')
    .replace(/\.(prsp|psp)$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim()
    .slice(0, 80);
  return stripped || 'PrintStudio-Project';
}

/**
 * Handles compressed .psp session recovery, Documents .prsp auto-backups with retention cleanup,
 * and persistent AppSettings on disk.
 */
export class SessionStore {
  private readonly userDataDir: string;
  private readonly documentsDir?: string;

  constructor(userDataDir: string, documentsDir?: string) {
    this.userDataDir = userDataDir;
    this.documentsDir = documentsDir;
  }

  private get autoSavePath(): string {
    return path.join(this.userDataDir, 'autosave-session.psp');
  }

  private get settingsPath(): string {
    return path.join(this.userDataDir, 'settings.json');
  }

  public getAutoBackupDir(): string {
    return this.documentsDir
      ? path.join(this.documentsDir, 'PrintStudio Pro', 'AutoBackups')
      : path.join(this.userDataDir, 'AutoBackups');
  }

  public async writePlainPspFile(filePath: string, project: PspProjectFile): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(project, null, 2), 'utf8');
  }

  public async writePspFile(filePath: string, project: PspProjectFile): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const rawJson = JSON.stringify(project);
    const compressed = await gzip(Buffer.from(rawJson, 'utf8'));
    await fs.writeFile(filePath, compressed);
  }

  public async readPspFile(filePath: string): Promise<PspProjectFile | null> {
    try {
      const buf = await fs.readFile(filePath);
      const decompressed = await gunzip(buf);
      return JSON.parse(decompressed.toString('utf8')) as PspProjectFile;
    } catch {
      return null;
    }
  }

  public async writeAutoSave(project: PspProjectFile): Promise<boolean> {
    try {
      await this.writePspFile(this.autoSavePath, project);
      return true;
    } catch {
      return false;
    }
  }

  public async readAutoSave(): Promise<PspProjectFile | null> {
    return this.readPspFile(this.autoSavePath);
  }

  public async getAutoBackupStats(): Promise<AutoBackupStatus> {
    const backupDir = this.getAutoBackupDir();
    try {
      const entries = await fs.readdir(backupDir, { withFileTypes: true });
      let fileCount = 0;
      let totalBytes = 0;
      let latestMs = 0;
      for (const entry of entries) {
        if (!entry.isFile() || !/\.(prsp|psp)$/i.test(entry.name)) continue;
        const st = await fs.stat(path.join(backupDir, entry.name)).catch(() => null);
        if (!st || !st.isFile()) continue;
        fileCount += 1;
        totalBytes += st.size;
        if (st.mtimeMs > latestMs) latestMs = st.mtimeMs;
      }
      return {
        backupDir,
        fileCount,
        totalBytes,
        latestSavedAt: latestMs > 0 ? new Date(latestMs).toISOString() : null,
      };
    } catch {
      return {
        backupDir,
        fileCount: 0,
        totalBytes: 0,
        latestSavedAt: null,
      };
    }
  }

  public async cleanupAutoBackups(
    retentionDays: number,
    nowMs = Date.now()
  ): Promise<AutoBackupCleanupResult> {
    const backupDir = this.getAutoBackupDir();
    let deletedCount = 0;
    let remainingCount = 0;
    try {
      const entries = await fs.readdir(backupDir, { withFileTypes: true });
      const shouldPrune = Number.isFinite(retentionDays) && retentionDays > 0;
      const cutoffMs = shouldPrune ? nowMs - retentionDays * DAY_MS : -Infinity;
      for (const entry of entries) {
        if (!entry.isFile() || !/\.(prsp|psp)$/i.test(entry.name)) continue;
        const fullPath = path.join(backupDir, entry.name);
        const st = await fs.stat(fullPath).catch(() => null);
        if (!st || !st.isFile()) continue;
        if (shouldPrune && st.mtimeMs < cutoffMs) {
          await fs.unlink(fullPath).catch(() => undefined);
          deletedCount += 1;
        } else {
          remainingCount += 1;
        }
      }
    } catch {
      // Directory may not exist yet on first launch; nothing to clean up.
    }
    return { deletedCount, remainingCount, backupDir };
  }

  public async writeDocumentAutoBackup(
    project: PspProjectFile,
    options?: { projectName?: string; retentionDays?: number; now?: Date }
  ): Promise<AutoBackupWriteResult> {
    const backupDir = this.getAutoBackupDir();
    const now = options?.now ?? new Date();
    try {
      await fs.mkdir(backupDir, { recursive: true });
      const base = sanitizeBackupBaseName(options?.projectName);
      const stamp = formatBackupTimestamp(now);
      let candidateName = `${base}_${stamp}.prsp`;
      let candidatePath = path.join(backupDir, candidateName);
      let suffix = 1;
      while (true) {
        const exists = await fs
          .access(candidatePath)
          .then(() => true)
          .catch(() => false);
        if (!exists) break;
        candidateName = `${base}_${stamp}-${suffix}.prsp`;
        candidatePath = path.join(backupDir, candidateName);
        suffix += 1;
      }
      await fs.writeFile(candidatePath, JSON.stringify(project, null, 2), 'utf8');
      let deletedOldCount = 0;
      if (typeof options?.retentionDays === 'number' && options.retentionDays > 0) {
        const cleaned = await this.cleanupAutoBackups(options.retentionDays, now.getTime());
        deletedOldCount = cleaned.deletedCount;
      }
      return {
        ok: true,
        filePath: candidatePath,
        fileName: candidateName,
        backupDir,
        deletedOldCount,
      };
    } catch {
      return {
        ok: false,
        backupDir,
        deletedOldCount: 0,
      };
    }
  }

  public async saveSettings(settings: AppSettings): Promise<boolean> {
    try {
      await fs.mkdir(this.userDataDir, { recursive: true });
      await fs.writeFile(this.settingsPath, JSON.stringify(settings, null, 2), 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  public async loadSettings(): Promise<AppSettings | null> {
    try {
      const content = await fs.readFile(this.settingsPath, 'utf8');
      return JSON.parse(content) as AppSettings;
    } catch {
      return null;
    }
  }

  private get presetsPath(): string {
    return path.join(this.userDataDir, 'settings-presets.json');
  }

  /**
   * Presets live in their own file, not inside settings.json, so that "reset everything to the
   * defaults" can wipe the live settings without destroying the profiles the operator saved on purpose.
   */
  public async saveSettingsPresets(presets: SettingsPreset[]): Promise<boolean> {
    try {
      await fs.mkdir(this.userDataDir, { recursive: true });
      await fs.writeFile(this.presetsPath, JSON.stringify(presets, null, 2), 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  public async loadSettingsPresets(): Promise<SettingsPreset[]> {
    try {
      const content = await fs.readFile(this.presetsPath, 'utf8');
      return sanitizeSettingsPresetList(JSON.parse(content));
    } catch {
      // A missing file is the normal case on a first run; a broken one is treated the same way.
      return [];
    }
  }

  private get lithoPresetsPath(): string {
    return path.join(this.userDataDir, 'litho-presets.json');
  }

  public async saveLithoPresets(presets: LithoJobPreset[]): Promise<boolean> {
    try {
      await fs.mkdir(this.userDataDir, { recursive: true });
      await fs.writeFile(this.lithoPresetsPath, JSON.stringify(presets, null, 2), 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  public async loadLithoPresets(): Promise<LithoJobPreset[] | null> {
    try {
      const content = await fs.readFile(this.lithoPresetsPath, 'utf8');
      const parsed = JSON.parse(content);
      return Array.isArray(parsed) ? (parsed as LithoJobPreset[]) : null;
    } catch {
      return null;
    }
  }

  private get lithoPlateSizesPath(): string {
    return path.join(this.userDataDir, 'litho-plate-sizes.json');
  }

  public async saveLithoPlateSizes(sizes: LithoPlateSizePreset[]): Promise<boolean> {
    try {
      await fs.mkdir(this.userDataDir, { recursive: true });
      await fs.writeFile(this.lithoPlateSizesPath, JSON.stringify(sizes, null, 2), 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  public async loadLithoPlateSizes(): Promise<LithoPlateSizePreset[] | null> {
    try {
      const content = await fs.readFile(this.lithoPlateSizesPath, 'utf8');
      const parsed = JSON.parse(content);
      return Array.isArray(parsed) ? (parsed as LithoPlateSizePreset[]) : null;
    } catch {
      return null;
    }
  }

  private get virtualPrinterPath(): string {
    return path.join(this.userDataDir, 'virtual-printer.json');
  }

  public async saveVirtualPrinterConfig(config: VirtualPrinterConfig): Promise<boolean> {
    try {
      await fs.mkdir(this.userDataDir, { recursive: true });
      await fs.writeFile(this.virtualPrinterPath, JSON.stringify(config, null, 2), 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  public async loadVirtualPrinterConfig(): Promise<Partial<VirtualPrinterConfig> | null> {
    try {
      const content = await fs.readFile(this.virtualPrinterPath, 'utf8');
      return JSON.parse(content) as Partial<VirtualPrinterConfig>;
    } catch {
      return null;
    }
  }
}
