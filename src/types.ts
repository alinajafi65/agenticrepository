export type UserRole = 'teacher' | 'student';

export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';

export type ListeningMode = 'intensive' | 'extensive';

export type ActivityType =
  | 'comprehension'
  | 'cloze'
  | 'gist'
  | 'mainIdea'
  | 'reflection'
  | 'custom';

export type TaskStatus = 'not_started' | 'completed' | 'feedback_ready';

export type SourceMediaType =
  | 'librivox'
  | 'gutenberg'
  | 'ted'
  | 'custom'
  | 'animated'
  | 'nasa'
  | 'voa';

export type AnimatedEmbedType = 'vimeo' | 'archive' | 'peertube' | 'mp4' | 'webm';

export interface UserProfile {
  uid: string;
  displayName: string;
  email?: string;
  role: UserRole;
  cefrLevel: CefrLevel;
  createdAt: string;
}

export interface VocabularyItem {
  term: string;
  definition: string;
}

export type TranscriptPolicy = 'realtime' | 'teacher_only';

export type TtsVoice = 'Kore' | 'Puck' | 'Zephyr' | 'Charon' | 'Fenrir';

export const TTS_VOICE_OPTIONS: Array<{ id: TtsVoice; label: string; tone: string }> = [
  { id: 'Kore', label: 'Kore', tone: 'Warm Storyteller' },
  { id: 'Puck', label: 'Puck', tone: 'Expressive & Bright' },
  { id: 'Zephyr', label: 'Zephyr', tone: 'Calm & Clear' },
  { id: 'Charon', label: 'Charon', tone: 'Deep Classic Narrator' },
  { id: 'Fenrir', label: 'Fenrir', tone: 'Measured & Articulate' },
];

export interface AgentChatTurn {
  id: string;
  role: 'agent' | 'teacher';
  text: string;
  options?: string[];
  timestamp: string;
}

export interface PreListeningPlan {
  enabled?: boolean;
  strategy: 'Keyword Prediction' | 'Schema Activation' | 'Vocabulary Preview' | string;
  title: string;
  prompt: string;
  keyVocabulary: VocabularyItem[];
  teacherIdeas?: string;
}

export interface ComprehensionQuestion {
  id: string;
  format: 'multiple_choice' | 'short_answer';
  question: string;
  options?: string[];
  correctAnswer: string;
}

export interface ClozeItem {
  id: string;
  sentenceWithBlank: string;
  answer: string;
  hint?: string;
}

export interface ActivityBlock {
  id: string;
  type: ActivityType;
  title: string;
  instructions: string;
  questions?: ComprehensionQuestion[];
  clozeItems?: ClozeItem[];
  prompt?: string;
  sampleKeyPoint?: string;
}

export interface AudiobookOption {
  id: string;
  title: string;
  author: string;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
  durationMinutes: number;
  durationSeconds?: number;
  durationLabel?: string;
  companionProvenance?: string;
  audioUrl: string;
  textUrl?: string;
  illustrationUrl?: string;
  sourceLabel: string;
  sourceType?: SourceMediaType;
  videoId?: string;
  embedType?: AnimatedEmbedType;
  embedUrl?: string;
  videoUrl?: string;
  sourcePageUrl?: string;
  placeholderNote?: string;
  startSeconds?: number;
  endSeconds?: number;
  attribution?: string;
  description: string;
  excerptText: string;
  topicMatch: string;
  fromLiveApi?: boolean;
}

export interface Assignment {
  id: string;
  teacherId: string;
  title: string;
  author: string;
  cefrLevel: CefrLevel;
  topic: string;
  mode: ListeningMode;
  durationMinutes: number;
  durationSeconds?: number;
  audioUrl: string;
  illustrationUrl?: string;
  sourceLabel: string;
  sourceType?: SourceMediaType;
  bookId?: string;
  chapters?: Array<{
    index: number;
    chapterNumber: number;
    title: string;
    durationSeconds: number;
    durationLabel: string;
    audioUrl: string;
    textExcerpt?: string;
  }>;
  videoId?: string;
  embedType?: AnimatedEmbedType;
  embedUrl?: string;
  videoUrl?: string;
  sourcePageUrl?: string;
  startSeconds?: number;
  endSeconds?: number;
  attribution?: string;
  narratorVoice?: string;
  excerptText: string;
  preListening: PreListeningPlan;
  whileListeningChecks?: string[];
  teacherPostIdeas?: string;
  transcriptPolicy?: TranscriptPolicy;
  activityTypes: ActivityType[];
  activities: ActivityBlock[];
  assignedScope: 'all' | 'individual';
  assignedStudentIds: string[];
  assignedStudentEmails?: string[];
  agentSteeringRuns?: number;
  editsBeforePublish?: number;
  createdAt: string;
  updatedAt: string;
}

export type BreakdownTag =
  // Phase 1: Perception & Decoding
  | 'phoneme_discrimination'
  | 'word_segmentation'
  | 'connected_speech'
  | 'weak_forms'
  | 'prosody_stress_intonation'
  | 'speech_rate_tracking'
  | 'spoken_lexical_recognition'
  // Phase 2: Parsing & Working Memory
  | 'syntactic_chunking'
  | 'working_memory_decay'
  | 'referential_cohesion'
  | 'negation_complex_modifiers'
  | 'discourse_markers'
  // Phase 3: Utilization & Pragmatics
  | 'lexical_gap'
  | 'false_friend_cognate'
  | 'inference'
  | 'pragmatic_intent_tone'
  | 'speaker_stance_bias'
  | 'schema_cultural_context'
  // Phase 4: Metacognitive & Affective
  | 'over_monitoring'
  | 'premature_guessing'
  | 'listening_anxiety_fatigue'
  | 'ineffective_replay_strategy';

export interface RubricGrade {
  id?: string;
  mastered: boolean;
  misconceptionTag: string;
  targetedHint: string;
}

export interface LearnerProfileMemory {
  studentId: string;
  tagCounts: Partial<Record<BreakdownTag, number>>;
  updatedAt: string;
}

export interface StudentAnswers {
  preNotes?: string;
  comprehension: Record<string, string>;
  cloze: Record<string, string>;
  gist: string;
  mainIdea: string;
  reflection: string;
  custom?: Record<string, string>;
}

export interface Submission {
  id: string;
  assignmentId: string;
  teacherId: string;
  studentId: string;
  studentName: string;
  mode: ListeningMode;
  preListeningCompleted: boolean;
  replayCount: number;
  fullReplayCount?: number;
  sentenceLoopCount?: number;
  pauseResumeCount?: number;
  playbackSpeedUsed: number;
  minutesListened: number;
  answers: StudentAnswers;
  autoScore: number; // 0-100 for objective items, -1 if open-ended only
  breakdownTags?: BreakdownTag[];
  sentenceReplayCounts?: Record<string, number>;
  slowSpeedSelections?: number;
  audioProgressPercent?: number;
  transcriptUsed?: boolean;
  openResponseGrades?: RubricGrade[];
  preScore?: number | null;
  postScore?: number | null;
  hintUnlocked?: boolean;
  agentNextStepApplied?: boolean;
  transcriptHintAllowed?: boolean;
  status: 'completed' | 'feedback_ready';
  submittedAt: string;
  updatedAt: string;
}

export interface NextStepRecommendation {
  title: string;
  author: string;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
  topic: string;
  rationale: string;
  audioUrl?: string;
  excerptText?: string;
  illustrationUrl?: string;
}

export interface FeedbackDraft {
  submissionId: string;
  assignmentId: string;
  teacherId: string;
  studentId: string;
  draftFeedback: string;
  strengths: string[];
  growthAreas: string[];
  recommendTranscriptHint?: boolean;
  transcriptHintReason?: string;
  nextStepRecommendation: NextStepRecommendation;
  status: 'pending_review' | 'approved';
  createdAt: string;
  updatedAt: string;
}

export interface ApprovedFeedback {
  submissionId: string;
  assignmentId: string;
  assignmentTitle: string;
  teacherId: string;
  studentId: string;
  feedbackText: string;
  strengths: string[];
  growthAreas: string[];
  approvedByName: string;
  approvedAt: string;
}

export interface StudentAnalyticsRow {
  student: UserProfile;
  assignedCount: number;
  completedCount: number;
  feedbackReadyCount: number;
  pendingReviewCount: number;
  totalReplays: number;
  extensiveMinutes: number;
  totalMinutes: number;
  averageAutoScore: number | null;
}

export const CEFR_LEVELS: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export const ACTIVITY_TYPE_META: Record<
  ActivityType,
  { label: string; shortLabel: string; description: string }
> = {
  comprehension: {
    label: 'Comprehension Check',
    shortLabel: 'Comprehension',
    description: 'Multiple-choice and short-answer checks for specific details.',
  },
  cloze: {
    label: 'Fill-in-the-Blank (Cloze)',
    shortLabel: 'Cloze',
    description: 'Key lexical items removed from transcript sentences for close listening.',
  },
  gist: {
    label: 'Getting the Gist',
    shortLabel: 'Gist',
    description: 'Summarize the overall mood, tone, or purpose in one to two sentences.',
  },
  mainIdea: {
    label: 'Getting the Main Idea',
    shortLabel: 'Main Idea',
    description: 'Identify the central argument or narrative turning point.',
  },
  reflection: {
    label: 'Extensive Listening Reflection Log',
    shortLabel: 'Reflection Log',
    description: 'Fluency journal capturing impressions, pace, and new vocabulary noticed.',
  },
  custom: {
    label: 'Teacher-Co-Designed Task',
    shortLabel: 'Custom Task',
    description: 'Bespoke task crafted in live conversation with the instructor.',
  },
};