import { useRef, useState } from 'react';
import type { Profile } from '../../lib/profile';
import BlockEditor from './BlockEditor';
import { send, uploadImage, useUploads } from './client';
import {
  Field,
  ProblemBar,
  RecoveryBar,
  STALE_BACKUP,
  STALE_BLOCKED,
  UploadStatus,
  UrlField,
  clearBackup,
  normalizeUrl,
  toProblem,
  useLeaveWarning,
  useRecovery,
  type Problem,
} from './fields';

const formOf = (profile: Profile) => ({
  name: profile.name,
  headline: profile.headline,
  location: profile.location,
  avatar_url: profile.avatar_url ?? '',
  links: profile.links,
});

interface Draft {
  form: ReturnType<typeof formOf>;
  bio: unknown[];
}

export default function ProfileEditor({ profile: initial }: { profile: Profile }) {
  const [profile, setProfile] = useState(initial);
  const [form, setForm] = useState(() => formOf(initial));
  const bio = useRef<unknown[]>(JSON.parse(initial.bio_json));
  const [editorDoc, setEditorDoc] = useState({ key: 0, json: initial.bio_json });
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const [edits, setEdits] = useState(0);
  const [savedEdits, setSavedEdits] = useState(0);
  const editsRef = useRef(0);
  const [photoMessage, setPhotoMessage] = useState('');
  const uploads = useUploads();
  const dirty = edits !== savedEdits;
  useLeaveWarning(dirty);
  const recovery = useRecovery<Draft, Profile>({
    document: 'profile',
    read: () => ({ form, bio: bio.current }),
    same: (value) => JSON.stringify(value.form) === JSON.stringify(formOf(profile)) && JSON.stringify(value.bio) === profile.bio_json,
    apply: (value) => {
      setForm(value.form);
      bio.current = value.bio;
      setEditorDoc((doc) => ({ key: doc.key + 1, json: JSON.stringify(value.bio) }));
      markEdited();
    },
    saved: profile,
    base: profile.updated_at,
    dirty,
    version: edits,
  });
  const { key, stale } = recovery;

  const markEdited = () => {
    editsRef.current += 1;
    setEdits(editsRef.current);
    setNotice('');
    setProblem((current) => (current?.kind === 'invalid' ? null : current));
  };
  const change = (values: Partial<typeof form>) => {
    setForm((current) => ({ ...current, ...values }));
    markEdited();
  };
  const changeLink = (index: number, values: Partial<Profile['links'][number]>) =>
    change({ links: form.links.map((link, i) => (i === index ? { ...link, ...values } : link)) });

  const save = async ({ overwrite = false } = {}) => {
    if (uploads.pending) return;
    // Only "Overwrite with mine" may replace what was saved after the recovered edits were made.
    if (stale && !overwrite) return;
    setSaving(true);
    const editsAtStart = editsRef.current;
    try {
      const saved = await send<Profile>('PUT', '/api/admin/profile', {
        ...form,
        bio: bio.current,
        base_updated_at: overwrite ? (stale ? stale.current.updated_at : problem?.current?.updated_at) : (stale?.base ?? profile.updated_at),
      });
      setProfile(saved);
      setSavedEdits(editsAtStart);
      // Only the overwrite itself settles a recovery conflict; an earlier save finishing late must not.
      if (overwrite) recovery.resolve();
      // Only this editor's own copy goes; other tabs keep theirs.
      if (editsAtStart === editsRef.current) clearBackup(key);
      setProblem(null);
      setNotice('Saved');
    } catch (error) {
      const failure = toProblem(error);
      if (stale && failure.kind === 'conflict') {
        recovery.updateStale(failure.current);
        setProfile(failure.current);
      }
      else setProblem(failure);
    } finally {
      setSaving(false);
    }
  };

  const uploadPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoMessage('Uploading…');
    try {
      change({ avatar_url: await uploadImage(file) });
      setPhotoMessage('');
    } catch (error) {
      setPhotoMessage(`Upload failed: ${(error as Error).message}`);
    }
  };

  const loadTheirs = (current: Profile) => {
    setProfile(current);
    setForm(formOf(current));
    bio.current = JSON.parse(current.bio_json);
    setEditorDoc((doc) => ({ key: doc.key + 1, json: current.bio_json }));
    setSavedEdits(editsRef.current);
    recovery.resolve();
    clearBackup(key);
    setProblem(null);
    setNotice('Loaded the latest saved version');
  };

  return (
    <div className="editor">
      <div className="toolbar">
        <div className="row status-row">
          <h1>Profile</h1>
          <span className="hint" role="status">
            {saving ? 'Saving…' : stale ? STALE_BLOCKED : dirty ? 'Unsaved changes' : notice}
          </span>
          <UploadStatus />
        </div>
        <button className="button primary" disabled={saving || uploads.pending > 0 || !!stale} onClick={() => void save()}>
          Save
        </button>
        <RecoveryBar
          backups={recovery.backups}
          disabled={saving}
          describe={(value) => value.form.name}
          onRestore={(backup) => {
            if (recovery.restore(backup)) setProblem(null);
          }}
          onDiscard={recovery.discard}
        />
        {stale && (
          <ProblemBar
            problem={{
              text: stale.movedOn ? 'It was saved again elsewhere while you were choosing. Choose again which to keep.' : STALE_BACKUP,
              kind: 'conflict',
              current: stale.current,
            }}
            saving={saving}
            onOverwrite={() => void save({ overwrite: true })}
            onLoadTheirs={() => loadTheirs(stale.current)}
          />
        )}
        {problem && (
          <ProblemBar
            problem={problem}
            saving={saving}
            onOverwrite={() => void save({ overwrite: true })}
            onLoadTheirs={() => loadTheirs(problem.current as Profile)}
          />
        )}
      </div>

      <div className="editor-columns">
        <div className="writing">
          <Field label="Name" value={form.name} invalid={problem?.field === 'name'} onChange={(name) => change({ name })} />
          <Field label="Headline" value={form.headline} onChange={(headline) => change({ headline })} />
          <div className="field">
            <span>Bio</span>
            <BlockEditor
              key={editorDoc.key}
              initialJson={editorDoc.json}
              onChange={(blocks) => {
                bio.current = blocks;
                markEdited();
              }}
            />
          </div>
        </div>
        <aside aria-label="Profile details">
          <div className="field">
            <UrlField label="Photo" value={form.avatar_url} invalid={problem?.field === 'avatar_url'} onChange={(avatar_url) => change({ avatar_url })} hint="Upload, or paste https://…" />
            {form.avatar_url && <img className="image-preview" src={form.avatar_url} alt="" />}
            <label className="button file-button">
              Upload photo
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                onChange={(event) => {
                  void uploadPhoto(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </label>
            <small className={photoMessage.startsWith('Upload failed') ? 'error' : 'hint'} role="status">
              {photoMessage || 'Shown with your name as its description.'}
            </small>
          </div>
          <Field label="Location" value={form.location} onChange={(location) => change({ location })} />
          <div className="field">
            <span>Links</span>
            {form.links.map((link, index) => (
              <div className="link-row" key={index}>
                <input
                  aria-label="Link label"
                  placeholder="Label"
                  value={link.label}
                  onChange={(event) => changeLink(index, { label: event.target.value })}
                />
                <input
                  aria-label="Link URL"
                  placeholder="https://… or mailto:…"
                  value={link.href}
                  aria-invalid={problem?.field === 'links' || undefined}
                  onChange={(event) => changeLink(index, { href: event.target.value })}
                  onBlur={() => link.href !== normalizeUrl(link.href) && changeLink(index, { href: normalizeUrl(link.href) })}
                />
                <button className="link" onClick={() => change({ links: form.links.filter((_, i) => i !== index) })}>
                  Remove
                </button>
              </div>
            ))}
            <button className="button" onClick={() => change({ links: [...form.links, { label: '', href: '' }] })}>
              Add link
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
