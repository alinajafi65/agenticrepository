import type { AudiobookOption } from '../types';
import { findUncleanSourceIssues, sanitizeSourceText } from './sourceText';

const VERIFIED_CLASSIC_EXCERPTS: Array<{ title: RegExp; excerpt: string }> = [
  {
    title: /adventures of huckleberry finn|huckleberry finn/i,
    excerpt:
      'You don’t know about me, without you have read a book by the name of The Adventures of Tom Sawyer; but that ain’t no matter. That book was made by Mr. Mark Twain, and he told the truth, mainly.',
  },
  {
    title: /adventures of pinocchio|pinocchio/i,
    excerpt:
      'Centuries ago there lived a king? No, my little readers, you are mistaken. Once upon a time there was a piece of wood. It was not an expensive piece of wood. Far from it. Just a common block of firewood, one of those thick, solid logs that are put on the fire in winter to make cold rooms cozy and warm.',
  },
  {
    title: /adventures of tom sawyer|tom sawyer/i,
    excerpt:
      '“Tom!” No answer. “Tom!” No answer. “What’s gone with that boy, I wonder? You TOM!” No answer. The old lady pulled her spectacles down and looked over them about the room; then she put them up and looked out under them. She seldom or never looked through them for so small a thing as a boy.',
  },
  {
    title: /adventures of sherlock holmes|sherlock holmes/i,
    excerpt:
      'Mr. Sherlock Holmes, who was usually very late in the mornings, save upon those not infrequent occasions when he was up all night, was seated at the breakfast table.',
  },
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
      'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it, “and what is the use of a book,” thought Alice “without pictures or conversations?”',
  },
  {
    title: /jane eyre/i,
    excerpt:
      'There was no possibility of taking a walk that day. We had been wandering, indeed, in the leafless shrubbery an hour in the morning; but since dinner the cold winter wind had brought clouds so sombre, and rain so penetrating, that further outdoor exercise was out of the question.',
  },
  {
    title: /dracula/i,
    excerpt:
      'Left Munich at 8:35 P. M., on 1st May, arriving at Vienna early next morning; should have arrived at 6:46, but train was an hour late. Buda-Pesth seems a wonderful place, from the glimpse which I got of it from the train and the little I could walk through the streets.',
  },
  {
    title: /treasure island/i,
    excerpt:
      'Squire Trelawney, Dr. Livesey, and the rest of these gentlemen having asked me to write down the whole particulars about Treasure Island, from the beginning to the end, keeping nothing back but the bearings of the island, and that only because there is still treasure not yet lifted, I take up my pen in the year of grace 17—, and go back to the time when my father kept the Admiral Benbow inn.',
  },
  {
    title: /a tale of two cities|tale of two cities/i,
    excerpt:
      'It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness, it was the epoch of belief, it was the epoch of incredulity, it was the season of Light, it was the season of Darkness, it was the spring of hope, it was the winter of despair, we had everything before us, we had nothing before us, we were all going direct to Heaven, we were all going direct the other way—in short, the period was so far like the present period, that some of its noisiest authorities insisted on its being received, for good or for evil, in the superlative degree of comparison only.',
  },
  {
    title: /picture of dorian gray|picture of dorian grey/i,
    excerpt:
      'The studio was filled with the rich odour of roses, and when the light summer wind stirred amidst the trees of the garden, there came through the open door the heavy scent of the lilac, or the more delicate perfume of the pink-flowering thorn.',
  },
];

export function getVerifiedClassicExcerpt(option: Pick<AudiobookOption, 'title'>): string {
  const match = VERIFIED_CLASSIC_EXCERPTS.find(({ title }) => title.test(option.title));
  if (!match) return '';

  const excerpt = sanitizeSourceText(match.excerpt);
  return excerpt.length >= 80 && findUncleanSourceIssues(excerpt).length === 0 ? excerpt : '';
}
