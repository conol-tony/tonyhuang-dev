/**
 * Renders BlockNote documents to HTML without a DOM.
 *
 * `@blocknote/server-util` needs jsdom and swaps `globalThis.document` while it
 * works, which does not suit a Worker isolate serving concurrent requests. This
 * walks the document JSON instead. Only known blocks, styles and URL schemes are
 * emitted and all text is escaped, so the output needs no separate sanitising.
 */
import { loadHighlight } from './highlight';
import { countWords } from './text';

type Json = Record<string, any>;

const COLORS = new Set(['gray', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink']);
const ALIGNMENTS = new Set(['center', 'right', 'justify']);
const LIST_TAGS: Record<string, 'ul' | 'ol'> = {
  bulletListItem: 'ul',
  checkListItem: 'ul',
  numberedListItem: 'ol',
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Returns the URL if its scheme is allowed, otherwise null. Relative URLs are fine. */
export function safeUrl(value: unknown, schemes = ['http:', 'https:', 'mailto:', 'tel:']): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    return schemes.includes(new URL(value, 'https://relative.invalid').protocol) ? value.trim() : null;
  } catch {
    return null;
  }
}

export const safeWebUrl = (value: unknown) => safeUrl(value, ['http:', 'https:']);

const list = (value: unknown): Json[] =>
  Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];

function positiveInt(value: unknown): number | null {
  return Number.isInteger(value) && (value as number) > 0 ? (value as number) : null;
}

function colorClasses(props: Json = {}): string[] {
  const classes: string[] = [];
  if (COLORS.has(props.textColor)) classes.push(`color-${props.textColor}`);
  if (COLORS.has(props.backgroundColor)) classes.push(`bg-${props.backgroundColor}`);
  return classes;
}

function blockAttrs(props: Json = {}): string {
  const classes = colorClasses(props);
  if (ALIGNMENTS.has(props.textAlignment)) classes.push(`align-${props.textAlignment}`);
  return classes.length ? ` class="${classes.join(' ')}"` : '';
}

function renderInline(content: unknown): string {
  if (typeof content === 'string') return escapeHtml(content);
  return list(content)
    .map((item) => {
      if (item.type === 'link') {
        const href = safeUrl(item.href);
        const inner = renderInline(item.content);
        return href ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner;
      }
      if (item.type !== 'text') return '';
      const styles: Json = item.styles ?? {};
      let html = escapeHtml(item.text).replace(/\n/g, '<br>');
      if (styles.code) html = `<code>${html}</code>`;
      if (styles.bold) html = `<strong>${html}</strong>`;
      if (styles.italic) html = `<em>${html}</em>`;
      if (styles.underline) html = `<u>${html}</u>`;
      if (styles.strike) html = `<s>${html}</s>`;
      const classes = colorClasses(styles);
      return classes.length ? `<span class="${classes.join(' ')}">${html}</span>` : html;
    })
    .join('');
}

function inlineText(content: unknown): string {
  if (typeof content === 'string') return content;
  return list(content)
    .map((item) => (item.type === 'link' ? inlineText(item.content) : String(item.text ?? '')))
    .join('');
}

/** Table cells are either plain inline content or `{ type: 'tableCell', content, props }`. */
const cellContent = (cell: any) => (cell?.type === 'tableCell' ? cell.content : cell);

function renderTable(content: Json = {}): string {
  const headerRows = positiveInt(content.headerRows) ?? 0;
  const headerCols = positiveInt(content.headerCols) ?? 0;
  const rows = list(content.rows).map((row, rowIndex) => {
    const cells = (Array.isArray(row.cells) ? row.cells : []).map((cell: any, colIndex: number) => {
      const props = cell?.type === 'tableCell' ? (cell.props ?? {}) : {};
      const tag = rowIndex < headerRows || colIndex < headerCols ? 'th' : 'td';
      const colspan = positiveInt(props.colspan) ?? 1;
      const rowspan = positiveInt(props.rowspan) ?? 1;
      const spans =
        (colspan > 1 ? ` colspan="${colspan}"` : '') + (rowspan > 1 ? ` rowspan="${rowspan}"` : '');
      return `<${tag}${blockAttrs(props)}${spans}>${renderInline(cellContent(cell))}</${tag}>`;
    });
    return `<tr>${cells.join('')}</tr>`;
  });
  return `<div class="table-wrap"><table><tbody>${rows.join('')}</tbody></table></div>`;
}

export interface ImageSize {
  width: number;
  height: number;
}

/** Pixel sizes of uploaded images by URL, used to emit width and height. */
export type ImageSizes = Record<string, ImageSize>;

/** Alt text set in the editor; a decorative image gets none, and the caption stands in for a missing one. */
export function imageAlt(props: Json): string {
  if (props.decorative === true) return '';
  const alt = typeof props.alt === 'string' ? props.alt.trim() : '';
  return alt || String(props.caption ?? '').trim();
}

/** width and height for an image, so the browser reserves the space before it loads. */
export function dimensions(size: ImageSize | undefined, displayWidth?: number | null): { width?: number; height?: number } {
  if (!size) return displayWidth ? { width: displayWidth } : {};
  const width = displayWidth ?? size.width;
  return { width, height: Math.round((width * size.height) / size.width) };
}

const sizeAttrs = (size: ImageSize | undefined, displayWidth?: number | null) =>
  Object.entries(dimensions(size, displayWidth))
    .map(([name, value]) => ` ${name}="${value}"`)
    .join('');

function renderImage(props: Json = {}, sizes: ImageSizes): string {
  const src = safeWebUrl(props.url);
  if (!src) return '';
  const caption = escapeHtml(props.caption);
  const width = positiveInt(Math.round(props.previewWidth));
  const img = `<img src="${escapeHtml(src)}" alt="${escapeHtml(imageAlt(props))}"${sizeAttrs(sizes[src], width)} loading="lazy" decoding="async">`;
  return `<figure${blockAttrs(props)}>${img}${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
}

/** URLs of every image block, for looking up their sizes before rendering. */
export function imageUrls(input: unknown): string[] {
  return list(input).flatMap((block) => [
    ...(block.type === 'image' && typeof block.props?.url === 'string' ? [block.props.url as string] : []),
    ...imageUrls(block.children),
  ]);
}

/** The coloured HTML inside a code block, or null to show it plain. */
type Highlight = (block: Json) => string | null;

const codeTag = (block: Json) => {
  const language = String(block.props?.language ?? '').replace(/[^\w+#-]/g, '');
  return `<code${language ? ` class="language-${language}"` : ''}>`;
};
const plainCode = (block: Json) => codeTag(block) + escapeHtml(inlineText(block.content));

const codeBlocks = (input: unknown): Json[] =>
  list(input).flatMap((block) => [...(block.type === 'codeBlock' ? [block] : []), ...codeBlocks(block.children)]);

/** Coloured code in HTML from an earlier save, by its uncoloured form. */
function savedHighlights(html: string): Map<string, string> {
  const saved = new Map<string, string>();
  for (const [, tag, inner] of html.matchAll(/<pre>(<code[^>]*>)([^]*?)<\/code><\/pre>/g)) {
    if (inner.includes('<span class="token-')) saved.set(tag + inner.replace(/<[^>]+>/g, ''), inner);
  }
  return saved;
}

/** Colours a document's code. Unchanged code keeps its saved colours, because loading a grammar is slow. */
async function documentHighlight(blocks: unknown[], previousHtml: string): Promise<Highlight> {
  const saved = savedHighlights(previousHtml);
  const changed = codeBlocks(blocks).filter((block) => !saved.has(plainCode(block)));
  const highlight = await loadHighlight(changed.map((block) => block.props?.language));
  return (block) =>
    saved.get(plainCode(block)) ??
    highlight(inlineText(block.content), block.props?.language)
      ?.map(({ text, kind }) => (kind ? `<span class="token-${kind}">${escapeHtml(text)}</span>` : escapeHtml(text)))
      .join('') ??
    null;
}

function renderListItem(block: Json, sizes: ImageSizes, highlight: Highlight): string {
  const children = renderBlocks(block.children, sizes, highlight);
  const inner = renderInline(block.content);
  const attrs = blockAttrs(block.props);
  if (block.type === 'checkListItem') {
    const checked = block.props?.checked ? ' checked' : '';
    return `<li class="check"><input type="checkbox" disabled${checked}><div><span${attrs}>${inner}</span>${children}</div></li>`;
  }
  return `<li${attrs}>${inner}${children}</li>`;
}

function renderBlock(block: Json, sizes: ImageSizes, highlight: Highlight): string {
  const props: Json = block.props ?? {};
  const attrs = blockAttrs(props);
  const inner = () => renderInline(block.content);
  const children = () => {
    const html = renderBlocks(block.children, sizes, highlight);
    return html ? `<div class="nested">${html}</div>` : '';
  };

  switch (block.type) {
    case 'paragraph': {
      const html = inner();
      return (html ? `<p${attrs}>${html}</p>` : '') + children();
    }
    case 'heading': {
      // The page title is the only h1, so document headings start at h2.
      const level = Math.min(6, (positiveInt(props.level) ?? 1) + 1);
      const heading = `<h${level}${attrs}>${inner()}</h${level}>`;
      return props.isToggleable
        ? `<details><summary>${heading}</summary>${renderBlocks(block.children, sizes, highlight)}</details>`
        : heading + children();
    }
    case 'quote':
      return `<blockquote${attrs}>${inner()}${renderBlocks(block.children, sizes, highlight)}</blockquote>`;
    case 'toggleListItem':
      return `<details><summary${attrs}>${inner()}</summary>${renderBlocks(block.children, sizes, highlight)}</details>`;
    case 'codeBlock':
      return `<pre>${codeTag(block)}${highlight(block) ?? escapeHtml(inlineText(block.content))}</code></pre>${children()}`;
    case 'table':
      return renderTable(block.content) + children();
    case 'image':
      return renderImage(props, sizes) + children();
    case 'divider':
      return `<hr>${children()}`;
    default:
      // Unknown block: keep its words rather than dropping them silently.
      return (Array.isArray(block.content) ? `<p>${inner()}</p>` : '') + children();
  }
}

export function renderBlocks(input: unknown, sizes: ImageSizes = {}, highlight: Highlight = () => null): string {
  const blocks = list(input);
  let html = '';
  for (let i = 0; i < blocks.length; ) {
    const type = blocks[i].type;
    const tag = LIST_TAGS[type];
    if (!tag) {
      html += renderBlock(blocks[i++], sizes, highlight);
      continue;
    }
    const start = type === 'numberedListItem' ? positiveInt(blocks[i].props?.start) : null;
    const open = start && start > 1 ? ` start="${start}"` : type === 'checkListItem' ? ' class="checklist"' : '';
    let items = '';
    while (i < blocks.length && blocks[i].type === type) items += renderListItem(blocks[i++], sizes, highlight);
    html += `<${tag}${open}>${items}</${tag}>`;
  }
  return html;
}

export function documentText(input: unknown): string {
  return list(input)
    .map((block) => {
      const own =
        block.type === 'table'
          ? list(block.content?.rows)
              .flatMap((row) => (Array.isArray(row.cells) ? row.cells : []))
              .map((cell) => inlineText(cellContent(cell)))
              .join('\n')
          : inlineText(block.content);
      return `${own}\n${documentText(block.children)}`;
    })
    .join('\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** `previousHtml` is what the document rendered to when last saved, if it was. */
export async function renderDocument(blocks: unknown[], sizes: ImageSizes = {}, previousHtml = '') {
  const highlight = await documentHighlight(blocks, previousHtml);
  return { html: renderBlocks(blocks, sizes, highlight), wordCount: countWords(documentText(blocks)) };
}
