export const MAX_SLUG = 80;

/** Turns a title into a URL slug of at most `max` characters. Keeps non-Latin letters, so Chinese titles work too. */
export function slugify(input: string, max = MAX_SLUG): string {
  const full = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  if (full.length <= max) return full;
  // Cut between words; a single word longer than `max` is cut where it must be.
  const cut = full.slice(0, max + 1);
  const lastBreak = cut.lastIndexOf('-');
  return (lastBreak > 0 ? cut.slice(0, lastBreak) : cut.slice(0, max)).replace(/-+$/, '');
}


export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;

/** Words for spaced scripts, characters for Chinese and Japanese. */
export function countWords(text: string): number {
  const cjk = text.match(CJK)?.length ?? 0;
  const words = text.replace(CJK, ' ').match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu)?.length ?? 0;
  return cjk + words;
}

/**
 * 'zh' or 'ja' when Chinese or Japanese characters outnumber other words, so browsers pick the right fonts and voice.
 * Japanese mixes kana into its kanji; Chinese has none, beyond the odd quoted word.
 */
export function documentLang(textOrHtml: string): 'en' | 'zh' | 'ja' {
  const text = textOrHtml.replace(/<[^>]*>/g, ' ');
  const cjk = text.match(CJK)?.length ?? 0;
  if (cjk <= countWords(text) - cjk) return 'en';
  const kana = text.match(KANA)?.length ?? 0;
  return kana >= Math.max(1, cjk * 0.1) ? 'ja' : 'zh';
}

export function readingMinutes(wordCount: number): number {
  return Math.max(1, Math.round(wordCount / 230));
}

/** "Dec 19, 2026", in the author's time zone. */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'Asia/Singapore',
  });
}
