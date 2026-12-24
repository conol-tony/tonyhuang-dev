/**
 * Syntax highlighting for code blocks, set up the way Conol does it: Shiki with
 * bundled grammars and the JavaScript regex engine, so there is no WASM and
 * nothing to fetch. The renderer and the admin editor share this one list of
 * languages and the same colours.
 *
 * The grammars are not the precompiled ones (`@shikijs/langs-precompiled`): those
 * mislabel shell, Markdown, HTML, Python and others, while these give the same
 * result as Shiki's reference engine.
 *
 * Colours are CSS variables (`--code-token-…` in src/styles/prose.css). Published
 * HTML only carries class names, so the palette can change without saving posts again.
 */
import { createBundledHighlighter, createCssVariablesTheme } from '@shikijs/core';
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';

/** The editor's language menu. Keys are what a block stores; aliases are other spellings, as in "```ts". */
export const CODE_LANGUAGES: Record<string, { name: string; aliases: string[] }> = {
  text: { name: 'Plain Text', aliases: ['text', 'txt', 'plain', 'plaintext'] },
  css: { name: 'CSS', aliases: ['css'] },
  diff: { name: 'Diff', aliases: ['diff', 'patch'] },
  go: { name: 'Go', aliases: ['go', 'golang'] },
  html: { name: 'HTML', aliases: ['html'] },
  javascript: { name: 'JavaScript', aliases: ['javascript', 'js', 'mjs', 'cjs'] },
  json: { name: 'JSON', aliases: ['json'] },
  jsonc: { name: 'JSON with Comments', aliases: ['jsonc'] },
  jsx: { name: 'JSX', aliases: ['jsx'] },
  markdown: { name: 'Markdown', aliases: ['markdown', 'md'] },
  python: { name: 'Python', aliases: ['python', 'py'] },
  rust: { name: 'Rust', aliases: ['rust', 'rs'] },
  shellscript: { name: 'Shell', aliases: ['shellscript', 'bash', 'sh', 'shell', 'zsh'] },
  sql: { name: 'SQL', aliases: ['sql'] },
  toml: { name: 'TOML', aliases: ['toml'] },
  tsx: { name: 'TSX', aliases: ['tsx', 'typescriptreact'] },
  typescript: { name: 'TypeScript', aliases: ['typescript', 'ts', 'mts', 'cts'] },
  yaml: { name: 'YAML', aliases: ['yaml', 'yml'] },
};

/** Each grammar is its own chunk of the bundle, loaded when a document first uses it. */
const GRAMMARS = {
  css: () => import('@shikijs/langs/css'),
  diff: () => import('@shikijs/langs/diff'),
  go: () => import('@shikijs/langs/go'),
  html: () => import('@shikijs/langs/html'),
  javascript: () => import('@shikijs/langs/javascript'),
  json: () => import('@shikijs/langs/json'),
  jsonc: () => import('@shikijs/langs/jsonc'),
  jsx: () => import('@shikijs/langs/jsx'),
  markdown: () => import('@shikijs/langs/markdown'),
  python: () => import('@shikijs/langs/python'),
  rust: () => import('@shikijs/langs/rust'),
  shellscript: () => import('@shikijs/langs/shellscript'),
  sql: () => import('@shikijs/langs/sql'),
  toml: () => import('@shikijs/langs/toml'),
  tsx: () => import('@shikijs/langs/tsx'),
  typescript: () => import('@shikijs/langs/typescript'),
  yaml: () => import('@shikijs/langs/yaml'),
};
type Language = keyof typeof GRAMMARS;

const THEME = 'css-variables';
const theme = createCssVariablesTheme({ name: THEME, variablePrefix: '--code-' });

const createBundled = createBundledHighlighter({
  langs: GRAMMARS,
  themes: { [THEME]: async () => ({ default: theme }) },
  engine: () => createJavaScriptRegexEngine(),
});

/** A highlighter with no grammars yet; they are added by `loadLanguage`. */
export const createHighlighter = () => createBundled({ themes: [THEME], langs: [] });

/** New code coloured per save, about a file's worth, as in Conol. Workers stops requests that use too much CPU time. */
export const HIGHLIGHT_MAX_CHARS = 20_000;

const BY_ALIAS = new Map(
  Object.entries(CODE_LANGUAGES).flatMap(([id, { aliases }]) => aliases.map((alias) => [alias, id] as const)),
);

/** The grammar for a block's language, or null for plain text and languages without one. */
function grammarFor(language: unknown): Language | null {
  const id = BY_ALIAS.get(String(language ?? '').trim().toLowerCase());
  return id && id in GRAMMARS ? (id as Language) : null;
}

export interface CodeToken {
  text: string;
  /** For example `keyword`; null for text in the ordinary colour. */
  kind: string | null;
}

/** Splits code into coloured tokens; null means "show it plain". */
export type Highlight = (code: string, language: unknown) => CodeToken[] | null;

// Only a finished highlighter is shared. A Worker may not wait on a promise that belongs to another request.
let shared: Awaited<ReturnType<typeof createHighlighter>> | undefined;

/** Loads the grammars for one document's languages. Whatever cannot be highlighted stays plain; saving never fails over it. */
export async function loadHighlight(languages: unknown[]): Promise<Highlight> {
  const wanted = [...new Set(languages.map(grammarFor))].filter((id) => id !== null);
  if (wanted.length === 0) return () => null;
  let budget = HIGHLIGHT_MAX_CHARS;
  try {
    const highlighter = (shared ??= await createHighlighter());
    await highlighter.loadLanguage(...wanted);
    return (code, language) => {
      const lang = grammarFor(language);
      if (!lang || code.length > budget) return null;
      budget -= code.length;
      try {
        return mergeTokens(highlighter.codeToTokensBase(code, { lang, theme: THEME }));
      } catch (error) {
        console.error(`Could not highlight ${lang}`, error);
        return null;
      }
    };
  } catch (error) {
    console.error('Could not load the highlighter', error);
    return () => null;
  }
}

/** One flat list, with line breaks back in and neighbours of the same kind joined, to keep the HTML small. */
function mergeTokens(lines: { content: string; color?: string }[][]): CodeToken[] {
  const tokens: CodeToken[] = [];
  const push = (text: string, kind: string | null) => {
    const last = tokens.at(-1);
    // Spaces have no colour of their own, so they never start or end a run.
    if (last && (last.kind === kind || !text.trim())) last.text += text;
    else tokens.push({ text, kind });
  };
  lines.forEach((line, index) => {
    if (index > 0) push('\n', null);
    for (const { content, color } of line) push(content, /^var\(--code-token-([a-z-]+)\)$/.exec(color ?? '')?.[1] ?? null);
  });
  return tokens;
}
