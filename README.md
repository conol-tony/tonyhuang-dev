# tonyhuang.dev

Personal website of Tony Huang — writing, talks and projects.

Built with **Astro** and deployed to **Cloudflare Workers** with the Cloudflare CLI (`cf`). No Vercel, no Pages, no external services: everything runs on Cloudflare.

## Stack

| Piece | Choice |
| --- | --- |
| Site framework | [Astro](https://astro.build) (static output) |
| Hosting | Cloudflare Workers Static Assets via `@astrojs/cloudflare` |
| Deploy CLI | [`cf`](https://github.com/cloudflare/cf) (`npm run deploy`) |
| CI | GitHub Actions → `cf deploy` |
| Content | Markdown in `src/content/writing/` (Astro content collections) |
| Feeds | `/rss.xml` (`@astrojs/rss`), `/sitemap-index.xml` (`@astrojs/sitemap`) |

## Content structure

The site is modelled on poteto (Lauren Tan)'s personal web presence — see [`docs/content-structure.md`](docs/content-structure.md) for the research notes. In short: a quiet home page, a chronological writing feed, a speaking page, project pages, and an about page.

| Route | Source | What it holds |
| --- | --- | --- |
| `/` | `src/pages/index.astro`, `src/consts.ts`, `src/data/*` | Name + tagline, **Now** (current focus), latest 3 posts, featured projects, latest talk |
| `/writing/` | `src/pages/writing/index.astro` | Reverse-chronological list: title, date, reading time, excerpt |
| `/writing/<slug>/` | `src/pages/writing/[...slug].astro` | Essay: title, date, reading time, tags, prose, prev/next |
| `/speaking/` | `src/pages/speaking/index.astro` + `src/data/talks.ts` | Speaker blurb + talk entries (event — title, date · location, slides/video) |
| `/projects/` | `src/pages/projects/index.astro` + `src/data/projects.ts` | Projects grouped Now / Shipped / Past |
| `/about/` | `src/pages/about/index.astro` + `src/data/profile.ts` | Profile: bio, background timeline, elsewhere links |
| `/now/` | `src/pages/now/index.astro` + `src/data/now.ts` | Dated snapshot of what I'm focused on now |
| `/uses/` | `src/pages/uses/index.astro` + `src/data/uses.ts` | Hardware and software I use day to day |
| `/links/` | `src/pages/links/index.astro` | Where to find me online, email, RSS, blogroll |
| `/colophon/` | `src/pages/colophon/index.astro` | How the site is made (Astro + Cloudflare) |
| `/rss.xml` | `src/pages/rss.xml.ts` | Feed of all published writing |
| `/sitemap-index.xml` | `@astrojs/sitemap` | Auto-generated |
| `404` | `src/pages/404.astro` | Not-found page |

### Editing content

- **A new essay** — add `src/content/writing/YYYY-MM-DD-slug.md`:

  ```md
  ---
  title: 'Title'
  description: 'One-line excerpt shown in the feed.'
  pubDate: 2026-12-19
  tags: ['meta']
  ---

  Body in Markdown.
  ```

  Reading time is computed from the body (~200 wpm), so you don't set it by hand. Set `draft: true` to hide a post everywhere (including RSS and sitemap). The file name (minus `.md`) is the URL slug.

- **A talk** — add an object to `talks` in `src/data/talks.ts` (newest first; the page sorts by date).
- **A project** — add an object to `projects` in `src/data/projects.ts`; `status: 'now'` items are featured on the home page.
- **Profile** — edit `src/data/profile.ts` (bio paragraphs + background timeline).
- **Now** — edit `src/data/now.ts` and bump the `updated` date.
- **Uses** — edit `src/data/uses.ts`.
- **Navigation / footer / Now strip** — `NAV`, `FOOTER_NAV`, `NOW` and `SITE.links` in `src/consts.ts`.

## Local development

```sh
npm install
npm run dev       # astro dev
npm run build     # astro build → .cloudflare/output
npm run preview   # build + astro preview
```

Node >= 22.23.4 (CI uses Node 24).

## Deploying — the all-Cloudflare setup

1. **Domain** — register or transfer `tonyhuang.dev` at **Cloudflare Registrar**; the zone is then on Cloudflare DNS. (If the domain lives elsewhere, change its nameservers to the Cloudflare pair for the zone.)
2. **Login on a dev machine** — `npx cf auth login` (opens a browser to authorize the CLI for your Cloudflare account).
3. **First deploy** — `npm run deploy` (`cf deploy`). This builds the project and uploads the Worker `tonyhuang-dev` (see `cloudflare.config.ts`).
4. **Custom domain** — attach `tonyhuang.dev` to the Worker: Cloudflare dashboard → Workers & Pages → `tonyhuang-dev` → Settings → Domains & Routes → Add custom domain → `tonyhuang.dev` (also `www`, redirecting to the apex).
5. **CI deploys** — in the GitHub repo, add two Actions secrets:
   - `CLOUDFLARE_API_TOKEN` — a Cloudflare API token scoped to the account (Workers Scripts: Edit + Account Settings: Read), which is enough for `cf deploy`
   - `CLOUDFLARE_ACCOUNT_ID` — from the Cloudflare dashboard

   `.github/workflows/deploy.yml` then runs `npm ci && npm run build && npx cf deploy` on every push to `main`.
6. **Nice-to-haves, still all Cloudflare**
   - **Email Routing** — forward `hello@tonyhuang.dev` (or `tony@`) to your inbox, free.
   - **Web Analytics** — add the Cloudflare beacon for privacy-first traffic counts.
   - **Turnstile** — if you ever add a contact form.
   - Optional: `cf builds` can wire Workers Builds directly to the GitHub repo instead of Actions — pick one, not both.

## Notes

- Sample content in `src/content/writing/` and the example talk entry are placeholders — replace them with real writing.
- `AGENTS.md` holds notes for AI coding agents working in this repo.
