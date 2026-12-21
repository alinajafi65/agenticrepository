import type { AudiobookOption } from '../types';
import { findUncleanSourceIssues, sanitizeSourceText } from './sourceText';

const VERIFIED_CLASSIC_EXCERPTS: Array<{ title: RegExp; excerpt: string }> = [
  {
    title: /pride and prejudice/i,
    excerpt:
      'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife. However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one of their daughters.',
  },
  {
    title: /frankenstein/i,
    excerpt:
      'You will rejoice to hear that no disaster has accompanied the commencement of an enterprise which you have regarded with such evil forebodings. I arrived here yesterday, and my first task is to assure my dear sister of my welfare.',
  },
  {
    title: /moby[- ]dick/i,
    excerpt:
      'Call me Ishmael. Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.',
  },
  {
    title: /alice['’]s adventures in wonderland/i,
    excerpt:
      'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do. Once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it.',
  },
];

export function getVerifiedClassicExcerpt(option: Pick<AudiobookOption, 'title'>): string {
  const match = VERIFIED_CLASSIC_EXCERPTS.find(({ title }) => title.test(option.title));
  if (!match) return '';

  const excerpt = sanitizeSourceText(match.excerpt);
  return excerpt.length >= 80 && findUncleanSourceIssues(excerpt).length === 0 ? excerpt : '';
}
