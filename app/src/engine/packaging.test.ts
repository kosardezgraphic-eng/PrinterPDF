// @vitest-environment node
/**
 * Packaging contract for the Windows build.
 *
 * `npm run build:electron` fails *silently* if the compiled main process and the paths written
 * into `package.json` / `electron-builder.yml` drift apart: the installer builds, and the app dies
 * on the user's machine. These assertions cost nothing and read only committed files, so they run
 * in the normal suite on any platform — including where Electron itself cannot be downloaded.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const json = <T,>(rel: string): T => JSON.parse(read(rel)) as T;

const pkg = json<{ main: string; type?: string; scripts: Record<string, string> }>('../../../package.json');
const electronTsconfig = json<{ compilerOptions: { outDir: string; rootDir: string; module: string } }>('../../../tsconfig.electron.json');
const builder = read('../../../electron-builder.yml');
const mainProcess = read('../../../electron/main.ts');

describe('windows packaging layout', () => {
  it('points package.json at the file tsc actually emits', () => {
    // rootDir is the repo root and both electron/ and shared/ are inputs, so the output keeps the folder.
    const emitted = path.posix.join(electronTsconfig.compilerOptions.outDir, 'electron', 'main.js');
    expect(electronTsconfig.compilerOptions.rootDir).toBe('.');
    expect(pkg.main).toBe(emitted);
  });

  it('compiles the main process to CommonJS because the repository is type:module', () => {
    expect(pkg.type).toBe('module');
    expect(electronTsconfig.compilerOptions.module).toBe('CommonJS');
    // The build therefore has to mark the output folder as CommonJS, or `require` is undefined.
    expect(read('../../../scripts/prepare-win-build.mjs')).toContain("type: 'commonjs'");
    expect(pkg.scripts['build:electron']).toContain('prepare-win-build.mjs');
  });

  it('marks dist-electron CommonJS for the dev run too, not only for packaging', () => {
    // `electron:dev` never runs the packaging pre-flight, so it needs the shim itself; otherwise
    // `electron .` starts, parses the CommonJS main process as ESM and dies before the window with
    // "exports is not defined in ES module scope" — the app simply never opens.
    const shim = read('../../../scripts/write-electron-module-shim.mjs');
    expect(shim).toContain("type: 'commonjs'");
    expect(shim).toContain('dist-electron');
    expect(pkg.scripts['electron:dev']).toContain('write-electron-module-shim.mjs');
    // Compiling the main process is the moment the shim can go stale, so it is written right after.
    expect(pkg.scripts['build:electron-main']).toContain('write-electron-module-shim.mjs');
    expect(pkg.scripts['build:electron-main'].indexOf('tsc -p tsconfig.electron.json'))
      .toBeLessThan(pkg.scripts['build:electron-main'].indexOf('write-electron-module-shim.mjs'));
    // Both dev and packaging end up going through that one compile step.
    expect(pkg.scripts['electron:dev']).toContain('build:electron-main');
    expect(pkg.scripts['build:electron']).toContain('build:electron-main');
  });

  it('resolves the renderer and the preload from the packed layout', () => {
    const mainDir = path.posix.dirname(pkg.main);
    // A sandboxed renderer can only load a bundled CommonJS preload, never a .js emitted as ESM.
    expect(mainProcess).toContain(`path.join(__dirname, 'preload.cjs')`);
    expect(mainProcess).toContain('sandbox: true');
    expect(mainProcess).toContain('contextIsolation: true');
    const preloadBuild = pkg.scripts['build:preload'];
    expect(preloadBuild).toContain('electron/preload.ts');
    expect(preloadBuild).toContain('--format=cjs');
    expect(preloadBuild).toContain('--bundle');
    expect(preloadBuild).toContain('--external:electron');
    expect(preloadBuild).toContain(path.posix.join('dist-electron', 'electron', 'preload.cjs'));
    for (const script of ['build:electron', 'build:electron:nosidecar']) {
      expect(pkg.scripts[script]).toContain('build:preload');
    }
    const index = /loadFile\(path\.join\(__dirname, '([^']+)'\)\)/.exec(mainProcess)?.[1];
    expect(path.posix.normalize(path.posix.join(mainDir, index!))).toBe('dist/index.html');
    const files = /files:\s*\n((?:\s*-\s*\S+\n)+)/.exec(builder)?.[1] ?? '';
    expect(files).toContain('dist/**/*');
    expect(files).toContain('dist-electron/**/*');   // the compiled main process, shim included
  });

  it('copies the sidecar from the folder the C# project publishes to', () => {
    expect(pkg.scripts['build:service']).toContain('-r win-x64');
    expect(pkg.scripts['build:service']).toContain('--self-contained true');
    const csproj = read('../../../printer-service/PrinterService.csproj');
    const framework = /<TargetFramework>([^<]+)</.exec(csproj)?.[1];
    const rid = /<RuntimeIdentifier>([^<]+)</.exec(csproj)?.[1];
    const from = /extraResources:\s*\n\s*-\s*from:\s*(\S+)/m.exec(builder)?.[1];
    expect(framework).toBeTruthy();
    expect(from).toBe(`printer-service/bin/Release/${framework}/${rid}/publish`);
    // Losing the sidecar must be a loud build error, never a silent runtime surprise.
    const prepare = read('../../../scripts/prepare-win-build.mjs');
    // The pre-flight refuses to package without the CommonJS preload bundle, not the tsc .js.
    expect(prepare).toContain('build:preload');
    expect(prepare).toContain("electron', 'preload.cjs'");
    expect(pkg.scripts['build:service']).toContain('dotnet publish printer-service/PrinterService.csproj');
  });

  it('embeds valid app icons and builds a Windows NSIS wizard installer with Start Menu shortcut', () => {
    const ico = readFileSync(new URL('../../../build/icon.ico', import.meta.url));
    const png = readFileSync(new URL('../../../build/icon.png', import.meta.url));
    const publicPng = readFileSync(new URL('../../../public/icon.png', import.meta.url));
    // Valid ICO header: Reserved=0 (u16 LE), Type=1 (u16 LE), ImageCount >= 5
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(5);
    // Valid PNG magic header
    expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(publicPng.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    expect(builder).toContain('icon: build/icon.ico');
    expect(builder).toContain('signAndEditExecutable: true');
    expect(builder).toContain('oneClick: false');
    expect(builder).toContain('createStartMenuShortcut: true');
    expect(builder).toContain('installerIcon: build/icon.ico');
    expect(builder).toContain('uninstallerIcon: build/icon.ico');
    expect(builder).toContain('installerHeaderIcon: build/icon.ico');
    expect(builder).toContain('ext: prsp');
    expect(mainProcess).toContain('icon: appIconPath');
    expect(mainProcess).toContain('prsp');
  });

  it('uses a relative base path so file:// packaged builds do not open a blank screen', () => {
    const viteConfig = read('../../../vite.config.ts');
    const prepare = read('../../../scripts/prepare-win-build.mjs');
    expect(viteConfig).toMatch(/base:\s*['"]\.\/['"]/);
    expect(prepare).toContain('(?:src|href)=["\']\\/assets\\/');
    expect(mainProcess).toContain("default-src 'self' file:");
  });

  it('wires NSIS installer and uninstaller hooks to provision and cleanly remove the Windows Virtual Printer without duplicates', () => {
    const nsh = read('../../../build/installer.nsh');
    const ps1 = read('../../../scripts/install-virtual-printer.ps1');
    const prepare = read('../../../scripts/prepare-win-build.mjs');

    expect(builder).toContain('include: build/installer.nsh');
    expect(builder).toContain('allowElevation: true');
    expect(builder).toContain('scripts/install-virtual-printer.ps1');

    expect(nsh).toContain('!macro customInstall');
    expect(nsh).toContain('!macro customUnInstall');
    expect(nsh).toContain('Software\\Classes\\.prsp');
    expect(nsh).toContain('PrintStudioPro.prsp');
    expect(nsh).toContain('SHChangeNotify');
    expect(nsh).toContain('${ifNot} ${isUpdated}');
    expect(nsh).toContain('Sysnative');
    expect(nsh).toContain('incoming-job.pdf');
    expect(nsh).toContain('-Uninstall');
    expect(nsh).toContain('$PLUGINSDIR\\install-virtual-printer.ps1');

    expect(ps1).toContain('Test-IsVirtualPrinterMatch');
    expect(ps1).toContain('Set-Printer');
    expect(ps1).toContain('Add-Printer');
    expect(ps1).toContain('Remove-Printer');
    expect(ps1).toContain('Remove-PrinterPort');
    expect(ps1).toContain('initialPrinters.Count -eq 1');

    expect(prepare).toContain('install-virtual-printer.ps1');
    expect(prepare).toContain('installer.nsh');
    expect(prepare).toContain('icon.ico');
    expect(prepare).toContain('icon.png');
  });
});
