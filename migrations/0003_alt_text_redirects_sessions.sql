-- Alt text: NULL means not written yet, '' means the image is decorative.
ALTER TABLE posts ADD COLUMN cover_alt TEXT;
ALTER TABLE projects ADD COLUMN image_alt TEXT;

-- Pixel size of uploads, so pages can reserve space for images before they load.
ALTER TABLE media ADD COLUMN width INTEGER;
ALTER TABLE media ADD COLUMN height INTEGER;

-- Consecutive autosaves update one revision; this is when it last changed.
ALTER TABLE post_revisions ADD COLUMN updated_at TEXT;

-- Old slugs of posts that were live, so links keep working after a rename.
CREATE TABLE post_slug_redirects (
  slug TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts (id) ON DELETE CASCADE
);
CREATE INDEX post_slug_redirects_post ON post_slug_redirects (post_id);

-- Sessions ended by signing out, kept until they would have expired anyway.
CREATE TABLE revoked_sessions (
  signature TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
