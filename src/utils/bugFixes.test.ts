import assert from 'node:assert/strict';
import test from 'node:test';
import type { AudiobookOption, FeedbackDraft } from '../types';
import {
  coDesignLessonWithAgent,
  collaborateFeedbackDraft,
  extractKeyVocabulary,
  POST_LISTENING_QUICK_OPTIONS,
  PRE_LISTENING_QUICK_OPTIONS,
  stripLeakedTeacherPrompt,
} from './agenticEngine';
import {
  evaluateRemediationFallback,
  getAssignmentCohortCount,
  getEnrolledStudents,
} from './cohort';

test('collaborateFeedbackDraft handles FeedbackDraft objects without throwing .trim error', async () => {
  const draftObj: FeedbackDraft = {
    submissionId: 'sub_1',
    assignmentId: 'asg_1',
    teacherId: 'tch_1',
    studentId: 'stu_1',
    strengths: ['Captured the main idea'],
    growthAreas: ['Check connected speech'],
    draftFeedback: 'Good work on the opening scene.',
    recommendTranscriptHint: false,
    nextStepRecommendation: {
      title: 'Green Gables',
      author: 'L. M. Montgomery',
      cefrLevel: 'B1',
      mode: 'intensive',
      topic: 'Storytelling',
      rationale: 'Solid progress.',
    },
    status: 'pending_review',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  const warm = await collaborateFeedbackDraft({
    assignment: { id: 'asg_1', teacherId: 'tch_1', title: 'Green Gables', cefrLevel: 'B1', mode: 'intensive' },
    submission: { id: 'sub_1', studentId: 'stu_1', studentName: 'Ava' },
    currentDraft: draftObj,
    teacherMessage: 'Make the tone warmer and more encouraging',
  });

  assert.equal(typeof warm.draft, 'string');
  assert.ok(warm.updatedDraft);
  assert.equal(warm.updatedDraft.assignmentId, 'asg_1');
  assert.equal(warm.updatedDraft.submissionId, 'sub_1');
  assert.match(warm.updatedDraft.draftFeedback, /Ava/);
  assert.match(warm.updatedDraft.draftFeedback, /Strong progress/i);
  assert.ok(!/Teacher Focus/i.test(warm.updatedDraft.draftFeedback));

  const custom = await collaborateFeedbackDraft({
    assignment: { id: 'asg_1', title: 'Green Gables', cefrLevel: 'B1', mode: 'intensive' },
    submission: { id: 'sub_1', studentId: 'stu_1', studentName: 'Ava' },
    currentDraft: draftObj,
    teacherMessage: 'Focus: Replace the current tasks with prediction questions',
  });
  assert.ok(!/Teacher Focus/i.test(custom.updatedDraft.draftFeedback));
  assert.ok(!/Replace the current tasks/i.test(custom.updatedDraft.draftFeedback));
});

test('extractKeyVocabulary filters proper nouns and stop words', () => {
  const passage =
    'Rachel Lynde lived in Avonlea where nothing usually happened. ' +
    'Although everyone asked about Mary Lennox, a curious passenger noticed the quiet harbor at sunrise. ' +
    'Rachel wondered whether the unexpected lantern signaled an approaching vessel.';

  const vocab = extractKeyVocabulary(passage, 4);
  const terms = vocab.map((v) => v.term.toLowerCase());

  for (const excluded of ['rachel', 'lynde', 'avonlea', 'mary', 'lennox', 'nothing', 'although', 'everyone', 'usually', 'whether']) {
    assert.ok(!terms.includes(excluded), `Expected "${excluded}" to be excluded, got ${terms.join(', ')}`);
  }
  assert.ok(terms.length > 0);
  for (const item of vocab) {
    assert.ok(!/Key lexical item appearing in/i.test(item.definition));
    assert.ok(!/Important content word used in this passage/i.test(item.definition));
    assert.match(item.definition, /^In context: “.+”$/);
  }
});

test('stripLeakedTeacherPrompt removes internal teacher prompt markers', () => {
  const input =
    'Preview the words before you listen. Teacher Focus (Replace tasks): Do this next. ' +
    'Focus: Replace the current tasks with harder questions.';
  const cleaned = stripLeakedTeacherPrompt(input);
  assert.ok(!/Teacher Focus/i.test(cleaned));
  assert.ok(!/Focus:\s*Replace the current/i.test(cleaned));
  assert.match(cleaned, /Preview the words before you listen\./);

  const savedLessonPrefix =
    'Focus: Highlight market sounds and prices. Listen closely to the vendors at dawn.';
  assert.equal(
    stripLeakedTeacherPrompt(savedLessonPrefix),
    'Listen closely to the vendors at dawn.'
  );

  const leadingTeacherFocus =
    'Teacher Focus (Vocabulary): Preview the words before pressing play.';
  assert.equal(
    stripLeakedTeacherPrompt(leadingTeacherFocus),
    'Preview the words before pressing play.'
  );

  assert.equal(
    stripLeakedTeacherPrompt('): Preview the key terms before listening.'),
    'Preview the key terms before listening.'
  );
  assert.equal(
    stripLeakedTeacherPrompt('. Answer based on the opening scene.'),
    'Answer based on the opening scene.'
  );
  assert.equal(
    stripLeakedTeacherPrompt('Teacher Focus (Vocabulary (CEFR B1)): Listen for key clues.'),
    'Listen for key clues.'
  );

  const preFallback =
    'Before listening to "Sample", review the key terms and follow your teacher\'s prompt: Make it easier.';
  const cleanedPre = stripLeakedTeacherPrompt(preFallback);
  assert.ok(!/follow your teacher/i.test(cleanedPre));
  assert.ok(!/Make it easier/i.test(cleanedPre));
});

test('coDesignLessonWithAgent scopes quickOptions strictly by targetStage', async () => {
  const passage: AudiobookOption = {
    id: 'p_1',
    title: 'Harbor Fog',
    author: 'Studio',
    cefrLevel: 'B1',
    mode: 'intensive',
    durationMinutes: 3,
    audioUrl: '',
    sourceLabel: 'Test',
    sourceType: 'custom',
    description: 'A calm harbor',
    excerptText:
      'A dense fog settled across the harbor while distant bells guided small fishing boats toward the wooden pier.',
    topicMatch: 'Travel',
  };

  const preResult = await coDesignLessonWithAgent({
    passage,
    cefrLevel: 'B1',
    mode: 'intensive',
    teacherPrompt: 'Focus on prediction & schema questions',
    targetStage: 'pre',
    chatHistory: [],
  });
  assert.deepEqual(preResult.quickOptions, PRE_LISTENING_QUICK_OPTIONS);
  assert.match(preResult.agentReply, /fallback cues \(click Retry for AI definitions\)/i);
  assert.ok(!/passage-grounded vocabulary cues/i.test(preResult.agentReply));
  for (const opt of preResult.quickOptions) {
    assert.ok(!/cloze|detail comprehension|gist summary|inference task/i.test(opt));
  }

  const postResult = await coDesignLessonWithAgent({
    passage,
    cefrLevel: 'B1',
    mode: 'intensive',
    teacherPrompt: 'Add an inference task',
    targetStage: 'post',
    chatHistory: [],
  });
  assert.deepEqual(postResult.quickOptions, POST_LISTENING_QUICK_OPTIONS);
});

test('cohort selectors deduplicate enrolled students and never double-count ID + email', () => {
  const students = [
    { uid: 'stu_1', email: 'ava@example.com', displayName: 'Ava', role: 'student' as const, cefrLevel: 'B1' as const, createdAt: '' },
    { uid: 'stu_1', email: 'ava@example.com', displayName: 'Ava Dup', role: 'student' as const, cefrLevel: 'B1' as const, createdAt: '' },
    { uid: 'tch_1', email: 'teacher@example.com', displayName: 'Teacher', role: 'teacher' as const, cefrLevel: 'C1' as const, createdAt: '' },
  ];

  const enrolled = getEnrolledStudents(students);
  assert.equal(enrolled.length, 1);

  assert.equal(
    getAssignmentCohortCount(
      {
        assignedScope: 'individual',
        assignedStudentIds: ['stu_1'],
        assignedStudentEmails: ['AVA@example.com'],
      },
      students
    ),
    1
  );

  assert.equal(
    getAssignmentCohortCount(
      {
        assignedScope: 'individual',
        assignedStudentIds: ['stu_1'],
        assignedStudentEmails: ['ava@example.com', 'new-invite@example.com'],
      },
      students
    ),
    2
  );

  assert.equal(
    getAssignmentCohortCount(
      {
        assignedScope: 'all',
        assignedStudentIds: ['stu_1'],
        assignedStudentEmails: ['extra@example.com'],
      },
      students
    ),
    1
  );
});

test('evaluateRemediationFallback accepts valid semantic cues like surrounding context clues', () => {
  const res = evaluateRemediationFallback(
    'surrounding context clues',
    'Replay slowly and listen for the words around an unfamiliar term to infer meaning.',
    'context clues'
  );
  assert.equal(res.passed, true);

  const strategyEq = evaluateRemediationFallback(
    'listen to the stressed syllable and tone',
    'Pay attention to pitch emphasis on key words.',
    'word stress'
  );
  assert.equal(strategyEq.passed, true);

  const empty = evaluateRemediationFallback('', 'Use context clues.', 'context clues');
  assert.equal(empty.passed, false);

  const unrelated = evaluateRemediationFallback(
    'pizza',
    'Pay attention to pitch emphasis on key words.',
    'word stress'
  );
  assert.equal(unrelated.passed, false);
});

