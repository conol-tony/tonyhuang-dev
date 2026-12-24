const MAX_SLUG = 80;

/** Turns a title into a URL slug. Keeps non-Latin letters, so Chinese titles work too. */
export function slugify(input: string): string {
  const full = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  if (full.length <= MAX_SLUG) return full;
  // Cut between words; a single 80-character word is cut where it must be.
  const cut = full.slice(0, MAX_SLUG + 1);
  const lastBreak = cut.lastIndexOf('-');
  return (lastBreak > 0 ? cut.slice(0, lastBreak) : cut.slice(0, MAX_SLUG)).replace(/-+$/, '');
}


export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;

/** Words for spaced scripts, characters for Chinese and Japanese. */
export function countWords(text: string): number {
  const cjk = text.match(CJK)?.length ?? 0;
  const words = text.replace(CJK, ' ').match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu)?.length ?? 0;
  return cjk + words;
}

/** 'zh' when Chinese or Japanese characters outnumber other words, so browsers pick the right fonts and voice. */
export function documentLang(textOrHtml: string): 'en' | 'zh' {
  const text = textOrHtml.replace(/<[^>]*>/g, ' ');
  const cjk = text.match(CJK)?.length ?? 0;
  return cjk > countWords(text) - cjk ? 'zh' : 'en';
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
