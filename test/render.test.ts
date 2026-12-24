import { ServerBlockNoteEditor } from '@blocknote/server-util';
import { describe, expect, it } from 'vitest';
import { editorSchema } from '../src/components/admin/schema';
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

  it('counts the words of nested blocks and tables', () => {
    const doc = [
      { ...paragraph('one two'), children: [paragraph('three')] },
      { type: 'table', content: { rows: [{ cells: [[text('four')], [text('five')]] }] } },
    ];
    expect(renderDocument(doc).wordCount).toBe(5);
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
