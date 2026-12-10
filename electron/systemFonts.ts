import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

let cachedSystemFonts: string[] | null = null;
let cachedWindowsFontIndex: Map<string, string> | null = null;
const cachedSystemFontBytes = new Map<string, Uint8Array | null>();
const MAX_SYSTEM_FONT_BYTES = 32 * 1024 * 1024;
const SUPPORTED_FONT_EXT_RE = /\.(ttf|otf)$/i;

function execFileText(
  command: string,
  args: string[],
  timeoutMs = 8000
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(typeof stdout === 'string' ? stdout : String(stdout ?? ''));
      }
    );
  });
}

function normalizeFontNames(rawNames: string[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of rawNames) {
    for (const part of raw.split(',')) {
      const cleaned = part.trim().replace(/^["']|["']$/g, '');
      if (!cleaned || cleaned.startsWith('.')) continue;
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, cleaned);
      }
    }
  }
  return Array.from(seen.values()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  );
}

async function queryWindowsSystemFonts(): Promise<string[]> {
  const script =
    'Add-Type -AssemblyName System.Drawing; ' +
    '(New-Object System.Drawing.Text.InstalledFontCollection).Families | ' +
    'ForEach-Object { $_.Name }';
  const stdout = await execFileText('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    script,
  ]);
  return normalizeFontNames(stdout.split(/\r?\n/));
}

async function queryFcListFonts(): Promise<string[]> {
  const stdout = await execFileText('fc-list', [':', 'family']);
  return normalizeFontNames(stdout.split(/\r?\n/));
}

async function queryDarwinFonts(): Promise<string[]> {
  try {
    const viaFc = await queryFcListFonts();
    if (viaFc.length > 0) return viaFc;
  } catch {
    // Fall back to system_profiler on macOS when fontconfig is absent
  }
  const stdout = await execFileText(
    'system_profiler',
    ['SPFontsDataType', '-json'],
    12000
  );
  const parsed = JSON.parse(stdout) as {
    SPFontsDataType?: Array<{
      family?: string;
      _name?: string;
      typefaces?: Array<{ family?: string }>;
    }>;
  };
  const names: string[] = [];
  for (const font of parsed.SPFontsDataType ?? []) {
    if (font.family) names.push(font.family);
    for (const face of font.typefaces ?? []) {
      if (face.family) names.push(face.family);
    }
  }
  return normalizeFontNames(names);
}

/**
 * Enumerates font families actually installed on the host operating system.
 * Results are cached for the process lifetime unless `forceRefresh` is true.
 */
export async function listInstalledSystemFonts(
  forceRefresh = false
): Promise<string[]> {
  if (!forceRefresh && cachedSystemFonts) {
    return [...cachedSystemFonts];
  }

  let fonts: string[] = [];
  try {
    if (process.platform === 'win32') {
      fonts = await queryWindowsSystemFonts();
    } else if (process.platform === 'darwin') {
      fonts = await queryDarwinFonts();
    } else {
      fonts = await queryFcListFonts();
    }
  } catch {
    fonts = [];
  }

  if (fonts.length > 0) {
    cachedSystemFonts = fonts;
  }
  return [...fonts];
}

function isAllowedSystemFontPath(candidatePath: string): boolean {
  const resolved = path.resolve(candidatePath);
  if (!SUPPORTED_FONT_EXT_RE.test(resolved)) return false;
  const lower = resolved.toLowerCase();
  if (process.platform === 'win32') {
    const winDir = (process.env.WINDIR || 'C:\\Windows').toLowerCase();
    const localAppData = (process.env.LOCALAPPDATA || '').toLowerCase();
    return (
      lower.startsWith(path.join(winDir, 'fonts').toLowerCase() + path.sep) ||
      (Boolean(localAppData) &&
        lower.startsWith(path.join(localAppData, 'microsoft', 'windows', 'fonts').toLowerCase() + path.sep))
    );
  }
  const home = os.homedir();
  const allowedPrefixes = [
    '/usr/share/fonts/',
    '/usr/local/share/fonts/',
    '/Library/Fonts/',
    '/System/Library/Fonts/',
    path.join(home, '.fonts') + path.sep,
    path.join(home, '.local', 'share', 'fonts') + path.sep,
    path.join(home, 'Library', 'Fonts') + path.sep,
  ];
  return allowedPrefixes.some((prefix) => resolved.startsWith(prefix));
}

function parseWindowsFontRegistryEntry(regName: string): { family: string; bold: boolean; italic: boolean } | null {
  const cleaned = regName.replace(/\s*\((TrueType|OpenType)\)\s*$/i, '').trim();
  if (!cleaned || cleaned.includes('&')) return null;
  let rest = cleaned;
  let bold = false;
  let italic = false;
  let changed = true;
  while (changed) {
    changed = false;
    if (/\s+(Bold Italic|Bold Oblique)$/i.test(rest)) {
      bold = true;
      italic = true;
      rest = rest.replace(/\s+(Bold Italic|Bold Oblique)$/i, '').trim();
      changed = true;
    } else if (/\s+Bold$/i.test(rest)) {
      bold = true;
      rest = rest.replace(/\s+Bold$/i, '').trim();
      changed = true;
    } else if (/\s+(Italic|Oblique)$/i.test(rest)) {
      italic = true;
      rest = rest.replace(/\s+(Italic|Oblique)$/i, '').trim();
      changed = true;
    }
  }
  if (!rest) return null;
  return { family: rest, bold, italic };
}

async function getWindowsFontIndex(): Promise<Map<string, string>> {
  if (cachedWindowsFontIndex) return cachedWindowsFontIndex;
  const map = new Map<string, string>();
  const script =
    '$rows = @(); ' +
    'foreach ($reg in @("HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts", "HKCU:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts")) { ' +
    '  if (Test-Path $reg) { ' +
    '    $props = Get-ItemProperty $reg; ' +
    '    foreach ($p in $props.PSObject.Properties) { ' +
    '      if ($p.Name -notlike "PS*" -and $p.Value -is [string]) { ' +
    '        $rows += [PSCustomObject]@{ name = $p.Name; file = $p.Value } ' +
    '      } ' +
    '    } ' +
    '  } ' +
    '}; ' +
    '$rows | ConvertTo-Json -Compress';
  try {
    const stdout = await execFileText('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      script,
    ]);
    const trimmed = stdout.trim();
    if (!trimmed) {
      cachedWindowsFontIndex = map;
      return map;
    }
    const parsed = JSON.parse(trimmed) as
      | Array<{ name?: string; file?: string }>
      | { name?: string; file?: string };
    const entries = Array.isArray(parsed) ? parsed : [parsed];
    const winFontsDir = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
    for (const entry of entries) {
      if (!entry.name || !entry.file) continue;
      const meta = parseWindowsFontRegistryEntry(entry.name);
      if (!meta) continue;
      const fullPath = path.isAbsolute(entry.file)
        ? entry.file
        : path.join(winFontsDir, entry.file);
      if (!isAllowedSystemFontPath(fullPath)) continue;
      const key = `${meta.family.toLowerCase()}|${meta.bold ? 1 : 0}|${meta.italic ? 1 : 0}`;
      if (!map.has(key)) {
        map.set(key, fullPath);
      }
    }
  } catch {
    // Ignore registry query failures and fall back cleanly
  }
  cachedWindowsFontIndex = map;
  return map;
}

async function resolveSystemFontFile(family: string, bold: boolean, italic: boolean): Promise<string | null> {
  const safeFamily = family.trim().replace(/^["']|["']$/g, '');
  if (!safeFamily || safeFamily.length > 120) return null;

  if (process.platform === 'win32') {
    const index = await getWindowsFontIndex();
    const base = safeFamily.toLowerCase();
    const candidates = [
      `${base}|${bold ? 1 : 0}|${italic ? 1 : 0}`,
      `${base}|${bold ? 1 : 0}|0`,
      `${base}|0|${italic ? 1 : 0}`,
      `${base}|0|0`,
    ];
    for (const key of candidates) {
      const hit = index.get(key);
      if (hit) return hit;
    }
    return null;
  }

  try {
    const pattern = `${safeFamily.replace(/[:=\\]/g, '')}:weight=${bold ? 'bold' : 'regular'}:slant=${italic ? 'italic' : 'roman'}`;
    const stdout = await execFileText('fc-match', ['-f', '%{file}\n', pattern], 4000);
    const matchedPath = stdout.split(/\r?\n/)[0]?.trim();
    if (!matchedPath || !isAllowedSystemFontPath(matchedPath)) return null;
    // Ensure fc-match actually matched a font whose name relates to the requested family
    const fcFamily = (await execFileText('fc-match', ['-f', '%{family}\n', pattern], 4000))
      .split(/\r?\n/)[0]
      ?.trim()
      .toLowerCase();
    if (fcFamily && !fcFamily.split(',').some((part) => part.trim() === safeFamily.toLowerCase())) {
      return null;
    }
    return matchedPath;
  } catch {
    return null;
  }
}

export async function readInstalledSystemFontBytes(
  family: string,
  bold = false,
  italic = false
): Promise<Uint8Array | null> {
  const safeFamily = family.trim();
  if (!safeFamily) return null;
  const cacheKey = `${safeFamily.toLowerCase()}|${bold ? 1 : 0}|${italic ? 1 : 0}`;
  if (cachedSystemFontBytes.has(cacheKey)) {
    const cached = cachedSystemFontBytes.get(cacheKey);
    return cached ? new Uint8Array(cached) : null;
  }

  let bytes: Uint8Array | null = null;
  try {
    const fontPath = await resolveSystemFontFile(safeFamily, bold, italic);
    if (fontPath && isAllowedSystemFontPath(fontPath)) {
      const stats = await fs.stat(fontPath);
      if (stats.isFile() && stats.size > 0 && stats.size <= MAX_SYSTEM_FONT_BYTES) {
        const raw = await fs.readFile(fontPath);
        bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      }
    }
  } catch {
    bytes = null;
  }

  if (cachedSystemFontBytes.size > 128) cachedSystemFontBytes.clear();
  cachedSystemFontBytes.set(cacheKey, bytes);
  return bytes ? new Uint8Array(bytes) : null;
}
