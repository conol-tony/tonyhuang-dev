import { useRef, useState } from 'react';
import type { Project } from '../../lib/projects';
import BlockEditor from './BlockEditor';
import { send } from './client';
import { Field, ImageField, parseTags, useLeaveWarning } from './fields';

export default function ProjectEditor({ project: initial }: { project: Project | null }) {
  const [project, setProject] = useState(initial);
  const [form, setForm] = useState({
    title: initial?.title ?? '',
    slug: initial?.slug ?? '',
    summary: initial?.summary ?? '',
    url: initial?.url ?? '',
    repo_url: initial?.repo_url ?? '',
    image_url: initial?.image_url ?? '',
    tags: initial?.tags.join(', ') ?? '',
    sort_order: String(initial?.sort_order ?? 0),
  });
  const content = useRef<unknown[]>(initial ? JSON.parse(initial.content_json) : []);
  const [message, setMessage] = useState({ text: '', error: false });
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  useLeaveWarning(dirty);

  const status = project?.status ?? 'draft';
  const change = (values: Partial<typeof form>) => {
    setForm((current) => ({ ...current, ...values }));
    setDirty(true);
  };

  const save = async (nextStatus: Project['status']) => {
    setSaving(true);
    setDirty(false);
    try {
      const saved = await send<Project>(
        project ? 'PUT' : 'POST',
        `/api/admin/projects${project ? `/${project.id}` : ''}`,
        {
          ...form,
          tags: parseTags(form.tags),
          sort_order: Number(form.sort_order),
          content: content.current,
          status: nextStatus,
        },
      );
      if (!project) history.replaceState(null, '', `/admin/projects/${saved.id}`);
      setProject(saved);
      setForm((current) => ({ ...current, slug: current.slug || saved.slug }));
      setMessage({ text: 'Saved', error: false });
    } catch (error) {
      setDirty(true);
      setMessage({ text: (error as Error).message, error: true });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!project || !confirm(`Delete “${project.title}”? This cannot be undone.`)) return;
    try {
      await send('DELETE', `/api/admin/projects/${project.id}`);
      setDirty(false);
      setTimeout(() => location.assign('/admin/projects'));
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    }
  };

  return (
    <div className="editor">
      <div className="toolbar">
        <div className="row">
          <span className={`badge ${status}`}>{status}</span>
          <span className={message.error ? 'error' : 'hint'} role="status">
            {dirty && !message.error ? 'Unsaved changes' : message.text}
          </span>
        </div>
        <div className="row">
          {project && (
            <a href={`/admin/projects/${project.id}/preview`} target="_blank">
              Preview
            </a>
          )}
          <button className="button" disabled={saving} onClick={() => void save(status)}>
            {status === 'draft' ? 'Save draft' : 'Update'}
          </button>
          {status === 'draft' && (
            <button className="button primary" disabled={saving} onClick={() => void save('published')}>
              Publish
            </button>
          )}
        </div>
      </div>
      <div className="editor-columns">
        <div className="writing">
          <textarea
            className="title-input"
            aria-label="Title"
            placeholder="Project name"
            rows={1}
            value={form.title}
            onChange={(event) => change({ title: event.target.value.replace(/\n/g, ' ') })}
          />
          <BlockEditor
            initialJson={initial?.content_json ?? '[]'}
            onChange={(blocks) => {
              content.current = blocks;
              setDirty(true);
            }}
          />
        </div>
        <aside aria-label="Project settings">
          <Field label="Summary" multiline value={form.summary} onChange={(summary) => change({ summary })} />
          <Field label="Website" type="url" value={form.url} onChange={(url) => change({ url })} />
          <Field label="Source code" type="url" value={form.repo_url} onChange={(repo_url) => change({ repo_url })} />
          <Field label="Tags" value={form.tags} onChange={(tags) => change({ tags })} hint="Separate with commas" />
          <Field
            label="Order"
            type="number"
            value={form.sort_order}
            onChange={(sort_order) => change({ sort_order })}
            hint="Lower numbers come first"
          />
          <Field label="Slug" value={form.slug} onChange={(slug) => change({ slug })} hint="Leave empty to use the title" />
          <ImageField label="Image" value={form.image_url} onChange={(image_url) => change({ image_url })} />
          {project && (
            <div className="row">
              {status === 'published' && (
                <button className="button" disabled={saving} onClick={() => void save('draft')}>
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
