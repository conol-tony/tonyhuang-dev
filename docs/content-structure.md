# Content structure — research notes

Reference: the personal web presence of **poteto** (Lauren Tan).

Lauren Tan's web presence is split into three layers, and each layer does exactly one job. This note records what each one contains, then maps it onto the structure of tonyhuang.dev.

## Layer 1 — the identity page: `poteto.github.io`

A GitHub Pages site built from a single README (`poteto/poteto.github.io`, created 2026-03-01).

- Page title: `lauren`
- Body: the name, and one question — **"Hi! Are you looking for noodle?"** — linking to the project page.
- No navigation, no bio, no feed.

**Takeaway:** the personal home page is a *router*, not a résumé. It answers "who is this, and what are they doing now?" and sends you to the one place you probably want.

## Layer 2 — writing and speaking: `no.lol`

**Writing home (`/`)** — title "Writing | no.lol - A blog by Lauren Tan":

- A hero bio block at the top: a one-line intro, then one paragraph (role, past roles, what she writes about).
- A reverse-chronological feed of posts. Each entry carries: **title, date, reading time, excerpt, "Read more"**.
- No tags, no categories, no filters — a single chronological feed. (As of the snapshot: 33 posts, 2014 → 2020.)
- Footer: `© 2026 Lauren Tan`.

**Speaking page (`/speaking/`)**:

- A speaker pitch block: "Looking for a speaker for your upcoming tech conference?", a bio paragraph, a contact email ("Get in touch!").
- Then a list of talks, newest first. Each entry has a fixed shape:
  - heading `Event Name — Talk Title`
  - meta line `Date · Location`
  - optional `View slides` link (some have none)
  - one-paragraph description
- Individual talks can have their own pages (`/speaking/2019/tsconf/`).

**Takeaway:** two content types — essays and talks — each with its own page and its own fixed entry template, both sorted newest first.

## Layer 3 — the project page: `poteto.github.io/noodle/`

A single-product landing page:

- Top bar: version (`v0.1.5`) + license (`MIT License`)
- `H1` wordmark (`NOODLE`), `H2` tagline ("Skills that run themselves"), one-line pitch
- An install block: "Ask your agent" + a copyable snippet pointing at `INSTALL.md`
- Four feature sections: Skills, Scheduling, Brain, Modes — each a heading + one sentence
- Footer: `LAUREN TAN © 2026` + license

**Takeaway:** one page per project: what it is, how to get it, what it does — nothing else.

## Mapping onto tonyhuang.dev

| poteto layer | tonyhuang.dev | Implementation |
| --- | --- | --- |
| `poteto.github.io` identity page | `/` — name, tagline, **Now**, latest writing, featured projects, latest talk | `src/pages/index.astro`, `NOW` in `src/consts.ts` |
| no.lol writing feed | `/writing/` (+ `/writing/<slug>/`) — title, date, reading time, excerpt; post page with tags and prev/next | `src/content/writing/*.md`, `src/pages/writing/` |
| no.lol speaking page | `/speaking/` — speaker blurb + `Event — Title`, `Date · Location`, slides/video, description | `src/data/talks.ts`, `src/pages/speaking/index.astro` |
| noodle project page | `/projects/` — one entry per project, grouped Now / Shipped / Past | `src/data/projects.ts`, `src/pages/projects/index.astro` |
| (implicit) about / contact | `/about/` — bio, Now, elsewhere links | `src/pages/about/index.astro`, `SITE.links` |
| (implicit) feed | `/rss.xml`, `/sitemap-index.xml` | `src/pages/rss.xml.ts`, `@astrojs/sitemap` |

Deliberate omissions, kept from poteto: no tag pages, no search, no comments, no newsletter box — a single chronological feed is enough until it isn't.

## 附录：参考文献

1. lauren — poteto.github.io（个人身份页）: https://poteto.github.io/
2. Noodle 项目页（poteto.github.io/noodle/）: https://poteto.github.io/noodle/
3. Writing | no.lol - A blog by Lauren Tan（写作首页）: https://www.no.lol/
4. Speaking | no.lol（演讲页）: https://www.no.lol/speaking/
5. 单场演讲页示例（TSConf）: https://www.no.lol/speaking/2019/tsconf/
6. poteto/poteto.github.io 仓库（README 即主页；提交历史 2026-03 ~ 2026-09）: https://github.com/poteto/poteto.github.io
7. poteto GitHub 仓库列表（noodle、how、brainmaxxing 等）: https://github.com/poteto
8. poteto.fyi — 第三方整理的 Lauren Tan 资料站（非本人站点，仅作主题索引参考）: https://poteto.fyi/en/
9. Slash Pages — 个人站“斜杠页面”命名汇总: https://slashpages.net/
10. Personal Website Ideas for Developers: 15 Sections Worth Adding — slategit: https://slategit.com/blog/personal-website-ideas-for-developers
11. Pages you should have on your personal website — rscottjones: https://rscottjones.com/pages-you-should-have-on-your-personal-website/
12. Now page movement — nownownow.com: https://nownownow.com/about
13. Julia Evans 个人站（blog + tutorials/zines + talks）: https://jvns.ca/
14. Simon Willison's Weblog（blog + TIL + projects）: https://simonwillison.net/
