import { describe, expect, it } from 'vitest';
import { countWords, documentLang, formatDate, plural, readingMinutes, slugify } from '../src/lib/text';

describe('slugify', () => {
  it.each([
    ['Hello, World!', 'hello-world'],
    ['  Tony’s café — part 2 ', 'tonys-cafe-part-2'],
    ['为什么我做硬件 Agent', '为什么我做硬件-agent'],
    ['ガジェット', 'ガジェット'],
    ['!!!', ''],
  ])('turns %j into %j', (title, slug) => expect(slugify(title)).toBe(slug));

  it('limits length without leaving a trailing dash', () => {
    expect(slugify(`${'a'.repeat(79)} b`)).toBe('a'.repeat(79));
  });

  it('cuts long slugs between words', () => {
    const title = 'Notes on keeping a personal site small, fast and durable on narrow screens and slow networks';
    const slug = slugify(title);
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug).toBe('notes-on-keeping-a-personal-site-small-fast-and-durable-on-narrow-screens-and');
    expect(slugify('x'.repeat(100))).toBe('x'.repeat(80));
  });
});

it('counts words, and characters for Chinese', () => {
  expect(countWords('It’s a well-known fact')).toBe(4);
  expect(countWords('我用 Astro 写博客。')).toBe(6);
  expect(countWords('')).toBe(0);
});

it('never shows a reading time below one minute', () => {
  expect(readingMinutes(0)).toBe(1);
  expect(readingMinutes(1150)).toBe(5);
});

it('formats dates in Singapore time', () => {
  expect(formatDate('2026-12-18T23:00:00.000Z')).toBe('Dec 19, 2026');
});

it('says "1 word" and "2 words"', () => {
  expect([plural(1, 'word'), plural(2, 'word'), plural(0, 'word')]).toEqual(['1 word', '2 words', '0 words']);
});

it('tells Chinese and Japanese from English', () => {
  expect(documentLang('<p>我用 Astro 写博客，记录做硬件的想法。</p>')).toBe('zh');
  expect(documentLang('<p>Hello, again. 你好</p>')).toBe('en');
  expect(documentLang('<p>私は Astro でブログを書いて、ハードウェアの考えを記録しています。</p>')).toBe('ja');
  expect(documentLang('<p>日本語の記事</p>')).toBe('ja');
});

it('fits a slug into a shorter length, between words', () => {
  expect(slugify('one two three four', 12)).toBe('one-two');
  expect(slugify('x'.repeat(20), 10)).toBe('x'.repeat(10));
});
