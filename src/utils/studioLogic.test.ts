import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDualKeyRecipientTargets,
  buildStudentAssignments,
  computeStudentAnalytics,
  computeTaskStatus,
  filterVisibleFeedbackForStudent,
  findMatchingStudents,
  formatClock,
  formatMinutesLabel,
  getPendingDraftsForTeacher,
  isValidEmail,
  mapLibriVoxDurationToMinutes,
  resolveStudentIdentifier,
  scoreObjectiveActivities,
  validateAssignmentBeforePublish,
} from './studioLogic';
import {
  canStudentViewTranscript,
  resolveStoryIllustration,
  STORY_ILLUSTRATIONS,
} from './storyMedia';
import type {
  ApprovedFeedback,
  Assignment,
  FeedbackDraft,
  Submission,
  UserProfile,
} from '../types';

const sampleAssignment: Assignment = {
  id: 'asg_1',
  teacherId: 'teacher_1',
  title: 'The Secret Garden — Chapter 1 Excerpt',
  author: 'Frances Hodgson Burnett',
  cefrLevel: 'B1',
  topic: 'Nature & Discovery',
  mode: 'intensive',
  durationMinutes: 3,
  audioUrl: 'https://example.com/audio.mp3',
  sourceLabel: 'LibriVox Public Domain',
  excerptText: 'When Mary Lennox was sent to Misselthwaite Manor she found a walled garden.',
  preListening: {
    strategy: 'Keyword Prediction',
    title: 'Predict the Setting',
    prompt: 'Look at the words manor, key, and ivy. What do you expect to happen?',
    keyVocabulary: [{ term: 'manor', definition: 'a large country house' }],
  },
  activityTypes: ['comprehension', 'cloze'],
  activities: [
    {
      id: 'act_comp',
      type: 'comprehension',
      title: 'Comprehension Check',
      instructions: 'Answer based on the audio.',
      questions: [
        {
          id: 'q1',
          format: 'multiple_choice',
          question: 'Where was Mary sent?',
          options: ['Misselthwaite Manor', 'London Bridge', 'Green Valley'],
          correctAnswer: 'Misselthwaite Manor',
        },
        {
          id: 'q2',
          format: 'multiple_choice',
          question: 'What kind of garden did she find?',
          options: ['A walled garden', 'A rooftop garden', 'A water garden'],
          correctAnswer: 'A walled garden',
        },
      ],
    },
    {
      id: 'act_cloze',
      type: 'cloze',
      title: 'Fill-in-the-Blank',
      instructions: 'Complete the missing word.',
      clozeItems: [
        {
          id: 'c1',
          sentenceWithBlank: 'Mary found a _____ garden behind the house.',
          answer: 'walled',
        },
      ],
    },
  ],
  assignedScope: 'individual',
  assignedStudentIds: ['stu_1'],
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
};

const sampleSubmission: Submission = {
  id: 'sub_1',
  assignmentId: 'asg_1',
  teacherId: 'teacher_1',
  studentId: 'stu_1',
  studentName: 'Maya Lin',
  mode: 'intensive',
  preListeningCompleted: true,
  replayCount: 3,
  playbackSpeedUsed: 0.8,
  minutesListened: 9,
  answers: {
    comprehension: { q1: 'Misselthwaite Manor', q2: 'A rooftop garden' },
    cloze: { c1: 'Walled.' },
    gist: 'A girl moves to a quiet house and notices a hidden garden.',
    mainIdea: '',
    reflection: '',
  },
  autoScore: 67,
  status: 'completed',
  submittedAt: '2026-12-02T10:00:00Z',
  updatedAt: '2026-12-02T10:00:00Z',
};

const sampleDraft: FeedbackDraft = {
  submissionId: 'sub_1',
  assignmentId: 'asg_1',
  teacherId: 'teacher_1',
  studentId: 'stu_1',
  draftFeedback: 'Strong gist summary. Re-listen to the garden description at 1:10.',
  strengths: ['Accurate cloze recall'],
  growthAreas: ['Listen for descriptive adjectives'],
  nextStepRecommendation: {
    title: 'The Wind in the Willows',
    author: 'Kenneth Grahame',
    cefrLevel: 'B1',
    mode: 'extensive',
    topic: 'Nature',
    rationale: 'Builds fluency with similar descriptive vocabulary.',
  },
  status: 'pending_review',
  createdAt: '2026-12-02T10:01:00Z',
  updatedAt: '2026-12-02T10:01:00Z',
};

const sampleApproved: ApprovedFeedback = {
  submissionId: 'sub_1',
  assignmentId: 'asg_1',
  assignmentTitle: sampleAssignment.title,
  teacherId: 'teacher_1',
  studentId: 'stu_1',
  feedbackText: 'Teacher-edited note: Wonderful effort on your first listen!',
  strengths: ['Accurate cloze recall'],
  growthAreas: ['Check garden details on replay'],
  approvedByName: 'Prof. Elena Carter',
  approvedAt: '2026-12-03T10:00:00Z',
};

test('task status strictly tracks approval gate', () => {
  assert.equal(computeTaskStatus(undefined, undefined), 'not_started');
  assert.equal(computeTaskStatus(sampleSubmission, undefined), 'completed');
  assert.equal(computeTaskStatus(sampleSubmission, sampleApproved), 'feedback_ready');
});

test('objective scoring handles case-insensitive cloze punctuation and MCQ', () => {
  assert.equal(scoreObjectiveActivities(sampleAssignment, sampleSubmission.answers), 67);
  const perfect = scoreObjectiveActivities(sampleAssignment, {
    ...sampleSubmission.answers,
    comprehension: { q1: 'Misselthwaite Manor', q2: 'A walled garden' },
  });
  assert.equal(perfect, 100);
});

test('student feedback filter isolates strictly to target student approved records', () => {
  const otherApproved: ApprovedFeedback = { ...sampleApproved, submissionId: 'sub_2', studentId: 'stu_2' };
  const visible = filterVisibleFeedbackForStudent('stu_1', [sampleApproved, otherApproved]);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].studentId, 'stu_1');
});

test('pending draft queue excludes drafts once approved', () => {
  assert.equal(getPendingDraftsForTeacher([sampleDraft], []).length, 1);
  assert.equal(getPendingDraftsForTeacher([sampleDraft], [sampleApproved]).length, 0);
});

test('student assignment scoping respects individual and whole-class assignments', () => {
  const classWide: Assignment = { ...sampleAssignment, id: 'asg_2', assignedScope: 'all', assignedStudentIds: [] };
  assert.equal(buildStudentAssignments('stu_1', [sampleAssignment, classWide]).length, 2);
  assert.equal(buildStudentAssignments('stu_99', [sampleAssignment, classWide]).length, 1);
});

test('analytics aggregates replays, extensive minutes, and review counts', () => {
  const students: UserProfile[] = [
    { uid: 'stu_1', displayName: 'Maya Lin', role: 'student', cefrLevel: 'B1', createdAt: '2026-12-01T00:00:00Z' },
  ];
  const extensiveSub: Submission = {
    ...sampleSubmission,
    id: 'sub_ext',
    assignmentId: 'asg_ext',
    mode: 'extensive',
    replayCount: 1,
    minutesListened: 22,
    autoScore: -1,
    status: 'completed',
  };
  const rows = computeStudentAnalytics(students, [sampleAssignment], [sampleSubmission, extensiveSub], [], [sampleDraft]);
  assert.equal(rows[0].completedCount, 2);
  assert.equal(rows[0].totalReplays, 4);
  assert.equal(rows[0].extensiveMinutes, 22);
  assert.equal(rows[0].totalMinutes, 31);
  assert.equal(rows[0].averageAutoScore, 67);
  assert.equal(rows[0].pendingReviewCount, 2);
});

test('duration and validation helpers work accurately', () => {
  assert.equal(mapLibriVoxDurationToMinutes('185'), 3);
  assert.equal(mapLibriVoxDurationToMinutes(undefined), 12);
  assert.equal(formatMinutesLabel(45), '45 min');
  assert.equal(formatMinutesLabel(75), '1 hr 15 min');
  assert.equal(formatClock(125), '2:05');

  const invalid = validateAssignmentBeforePublish({
    title: '',
    cefrLevel: 'B1',
    mode: 'intensive',
    preListening: null,
    activityTypes: [],
    activitiesCount: 0,
    assignedScope: 'all',
    assignedStudentIds: [],
  });
  assert.equal(invalid.valid, false);
});

test('student lookup and assignment matching support email, name, and ID', () => {
  const roster: UserProfile[] = [
    {
      uid: 'stu_maya',
      displayName: 'Maya Lin',
      email: 'maya.lin@school.edu',
      role: 'student',
      cefrLevel: 'B1',
      createdAt: '2026-12-01T00:00:00Z',
    },
    {
      uid: 'stu_david',
      displayName: 'David Okafor',
      email: 'david.okafor@school.edu',
      role: 'student',
      cefrLevel: 'B2',
      createdAt: '2026-12-01T00:00:00Z',
    },
  ];

  assert.equal(resolveStudentIdentifier('MAYA.LIN@SCHOOL.EDU', roster)?.uid, 'stu_maya');
  assert.equal(resolveStudentIdentifier('stu_david', roster)?.displayName, 'David Okafor');
  assert.equal(resolveStudentIdentifier('Maya', roster)?.uid, 'stu_maya');
  assert.equal(resolveStudentIdentifier('unknown@school.edu', roster), undefined);
  assert.equal(findMatchingStudents('school.edu', roster).length, 2);
  assert.equal(findMatchingStudents('okafor', roster).length, 1);

  assert.equal(isValidEmail('new.learner@school.edu'), true);
  assert.equal(isValidEmail('not-an-email'), false);

  const emailOnlyAssignment: Assignment = {
    ...sampleAssignment,
    id: 'asg_email',
    assignedScope: 'individual',
    assignedStudentIds: [],
    assignedStudentEmails: ['new.learner@school.edu'],
  };
  assert.equal(
    buildStudentAssignments('uid_new', [emailOnlyAssignment], 'NEW.LEARNER@SCHOOL.EDU').length,
    1
  );
  assert.equal(
    buildStudentAssignments('uid_other', [emailOnlyAssignment], 'other@school.edu').length,
    0
  );

  const validByEmail = validateAssignmentBeforePublish({
    title: 'Sample',
    cefrLevel: 'B1',
    mode: 'intensive',
    preListening: sampleAssignment.preListening,
    activityTypes: ['gist'],
    activitiesCount: 1,
    assignedScope: 'individual',
    assignedStudentIds: [],
    assignedStudentEmails: ['new.learner@school.edu'],
  });
  assert.equal(validByEmail.valid, true);

  const dualKeyFromUid = buildDualKeyRecipientTargets('individual', ['stu_maya'], [], roster);
  assert.deepEqual(dualKeyFromUid.assignedStudentIds, ['stu_maya']);
  assert.deepEqual(dualKeyFromUid.assignedStudentEmails, ['maya.lin@school.edu']);

  const dualKeyFromEmail = buildDualKeyRecipientTargets(
    'individual',
    [],
    ['MAYA.LIN@SCHOOL.EDU', 'future@proton.me'],
    roster
  );
  assert.deepEqual(dualKeyFromEmail.assignedStudentIds, ['stu_maya']);
  assert.deepEqual(dualKeyFromEmail.assignedStudentEmails, [
    'maya.lin@school.edu',
    'future@proton.me',
  ]);

  const dualKeyWholeClass = buildDualKeyRecipientTargets('all', ['stu_maya'], ['a@b.com'], roster);
  assert.deepEqual(dualKeyWholeClass, { assignedStudentIds: [], assignedStudentEmails: [] });
});

test('story illustration matcher resolves Anne of Green Gables and themed fallbacks', () => {
  assert.equal(
    resolveStoryIllustration({
      id: 'pg_anne_green_gables',
      title: 'Anne of Green Gables — Mrs. Rachel Lynde Is Surprised',
      author: 'L. M. Montgomery',
    }),
    STORY_ILLUSTRATIONS.anneGreenGables
  );
  assert.equal(
    resolveStoryIllustration({
      title: 'Custom Voyage Story',
      topic: 'Deep Ocean Exploration',
    }),
    STORY_ILLUSTRATIONS.twentyThousandLeagues
  );
  assert.equal(
    resolveStoryIllustration({
      title: 'Custom Provided Artwork',
      illustrationUrl: 'https://example.com/custom.jpg',
    }),
    'https://example.com/custom.jpg'
  );
});

test('transcript visibility respects teacher policy and post-mistake hint unlocks', () => {
  assert.equal(canStudentViewTranscript({}), true);
  assert.equal(canStudentViewTranscript({ transcriptPolicy: 'realtime' }), true);
  assert.equal(canStudentViewTranscript({ transcriptPolicy: 'teacher_only' }), false);
  assert.equal(
    canStudentViewTranscript({ transcriptPolicy: 'teacher_only' }, { transcriptHintAllowed: false }),
    false
  );
  assert.equal(
    canStudentViewTranscript({ transcriptPolicy: 'teacher_only' }, { transcriptHintAllowed: true }),
    true
  );
});


