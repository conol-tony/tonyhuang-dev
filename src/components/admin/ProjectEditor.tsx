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
  STALE_BACKUP,
  STALE_BLOCKED,
  UploadStatus,
  UrlField,
  clearBackup,
  parseTags,
  toProblem,
  useLeaveWarning,
  useRecovery,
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

interface Draft {
  form: ReturnType<typeof formOf>;
  content: unknown[];
}

const LIVE_WARNING = 'This project is live. Overwriting puts your edits in front of readers now. Continue?';

const backupDocument = (id: string | undefined) => `project/${id ?? 'new'}`;

export default function ProjectEditor({ project: initial }: { project: Project | null }) {
  const [project, setProject] = useState(initial);
  const [form, setForm] = useState(() => formOf(initial));
  const content = useRef<unknown[]>(initial ? JSON.parse(initial.content_json) : []);
  const [editorDoc, setEditorDoc] = useState({ key: 0, json: initial?.content_json ?? '[]' });
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  // After a conflict shows the newer version, the version these edits were made on, until the author chooses.
  const [behind, setBehind] = useState<string | null>(null);
  const [edits, setEdits] = useState(0);
  const [savedEdits, setSavedEdits] = useState(0);
  const editsRef = useRef(0);
  const uploads = useUploads();
  const dirty = edits !== savedEdits;
  useLeaveWarning(dirty);
  const recovery = useRecovery<Draft, Project | null>({
    document: backupDocument(project?.id),
    read: () => ({ form, content: content.current }),
    same: (value) => JSON.stringify(value.form) === JSON.stringify(formOf(project)) && JSON.stringify(value.content) === (project?.content_json ?? '[]'),
    apply: (value) => {
      setForm(value.form);
      content.current = value.content;
      setEditorDoc((doc) => ({ key: doc.key + 1, json: JSON.stringify(value.content) }));
      markEdited();
    },
    saved: project,
    base: behind ?? project?.updated_at ?? '',
    dirty,
    version: edits,
  });
  const { key, stale } = recovery;
  const latestForm = useRef(form);
  latestForm.current = form;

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
    // Only "Overwrite with mine" may replace what was saved after the recovered edits were made.
    if (stale && !overwrite) return;
    setSaving(true);
    const editsAtStart = editsRef.current;
    const sentSlug = form.slug;
    const base = stale?.base ?? behind ?? project?.updated_at;
    try {
      const saved = await send<Project>(project ? 'PUT' : 'POST', `/api/admin/projects${project ? `/${project.id}` : ''}`, {
        ...form,
        tags: parseTags(form.tags),
        sort_order: Number(form.sort_order),
        content: content.current,
        status: nextStatus,
        base_updated_at: overwrite ? (stale ? stale.current?.updated_at : problem?.current?.updated_at) : base,
      });
      const unchanged = editsAtStart === editsRef.current;
      if (!project) history.replaceState(null, '', `/admin/projects/${saved.id}`);
      setProject(saved);
      // The stored slug replaces the one sent, unless it was edited while saving.
      if (latestForm.current.slug === sentSlug) setForm((current) => ({ ...current, slug: saved.slug }));
      setSavedEdits(editsAtStart);
      // Only the overwrite itself settles a recovery conflict; an earlier save finishing late must not.
      if (overwrite) {
        recovery.resolve();
        setBehind(null);
      }
      // Only this editor's own copy goes; other tabs keep theirs. A new project's copy moves to its id.
      if (unchanged || !project) clearBackup(key);
      setProblem(null);
      setNotice('Saved');
    } catch (error) {
      const failure = toProblem(error);
      if (failure.kind === 'conflict') {
        // Show the project as it is now, published perhaps, so overwriting is a choice about that.
        setProject(failure.current);
        if (stale) recovery.updateStale(failure.current);
        else {
          setBehind(base ?? null);
          const live = failure.current.status === 'published';
          setProblem({
            ...failure,
            text: live ? `${failure.text} It is now published: overwriting changes what readers see now.` : failure.text,
            // A plain save keeps whatever status the newer version has; Publish and Unpublish are kept as asked.
            action: nextStatus === status ? 'save' : nextStatus,
          });
        }
      } else setProblem({ ...failure, action: nextStatus });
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

  const blocked = saving || uploads.pending > 0 || !!stale;
  const loadTheirs = (current: Project) => {
    setProject(current);
    setForm(formOf(current));
    content.current = JSON.parse(current.content_json);
    setEditorDoc((doc) => ({ key: doc.key + 1, json: current.content_json }));
    setSavedEdits(editsRef.current);
    recovery.resolve();
    setBehind(null);
    clearBackup(key);
    setProblem(null);
    setNotice('Loaded the latest saved version');
  };

  return (
    <div className="editor">
      <div className="toolbar">
        <div className="row status-row">
          <span className={`badge ${status}`}>{status}</span>
          <span className="hint" role="status">
            {saving ? 'Saving…' : stale ? STALE_BLOCKED : dirty ? 'Unsaved changes' : notice}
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
        <RecoveryBar
          backups={recovery.backups}
          disabled={saving}
          describe={(value) => value.form.title}
          onRestore={(backup) => {
            if (recovery.restore(backup)) setProblem(null);
          }}
          onDiscard={recovery.discard}
        />
        {stale?.current && (
          <ProblemBar
            problem={{
              text: stale.movedOn
                ? `It was saved again elsewhere while you were choosing${stale.current.status === 'published' ? ', and is now published' : ''}. Choose again which to keep.`
                : STALE_BACKUP,
              kind: 'conflict',
              current: stale.current,
            }}
            saving={saving}
            onOverwrite={() => {
              if (stale.current!.status === 'published' && !confirm(LIVE_WARNING)) return;
              void save(stale.current!.status, { overwrite: true });
            }}
            onLoadTheirs={() => loadTheirs(stale.current!)}
          />
        )}
        {problem && (
          <ProblemBar
            problem={problem}
            saving={saving}
            onOverwrite={() => {
              const next = problem.action === 'save' || !problem.action ? status : (problem.action as Project['status']);
              if (status === 'published' && next === 'published' && !confirm(LIVE_WARNING)) return;
              void save(next, { overwrite: true });
            }}
            onLoadTheirs={() => loadTheirs(problem.current as Project)}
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
