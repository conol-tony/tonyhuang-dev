import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ApiError, uploadImage, useUploads } from './client';

interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  multiline?: boolean;
  type?: string;
  onBlur?: () => void;
  invalid?: boolean;
  disabled?: boolean;
}

export function Field({ label, value, onChange, hint, multiline, type = 'text', onBlur, invalid, disabled }: FieldProps) {
  const common = { value, onBlur, disabled, 'aria-invalid': invalid || undefined };
  return (
    <label className="field">
      <span>{label}</span>
      {multiline ? (
        <textarea rows={3} {...common} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input type={type} {...common} onChange={(event) => onChange(event.target.value)} />
      )}
      {hint && <small className="hint">{hint}</small>}
    </label>
  );
}

/** "example.com/x" becomes "https://example.com/x"; paths and full URLs stay as they are. */
export function normalizeUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(trimmed)) return trimmed;
  return /^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]\S*)?$/.test(trimmed) ? `https://${trimmed}` : trimmed;
}

/** A link to another site or a page here. Bare domains get https:// when the field loses focus. */
export function UrlField(props: Omit<FieldProps, 'onBlur' | 'type'>) {
  return (
    <Field
      {...props}
      type="url"
      onBlur={() => props.value && normalizeUrl(props.value) !== props.value && props.onChange(normalizeUrl(props.value))}
      hint={props.hint ?? 'https://… or /a-page-here'}
    />
  );
}

/** Alt text as stored: null when not written yet, '' when the image is decorative. */
export type Alt = string | null;

interface ImageFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  alt: Alt;
  onAltChange: (alt: Alt) => void;
  invalid?: boolean;
}

export function ImageField({ label, value, onChange, alt, onAltChange, invalid }: ImageFieldProps) {
  const [message, setMessage] = useState('');
  const decorative = alt === '';
  const id = useId();
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setMessage('Uploading…');
    try {
      onChange(await uploadImage(file));
      setMessage('');
    } catch (error) {
      setMessage(`Upload failed: ${(error as Error).message}`);
    }
  };
  return (
    <div className="field">
      <UrlField label={label} value={value} invalid={invalid} onChange={onChange} hint="Upload, or paste https://…" />
      {value && <img className="image-preview" src={value} alt="" />}
      <label className="button file-button">
        Upload image
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
          onChange={(event) => {
            void upload(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
      </label>
      {message && (
        <small className={message.startsWith('Upload failed') ? 'error' : 'hint'} role="status">
          {message}
        </small>
      )}
      {value && (
        <>
          <Field
            label="Alt text"
            value={alt ?? ''}
            disabled={decorative}
            onChange={(text) => onAltChange(text === '' ? null : text)}
            hint={decorative ? 'Screen readers will skip this image.' : alt ? undefined : 'Describe the image for people who cannot see it.'}
          />
          <label className="check-field" htmlFor={id}>
            <input id={id} type="checkbox" checked={decorative} onChange={(event) => onAltChange(event.target.checked ? '' : null)} />
            Decorative, no description needed
          </label>
        </>
      )}
    </div>
  );
}

export const parseTags = (value: string) => value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);

/** Asks before leaving the page while there are unsaved changes. */
export function useLeaveWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);
}

/** The current time, updated every `ms`, for state that changes on the clock (a schedule coming due). */
export function useNow(ms = 15_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

// ---- Problems while saving ----

export interface Problem {
  text: string;
  /** invalid: fix the input; transient: try again later; conflict: someone saved elsewhere; auth: signed out. */
  kind: 'invalid' | 'transient' | 'conflict' | 'auth';
  field?: string;
  /** For conflicts: what is stored now. */
  current?: any;
  /** What was being done, to repeat it when overwriting. */
  action?: string;
}

export function toProblem(error: unknown): Problem {
  if (!(error instanceof ApiError)) return { text: (error as Error).message, kind: 'transient' };
  if (error.status === 401) return { text: 'Your session has ended, so nothing was saved.', kind: 'auth' };
  if (error.code === 'conflict') return { text: error.message, kind: 'conflict', current: error.body.current };
  if (error.transient) return { text: error.message, kind: 'transient' };
  return { text: error.message, kind: 'invalid', field: error.body.field };
}

interface ProblemBarProps {
  problem: Problem;
  saving: boolean;
  /** Save again over what is stored now. */
  onOverwrite: () => void;
  /** Throw away local edits and load what is stored now. */
  onLoadTheirs: () => void;
  /** Keep local edits somewhere safe before deciding. */
  onCopy?: () => void;
  copyLabel?: string;
  /** Shown for errors that are retried automatically. */
  retrying?: boolean;
}

export function ProblemBar({ problem, saving, onOverwrite, onLoadTheirs, onCopy, copyLabel, retrying }: ProblemBarProps) {
  return (
    <div className="problem" role="alert">
      <span className="error">{problem.text}</span>
      {problem.kind === 'auth' && (
        <span>
          <a href="/admin/login" target="_blank" rel="noopener">
            Sign in again
          </a>{' '}
          (opens a new tab, your edits stay here), then save again.
        </span>
      )}
      {problem.kind === 'transient' && <span className="hint">{retrying ? 'Trying again shortly.' : 'Try saving again.'}</span>}
      {problem.kind === 'conflict' && (
        <span className="row">
          <button className="button" disabled={saving} onClick={onOverwrite}>
            Overwrite with mine
          </button>
          {onCopy && (
            <button className="button" disabled={saving} onClick={onCopy}>
              {copyLabel ?? 'Copy my version'}
            </button>
          )}
          <button className="button" disabled={saving} onClick={() => confirm('Discard your edits and load the saved version?') && onLoadTheirs()}>
            Load theirs
          </button>
        </span>
      )}
    </div>
  );
}

/** "Uploading image…" or the last upload error, for the editor's status line. */
export function UploadStatus() {
  const uploads = useUploads();
  if (uploads.pending) return <span className="hint">Uploading image… saving waits for it.</span>;
  if (uploads.error) return <span className="error">{uploads.error}</span>;
  return null;
}

// ---- Copies of unsaved work in this browser ----
//
// Each open editor keeps its own copy under `tonyhuang.dev/backup/<document>/<instance>`, so a save in one
// tab never removes another tab's unsaved edits, and two "new post" tabs do not share one copy.

const BACKUP_PREFIX = 'tonyhuang.dev/backup/';
/** Copies older than this are dropped when an editor opens. */
const BACKUP_DAYS = 30;

export interface Backup<T> {
  key: string;
  value: T;
  /** The saved version (`updated_at`) the edits were made on; '' for a document never saved. */
  base: string;
  savedAt: string;
}

/** A key for one editor instance, e.g. `post/<id>` or `post/new`. Stays the same while the page is open. */
export function useBackupKey(document: string): string {
  const instance = useRef<string | null>(null);
  instance.current ??= crypto.randomUUID();
  return `${BACKUP_PREFIX}${document}/${instance.current}`;
}

/** Every copy kept for a document, newest first. */
export function listBackups<T>(document: string): Backup<T>[] {
  const backups: Backup<T>[] = [];
  try {
    const cutoff = Date.now() - BACKUP_DAYS * 86_400_000;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key?.startsWith(`${BACKUP_PREFIX}${document}/`)) continue;
      const backup = JSON.parse(localStorage.getItem(key) ?? 'null') as Omit<Backup<T>, 'key'> | null;
      if (!backup || Date.parse(backup.savedAt) < cutoff) localStorage.removeItem(key);
      else backups.push({ ...backup, key });
    }
  } catch {
    // See clearBackup.
  }
  return backups.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export function writeBackup<T>(key: string, value: T, base: string) {
  try {
    localStorage.setItem(key, JSON.stringify({ value, base, savedAt: new Date().toISOString() }));
  } catch {
    // See clearBackup.
  }
}

export function clearBackup(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable (private mode, quota); the server copy is what counts.
  }
}

function readBackup<T>(key: string): Backup<T> | null {
  try {
    const backup = JSON.parse(localStorage.getItem(key) ?? 'null') as Omit<Backup<T>, 'key'> | null;
    return backup && { ...backup, key };
  } catch {
    return null;
  }
}

const sameRecord = <T,>(a: Backup<T>, b: Backup<T>) =>
  a.savedAt === b.savedAt && a.base === b.base && JSON.stringify(a.value) === JSON.stringify(b.value);

export const STALE_BACKUP = 'These edits were made on an older version, and it has been saved since. Choose which to keep.';
export const STALE_BLOCKED = 'Choose which version to keep in the bar below before saving.';

/** Recovered edits made on an older version, waiting for the author to choose. */
export interface StaleConflict<D> {
  /** The version the recovered edits were made on. */
  base: string;
  /** What is saved now; "Overwrite with mine" saves over this one. */
  current: D;
  /** Set when an overwrite found that someone had saved again meanwhile. */
  movedOn?: boolean;
}

interface RecoveryOptions<T, D> {
  /** e.g. `post/<id>`, `post/new` or `profile`. */
  document: string;
  /** This editor's unsaved state, as stored in a copy. */
  read: () => T;
  /** Whether a copy holds exactly what is saved, so there is nothing to bring back. */
  same: (value: T) => boolean;
  /** Puts a copy into the editor. */
  apply: (value: T) => void;
  /** The saved document the editor is working on, and its version ('' if never saved). */
  saved: D;
  base: string;
  dirty: boolean;
  /** Changes with every edit, so the copy is rewritten. */
  version: number;
}

/**
 * Copies of unsaved work for one editor: writes its own copy as the author types, offers the
 * others (from crashed or other tabs), and tracks a recovered copy that was made on an older
 * version until the author chooses. While `stale` is set nothing may save except an explicit overwrite.
 */
export function useRecovery<T, D>({ document, read, same, apply, saved, base, dirty, version }: RecoveryOptions<T, D>) {
  const key = useBackupKey(document);
  const [stale, setStale] = useState<StaleConflict<D> | null>(null);
  // The base a copy is written with: a pending conflict keeps the older one, so it survives a crash.
  const copyBase = stale?.base ?? base;
  const latest = useRef({ read, same, dirty, copyBase, base });
  latest.current = { read, same, dirty, copyBase, base };

  const list = () => recoverable<T>(document, key, (backup) => latest.current.same(backup.value), latest.current.base);
  const [backups, setBackups] = useState(list);
  const refresh = () => setBackups(list());

  // Another tab writing or removing a copy changes what is on offer here.
  useEffect(() => {
    refresh();
    const prefix = `${BACKUP_PREFIX}${document}/`;
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(prefix)) refresh();
    };
    addEventListener('storage', onStorage);
    return () => removeEventListener('storage', onStorage);
  }, [document]);

  // Rewritten when the base moves too: a save that leaves newer edits must not leave them marked as older.
  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => writeBackup(key, latest.current.read(), latest.current.copyBase), 800);
    return () => clearTimeout(timer);
  }, [key, version, dirty, copyBase]);

  /** Brings a copy into the editor, unless it changed since it was offered. Returns whether it did. */
  const restore = (offered: Backup<T>): boolean => {
    const fresh = readBackup<T>(offered.key);
    if (!fresh || !sameRecord(fresh, offered)) {
      refresh();
      return false;
    }
    // What this editor holds is kept as a copy of its own, to bring back in turn.
    if (latest.current.dirty) writeBackup(`${BACKUP_PREFIX}${document}/${crypto.randomUUID()}`, latest.current.read(), latest.current.copyBase);
    writeBackup(key, fresh.value, fresh.base);
    clearBackup(fresh.key);
    apply(fresh.value);
    setStale(fresh.base !== base ? { base: fresh.base, current: saved } : null);
    refresh();
    return true;
  };

  /** Removes copies, except any that changed since they were offered. */
  const discard = (...offered: Backup<T>[]) => {
    for (const backup of offered) {
      const fresh = readBackup<T>(backup.key);
      if (fresh && sameRecord(fresh, backup)) clearBackup(backup.key);
    }
    refresh();
  };

  return {
    key,
    backups,
    stale,
    restore,
    discard,
    /** The conflict is decided: overwritten, or the saved version loaded. */
    resolve: () => setStale(null),
    /** Someone saved again while the conflict was open; overwriting now means overwriting that. */
    updateStale: (current: D) => setStale((open) => open && { ...open, current, movedOn: true }),
  };
}

/**
 * The copies worth offering: those that differ from what is saved, except this editor's own.
 * A copy that matches is only removed when it was also made on the version this editor holds;
 * otherwise this editor may simply be out of date, and the copy is someone else's work.
 */
function recoverable<T>(document: string, ownKey: string, same: (backup: Backup<T>) => boolean, base: string): Backup<T>[] {
  return listBackups<T>(document).filter((backup) => {
    if (backup.key === ownKey) return false;
    if (!same(backup)) return true;
    if (backup.base === base) clearBackup(backup.key);
    return false;
  });
}

const formatSavedAt = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Lists the edits found in this browser that were never saved, each to bring back or discard. */
export function RecoveryBar<T>({
  backups,
  describe,
  disabled,
  onRestore,
  onDiscard,
}: {
  backups: Backup<T>[];
  /** A few words that tell copies apart, such as the title. */
  describe: (value: T) => string;
  /** While a save is in flight, so its answer cannot cross a copy brought back meanwhile. */
  disabled?: boolean;
  onRestore: (backup: Backup<T>) => void;
  /** Called with every copy for "Discard all". */
  onDiscard: (...backups: Backup<T>[]) => void;
}) {
  if (backups.length === 0) return null;
  return (
    <div className="problem recovery" role="alert">
      <span>
        This browser has {backups.length === 1 ? 'edits' : `${backups.length} copies of edits`} that were never saved
        {backups.length > 1 ? ', from other tabs or visits' : ''}.
      </span>
      {backups.length > 1 && (
        <button className="button" disabled={disabled} onClick={() => onDiscard(...backups)}>
          Discard all
        </button>
      )}
      <ul className="recovery-list">
        {backups.map((backup) => {
          const what = describe(backup.value).trim();
          return (
            <li key={backup.key}>
              <span>
                {what ? <>“{what.length > 80 ? `${what.slice(0, 80)}…` : what}”, </> : 'Untitled, '}
                {formatSavedAt(backup.savedAt)}
              </span>
              <span className="row">
                <button className="button primary" disabled={disabled} onClick={() => onRestore(backup)}>
                  Bring them back
                </button>
                <button className="button" disabled={disabled} onClick={() => onDiscard(backup)}>
                  Discard
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Opens a preview of what is in the editor now, saved or not. */
export function PreviewButton({ data }: { data: () => unknown }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <form method="post" action="/admin/preview" target="_blank" onSubmit={() => (input.current!.value = JSON.stringify(data()))}>
      <input ref={input} type="hidden" name="data" />
      <button className="link">Preview</button>
    </form>
  );
}
