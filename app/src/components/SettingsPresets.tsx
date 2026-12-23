import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  KeyRound,
  Layers,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useAppStore, type SettingsPresetEditError } from '../store/useAppStore';
import {
  buildSheetPresetRows,
  collectPresetFolders,
  collectPresetTags,
  filterPresetRows,
  groupPresetRowsByFolder,
  PRESET_UNCATEGORIZED_FOLDER,
  type SheetPresetRow,
} from '../engine/sheetPresets';
import {
  formatShortcut,
  isAssignableShortcut,
  parsePresetTagsInput,
  SHEET_DEFAULT_PRESET_SHORTCUT,
} from '@shared/models';

/**
 * Sheet profiles: a stored page setup, and the reset that undoes it.
 *
 * A profile captures what happens to the *sheet* — imposition and placement, colour and effects,
 * watermark, page numbering — and nothing of the application's own preferences. That limit is the whole
 * point of the design: switching a profile on a loaded job is a press change, and an operator must not
 * lose their language, unit or tariff settings because they picked the layout they use every morning.
 *
 * The list always starts with one built-in row, «Shipped defaults», which is not stored anywhere: it is
 * the reset action with the `Alt+F6` chord on it. That is what makes the shortcut and the list the same
 * feature instead of two ways to do one thing, and it is why that entry cannot be renamed or deleted.
 *
 * Every other row is a single click to apply, and an explicit **edit** button that opens the four things
 * that need room — rename, the chord recorder, re-capturing today's sheet, delete. A list where every row
 * is a form is how a quick-access list stops being quick.
 */

const errorHint: Record<SettingsPresetEditError, [string, string]> = {
  'unknown-id': ['این پروفایل دیگر وجود ندارد', 'That profile is no longer stored'],
  'empty-name': ['نام نمی‌تواند خالی باشد', 'The name cannot be empty'],
  'duplicate-name': ['این نام قبلاً استفاده شده است', 'That name is already taken'],
  builtin: ['پروفایل پیش‌فرض قابل ویرایش یا حذف نیست', 'The defaults entry cannot be edited or deleted'],
  'bad-shortcut': ['ترکیب مجاز نیست: از Alt+F1..F12 یا ترکیب‌های Alt / Ctrl+Alt / Ctrl+Shift با حرف یا عدد استفاده کنید', 'Not an allowed chord: use Alt+F1–F12 or modifier combos (Alt, Ctrl+Alt, Ctrl+Shift) with a letter/digit'],
  'reserved-shortcut': ['این کلید برای پیش‌فرض رزرو شده است', 'That chord belongs to the defaults entry'],
  'duplicate-shortcut': ['این کلید به پروفایل دیگری اختصاص دارد', 'Another profile already uses that chord'],
};

/** A `<kbd>`-style chord chip, or a muted "none". */
function ShortcutChip({ shortcut, isFa }: { shortcut: string; isFa: boolean }) {
  if (!shortcut) return <span className="text-[10px] text-slate-500">{isFa ? 'بدون کلید' : 'no key'}</span>;
  return (
    <kbd dir="ltr" className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200">
      {shortcut}
    </kbd>
  );
}

const MODIFIER_ONLY_KEYS = new Set([
  'Control',
  'Alt',
  'Shift',
  'Meta',
  'AltGraph',
  'OS',
  'Super',
  'Hyper',
]);

const MODIFIER_ONLY_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
]);

function isModifierOnlyEvent(event: KeyboardEvent): boolean {
  return MODIFIER_ONLY_KEYS.has(event.key) || (Boolean(event.code) && MODIFIER_ONLY_CODES.has(event.code));
}

function formatHeldModifiers(event: KeyboardEvent): string {
  const mods: string[] = [];
  if (event.ctrlKey || event.key === 'Control' || event.code === 'ControlLeft' || event.code === 'ControlRight') mods.push('Ctrl');
  if (event.altKey || event.key === 'Alt' || event.key === 'AltGraph' || event.code === 'AltLeft' || event.code === 'AltRight') mods.push('Alt');
  if (event.shiftKey || event.key === 'Shift' || event.code === 'ShiftLeft' || event.code === 'ShiftRight') mods.push('Shift');
  if (event.metaKey || event.key === 'Meta' || event.key === 'OS' || event.code === 'MetaLeft' || event.code === 'MetaRight') mods.push('Meta');
  return mods.join('+');
}

/**
 * The "press a key to assign it" control. The capture-phase listener and the store flag are both needed:
 * the flag is what tells the application-level chord handler to stand aside, and the capture phase is
 * what keeps the browser from acting on the key being recorded.
 */
export function ShortcutRecorder({ presetId, shortcut, isFa, onNotice }: {
  presetId: string;
  shortcut: string;
  isFa: boolean;
  onNotice: (text: string) => void;
}) {
  const recording = useAppStore(state => state.shortcutRecordingFor === presetId);
  const beginRecording = useAppStore(state => state.beginShortcutRecording);
  const editSettingsPreset = useAppStore(state => state.editSettingsPreset);
  const [heldMods, setHeldMods] = useState('');

  useEffect(() => {
    if (!recording) {
      setHeldMods('');
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setHeldMods('');
        beginRecording(null);
        return;
      }
      if (isModifierOnlyEvent(event)) {
        setHeldMods(formatHeldModifiers(event));
        return;
      }
      setHeldMods('');
      beginRecording(null);
      const chord = formatShortcut(event);
      if (!chord) {
        // Bare key with no modifier: nothing to assign, and the recorder must say so rather than
        // quietly accept a shortcut that would hijack normal typing.
        onNotice(isFa ? errorHint['bad-shortcut'][0] : errorHint['bad-shortcut'][1]);
        return;
      }
      const result = editSettingsPreset(presetId, { shortcut: chord });
      if (!result.ok) onNotice(isFa ? errorHint[result.error][0] : errorHint[result.error][1]);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (isModifierOnlyEvent(event)) {
        setHeldMods(formatHeldModifiers(event));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [recording, presetId, beginRecording, editSettingsPreset, onNotice, isFa]);

  return (
    <span className="inline-flex items-center gap-1" data-shortcut-recorder={presetId}>
      <button
        type="button"
        data-shortcut-record={presetId}
        aria-pressed={recording}
        onClick={() => beginRecording(recording ? null : presetId)}
        title={isFa
          ? 'برای ثبت کلید میانبر، این را بزنید و بعد ترکیب مورد نظر را فشار دهید (Esc لغو)'
          : 'Press this, then type the chord you want for this profile (Esc cancels)'}
        className={`rounded-lg border px-2 py-1 text-[10px] font-bold cursor-pointer ${
          recording
            ? 'border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100'
            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
        }`}
      >
        {recording
          ? (heldMods ? `${heldMods}+…` : (isFa ? 'کلید را بزنید…' : 'Press a key…'))
          : (shortcut ? (isFa ? 'تغییر کلید' : 'Change key') : (isFa ? 'ثبت کلید میانبر' : 'Assign a key'))}
      </button>
      {shortcut && (
        <button
          type="button"
          data-shortcut-clear={presetId}
          aria-label={isFa ? 'برداشتن کلید میانبر' : 'Remove the chord'}
          onClick={() => {
            const result = editSettingsPreset(presetId, { shortcut: '' });
            if (!result.ok) onNotice(isFa ? errorHint[result.error][0] : errorHint[result.error][1]);
          }}
          className="rounded-lg border border-slate-300 p-1 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="h-3 w-3" />
        </button>
      )}
      <span className="text-[9px] leading-3 text-slate-500">
        {isFa ? 'Alt+F1..F12 یا ترکیب Alt / Ctrl+Alt / Ctrl+Shift' : 'Alt+F1–F12 or modifier combos (Ctrl+Alt / Alt+Shift)'}
      </span>
    </span>
  );
}

/** Quick access, from the ribbon: the defaults entry, then one click per profile. */
export function SettingsPresetMenu({ compact = false }: { compact?: boolean } = {}) {
  const presets = useAppStore(state => state.settingsPresets);
  const language = useAppStore(state => state.settings.language);
  const applySettingsPreset = useAppStore(state => state.applySettingsPreset);
  const saveSettingsPreset = useAppStore(state => state.saveSettingsPreset);
  const beginEditPreset = useAppStore(state => state.beginEditPreset);
  const setModalState = useAppStore(state => state.setModalState);
  const [open, setOpen] = useState(false);
  const [menuFolder, setMenuFolder] = useState<string>('all');
  const [menuTag, setMenuTag] = useState<string | null>(null);
  const host = useRef<HTMLDivElement | null>(null);
  const isFa = language === 'fa';

  const rows = useMemo(() => buildSheetPresetRows(presets, isFa), [presets, isFa]);
  const folders = useMemo(() => collectPresetFolders(rows), [rows]);
  const tags = useMemo(() => collectPresetTags(rows), [rows]);
  const hasCategories = folders.length > 0 || tags.length > 0;
  const hasUncategorized = useMemo(
    () => rows.some((row) => !row.builtin && !row.folder),
    [rows]
  );

  useEffect(() => {
    if (
      menuFolder !== 'all' &&
      menuFolder !== PRESET_UNCATEGORIZED_FOLDER &&
      !folders.some((f) => f.toLowerCase() === menuFolder.toLowerCase())
    ) {
      setMenuFolder('all');
    } else if (menuFolder === PRESET_UNCATEGORIZED_FOLDER && !hasUncategorized) {
      setMenuFolder('all');
    }
  }, [folders, hasUncategorized, menuFolder]);

  useEffect(() => {
    if (menuTag && !tags.some((t) => t.toLowerCase() === menuTag.toLowerCase())) {
      setMenuTag(null);
    }
  }, [tags, menuTag]);

  const filteredRows = useMemo(
    () => filterPresetRows(rows, { folder: menuFolder, tag: menuTag }),
    [rows, menuFolder, menuTag]
  );
  const groups = useMemo(
    () => groupPresetRowsByFolder(filteredRows, isFa),
    [filteredRows, isFa]
  );

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!host.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={host} className="relative">
      <button
        type="button"
        data-preset-menu-trigger
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        title={isFa ? 'پروفایل‌های تنظیمات شیت' : 'Saved sheet profiles'}
        className={
          compact
            ? 'flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-[10px] font-semibold text-slate-700 transition hover:border-violet-400 hover:bg-violet-50 hover:text-violet-700 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap shrink-0'
            : 'flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 transition hover:border-violet-400 hover:bg-violet-50 hover:text-violet-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap shrink-0'
        }
      >
        <Layers
          className={
            compact
              ? 'h-3 w-3 text-violet-600 dark:text-violet-400 shrink-0'
              : 'h-4 w-4 text-violet-600 dark:text-violet-400 shrink-0'
          }
          aria-hidden="true"
        />
        <span>{isFa ? 'پروفایل شیت' : 'Profiles'}</span>
        <ChevronDown className="h-3 w-3 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
      </button>
      {open && (
        <div
          data-preset-menu
          dir={isFa ? 'rtl' : 'ltr'}
          className="absolute z-50 mt-1 w-96 rounded-xl border border-slate-200 bg-white p-2 text-xs text-slate-800 shadow-2xl dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        >
          <div className="mb-1 px-1 text-[10px] font-bold text-slate-500 dark:text-slate-400">
            {isFa ? 'چیدمان شیت — با یک کلیک یا کلید میانبرش' : 'Sheet setup — one click, or its chord'}
          </div>
          {hasCategories && (
            <div className="mb-1.5 flex flex-wrap items-center gap-1 border-b border-slate-100 px-1 pb-1.5 dark:border-slate-800">
              {folders.length > 0 && (
                <>
                  <button
                    type="button"
                    data-preset-menu-folder="all"
                    onClick={() => setMenuFolder('all')}
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer ${
                      menuFolder === 'all'
                        ? 'bg-violet-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                  >
                    {isFa ? 'همه' : 'All'}
                  </button>
                  {folders.map((folder) => (
                    <button
                      key={folder}
                      type="button"
                      data-preset-menu-folder={folder}
                      onClick={() => setMenuFolder((prev) => (prev === folder ? 'all' : folder))}
                      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer ${
                        menuFolder === folder
                          ? 'bg-violet-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Folder className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                      <span className="max-w-[90px] truncate">{folder}</span>
                    </button>
                  ))}
                  {hasUncategorized && (
                    <button
                      type="button"
                      data-preset-menu-folder={PRESET_UNCATEGORIZED_FOLDER}
                      onClick={() =>
                        setMenuFolder((prev) =>
                          prev === PRESET_UNCATEGORIZED_FOLDER ? 'all' : PRESET_UNCATEGORIZED_FOLDER
                        )
                      }
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer ${
                        menuFolder === PRESET_UNCATEGORIZED_FOLDER
                          ? 'bg-violet-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                      }`}
                    >
                      {isFa ? 'بدون پوشه' : 'Uncategorized'}
                    </button>
                  )}
                </>
              )}
              {tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  data-preset-menu-tag={tag}
                  onClick={() => setMenuTag((prev) => (prev === tag ? null : tag))}
                  className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[9px] font-semibold cursor-pointer ${
                    menuTag === tag
                      ? 'border-sky-500 bg-sky-600 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-sky-300 hover:text-sky-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Tag className="h-2 w-2 shrink-0" aria-hidden="true" />
                  <span className="max-w-[80px] truncate">{tag}</span>
                </button>
              ))}
            </div>
          )}
          <div className="mb-1 max-h-64 overflow-y-auto space-y-1">
            {filteredRows.length === 0 ? (
              <div className="px-2 py-3 text-center text-[11px] text-slate-500 dark:text-slate-400">
                <p>{isFa ? 'پروفایلی با این فیلتر پیدا نشد.' : 'No profiles match this filter.'}</p>
                <button
                  type="button"
                  onClick={() => { setMenuFolder('all'); setMenuTag(null); }}
                  className="mt-1 text-[10px] font-semibold text-violet-600 hover:underline dark:text-violet-400 cursor-pointer"
                >
                  {isFa ? 'پاک کردن فیلتر' : 'Clear filter'}
                </button>
              </div>
            ) : (
              groups.map((group) => {
                const showHeader = !group.isBuiltin && (folders.length > 0 || !group.isUncategorized);
                return (
                  <div key={group.key}>
                    {showHeader && (
                      <div className="flex items-center gap-1 px-2 pt-1 pb-0.5 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                        <Folder className="h-3 w-3 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                        <span className="truncate">{group.label}</span>
                      </div>
                    )}
                    <ul className="space-y-0.5">
                      {group.rows.map((row) => (
                        <li key={row.id} className="flex items-center gap-1">
                          <button
                            type="button"
                            data-preset-apply={row.name}
                            data-preset-builtin={row.builtin ? 'true' : undefined}
                            onClick={() => { applySettingsPreset(row.id); setOpen(false); }}
                            className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                          >
                            {row.builtin
                              ? <RotateCcw className="h-3.5 w-3.5 shrink-0 text-rose-500 dark:text-rose-300" aria-hidden="true" />
                              : <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-semibold">{row.name}</span>
                              {row.summary && <span dir="ltr" className="block truncate text-[10px] text-slate-500 dark:text-slate-400">{row.summary}</span>}
                              {!row.builtin && (row.folder || row.tags.length > 0) && (
                                <span className="mt-0.5 flex flex-wrap items-center gap-1">
                                  {row.folder && (
                                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1 py-0.5 text-[9px] font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                                      <Folder className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                                      {row.folder}
                                    </span>
                                  )}
                                  {row.tags.map((tag) => (
                                    <span
                                      key={tag}
                                      className="inline-flex items-center gap-0.5 rounded bg-slate-100 px-1 py-0.5 text-[9px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                    >
                                      #{tag}
                                    </span>
                                  ))}
                                </span>
                              )}
                            </span>
                            <ShortcutChip shortcut={row.shortcut} isFa={isFa} />
                          </button>
                          {!row.builtin && (
                            <button
                              type="button"
                              data-preset-edit={row.id}
                              aria-label={isFa ? `ویرایش پروفایل ${row.name}` : `Edit the ${row.name} profile`}
                              title={isFa ? 'نام، پوشه، برچسب، کلید میانبر و حذف این پروفایل' : 'Edit name, folder, tags, shortcut or delete this profile'}
                              onClick={() => { beginEditPreset(row.id); setModalState('settings', true); setOpen(false); }}
                              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })
            )}
          </div>
          <button
            type="button"
            data-preset-save-current
            onClick={() => { saveSettingsPreset(isFa ? `پروفایل ${presets.length + 1}` : `Profile ${presets.length + 1}`); setOpen(false); }}
            className="flex w-full items-center gap-2 rounded-lg border-t border-slate-200 px-2 py-1.5 text-start text-sky-700 hover:bg-slate-100 dark:border-slate-800 dark:text-sky-300 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            {isFa ? 'ثبت چیدمان فعلی شیت به‌عنوان پروفایل' : 'Save the current sheet setup as a profile'}
          </button>
        </div>
      )}
    </div>
  );
}

/** The managing half: apply in one click, organize with folders/tags, and edit rename, category, chord, re-capture, delete. */
export function SettingsPresetPanel() {
  const presets = useAppStore(state => state.settingsPresets);
  const language = useAppStore(state => state.settings.language);
  const applySettingsPreset = useAppStore(state => state.applySettingsPreset);
  const deleteSettingsPreset = useAppStore(state => state.deleteSettingsPreset);
  const editSettingsPreset = useAppStore(state => state.editSettingsPreset);
  const overwriteSettingsPreset = useAppStore(state => state.overwriteSettingsPreset);
  const saveSettingsPreset = useAppStore(state => state.saveSettingsPreset);
  const renamePresetFolder = useAppStore(state => state.renamePresetFolder);
  const deletePresetFolder = useAppStore(state => state.deletePresetFolder);
  const editingId = useAppStore(state => state.editingPresetId);
  const beginEditPreset = useAppStore(state => state.beginEditPreset);
  const beginShortcutRecording = useAppStore(state => state.beginShortcutRecording);
  const shortcutRecordingFor = useAppStore(state => state.shortcutRecordingFor);

  const folderListId = useId();
  const [name, setName] = useState('');
  const [newShortcut, setNewShortcut] = useState('');
  const [newFolder, setNewFolder] = useState('');
  const [newTagsInput, setNewTagsInput] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [folderDrafts, setFolderDrafts] = useState<Record<string, string>>({});
  const [tagsDrafts, setTagsDrafts] = useState<Record<string, string>>({});
  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [folderRenameDraft, setFolderRenameDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const isFa = language === 'fa';
  const rows = useMemo(() => buildSheetPresetRows(presets, isFa), [presets, isFa]);
  const allFolders = useMemo(() => collectPresetFolders(rows), [rows]);
  const allTags = useMemo(() => collectPresetTags(rows), [rows]);
  const customRows = useMemo(() => rows.filter((r) => !r.builtin), [rows]);
  const uncategorizedCount = useMemo(
    () => customRows.filter((r) => !r.folder).length,
    [customRows]
  );
  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of customRows) {
      if (!row.folder) continue;
      const key = row.folder.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [customRows]);

  const filteredRows = useMemo(
    () => filterPresetRows(rows, { folder: selectedFolder, tag: selectedTag, query: searchQuery }),
    [rows, selectedFolder, selectedTag, searchQuery]
  );
  const groups = useMemo(
    () => groupPresetRowsByFolder(filteredRows, isFa),
    [filteredRows, isFa]
  );

  const hasActiveFilter = selectedFolder !== 'all' || selectedTag !== null || searchQuery.trim().length > 0;

  useEffect(() => {
    if (
      selectedFolder !== 'all' &&
      selectedFolder !== PRESET_UNCATEGORIZED_FOLDER &&
      !allFolders.some((f) => f.toLowerCase() === selectedFolder.toLowerCase())
    ) {
      setSelectedFolder('all');
    } else if (selectedFolder === PRESET_UNCATEGORIZED_FOLDER && uncategorizedCount === 0) {
      setSelectedFolder('all');
    }
  }, [allFolders, selectedFolder, uncategorizedCount]);

  useEffect(() => {
    if (selectedTag && !allTags.some((t) => t.toLowerCase() === selectedTag.toLowerCase())) {
      setSelectedTag(null);
    }
  }, [allTags, selectedTag]);

  const NEW_PRESET_RECORDER_ID = '__new_preset__';
  const recordingNew = shortcutRecordingFor === NEW_PRESET_RECORDER_ID;
  const [newHeldMods, setNewHeldMods] = useState('');

  useEffect(() => {
    if (!recordingNew) {
      setNewHeldMods('');
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setNewHeldMods('');
        beginShortcutRecording(null);
        return;
      }
      if (isModifierOnlyEvent(event)) {
        setNewHeldMods(formatHeldModifiers(event));
        return;
      }
      setNewHeldMods('');
      beginShortcutRecording(null);
      const chord = formatShortcut(event);
      if (!chord) {
        setNotice(isFa ? errorHint['bad-shortcut'][0] : errorHint['bad-shortcut'][1]);
        return;
      }
      if (chord === SHEET_DEFAULT_PRESET_SHORTCUT) {
        setNotice(isFa ? errorHint['reserved-shortcut'][0] : errorHint['reserved-shortcut'][1]);
        return;
      }
      if (!isAssignableShortcut(chord)) {
        setNotice(isFa ? errorHint['bad-shortcut'][0] : errorHint['bad-shortcut'][1]);
        return;
      }
      setNewShortcut(chord);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (isModifierOnlyEvent(event)) {
        setNewHeldMods(formatHeldModifiers(event));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [recordingNew, beginShortcutRecording, isFa]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!confirmDelete) return;
    const timer = setTimeout(() => setConfirmDelete(null), 6000);
    return () => clearTimeout(timer);
  }, [confirmDelete]);
  useEffect(() => {
    if (!confirmReset) return;
    const timer = setTimeout(() => setConfirmReset(false), 6000);
    return () => clearTimeout(timer);
  }, [confirmReset]);

  const tagsEqual = (a: string[], b: string[]) =>
    a.length === b.length && a.every((val, idx) => val === b[idx]);

  const commitDraft = (row: SheetPresetRow) => {
    const patch: { name?: string; folder?: string; tags?: string[] } = {};
    const nameDraft = drafts[row.id];
    if (nameDraft !== undefined && nameDraft !== row.name) {
      patch.name = nameDraft;
    }
    const folderDraft = folderDrafts[row.id];
    if (folderDraft !== undefined && folderDraft.trim() !== row.folder) {
      patch.folder = folderDraft;
    }
    const tagsDraft = tagsDrafts[row.id];
    if (tagsDraft !== undefined) {
      const parsed = parsePresetTagsInput(tagsDraft);
      if (!tagsEqual(parsed, row.tags)) {
        patch.tags = parsed;
      }
    }
    if (Object.keys(patch).length === 0) return;
    const result = editSettingsPreset(row.id, patch);
    if (!result.ok) setNotice(isFa ? errorHint[result.error][0] : errorHint[result.error][1]);
  };

  const commitFolderRename = (oldFolder: string) => {
    const trimmed = folderRenameDraft.trim();
    setRenamingFolder(null);
    if (!trimmed || trimmed === oldFolder) return;
    renamePresetFolder(oldFolder, trimmed);
    if (selectedFolder.toLowerCase() === oldFolder.toLowerCase()) {
      setSelectedFolder(trimmed);
    }
  };

  const clearAllFilters = () => {
    setSelectedFolder('all');
    setSelectedTag(null);
    setSearchQuery('');
  };

  const applyRow = (row: SheetPresetRow) => {
    if (row.builtin) {
      if (!confirmReset) { setConfirmReset(true); return; }
      setConfirmReset(false);
    }
    applySettingsPreset(row.id);
  };

  const handleSaveNew = () => {
    const tags = parsePresetTagsInput(newTagsInput);
    const createdId = saveSettingsPreset(name, newShortcut || undefined, {
      folder: newFolder,
      tags,
    });
    if (createdId) {
      setName('');
      setNewShortcut('');
      setNewFolder('');
      setNewTagsInput('');
    }
  };

  const openEditRow = (row: SheetPresetRow) => {
    beginEditPreset(row.id);
    setDrafts(state => ({ ...state, [row.id]: row.name }));
    setFolderDrafts(state => ({ ...state, [row.id]: row.folder }));
    setTagsDrafts(state => ({ ...state, [row.id]: row.tags.join(', ') }));
  };

  const toggleFolderCollapse = (groupKey: string) => {
    setCollapsedFolders(state => ({ ...state, [groupKey]: !state[groupKey] }));
  };

  const renderPresetRow = (row: SheetPresetRow) => {
    const editing = editingId === row.id;
    const currentTagsDraft = tagsDrafts[row.id] ?? row.tags.join(', ');
    const parsedDraftTags = parsePresetTagsInput(currentTagsDraft);
    const draftTagKeys = new Set(parsedDraftTags.map((t) => t.toLowerCase()));
    const suggestedTags = allTags.filter((t) => !draftTagKeys.has(t.toLowerCase()));
    const currentFolderDraft = folderDrafts[row.id] ?? row.folder;

    return (
      <li
        key={row.id}
        data-preset-row={row.id}
        data-preset-editing={editing ? 'true' : undefined}
        className={`flex flex-wrap items-center gap-2 rounded-xl border px-2.5 py-1.5 ${
          editing
            ? 'border-sky-500/60 bg-sky-50/70 dark:bg-slate-800'
            : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800/70'
        }`}
      >
        <span className="min-w-0 flex-1 basis-40">
          {row.builtin ? (
            <span className="block truncate text-[11px] font-bold text-rose-700 dark:text-rose-200">{row.name}</span>
          ) : editing ? (
            <input
              type="text"
              data-preset-name={row.id}
              autoFocus
              aria-label={isFa ? `نام پروفایل ${row.name}` : `Profile name for ${row.name}`}
              value={drafts[row.id] ?? row.name}
              onChange={(event) => setDrafts(state => ({ ...state, [row.id]: event.target.value.slice(0, 80) }))}
              onKeyDown={(event) => {
                if (event.key === 'Enter') { event.preventDefault(); commitDraft(row); }
                if (event.key === 'Escape') { event.preventDefault(); setDrafts(state => ({ ...state, [row.id]: row.name })); }
              }}
              onBlur={() => commitDraft(row)}
              className="w-full rounded-lg border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-bold text-slate-900 focus:border-sky-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            />
          ) : (
            <span className="block truncate text-[11px] font-bold text-slate-900 dark:text-slate-100">{row.name}</span>
          )}
          <span dir="ltr" className="block truncate text-[10px] text-slate-500 dark:text-slate-400">
            {row.summary || (row.builtin
              ? (isFa ? 'بازنشانی افکت‌ها، حاشیه سخت‌افزاری پرینتر، میانه، چیدمان، شماره‌ها، جهت، دورو و اشکال (بدون تغییر تنظیمات محیطی)' : 'resets effects, hardware margins, gutters, layout, numbering, orientation, duplex & shapes (keeps app preferences)')
              : '')}
            {row.changedAt && !row.builtin ? ` · ${formatStamp(row.changedAt, isFa)}` : ''}
          </span>
          {!row.builtin && !editing && (row.folder || row.tags.length > 0) && (
            <span className="mt-1 flex flex-wrap items-center gap-1">
              {row.folder && (
                <button
                  type="button"
                  data-preset-row-folder={row.id}
                  onClick={() => setSelectedFolder(row.folder)}
                  className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25 cursor-pointer"
                >
                  <Folder className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  {row.folder}
                </button>
              )}
              {row.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  data-preset-row-tag={tag}
                  onClick={() => setSelectedTag((prev) => (prev === tag ? null : tag))}
                  className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-[9px] font-medium text-slate-600 hover:bg-sky-100 hover:text-sky-700 dark:bg-slate-700/70 dark:text-slate-300 dark:hover:bg-sky-500/20 dark:hover:text-sky-200 cursor-pointer"
                >
                  <Tag className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  {tag}
                </button>
              ))}
            </span>
          )}
        </span>

        <span className="flex items-center gap-1.5">
          {!editing && <ShortcutChip shortcut={row.shortcut} isFa={isFa} />}
        </span>

        <span className="flex items-center gap-1.5">
          <button
            type="button"
            data-preset-apply={row.name}
            data-reset-settings={row.builtin ? 'true' : undefined}
            onClick={() => applyRow(row)}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
              row.builtin
                ? (confirmReset
                    ? 'bg-rose-600 text-white'
                    : 'border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20')
                : 'bg-sky-600 text-white hover:bg-sky-500'
            }`}
          >
            {row.builtin
              ? (confirmReset
                  ? (isFa ? 'برای بازنشانی دوباره بزنید' : 'Press again to reset')
                  : (isFa ? 'بازنشانی به پیش‌فرض' : 'Reset to defaults'))
              : (isFa ? 'اعمال' : 'Apply')}
          </button>
          {!row.builtin && !editing && (
            <button
              type="button"
              data-preset-edit={row.id}
              onClick={() => openEditRow(row)}
              className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
              {isFa ? 'ویرایش' : 'Edit'}
            </button>
          )}
          {!row.builtin && editing && (
            <>
              <button
                type="button"
                data-preset-capture={row.id}
                title={isFa
                  ? 'چیدمان، افکت‌ها، واترمارک و شماره‌گذاری فعلی روی همین پروفایل ذخیره می‌شود (نام و کلید میانبر می‌مانند)'
                  : 'Store the current sheet setup into this profile (its name and chord stay)'}
                onClick={() => {
                  const result = overwriteSettingsPreset(row.id);
                  if (!result.ok) setNotice(isFa ? errorHint[result.error][0] : errorHint[result.error][1]);
                }}
                className="flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/50 dark:bg-emerald-500/10 dark:text-emerald-200 dark:hover:bg-emerald-500/20 cursor-pointer"
              >
                <Save className="h-3 w-3" aria-hidden="true" />
                {isFa ? 'ثبت محتوای فعلی' : 'Store current sheet'}
              </button>
              <button
                type="button"
                aria-label={isFa ? `حذف پروفایل ${row.name}` : `Delete the ${row.name} profile`}
                data-preset-delete={confirmDelete === row.id ? 'confirm' : row.id}
                onClick={() => {
                  if (confirmDelete === row.id) { deleteSettingsPreset(row.id); setConfirmDelete(null); return; }
                  setConfirmDelete(row.id);
                }}
                className={`rounded-lg border p-1 cursor-pointer ${
                  confirmDelete === row.id
                    ? 'border-rose-400 bg-rose-100 text-rose-800 dark:bg-rose-600/30 dark:text-rose-100'
                    : 'border-slate-300 text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:text-rose-300 dark:hover:bg-rose-500/15'
                }`}
              >
                {confirmDelete === row.id
                  ? <span className="px-1 text-[10px] font-bold">{isFa ? 'تأیید حذف' : 'Confirm'}</span>
                  : <Trash2 className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                data-preset-edit-done={row.id}
                onClick={() => { commitDraft(row); beginEditPreset(null); }}
                className="rounded-lg border border-slate-300 px-2 py-1 text-[10px] font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer"
              >
                {isFa ? 'پایان ویرایش' : 'Done'}
              </button>
            </>
          )}
        </span>

        {editing && (
          <div className="flex w-full flex-col gap-2 border-t border-slate-200 pt-2 dark:border-slate-700">
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-400">
                <Folder className="h-3 w-3 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                <span className="shrink-0 font-semibold">{isFa ? 'پوشه:' : 'Folder:'}</span>
                <span className="relative flex flex-1 items-center">
                  <input
                    type="text"
                    list={folderListId}
                    data-preset-folder={row.id}
                    aria-label={isFa ? `پوشه پروفایل ${row.name}` : `Folder for ${row.name}`}
                    value={currentFolderDraft}
                    placeholder={isFa ? 'مثلاً «چاپ رنگی»' : 'e.g. Color Jobs'}
                    onChange={(event) =>
                      setFolderDrafts((state) => ({ ...state, [row.id]: event.target.value.slice(0, 60) }))
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') { event.preventDefault(); commitDraft(row); }
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        setFolderDrafts((state) => ({ ...state, [row.id]: row.folder }));
                      }
                    }}
                    onBlur={() => commitDraft(row)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10px] text-slate-900 placeholder:text-slate-400 focus:border-sky-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  />
                  {currentFolderDraft && (
                    <button
                      type="button"
                      data-preset-folder-clear={row.id}
                      aria-label={isFa ? 'پاک کردن پوشه' : 'Clear folder'}
                      onClick={() => {
                        setFolderDrafts((state) => ({ ...state, [row.id]: '' }));
                        editSettingsPreset(row.id, { folder: '' });
                      }}
                      className="ms-1 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              </label>

              <label className="flex items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-400">
                <Tag className="h-3 w-3 shrink-0 text-sky-500 dark:text-sky-400" aria-hidden="true" />
                <span className="shrink-0 font-semibold">{isFa ? 'برچسب‌ها:' : 'Tags:'}</span>
                <input
                  type="text"
                  data-preset-tags={row.id}
                  aria-label={isFa ? `برچسب‌های پروفایل ${row.name}` : `Tags for ${row.name}`}
                  value={currentTagsDraft}
                  placeholder={isFa ? 'با کاما جدا کنید (مثلاً A4، فوری)' : 'Comma-separated (e.g. A4, rush)'}
                  onChange={(event) =>
                    setTagsDrafts((state) => ({ ...state, [row.id]: event.target.value.slice(0, 240) }))
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') { event.preventDefault(); commitDraft(row); }
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      setTagsDrafts((state) => ({ ...state, [row.id]: row.tags.join(', ') }));
                    }
                  }}
                  onBlur={() => commitDraft(row)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10px] text-slate-900 placeholder:text-slate-400 focus:border-sky-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
            </div>

            {(parsedDraftTags.length > 0 || suggestedTags.length > 0) && (
              <div className="flex flex-wrap items-center gap-1">
                {parsedDraftTags.map((tag) => (
                  <button
                    key={`rm-${tag}`}
                    type="button"
                    onClick={() => {
                      const next = parsedDraftTags.filter((t) => t.toLowerCase() !== tag.toLowerCase());
                      setTagsDrafts((state) => ({ ...state, [row.id]: next.join(', ') }));
                      editSettingsPreset(row.id, { tags: next });
                    }}
                    title={isFa ? `حذف برچسب ${tag}` : `Remove tag ${tag}`}
                    className="inline-flex items-center gap-1 rounded-md bg-sky-100 px-1.5 py-0.5 text-[9px] font-semibold text-sky-800 hover:bg-rose-100 hover:text-rose-700 dark:bg-sky-500/20 dark:text-sky-200 dark:hover:bg-rose-500/20 dark:hover:text-rose-200 cursor-pointer"
                  >
                    <span>#{tag}</span>
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                  </button>
                ))}
                {suggestedTags.slice(0, 6).map((tag) => (
                  <button
                    key={`add-${tag}`}
                    type="button"
                    onClick={() => {
                      const next = [...parsedDraftTags, tag];
                      setTagsDrafts((state) => ({ ...state, [row.id]: next.join(', ') }));
                      editSettingsPreset(row.id, { tags: next });
                    }}
                    className="inline-flex items-center gap-0.5 rounded-md border border-dashed border-slate-300 px-1.5 py-0.5 text-[9px] font-medium text-slate-600 hover:border-sky-400 hover:text-sky-700 dark:border-slate-600 dark:text-slate-400 dark:hover:border-sky-400 dark:hover:text-sky-300 cursor-pointer"
                  >
                    <span>+ {tag}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-1.5 dark:border-slate-700/70">
              <span className="flex items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-400">
                <KeyRound className="h-3 w-3 shrink-0 text-amber-500 dark:text-amber-300" aria-hidden="true" />
                {isFa ? 'کلید میانبر این پروفایل:' : 'Chord for this profile:'}
                <ShortcutChip shortcut={row.shortcut} isFa={isFa} />
              </span>
              <ShortcutRecorder presetId={row.id} shortcut={row.shortcut} isFa={isFa} onNotice={setNotice} />
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="mt-3 max-h-[48vh] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/40" data-preset-panel>
      <datalist id={folderListId}>
        {allFolders.map((folder) => (
          <option key={folder} value={folder} />
        ))}
      </datalist>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-xs font-extrabold text-slate-800 dark:text-slate-200">
          <Layers className="h-4 w-4 text-violet-600 dark:text-violet-400" />
          {isFa ? 'پروفایل‌های تنظیمات چاپ' : 'Print setup profiles'}
        </h3>
        <span className="text-[10px] text-slate-500">
          {isFa ? 'فقط تنظیمات خروجی چاپ؛ بدون تنظیمات محیط نرم‌افزار' : 'Print output only — no application preferences'}
        </span>
      </div>

      <p className="mb-3 text-[11px] leading-5 text-slate-600 dark:text-slate-400">
        {isFa
          ? 'هر پروفایل تنظیمات اعمال‌شده روی شیت را نگه می‌دارد: افکت‌ها، اندازه مارجین، اندازه میانه‌ها، خطوط راهنما، چیدمان سفارشی، شماره صفحه و شماره بخش‌ها، جهت صفحه، پشت و رو بودن و واترمارک. تنظیمات محیطی نرم‌افزار (زبان، تم، واحد، تقویم، تعرفه و پیش‌نمایش) جزو پروفایل و بازنشانی نیستند.'
          : 'A profile stores sheet setup: effects, margins, gutters, ruler guides, custom layout, page & section numbering, page orientation, duplex mode, and watermark. Application environment preferences (language, theme, UI units, calendar, tariffs and preview) are untouched.'}
      </p>

      <div className={`mb-3 flex flex-col gap-3 ${customRows.length > 0 ? 'sm:flex-row' : ''}`}>
        {customRows.length > 0 && (
          <aside
            data-preset-sidebar
            aria-label={isFa ? 'دسته‌بندی پروفایل‌ها' : 'Preset categories'}
            className="shrink-0 space-y-2.5 rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-700/80 dark:bg-slate-900/60 sm:w-44"
          >
            <div>
              <div className="mb-1 flex items-center justify-between px-1 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                <span>{isFa ? 'پوشه‌ها' : 'Folders'}</span>
                {hasActiveFilter && (
                  <button
                    type="button"
                    data-preset-clear-filters
                    onClick={clearAllFilters}
                    className="text-[9px] font-semibold text-violet-600 hover:underline dark:text-violet-400 cursor-pointer"
                  >
                    {isFa ? 'همه' : 'Reset'}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1 sm:flex-col">
                <button
                  type="button"
                  data-preset-folder-filter="all"
                  onClick={() => setSelectedFolder('all')}
                  className={`flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                    selectedFolder === 'all'
                      ? 'bg-violet-600 text-white'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="truncate">{isFa ? 'همه پروفایل‌ها' : 'All presets'}</span>
                  <span className={`text-[10px] ${selectedFolder === 'all' ? 'text-violet-100' : 'text-slate-400'}`}>
                    {customRows.length}
                  </span>
                </button>

                {allFolders.map((folder) => {
                  const isActive = selectedFolder.toLowerCase() === folder.toLowerCase();
                  const count = folderCounts.get(folder.toLowerCase()) ?? 0;
                  const isRenaming = renamingFolder === folder;

                  if (isRenaming) {
                    return (
                      <div key={folder} className="flex items-center gap-1 px-1">
                        <input
                          type="text"
                          data-preset-folder-rename-input={folder}
                          autoFocus
                          value={folderRenameDraft}
                          onChange={(event) => setFolderRenameDraft(event.target.value.slice(0, 60))}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') { event.preventDefault(); commitFolderRename(folder); }
                            if (event.key === 'Escape') { event.preventDefault(); setRenamingFolder(null); }
                          }}
                          onBlur={() => commitFolderRename(folder)}
                          className="min-w-0 flex-1 rounded-md border border-violet-400 bg-white px-1.5 py-0.5 text-[10px] text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                    );
                  }

                  return (
                    <div
                      key={folder}
                      className={`group flex items-center gap-0.5 rounded-lg pe-1 ${
                        isActive
                          ? 'bg-violet-600 text-white'
                          : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      <button
                        type="button"
                        data-preset-folder-filter={folder}
                        onClick={() => setSelectedFolder(folder)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1 text-start text-[11px] font-semibold cursor-pointer"
                      >
                        <Folder
                          className={`h-3 w-3 shrink-0 ${isActive ? 'text-violet-100' : 'text-amber-500 dark:text-amber-400'}`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{folder}</span>
                        <span className={`ms-auto text-[10px] ${isActive ? 'text-violet-100' : 'text-slate-400'}`}>
                          {count}
                        </span>
                      </button>
                      <button
                        type="button"
                        data-preset-folder-rename={folder}
                        aria-label={isFa ? `تغییر نام پوشه ${folder}` : `Rename folder ${folder}`}
                        title={isFa ? 'تغییر نام پوشه' : 'Rename folder'}
                        onClick={(event) => {
                          event.stopPropagation();
                          setRenamingFolder(folder);
                          setFolderRenameDraft(folder);
                        }}
                        className={`rounded p-0.5 opacity-70 hover:opacity-100 cursor-pointer ${
                          isActive ? 'text-violet-100 hover:bg-violet-500' : 'text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200'
                        }`}
                      >
                        <Pencil className="h-2.5 w-2.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        data-preset-folder-delete={folder}
                        aria-label={isFa ? `حذف پوشه ${folder}` : `Remove folder ${folder}`}
                        title={isFa ? 'حذف پوشه (پروفایل‌ها حفظ می‌شوند)' : 'Remove folder (presets stay uncategorized)'}
                        onClick={(event) => {
                          event.stopPropagation();
                          deletePresetFolder(folder);
                          if (selectedFolder.toLowerCase() === folder.toLowerCase()) {
                            setSelectedFolder('all');
                          }
                        }}
                        className={`rounded p-0.5 opacity-70 hover:opacity-100 cursor-pointer ${
                          isActive ? 'text-violet-100 hover:bg-rose-500' : 'text-slate-400 hover:bg-rose-100 hover:text-rose-600 dark:hover:bg-rose-500/20 dark:hover:text-rose-300'
                        }`}
                      >
                        <Trash2 className="h-2.5 w-2.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}

                {uncategorizedCount > 0 && allFolders.length > 0 && (
                  <button
                    type="button"
                    data-preset-folder-filter={PRESET_UNCATEGORIZED_FOLDER}
                    onClick={() => setSelectedFolder(PRESET_UNCATEGORIZED_FOLDER)}
                    className={`flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium cursor-pointer ${
                      selectedFolder === PRESET_UNCATEGORIZED_FOLDER
                        ? 'bg-violet-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="truncate">{isFa ? 'بدون پوشه' : 'Uncategorized'}</span>
                    <span
                      className={`text-[10px] ${
                        selectedFolder === PRESET_UNCATEGORIZED_FOLDER ? 'text-violet-100' : 'text-slate-400'
                      }`}
                    >
                      {uncategorizedCount}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {allTags.length > 0 && (
              <div className="border-t border-slate-100 pt-2 dark:border-slate-800">
                <div className="mb-1 px-1 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                  {isFa ? 'برچسب‌ها' : 'Tags'}
                </div>
                <div className="flex flex-wrap gap-1">
                  {allTags.map((tag) => {
                    const isActive = selectedTag?.toLowerCase() === tag.toLowerCase();
                    return (
                      <button
                        key={tag}
                        type="button"
                        data-preset-tag-filter={tag}
                        onClick={() => setSelectedTag((prev) => (prev === tag ? null : tag))}
                        className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium cursor-pointer ${
                          isActive
                            ? 'border-sky-600 bg-sky-600 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-sky-300 hover:text-sky-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-sky-500/50 dark:hover:text-sky-200'
                        }`}
                      >
                        <Tag className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                        <span className="max-w-[110px] truncate">{tag}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>
        )}

        <div className="min-w-0 flex-1 space-y-2">
          {customRows.length > 0 && (
            <div className="relative">
              <Search
                className={`pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 ${
                  isFa ? 'right-2.5' : 'left-2.5'
                }`}
                aria-hidden="true"
              />
              <input
                type="text"
                data-preset-search
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={
                  isFa
                    ? 'جستجو در نام، پوشه یا برچسب پروفایل‌ها…'
                    : 'Search presets by name, folder, or tag…'
                }
                aria-label={isFa ? 'جستجو در پروفایل‌ها' : 'Search presets'}
                className={`w-full rounded-xl border border-slate-200 bg-white py-1.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-violet-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-100 ${
                  isFa ? 'pr-8 pl-7' : 'pl-8 pr-7'
                }`}
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label={isFa ? 'پاک کردن جستجو' : 'Clear search'}
                  onClick={() => setSearchQuery('')}
                  className={`absolute top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200 cursor-pointer ${
                    isFa ? 'left-2' : 'right-2'
                  }`}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )}

          {filteredRows.length === 0 ? (
            <div
              data-preset-empty-filter
              className="rounded-xl border border-dashed border-slate-300 bg-white px-3 py-5 text-center text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-400"
            >
              <p>{isFa ? 'هیچ پروفایلی با فیلتر انتخابی پیدا نشد.' : 'No presets match the current folder, tag, or search filter.'}</p>
              <button
                type="button"
                onClick={clearAllFilters}
                className="mt-2 rounded-lg border border-violet-300 bg-violet-50 px-2.5 py-1 text-[10px] font-bold text-violet-700 hover:bg-violet-100 dark:border-violet-500/40 dark:bg-violet-500/10 dark:text-violet-300 cursor-pointer"
              >
                {isFa ? 'نمایش همه پروفایل‌ها' : 'Clear filters'}
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {groups.map((group) => {
                const showGroupHeader = !group.isBuiltin && allFolders.length > 0;
                const containsEditingRow = group.rows.some((r) => r.id === editingId);
                const isCollapsed = showGroupHeader && Boolean(collapsedFolders[group.key]) && !containsEditingRow;

                return (
                  <div key={group.key}>
                    {showGroupHeader && (
                      <button
                        type="button"
                        data-preset-folder-group={group.folder || PRESET_UNCATEGORIZED_FOLDER}
                        aria-expanded={!isCollapsed}
                        onClick={() => toggleFolderCollapse(group.key)}
                        className="mb-1 flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-start text-[10px] font-bold text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800/70 cursor-pointer"
                      >
                        {isCollapsed ? (
                          <ChevronRight className={`h-3 w-3 shrink-0 ${isFa ? 'rotate-180' : ''}`} aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                        )}
                        {isCollapsed ? (
                          <Folder className="h-3 w-3 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                        ) : (
                          <FolderOpen className="h-3 w-3 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                        )}
                        <span className="truncate">{group.label}</span>
                        <span className="ms-1 rounded bg-slate-200/80 px-1 py-0.5 text-[9px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                          {group.rows.length}
                        </span>
                      </button>
                    )}
                    {!isCollapsed && (
                      <ul className="grid gap-1.5">
                        {group.rows.map(renderPresetRow)}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            data-preset-new-name
            value={name}
            onChange={(event) => setName(event.target.value.slice(0, 80))}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              handleSaveNew();
            }}
            placeholder={isFa ? 'نام پروفایل جدید، مثلاً «A4 دورو سیاه‌وسفید»' : 'New profile name, e.g. "A4 duplex B&W"'}
            className="min-w-0 flex-1 basis-48 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-[11px] text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:placeholder:text-slate-500"
          />
          <span className="inline-flex items-center gap-1">
            <button
              type="button"
              data-preset-new-shortcut
              aria-pressed={recordingNew}
              onClick={() => beginShortcutRecording(recordingNew ? null : NEW_PRESET_RECORDER_ID)}
              title={isFa
                ? 'ثبت کلید میانبر برای پروفایل جدید (مثلاً Alt+F1)'
                : 'Assign a keyboard shortcut for this new profile (e.g. Alt+F1)'}
              className={`flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[10px] font-bold cursor-pointer ${
                recordingNew
                  ? 'border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <KeyRound className="h-3 w-3 shrink-0 text-amber-500 dark:text-amber-300" aria-hidden="true" />
              {recordingNew
                ? (newHeldMods ? `${newHeldMods}+…` : (isFa ? 'کلید را بزنید…' : 'Press a key…'))
                : (newShortcut ? newShortcut : (isFa ? 'میانبر (اختیاری)' : 'Shortcut (opt.)'))}
            </button>
            {newShortcut && (
              <button
                type="button"
                data-preset-new-shortcut-clear
                aria-label={isFa ? 'پاک کردن میانبر' : 'Clear shortcut'}
                onClick={() => setNewShortcut('')}
                className="rounded-lg border border-slate-300 p-1 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </span>
          <button
            type="button"
            data-preset-save
            onClick={handleSaveNew}
            className="rounded-xl bg-violet-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-violet-500 cursor-pointer"
          >
            {isFa ? 'ثبت چیدمان فعلی' : 'Save current sheet setup'}
          </button>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-400">
            <Folder className="h-3 w-3 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
            <input
              type="text"
              list={folderListId}
              data-preset-new-folder
              value={newFolder}
              onChange={(event) => setNewFolder(event.target.value.slice(0, 60))}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                handleSaveNew();
              }}
              placeholder={isFa ? 'پوشه (اختیاری)، مثلاً «چاپ رنگی»' : 'Folder (optional), e.g. Color Jobs'}
              aria-label={isFa ? 'پوشه پروفایل جدید' : 'New preset folder'}
              className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:placeholder:text-slate-500"
            />
          </label>
          <label className="flex items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-400">
            <Tag className="h-3 w-3 shrink-0 text-sky-500 dark:text-sky-400" aria-hidden="true" />
            <input
              type="text"
              data-preset-new-tags
              value={newTagsInput}
              onChange={(event) => setNewTagsInput(event.target.value.slice(0, 240))}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                handleSaveNew();
              }}
              placeholder={isFa ? 'برچسب‌ها (اختیاری)، با کاما جدا کنید' : 'Tags (optional), comma-separated'}
              aria-label={isFa ? 'برچسب‌های پروفایل جدید' : 'New preset tags'}
              className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:placeholder:text-slate-500"
            />
          </label>
        </div>
      </div>

      {notice && (
        <p role="status" data-preset-notice className="mt-2 flex items-center gap-1.5 text-[10px] text-amber-700 dark:text-amber-300">
          <KeyRound className="h-3 w-3" aria-hidden="true" />{notice}
        </p>
      )}
    </div>
  );
}

function formatStamp(iso: string, isFa: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(isFa ? 'fa-IR' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}
