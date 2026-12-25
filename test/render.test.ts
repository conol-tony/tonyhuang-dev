import { ServerBlockNoteEditor } from '@blocknote/server-util';
import { createCssVariablesTheme } from '@shikijs/core';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { editorSchema } from '../src/components/admin/schema';
import { CODE_LANGUAGES } from '../src/lib/highlight';
import { documentText, renderBlocks, renderDocument, safeUrl } from '../src/lib/render';
import { paragraph } from './helpers';

const text = (value: string, styles = {}) => ({ type: 'text', text: value, styles });

describe('renderBlocks', () => {
  it('escapes text', () => {
    expect(renderBlocks([paragraph('<script>alert("1")</script> & co')])).toBe(
      '<p>&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; co</p>',
    );
  });

  it('nests inline styles and links', () => {
    const block = {
      type: 'paragraph',
      content: [
        text('bold', { bold: true, italic: true }),
        { type: 'link', href: 'https://example.com/?a=1&b=2', content: [text('link', { code: true })] },
        text('red', { textColor: 'red' }),
      ],
    };
    expect(renderBlocks([block])).toBe(
      '<p><em><strong>bold</strong></em><a href="https://example.com/?a=1&amp;b=2"><code>link</code></a><span class="color-red">red</span></p>',
    );
  });

  it('drops unsafe URLs but keeps the link text', () => {
    for (const href of ['javascript:alert(1)', 'java\tscript:alert(1)', ' JAVASCRIPT:x', 'data:text/html,x', 'vbscript:x']) {
      expect(safeUrl(href)).toBeNull();
      expect(renderBlocks([{ type: 'paragraph', content: [{ type: 'link', href, content: [text('x')] }] }])).toBe('<p>x</p>');
    }
    expect(renderBlocks([{ type: 'image', props: { url: 'data:image/svg+xml,<svg onload=x>' } }])).toBe('');
    expect(safeUrl('/blog')).toBe('/blog');
    expect(safeUrl('mailto:a@example.com')).toBe('mailto:a@example.com');
  });

  it('ignores props that try to break out of attributes', () => {
    const html = renderBlocks([
      { type: 'paragraph', props: { textColor: '"><img onerror=x>', textAlignment: '" onclick="x' }, content: 'a' },
      { type: 'codeBlock', props: { language: '"><b>' }, content: 'b' },
      { type: 'image', props: { url: '/a.png"onerror="x', caption: '"><i>' } },
    ]);
    expect(html).toContain('<p>a</p>');
    expect(html).toContain('class="language-b"');
    expect(html).toContain('src="/a.png&quot;onerror=&quot;x"');
    expect(html).not.toMatch(/<i>|<b>|<img onerror/);
  });

  it('groups list items and nests children', () => {
    const item = (type: string, content: string, extra = {}) => ({ type, content, ...extra });
    expect(
      renderBlocks([
        item('bulletListItem', 'a', { children: [item('numberedListItem', 'a1')] }),
        item('bulletListItem', 'b'),
        item('numberedListItem', 'c', { props: { start: 3 } }),
      ]),
    ).toBe('<ul><li>a<ol><li>a1</li></ol></li><li>b</li></ul><ol start="3"><li>c</li></ol>');
  });

  it('starts document headings at h2, below the page title', () => {
    expect(renderBlocks([{ type: 'heading', props: { level: 1 }, content: 'T' }])).toBe('<h2>T</h2>');
  });

  it('renders tables with headers and spans', () => {
    const html = renderBlocks([
      {
        type: 'table',
        content: {
          headerRows: 1,
          rows: [
            { cells: [{ type: 'tableCell', props: { colspan: 2 }, content: [text('H')] }] },
            { cells: [[text('a')], [text('b')]] },
          ],
        },
      },
    ]);
    expect(html).toContain('<tr><th colspan="2">H</th></tr><tr><td>a</td><td>b</td></tr>');
  });

  it('uses alt text, not the caption, when there is one; and none for decorative images', () => {
    const image = (props: object) => renderBlocks([{ type: 'image', props: { url: '/a.png', ...props } }]);
    expect(image({ alt: 'A red kite', caption: 'Seen on Sunday' })).toContain('alt="A red kite"');
    expect(image({ caption: 'Seen on Sunday' })).toContain('alt="Seen on Sunday"');
    expect(image({ alt: 'Ignored', caption: 'Shown', decorative: true })).toContain('alt=""');
  });

  it('gives images width and height from their stored size, scaled to the width set in the editor', () => {
    const sizes = { '/a.png': { width: 2000, height: 1000 } };
    expect(renderBlocks([{ type: 'image', props: { url: '/a.png' } }], sizes)).toContain('width="2000" height="1000"');
    expect(renderBlocks([{ type: 'image', props: { url: '/a.png', previewWidth: 600 } }], sizes)).toContain('width="600" height="300"');
    expect(renderBlocks([{ type: 'image', props: { url: '/b.png', previewWidth: 600 } }], sizes)).toContain('width="600" loading');
  });

  it('counts the words of nested blocks and tables', async () => {
    const doc = [
      { ...paragraph('one two'), children: [paragraph('three')] },
      { type: 'table', content: { rows: [{ cells: [[text('four')], [text('five')]] }] } },
    ];
    expect((await renderDocument(doc)).wordCount).toBe(5);
  });
});

describe('code blocks', () => {
  const code = async (language: string | undefined, content: string) =>
    (await renderDocument([{ type: 'codeBlock', props: { language }, content: [text(content)] }])).html;
  const plain = (html: string) =>
    html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

  it('highlights TypeScript with class names only', async () => {
    const html = await code('typescript', 'const name: string = "x"; // done');
    expect(html).toMatch(/^<pre><code class="language-typescript"><span class="token-keyword">const /);
    expect(html).toContain('<span class="token-comment">// done</span>');
    expect(html).not.toContain('style=');
  });

  it('understands other spellings of a language', async () => {
    for (const language of ['ts', 'TS', 'bash', 'yml', 'py']) {
      expect(await code(language, 'x: "text" # 1'), language).toContain('<span class="token-');
    }
  });

  it('leaves plain text, unknown languages and very long code as they are', async () => {
    for (const language of ['text', 'klingon', 'constructor', '', undefined]) {
      expect(await code(language, 'const a = 1 < 2'), String(language)).toMatch(/<code[^>]*>const a = 1 &lt; 2<\/code>/);
    }
    expect(await code('typescript', 'const a = 1;\n'.repeat(2000))).not.toContain('<span');
  });

  it('escapes highlighted code', async () => {
    const source = 'const html = \'</code></pre><script>alert("1")</script>\' && `<img onerror=${x}>`;';
    const html = await code('typescript', source);
    expect(html).toContain('token-string');
    expect(html).not.toMatch(/<script|<img|<\/pre>./);
    expect(plain(html)).toBe(source);
  });

  it('highlights every language in the menu and keeps the code exactly', async () => {
    const samples: Record<string, [source: string, colored: string]> = {
      css: ['.a {\n  color: red; /* c */\n}', 'token-comment">/* c */'],
      diff: ['-old\n+new\n same', 'token-inserted">+new'],
      go: ['func main() {\n\treturn "x"\n}', 'token-string-expression">&quot;x&quot;'],
      html: ['<style>\n.a { color: red }\n</style>\n<p class="x">y</p>', 'token-function">.a'],
      javascript: ['let a = "x"', 'token-keyword">let'],
      json: ['{\n  "a": 1\n}', 'token-constant">1'],
      jsonc: ['{ "a": 1 } // c', 'token-comment">// c'],
      jsx: ['const a = <B c="d" />', 'token-keyword">const'],
      markdown: ['Use `code` here.\n\nAnd [a link](https://example.com).', 'token-string">`code`'],
      python: ['def f():\n    """doc"""\n    return 1', 'token-comment">&quot;&quot;&quot;doc'],
      rust: ["fn f<'a>(x: &'a str) { x.len(); } // c", 'token-comment">// c'],
      shellscript: ['echo "$HOME" | grep x # c\n\ncd ..', 'token-comment"># c'],
      sql: ["SELECT id FROM t WHERE n = 'x' -- c", 'token-comment">-- c'],
      toml: ['[a]\nb = "c" # d', 'token-comment"># d'],
      tsx: ['const a: B = <C d="e" />', 'token-keyword">const'],
      typescript: ['type A = string', 'token-keyword">type'],
      yaml: ['a: "b" # c', 'token-comment"># c'],
    };
    expect(Object.keys(samples)).toEqual(Object.keys(CODE_LANGUAGES).filter((id) => id !== 'text').sort());
    for (const [language, [source, colored]] of Object.entries(samples)) {
      const html = await code(language, source);
      expect(html, language).toContain(colored);
      expect(plain(html), language).toBe(source);
    }
  });

  it('keeps saved colours for unchanged code, and colours only what changed', async () => {
    const block = (content: string, language = 'typescript') => ({ type: 'codeBlock', props: { language }, content });
    const first = (await renderDocument([block('const a = "<b>";'), block('SELECT 1', 'sql')])).html;
    // A marker shows which blocks came from the saved HTML.
    const saved = first.replaceAll('token-keyword', 'token-saved');
    const { html } = await renderDocument([block('SELECT 1', 'sql'), block('const b = 2;'), block('const a = "<b>";')], {}, saved);
    const [sql, changed, same] = html.split('</pre>');
    expect(sql).toContain('<span class="token-saved">SELECT');
    expect(changed).toContain('<span class="token-keyword">const');
    expect(same).toContain('<span class="token-saved">const');
    // The same words in another language are not the same code, and plain saved code is coloured now.
    expect((await renderDocument([block('SELECT 1')], {}, saved)).html).not.toContain('token-saved');
    expect((await renderDocument([block('let a')], {}, '<pre><code class="language-typescript">let a</code></pre>')).html).toContain('token-keyword');
  });

  it('highlights code nested in other blocks', async () => {
    const block = { type: 'codeBlock', props: { language: 'sql' }, content: 'SELECT 1' };
    const { html } = await renderDocument([{ type: 'bulletListItem', content: 'a', children: [block] }]);
    expect(html).toContain('<span class="token-keyword">SELECT');
  });

  it('has a colour for every kind of token the theme can give', () => {
    const css = readFileSync('src/styles/prose.css', 'utf8');
    for (const [, kind] of JSON.stringify(createCssVariablesTheme()).matchAll(/--shiki-token-([a-z-]+)/g)) {
      expect(css, kind).toContain(`--code-token-${kind}: `);
      expect(css, kind).toContain(`.token-${kind} {`);
    }
  });
});

describe('compared with BlockNote', () => {
  const editor = ServerBlockNoteEditor.create({ schema: editorSchema });
  const words = (html: string) =>
    html.replace(/<option[\s\S]*?<\/option>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  it('has a case for every block type in the editor schema', async () => {
    for (const type of Object.keys(editorSchema.blockSchema)) {
      const props = type === 'image' ? { url: '/a.png', caption: 'content' } : {};
      const content =
        type === 'table' ? { type: 'tableContent', rows: [{ cells: ['content'] }] } : ['image', 'divider'].includes(type) ? undefined : 'content';
      // Round trip through the real editor, so this is the JSON the admin would send.
      const [block] = editor._prosemirrorNodeToBlocks(
        editor._blocksToProsemirrorNode([{ type, props, content } as any]),
      );
      const html = renderBlocks([block]);
      expect(html, type).toMatch(type === 'divider' ? /^<hr>$/ : /content/);
      // The fallback for unknown blocks is a bare paragraph.
      if (type !== 'paragraph') expect(html, type).not.toBe('<p>content</p>');
    }
  });

  it('keeps the same text as BlockNote’s own exporter', async () => {
    const blocks = await editor.tryParseMarkdownToBlocks(
      '# Title\n\nSome **bold** and [a link](https://example.com).\n\n- one\n- two\n  - nested\n\n1. first\n\n> quoted\n\n| a | b |\n| - | - |\n| c | d |',
    );
    expect(words(renderBlocks(blocks))).toBe(words(await editor.blocksToHTMLLossy(blocks)));
    expect(documentText(blocks)).toContain('nested');
  });
});
