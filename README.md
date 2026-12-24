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
| `npm run db:migrate:local` / `:remote` | Applies `migrations/*.sql` |
| `npm run deploy` | Builds and deploys to production |

## How it works

**Routes.** Public: `/`, `/blog`, `/blog/[slug]`, `/projects`, `/projects/[slug]`, `/rss.xml`, `/sitemap.xml`, `/media/…`. Old URLs (`/writing/…`, `/about`, `/now` and so on) redirect. Private: `/admin/**` and `/api/admin/**`.

**Data model** (`migrations/0001_init.sql`). Times are ISO 8601 UTC strings.

| Table | Holds |
| --- | --- |
| `posts` | One row per post: metadata, `status` (`draft`, `scheduled`, `published`), BlockNote JSON, rendered HTML |
| `post_revisions` | Every saved version, labelled `save`, `autosave`, `publish` or `restore` |
| `projects` | Projects, `draft` or `published`, ordered by `sort_order` |
| `profile` | A single row |
| `media` | A log of uploads to R2 |
| `login_attempts` | Counters for the login rate limit |

**Visibility.** A post is public when it is `published`, or `scheduled` with `scheduled_for` in the past. Every public query uses that one condition (`VISIBLE` in `src/lib/posts.ts`), so a scheduled post appears on time; the cron only tidies its status afterwards.

**Saving.** Drafts save themselves 10 seconds after the last edit. Published and scheduled posts save only when you press the button, and saving a published post updates the live page. A revision is added whenever the title or body changes, and when a post goes live. Restoring an old version adds a new revision; it does not change the slug, excerpt, tags, cover or status.

**Rendering.** `src/lib/render.ts` turns BlockNote JSON into HTML on save. It replaces `@blocknote/server-util`, which needs jsdom. It escapes all text and allows only known blocks and URL schemes. If you add a block type to `src/components/admin/schema.ts`, add it there too; a test fails if you forget.

**Login.** One password. The session is an HMAC-signed, HttpOnly cookie that lasts 14 days; changing either secret signs every device out. Five attempts per address are allowed every 15 minutes.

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

**CI.** `.github/workflows/deploy.yml` tests, migrates and deploys on every push to `main`. It needs two repository secrets: `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit, D1: Edit, Workers R2 Storage: Edit, Account Settings: Read).
