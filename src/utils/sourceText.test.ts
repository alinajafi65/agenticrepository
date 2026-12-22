import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendTerminalPunctuation,
  buildVideoEmbedPreviewUrl,
  buildYouTubeClipShortUrl,
  buildYouTubeThumbnailUrl,
  buildYouTubeWatchUrl,
  findUncleanSourceIssues,
  hasMissingTerminalPunctuationOnly,
  parseClipTimeInput,
  sanitizeSourceText,
  truncateAtSentenceBoundary,
} from './sourceText';
import {
  formatListeningDuration,
  getSubmissionSecondsListened,
} from './studioLogic';
import {
  auditCalibratedPassage,
  deterministicCefrCalibrate,
  fetchGutenbergExcerptWithTrace,
} from './agenticEngine';
import { getVerifiedClassicExcerpt } from './archiveFallback';
import type { CefrLevel } from '../types';

test('Frankenstein Gutenberg cleanup removes letter and chapter contents runs', () => {
  const letterIndex = Array.from({ length: 4 }, (_, index) => `Letter ${index + 1}`).join(' ');
  const chapterIndex = Array.from({ length: 24 }, (_, index) => `Chapter ${index + 1}`).join(' ');
  const raw = `*** START OF THE PROJECT GUTENBERG EBOOK FRANKENSTEIN ***
FRANKENSTEIN
  OR
  THE MODERN PROMETHEUS
  BY
  MARY WOLLSTONECRAFT SHELLEY
CONTENTS
${letterIndex}
${chapterIndex}

Letter 1

You will rejoice to hear that no disaster has accompanied the commencement of an enterprise which you have regarded with such evil forebodings. I arrived here yesterday, and my first task is to assure my dear sister of my welfare.
*** END OF THE PROJECT GUTENBERG EBOOK FRANKENSTEIN ***`;

  const cleaned = sanitizeSourceText(raw);
  assert.match(cleaned, /You will rejoice to hear/);
  assert.doesNotMatch(cleaned, /FRANKENSTEIN|MODERN PROMETHEUS|SHELLEY|CONTENTS|Letter 2|Chapter 24|PROJECT GUTENBERG/);
  assert.deepEqual(findUncleanSourceIssues(cleaned), []);
});

test('Pride and Prejudice cleanup removes front matter and preserves its first passage', () => {
  const raw = `*** START OF THE PROJECT GUTENBERG EBOOK PRIDE AND PREJUDICE ***
THE PROJECT GUTENBERG EBOOK
PRIDE AND PREJUDICE
Produced by Anonymous
[Illustration: GEORGE ALLEN PUBLISHER
156 CHARING CROSS
LONDON]

DEDICATION
To the memory of my father.

ACKNOWLEDGMENTS
Thanks to the volunteers who prepared this edition.

Chapter 1

It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife. However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families.
*** END OF THE PROJECT GUTENBERG EBOOK PRIDE AND PREJUDICE ***`;

  const cleaned = sanitizeSourceText(raw);
  assert.match(cleaned, /^It is a truth universally acknowledged/);
  assert.doesNotMatch(cleaned, /DEDICATION|ACKNOWLEDGMENTS|Produced by|PROJECT GUTENBERG/);
  assert.deepEqual(findUncleanSourceIssues(cleaned), []);
});

test('Gutenberg cleanup skips table-of-contents headings before the Critic gate', () => {
  const contents = Array.from({ length: 5 }, (_, index) => `Chapter ${index + 1}`).join('\n');
  const raw = `*** START OF THE PROJECT GUTENBERG EBOOK ***
THE PROJECT GUTENBERG EBOOK
A CLASSIC NOVEL
CONTENTS
${contents}

Chapter 1

The road was silent.

The traveler arrived at the house before sunset and found the doors standing open. He called to the family, but nobody answered, so he entered the quiet hall and waited for someone to return.
*** END OF THE PROJECT GUTENBERG EBOOK ***`;

  const cleaned = sanitizeSourceText(raw);
  assert.match(cleaned, /^The road was silent\./);
  assert.match(cleaned, /The traveler arrived/);
  assert.doesNotMatch(cleaned, /CONTENTS|Chapter 5|PROJECT GUTENBERG|A CLASSIC NOVEL/);
  assert.deepEqual(findUncleanSourceIssues(cleaned), []);
});

test('known classic titles use their verified opening before requesting raw archive text', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    throw new Error('Known classics must not fetch a raw Gutenberg slice.');
  };
  try {
    const pride = await fetchGutenbergExcerptWithTrace(
      'https://www.gutenberg.org/cache/epub/1342/pg1342.txt',
      'B1',
      'intensive',
      'Pride and Prejudice'
    );
    const frankenstein = await fetchGutenbergExcerptWithTrace(
      'https://www.gutenberg.org/cache/epub/84/pg84.txt',
      'B1',
      'intensive',
      'Frankenstein'
    );
    assert.match(pride.excerpt, /^It is a truth universally acknowledged/);
    assert.match(
      frankenstein.excerpt,
      /^You will rejoice to hear that no disaster has accompanied the commencement/
    );
    assert.equal(fetchCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('sanitizer removes multiline illustration blocks and underscore markup', () => {
  const cleaned = sanitizeSourceText(
    '*** START OF THE PROJECT GUTENBERG EBOOK ***\n' +
      '[Illustration: GEORGE ALLEN PUBLISHER\n156 CHARING CROSS\nLONDON]\n\n' +
      'CHAPTER I\n\n' +
      `The _young traveler_ crossed the old bridge before the rain began and continued toward the village. ${'He walked carefully along the narrow road. '.repeat(3)}\n\n` +
      '*** END OF THE PROJECT GUTENBERG EBOOK ***'
  );
  assert.match(cleaned, /^The young traveler crossed/);
  assert.doesNotMatch(cleaned, /\[Illustration|PUBLISHER|CHARING CROSS|_/i);
  assert.deepEqual(findUncleanSourceIssues(cleaned), []);
});

test('featured classic fallbacks are clean and Critic-verified', () => {
  for (const title of [
    'Adventures of Huckleberry Finn',
    'Adventures of Sherlock Holmes',
    'Pride and Prejudice',
    'Frankenstein',
    'Moby-Dick',
    "Alice's Adventures in Wonderland",
    'Jane Eyre',
    'Dracula',
    'Treasure Island',
    'A Tale of Two Cities',
    'The Picture of Dorian Gray',
  ]) {
    const excerpt = getVerifiedClassicExcerpt({ title });
    assert.ok(excerpt.length >= 80, `${title} should have a verified fallback`);
    assert.deepEqual(findUncleanSourceIssues(excerpt), []);
  }
});

test('summary truncation keeps complete sentences and never cuts a word', () => {
  const summary = 'A complete opening sentence. A second sentence continues beyond the limit.';
  assert.equal(truncateAtSentenceBoundary(summary, 35), 'A complete opening sentence.');
  assert.equal(truncateAtSentenceBoundary('A complete sentence." A second one.', 21), 'A complete sentence."');
  assert.equal(truncateAtSentenceBoundary('First. "Second!" tail', 15), 'First.');
  const longSentence = `A ${'long '.repeat(30)}sentence has no earlier full stop`;
  const truncated = truncateAtSentenceBoundary(longSentence, 45);
  assert.equal(truncated, '');
});

test('Wikipedia and encyclopedia blurbs fail the listening-passage quality gate', () => {
  for (const blurb of [
    'A story summary. (Summary from Wikipedia)',
    'The novel is a novel published in 1886 and follows a young man.',
    'It is a collection of twelve stories about city life.',
  ]) {
    assert.ok(findUncleanSourceIssues(blurb).some((issue) => /Wikipedia summary/i.test(issue)));
  }
});

test('B1 calibration does not add a scripted opening prefix', () => {
  const adapted = deterministicCefrCalibrate(
    'The family arrived before noon. They waited near the station.',
    'B1' satisfies CefrLevel,
    'intensive'
  );
  assert.doesNotMatch(adapted, /^To begin,/);
  assert.match(adapted, /^The family arrived/);
});

test('Critic flags unclean indexes, archive markers, and incomplete endings', () => {
  assert.ok(findUncleanSourceIssues('Letter 1 Letter 2 Chapter 1 Chapter 2 Chapter 3 Chapter 4.').some((issue) => /index density/i.test(issue)));
  assert.ok(findUncleanSourceIssues('Produced by Project Gutenberg.').some((issue) => /boilerplate/i.test(issue)));
  assert.ok(findUncleanSourceIssues('The traveler continued along the road').some((issue) => /mid-clause/i.test(issue)));
  for (const frontMatter of [
    '[Illustration: GEORGE ALLEN PUBLISHER]',
    'PUBLISHER',
    'CHISWICK PRESS',
    'CHARING CROSS',
    'Preface by an editor.',
    'edited by an editor.',
    'translated by an editor.',
    'CHISWICK PRESS\nCHARING CROSS',
    'ALLEN PRINTING\nLONDON EDITION',
  ]) {
    assert.ok(
      findUncleanSourceIssues(frontMatter).length > 0,
      `${frontMatter} should fail the source-quality gate`
    );
  }
});

test('parseClipTimeInput accepts blank, seconds, mm:ss, and hh:mm:ss and rejects invalid input', () => {
  assert.equal(parseClipTimeInput(''), undefined);
  assert.equal(parseClipTimeInput('   '), undefined);
  assert.equal(parseClipTimeInput('0'), 0);
  assert.equal(parseClipTimeInput('90'), 90);
  assert.equal(parseClipTimeInput('1:30'), 90);
  assert.equal(parseClipTimeInput('02:05'), 125);
  assert.equal(parseClipTimeInput('1:02:03'), 3723);
  assert.equal(parseClipTimeInput('1:99'), null);
  assert.equal(parseClipTimeInput('-5'), null);
  assert.equal(parseClipTimeInput('abc'), null);
});

test('buildVideoEmbedPreviewUrl reflects optional start and end for YouTube and preserves TED URL', () => {
  const ytFull = buildVideoEmbedPreviewUrl({ kind: 'youtube', videoId: 'dQw4w9WgXcQ' });
  assert.equal(ytFull, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&cc_load_policy=1');

  const ytClip = buildVideoEmbedPreviewUrl({ kind: 'youtube', videoId: 'dQw4w9WgXcQ' }, 90, 240);
  assert.equal(
    ytClip,
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90&end=240&rel=0&cc_load_policy=1'
  );

  const ytStartOnly = buildVideoEmbedPreviewUrl({ kind: 'youtube', videoId: 'dQw4w9WgXcQ' }, 30);
  assert.equal(
    ytStartOnly,
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=30&rel=0&cc_load_policy=1'
  );

  const ted = buildVideoEmbedPreviewUrl(
    { kind: 'ted_talk', embedUrl: 'https://embed.ted.com/talks/matt_cutts_try_something_new' },
    30,
    90
  );
  assert.equal(ted, 'https://embed.ted.com/talks/matt_cutts_try_something_new');

  assert.equal(
    buildYouTubeWatchUrl('dQw4w9WgXcQ'),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  );
  assert.equal(
    buildYouTubeWatchUrl('dQw4w9WgXcQ', 90),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s'
  );
  assert.equal(
    buildYouTubeClipShortUrl('dQw4w9WgXcQ'),
    'https://youtu.be/dQw4w9WgXcQ?t=0'
  );
  assert.equal(
    buildYouTubeClipShortUrl('dQw4w9WgXcQ', 90),
    'https://youtu.be/dQw4w9WgXcQ?t=90'
  );
  assert.equal(
    buildYouTubeThumbnailUrl('dQw4w9WgXcQ'),
    'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
  );
});

test('hasMissingTerminalPunctuationOnly and appendTerminalPunctuation repair simple missing periods', () => {
  assert.equal(
    hasMissingTerminalPunctuationOnly('Today we explored how ocean currents warm coastal cities'),
    true
  );
  assert.equal(
    appendTerminalPunctuation('Today we explored how ocean currents warm coastal cities'),
    'Today we explored how ocean currents warm coastal cities.'
  );
  assert.equal(
    hasMissingTerminalPunctuationOnly('Today we walked along the coast and'),
    false
  );
  assert.equal(
    hasMissingTerminalPunctuationOnly('Produced by Project Gutenberg'),
    false
  );
  assert.equal(
    appendTerminalPunctuation('Already complete.'),
    'Already complete.'
  );
});

test('auditCalibratedPassage flags passages that collapse below ~65% of source word count', () => {
  const source =
    'Every morning at sunrise, coastal researchers walk along the rocky harbor to measure water temperature and salinity. ' +
    'They record wind speed in leather notebooks before loading glass sample bottles onto their small wooden boat. ' +
    'When dense fog drifts across the bay, they listen closely for the low tone of the island foghorn to navigate safely back toward the pier. ' +
    'After returning ashore, the team compares fresh readings against ten years of archive logs to track seasonal shifts. ' +
    'Those careful daily observations help local fishers plan safer trips and protect fragile marine habitats near the shoreline.';
  const collapsed = 'Researchers check water temperature near the harbor every morning and use a foghorn when it is foggy.';
  const collapsedIssues = auditCalibratedPassage(collapsed, source, 'B1');
  assert.ok(collapsedIssues.some((issue) => /collapsed too much of the source detail/i.test(issue)));

  const calibrated = deterministicCefrCalibrate(source, 'B1', 'intensive');
  const proportionalIssues = auditCalibratedPassage(calibrated, source, 'B1');
  assert.ok(!proportionalIssues.some((issue) => /collapsed too much/i.test(issue)));
});

test('listening duration formatting shows exact seconds under 60s and Xm XXs at 60s+ with no 1-min floor', () => {
  assert.equal(getSubmissionSecondsListened(0), 0);
  assert.equal(getSubmissionSecondsListened(Number((1 / 60).toFixed(4))), 1);
  assert.equal(getSubmissionSecondsListened(Number((12 / 60).toFixed(4))), 12);
  assert.equal(getSubmissionSecondsListened(Number((75 / 60).toFixed(4))), 75);

  assert.equal(formatListeningDuration(0), '0 sec');
  assert.equal(formatListeningDuration(1), '1 sec');
  assert.equal(formatListeningDuration(12), '12 sec');
  assert.equal(formatListeningDuration(59), '59 sec');
  assert.equal(formatListeningDuration(60), '1m 00s');
  assert.equal(formatListeningDuration(75), '1m 15s');
});



