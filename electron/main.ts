import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, powerSaveBlocker, session, shell } from 'electron';
import { execFile } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import {
  IPC_CHANNELS,
  type ClipboardImagePayload,
  type LocalFilePayload,
  type ProjectSaveRequest,
  type ProjectSaveResult,
} from '../shared/ipc-channels';
import { PrinterSidecarClient } from './printerSidecarClient';
import { SessionStore } from './sessionStore';
import { listInstalledSystemFonts, readInstalledSystemFontBytes } from './systemFonts';
import { VirtualPrinterManager } from './virtualPrinter';
import {
  applyProfileToWindowsPrinterViaPowerShell,
  controlWindowsSpoolerJobViaPowerShell,
  diagnoseWindowsPrinterViaPowerShell,
  enrichVirtualPrinterInfo,
  isVirtualPrinterName,
  mapElectronPrintersToPrinterInfo,
  printToWindowsPrinterViaPowerShell,
  purgeWindowsPrinterQueueViaPowerShell,
  queryWindowsPrinterMarginsViaPowerShell,
  queryWindowsPrintersViaPowerShell,
  queryWindowsSpoolerJobsViaPowerShell,
  setWindowsDefaultPrinterViaPowerShell,
} from './windowsPrinterFallback';
import {
  VIRTUAL_PRINTER_DEFAULT_NAME,
  buildPrinterDiagnosticsResult,
  sanitizeAppSettings,
  type AppSettings,
  type ImageExportOverwriteMode,
  type ImageExportWriteEntry,
  type ImageExportWriteResult,
  type LithoHotFolderIncomingFile,
  type LithoJobPreset,
  type LithoPlateSizePreset,
  type LithoWriteFileEntry,
  type LithoWriteFilesResult,
  type PrinterInfo,
  type PrinterProfileSettings,
  type PrinterMarginRequest,
  type PrinterTroubleshootFixAction,
  type PrintJobRequest,
  type PspProjectFile,
  type SettingsPreset,
  type VirtualPrinterConfig,
  type VirtualPrinterIncomingPayload,
} from '../shared/models';

/** Anything bigger than this is not something a preview app should hold in memory twice. */
const MAX_NATIVE_FILE_BYTES = 128 * 1024 * 1024;
/** Extensions the import/open pipeline can read; used to ignore stray arguments. */
const NATIVE_FILE_EXTENSIONS = /\.(pdf|png|jpe?g|webp|gif|bmp|tiff?|psd|heic|heif|svg|prsp|psp)$/i;
const PROJECT_FILE_EXTENSIONS = /\.(prsp|psp)$/i;

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
  psd: 'image/vnd.adobe.photoshop', heic: 'image/heic', heif: 'image/heif',
  svg: 'image/svg+xml', prsp: 'application/x-printstudio-project', psp: 'application/x-printstudio-project',
};

const sidecar = new PrinterSidecarClient();
let mainWindow: BrowserWindow | null = null;
let sessionStore: SessionStore;
let virtualPrinterManager: VirtualPrinterManager | null = null;
let lastNativeFallbackWorked = false;
/** User-edited printer profiles preserved across refreshes when using Windows PowerShell fallback. */
const userProfileOverrides = new Map<string, PrinterProfileSettings>();
let lastKnownPrinters: PrinterInfo[] = [];
let lithoHotFolderWatcher: fsSync.FSWatcher | null = null;
let lithoHotFolderPollTimer: ReturnType<typeof setInterval> | null = null;
const lithoHotFolderSeenFiles = new Set<string>();

function stopLithoHotFolderWatcher(): void {
  if (lithoHotFolderWatcher) {
    try {
      lithoHotFolderWatcher.close();
    } catch {
      // Ignore close error
    }
    lithoHotFolderWatcher = null;
  }
  if (lithoHotFolderPollTimer) {
    clearInterval(lithoHotFolderPollTimer);
    lithoHotFolderPollTimer = null;
  }
}

interface QueuedProfileSync {
  latestProfile: PrinterProfileSettings;
  running: Promise<void> | null;
  dirty: boolean;
}
const fallbackProfileSyncQueue = new Map<string, QueuedProfileSync>();

function isPrintStudioVirtualPrinter(printerName: string): boolean {
  const configuredName = virtualPrinterManager?.getConfig().printerName || VIRTUAL_PRINTER_DEFAULT_NAME;
  return (
    printerName.trim().toLowerCase() === configuredName.toLowerCase() ||
    printerName.trim().toLowerCase() === VIRTUAL_PRINTER_DEFAULT_NAME.toLowerCase()
  );
}

function queueFallbackProfileSync(printerName: string, profile: PrinterProfileSettings): Promise<void> {
  if (
    process.platform !== 'win32' ||
    sidecar.isRunning ||
    (isVirtualPrinterName(printerName) && !isPrintStudioVirtualPrinter(printerName))
  ) {
    return Promise.resolve();
  }
  const key = printerName.toLowerCase();
  let entry = fallbackProfileSyncQueue.get(key);
  if (!entry) {
    entry = { latestProfile: profile, running: null, dirty: true };
    fallbackProfileSyncQueue.set(key, entry);
  } else {
    entry.latestProfile = profile;
    entry.dirty = true;
  }

  if (!entry.running) {
    entry.running = (async () => {
      try {
        while (entry.dirty) {
          entry.dirty = false;
          const toApply = entry.latestProfile;
          await applyProfileToWindowsPrinterViaPowerShell(printerName, toApply).catch(() => false);
        }
      } finally {
        entry.running = null;
      }
    })();
  }
  return entry.running;
}

async function flushFallbackProfileSync(printerName: string): Promise<void> {
  const key = printerName.toLowerCase();
  const entry = fallbackProfileSyncQueue.get(key);
  while (entry?.running) {
    await entry.running.catch(() => undefined);
  }
}

/** Files that arrived before the renderer subscribed, drained when the app mounts. */
let pendingOpenFiles: string[] = [];
/** True once the renderer has mounted its CLI open-files listener. */
let rendererReadyForOpenFiles = false;
/** Jobs captured by the Windows Virtual Printer before renderer finished loading. */
let pendingVirtualJobs: VirtualPrinterIncomingPayload[] = [];
/** True once the renderer has mounted its virtual printer job listener. */
let rendererReadyForVirtualJobs = false;

// Keep renderer timers, PDF rasterization, and print dispatch running at full speed when minimized.
if (app.commandLine) {
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
}

// Enforce Single-Instance Lock (K3)
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

/**
 * The window must never leave the app. A file dropped on a spot nothing claims, a link a renderer
 * follows, a `window.open` — each would replace the workspace with the raw file and the operator
 * loses the desk they were working on (this is the classic symptom of a file drop on Windows:
 * the app turns into the PDF viewer instead of importing the file). Only the part of the filesystem
 * the app itself was loaded from is allowed, and in dev only the Vite origin.
 */
function isAppUrl(url: string, appDir: string | null): boolean {
  try {
    const target = new URL(url);
    if (appDir) {
      if (target.protocol !== 'file:') return false;
      // Windows paths arrive percent-encoded (`Program%20Files`) and with a leading slash.
      const loaded = path.resolve(decodeURIComponent(target.pathname).replace(/^\/([A-Za-z]:)/, '$1'));
      return loaded === appDir || loaded.startsWith(appDir + path.sep);
    }
    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    return !!devServerUrl && target.origin === new URL(devServerUrl).origin;
  } catch {
    return false;
  }
}

/** Only real document/project file arguments count; Chromium/Electron flags and app dir do not. */
function fileArguments(argv: string[], workingDirectory?: string): string[] {
  const results: string[] = [];
  for (const rawArg of argv) {
    if (typeof rawArg !== 'string') continue;
    let cleaned = rawArg.trim().replace(/^["']|["']$/g, '');
    if (!cleaned || cleaned.startsWith('-') || cleaned === '.') continue;
    if (cleaned.toLowerCase().startsWith('file://')) {
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol === 'file:') {
          cleaned = decodeURIComponent(parsed.pathname).replace(/^\/([A-Za-z]:)/, '$1');
        }
      } catch {
        continue;
      }
    }
    if (!NATIVE_FILE_EXTENSIONS.test(cleaned)) continue;
    const resolved = path.isAbsolute(cleaned)
      ? path.normalize(cleaned)
      : path.resolve(workingDirectory || process.cwd(), cleaned);
    if (!results.includes(resolved)) {
      results.push(resolved);
    }
  }
  return results;
}

function sendOpenFiles(paths: string[]): void {
  if (!paths.length) return;
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoadingMainFrame() || !rendererReadyForOpenFiles) {
    for (const p of paths) {
      if (!pendingOpenFiles.includes(p)) {
        pendingOpenFiles.push(p);
      }
    }
    return;
  }
  mainWindow.webContents.send(IPC_CHANNELS.CLI_OPEN_FILES, paths);
}

function bringMainWindowToFront(stealFocus = false): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  if (stealFocus && process.platform === 'win32') {
    const wasAlwaysOnTop = mainWindow.isAlwaysOnTop();
    mainWindow.setAlwaysOnTop(true);
    mainWindow.focus();
    mainWindow.setAlwaysOnTop(wasAlwaysOnTop);
  } else {
    mainWindow.focus();
  }
}

function sendVirtualPrinterJob(payload: VirtualPrinterIncomingPayload): void {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    mainWindow.webContents.isLoadingMainFrame() ||
    !rendererReadyForVirtualJobs
  ) {
    pendingVirtualJobs = [...pendingVirtualJobs, payload];
    bringMainWindowToFront(true);
    return;
  }
  bringMainWindowToFront(true);
  mainWindow.webContents.send(IPC_CHANNELS.VIRTUAL_PRINTER_JOB_RECEIVED, payload);
}

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  sendOpenFiles(fileArguments([filePath]));
});

app.on('second-instance', (_event, commandLine, workingDirectory) => {
  if (mainWindow) {
    const wokenByVirtualPrinter = commandLine.includes('--virtual-printer-wake');
    bringMainWindowToFront(wokenByVirtualPrinter);
    if (wokenByVirtualPrinter) {
      void virtualPrinterManager?.scanSpoolDir();
    }
    // Forward CLI file paths (A2: Open with Windows / Command Line)
    sendOpenFiles(fileArguments(commandLine.slice(1), workingDirectory));
  }
});

async function createMainWindow(): Promise<void> {
  const userDataDir = app.getPath('userData');
  const documentsDir = app.getPath('documents');
  sessionStore = new SessionStore(userDataDir, documentsDir);
  virtualPrinterManager = new VirtualPrinterManager(sessionStore, userDataDir);
  void sessionStore
    .loadSettings()
    .then((savedSettings) => {
      const sanitized = sanitizeAppSettings(savedSettings);
      const retentionDays = sanitized.autoBackupRetentionDays ?? 7;
      return sessionStore.cleanupAutoBackups(retentionDays);
    })
    .catch(() => undefined);
  // Record host executable details and start spool watcher + printer sidecar without blocking UI load.
  const hostLaunchArgs = app.isPackaged ? [] : [app.getAppPath()];
  void virtualPrinterManager
    .recordHostLaunchInfo({
      execPath: process.execPath,
      args: hostLaunchArgs,
      pid: process.pid,
      processName: path.basename(process.execPath, path.extname(process.execPath)),
    })
    .catch(() => undefined);
  void virtualPrinterManager
    .startWatching((payload) => {
      sendVirtualPrinterJob(payload);
    })
    .catch(() => undefined);
  sidecar.startSidecar(process.resourcesPath);

  // Enforce strict Content Security Policy header
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self' file: blob: data:; script-src 'self' file: 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' file: 'unsafe-inline'; img-src 'self' file: data: blob:; font-src 'self' file: data:; connect-src 'self' file: blob: data: https: http: wss: ws:; worker-src 'self' file: blob:;",
        ],
      },
    });
  });

  const resolveAppIconPath = (): string | undefined => {
    const candidates = [
      path.join(__dirname, '..', '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
      path.join(__dirname, '..', '..', 'build', 'icon.png'),
      path.join(process.resourcesPath, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
      path.join(__dirname, '..', '..', 'dist', 'icon.png'),
      path.join(__dirname, '..', '..', 'public', 'icon.png'),
    ];
    return candidates.find((candidate) => fsSync.existsSync(candidate));
  };
  const appIconPath = resolveAppIconPath();

  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    title: 'PrintStudio Pro',
    backgroundColor: '#020617',
    ...(appIconPath ? { icon: appIconPath } : {}),
    webPreferences: {
      // The preload is a single CommonJS bundle (`npm run build:preload`): a sandboxed renderer
      // cannot load an ESM preload script, and silently loses window.printStudioAPI if it is tried.
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  mainWindow.webContents.setBackgroundThrottling(false);
  mainWindow.on('minimize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.setBackgroundThrottling(false);
    }
  });
  mainWindow.on('closed', () => {
    updateBackgroundTaskProgress({ active: false, percent: 0 });
  });
  mainWindow.setMenuBarVisibility(false);

  // Files given to the *first* instance (`PrintStudio.exe scan.png`, `job.prsp`, Explorer "Open with…").
  // Keep them in `pendingOpenFiles` until the renderer mounts and pulls via `CLI_CONSUME_OPEN_FILES`
  // so an early `did-finish-load` never fires before React registers its listener.
  const startupFiles = fileArguments(process.argv.slice(1));
  if (startupFiles.length) {
    for (const filePath of startupFiles) {
      if (!pendingOpenFiles.includes(filePath)) {
        pendingOpenFiles.push(filePath);
      }
    }
  }

  mainWindow.webContents.on('did-start-loading', () => {
    rendererReadyForOpenFiles = false;
    rendererReadyForVirtualJobs = false;
  });

  mainWindow.webContents.once('did-finish-load', () => {
    if (process.argv.includes('--virtual-printer-wake')) {
      bringMainWindowToFront(true);
    }
    if (rendererReadyForOpenFiles && pendingOpenFiles.length) {
      const queued = pendingOpenFiles;
      pendingOpenFiles = [];
      mainWindow?.webContents.send(IPC_CHANNELS.CLI_OPEN_FILES, queued);
    }
    if (rendererReadyForVirtualJobs && pendingVirtualJobs.length) {
      const queuedJobs = pendingVirtualJobs;
      pendingVirtualJobs = [];
      for (const jobPayload of queuedJobs) {
        mainWindow?.webContents.send(IPC_CHANNELS.VIRTUAL_PRINTER_JOB_RECEIVED, jobPayload);
      }
    }
  });

  const escapeHtml = (value: string): string =>
    value.replace(/[&<>"']/g, (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch)
    );

  const showLoadFailurePage = (title: string, details: string): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>PrintStudio Pro — Load Error</title></head>
<body style="margin:0;padding:32px;background:#020617;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;">
  <div style="max-width:680px;margin:48px auto;padding:24px;border-radius:12px;background:#0f172a;border:1px solid #334155;">
    <h1 style="margin:0 0 12px;font-size:20px;color:#f87171;">${escapeHtml(title)}</h1>
    <pre style="white-space:pre-wrap;word-break:break-word;background:#020617;padding:12px;border-radius:8px;border:1px solid #1e293b;color:#cbd5e1;font-size:13px;">${escapeHtml(details)}</pre>
  </div>
</body>
</html>`;
    void mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  };

  let retriedLoopback = false;
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || validatedURL.startsWith('data:text/html')) return;
    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    if (!retriedLoopback && devServerUrl && devServerUrl.includes('localhost')) {
      retriedLoopback = true;
      const ipv4Url = devServerUrl.replace('localhost', '127.0.0.1');
      void mainWindow?.loadURL(ipv4Url).catch(() => undefined);
      return;
    }
    showLoadFailurePage(
      'Failed to load PrintStudio Pro UI',
      `Code: ${errorCode}\nDescription: ${errorDescription}\nURL: ${validatedURL}`
    );
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    showLoadFailurePage(
      'Renderer process exited unexpectedly',
      `Reason: ${details.reason}\nExit Code: ${details.exitCode}`
    );
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  const contents = mainWindow.webContents;
  contents.on('will-navigate', (event, url) => {
    // The renderer's own folder, written out the way `packaging.test.ts` pins it for the load below.
    const appDir = devServerUrl ? null : path.dirname(path.join(__dirname, '../../dist/index.html'));
    if (!isAppUrl(url, appDir)) event.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // The guard is registered before the load, or the very navigation it exists to stop can already
  // have happened by the time the try/catch around the load is running.
  try {
    if (devServerUrl) {
      await mainWindow.loadURL(devServerUrl);
    } else {
      // `__dirname` is <resources>/dist-electron/electron once packed, so the renderer is two up.
      await mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
    }
  } catch (err) {
    showLoadFailurePage(
      'Failed to load PrintStudio Pro UI',
      err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err)
    );
  }
}

/**
 * Runs a sidecar call with a message the operator can act on: the raw pipe error alone says
 * nothing about a missing executable or a service that died on startup, which is exactly what an
 * empty printer list otherwise hides.
 */
async function withSidecarDiagnostics<TResult>(action: Promise<TResult>): Promise<TResult> {
  const blocked = sidecar.blockedReason;
  if (blocked) throw new Error(blocked);
  try {
    return await action;
  } catch (error) {
    throw new Error(sidecar.describeFailure(error));
  }
}

function applyCachedProfileOverrides(printers: PrinterInfo[]): PrinterInfo[] {
  const vpConfig = virtualPrinterManager?.getConfig();
  return printers.map((rawPrinter) => {
    const printer = enrichVirtualPrinterInfo(rawPrinter, vpConfig);
    const override = userProfileOverrides.get(printer.name);
    if (!override) return printer;
    return {
      ...printer,
      activeProfile: {
        ...printer.activeProfile,
        ...override,
        printerName: printer.name,
      },
    };
  });
}

async function listRealWindowsPrinters(): Promise<PrinterInfo[]> {
  try {
    if (!sidecar.isRunning && process.platform === 'win32') {
      sidecar.restartIfStopped();
    }
    const printers = await withSidecarDiagnostics(sidecar.listPrinters());
    lastNativeFallbackWorked = false;
    const resolved = applyCachedProfileOverrides(printers);
    lastKnownPrinters = resolved;
    return resolved;
  } catch (sidecarError) {
    if (process.platform !== 'win32') {
      throw sidecarError;
    }

    // On Windows, if PrinterService.exe has not been compiled (e.g. no .NET 8 SDK),
    // enumerate real Windows printers directly via Win32_Printer PowerShell and Chromium Spooler.
    const psPrinters = await queryWindowsPrintersViaPowerShell().catch(() => []);
    if (psPrinters.length > 0) {
      lastNativeFallbackWorked = true;
      const resolved = applyCachedProfileOverrides(psPrinters);
      lastKnownPrinters = resolved;
      return resolved;
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      const nativePrinters = await mainWindow.webContents.getPrintersAsync().catch(() => []);
      const mapped = mapElectronPrintersToPrinterInfo(nativePrinters);
      if (mapped.length > 0) {
        lastNativeFallbackWorked = true;
        const resolved = applyCachedProfileOverrides(mapped);
        lastKnownPrinters = resolved;
        return resolved;
      }
    }

    lastNativeFallbackWorked = false;
    throw sidecarError;
  }
}

let backgroundPowerSaveBlockerId: number | null = null;

function updateBackgroundTaskProgress(payload?: {
  active?: boolean;
  percent?: number;
  mode?: 'normal' | 'error' | 'paused';
}): void {
  const active = Boolean(payload?.active);
  const mode = payload?.mode ?? 'normal';
  const rawPercent = Number(payload?.percent);
  const normalized = Number.isFinite(rawPercent)
    ? Math.max(0.02, Math.min(1, rawPercent / 100))
    : 0.02;

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (active) {
      mainWindow.setProgressBar(normalized, { mode });
    } else {
      mainWindow.setProgressBar(-1);
    }
  }

  const keepAwake = active && mode !== 'error';
  if (keepAwake) {
    if (backgroundPowerSaveBlockerId === null || !powerSaveBlocker.isStarted(backgroundPowerSaveBlockerId)) {
      backgroundPowerSaveBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    }
  } else if (backgroundPowerSaveBlockerId !== null) {
    if (powerSaveBlocker.isStarted(backgroundPowerSaveBlockerId)) {
      powerSaveBlocker.stop(backgroundPowerSaveBlockerId);
    }
    backgroundPowerSaveBlockerId = null;
  }
}

function registerIpcHandlers(): void {
  ipcMain.on(IPC_CHANNELS.APP_TASK_PROGRESS, (_e, payload) => {
    updateBackgroundTaskProgress(payload ?? { active: false, percent: 0 });
  });

  ipcMain.handle(IPC_CHANNELS.PRINTER_LIST, async () => {
    return listRealWindowsPrinters();
  });

  ipcMain.handle(IPC_CHANNELS.PRINTER_STATUS_NOTE, async () => {
    if (lastNativeFallbackWorked) return null;
    return sidecar.statusNote();
  });

  ipcMain.handle(IPC_CHANNELS.PRINTER_GET_MARGINS, async (_e, request: PrinterMarginRequest) => {
    if (!request || typeof request.printerName !== 'string' || !request.printerName ||
      !Number.isFinite(request.widthMm) || !Number.isFinite(request.heightMm) ||
      request.widthMm <= 0 || request.heightMm <= 0 || request.widthMm > 2000 || request.heightMm > 2000 ||
      !['portrait','landscape'].includes(request.orientation)) throw new Error('Invalid printer margin request');
    try {
      return await withSidecarDiagnostics(sidecar.getPrinterMargins(request));
    } catch (error) {
      if (process.platform === 'win32') {
        return queryWindowsPrinterMarginsViaPowerShell(request);
      }
      throw error;
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.PRINTER_UPDATE_PROFILE,
    async (
      _e,
      payload: { printerName: string; profile: PrinterProfileSettings }
    ) => {
      const mergedProfile: PrinterProfileSettings = {
        ...payload.profile,
        printerName: payload.printerName,
      };
      userProfileOverrides.set(payload.printerName, mergedProfile);
      if (virtualPrinterManager && isPrintStudioVirtualPrinter(payload.printerName)) {
        await virtualPrinterManager.updateConfig({
          paperSize: mergedProfile.paperSize,
          ...(mergedProfile.paperWidthMm ? { paperWidthMm: mergedProfile.paperWidthMm } : {}),
          ...(mergedProfile.paperHeightMm ? { paperHeightMm: mergedProfile.paperHeightMm } : {}),
          orientation: mergedProfile.orientation,
          dpi: mergedProfile.dpi,
        });
      }
      try {
        if (sidecar.isRunning) {
          const updated = await sidecar.updateProfile(payload.printerName, mergedProfile);
          const enriched = enrichVirtualPrinterInfo(updated, virtualPrinterManager?.getConfig());
          lastKnownPrinters = lastKnownPrinters.map((p) =>
            p.name.toLowerCase() === payload.printerName.toLowerCase() ? enriched : p
          );
          return enriched;
        }
      } catch {
        // Fall back to syncing Windows DEVMODE/UserPrintTicket via PowerShell
      }
      void queueFallbackProfileSync(payload.printerName, mergedProfile);
      const cachedMatch = lastKnownPrinters.find(
        (p) => p.name.toLowerCase() === payload.printerName.toLowerCase()
      );
      if (cachedMatch) {
        const updatedCached = enrichVirtualPrinterInfo(
          {
            ...cachedMatch,
            activeProfile: {
              ...cachedMatch.activeProfile,
              ...mergedProfile,
              printerName: cachedMatch.name,
            },
          },
          virtualPrinterManager?.getConfig()
        );
        lastKnownPrinters = lastKnownPrinters.map((p) =>
          p.name.toLowerCase() === payload.printerName.toLowerCase() ? updatedCached : p
        );
        return updatedCached;
      }
      const printers = await listRealWindowsPrinters();
      const matched = printers.find(
        (p) => p.name.toLowerCase() === payload.printerName.toLowerCase()
      );
      if (matched) return matched;
      throw new Error(`Printer "${payload.printerName}" is not available`);
    }
  );

  ipcMain.handle(IPC_CHANNELS.PRINTER_SET_DEFAULT, async (_e, printerName: string) => {
    try {
      return await withSidecarDiagnostics(sidecar.setDefaultPrinter(printerName));
    } catch (error) {
      if (process.platform === 'win32') {
        return setWindowsDefaultPrinterViaPowerShell(printerName);
      }
      throw error;
    }
  });

  ipcMain.handle(IPC_CHANNELS.PRINTER_OPEN_PREFERENCES, async (_e, printerName: string) => {
    if (process.platform !== 'win32') throw new Error('Windows printer preferences are only available on Windows');
    if (typeof printerName !== 'string' || !printerName.trim()) throw new Error('A printer must be selected');
    await flushFallbackProfileSync(printerName);
    await new Promise<void>((resolve, reject) => {
      execFile('rundll32.exe', ['printui.dll,PrintUIEntry', '/e', '/n', printerName], { windowsHide: false }, (error) => {
        if (error) reject(new Error(`Could not open Windows printer preferences: ${error.message}`));
        else resolve();
      });
    });
    // Native Windows driver preferences take precedence; clear cached override so fresh driver settings load.
    userProfileOverrides.delete(printerName);
    if (sidecar.isRunning) {
      await sidecar.reloadProfile(printerName).catch(() => undefined);
    }
    return listRealWindowsPrinters();
  });

  ipcMain.handle(
    IPC_CHANNELS.PRINTER_DIAGNOSE,
    async (
      _e,
      payload: { printerName?: string; autoFixAction?: PrinterTroubleshootFixAction }
    ) => {
      const printerName = typeof payload?.printerName === 'string' ? payload.printerName.trim() : '';
      const autoFixAction = payload?.autoFixAction;

      if (autoFixAction === 'restart-sidecar' && process.platform === 'win32') {
        sidecar.forceRestart();
        await new Promise((res) => setTimeout(res, 250));
      } else if (autoFixAction === 'open-preferences' && process.platform === 'win32' && printerName) {
        await new Promise<void>((resolve) => {
          execFile('rundll32.exe', ['printui.dll,PrintUIEntry', '/e', '/n', printerName], { windowsHide: false }, () => resolve());
        });
      }

      if (printerName && isPrintStudioVirtualPrinter(printerName)) {
        return buildPrinterDiagnosticsResult({
          printerName,
          exists: true,
          isVirtual: true,
          isNetwork: false,
          status: 'Ready',
          spoolerRunning: true,
          sidecarRunning: sidecar.isRunning,
          driverName: 'PrintStudio Pro Virtual PDF Printer',
          portName: 'FILE:',
          jobsInQueue: 0,
        });
      }

      const findKnown = (list: PrinterInfo[]) =>
        list.find((p) => p.name.trim().toLowerCase() === printerName.toLowerCase());
      let cached = findKnown(lastKnownPrinters);

      if (process.platform !== 'win32') {
        return buildPrinterDiagnosticsResult({
          printerName,
          exists: Boolean(cached),
          isVirtual: cached?.isVirtual ?? false,
          isNetwork: cached?.isNetwork ?? false,
          status: cached?.status ?? 'Offline',
          spoolerRunning: false,
          sidecarRunning: sidecar.isRunning,
          portName: cached?.portName,
          driverName: cached?.driverName,
          jobsInQueue: cached?.jobsInQueue ?? 0,
        });
      }

      const diag = await diagnoseWindowsPrinterViaPowerShell(printerName, {
        sidecarRunning: sidecar.isRunning,
        autoFixAction:
          autoFixAction && autoFixAction !== 'restart-sidecar' && autoFixAction !== 'open-preferences'
            ? autoFixAction
            : undefined,
        fallbackPrinter: cached
          ? {
              exists: true,
              status: cached.status,
              isNetwork: cached.isNetwork,
              portName: cached.portName,
              driverName: cached.driverName,
              jobsInQueue: cached.jobsInQueue,
            }
          : undefined,
      });

      // Cross-verify with native sidecar if WMI/PowerShell couldn't see the queue or spooler
      if ((!diag.exists || !diag.spoolerRunning) && sidecar.isRunning && printerName) {
        try {
          const livePrinters = await sidecar.callRpc<PrinterInfo[]>('printer:list', {});
          const liveMatch = findKnown(livePrinters);
          if (liveMatch) {
            cached = liveMatch;
            return buildPrinterDiagnosticsResult({
              printerName: liveMatch.name,
              exists: true,
              isVirtual: liveMatch.isVirtual,
              isNetwork: liveMatch.isNetwork,
              status: liveMatch.status,
              spoolerRunning: true,
              sidecarRunning: sidecar.isRunning,
              portName: liveMatch.portName,
              driverName: liveMatch.driverName,
              jobsInQueue: liveMatch.jobsInQueue,
              checkDurationMs: diag.checkDurationMs,
            });
          }
        } catch {
          // Keep original diagnostic result if sidecar query fails
        }
      }

      return diag;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.PRINTER_PRINT_JOB,
    async (
      _e,
      payload: { request: PrintJobRequest; pdfBytes?: Uint8Array; pageImages?: Uint8Array[] }
    ) => {
      const targetPrinter = payload.request?.printerName || '';
      if (virtualPrinterManager && isPrintStudioVirtualPrinter(targetPrinter)) {
        return virtualPrinterManager.captureInAppPrintJob(
          payload.request,
          payload.pdfBytes,
          payload.pageImages
        );
      }

      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      // Hardware/Windows spooler dispatch only renders sheet images; skip writing unused PDF bytes to %TEMP%.
      const tempImagePaths: string[] = Array.isArray(payload.pageImages) && payload.pageImages.length > 0
        ? await Promise.all(
            payload.pageImages.map(async (rawImg, i) => {
              const isJpeg =
                rawImg.length >= 3 && rawImg[0] === 0xff && rawImg[1] === 0xd8 && rawImg[2] === 0xff;
              const ext = isJpeg ? 'jpg' : 'png';
              const imgPath = path.join(os.tmpdir(), `printstudio-page-${stamp}-${i + 1}.${ext}`);
              await fs.writeFile(imgPath, Buffer.from(rawImg));
              return imgPath;
            })
          )
        : [];
      const tempPdfPath: string | undefined =
        tempImagePaths.length === 0 && payload.pdfBytes && payload.pdfBytes.byteLength > 0
          ? await (async () => {
              const p = path.join(os.tmpdir(), `printstudio-job-${stamp}.pdf`);
              await fs.writeFile(p, Buffer.from(payload.pdfBytes!));
              return p;
            })()
          : undefined;

      try {
        const preferDirectGdi =
          process.platform === 'win32' &&
          tempImagePaths.length > 0 &&
          Boolean(payload.request?.preferDirectGdi);
        const skipCrashedXps =
          process.platform === 'win32' &&
          tempImagePaths.length > 0 &&
          sidecar.hasPrinterXpsCrashed(targetPrinter);

        if (preferDirectGdi) {
          return await printToWindowsPrinterViaPowerShell(payload.request, tempImagePaths);
        }

        if (!skipCrashedXps && !sidecar.isRunning && process.platform === 'win32') {
          sidecar.restartIfStopped();
        }
        if (!skipCrashedXps && sidecar.isRunning) {
          try {
            return await sidecar.submitPrintJob(payload.request, tempPdfPath, tempImagePaths);
          } catch (sidecarError) {
            const sidecarMessage = sidecarError instanceof Error ? sidecarError.message : String(sidecarError);
            if (/named pipe closed unexpectedly|timeout|PrintTicket|XpsDocument|FixedDocument|0xC0000/i.test(sidecarMessage)) {
              sidecar.markPrinterXpsCrashed(targetPrinter);
            }
            if (!sidecar.isRunning) {
              sidecar.restartIfStopped();
            }
            if (process.platform === 'win32' && tempImagePaths.length > 0) {
              try {
                return await printToWindowsPrinterViaPowerShell(payload.request, tempImagePaths);
              } catch (fallbackError) {
                const fallbackMessage =
                  fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
                throw new Error(
                  `چاپ از مسیر مستقیم ویندوز ناموفق بود: ${fallbackMessage} (${sidecarMessage})`
                );
              }
            }
            throw sidecarError;
          }
        }
        if (process.platform === 'win32') {
          return await printToWindowsPrinterViaPowerShell(payload.request, tempImagePaths);
        }
        return await withSidecarDiagnostics(
          sidecar.submitPrintJob(payload.request, tempPdfPath, tempImagePaths)
        );
      } finally {
        if (tempPdfPath) await fs.rm(tempPdfPath, { force: true }).catch(() => undefined);
        await Promise.all(
          tempImagePaths.map((p) => fs.rm(p, { force: true }).catch(() => undefined))
        );
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.VIRTUAL_PRINTER_GET_STATUS, async () => {
    if (!virtualPrinterManager) {
      throw new Error('Virtual printer manager is not initialized');
    }
    return virtualPrinterManager.getStatus(true);
  });

  ipcMain.handle(
    IPC_CHANNELS.VIRTUAL_PRINTER_UPDATE_CONFIG,
    async (_e, patch: Partial<VirtualPrinterConfig>) => {
      if (!virtualPrinterManager) {
        throw new Error('Virtual printer manager is not initialized');
      }
      return virtualPrinterManager.updateConfig(patch ?? {});
    }
  );

  ipcMain.handle(IPC_CHANNELS.VIRTUAL_PRINTER_INSTALL, async () => {
    if (!virtualPrinterManager) {
      throw new Error('Virtual printer manager is not initialized');
    }
    return virtualPrinterManager.install();
  });

  ipcMain.handle(IPC_CHANNELS.VIRTUAL_PRINTER_UNINSTALL, async () => {
    if (!virtualPrinterManager) {
      throw new Error('Virtual printer manager is not initialized');
    }
    return virtualPrinterManager.uninstall();
  });

  ipcMain.handle(IPC_CHANNELS.VIRTUAL_PRINTER_CONSUME_PENDING_JOBS, async () => {
    rendererReadyForVirtualJobs = true;
    await virtualPrinterManager?.scanSpoolDir().catch(() => undefined);
    if (pendingVirtualJobs.length === 0) return [];
    const queued = [...pendingVirtualJobs];
    pendingVirtualJobs = [];
    bringMainWindowToFront(true);
    return queued;
  });

  ipcMain.handle(IPC_CHANNELS.SPOOLER_LIST_JOBS, async (_e, printerName?: string) => {
    try {
      return await withSidecarDiagnostics(sidecar.listSpoolerJobs(printerName));
    } catch (error) {
      if (process.platform === 'win32') {
        return queryWindowsSpoolerJobsViaPowerShell(printerName);
      }
      throw error;
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.SPOOLER_PAUSE_JOB,
    async (
      _e,
      payload: {
        printerName: string;
        jobId: number;
        action: 'pause' | 'resume' | 'restart' | 'cancel';
        priority?: number;
      }
    ) => {
      try {
        if (sidecar.isRunning) {
          return await sidecar.controlSpoolerJob(
            payload.printerName,
            payload.jobId,
            payload.action,
            payload.priority
          );
        }
      } catch {
        // fall back to Windows PowerShell control
      }
      if (process.platform === 'win32') {
        return controlWindowsSpoolerJobViaPowerShell(
          payload.printerName,
          payload.jobId,
          payload.action
        );
      }
      return false;
    }
  );

  ipcMain.handle(IPC_CHANNELS.SPOOLER_PURGE_QUEUE, async (_e, printerName: string) => {
    try {
      if (sidecar.isRunning) {
        return await sidecar.purgeQueue(printerName);
      }
    } catch {
      // fall back to Windows PowerShell purge
    }
    if (process.platform === 'win32') {
      return purgeWindowsPrinterQueueViaPowerShell(printerName);
    }
    return false;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_WRITE_AUTOSAVE, async (_e, project: PspProjectFile) => {
    return sessionStore.writeAutoSave(project);
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_LOAD_AUTOSAVE, async () => {
    return sessionStore.readAutoSave();
  });

  ipcMain.handle(
    IPC_CHANNELS.PROJECT_SAVE_PSP,
    async (_e, payload: ProjectSaveRequest): Promise<ProjectSaveResult> => {
      if (!payload || !payload.project) {
        throw new Error('Invalid project payload');
      }
      const ensurePrspName = (raw?: string): string => {
        const clean = String(raw || '')
          .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
          .trim();
        if (!clean) return 'PrintStudio-Project.prsp';
        if (clean.toLowerCase().endsWith('.prsp')) return clean;
        if (clean.toLowerCase().endsWith('.psp')) return `${clean.slice(0, -4)}.prsp`;
        return `${clean}.prsp`;
      };

      if (
        !payload.forceDialog &&
        typeof payload.targetPath === 'string' &&
        path.isAbsolute(payload.targetPath) &&
        PROJECT_FILE_EXTENSIONS.test(payload.targetPath)
      ) {
        const resolved = path.resolve(payload.targetPath);
        await sessionStore.writePlainPspFile(resolved, payload.project);
        return {
          canceled: false,
          filePath: resolved,
          fileName: path.basename(resolved),
        };
      }

      const defaultBaseDir = path.join(app.getPath('documents'), 'PrintStudio Pro');
      await fs.mkdir(defaultBaseDir, { recursive: true }).catch(() => undefined);
      const defaultPath = path.join(defaultBaseDir, ensurePrspName(payload.defaultName));
      const dialogOpts = {
        title: 'Save Project (.prsp)',
        defaultPath,
        filters: [
          { name: 'PrintStudio Pro Project (*.prsp)', extensions: ['prsp'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      };
      const res = mainWindow
        ? await dialog.showSaveDialog(mainWindow, dialogOpts)
        : await dialog.showSaveDialog(dialogOpts);
      if (res.canceled || !res.filePath) {
        return { canceled: true };
      }
      let finalPath = path.resolve(res.filePath);
      if (!PROJECT_FILE_EXTENSIONS.test(finalPath)) {
        finalPath = `${finalPath}.prsp`;
      }
      await sessionStore.writePlainPspFile(finalPath, payload.project);
      return {
        canceled: false,
        filePath: finalPath,
        fileName: path.basename(finalPath),
      };
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.PROJECT_WRITE_DOCUMENT_BACKUP,
    async (
      _e,
      payload: { project: PspProjectFile; projectName?: string; retentionDays?: number }
    ) => {
      if (!payload?.project) {
        return {
          ok: false,
          backupDir: sessionStore.getAutoBackupDir(),
          deletedOldCount: 0,
        };
      }
      return sessionStore.writeDocumentAutoBackup(payload.project, {
        projectName: payload.projectName,
        retentionDays: payload.retentionDays,
      });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.PROJECT_CLEANUP_DOCUMENT_BACKUPS,
    async (_e, retentionDays: number) => {
      return sessionStore.cleanupAutoBackups(Number(retentionDays));
    }
  );

  ipcMain.handle(IPC_CHANNELS.PROJECT_GET_BACKUP_STATUS, async () => {
    return sessionStore.getAutoBackupStats();
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_OPEN_BACKUP_FOLDER, async () => {
    const dir = sessionStore.getAutoBackupDir();
    await fs.mkdir(dir, { recursive: true });
    const err = await shell.openPath(dir);
    return !err;
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_SAVE, async (_e, settings: AppSettings) => {
    return sessionStore.saveSettings(settings);
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_LOAD, async () => {
    return sessionStore.loadSettings();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_PRESETS_SAVE, async (_e, presets: SettingsPreset[]) => {
    return sessionStore.saveSettingsPresets(Array.isArray(presets) ? presets : []);
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_PRESETS_LOAD, async () => {
    return sessionStore.loadSettingsPresets();
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_LIST_FONTS, async (_e, forceRefresh?: boolean) => {
    return listInstalledSystemFonts(Boolean(forceRefresh));
  });

  ipcMain.handle(
    IPC_CHANNELS.SYSTEM_READ_FONT_BYTES,
    async (_e, family: unknown, bold?: unknown, italic?: unknown) => {
      if (typeof family !== 'string') return null;
      return readInstalledSystemFontBytes(family, Boolean(bold), Boolean(italic));
    }
  );

  ipcMain.handle(IPC_CHANNELS.FILE_READ_LOCAL, async (_e, filePath: unknown): Promise<LocalFilePayload> => {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new Error('Invalid file path');
    const resolved = path.resolve(filePath);
    const stats = await fs.stat(resolved);
    if (!stats.isFile()) throw new Error('Not a file');
    if (stats.size > MAX_NATIVE_FILE_BYTES) throw new Error(`File is larger than ${Math.floor(MAX_NATIVE_FILE_BYTES / (1024 * 1024))} MB`);
    const bytes = await fs.readFile(resolved);
    const extension = path.extname(resolved).slice(1).toLowerCase();
    return {
      name: path.basename(resolved),
      path: resolved,
      size: stats.size,
      mimeType: MIME_BY_EXTENSION[extension] ?? 'application/octet-stream',
      bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    };
  });

  ipcMain.handle(IPC_CHANNELS.CLI_CONSUME_OPEN_FILES, async () => {
    rendererReadyForOpenFiles = true;
    if (pendingOpenFiles.length === 0) return [];
    const queued = [...pendingOpenFiles];
    pendingOpenFiles = [];
    return queued;
  });

  ipcMain.handle(IPC_CHANNELS.CLIPBOARD_READ_IMAGE, async (): Promise<ClipboardImagePayload | null> => {
    const img = clipboard.readImage();
    if (!img || img.isEmpty()) return null;
    const png = img.toPNG();
    if (!png || png.byteLength === 0) return null;
    return {
      name: `clipboard-image-${Date.now()}.png`,
      mimeType: 'image/png',
      bytes: new Uint8Array(png.buffer, png.byteOffset, png.byteLength),
    };
  });

  ipcMain.handle(IPC_CHANNELS.CACHE_CLEAR, async () => {
    if (mainWindow) {
      await mainWindow.webContents.session.clearCache();
    }
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.LITHO_SELECT_FOLDER, async () => {
    const opts = {
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
    };
    const res = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle(
    IPC_CHANNELS.LITHO_WRITE_FILES,
    async (
      _e,
      payload: { folderPath: string; files: LithoWriteFileEntry[] }
    ): Promise<LithoWriteFilesResult> => {
      if (!payload || typeof payload.folderPath !== 'string' || !path.isAbsolute(payload.folderPath)) {
        throw new Error('مسیر پوشه خروجی معتبر نیست');
      }
      const baseDir = path.resolve(payload.folderPath);
      await fs.mkdir(baseDir, { recursive: true });
      const writtenFiles: string[] = [];

      for (const entry of Array.isArray(payload.files) ? payload.files : []) {
        const cleanName = path.basename(String(entry.fileName || '')).replace(/[\\/:*?"<>|]/g, '_');
        if (!cleanName || cleanName === '.' || cleanName === '..') {
          throw new Error(`Invalid output file name: ${entry.fileName}`);
        }
        const resolvedTarget = path.resolve(baseDir, cleanName);
        if (!resolvedTarget.startsWith(baseDir + path.sep)) {
          throw new Error(`Path traversal rejected for ${cleanName}`);
        }
        await fs.writeFile(resolvedTarget, Buffer.from(entry.bytes));
        writtenFiles.push(resolvedTarget);
      }

      return { folderPath: baseDir, writtenFiles };
    }
  );

  ipcMain.handle(IPC_CHANNELS.LITHO_PRESETS_SAVE, async (_e, presets: LithoJobPreset[]) => {
    return sessionStore.saveLithoPresets(Array.isArray(presets) ? presets : []);
  });

  ipcMain.handle(IPC_CHANNELS.LITHO_PRESETS_LOAD, async () => {
    return sessionStore.loadLithoPresets();
  });

  ipcMain.handle(IPC_CHANNELS.LITHO_PLATE_SIZES_SAVE, async (_e, sizes: LithoPlateSizePreset[]) => {
    return sessionStore.saveLithoPlateSizes(Array.isArray(sizes) ? sizes : []);
  });

  ipcMain.handle(IPC_CHANNELS.LITHO_PLATE_SIZES_LOAD, async () => {
    return sessionStore.loadLithoPlateSizes();
  });

  ipcMain.handle(IPC_CHANNELS.LITHO_HOT_FOLDER_START, async (_e, folderPath: string) => {
    if (typeof folderPath !== 'string' || !path.isAbsolute(folderPath)) {
      return { ok: false, error: 'مسیر Hot Folder معتبر نیست' };
    }
    const baseDir = path.resolve(folderPath);
    stopLithoHotFolderWatcher();
    lithoHotFolderSeenFiles.clear();

    const scanFolder = async () => {
      try {
        const entries = await fs.readdir(baseDir, { withFileTypes: true });
        for (const ent of entries) {
          if (!ent.isFile() || !NATIVE_FILE_EXTENSIONS.test(ent.name) || PROJECT_FILE_EXTENSIONS.test(ent.name)) continue;
          const filePath = path.resolve(baseDir, ent.name);
          if (!filePath.startsWith(baseDir + path.sep)) continue;
          const stats = await fs.stat(filePath).catch(() => null);
          if (!stats || !stats.isFile() || stats.size === 0 || stats.size > MAX_NATIVE_FILE_BYTES) continue;
          const signature = `${filePath}:${stats.size}:${Math.floor(stats.mtimeMs)}`;
          if (lithoHotFolderSeenFiles.has(signature)) continue;
          lithoHotFolderSeenFiles.add(signature);
          const bytes = await fs.readFile(filePath).catch(() => null);
          if (!bytes || !mainWindow || mainWindow.isDestroyed()) continue;
          const payload: LithoHotFolderIncomingFile = {
            name: ent.name,
            path: filePath,
            size: stats.size,
            bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
          };
          mainWindow.webContents.send(IPC_CHANNELS.LITHO_HOT_FOLDER_FILE, payload);
        }
      } catch {
        // Ignore transient read locks while PDF is still copying
      }
    };

    try {
      await fs.mkdir(baseDir, { recursive: true });
      await scanFolder();
      lithoHotFolderWatcher = fsSync.watch(baseDir, () => {
        void scanFolder();
      });
      lithoHotFolderPollTimer = setInterval(() => {
        void scanFolder();
      }, 2500);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.LITHO_HOT_FOLDER_STOP, async () => {
    stopLithoHotFolderWatcher();
    return true;
  });

  const getDefaultImagesOutputDir = (): string => {
    return path.join(app.getPath('documents'), 'PrintStudio Pro', 'Images');
  };

  const sanitizeImageOutputName = (rawName: string): string => {
    const clean = path.basename(String(rawName || '')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
    if (!clean || clean === '.' || clean === '..') {
      throw new Error(`Invalid output file name: ${rawName}`);
    }
    return clean;
  };

  ipcMain.handle(IPC_CHANNELS.EXPORT_IMAGES_GET_DEFAULT_FOLDER, async () => {
    return getDefaultImagesOutputDir();
  });

  ipcMain.handle(IPC_CHANNELS.EXPORT_IMAGES_SELECT_FOLDER, async (_e, currentPath?: string) => {
    const fallback = getDefaultImagesOutputDir();
    const initialPath =
      typeof currentPath === 'string' && path.isAbsolute(currentPath) && fsSync.existsSync(currentPath)
        ? currentPath
        : fallback;
    await fs.mkdir(fallback, { recursive: true }).catch(() => undefined);
    const opts = {
      title: 'Select Image Export Folder',
      defaultPath: initialPath,
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
    };
    const res = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_IMAGES_CHECK_CONFLICTS,
    async (_e, payload: { folderPath: string; fileNames: string[] }): Promise<string[]> => {
      if (!payload || typeof payload.folderPath !== 'string' || !path.isAbsolute(payload.folderPath)) {
        return [];
      }
      const baseDir = path.resolve(payload.folderPath);
      if (!fsSync.existsSync(baseDir)) return [];
      const conflicts: string[] = [];
      for (const rawName of Array.isArray(payload.fileNames) ? payload.fileNames : []) {
        try {
          const cleanName = sanitizeImageOutputName(rawName);
          const resolvedTarget = path.resolve(baseDir, cleanName);
          if (!resolvedTarget.startsWith(baseDir + path.sep)) continue;
          if (fsSync.existsSync(resolvedTarget)) {
            conflicts.push(cleanName);
          }
        } catch {
          // Ignore invalid filename candidates
        }
      }
      return conflicts;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_IMAGES_WRITE_FILES,
    async (
      _e,
      payload: {
        folderPath: string;
        files: ImageExportWriteEntry[];
        overwriteMode: ImageExportOverwriteMode;
      }
    ): Promise<ImageExportWriteResult> => {
      if (!payload || typeof payload.folderPath !== 'string' || !path.isAbsolute(payload.folderPath)) {
        throw new Error('مسیر پوشه خروجی معتبر نیست');
      }
      const baseDir = path.resolve(payload.folderPath);
      await fs.mkdir(baseDir, { recursive: true });
      const writtenFiles: string[] = [];
      const skippedFiles: string[] = [];
      const mode: ImageExportOverwriteMode = payload.overwriteMode || 'overwrite';

      for (const entry of Array.isArray(payload.files) ? payload.files : []) {
        const cleanName = sanitizeImageOutputName(entry.fileName);
        let resolvedTarget = path.resolve(baseDir, cleanName);
        if (!resolvedTarget.startsWith(baseDir + path.sep)) {
          throw new Error(`Path traversal rejected for ${cleanName}`);
        }

        const exists = fsSync.existsSync(resolvedTarget);
        if (exists) {
          if (mode === 'skip') {
            skippedFiles.push(cleanName);
            continue;
          }
          if (mode === 'rename') {
            const parsed = path.parse(cleanName);
            let counter = 1;
            let candidatePath = resolvedTarget;
            while (fsSync.existsSync(candidatePath) && counter < 10000) {
              const candidateName = `${parsed.name} (${counter})${parsed.ext}`;
              candidatePath = path.resolve(baseDir, candidateName);
              counter += 1;
            }
            if (!candidatePath.startsWith(baseDir + path.sep)) {
              throw new Error(`Path traversal rejected for ${cleanName}`);
            }
            resolvedTarget = candidatePath;
          }
        }

        await fs.writeFile(resolvedTarget, Buffer.from(entry.bytes));
        writtenFiles.push(resolvedTarget);
      }

      return { folderPath: baseDir, writtenFiles, skippedFiles };
    }
  );

  ipcMain.handle(IPC_CHANNELS.EXPORT_IMAGES_OPEN_FOLDER, async (_e, folderPath: string) => {
    if (typeof folderPath !== 'string' || !path.isAbsolute(folderPath)) {
      return false;
    }
    const baseDir = path.resolve(folderPath);
    await fs.mkdir(baseDir, { recursive: true }).catch(() => undefined);
    const err = await shell.openPath(baseDir);
    return err === '';
  });
}

if (gotSingleInstanceLock) {
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    registerIpcHandlers();
    await createMainWindow();
  });
}

app.on('before-quit', () => {
  virtualPrinterManager?.markHostStopped();
});

app.on('window-all-closed', () => {
  updateBackgroundTaskProgress({ active: false, percent: 0 });
  stopLithoHotFolderWatcher();
  virtualPrinterManager?.markHostStopped();
  virtualPrinterManager?.stopWatching();
  sidecar.stopSidecar();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
