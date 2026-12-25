# tonyhuang.dev

Personal website of Tony Huang: **Profile**, **Blog** and **Projects**, with a private editor at `/admin`.

Everything runs on Cloudflare: an [Astro](https://astro.build) site in one Worker, content in D1, images in R2.

| Piece | Choice |
| --- | --- |
| Site | Astro, server-rendered by `@astrojs/cloudflare` |
| Content | Cloudflare D1 (`tonyhuang-dev-db`), schema in `migrations/` |
| Images | Cloudflare R2 (`tonyhuang-dev-media`), served from `/media/…` |
| Editor | [BlockNote](https://www.blocknotejs.org) 0.47 with the shadcn theme, as in Conol, without collaboration |
| Scheduling | Cron Trigger every 5 minutes |
| Config and deploy | `cloudflare.config.ts` and the [`cf`](https://github.com/cloudflare/cf) CLI |

## Local development

Node >= 22.23.4.

```sh
npm install
cp .dev.vars.example .dev.vars   # then set a password and a secret
npm run db:migrate:local         # creates the local D1 with the starting content
npm run dev                      # http://localhost:4321, editor at /admin
```

Local D1 and R2 live in `.cloudflare/state`; delete that folder to start over.

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server with local D1 and R2 |
| `npm run preview` | Builds, then runs the real Worker bundle locally |
| `npm run check` | Generates binding types and type-checks |
| `npm test` | Builds, then runs all tests, including requests against the built Worker |
| `npm run test:unit` | Tests that need no build |
| `npm run test:e2e` | Builds, then drives the editor in headless Chromium (Playwright); run `npx playwright install chromium-headless-shell` once |
| `npm run db:migrate:local` / `:remote` | Applies `migrations/*.sql` |
| `npm run deploy` | Builds and deploys to production |

## How it works

**Routes.** Public: `/`, `/blog`, `/blog/[slug]`, `/projects`, `/projects/[slug]`, `/rss.xml`, `/sitemap.xml`, `/media/…`. Old URLs (`/writing/…`, `/about`, `/now` and so on) redirect. Private: `/admin/**` and `/api/admin/**`.

**Data model** (`migrations/`). Times are ISO 8601 UTC strings.

| Table | Holds |
| --- | --- |
| `posts` | One row per post: metadata, `status` (`draft`, `scheduled`, `published`), BlockNote JSON, rendered HTML |
| `post_revisions` | Saved versions, labelled `save`, `autosave`, `publish` or `restore` |
| `post_slug_redirects` | Old slugs of live posts, which redirect to the current one |
| `projects` | Projects, `draft` or `published`, ordered by `sort_order` |
| `profile` | A single row |
| `media` | A log of uploads to R2, with image width and height |
| `login_attempts` | Counters for the login rate limit |
| `revoked_sessions` | Sessions ended by signing out, until they would have expired |

**Visibility.** A post is public when it is `published`, or `scheduled` with `scheduled_for` in the past. Every public query uses that one condition (`VISIBLE` in `src/lib/posts.ts`), and the admin uses the same rule (`effectiveStatus` in `src/lib/status.ts`): a scheduled post that is due shows as published, and is treated as live when saving or restoring, before the cron tidies its status.

**Saving.** Drafts save themselves 10 seconds after the last edit, and at least once a minute while you keep typing; after a network error they try again every 30 seconds. Published and scheduled posts save only when you press the button; for a scheduled post, Update also saves a changed time. A post that is live or scheduled needs a title and a slug, whichever way it is saved or restored. Every open editor also keeps its own copy of unsaved edits in the browser's local storage, so a save in one tab never removes another tab's copy, and offers copies back after a crash or a closed tab. Each copy records the version it was made on; bringing back one made on an older version stops autosave and every save button until you choose to overwrite, keep it as a new draft, or load the saved version; if the post went live meanwhile, overwriting asks first. Copies are listed one by one, and can't be brought back while a save is in flight. A copy is read again just before it is brought back or discarded, so a newer one written meanwhile by another tab is never replaced by what the prompt showed, and the edits in the editor when you bring a copy back are kept as a copy of their own. Edits made while a save is in flight are kept, including the slug and the publish time. Publishing waits for image uploads to finish.

**Revisions.** A revision is added when the title or body changes, and when a post goes live. Autosaves less than 10 minutes apart update one revision instead of adding many. History shows 50 versions per page. Restoring adds a new revision; it does not change the slug, excerpt, tags, cover or status, and on a live post it asks first. The server checks again at that moment, so a post that went live after the page opened still asks.

**Conflicts.** Each save sends the `updated_at` it started from, and the database only accepts it if that is still current (posts, projects and the profile). Otherwise the editor offers to overwrite, to save your version as a new draft, or to load the saved one. If the newer version is published or scheduled, the editor shows that status and asks before overwriting it. Nothing is overwritten silently by another tab or device.

**Slugs.** New posts get a slug from the title, cut at a word, up to 80 characters including any `-2` suffix, and never an old address of another post; the seeded posts keep their dated slugs so their URLs stay put. When a live post's slug changes, the old one redirects (301).

**Projects.** A project page exists when the project has a body. A project without a body links straight to its own site from the list, and `/projects/[slug]` redirects there; without a site either, the page is kept but marked `noindex`. The sitemap lists only projects with a body.

**Images.** Uploads record their width and height, which the site puts on `<img>` to avoid layout shift. Each image has alt text, or is marked decorative (`alt=""`); without either, the caption is used.

**Preview.** Preview renders what is in the editor now, saved or not, in a new tab. The history page's links show saved versions, and say so.

**Rendering.** `src/lib/render.ts` turns BlockNote JSON into HTML on save. It replaces `@blocknote/server-util`, which needs jsdom. It escapes all text and allows only known blocks and URL schemes. If you add a block type to `src/components/admin/schema.ts`, add it there too; a test fails if you forget.

**Code blocks.** Highlighted on save, so public pages need no JavaScript and no work per request. Code that has not changed since the last save keeps its colours without loading Shiki: the first use of a grammar in a Worker takes up to half a second of CPU time, and Cloudflare stops requests that go over the plan's limit. `src/lib/highlight.ts` uses Shiki with its JavaScript regex engine and holds the list of languages, which is also the editor's language menu: CSS, Diff, Go, HTML, JavaScript, JSON, JSON with Comments, JSX, Markdown, Python, Rust, Shell, SQL, TOML, TSX, TypeScript and YAML. Plain text and other languages are shown without colour, and so is new code beyond 20,000 characters in one save. To add a language, add it to both lists in that file. The HTML has only class names (`token-keyword`); the colours are the `--code-token-…` variables in `src/styles/prose.css`. A post saved before a renderer change keeps its old HTML until it is saved again; code that already has colours keeps them until it is edited.

**Login.** One password. The session is an HMAC-signed, HttpOnly cookie that lasts 14 days; changing either secret signs every device out, and signing out revokes that session on the server. A browser that has signed in before carries a signed device cookie and gets its own five attempts per 15 minutes, so someone else on the same network cannot lock it out; other browsers share five attempts per IP address, and after 50 failures from anywhere in 15 minutes only known devices can try.

**Headers.** Every response has a Content Security Policy. Public pages are cached with `max-age=0, must-revalidate` (RSS and the sitemap for 5 minutes); admin pages and errors are not cached. URLs with a trailing slash redirect to the version without one.

**Starting content.** `migrations/0002_seed_content.sql` imports the old site's essays; `0004_seed_editor_notes.sql` adds a dated editor's note to the two that describe the old site, if they are still unedited. The "TH" initials on the profile are a stand-in until a photo is uploaded.

### Typography

`src/styles/fonts.css` holds the font families, their metric-matched fallbacks and the type scale; the public site and the admin both load it. Newsreader sets titles and text, Instrument Sans the navigation, dates and captions, IBM Plex Mono the code. `src/styles/prose.css` styles article bodies, and `src/styles/admin.css` repeats its look inside the editor, so change the two together.

## Deploying

One-time setup:

1. **R2**: the bucket `tonyhuang-dev-media` exists. In a new account, enable R2 in the Cloudflare dashboard first, then run `npx wrangler r2 bucket create tonyhuang-dev-media --update-config=false`.
2. **D1**: the database exists. For a new one, run `npx wrangler d1 create tonyhuang-dev-db` and put its id in `cloudflare.config.ts`, `wrangler.d1.jsonc` and the `db:migrate:local` script.
3. **Secrets**:
   ```sh
   npx wrangler secret put ADMIN_PASSWORD --name tonyhuang-dev
   openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET --name tonyhuang-dev
   ```
4. **CLI login**: `npx cf auth login`.
5. **Domain**: add the `tonyhuang.dev` zone to the Cloudflare account, switch the nameservers at the registrar, then attach the domain to the Worker under Settings → Domains & Routes.

Each deploy:

```sh
npm run db:migrate:remote
npm run deploy
```

**CI.** `.github/workflows/deploy.yml` runs the tests and the browser tests, then migrates and deploys on every push to `main`. It needs two repository secrets: `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit, D1: Edit, Workers R2 Storage: Edit, Account Settings: Read).
