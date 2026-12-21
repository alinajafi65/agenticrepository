import test from 'node:test';
import assert from 'node:assert/strict';
import { proxyCoverImageUrl, resolveStoryIllustration } from './storyMedia';

test('featured classic covers resolve to local assets even when external covers exist', () => {
  assert.equal(
    resolveStoryIllustration({
      title: 'Pride and Prejudice — Chapter 1',
      illustrationUrl: 'https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg',
    }),
    '/covers/pride-and-prejudice.svg'
  );
  assert.equal(resolveStoryIllustration({ title: 'Frankenstein' }), '/covers/frankenstein.svg');
  assert.equal(resolveStoryIllustration({ title: 'Moby-Dick' }), '/covers/moby-dick.svg');
  assert.equal(
    resolveStoryIllustration({ title: "Alice's Adventures in Wonderland" }),
    '/covers/alice-in-wonderland.svg'
  );
});

test('external cover images are routed through the same-origin proxy', () => {
  const url = 'https://archive.org/services/img/example_book';
  assert.equal(
    resolveStoryIllustration({ title: 'An Unlisted Classic', illustrationUrl: url }),
    `/api/cover?url=${encodeURIComponent(url)}`
  );
  assert.equal(proxyCoverImageUrl('/covers/local.svg'), '/covers/local.svg');
  assert.equal(resolveStoryIllustration({ title: 'Unlisted Book', sourceType: 'gutenberg' }), '');
});
