import { describe, expect, it } from 'vitest';
import { countWords, formatDate, readingMinutes, slugify } from '../src/lib/text';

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
