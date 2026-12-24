import { useRef, useState } from 'react';
import type { Project } from '../../lib/projects';
import BlockEditor from './BlockEditor';
import { send, useUploads } from './client';
import {
  Field,
  ImageField,
  PreviewButton,
  ProblemBar,
  RecoveryBar,
  UploadStatus,
  UrlField,
  clearBackup,
  parseTags,
  readBackup,
  toProblem,
  useBackup,
  useLeaveWarning,
  type Problem,
} from './fields';

const formOf = (project: Project | null) => ({
  title: project?.title ?? '',
  slug: project?.slug ?? '',
  summary: project?.summary ?? '',
  url: project?.url ?? '',
  repo_url: project?.repo_url ?? '',
  image_url: project?.image_url ?? '',
  image_alt: project?.image_alt ?? null,
  tags: project?.tags.join(', ') ?? '',
  sort_order: String(project?.sort_order ?? 0),
});

interface Backup {
  form: ReturnType<typeof formOf>;
  content: unknown[];
}

const backupKey = (id: string | undefined) => `tonyhuang.dev/project/${id ?? 'new'}`;

export default function ProjectEditor({ project: initial }: { project: Project | null }) {
  const [project, setProject] = useState(initial);
  const [form, setForm] = useState(() => formOf(initial));
  const content = useRef<unknown[]>(initial ? JSON.parse(initial.content_json) : []);
  const [editorDoc, setEditorDoc] = useState({ key: 0, json: initial?.content_json ?? '[]' });
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const [recovery, setRecovery] = useState(() => {
    const backup = readBackup<Backup>(backupKey(initial?.id));
    if (!backup) return null;
    const unchanged =
      JSON.stringify(backup.value.form) === JSON.stringify(formOf(initial)) &&
      JSON.stringify(backup.value.content) === (initial?.content_json ?? '[]');
    return unchanged ? null : backup;
  });
  const [edits, setEdits] = useState(0);
  const [savedEdits, setSavedEdits] = useState(0);
  const editsRef = useRef(0);
  const uploads = useUploads();
  const dirty = edits !== savedEdits;
  const key = backupKey(project?.id);
  useLeaveWarning(dirty);
  useBackup<Backup>(key, () => ({ form, content: content.current }), edits, dirty);

  const status = project?.status ?? 'draft';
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

  const save = async (nextStatus: Project['status'], { overwrite = false } = {}) => {
    if (uploads.pending) return;
    setSaving(true);
    const editsAtStart = editsRef.current;
    try {
      const saved = await send<Project>(project ? 'PUT' : 'POST', `/api/admin/projects${project ? `/${project.id}` : ''}`, {
        ...form,
        tags: parseTags(form.tags),
        sort_order: Number(form.sort_order),
        content: content.current,
        status: nextStatus,
        base_updated_at: overwrite ? problem?.current?.updated_at : project?.updated_at,
      });
      if (!project) {
        history.replaceState(null, '', `/admin/projects/${saved.id}`);
        clearBackup(backupKey(undefined));
      }
      setProject(saved);
      setForm((current) => ({ ...current, slug: saved.slug }));
      setSavedEdits(editsAtStart);
      if (editsAtStart === editsRef.current) {
        clearBackup(backupKey(saved.id));
        setRecovery(null);
      }
      setProblem(null);
      setNotice('Saved');
    } catch (error) {
      setProblem({ ...toProblem(error), action: nextStatus });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!project || !confirm(`Delete “${project.title}”? This cannot be undone.`)) return;
    try {
      await send('DELETE', `/api/admin/projects/${project.id}`);
      setSavedEdits(editsRef.current);
      clearBackup(key);
      setTimeout(() => location.assign('/admin/projects'));
    } catch (error) {
      setProblem(toProblem(error));
    }
  };

  const blocked = saving || uploads.pending > 0;

  return (
    <div className="editor">
      <div className="toolbar">
        <div className="row status-row">
          <span className={`badge ${status}`}>{status}</span>
          <span className="hint" role="status">
            {saving ? 'Saving…' : dirty ? 'Unsaved changes' : notice}
          </span>
          <UploadStatus />
        </div>
        <div className="row">
          <PreviewButton data={() => ({ kind: 'project', id: project?.id, ...form, tags: parseTags(form.tags), content: content.current, status })} />
          <button className="button" disabled={blocked} onClick={() => void save(status)}>
            {status === 'draft' ? 'Save draft' : 'Update'}
          </button>
          {status === 'draft' && (
            <button className="button primary" disabled={blocked} onClick={() => void save('published')}>
              Publish
            </button>
          )}
        </div>
        {recovery && (
          <RecoveryBar
            savedAt={recovery.savedAt}
            onRestore={() => {
              setForm(recovery.value.form);
              content.current = recovery.value.content;
              setEditorDoc((doc) => ({ key: doc.key + 1, json: JSON.stringify(recovery.value.content) }));
              setRecovery(null);
              markEdited();
            }}
            onDiscard={() => {
              clearBackup(key);
              setRecovery(null);
            }}
          />
        )}
        {problem && (
          <ProblemBar
            problem={problem}
            saving={saving}
            onOverwrite={() => void save((problem.action as Project['status']) ?? status, { overwrite: true })}
            onLoadTheirs={() => {
              const current = problem.current as Project;
              setProject(current);
              setForm(formOf(current));
              content.current = JSON.parse(current.content_json);
              setEditorDoc((doc) => ({ key: doc.key + 1, json: current.content_json }));
              setSavedEdits(editsRef.current);
              clearBackup(key);
              setProblem(null);
              setNotice('Loaded the latest saved version');
            }}
          />
        )}
      </div>

      <div className="editor-columns">
        <div className="writing">
          <textarea
            className="title-input"
            aria-label="Title"
            aria-invalid={problem?.field === 'title' || undefined}
            placeholder="Project name"
            rows={1}
            value={form.title}
            onChange={(event) => change({ title: event.target.value.replace(/\n/g, ' ') })}
          />
          <BlockEditor
            key={editorDoc.key}
            initialJson={editorDoc.json}
            onChange={(blocks) => {
              content.current = blocks;
              markEdited();
            }}
          />
          <p className="hint writing-hint">
            Without a write-up here, the project’s card links straight to its website and its page here redirects there.
          </p>
        </div>
        <aside aria-label="Project settings">
          <Field label="Summary" multiline value={form.summary} onChange={(summary) => change({ summary })} />
          <UrlField label="Website" value={form.url} invalid={problem?.field === 'url'} onChange={(url) => change({ url })} />
          <UrlField
            label="Source code"
            value={form.repo_url}
            invalid={problem?.field === 'repo_url'}
            onChange={(repo_url) => change({ repo_url })}
          />
          <Field label="Status" value={form.tags} onChange={(tags) => change({ tags })} hint="For example Active or Shipped; separate several with commas" />
          <Field
            label="Order"
            type="number"
            value={form.sort_order}
            onChange={(sort_order) => change({ sort_order })}
            hint="Lower numbers come first"
          />
          <Field
            label="Slug"
            value={form.slug}
            invalid={problem?.field === 'slug'}
            onChange={(slug) => change({ slug })}
            hint="Leave empty to use the title"
          />
          <ImageField
            label="Image"
            invalid={problem?.field === 'image_url'}
            value={form.image_url}
            onChange={(image_url) => change({ image_url })}
            alt={form.image_alt}
            onAltChange={(image_alt) => change({ image_alt })}
          />
          {project && (
            <div className="row">
              {status === 'published' && (
                <button className="button" disabled={blocked} onClick={() => void save('draft')}>
                  Unpublish
                </button>
              )}
              <button className="button danger" disabled={saving} onClick={() => void remove()}>
                Delete
              </button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
