import { useRef, useState } from 'react';
import type { Profile } from '../../lib/profile';
import BlockEditor from './BlockEditor';
import { send } from './client';
import { Field, ImageField, useLeaveWarning } from './fields';

export default function ProfileEditor({ profile }: { profile: Profile }) {
  const [form, setForm] = useState({
    name: profile.name,
    headline: profile.headline,
    location: profile.location,
    avatar_url: profile.avatar_url ?? '',
    links: profile.links,
  });
  const bio = useRef<unknown[]>(JSON.parse(profile.bio_json));
  const [message, setMessage] = useState({ text: '', error: false });
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  useLeaveWarning(dirty);

  const change = (values: Partial<typeof form>) => {
    setForm((current) => ({ ...current, ...values }));
    setDirty(true);
  };
  const changeLink = (index: number, values: Partial<Profile['links'][number]>) =>
    change({ links: form.links.map((link, i) => (i === index ? { ...link, ...values } : link)) });

  const save = async () => {
    setSaving(true);
    setDirty(false);
    try {
      await send('PUT', '/api/admin/profile', { ...form, bio: bio.current });
      setMessage({ text: 'Saved', error: false });
    } catch (error) {
      setDirty(true);
      setMessage({ text: (error as Error).message, error: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="editor">
      <div className="toolbar">
        <div className="row">
          <h1>Profile</h1>
          <span className={message.error ? 'error' : 'hint'} role="status">
            {dirty && !message.error ? 'Unsaved changes' : message.text}
          </span>
        </div>
        <button className="button primary" disabled={saving} onClick={() => void save()}>
          Save
        </button>
      </div>
      <div className="editor-columns">
        <div className="writing">
          <Field label="Name" value={form.name} onChange={(name) => change({ name })} />
          <Field label="Headline" value={form.headline} onChange={(headline) => change({ headline })} />
          <div className="field">
            <span>Bio</span>
            <BlockEditor
              initialJson={profile.bio_json}
              onChange={(blocks) => {
                bio.current = blocks;
                setDirty(true);
              }}
            />
          </div>
        </div>
        <aside aria-label="Profile details">
          <ImageField label="Photo" value={form.avatar_url} onChange={(avatar_url) => change({ avatar_url })} />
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
                  onChange={(event) => changeLink(index, { href: event.target.value })}
                />
                <button
                  className="link"
                  onClick={() => change({ links: form.links.filter((_, i) => i !== index) })}
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              className="button"
              onClick={() => change({ links: [...form.links, { label: '', href: '' }] })}
            >
              Add link
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
