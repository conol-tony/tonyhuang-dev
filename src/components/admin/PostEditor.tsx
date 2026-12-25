import { useEffect, useRef, useState } from 'react';
import type { Post, PostAction } from '../../lib/posts';
import { effectiveStatus } from '../../lib/status';
import { MAX_SLUG, slugify } from '../../lib/text';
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
  clearBackup,
  parseTags,
  toProblem,
  useRecovery,
  useLeaveWarning,
  useNow,
  type Alt,
  type Problem,
} from './fields';

/** Drafts save themselves this long after the last edit… */
const AUTOSAVE_MS = 10_000;
/** …or at the latest this long after the first unsaved one, however fast you type. */
const AUTOSAVE_MAX_WAIT_MS = 60_000;
/** After a network or server error, autosave tries again this often. */
const RETRY_MS = 30_000;

const DONE: Record<PostAction, string> = {
  save: 'Saved',
  autosave: 'Saved automatically',
  publish: 'Published',
  schedule: 'Scheduled',
  unpublish: 'Moved back to drafts',
};

interface Form {
  title: string;
  slug: string;
  excerpt: string;
  tags: string;
  cover_url: string;
  cover_alt: Alt;
}

interface Draft {
  form: Form;
  content: unknown[];
  scheduledFor: string;
  /** Whether the slug still follows the title, or was typed. */
  autoSlug: boolean;
}

const formOf = (post: Post | null): Form => ({
  title: post?.title === 'Untitled' ? '' : (post?.title ?? ''),
  slug: post?.slug ?? '',
  excerpt: post?.excerpt ?? '',
  tags: post?.tags.join(', ') ?? '',
  cover_url: post?.cover_url ?? '',
  cover_alt: post?.cover_alt ?? null,
});

const backupDocument = (id: string | undefined) => `post/${id ?? 'new'}`;
const followsTitle = (post: Post | null) => !post || /^untitled(-\d+)?$/.test(post.slug);
const confirmedFor = (post: Post | null) => (post && followsTitle(post) ? { title: formOf(post).title, slug: post.slug } : null);

/** A UTC timestamp as the value of a datetime-local input, in the browser's time zone. */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null);
const formatLocal = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** True when `slug` is what `resolveSlug` would generate for `titleSlug`, with or without a `-N` suffix. */
function slugMatchesTitle(slug: string, titleSlug: string): boolean {
  if (slug === titleSlug) return true;
  const match = slug.match(/^(.+)-(\d+)$/);
  return !!match && match[1] === slugify(titleSlug, MAX_SLUG - match[2].length - 1);
}

const staleText = (movedOn: boolean | undefined, status: string) =>
  !movedOn
    ? STALE_BACKUP
    : status === 'draft'
      ? 'It was saved again elsewhere while you were choosing. Choose again which to keep.'
      : `It was saved again elsewhere while you were choosing, and is now ${status}: overwriting changes what readers ${status === 'published' ? 'see now' : 'will see'}. Choose again which to keep.`;

const liveWarning = (status: string, edits = 'your recovered edits') =>
  `This post is ${status === 'published' ? 'live' : 'scheduled'}. Overwriting puts ${edits} ${status === 'published' ? 'in front of readers now' : 'live when it goes out'}. Continue?`;

const conflictText = (text: string, status: string) =>
  status === 'draft' ? text : `${text} It is now ${status}: overwriting changes what readers ${status === 'published' ? 'see now' : 'will see'}.`;

export default function PostEditor({ post: initial }: { post: Post | null }) {
  const [post, setPost] = useState(initial);
  const [form, setForm] = useState(() => formOf(initial));
  // Until the author edits it, the slug of a post that was never titled follows the title.
  const [autoSlug, setAutoSlug] = useState(followsTitle(initial));
  const [scheduledFor, setScheduledFor] = useState(toLocalInput(initial?.scheduled_for ?? null));
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  // The slug the server gave the title it was sent with; shown until the title changes again.
  const [confirmedSlug, setConfirmedSlug] = useState(() => confirmedFor(initial));
  const [staleNote, setStaleNote] = useState('');
  // After a conflict shows the newer version, the version these edits were made on, until the author chooses.
  const [behind, setBehind] = useState<string | null>(null);

  // Edits are counted so that typing during a save still leaves the post marked unsaved.
  const [edits, setEdits] = useState(0);
  const [savedEdits, setSavedEdits] = useState(0);
  const editsRef = useRef(0);
  const content = useRef<unknown[]>(initial ? JSON.parse(initial.content_json) : []);
  // Bumping `key` remounts the block editor with `json`, to load a recovered or newer version.
  const [editorDoc, setEditorDoc] = useState({ key: 0, json: initial?.content_json ?? '[]' });
  const firstUnsavedAt = useRef<number | null>(null);
  const busy = useRef(false);
  const uploads = useUploads();
  const now = useNow();

  // A scheduled post is live from its time on, even if the page was opened before.
  const status = post ? effectiveStatus(post, new Date(now).toISOString()) : 'draft';
  const dirty = edits !== savedEdits;
  useLeaveWarning(dirty);
  const recovery = useRecovery<Draft, Post | null>({
    document: backupDocument(post?.id),
    read: () => ({ form, content: content.current, scheduledFor, autoSlug }),
    same: (value) =>
      JSON.stringify(value.form) === JSON.stringify(formOf(post)) &&
      JSON.stringify(value.content) === (post?.content_json ?? '[]') &&
      value.scheduledFor === toLocalInput(post?.scheduled_for ?? null),
    apply: (value) => {
      load(post, value);
      markEdited();
    },
    saved: post,
    base: behind ?? post?.updated_at ?? '',
    dirty,
    version: edits,
  });
  const { key, stale } = recovery;
  // Edits that followed the title meet a version that is out: its address stays put.
  useEffect(() => {
    if (!autoSlug || status === 'draft' || !post) return;
    setAutoSlug(false);
    setForm((current) => ({ ...current, slug: post.slug }));
  }, [autoSlug, status, post]);
  // Read after an awaited save, when this render's values are out of date.
  const latest = useRef({ form, scheduledFor, autoSlug });
  latest.current = { form, scheduledFor, autoSlug };

  const markEdited = () => {
    editsRef.current += 1;
    setEdits(editsRef.current);
    firstUnsavedAt.current ??= Date.now();
    setNotice('');
    // An error about the input is out of date once the input changes; autosave picks up again.
    setProblem((current) => (current?.kind === 'invalid' ? null : current));
  };
  const change = (values: Partial<Form>) => {
    setForm((current) => ({ ...current, ...values }));
    markEdited();
  };

  /** Puts a version into every field, as the new starting point. */
  const load = (next: Post | null, values: Draft | null) => {
    setForm(values?.form ?? formOf(next));
    content.current = values?.content ?? (next ? JSON.parse(next.content_json) : []);
    setEditorDoc((current) => ({ key: current.key + 1, json: JSON.stringify(content.current) }));
    setScheduledFor(values?.scheduledFor ?? toLocalInput(next?.scheduled_for ?? null));
    setAutoSlug(values?.autoSlug ?? followsTitle(next));
    setConfirmedSlug(confirmedFor(next));
  };

  // The server shortens slugs and adds -2, -3… when one is taken, so the slug it gave a title is the truth.
  const titleSlug = slugify(form.title);
  const confirmed =
    confirmedSlug && confirmedSlug.title === form.title
      ? confirmedSlug.slug
      : // A saved post opened again: its slug may be a shortened -N form of the title, as long as the title is unchanged.
        post && titleSlug && form.title === formOf(post).title && slugMatchesTitle(post.slug, titleSlug)
        ? post.slug
        : null;
  const shownSlug = autoSlug ? (confirmed ?? (titleSlug || form.slug)) : form.slug;
  const slugPending = autoSlug && confirmed === null;

  const save = async (action: PostAction, { overwrite = false } = {}) => {
    if (busy.current) return;
    // Only "Overwrite with mine" may replace what was saved after the recovered edits were made.
    if (stale && !overwrite) return;
    if (uploads.pending) {
      setProblem({ text: 'Wait for the image upload to finish.', kind: 'invalid' });
      return;
    }
    const goesPublic = action === 'publish' || action === 'schedule' || (status !== 'draft' && action !== 'unpublish');
    if (goesPublic && !form.title.trim()) {
      setProblem({ text: status === 'draft' ? 'Add a title before publishing' : `A ${status} post needs a title`, kind: 'invalid', field: 'title' });
      return;
    }
    if (status !== 'draft' && !autoSlug && !form.slug.trim()) {
      setProblem({ text: `A ${status} post needs a slug: its address would change`, kind: 'invalid', field: 'slug' });
      return;
    }
    const nextSlug = slugify(form.slug);
    if (
      status === 'published' &&
      action !== 'unpublish' &&
      post &&
      nextSlug &&
      nextSlug !== post.slug &&
      !confirm(`This moves the post from /blog/${post.slug} to /blog/${nextSlug}. The old address will redirect. Continue?`)
    ) {
      return;
    }

    busy.current = true;
    setSaving(true);
    const editsAtStart = editsRef.current;
    const sent = { title: form.title, slug: form.slug, scheduledFor, autoSlug };
    // A pending conflict keeps the older base, so the server refuses even a save that slips past the checks here.
    const base = stale?.base ?? behind ?? post?.updated_at;
    try {
      const saved = await send<Post>(post ? 'PUT' : 'POST', `/api/admin/posts${post ? `/${post.id}` : ''}`, {
        ...form,
        slug: autoSlug ? '' : form.slug,
        tags: parseTags(form.tags),
        content: content.current,
        action,
        // A scheduled post's time is part of what Save saves; for a draft it only matters when scheduling.
        scheduled_for:
          action === 'schedule' || (status === 'scheduled' && action === 'save')
            ? scheduleMoved || !post?.scheduled_for
              ? fromLocalInput(scheduledFor)
              : post.scheduled_for
            : null,
        base_updated_at: overwrite ? (stale ? stale.current?.updated_at : problem?.current?.updated_at) : base,
      });
      const unchanged = editsAtStart === editsRef.current;
      if (!post) history.replaceState(null, '', `/admin/posts/${saved.id}`);
      setPost(saved);
      // The server's slug and time replace what was sent, unless they were edited while it saved.
      const now = latest.current;
      const slugUntouched = now.form.slug === sent.slug && now.autoSlug === sent.autoSlug;
      // A public URL should stay put, whatever happens to the title later.
      if (saved.status !== 'draft' && slugUntouched) setAutoSlug(false);
      if (sent.autoSlug) setConfirmedSlug({ title: sent.title, slug: saved.slug });
      if (slugUntouched) setForm((current) => ({ ...current, slug: saved.slug }));
      if (saved.scheduled_for && now.scheduledFor === sent.scheduledFor) setScheduledFor(toLocalInput(saved.scheduled_for));
      setSavedEdits(editsAtStart);
      // Only the overwrite itself settles a recovery conflict; an earlier save finishing late must not.
      if (overwrite) {
        recovery.resolve();
        setStaleNote('');
        setBehind(null);
      }
      // Only this editor's own copy goes; other tabs keep theirs. A new post's copy moves to its id.
      if (unchanged || !post) clearBackup(key);
      if (unchanged) {
        firstUnsavedAt.current = null;
      }
      setProblem(null);
      setNotice(action === 'schedule' && saved.scheduled_for ? `Scheduled for ${formatLocal(saved.scheduled_for)}` : DONE[action]);
    } catch (error) {
      const failure = toProblem(error);
      if (failure.kind === 'conflict') {
        const current = failure.current as Post;
        // Show the post as it is now, published perhaps, so overwriting is a choice about that.
        setPost(current);
        if (current.scheduled_for && latest.current.scheduledFor === toLocalInput(post?.scheduled_for ?? null)) {
          setScheduledFor(toLocalInput(current.scheduled_for));
        }
        // Saved again elsewhere while choosing: the choice now applies to that newer version.
        if (stale) {
          recovery.updateStale(current);
          setStaleNote('');
        } else {
          setBehind(base ?? null);
          setProblem({ ...failure, text: conflictText(failure.text, effectiveStatus(current, new Date().toISOString())), action });
        }
      } else setProblem({ ...failure, action });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  // Drafts only: autosaving a published post would put half-finished sentences live.
  useEffect(() => {
    if (!dirty || saving || status !== 'draft' || uploads.pending || stale) return;
    if (problem && problem.kind !== 'transient') return;
    const waited = Date.now() - (firstUnsavedAt.current ?? Date.now());
    const delay = problem ? RETRY_MS : Math.min(AUTOSAVE_MS, Math.max(0, AUTOSAVE_MAX_WAIT_MS - waited));
    const timer = setTimeout(() => void saveRef.current('autosave'), delay);
    return () => clearTimeout(timer);
  }, [edits, dirty, saving, status, problem, uploads.pending, stale]);

  // After signing in again in another tab, coming back here saves a draft straight away.
  useEffect(() => {
    if (problem?.kind !== 'auth' || status !== 'draft') return;
    const retry = () => void saveRef.current('autosave');
    addEventListener('focus', retry);
    return () => removeEventListener('focus', retry);
  }, [problem, status]);

  const copyAsDraft = async () => {
    try {
      const copy = await send<Post>('POST', '/api/admin/posts', {
        ...form,
        title: `${(form.title || 'Untitled').slice(0, 285)} (my version)`,
        slug: '',
        tags: parseTags(form.tags),
        content: content.current,
      });
      const text = `Your version is saved as a new draft: “${copy.title}”. Open it from Posts.`;
      if (stale) setStaleNote(text);
      else setProblem((current) => current && { ...current, text });
    } catch (error) {
      setProblem(toProblem(error));
    }
  };

  const remove = async () => {
    if (!post || !confirm(`Delete “${post.title || 'Untitled'}” and its history? This cannot be undone.`)) return;
    try {
      await send('DELETE', `/api/admin/posts/${post.id}`);
      setSavedEdits(editsRef.current);
      clearBackup(key);
      // Let the leave warning detach before navigating.
      setTimeout(() => location.assign('/admin'));
    } catch (error) {
      setProblem(toProblem(error));
    }
  };

  const blocked = saving || uploads.pending > 0 || !!stale;
  const loadTheirs = (current: Post) => {
    setPost(current);
    load(current, null);
    setSavedEdits(editsRef.current);
    firstUnsavedAt.current = null;
    recovery.resolve();
    setStaleNote('');
    setBehind(null);
    clearBackup(key);
    setProblem(null);
    setNotice('Loaded the latest saved version');
  };
  // The input holds whole minutes; the stored time may have seconds.
  const scheduleMoved = status === 'scheduled' && !!post?.scheduled_for && scheduledFor !== toLocalInput(post.scheduled_for);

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
          <PreviewButton
            data={() => ({ kind: 'post', id: post?.id, ...form, tags: parseTags(form.tags), content: content.current, status, slug: shownSlug })}
          />
          {post && (
            <>
              <a href={`/admin/posts/${post.id}/history`}>History</a>
              {status === 'published' && <a href={`/blog/${post.slug}`}>View post</a>}
            </>
          )}
          <button className="button" disabled={blocked} onClick={() => void save('save')}>
            {status === 'draft' ? 'Save draft' : 'Update'}
          </button>
          {status !== 'published' && (
            <button className="button primary" disabled={blocked} onClick={() => void save('publish')}>
              {status === 'scheduled' ? 'Publish now' : 'Publish'}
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
            problem={{ text: staleNote || staleText(stale.movedOn, status), kind: 'conflict', current: stale.current }}
            saving={saving}
            onOverwrite={() => {
              if (status !== 'draft' && !confirm(liveWarning(status))) return;
              void save('save', { overwrite: true });
            }}
            onCopy={() => void copyAsDraft()}
            copyLabel="Save mine as a new draft"
            onLoadTheirs={() => loadTheirs(stale.current!)}
          />
        )}
        {problem && (
          <ProblemBar
            problem={problem}
            saving={saving}
            retrying={status === 'draft'}
            onOverwrite={() => {
              const action = problem.action === 'autosave' || !problem.action ? 'save' : (problem.action as PostAction);
              if (status !== 'draft' && action !== 'unpublish' && !confirm(liveWarning(status, 'your edits'))) return;
              void save(action, { overwrite: true });
            }}
            onCopy={() => void copyAsDraft()}
            copyLabel="Save mine as a new draft"
            onLoadTheirs={() => loadTheirs(problem.current as Post)}
          />
        )}
      </div>

      <div className="editor-columns">
        <div className="writing">
          <textarea
            className="title-input"
            aria-label="Title"
            aria-invalid={problem?.field === 'title' || undefined}
            placeholder="Title"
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
        </div>

        <aside aria-label="Post settings">
          {status !== 'published' && (
            <fieldset>
              <Field
                label={status === 'scheduled' ? 'Goes live at' : 'Publish at'}
                type="datetime-local"
                value={scheduledFor}
                invalid={problem?.field === 'scheduled_for'}
                onChange={(value) => {
                  setScheduledFor(value);
                  if (status === 'scheduled') markEdited();
                }}
                hint={
                  status === 'scheduled' && post?.scheduled_for ? (
                    scheduleMoved ? (
                      <>Still set for {formatLocal(post.scheduled_for)}. Press Update to move it.</>
                    ) : (
                      <>Confirmed: goes live {formatLocal(post.scheduled_for)}</>
                    )
                  ) : (
                    `Your time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`
                  )
                }
              />
              {status === 'draft' && (
                <button className="button" disabled={blocked || !scheduledFor} onClick={() => void save('schedule')}>
                  Schedule
                </button>
              )}
            </fieldset>
          )}
          <Field
            label="Slug"
            value={shownSlug}
            invalid={problem?.field === 'slug'}
            onChange={(slug) => {
              setAutoSlug(slug === '' && status === 'draft');
              change({ slug });
            }}
            hint={
              status === 'published'
                ? 'Changing it moves the post; the old address redirects.'
                : `tonyhuang.dev/blog/${shownSlug || '…'}${slugPending && shownSlug ? ' (confirmed when saved)' : ''}`
            }
          />
          <Field label="Excerpt" multiline value={form.excerpt} onChange={(excerpt) => change({ excerpt })} />
          <Field label="Tags" value={form.tags} onChange={(tags) => change({ tags })} hint="Separate with commas" />
          <ImageField
            label="Cover image"
            invalid={problem?.field === 'cover_url'}
            value={form.cover_url}
            onChange={(cover_url) => change({ cover_url })}
            alt={form.cover_alt}
            onAltChange={(cover_alt) => change({ cover_alt })}
          />
          {post && (
            <div className="row">
              {status !== 'draft' && (
                <button className="button" disabled={blocked} onClick={() => void save('unpublish')}>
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
