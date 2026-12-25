import assert from 'node:assert/strict';
import test from 'node:test';
import type { Assignment, ComprehensionQuestion } from '../types';
import {
  applyChapterMetadataDuration,
  buildFallbackChaptersFromText,
  formatChapterCountLabel,
  formatChapterDurationLabel,
} from './chapterProgress';
import {
  DEFAULT_NARRATION_WPM,
  deduplicateAssignments,
  deduplicateSubmissionsByPair,
  ensurePreListeningPlan,
  estimateNarrationSeconds,
  getModeAwareActivityLabel,
  isChapterizedBookAssignment,
  maskTargetWordsInChunk,
  normalizeAssignmentTopic,
  resolveAssignmentDurationAndMode,
  sanitizeMcQuestionOptions,
  sanitizeTruncatedExcerpt,
  sanitizeVocabItems,
} from './studentQa';

function makeAssignment(overrides: Partial<Assignment> = {}): Assignment {
  return {
    id: overrides.id ?? 'asg_1',
    teacherId: overrides.teacherId ?? 'teacher_1',
    title: overrides.title ?? 'Sample Lesson',
    author: overrides.author ?? 'ListenLab',
    topic: overrides.topic ?? 'Listening Practice',
    cefrLevel: overrides.cefrLevel ?? 'B1',
    mode: overrides.mode ?? 'intensive',
    durationMinutes: overrides.durationMinutes ?? 2,
    audioUrl: overrides.audioUrl ?? '',
    sourceLabel: overrides.sourceLabel ?? 'Studio Original',
    excerptText:
      overrides.excerptText ??
      'Sound designers record footsteps on gravel to make quiet scenes feel real. Every subtle crackle adds depth to the story.',
    preListening: overrides.preListening ?? {
      enabled: true,
      strategy: 'Schema Activation',
      title: 'Warm-Up',
      prompt: 'Think about the topic before listening.',
      keyVocabulary: [],
    },
    activityTypes: overrides.activityTypes ?? [],
    activities: overrides.activities ?? [],
    assignedScope: overrides.assignedScope ?? 'all',
    assignedStudentIds: overrides.assignedStudentIds ?? [],
    createdAt: overrides.createdAt ?? '2026-12-01T10:00:00Z',
    updatedAt: overrides.updatedAt ?? '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

test('estimateNarrationSeconds uses 150 wpm consistently', () => {
  assert.equal(DEFAULT_NARRATION_WPM, 150);
  const words150 = Array.from({ length: 150 }, (_, i) => `word${i}`).join(' ');
  assert.equal(estimateNarrationSeconds(words150), 60);
  const words300 = Array.from({ length: 300 }, (_, i) => `word${i}`).join(' ');
  assert.equal(estimateNarrationSeconds(words300), 120);
  assert.equal(estimateNarrationSeconds(''), 0);
});

test('resolveAssignmentDurationAndMode enforces strict 480s boundary and keeps Foley intensive', () => {
  const shortClip = makeAssignment({
    title: 'How Foley Artists Create Everyday Movie Sounds',
    mode: 'extensive',
    durationMinutes: 10,
    excerptText: Array.from({ length: 420 }, () => 'sound').join(' ') + '.',
  });
  const shortRes = resolveAssignmentDurationAndMode(shortClip);
  assert.equal(shortRes.mode, 'intensive');
  assert.ok(shortRes.durationSeconds <= 480);

  const exact480 = makeAssignment({
    sourceType: 'ted',
    videoId: 'abc12345678',
    durationSeconds: 480,
    durationMinutes: 8,
  });
  assert.equal(resolveAssignmentDurationAndMode(exact480).mode, 'intensive');

  const over480 = makeAssignment({
    sourceType: 'ted',
    videoId: 'abc12345678',
    durationSeconds: 481,
    durationMinutes: 9,
  });
  assert.equal(resolveAssignmentDurationAndMode(over480).mode, 'extensive');

  const book = makeAssignment({
    title: 'Ocean of Theosophy',
    sourceLabel: 'LibriVox Public Domain',
    sourceType: 'librivox',
    durationSeconds: 7200,
    durationMinutes: 120,
  });
  assert.equal(resolveAssignmentDurationAndMode(book).mode, 'extensive');
});

test('sanitizeTruncatedExcerpt rolls back dangling mid-word truncations', () => {
  const raw =
    'The first chapter explains how careful observation reveals patterns in nature. Every student learns to question simple assumptions - Su';
  const cleaned = sanitizeTruncatedExcerpt(raw);
  assert.equal(
    cleaned,
    'The first chapter explains how careful observation reveals patterns in nature.'
  );
  assert.ok(!cleaned.endsWith('- Su'));
});

test('normalizeAssignmentTopic fixes bogus Ocean Exploration tags on non-ocean works', () => {
  assert.equal(
    normalizeAssignmentTopic({
      title: 'The Gift of the Magi',
      author: 'O. Henry',
      topic: 'Ocean Exploration',
    }),
    'Kindness & Sacrifice'
  );
  assert.equal(
    normalizeAssignmentTopic({
      title: 'Ocean of Theosophy',
      author: 'William Q. Judge',
      topic: 'Ocean Exploration',
    }),
    'Philosophy & Comparative Thought'
  );
  assert.equal(
    normalizeAssignmentTopic({
      title: 'Twenty Thousand Leagues Under the Seas',
      author: 'Jules Verne',
      topic: 'Ocean Exploration',
    }),
    'Ocean Exploration'
  );
});

test('deduplicateAssignments collapses duplicates and keeps pre-listening / cleaner copy', () => {
  const older = makeAssignment({
    id: 'a1',
    title: 'Ocean of Theosophy',
    author: 'William Q. Judge',
    excerptText: 'Intro sentence. Dangling - Su',
    preListening: undefined,
    updatedAt: '2026-12-01T10:00:00Z',
  });
  const better = makeAssignment({
    id: 'a2',
    title: 'Ocean of Theosophy',
    author: 'William Q. Judge',
    excerptText: 'Intro sentence. Complete follow-up explanation about philosophy.',
    preListening: {
      enabled: true,
      strategy: 'Schema Activation',
      title: 'Warm-Up',
      prompt: 'Think about one big question.',
      keyVocabulary: [],
    },
    updatedAt: '2026-12-02T10:00:00Z',
  });
  const other = makeAssignment({
    id: 'a3',
    title: 'Frankenstein',
    author: 'Mary Shelley',
  });

  const deduped = deduplicateAssignments([older, better, other]);
  assert.equal(deduped.length, 2);
  assert.ok(deduped.some((a) => a.id === 'a2'));
  assert.ok(deduped.some((a) => a.id === 'a3'));
});

test('maskTargetWordsInChunk hides exact gap-fill target words case-insensitively', () => {
  const masked = maskTargetWordsInChunk(
    'Listeners rely on subtle prosody and Intonation cues.',
    ['prosody', 'intonation']
  );
  assert.equal(masked, 'Listeners rely on subtle ______ and ______ cues.');
});

test('sanitizeVocabItems excludes proper nouns like Elena and replaces boilerplate definitions', () => {
  const excerpt =
    'Elena noticed a bizarre acoustic change as the fog rolled across the harbor.';
  const items = sanitizeVocabItems(
    [
      { term: 'Elena', definition: 'A character name in the story.' },
      {
        term: 'bizarre',
        definition: 'Key lexical item appearing in "Elena noticed a bizarre..." context',
      },
      {
        term: 'acoustic',
        definition: 'Important content word used in this passage.',
      },
    ],
    excerpt
  );

  assert.equal(items.length, 2);
  assert.ok(!items.some((v) => v.term.toLowerCase() === 'elena'));
  assert.equal(items[0].definition, 'very strange or unusual');
  assert.equal(items[1].definition, 'related to sound or the sense of hearing');
});

test('sanitizeMcQuestionOptions replaces unrelated filler distractors', () => {
  const question: ComprehensionQuestion = {
    id: 'q1',
    format: 'multiple_choice',
    question: 'What is the main focus of this chapter?',
    options: [
      'A careful reflection on human awareness and nature',
      'Rules for indoor table tennis tournaments',
      'A microwave oven troubleshooting checklist',
    ],
    correctAnswer: 'A careful reflection on human awareness and nature',
  };
  const sanitized = sanitizeMcQuestionOptions(
    question,
    'This philosophy chapter explores consciousness and nature in the universe.',
    'Ocean of Theosophy'
  );
  assert.ok(sanitized.options?.includes('A careful reflection on human awareness and nature'));
  assert.ok(!sanitized.options?.some((o) => /table tennis|microwave/i.test(o)));
  assert.equal(sanitized.options?.length, 3);
});

test('ensurePreListeningPlan and isChapterizedBookAssignment behave accurately', () => {
  const book = makeAssignment({
    title: 'Pride and Prejudice',
    sourceLabel: 'LibriVox Public Domain',
    sourceType: 'librivox',
    bookId: 'lv_1234',
    preListening: undefined,
  });
  assert.equal(isChapterizedBookAssignment(book), true);
  const plan = ensurePreListeningPlan(book);
  assert.equal(plan.enabled, true);
  assert.ok(plan.prompt.length > 10);

  const original = makeAssignment({
    title: 'Morning Sound Check',
    sourceLabel: 'Studio Original',
    sourceType: undefined,
    bookId: undefined,
  });
  assert.equal(isChapterizedBookAssignment(original), false);
});

test('chapterProgress removes fake placeholders, formats singular/plural, and updates totals dynamically', () => {
  assert.equal(formatChapterCountLabel(1), '1 chapter');
  assert.equal(formatChapterCountLabel(3), '3 chapters');
  assert.equal(formatChapterDurationLabel(0), '—');
  assert.equal(formatChapterDurationLabel(532), '8:52');

  const fallbackWithAudio = buildFallbackChaptersFromText({
    bookId: 'lv_999',
    title: 'Test Audio Book',
    author: 'Author',
    sourceType: 'librivox',
    audioUrl: 'https://archive.org/download/test/ch1.mp3',
    text: 'Paragraph one opens the story.\n\nParagraph two continues it.\n\nParagraph three resolves it.',
  });
  assert.equal(fallbackWithAudio.chapters[0].durationSeconds, 0);
  assert.equal(fallbackWithAudio.chapters[0].durationLabel, '—');

  const updated = applyChapterMetadataDuration(fallbackWithAudio, 0, 532.4);
  assert.equal(updated.chapters[0].durationSeconds, 532);
  assert.equal(updated.chapters[0].durationLabel, '8:52');
  assert.equal(updated.totalDurationSeconds, 532);
});

test('deduplicateSubmissionsByPair collapses duplicate Needs Review rows per student and assignment', () => {
  const deduped = deduplicateSubmissionsByPair([
    {
      id: 'sub_old',
      studentId: 'ali',
      assignmentId: 'prosody_1',
      status: 'completed',
      submittedAt: '2026-12-20T10:00:00Z',
    },
    {
      id: 'sub_new',
      studentId: 'ali',
      assignmentId: 'prosody_1',
      status: 'completed',
      submittedAt: '2026-12-21T10:00:00Z',
    },
    {
      id: 'sub_other',
      studentId: 'ali',
      assignmentId: 'foley_1',
      status: 'feedback_ready',
      submittedAt: '2026-12-19T10:00:00Z',
    },
  ]);

  assert.equal(deduped.length, 2);
  assert.ok(deduped.some((s) => s.id === 'sub_new'));
  assert.ok(!deduped.some((s) => s.id === 'sub_old'));
  assert.ok(deduped.some((s) => s.id === 'sub_other'));
});

test('getModeAwareActivityLabel uses Intensive vs Extensive Reflection Log accurately', () => {
  assert.equal(
    getModeAwareActivityLabel('reflection', 'Extensive Listening Reflection Log', 'intensive'),
    'Intensive Listening Reflection Log'
  );
  assert.equal(
    getModeAwareActivityLabel('reflection', 'Extensive Listening Reflection Log', 'extensive'),
    'Extensive Listening Reflection Log'
  );
  assert.equal(
    getModeAwareActivityLabel('gist', 'Getting the Gist', 'intensive'),
    'Getting the Gist'
  );
});

