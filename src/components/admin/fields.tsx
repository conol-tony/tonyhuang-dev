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

interface Backup<T> {
  value: T;
  savedAt: string;
}

export function readBackup<T>(key: string): Backup<T> | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Backup<T>) : null;
  } catch {
    return null;
  }
}

export function clearBackup(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable (private mode, quota); the server copy is what counts.
  }
}

/** Keeps a copy of unsaved edits in localStorage, so a crash or a lost session does not lose them. */
export function useBackup<T>(key: string, read: () => T, version: number, dirty: boolean) {
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(key, JSON.stringify({ value: latest.current(), savedAt: new Date().toISOString() }));
      } catch {
        // See clearBackup.
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [key, version, dirty]);
}

/** Offers to bring back edits found in this browser that were never saved. */
export function RecoveryBar({ savedAt, onRestore, onDiscard }: { savedAt: string; onRestore: () => void; onDiscard: () => void }) {
  return (
    <div className="problem recovery" role="alert">
      <span>
        This browser has edits from {new Date(savedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} that were never
        saved.
      </span>
      <span className="row">
        <button className="button primary" onClick={onRestore}>
          Bring them back
        </button>
        <button className="button" onClick={onDiscard}>
          Discard
        </button>
      </span>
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
