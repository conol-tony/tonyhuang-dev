import { useRef, useState } from 'react';
import type { Profile } from '../../lib/profile';
import BlockEditor from './BlockEditor';
import { send, uploadImage, useUploads } from './client';
import {
  Field,
  ProblemBar,
  RecoveryBar,
  STALE_BACKUP,
  UploadStatus,
  UrlField,
  adoptBackup,
  clearBackup,
  normalizeUrl,
  recoverable,
  toProblem,
  useBackup,
  useBackupKey,
  useLeaveWarning,
  type Backup,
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
  const [recovery, setRecovery] = useState(() =>
    recoverable<Draft>('profile', (value) => JSON.stringify(value.form) === JSON.stringify(formOf(initial)) && JSON.stringify(value.bio) === initial.bio_json),
  );
  const [edits, setEdits] = useState(0);
  const [savedEdits, setSavedEdits] = useState(0);
  const editsRef = useRef(0);
  const [photoMessage, setPhotoMessage] = useState('');
  const uploads = useUploads();
  const dirty = edits !== savedEdits;
  const key = useBackupKey('profile');
  // Set while recovered edits from an older version await a decision.
  const staleBase = useRef<string | null>(null);
  useLeaveWarning(dirty);
  useBackup<Draft>(key, () => ({ value: { form, bio: bio.current }, base: staleBase.current ?? profile.updated_at }), edits, dirty);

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
    setSaving(true);
    const editsAtStart = editsRef.current;
    try {
      const saved = await send<Profile>('PUT', '/api/admin/profile', {
        ...form,
        bio: bio.current,
        base_updated_at: overwrite ? problem?.current?.updated_at : (staleBase.current ?? profile.updated_at),
      });
      setProfile(saved);
      setSavedEdits(editsAtStart);
      staleBase.current = null;
      // Only this editor's own copy goes; other tabs keep theirs.
      if (editsAtStart === editsRef.current) clearBackup(key);
      setProblem(null);
      setNotice('Saved');
    } catch (error) {
      setProblem(toProblem(error));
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

  return (
    <div className="editor">
      <div className="toolbar">
        <div className="row status-row">
          <h1>Profile</h1>
          <span className="hint" role="status">
            {saving ? 'Saving…' : dirty ? 'Unsaved changes' : notice}
          </span>
          <UploadStatus />
        </div>
        <button className="button primary" disabled={saving || uploads.pending > 0} onClick={() => void save()}>
          Save
        </button>
        <RecoveryBar
          backups={recovery}
          onRestore={(backup: Backup<Draft>) => {
            const stale = adoptBackup(backup, key, profile.updated_at);
            setForm(backup.value.form);
            bio.current = backup.value.bio;
            setEditorDoc((doc) => ({ key: doc.key + 1, json: JSON.stringify(backup.value.bio) }));
            setRecovery([]);
            markEdited();
            if (stale) {
              staleBase.current = backup.base;
              setProblem({ text: STALE_BACKUP, kind: 'conflict', current: profile });
            }
          }}
          onDiscard={(backup) => {
            clearBackup(backup.key);
            setRecovery((list) => list.filter((other) => other.key !== backup.key));
          }}
        />
        {problem && (
          <ProblemBar
            problem={problem}
            saving={saving}
            onOverwrite={() => void save({ overwrite: true })}
            onLoadTheirs={() => {
              const current = problem.current as Profile;
              setProfile(current);
              setForm(formOf(current));
              bio.current = JSON.parse(current.bio_json);
              setEditorDoc((doc) => ({ key: doc.key + 1, json: current.bio_json }));
              setSavedEdits(editsRef.current);
              staleBase.current = null;
              clearBackup(key);
              setProblem(null);
              setNotice('Loaded the latest saved version');
            }}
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
