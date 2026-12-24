import { useCallback, useEffect, useRef, useState } from 'react';
import type { Post, PostAction } from '../../lib/posts';
import { slugify } from '../../lib/text';
import BlockEditor from './BlockEditor';
import { send } from './client';
import { Field, ImageField, parseTags, useLeaveWarning } from './fields';

const AUTOSAVE_MS = 10_000;

const DONE: Record<PostAction, string> = {
  save: 'Saved',
  autosave: 'Saved automatically',
  publish: 'Published',
  schedule: 'Scheduled',
  unpublish: 'Moved back to drafts',
};

/** A UTC timestamp as the value of a datetime-local input, in the browser's time zone. */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export default function PostEditor({ post: initial }: { post: Post | null }) {
  const [post, setPost] = useState(initial);
  const [form, setForm] = useState({
    title: initial?.title === 'Untitled' ? '' : (initial?.title ?? ''),
    slug: initial?.slug ?? '',
    excerpt: initial?.excerpt ?? '',
    tags: initial?.tags.join(', ') ?? '',
    cover_url: initial?.cover_url ?? '',
  });
  // Until the author edits it, the slug of a post that was never titled follows the title.
  const [autoSlug, setAutoSlug] = useState(!initial || /^untitled(-\d+)?$/.test(initial.slug));
  const [scheduledFor, setScheduledFor] = useState(toLocalInput(initial?.scheduled_for ?? null));
  const [message, setMessage] = useState({ text: '', error: false });
  const [saving, setSaving] = useState(false);

  // Edits are counted so that typing during a save still leaves the post marked unsaved.
  const [edits, setEdits] = useState(0);
  const [savedEdits, setSavedEdits] = useState(0);
  const content = useRef<unknown[]>(initial ? JSON.parse(initial.content_json) : []);
  const busy = useRef(false);

  const status = post?.status ?? 'draft';
  const dirty = edits !== savedEdits;
  useLeaveWarning(dirty);

  const change = (values: Partial<typeof form>) => {
    setForm((current) => ({ ...current, ...values }));
    setEdits((count) => count + 1);
  };

  const save = useCallback(
    async (action: PostAction) => {
      if (busy.current) return;
      busy.current = true;
      setSaving(true);
      setMessage({ text: action === 'autosave' ? '' : 'Saving…', error: false });
      try {
        const saved = await send<Post>(post ? 'PUT' : 'POST', `/api/admin/posts${post ? `/${post.id}` : ''}`, {
          ...form,
          slug: autoSlug ? '' : form.slug,
          tags: parseTags(form.tags),
          content: content.current,
          action,
          scheduled_for: action === 'schedule' && scheduledFor ? new Date(scheduledFor).toISOString() : null,
          base_updated_at: post?.updated_at,
        });
        if (!post) history.replaceState(null, '', `/admin/posts/${saved.id}`);
        setPost(saved);
        // A public URL should stay put, whatever happens to the title later.
        if (saved.status !== 'draft') setAutoSlug(false);
        if (autoSlug) setForm((current) => ({ ...current, slug: saved.slug }));
        setSavedEdits(edits);
        setMessage({ text: DONE[action], error: false });
      } catch (error) {
        setMessage({ text: (error as Error).message, error: true });
      } finally {
        busy.current = false;
        setSaving(false);
      }
    },
    [post, form, autoSlug, scheduledFor, edits],
  );

  // Drafts only: autosaving a published post would put half-finished sentences live.
  useEffect(() => {
    if (!dirty || saving || status !== 'draft' || message.error) return;
    const timer = setTimeout(() => void save('autosave'), AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [dirty, saving, status, message.error, save]);

  const remove = async () => {
    if (!post || !confirm(`Delete “${post.title}” and its history? This cannot be undone.`)) return;
    try {
      await send('DELETE', `/api/admin/posts/${post.id}`);
      setSavedEdits(edits);
      // Let the leave warning detach before navigating.
      setTimeout(() => location.assign('/admin'));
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
            {message.error || saving || !dirty ? message.text : 'Unsaved changes'}
          </span>
        </div>
        <div className="row">
          {post && (
            <>
              <a href={`/admin/posts/${post.id}/preview`} target="_blank">
                Preview
              </a>
              <a href={`/admin/posts/${post.id}/history`}>History</a>
              {status === 'published' && <a href={`/blog/${post.slug}`}>View post</a>}
            </>
          )}
          <button className="button" disabled={saving} onClick={() => void save('save')}>
            {status === 'draft' ? 'Save draft' : status === 'published' ? 'Update' : 'Save'}
          </button>
          {status !== 'published' && (
            <button className="button primary" disabled={saving} onClick={() => void save('publish')}>
              {status === 'scheduled' ? 'Publish now' : 'Publish'}
            </button>
          )}
        </div>
      </div>

      <div className="editor-columns">
        <div className="writing">
          <textarea
            className="title-input"
            aria-label="Title"
            placeholder="Title"
            rows={1}
            value={form.title}
            onChange={(event) => change({ title: event.target.value.replace(/\n/g, ' ') })}
          />
          <BlockEditor
            initialJson={initial?.content_json ?? '[]'}
            onChange={(blocks) => {
              content.current = blocks;
              setEdits((count) => count + 1);
            }}
          />
        </div>

        <aside aria-label="Post settings">
          {status !== 'published' && (
            <fieldset>
              <Field
                label="Publish at"
                type="datetime-local"
                value={scheduledFor}
                onChange={setScheduledFor}
                hint={`Your time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`}
              />
              <button className="button" disabled={saving || !scheduledFor} onClick={() => void save('schedule')}>
                {status === 'scheduled' ? 'Change time' : 'Schedule'}
              </button>
            </fieldset>
          )}
          <Field
            label="Slug"
            value={autoSlug ? slugify(form.title) || form.slug : form.slug}
            onChange={(slug) => {
              setAutoSlug(slug === '');
              change({ slug });
            }}
            hint="tonyhuang.dev/blog/…"
          />
          <Field label="Excerpt" multiline value={form.excerpt} onChange={(excerpt) => change({ excerpt })} />
          <Field label="Tags" value={form.tags} onChange={(tags) => change({ tags })} hint="Separate with commas" />
          <ImageField label="Cover image" value={form.cover_url} onChange={(cover_url) => change({ cover_url })} />
          {post && (
            <div className="row">
              {status !== 'draft' && (
                <button className="button" disabled={saving} onClick={() => void save('unpublish')}>
                  {status === 'published' ? 'Unpublish' : 'Cancel schedule'}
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
