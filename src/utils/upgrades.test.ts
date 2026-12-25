import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INTENSIVE_MAX_SECONDS,
  classifyListeningMode,
  formatCompactDuration,
  formatModeDurationBadge,
  getEffectiveListeningMode,
  parseDurationLabelToSeconds,
} from './mediaClassification';
import {
  ALL_BREAKDOWN_TAGS,
  SLA_PHASE_ORDER,
  buildTailoredRemediationForTag,
  computeRecommendedCefr,
  getSlaPhaseMeta,
  getSlaTagMeta,
} from './slaTaxonomy';
import { formatBreakdownTag, isBreakdownTag } from './learnerMemory';
import {
  FEEDBACK_ACTION_CHIPS,
  FEEDBACK_TONE_CHIPS,
  buildEvidenceGroundedToolkitDraft,
  composeFeedbackSteeringPrompt,
} from './feedbackToolkit';
import {
  buildFallbackChaptersFromText,
  formatResumeBannerLabel,
  formatResumeTimestamp,
} from './chapterProgress';

test('mediaClassification enforces strict 480s boundary for Intensive vs Extensive', () => {
  assert.equal(INTENSIVE_MAX_SECONDS, 480);
  assert.equal(classifyListeningMode(0), 'intensive');
  assert.equal(classifyListeningMode(180), 'intensive');
  assert.equal(classifyListeningMode(480), 'intensive');
  assert.equal(classifyListeningMode(481), 'extensive');
  assert.equal(classifyListeningMode(4320), 'extensive');
});

test('mediaClassification parses and formats durations cleanly', () => {
  assert.equal(parseDurationLabelToSeconds('4m 30s'), 270);
  assert.equal(parseDurationLabelToSeconds('1h 12m'), 4320);
  assert.equal(parseDurationLabelToSeconds('08:00'), 480);
  assert.equal(parseDurationLabelToSeconds('12:05'), 725);
  assert.equal(formatCompactDuration(45), '45s');
  assert.equal(formatCompactDuration(480), '8m');
  assert.equal(formatCompactDuration(4320), '1h 12m');
  assert.equal(formatModeDurationBadge('extensive', 4320), 'Extensive · 1h 12m');
  assert.equal(formatModeDurationBadge('intensive', 240), 'Intensive · 4m');
});

test('getEffectiveListeningMode classifies NASA long briefing as extensive even if tagged intensive', () => {
  assert.equal(
    getEffectiveListeningMode({
      mode: 'intensive',
      durationMinutes: 75,
      durationLabel: '1h 15m',
      durationSeconds: 4500,
    }),
    'extensive'
  );
  assert.equal(
    getEffectiveListeningMode({
      mode: 'extensive',
      durationMinutes: 3,
      durationLabel: '3 min',
      durationSeconds: 180,
    }),
    'intensive'
  );
});

test('slaTaxonomy covers all 22 tags across 4 phases with legacy compatibility', () => {
  assert.equal(SLA_PHASE_ORDER.length, 4);
  assert.equal(ALL_BREAKDOWN_TAGS.length, 22);
  for (const tag of ['lexical_gap', 'connected_speech', 'weak_forms', 'inference']) {
    assert.equal(isBreakdownTag(tag), true, `Expected legacy tag ${tag} to remain valid`);
  }
  for (const tag of ALL_BREAKDOWN_TAGS) {
    assert.equal(isBreakdownTag(tag), true);
    const meta = getSlaTagMeta(tag);
    assert.ok(meta.label.length > 3);
    assert.ok(meta.citation.length > 3);
    const phase = getSlaPhaseMeta(tag);
    assert.ok(phase.badgeClass.length > 0);
    assert.ok(formatBreakdownTag(tag).length > 0);
  }
  const drillA = buildTailoredRemediationForTag({
    tag: 'word_segmentation',
    excerptText:
      'The spacecraft orbits above Earth every ninety minutes and sends clear data back home.',
    cefrLevel: 'B1',
  });
  const drillB = buildTailoredRemediationForTag({
    tag: 'pragmatic_intent_tone',
    excerptText:
      'Honestly, the mission looked impossible at first, yet the crew stayed calm throughout.',
    cefrLevel: 'B1',
  });
  assert.notEqual(drillA.category, drillB.category);
  assert.notEqual(drillA.scaffoldingHint, drillB.scaffoldingHint);
  assert.equal(computeRecommendedCefr('B1', 'down'), 'A2');
  assert.equal(computeRecommendedCefr('A1', 'down'), 'A1');
});

test('feedbackToolkit provides expanded multi-select chips and strict evidence gating', () => {
  assert.equal(FEEDBACK_TONE_CHIPS.length, 6);
  assert.equal(FEEDBACK_ACTION_CHIPS.length, 10);
  const prompt = composeFeedbackSteeringPrompt(
    ['tone_warm', 'act_praise_evidence'],
    'Focus on final clue.'
  );
  assert.ok(prompt.includes('Focus on final clue.'));

  const zeroScoreDraft = buildEvidenceGroundedToolkitDraft({
    studentName: 'Ali',
    title: 'Solar Briefing',
    cefrLevel: 'B1',
    mode: 'intensive',
    selectedChipIds: ['tone_warm', 'act_praise_evidence'],
    freeText: '',
    baseFeedback: '',
    telemetry: {
      audioProgressPercent: 25,
      scorePercent: 0,
      replayCount: 0,
      secondsListened: 18,
    },
  });
  assert.equal(
    /verified strength|strong comprehension|completed/i.test(zeroScoreDraft),
    false,
    'Should never fabricate mastery strengths at 0% score and 25% playback'
  );
  assert.ok(zeroScoreDraft.includes('0%'));

  const highScoreDraft = buildEvidenceGroundedToolkitDraft({
    studentName: 'Sara',
    title: 'Harbor Story',
    cefrLevel: 'B2',
    mode: 'intensive',
    selectedChipIds: ['tone_warm', 'act_praise_evidence'],
    freeText: '',
    baseFeedback: '',
    telemetry: {
      audioProgressPercent: 95,
      scorePercent: 88,
      replayCount: 2,
      secondsListened: 165,
    },
  });
  assert.ok(highScoreDraft.includes('88%'));
});

test('chapterProgress formats resume labels and builds fallback chapters deterministically', () => {
  assert.equal(formatResumeTimestamp(0), '0:00');
  assert.equal(formatResumeTimestamp(125), '2:05');
  assert.equal(formatResumeTimestamp(3723), '1:02:03');
  assert.equal(
    formatResumeBannerLabel({
      userId: 'u1',
      bookId: 'book_test',
      chapterIndex: 2,
      currentTime: 125,
      completedChapters: [0, 1],
      lastPlayedAt: new Date().toISOString(),
    }),
    'Resume Chapter 3 at 2:05'
  );

  const result = buildFallbackChaptersFromText({
    bookId: 'book_test',
    title: 'Sample Book',
    author: 'Public Domain',
    sourceType: 'librivox',
    audioUrl: '',
    text: 'Paragraph one introduces the narrator and the quiet harbor town before sunrise.\n\n'.repeat(
      25
    ),
  });
  assert.ok(result.chapters.length >= 2);
  assert.equal(result.chapters[0].index, 0);
  assert.equal(result.chapters[0].chapterNumber, 1);
  assert.ok(result.chapters[0].durationSeconds > 0);
});
