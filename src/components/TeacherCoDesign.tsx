import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FilePlus2,
  Headphones,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Users,
  Video,
  Wand2,
} from 'lucide-react';
import {
  ACTIVITY_TYPE_META,
  CEFR_LEVELS,
  type ActivityBlock,
  type ActivityType,
  type AgentChatTurn,
  type Assignment,
  type AudiobookOption,
  type BreakdownTag,
  type CefrLevel,
  type LearnerProfileMemory,
  type ListeningMode,
  type PreListeningPlan,
  type TranscriptPolicy,
  type UserProfile,
} from '../types';
import { getEnrolledStudents } from '../utils/cohort';
import { formatBreakdownTag, listProfileTags } from '../utils/learnerMemory';
import {
  draftYouTubeCompanionText,
  fetchGutenbergExcerptWithTrace,
  fetchPublicArchiveCatalog,
  getOrCreateNeuralAudioUrl,
  POST_LISTENING_QUICK_OPTIONS,
  PRE_LISTENING_QUICK_OPTIONS,
  runAgenticPedagogyPipeline,
  type AgentTraceStep,
  type NarratorVoiceName,
} from '../utils/agenticEngine';
import {
  appendTerminalPunctuation,
  buildVideoEmbedPreviewUrl,
  buildYouTubeClipShortUrl,
  buildYouTubeThumbnailUrl,
  findUncleanSourceIssues,
  hasMissingTerminalPunctuationOnly,
  parseClipTimeInput,
  parseVideoLink as parseCustomVideoLink,
  sanitizeSourceText,
} from '../utils/sourceText';
import { resolveStoryIllustration } from '../utils/storyMedia';
import { getVerifiedClassicExcerpt } from '../utils/archiveFallback';
import {
  countPassageWords,
  estimateListeningMinutes,
  getExtensivePublicDomainExcerpt,
  isAudioPreviewOnly,
} from '../data/extensivePublicDomain';
import { ANIMATED_STORY_OPTIONS } from '../data/animatedStories';
import { VOA_LESSON_OPTIONS } from '../data/voaLessons';
import { fetchNasaCatalog, resolveNasaVideoDurations } from '../utils/nasaLibrary';
import { resolveAnimatedEmbedSource } from '../utils/animatedEmbed';
import {
  formatModeDurationBadge,
  getEffectiveListeningMode,
  getOptionDurationSeconds,
} from '../utils/mediaClassification';
import { useAgentStatus } from '../context/AgentStatusContext';
import { BookChaptersView } from './BookChaptersView';
import BookJacketCover from './BookJacketCover';

function formatTagTitle(tag: BreakdownTag): string {
  return formatBreakdownTag(tag).replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatMemoryTimestamp(updatedAt?: string): string {
  if (!updatedAt) return 'Timestamp unavailable';
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return updatedAt;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

interface TeacherCoDesignProps {
  teacherId: string;
  teacherName: string;
  students: UserProfile[];
  learnerProfiles?: Record<string, LearnerProfileMemory>;
  onPublishAssignment: (assignment: Assignment) => Promise<void> | void;
  onCancel?: () => void;
}

type PreListeningOptionId = 'vocab' | 'prediction' | 'context' | 'guiding_questions';

function getVerifiedCuratedExcerpt(option: AudiobookOption, mode: ListeningMode): string {
  const excerpt = sanitizeSourceText(option.excerptText);
  const words = countPassageWords(excerpt);
  const cardExcerpt = option.excerptText.trim() !== option.description.trim() &&
    excerpt.length >= 80 &&
    (mode !== 'extensive' || words >= 150) &&
    findUncleanSourceIssues(excerpt).length === 0
    ? excerpt
    : '';
  const fallback =
    mode === 'extensive'
      ? getExtensivePublicDomainExcerpt(option)
      : getVerifiedClassicExcerpt(option);
  return cardExcerpt || fallback;
}

function isArchiveOption(option: AudiobookOption): boolean {
  return option.sourceType === 'gutenberg' || option.sourceType === 'librivox';
}

function hasCleanCuratedOverride(
  override: { excerptText: string; cefrLevel: CefrLevel; mode: ListeningMode } | undefined,
  cefrLevel: CefrLevel,
  mode: ListeningMode
): boolean {
  if (override?.cefrLevel !== cefrLevel || override.mode !== mode) return false;
  const excerpt = override.excerptText.trim();
  return excerpt.length >= 80 && findUncleanSourceIssues(excerpt).length === 0;
}

const PRE_LISTENING_OPTIONS: Array<{
  id: PreListeningOptionId;
  label: string;
  strategyName: string;
}> = [
  { id: 'vocab', label: 'Vocabulary Priming', strategyName: 'Pre-Teaching Key Lexis' },
  { id: 'prediction', label: 'Prediction & Schema', strategyName: 'Top-Down Schema Activation' },
  { id: 'context', label: 'Speaker & Topic Context', strategyName: 'Contextual Framing' },
  { id: 'guiding_questions', label: 'Guiding Questions', strategyName: 'Focused Listening Cues' },
];

function inferPreOptionsFromPrompt(
  prompt: string,
  current: PreListeningOptionId[]
): { enabled: boolean; options: PreListeningOptionId[] } {
  const p = prompt.toLowerCase();
  if (/\b(skip|no pre|disable|without warm|turn off|none)\b/.test(p)) {
    return { enabled: false, options: [] };
  }

  const matched: PreListeningOptionId[] = [];
  if (/\b(vocab|word|lexis|glossary|term|definition)\b/.test(p)) matched.push('vocab');
  if (/\b(predict|schema|brainstorm|guess|anticipate)\b/.test(p)) matched.push('prediction');
  if (/\b(context|background|speaker|introduce|setting)\b/.test(p)) matched.push('context');
  if (/\b(question|guiding|focus|listen for|cue)\b/.test(p)) matched.push('guiding_questions');

  if (matched.length > 0) {
    const next = /\b(only|just|replace|instead)\b/.test(p)
      ? matched
      : Array.from(new Set([...matched, ...current]));
    return { enabled: true, options: next };
  }

  return {
    enabled: true,
    options: current.length > 0 ? current : ['vocab', 'prediction'],
  };
}

const PAGE_NUMBERS = Array.from({ length: 30 }, (_, i) => i + 1);

const CURATED_TED_SCRIPTS = {
  matt: `I used to think that changing my life meant making one enormous promise. Then I tried a smaller idea: choose one thing and do it every day for thirty days. I took a photograph each morning, and soon I noticed details I had missed before. Another month, I rode my bike to work. It was not always easy, but I felt stronger and learned a new route through my city. I also tried writing a short story. Some days I wrote only a little, yet the pages slowly grew. A month is long enough to make a new routine feel real, but short enough to seem possible. If you want to try something, begin with a small challenge. Mark each day, keep going when it feels awkward, and see what changes.`,
  terry: `I want to show you a small mistake I made with my shoes. I bought a pair with round laces, and the knot kept coming undone. I tied it the way I had always tied it, but it loosened while I walked. So I looked closely at the knot and tried changing the direction of the first loop. That simple change made the bow lie across the shoe instead of along it. The knot stayed firm. You can try it now: make the first loop, wrap the other lace the opposite way, and pull both ends. The difference is easy to see. I like this example because it reminds me that a familiar method is not always the best one. Sometimes a small change, made at the right moment, can solve an annoying problem.`,
  mia: `I grew up hearing more than one language, and I have always been curious about what happens when we move between them. When I speak one language, I choose words and sounds that fit that moment. When another language is needed, I shift my attention and make a different choice. That practice can help the brain stay alert. People learn languages in many ways. Some children hear two languages at home from the start. Others learn a new one later, at school or with friends. No single path fits everyone. What matters is using the language: listening, speaking, reading, and making mistakes along the way. Each conversation gives us a reason to notice meaning and respond. Learning another language is not only about words; it is also a way to meet people and understand how they see the world.`,
  dan: `I think about what helps people do their best work. We often assume that a bigger reward will always make us work better. For a simple task with clear steps, that can be true. But when a job asks us to solve a problem or create something new, pressure can narrow our attention. I have seen people do their strongest work when they have some choice in how they work, a chance to improve their skills, and a reason to care about the result. Those three things matter in an office, a classroom, and a family project. Money and praise still have a place, of course. But they cannot replace trust or curiosity. If we want people to bring fresh ideas, we should give them room to make decisions, learn from mistakes, and see why their effort matters.`,
  julian: `I spend much of my working life thinking about sound, but the sound I value most is the one another person makes when they feel heard. We listen for a large part of each day, yet our attention is often divided. A phone lights up, a machine hums nearby, or we begin planning our reply before the speaker has finished. I know I do it too. The first step toward better listening is simply to notice where our attention has gone.\n\nOne practice I use is spending a few quiet minutes each day with no music or conversation. At first, the silence can feel strange. Then small sounds begin to appear: a clock, distant traffic, the movement of air. In a busy café, I sometimes listen to one voice, then shift to another sound in the room. Ordinary sounds can become interesting when I give them my attention. In conversation, I try to receive the words, show that I am following, summarize what I heard, and ask a thoughtful question. These small habits do not make every conversation perfect. They do help me slow down, understand more, and respond with care. I also try to leave a little space after someone speaks, instead of rushing to fill the quiet. That pause often helps me notice what the person means, not just the words they chose. Listening takes practice, but each conversation gives me another chance to be present.`,
  amy: `I want to talk about the way we use our bodies when we feel uncertain. Think about sitting in a classroom or waiting for a job interview. Some people take up space: they sit upright, open their shoulders, and look around. Others fold inward and try not to be noticed. I have watched this difference in students and in people facing a stressful moment. Their posture does not tell us everything about what they feel, but it can affect how ready they are to speak.\n\nBefore an important meeting, I sometimes take a moment to stand comfortably, breathe, and let my shoulders relax. I am not pretending to be someone else. I am giving myself a little space to feel steady. A short pause can change how I enter the room and how clearly I explain an idea. It cannot guarantee success, and it does not replace practice or preparation. Still, the way I stand can remind me that I belong there. When we feel nervous, small physical choices may help us meet the moment with more confidence and attention. I use the same reminder before a difficult conversation: slow down, feel my feet on the floor, and listen before I answer. The point is not to perform confidence for other people. It is to give myself a calm moment in which I can think clearly and choose what I want to say.`,
  ken: `When I visit a school, I often ask people to think about what happens when a child makes a mistake. In many classrooms, the child quickly learns to hide it. Yet being willing to try something uncertain is part of learning, and it is also part of making anything original. If we teach young people that mistakes are shameful, they may stop taking the risks that lead to discovery. I do not mean that every answer is equally good. I mean that curiosity needs room to grow before it can become skill.\n\nSchools have to make choices about time and resources, so some subjects receive more attention than others. Reading and mathematics are important, but so are music, movement, drama, and drawing. A young person may first show a strength through a song or a story rather than a test. I have seen children who struggle in one setting become focused and inventive in another. We should notice those different abilities instead of measuring every mind in the same way. Education can give people a strong foundation while still leaving space for imagination. When we help students explore what they love, we give them more ways to contribute to the world. A school does not have to choose between careful teaching and creative freedom. It can offer strong skills and invite students to use them in unexpected ways. That balance helps more young people find a path where their interests and abilities can grow.`,
  chimamanda: `When I was a child, I read many books from Britain and America. The people in those stories lived far away, ate unfamiliar food, and played in the snow. I enjoyed reading them, but I began to believe that books had to be about people who were different from me. Then I found stories by African writers. Their characters lived in places I knew and spoke in ways that felt close to home. That discovery changed what I thought a book could be.\n\nLater, I noticed how easily one story can shape what we expect from a person or a place. A single account may contain true details, but it cannot contain a whole life. When we hear only one version, we can mistake a small part for the complete picture. I have seen how another story can open a door: it lets us recognize shared hopes while still respecting differences. This is why I value many voices in books, classrooms, and conversations. Listening to more than one perspective does not remove disagreement. It gives us a fuller view and makes it harder to reduce people to a simple label. Stories help us meet one another with greater care. They can also surprise us by showing a familiar place through someone else's eyes. When I read widely, I find details that challenge my first impression and remind me to remain curious. That is one reason I keep seeking out new voices and inviting others to do the same.`,
  julianSpeak: `I want to talk about the human voice and how we use it. Some voices are hard to listen to, while other voices make a room grow quiet. The difference is not only the sound. It is what we say and how we say it. I want to help you speak with power, and I also want you to listen with care.\n\nSome habits push people away: gossip, judging, complaining, making excuses, and speaking as if we know everything. They are easy to fall into, yet they damage trust. Try to speak with honesty, warmth, and a clear message. Use your breath and your posture to support your voice. Slow down, and let your words land. When you speak with care, people lean closer and remember what you said.`,
  tim: `I want to tell you about a mind that keeps putting things off. Every morning, the planner looks at a calendar and chooses a simple task for the day. Then the instant gratification monkey jumps in. It looks for something fun and easy, and the day slips away.\n\nFor a long time, the monkey was in charge. The planner waited for a panic monster to arrive, because fear can push us to finish a task at the last minute. The trouble is that a life built on panic is not a calm one. So I built a new tool: a life calendar with a box for each week. Seeing how many boxes are left changed how I choose my days. Pick one thing that matters, break it into small steps, and start today.`,
  celeste: `I want to help you have better conversations. We live in a world where people often talk at each other instead of listening. A good conversation starts with presence. Put your phone away, look at the person, and give them your full attention.\n\nDo not try to plan your next reply while the other person is speaking. Listen to understand, not only to respond. Ask open questions that begin with how or what. Go with the flow, and do not worry about the perfect question. If you do not know something, say so. Every person you meet knows something you do not, and every conversation is a chance to learn.`,
  simon: `I want to talk about great leaders and the way they inspire us. Many organizations focus on what they do. Great leaders start with why they do it. They share a belief, and that belief brings people together.\n\nPeople do not follow a leader only because of a product or a plan. They follow a purpose that speaks to them. Think about the people who stand in a long line to buy a new phone or support a cause. They are not only buying a thing; they are joining a story they believe in. When you start with why, your words can inspire others to act.`,
  susan: `I want to speak about quiet people and the gifts they bring. In many classrooms and offices, we praise the loudest voice. Yet some of the best ideas come from people who listen first and think before they speak.\n\nIntroverts are not shy and they are not afraid of people. They simply need time alone to recharge. When we design schools and workplaces only for group work and open offices, we lose the quiet ideas that need space to grow. Give people room to prepare, allow them to share in their own way, and make space for silence. We need balance: extroverts can bring energy, and introverts can bring depth.`,
} as const;

const CURATED_TED_TALKS: AudiobookOption[] = [
  {
    id: 'ted_matt_cutts_30days',
    title: 'Try Something New for 30 Days',
    author: 'Matt Cutts · TED',
    cefrLevel: 'A2',
    mode: 'intensive',
    durationMinutes: 4,
    audioUrl: 'https://www.ted.com/talks/matt_cutts_try_something_new_for_30_days',
    embedUrl: 'https://embed.ted.com/talks/matt_cutts_try_something_new_for_30_days?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/matt_cutts_try_something_new_for_30_days',
    illustrationUrl: 'https://i.ytimg.com/vi/JnfBXjWm7hc/hqdefault.jpg',
    sourceLabel: 'TED Talk · Video + Captions',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.matt,
    excerptText: CURATED_TED_SCRIPTS.matt,
    topicMatch: 'Habits, Goals & Personal Growth',
  },
  {
    id: 'ted_terry_moore_shoes',
    title: 'How to Tie Your Shoes (Strong vs. Weak Knot)',
    author: 'Terry Moore · TED',
    cefrLevel: 'A2',
    mode: 'intensive',
    durationMinutes: 3,
    audioUrl: 'https://www.ted.com/talks/terry_moore_how_to_tie_your_shoes',
    embedUrl: 'https://embed.ted.com/talks/terry_moore_how_to_tie_your_shoes?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/terry_moore_how_to_tie_your_shoes',
    startSeconds: 0,
    endSeconds: 175,
    illustrationUrl: 'https://i.ytimg.com/vi/zAFcV7zuUDA/hqdefault.jpg',
    sourceLabel: 'TED Talk · Visual Demonstration',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.terry,
    excerptText: CURATED_TED_SCRIPTS.terry,
    topicMatch: 'Everyday Problem Solving & Instructions',
  },
  {
    id: 'teded_bilingual_brain',
    title: 'The Benefits of a Bilingual Brain',
    author: 'Mia Nacamulli · TED-Ed',
    cefrLevel: 'B1',
    mode: 'intensive',
    durationMinutes: 4,
    audioUrl: 'https://www.youtube.com/watch?v=MMmOLN5zBLY',
    videoId: 'MMmOLN5zBLY',
    startSeconds: 0,
    endSeconds: 240,
    illustrationUrl: 'https://i.ytimg.com/vi/MMmOLN5zBLY/hqdefault.jpg',
    sourceLabel: 'TED-Ed Lesson · Animated Video',
    sourceType: 'ted',
    attribution: 'Official TED-Ed Lesson (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.mia,
    excerptText: CURATED_TED_SCRIPTS.mia,
    topicMatch: 'Language Acquisition & Neuroscience',
  },
  {
    id: 'ted_dan_pink_motivation',
    title: 'The Puzzle of Motivation',
    author: 'Dan Pink · TED',
    cefrLevel: 'B2',
    mode: 'intensive',
    durationMinutes: 5,
    audioUrl: 'https://www.ted.com/talks/dan_pink_the_puzzle_of_motivation',
    embedUrl: 'https://embed.ted.com/talks/dan_pink_the_puzzle_of_motivation?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/dan_pink_the_puzzle_of_motivation',
    startSeconds: 60,
    endSeconds: 350,
    illustrationUrl: 'https://i.ytimg.com/vi/rrkrvAUbU9Y/hqdefault.jpg',
    sourceLabel: 'TED Talk · Behavioral Economics',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.dan,
    excerptText: CURATED_TED_SCRIPTS.dan,
    topicMatch: 'Work, Creativity & Motivation',
  },
  {
    id: 'ted_julian_treasure_listen',
    title: '5 Ways to Listen Better',
    author: 'Julian Treasure · TED',
    cefrLevel: 'B1',
    mode: 'extensive',
    durationMinutes: 7,
    audioUrl: 'https://www.ted.com/talks/julian_treasure_5_ways_to_listen_better',
    embedUrl: 'https://embed.ted.com/talks/julian_treasure_5_ways_to_listen_better?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/julian_treasure_5_ways_to_listen_better',
    startSeconds: 0,
    endSeconds: 420,
    illustrationUrl: 'https://i.ytimg.com/vi/cSohjlYQI2A/hqdefault.jpg',
    sourceLabel: 'TED Talk · Acoustic Awareness',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.julian,
    excerptText: CURATED_TED_SCRIPTS.julian,
    topicMatch: 'Communication & Active Listening',
  },
  {
    id: 'ted_amy_cuddy_body_language',
    title: 'Your Body Language May Shape Who You Are',
    author: 'Amy Cuddy · TED',
    cefrLevel: 'B2',
    mode: 'extensive',
    durationMinutes: 21,
    audioUrl: 'https://www.ted.com/talks/amy_cuddy_your_body_language_may_shape_who_you_are',
    embedUrl: 'https://embed.ted.com/talks/amy_cuddy_your_body_language_may_shape_who_you_are?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/amy_cuddy_your_body_language_may_shape_who_you_are',
    illustrationUrl: 'https://i.ytimg.com/vi/Ks-_Mh1QhMc/hqdefault.jpg',
    sourceLabel: 'TED Talk · Social Psychology',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.amy,
    excerptText: CURATED_TED_SCRIPTS.amy,
    topicMatch: 'Psychology & Nonverbal Communication',
  },
  {
    id: 'ted_ken_robinson_creativity',
    title: 'Do Schools Kill Creativity?',
    author: 'Sir Ken Robinson · TED',
    cefrLevel: 'C1',
    mode: 'extensive',
    durationMinutes: 9,
    audioUrl: 'https://www.ted.com/talks/ken_robinson_do_schools_kill_creativity',
    embedUrl: 'https://embed.ted.com/talks/ken_robinson_do_schools_kill_creativity?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/ken_robinson_do_schools_kill_creativity',
    startSeconds: 120,
    endSeconds: 660,
    illustrationUrl: 'https://i.ytimg.com/vi/iG9CE55wbtY/hqdefault.jpg',
    sourceLabel: 'TED Talk · Education & Culture',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.ken,
    excerptText: CURATED_TED_SCRIPTS.ken,
    topicMatch: 'Education Reform & Creativity',
  },
  {
    id: 'ted_chimamanda_single_story',
    title: 'The Danger of a Single Story',
    author: 'Chimamanda Ngozi Adichie · TED',
    cefrLevel: 'C2',
    mode: 'extensive',
    durationMinutes: 9,
    audioUrl: 'https://www.ted.com/talks/chimamanda_ngozi_adichie_the_danger_of_a_single_story',
    embedUrl: 'https://embed.ted.com/talks/chimamanda_ngozi_adichie_the_danger_of_a_single_story?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/chimamanda_ngozi_adichie_the_danger_of_a_single_story',
    startSeconds: 0,
    endSeconds: 540,
    illustrationUrl: 'https://i.ytimg.com/vi/D9Ihs241zeg/hqdefault.jpg',
    sourceLabel: 'TED Talk · Literature & Cultural Literacy',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.chimamanda,
    excerptText: CURATED_TED_SCRIPTS.chimamanda,
    topicMatch: 'Literature, Identity & Media Literacy',
  },
  {
    id: 'ted_julian_treasure_speak_listen',
    title: 'How to Speak So That People Want to Listen',
    author: 'Julian Treasure · TED',
    cefrLevel: 'B1',
    mode: 'intensive',
    durationMinutes: 10,
    audioUrl: 'https://www.ted.com/talks/julian_treasure_how_to_speak_so_that_people_want_to_listen',
    embedUrl: 'https://embed.ted.com/talks/julian_treasure_how_to_speak_so_that_people_want_to_listen?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/julian_treasure_how_to_speak_so_that_people_want_to_listen',
    sourceLabel: 'TED Talk · Speaking & Voice',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.julianSpeak,
    excerptText: CURATED_TED_SCRIPTS.julianSpeak,
    topicMatch: 'Public Speaking & Voice',
  },
  {
    id: 'ted_tim_urban_procrastinator',
    title: 'Inside the Mind of a Master Procrastinator',
    author: 'Tim Urban · TED',
    cefrLevel: 'B1',
    mode: 'extensive',
    durationMinutes: 14,
    audioUrl: 'https://www.ted.com/talks/tim_urban_inside_the_mind_of_a_master_procrastinator',
    embedUrl: 'https://embed.ted.com/talks/tim_urban_inside_the_mind_of_a_master_procrastinator?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/tim_urban_inside_the_mind_of_a_master_procrastinator',
    sourceLabel: 'TED Talk · Habits & Time',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.tim,
    excerptText: CURATED_TED_SCRIPTS.tim,
    topicMatch: 'Procrastination & Time Management',
  },
  {
    id: 'ted_celeste_headlee_conversation',
    title: '10 Ways to Have a Better Conversation',
    author: 'Celeste Headlee · TED',
    cefrLevel: 'B1',
    mode: 'intensive',
    durationMinutes: 12,
    audioUrl: 'https://www.ted.com/talks/celeste_headlee_10_ways_to_have_a_better_conversation',
    embedUrl: 'https://embed.ted.com/talks/celeste_headlee_10_ways_to_have_a_better_conversation?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/celeste_headlee_10_ways_to_have_a_better_conversation',
    sourceLabel: 'TED Talk · Conversation Skills',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.celeste,
    excerptText: CURATED_TED_SCRIPTS.celeste,
    topicMatch: 'Conversation & Interpersonal Skills',
  },
  {
    id: 'ted_simon_sinek_why',
    title: 'How Great Leaders Inspire Action',
    author: 'Simon Sinek · TED',
    cefrLevel: 'B2',
    mode: 'intensive',
    durationMinutes: 18,
    audioUrl: 'https://www.ted.com/talks/simon_sinek_how_great_leaders_inspire_action',
    embedUrl: 'https://embed.ted.com/talks/simon_sinek_how_great_leaders_inspire_action?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/simon_sinek_how_great_leaders_inspire_action',
    sourceLabel: 'TED Talk · Leadership',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.simon,
    excerptText: CURATED_TED_SCRIPTS.simon,
    topicMatch: 'Leadership & Purpose',
  },
  {
    id: 'ted_susan_cain_introverts',
    title: 'The Power of Introverts',
    author: 'Susan Cain · TED',
    cefrLevel: 'B2',
    mode: 'extensive',
    durationMinutes: 19,
    audioUrl: 'https://www.ted.com/talks/susan_cain_the_power_of_introverts',
    embedUrl: 'https://embed.ted.com/talks/susan_cain_the_power_of_introverts?language=en',
    sourcePageUrl: 'https://www.ted.com/talks/susan_cain_the_power_of_introverts',
    sourceLabel: 'TED Talk · Personality & Education',
    sourceType: 'ted',
    attribution: 'Official TED Talk (CC BY-NC-ND 4.0)',
    description: CURATED_TED_SCRIPTS.susan,
    excerptText: CURATED_TED_SCRIPTS.susan,
    topicMatch: 'Introversion & Group Dynamics',
  },
  {
    id: 'ted_archive_matt_cutts',
    title: 'Matt Cutts: Try something new for 30 days (Archive Mirror)',
    author: 'Matt Cutts · Internet Archive',
    cefrLevel: 'A2',
    mode: 'intensive',
    durationMinutes: 4,
    audioUrl: 'https://archive.org/details/MattCutts_2011U',
    videoUrl: 'https://archive.org/details/MattCutts_2011U',
    embedType: 'archive',
    embedUrl: 'https://archive.org/embed/MattCutts_2011U',
    sourcePageUrl: 'https://archive.org/details/MattCutts_2011U',
    sourceLabel: 'TED Talk · Archive Mirror · Transcript + Video',
    sourceType: 'ted',
    attribution: 'Internet Archive (Public Domain Mirror)',
    description: CURATED_TED_SCRIPTS.matt,
    excerptText: CURATED_TED_SCRIPTS.matt,
    topicMatch: 'Habits, Goals & Personal Growth',
  },
  {
    id: 'ted_archive_celeste_headlee',
    title: 'Celeste Headlee: 10 ways to have a better conversation (Archive Mirror)',
    author: 'Celeste Headlee · Internet Archive',
    cefrLevel: 'B1',
    mode: 'intensive',
    durationMinutes: 12,
    audioUrl: 'https://archive.org/details/CelesteHeadlee_2015X',
    videoUrl: 'https://archive.org/details/CelesteHeadlee_2015X',
    embedType: 'archive',
    embedUrl: 'https://archive.org/embed/CelesteHeadlee_2015X',
    sourcePageUrl: 'https://archive.org/details/CelesteHeadlee_2015X',
    sourceLabel: 'TED Talk · Archive Mirror · Transcript + Video',
    sourceType: 'ted',
    attribution: 'Internet Archive (Public Domain Mirror)',
    description: CURATED_TED_SCRIPTS.celeste,
    excerptText: CURATED_TED_SCRIPTS.celeste,
    topicMatch: 'Conversation & Interpersonal Skills',
  },
];

const STUDIO_CURATED_PASSAGES: AudiobookOption[] = [
  {
    id: 'cur_a1_market',
    title: 'Saturday Morning at the Harbor Market',
    author: 'TESOL Studio Originals',
    cefrLevel: 'A1',
    mode: 'intensive',
    durationMinutes: 2,
    audioUrl: '',
    sourceLabel: 'Studio Original · A1 Intensive',
    sourceType: 'custom',
    description:
      'Every Saturday morning, Elena walks to the harbor market with a blue canvas bag. First, she buys warm bread from the corner bakery. Next, she chooses three red apples and a bunch of yellow bananas. The friendly baker always smiles and gives her a small sprig of fresh mint.',
    excerptText:
      'Every Saturday morning, Elena walks to the harbor market with a blue canvas bag. First, she buys warm bread from the corner bakery. Next, she chooses three red apples and a bunch of yellow bananas. The friendly baker always smiles and gives her a small sprig of fresh mint.',
    topicMatch: 'Everyday Life & Food',
  },
  {
    id: 'cur_a1_train',
    title: 'The Evening Train to Hillside',
    author: 'TESOL Studio Originals',
    cefrLevel: 'A1',
    mode: 'extensive',
    durationMinutes: 5,
    audioUrl: '',
    sourceLabel: 'Studio Original · A1 Extensive',
    sourceType: 'custom',
    description:
      'The evening train leaves the city station at six o’clock sharp every weekday. Maya arrives ten minutes early because she likes a quiet seat near the front car. She walks past the bright coffee stand and waves to the ticket guard. Then she climbs onto the train, puts her blue backpack under the seat, and sits beside the wide glass window.\n\nAs the train begins to move, the busy city streets slowly turn into calm green neighborhoods. Maya opens her green notebook and takes out her favorite black pen. She reviews ten new English words from her afternoon class and writes short sentences about her teachers, her friends, and her favorite foods. Sometimes she reads the words quietly to herself so she can practice how they sound.\n\nOutside the window, the orange sun sinks slowly behind quiet green hills and small farms. She sees red barns, tall apple trees, and white cows resting in the open fields. A friendly conductor walks down the aisle, checks every yellow ticket, and wishes the passengers a pleasant evening. An older man across the aisle smiles and offers to lower the window shade when the sun grows bright.\n\nSoon the sky turns deep blue and soft lamps light up along the small country roads. Maya closes her notebook, drinks a little cool water from her bottle, and checks the time on her phone. She feels tired after a long day at school, but she also feels proud because her English is growing stronger every week. She sends a short text message to her mother to say that the train is right on time.\n\nSometimes Maya listens to short English stories on her headphones during the last part of the trip. She hears speakers talk about cooking, weather, and weekend trips. Even when she does not know every word, she follows the main idea and smiles when she understands a funny part. She writes any new phrase in the back of her notebook to ask her teacher tomorrow.\n\nTwenty minutes later, the train slows down and stops at Hillside Station with a gentle bell. Maya picks up her backpack and steps onto the wooden platform into the cool evening air. Her brown dog Max waits happily near the station gate with her younger brother, wagging his tail as soon as he sees her. Together they walk down the quiet street toward home, where a warm dinner is waiting on the kitchen table.',
    excerptText:
      'The evening train leaves the city station at six o’clock sharp every weekday. Maya arrives ten minutes early because she likes a quiet seat near the front car. She walks past the bright coffee stand and waves to the ticket guard. Then she climbs onto the train, puts her blue backpack under the seat, and sits beside the wide glass window.\n\nAs the train begins to move, the busy city streets slowly turn into calm green neighborhoods. Maya opens her green notebook and takes out her favorite black pen. She reviews ten new English words from her afternoon class and writes short sentences about her teachers, her friends, and her favorite foods. Sometimes she reads the words quietly to herself so she can practice how they sound.\n\nOutside the window, the orange sun sinks slowly behind quiet green hills and small farms. She sees red barns, tall apple trees, and white cows resting in the open fields. A friendly conductor walks down the aisle, checks every yellow ticket, and wishes the passengers a pleasant evening. An older man across the aisle smiles and offers to lower the window shade when the sun grows bright.\n\nSoon the sky turns deep blue and soft lamps light up along the small country roads. Maya closes her notebook, drinks a little cool water from her bottle, and checks the time on her phone. She feels tired after a long day at school, but she also feels proud because her English is growing stronger every week. She sends a short text message to her mother to say that the train is right on time.\n\nSometimes Maya listens to short English stories on her headphones during the last part of the trip. She hears speakers talk about cooking, weather, and weekend trips. Even when she does not know every word, she follows the main idea and smiles when she understands a funny part. She writes any new phrase in the back of her notebook to ask her teacher tomorrow.\n\nTwenty minutes later, the train slows down and stops at Hillside Station with a gentle bell. Maya picks up her backpack and steps onto the wooden platform into the cool evening air. Her brown dog Max waits happily near the station gate with her younger brother, wagging his tail as soon as he sees her. Together they walk down the quiet street toward home, where a warm dinner is waiting on the kitchen table.',
    topicMatch: 'Travel & Daily Routines',
  },
  {
    id: 'cur_a2_library',
    title: 'The Rainy Afternoon in Old Town Library',
    author: 'TESOL Studio Originals',
    cefrLevel: 'A2',
    mode: 'intensive',
    durationMinutes: 3,
    audioUrl: '',
    sourceLabel: 'Studio Original · A2 Intensive',
    sourceType: 'custom',
    description:
      'When heavy rain began tapping against the tall library windows, Daniel and Sara decided to stay inside and finish their geography project. While searching the bottom shelf, Sara pulled out a heavy leather atlas from 1924. Inside the back cover, they found a folded postcard showing a stone bridge that no longer existed.',
    excerptText:
      'When heavy rain began tapping against the tall library windows, Daniel and Sara decided to stay inside and finish their geography project. While searching the bottom shelf, Sara pulled out a heavy leather atlas from 1924. Inside the back cover, they found a folded postcard showing a stone bridge that no longer existed.',
    topicMatch: 'History & Discovery',
  },
  {
    id: 'cur_a2_garden',
    title: 'Rooftop Honeybees of Valencia',
    author: 'TESOL Studio Originals',
    cefrLevel: 'A2',
    mode: 'extensive',
    durationMinutes: 5,
    audioUrl: '',
    sourceLabel: 'Studio Original · A2 Extensive',
    sourceType: 'custom',
    description:
      'Four years ago, Mateo noticed that very few bees visited the flower boxes on his small apartment balcony in Valencia. He loved growing bright red tomatoes and sweet peppers, yet the plants produced far less fruit than they had when he lived near his grandmother’s countryside farm. After reading a short article about city pollinators, he realized the surrounding streets were full of concrete and parked cars with almost no flowers for insects.\n\nMateo decided to talk with his neighbors during a Sunday building meeting. He brought photographs of rooftop gardens in other European cities and explained how a few flowering planters could cool the building in summer and bring life back to the neighborhood. At first, several residents worried about heavy soil or unwanted bugs, so Mateo promised to design a safe, tidy space with help from a local beekeeper. By the end of the evening, everyone agreed to try the project for one year.\n\nThe following weekend, ten families worked together like a busy team. Parents and teenagers carried bags of lightweight soil, recycled wooden planters, and bright metal watering cans up five flights of stairs. Younger children painted small wooden signs for each plant and arranged smooth stones in shallow water dishes so thirsty bees could land safely to drink. Together they planted lavender, rosemary, thyme, mint, and tall yellow sunflowers that bloomed through the warm spring and summer months.\n\nBy late May, the flat gray roof had transformed into a fragrant green courtyard high above the traffic. Neighbors began carrying chairs upstairs in the cool evenings to share tea, read novels, and listen to the gentle hum of visiting honeybees and butterflies. Mateo kept a small notebook near the door to record which days the flowers looked busiest and when each planter needed extra water.\n\nThe change also spread beyond their own apartment building. After seeing the bright yellow sunflowers from nearby balconies, two café owners down the street placed herb boxes outside their doors, and a local school started a small seed library for parents. Friends who rarely spoke in the elevator before the project now exchanged recipes, garden tips, and fresh herbs throughout the year.\n\nToday, three painted wooden beehives sit safely behind a low screen in a shaded corner of the roof. Every autumn, Mateo and his neighbors harvest jars of golden blossom honey to share with everyone in the building, labeled with the year and the names of the flowers. Local schoolchildren now visit once a month with their science teachers to see the hives from a safe distance and learn how even a modest urban garden can support city wildlife.',
    excerptText:
      'Four years ago, Mateo noticed that very few bees visited the flower boxes on his small apartment balcony in Valencia. He loved growing bright red tomatoes and sweet peppers, yet the plants produced far less fruit than they had when he lived near his grandmother’s countryside farm. After reading a short article about city pollinators, he realized the surrounding streets were full of concrete and parked cars with almost no flowers for insects.\n\nMateo decided to talk with his neighbors during a Sunday building meeting. He brought photographs of rooftop gardens in other European cities and explained how a few flowering planters could cool the building in summer and bring life back to the neighborhood. At first, several residents worried about heavy soil or unwanted bugs, so Mateo promised to design a safe, tidy space with help from a local beekeeper. By the end of the evening, everyone agreed to try the project for one year.\n\nThe following weekend, ten families worked together like a busy team. Parents and teenagers carried bags of lightweight soil, recycled wooden planters, and bright metal watering cans up five flights of stairs. Younger children painted small wooden signs for each plant and arranged smooth stones in shallow water dishes so thirsty bees could land safely to drink. Together they planted lavender, rosemary, thyme, mint, and tall yellow sunflowers that bloomed through the warm spring and summer months.\n\nBy late May, the flat gray roof had transformed into a fragrant green courtyard high above the traffic. Neighbors began carrying chairs upstairs in the cool evenings to share tea, read novels, and listen to the gentle hum of visiting honeybees and butterflies. Mateo kept a small notebook near the door to record which days the flowers looked busiest and when each planter needed extra water.\n\nThe change also spread beyond their own apartment building. After seeing the bright yellow sunflowers from nearby balconies, two café owners down the street placed herb boxes outside their doors, and a local school started a small seed library for parents. Friends who rarely spoke in the elevator before the project now exchanged recipes, garden tips, and fresh herbs throughout the year.\n\nToday, three painted wooden beehives sit safely behind a low screen in a shaded corner of the roof. Every autumn, Mateo and his neighbors harvest jars of golden blossom honey to share with everyone in the building, labeled with the year and the names of the flowers. Local schoolchildren now visit once a month with their science teachers to see the hives from a safe distance and learn how even a modest urban garden can support city wildlife.',
    topicMatch: 'Environment & Community',
  },
  {
    id: 'cur_b1_lighthouse',
    title: 'Keeping the Foghorn Running on Gull Island',
    author: 'TESOL Studio Originals',
    cefrLevel: 'B1',
    mode: 'intensive',
    durationMinutes: 3,
    audioUrl: '',
    sourceLabel: 'Studio Original · B1 Intensive',
    sourceType: 'custom',
    description:
      'Although modern cargo ships rely on satellite navigation, coastal fog still creates serious hazards near rocky islands. Every thirty seconds during dense mist, our automated acoustic beacon sends a low-frequency tone across the water. Before digital sensors were installed, lighthouse keepers had to monitor visibility around the clock and record barometric pressure by hand.',
    excerptText:
      'Although modern cargo ships rely on satellite navigation, coastal fog still creates serious hazards near rocky islands. Every thirty seconds during dense mist, our automated acoustic beacon sends a low-frequency tone across the water. Before digital sensors were installed, lighthouse keepers had to monitor visibility around the clock and record barometric pressure by hand.',
    topicMatch: 'Maritime Technology & Science',
  },
  {
    id: 'cur_b1_cinema',
    title: 'How Foley Artists Create Everyday Movie Sounds',
    author: 'TESOL Studio Originals',
    cefrLevel: 'B1',
    mode: 'intensive',
    durationMinutes: 5,
    audioUrl: '',
    sourceLabel: 'Studio Original · B1 Intensive',
    sourceType: 'custom',
    description:
      'When you watch an actor walk across crisp winter snow on screen, you are rarely hearing real snow. On a busy film set, microphones focus almost entirely on capturing clean, clear dialogue from the performers. Because the crew wants to avoid wind, distant traffic, and buzzing lights, the sound team lays soft carpets across floors and records scenes inside quiet soundstages. As a result, everyday noises like footsteps, rustling jackets, and clinking coffee cups are often far too quiet—or completely missing—when the camera stops rolling.\n\nThat is where specialized sound performers called Foley artists step in. Working inside a dark, padded recording studio known as a Foley stage, they recreate ordinary sounds from scratch after the movie has already been filmed and edited. Around the room stand shallow wooden pits filled with gravel, dry autumn leaves, wet sand, broken tile, and plain cornstarch. Each surface produces a distinct texture when stepped on, allowing the artist to match a character walking through a marble lobby, hurrying along a rainy sidewalk, or hiking across a muddy forest trail.\n\nSurprisingly, the best tools for movie sound are rarely expensive machines. Foley artists collect racks of old shoes, rusty hinges, leather gloves, heavy winter coats, and shelves full of kitchen jars. For example, squeezing a box of cornstarch inside a leather pouch mimics the squeak of fresh snow underfoot, while flapping thick canvas gloves creates the soft whoosh of large bird wings. Even the sharp crunch of breaking celery stalks can stand in for snapping branches during a dramatic chase scene.\n\nWatching the silent movie clip on a large wall monitor, the artist performs each movement in real time with the actors on screen. Timing matters enormously: if a door latch clicks a fraction of a second too late, the illusion disappears and the viewer notices the trick. When a single scene involves a busy café, the team builds the soundscape in layers, recording footsteps first, then cloth movement, and finally the subtle tap of spoons against ceramic cups.\n\nEven animated movies rely heavily on Foley stages. Because drawings and computer models make no natural noise of their own, sound teams spend weeks inventing believable textures for imaginary creatures, flying vehicles, and magical forests. Every tiny brush of fabric or splash of water helps give digital characters physical weight so audiences forget they are watching pixels move across a screen.\n\nMost audiences never notice a Foley artist’s work, and professionals consider that invisibility the highest compliment. Their careful craftsmanship also makes international releases possible, because replacing dialogue in another language never erases the realistic footsteps, breathing, and background motion that make a fictional world feel alive.',
    excerptText:
      'When you watch an actor walk across crisp winter snow on screen, you are rarely hearing real snow. On a busy film set, microphones focus almost entirely on capturing clean, clear dialogue from the performers. Because the crew wants to avoid wind, distant traffic, and buzzing lights, the sound team lays soft carpets across floors and records scenes inside quiet soundstages. As a result, everyday noises like footsteps, rustling jackets, and clinking coffee cups are often far too quiet—or completely missing—when the camera stops rolling.\n\nThat is where specialized sound performers called Foley artists step in. Working inside a dark, padded recording studio known as a Foley stage, they recreate ordinary sounds from scratch after the movie has already been filmed and edited. Around the room stand shallow wooden pits filled with gravel, dry autumn leaves, wet sand, broken tile, and plain cornstarch. Each surface produces a distinct texture when stepped on, allowing the artist to match a character walking through a marble lobby, hurrying along a rainy sidewalk, or hiking across a muddy forest trail.\n\nSurprisingly, the best tools for movie sound are rarely expensive machines. Foley artists collect racks of old shoes, rusty hinges, leather gloves, heavy winter coats, and shelves full of kitchen jars. For example, squeezing a box of cornstarch inside a leather pouch mimics the squeak of fresh snow underfoot, while flapping thick canvas gloves creates the soft whoosh of large bird wings. Even the sharp crunch of breaking celery stalks can stand in for snapping branches during a dramatic chase scene.\n\nWatching the silent movie clip on a large wall monitor, the artist performs each movement in real time with the actors on screen. Timing matters enormously: if a door latch clicks a fraction of a second too late, the illusion disappears and the viewer notices the trick. When a single scene involves a busy café, the team builds the soundscape in layers, recording footsteps first, then cloth movement, and finally the subtle tap of spoons against ceramic cups.\n\nEven animated movies rely heavily on Foley stages. Because drawings and computer models make no natural noise of their own, sound teams spend weeks inventing believable textures for imaginary creatures, flying vehicles, and magical forests. Every tiny brush of fabric or splash of water helps give digital characters physical weight so audiences forget they are watching pixels move across a screen.\n\nMost audiences never notice a Foley artist’s work, and professionals consider that invisibility the highest compliment. Their careful craftsmanship also makes international releases possible, because replacing dialogue in another language never erases the realistic footsteps, breathing, and background motion that make a fictional world feel alive.',
    topicMatch: 'Arts, Media & Storytelling',
  },
  {
    id: 'cur_b2_sleep',
    title: 'Why Micro-Breaks Restore Deep Focus',
    author: 'TESOL Studio Originals',
    cefrLevel: 'B2',
    mode: 'intensive',
    durationMinutes: 4,
    audioUrl: '',
    sourceLabel: 'Studio Original · B2 Intensive',
    sourceType: 'custom',
    description:
      'Sustained concentration places measurable metabolic demands on the prefrontal cortex, gradually reducing our ability to filter out distractions. Rather than pushing through ninety uninterrupted minutes of screen work, recent laboratory trials indicate that stepping away for even three minutes—without checking messages—allows working memory networks to reset and improves subsequent error detection.',
    excerptText:
      'Sustained concentration places measurable metabolic demands on the prefrontal cortex, gradually reducing our ability to filter out distractions. Rather than pushing through ninety uninterrupted minutes of screen work, recent laboratory trials indicate that stepping away for even three minutes—without checking messages—allows working memory networks to reset and improves subsequent error detection.',
    topicMatch: 'Psychology & Learning Science',
  },
  {
    id: 'cur_b2_architecture',
    title: 'Passive Cooling in Traditional Desert Courtyards',
    author: 'TESOL Studio Originals',
    cefrLevel: 'B2',
    mode: 'extensive',
    durationMinutes: 6,
    audioUrl: '',
    sourceLabel: 'Studio Original · B2 Extensive',
    sourceType: 'custom',
    description:
      'Long before electric air conditioning existed, architects across arid regions designed homes that cooperated with prevailing breezes rather than fighting extreme afternoon heat. Thick mud-brick, adobe, and limestone walls acted as thermal batteries, absorbing intense solar radiation slowly throughout the day. Because heat traveled gradually through the dense masonry, indoor rooms remained noticeably cooler during peak afternoon hours and only released stored warmth late at night, when desert temperatures dropped sharply under clear skies.\n\nAt the center of these traditional dwellings stood an open-air courtyard framed by deep arcades, carved wooden screens, and slender shade trees. The layout turned physics into daily comfort. During the night, dense cool air pooled inside the sheltered basin and cooled the surrounding tile floors and stone columns. When morning arrived, deep overhanging roofs shielded those surfaces from direct sunlight, slowing the buildup of heat and providing a tranquil space where families could gather without stepping into the glare of exposed streets.\n\nRising above the flat rooflines, tall architectural chimneys known as windcatchers harnessed faster-moving air currents well above dusty street level. Their angled shafts intercepted even modest breezes and channeled them downward into basement storerooms or ground-floor reception halls. On completely windless afternoons, the same shafts reversed their flow: warmer indoor air rose naturally and escaped out the top, pulling slightly cooler air from the shaded courtyard through open doorways below.\n\nWater and vegetation amplified this natural circulation. As incoming air passed over shallow stone basins, narrow fountains, and damp planted beds of jasmine or citrus trees, evaporation absorbed thermal energy and lowered the ambient temperature by several degrees. In dry climates, that modest boost in humidity transformed harsh, parched air into a balanced microclimate without requiring motors, refrigerants, or external fuel sources.\n\nJust as important were the narrow, winding lanes surrounding each house. Rather than exposing broad asphalt avenues to the midday sun, historic neighborhoods clustered buildings close together so tall walls cast continuous ribbons of shade across pedestrian walkways. Shops, tea rooms, and homes opened onto these sheltered alleys, turning passive cooling from a single-building trick into a cooperative district-wide strategy that lowered outdoor street temperatures for everyone.\n\nToday, urban planners and sustainable architects are revisiting these centuries-old principles with fresh urgency. As rising summer temperatures strain municipal power grids, combining thermal mass, carefully oriented shading, operable ventilation towers, and shaded courtyards allows modern schools, libraries, and housing blocks to cut mechanical cooling demand dramatically while restoring a quieter, more resilient connection to local climate patterns.',
    excerptText:
      'Long before electric air conditioning existed, architects across arid regions designed homes that cooperated with prevailing breezes rather than fighting extreme afternoon heat. Thick mud-brick, adobe, and limestone walls acted as thermal batteries, absorbing intense solar radiation slowly throughout the day. Because heat traveled gradually through the dense masonry, indoor rooms remained noticeably cooler during peak afternoon hours and only released stored warmth late at night, when desert temperatures dropped sharply under clear skies.\n\nAt the center of these traditional dwellings stood an open-air courtyard framed by deep arcades, carved wooden screens, and slender shade trees. The layout turned physics into daily comfort. During the night, dense cool air pooled inside the sheltered basin and cooled the surrounding tile floors and stone columns. When morning arrived, deep overhanging roofs shielded those surfaces from direct sunlight, slowing the buildup of heat and providing a tranquil space where families could gather without stepping into the glare of exposed streets.\n\nRising above the flat rooflines, tall architectural chimneys known as windcatchers harnessed faster-moving air currents well above dusty street level. Their angled shafts intercepted even modest breezes and channeled them downward into basement storerooms or ground-floor reception halls. On completely windless afternoons, the same shafts reversed their flow: warmer indoor air rose naturally and escaped out the top, pulling slightly cooler air from the shaded courtyard through open doorways below.\n\nWater and vegetation amplified this natural circulation. As incoming air passed over shallow stone basins, narrow fountains, and damp planted beds of jasmine or citrus trees, evaporation absorbed thermal energy and lowered the ambient temperature by several degrees. In dry climates, that modest boost in humidity transformed harsh, parched air into a balanced microclimate without requiring motors, refrigerants, or external fuel sources.\n\nJust as important were the narrow, winding lanes surrounding each house. Rather than exposing broad asphalt avenues to the midday sun, historic neighborhoods clustered buildings close together so tall walls cast continuous ribbons of shade across pedestrian walkways. Shops, tea rooms, and homes opened onto these sheltered alleys, turning passive cooling from a single-building trick into a cooperative district-wide strategy that lowered outdoor street temperatures for everyone.\n\nToday, urban planners and sustainable architects are revisiting these centuries-old principles with fresh urgency. As rising summer temperatures strain municipal power grids, combining thermal mass, carefully oriented shading, operable ventilation towers, and shaded courtyards allows modern schools, libraries, and housing blocks to cut mechanical cooling demand dramatically while restoring a quieter, more resilient connection to local climate patterns.',
    topicMatch: 'Architecture & Sustainability',
  },
  {
    id: 'cur_c1_linguistics',
    title: 'Prosody and Pragmatic Meaning in Spoken English',
    author: 'TESOL Studio Originals',
    cefrLevel: 'C1',
    mode: 'intensive',
    durationMinutes: 4,
    audioUrl: '',
    sourceLabel: 'Studio Original · C1 Intensive',
    sourceType: 'custom',
    description:
      'In spontaneous conversation, listeners seldom decode utterances solely through lexical semantics; instead, they rely heavily on prosodic cues such as pitch movement, rhythm, and tonic prominence. A single declarative sentence can signal genuine enthusiasm, hedged reluctance, or ironic skepticism depending entirely on where the speaker places nuclear stress and whether the final boundary tone rises or falls.',
    excerptText:
      'In spontaneous conversation, listeners seldom decode utterances solely through lexical semantics; instead, they rely heavily on prosodic cues such as pitch movement, rhythm, and tonic prominence. A single declarative sentence can signal genuine enthusiasm, hedged reluctance, or ironic skepticism depending entirely on where the speaker places nuclear stress and whether the final boundary tone rises or falls.',
    topicMatch: 'Applied Linguistics & Communication',
  },
  {
    id: 'cur_c1_ocean',
    title: 'Mapping Deep-Sea Hydrothermal Ecosystems',
    author: 'TESOL Studio Originals',
    cefrLevel: 'C1',
    mode: 'extensive',
    durationMinutes: 6,
    audioUrl: '',
    sourceLabel: 'Studio Original · C1 Extensive',
    sourceType: 'custom',
    description:
      'Until the late twentieth century, oceanographers widely assumed that every complex marine food web ultimately depended on sunlight penetrating the upper photic zone through photosynthesis. Beneath roughly two hundred meters, where light attenuates into perpetual darkness and temperatures hover near freezing, the deep seafloor was conceptualized largely as a biological desert. Researchers expected only sparse scavengers to persist there, subsisting on the faint, irregular rain of organic detritus drifting downward from surface plankton blooms.\n\nThat scientific consensus was dramatically overturned in 1977 during an expedition along the Galápagos Rift. Geologists aboard the deep-diving submersible Alvin were searching for submarine hot springs created by diverging tectonic plates more than two kilometers below sea level. When the vessel’s floodlights illuminated the basalt ridge, the crew encountered not barren volcanic rock, but shimmering plumes of superheated water surrounded by dense, flourishing colonies of giant tubeworms, eyeless shrimp, translucent crabs, and oversized white clams thriving in total darkness.\n\nSubsequent laboratory analyses revealed an entirely different biochemical foundation for life. As cold seawater percolates through deep fissures in the oceanic crust, geothermal heat warms it dramatically while leaching hydrogen sulfide, methane, and dissolved transition metals from surrounding rock. When this mineral-rich fluid erupts into frigid bottom water, specialized chemosynthetic bacteria oxidize hydrogen sulfide to release chemical energy and fix inorganic carbon—serving as primary producers without requiring a single photon of solar radiation.\n\nEqually remarkable are the intricate symbiotic partnerships that sustain larger vent fauna under extreme pressure and fluctuating toxicity. Giant Riftia tubeworms lack mouths, eyes, and digestive tracts altogether; instead, bright red hemoglobin plumes absorb dissolved oxygen and sulfide from the shifting currents and transport them to millions of internal bacteria housed inside a specialized organ. In exchange, the microbes synthesize sugars and amino acids that nourish the host worm, demonstrating a level of evolutionary specialization unmatched in sunlit coastal habitats.\n\nParadoxically, these thriving habitats are also profoundly ephemeral. Because tectonic spreading centers continually shift, individual volcanic vents can fall dormant within a few decades, cutting off the chemical plumes that keep local colonies alive. Ecologists therefore study how drifting larvae disperse along deep ocean currents to colonize newly formed fissures tens or even hundreds of kilometers away before their home ecosystem cools.\n\nToday, autonomous underwater vehicles equipped with high-resolution sonar and chemical sensors allow researchers to map previously uncharted vent fields across the Pacific, Atlantic, and Indian oceans. Because these isolated oasis-like ecosystems host species found nowhere else on Earth—and may closely resemble environments on ice-covered moons such as Europa or Enceladus—understanding their resilience has become central both to deep-sea conservation policy and to the broader search for life beyond our planet.',
    excerptText:
      'Until the late twentieth century, oceanographers widely assumed that every complex marine food web ultimately depended on sunlight penetrating the upper photic zone through photosynthesis. Beneath roughly two hundred meters, where light attenuates into perpetual darkness and temperatures hover near freezing, the deep seafloor was conceptualized largely as a biological desert. Researchers expected only sparse scavengers to persist there, subsisting on the faint, irregular rain of organic detritus drifting downward from surface plankton blooms.\n\nThat scientific consensus was dramatically overturned in 1977 during an expedition along the Galápagos Rift. Geologists aboard the deep-diving submersible Alvin were searching for submarine hot springs created by diverging tectonic plates more than two kilometers below sea level. When the vessel’s floodlights illuminated the basalt ridge, the crew encountered not barren volcanic rock, but shimmering plumes of superheated water surrounded by dense, flourishing colonies of giant tubeworms, eyeless shrimp, translucent crabs, and oversized white clams thriving in total darkness.\n\nSubsequent laboratory analyses revealed an entirely different biochemical foundation for life. As cold seawater percolates through deep fissures in the oceanic crust, geothermal heat warms it dramatically while leaching hydrogen sulfide, methane, and dissolved transition metals from surrounding rock. When this mineral-rich fluid erupts into frigid bottom water, specialized chemosynthetic bacteria oxidize hydrogen sulfide to release chemical energy and fix inorganic carbon—serving as primary producers without requiring a single photon of solar radiation.\n\nEqually remarkable are the intricate symbiotic partnerships that sustain larger vent fauna under extreme pressure and fluctuating toxicity. Giant Riftia tubeworms lack mouths, eyes, and digestive tracts altogether; instead, bright red hemoglobin plumes absorb dissolved oxygen and sulfide from the shifting currents and transport them to millions of internal bacteria housed inside a specialized organ. In exchange, the microbes synthesize sugars and amino acids that nourish the host worm, demonstrating a level of evolutionary specialization unmatched in sunlit coastal habitats.\n\nParadoxically, these thriving habitats are also profoundly ephemeral. Because tectonic spreading centers continually shift, individual volcanic vents can fall dormant within a few decades, cutting off the chemical plumes that keep local colonies alive. Ecologists therefore study how drifting larvae disperse along deep ocean currents to colonize newly formed fissures tens or even hundreds of kilometers away before their home ecosystem cools.\n\nToday, autonomous underwater vehicles equipped with high-resolution sonar and chemical sensors allow researchers to map previously uncharted vent fields across the Pacific, Atlantic, and Indian oceans. Because these isolated oasis-like ecosystems host species found nowhere else on Earth—and may closely resemble environments on ice-covered moons such as Europa or Enceladus—understanding their resilience has become central both to deep-sea conservation policy and to the broader search for life beyond our planet.',
    topicMatch: 'Marine Biology & Earth Science',
  },
  {
    id: 'cur_c2_ethics',
    title: 'Epistemic Humility in Algorithmic Decision Systems',
    author: 'TESOL Studio Originals',
    cefrLevel: 'C2',
    mode: 'intensive',
    durationMinutes: 5,
    audioUrl: '',
    sourceLabel: 'Studio Original · C2 Intensive',
    sourceType: 'custom',
    description:
      'When statistical models are deployed in high-stakes institutional settings, the primary hazard is rarely overt computational failure; rather, it is the subtle conflation of probabilistic correlation with causal certainty. Designing systems with genuine epistemic humility requires surfacing distributional uncertainty transparently so human practitioners recognize precisely where historical training data ceases to be representative.',
    excerptText:
      'When statistical models are deployed in high-stakes institutional settings, the primary hazard is rarely overt computational failure; rather, it is the subtle conflation of probabilistic correlation with causal certainty. Designing systems with genuine epistemic humility requires surfacing distributional uncertainty transparently so human practitioners recognize precisely where historical training data ceases to be representative.',
    topicMatch: 'Philosophy of Technology & AI',
  },
  {
    id: 'cur_c2_literature',
    title: 'Memory, Unreliable Narration, and Narrative Time',
    author: 'TESOL Studio Originals',
    cefrLevel: 'C2',
    mode: 'extensive',
    durationMinutes: 6,
    audioUrl: '',
    sourceLabel: 'Studio Original · C2 Extensive',
    sourceType: 'custom',
    description:
      'Retrospective first-person narratives derive much of their aesthetic tension from the subtle dissonance between the experiencing self immersed in immediate events and the narrating self reconstructing those episodes years later. Unlike omniscient third-person chronicles that treat the past as a fixed, transparent archive, memory-driven fiction foregrounds the editorial impulses of recollection. Every act of remembering is simultaneously an act of curation, shaped as much by present anxieties as by whatever occurred in the moment being recalled.\n\nBy weaving quiet contradictions, defensive self-justifications, and shifting emotional emphases into an otherwise articulate voice, modern novelists invite readers to look beyond what is explicitly stated. A narrator may insist on their own composure while dwelling obsessively on a trivial remark, or summarize a decisive betrayal in a single brisk clause before lingering over an irrelevant afternoon. Every omission thus becomes a structural clue, revealing how grief, pride, nostalgia, or regret silently reorganizes the chronology of lived experience.\n\nLinguistically, this instability often manifests through subtle shifts in tense, modality, and lexical precision. Phrases such as “perhaps I mistook,” “I prefer to believe,” or sudden transitions into the habitual imperfect signal that the speaker is testing a comforting interpretation rather than transmitting uncontested fact. Even reliable-sounding details—exact dates, weather patterns, or overheard fragments—can function as rhetorical scaffolding, steadying a story whose emotional center remains deliberately fractured.\n\nConsequently, attentive reading—and attentive listening—requires tracking two parallel timelines simultaneously: the external sequence of historical incidents and the internal psychological present in which the speaker struggles to make peace with them. Meaning rarely resides exclusively in either strand; instead, it emerges inside the friction between them, where hindsight softens embarrassment or exposes self-deception that the younger protagonist could never have recognized.\n\nAudiences encountering such testimony in spoken form face an added layer of interpretive demand. Vocal cadence, sudden pauses before naming an estranged friend, or an overly brisk deflection when asked about motives convey irony that print can only approximate. Discerning listeners must therefore weigh semantic content against prosodic delivery, sensing when a polished anecdote serves to conceal discomfort rather than illuminate motive.\n\nRather than diminishing a text’s authority, unreliable narration ultimately deepens its ethical resonance. By confronting us with voices that edit, evade, and revise their own histories, such works mirror the fragile processes through which real people assemble coherence out of disparate memories. In inviting skepticism without demanding cynicism, they cultivate a more discerning form of empathy—one attentive not only to what speakers manage to articulate, but to the silences and hesitations framing every confession.',
    excerptText:
      'Retrospective first-person narratives derive much of their aesthetic tension from the subtle dissonance between the experiencing self immersed in immediate events and the narrating self reconstructing those episodes years later. Unlike omniscient third-person chronicles that treat the past as a fixed, transparent archive, memory-driven fiction foregrounds the editorial impulses of recollection. Every act of remembering is simultaneously an act of curation, shaped as much by present anxieties as by whatever occurred in the moment being recalled.\n\nBy weaving quiet contradictions, defensive self-justifications, and shifting emotional emphases into an otherwise articulate voice, modern novelists invite readers to look beyond what is explicitly stated. A narrator may insist on their own composure while dwelling obsessively on a trivial remark, or summarize a decisive betrayal in a single brisk clause before lingering over an irrelevant afternoon. Every omission thus becomes a structural clue, revealing how grief, pride, nostalgia, or regret silently reorganizes the chronology of lived experience.\n\nLinguistically, this instability often manifests through subtle shifts in tense, modality, and lexical precision. Phrases such as “perhaps I mistook,” “I prefer to believe,” or sudden transitions into the habitual imperfect signal that the speaker is testing a comforting interpretation rather than transmitting uncontested fact. Even reliable-sounding details—exact dates, weather patterns, or overheard fragments—can function as rhetorical scaffolding, steadying a story whose emotional center remains deliberately fractured.\n\nConsequently, attentive reading—and attentive listening—requires tracking two parallel timelines simultaneously: the external sequence of historical incidents and the internal psychological present in which the speaker struggles to make peace with them. Meaning rarely resides exclusively in either strand; instead, it emerges inside the friction between them, where hindsight softens embarrassment or exposes self-deception that the younger protagonist could never have recognized.\n\nAudiences encountering such testimony in spoken form face an added layer of interpretive demand. Vocal cadence, sudden pauses before naming an estranged friend, or an overly brisk deflection when asked about motives convey irony that print can only approximate. Discerning listeners must therefore weigh semantic content against prosodic delivery, sensing when a polished anecdote serves to conceal discomfort rather than illuminate motive.\n\nRather than diminishing a text’s authority, unreliable narration ultimately deepens its ethical resonance. By confronting us with voices that edit, evade, and revise their own histories, such works mirror the fragile processes through which real people assemble coherence out of disparate memories. In inviting skepticism without demanding cynicism, they cultivate a more discerning form of empathy—one attentive not only to what speakers manage to articulate, but to the silences and hesitations framing every confession.',
    topicMatch: 'Literary Criticism & Humanities',
  },
];

function getYouTubeIdFromOption(option: { videoId?: string; audioUrl?: string }): string | null {
  if (option.videoId && option.videoId.trim()) return option.videoId.trim();
  const parsed = option.audioUrl ? parseCustomVideoLink(option.audioUrl) : null;
  return parsed?.kind === 'youtube' ? parsed.videoId : null;
}

function getTedEmbedUrlFromOption(option: { embedUrl?: string; audioUrl?: string }): string | null {
  if (
    option.embedUrl &&
    /^https:\/\/embed\.ted\.com\/talks\/[^/?#]+/i.test(option.embedUrl.trim())
  ) {
    return option.embedUrl.trim();
  }
  const parsed = option.audioUrl ? parseCustomVideoLink(option.audioUrl) : null;
  return parsed?.kind === 'ted_talk' ? parsed.embedUrl : null;
}

type SourceFilterTab = 'all' | 'ted' | 'animated' | 'originals' | 'nasa' | 'voa' | 'archive';

export function TeacherCoDesign({
  teacherId,
  teacherName,
  students,
  learnerProfiles = {},
  onPublishAssignment,
  onCancel,
}: TeacherCoDesignProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [agentSteeringRuns, setAgentSteeringRuns] = useState<number>(0);
  const [editsBeforePublish, setEditsBeforePublish] = useState<number>(0);

  const [sourceTab, setSourceTab] = useState<SourceFilterTab>('all');
  const [cefrLevel, setCefrLevel] = useState<CefrLevel>('B1');
  const [mode, setMode] = useState<ListeningMode>('intensive');
  const [topicQuery, setTopicQuery] = useState<string>('');
  const [narratorVoice, setNarratorVoice] = useState<NarratorVoiceName>('Aoede');
  const [archivePage, setArchivePage] = useState<number>(1);
  const [archiveItems, setArchiveItems] = useState<AudiobookOption[]>([]);
  const [totalArchiveCount, setTotalArchiveCount] = useState<number>(75000);
  const [loadingArchive, setLoadingArchive] = useState<boolean>(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [nasaItems, setNasaItems] = useState<AudiobookOption[]>([]);
  const [loadingNasa, setLoadingNasa] = useState<boolean>(false);
  const [nasaError, setNasaError] = useState<string | null>(null);
  const [nasaRefreshTick, setNasaLoadedTick] = useState<number>(0);
  const [voaCustomOptions, setVoaCustomOptions] = useState<AudiobookOption[]>([]);
  const [showVoaForm, setShowVoaForm] = useState<boolean>(false);
  const [voaFormTitle, setVoaFormTitle] = useState<string>('');
  const [voaFormUrl, setVoaFormUrl] = useState<string>('');
  const [voaFormScript, setVoaFormScript] = useState<string>('');
  const [voaFormError, setVoaFormError] = useState<string | null>(null);
  const [selectingPassageId, setSelectingPassageId] = useState<string | null>(null);
  const [sourceQualityError, setSourceQualityError] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<{
    message: string;
    stage: 'curate' | 'select' | 'adapt' | 'pre' | 'post' | 'post-ticks' | 'rerun';
    item?: AudiobookOption;
    retryMessage?: string;
  } | null>(null);

  const [curatedOverrides, setCuratedOverrides] = useState<
    Record<string, { excerptText: string; cefrLevel: CefrLevel; mode: ListeningMode }>
  >({});
  const [curatingCardId, setCuratingCardId] = useState<string | null>(null);

  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUtterRef = useRef<SpeechSynthesisUtterance | null>(null);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewReqIdRef = useRef<number>(0);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);

  const { setAgentStatus } = useAgentStatus();
  const [showCustomForm, setShowCustomForm] = useState<boolean>(false);
  const [customTitle, setCustomTitle] = useState<string>('');
  const [customTopic, setCustomTopic] = useState<string>('');
  const [customYoutubeUrl, setCustomYoutubeUrl] = useState<string>('');
  const [customStartInput, setCustomStartInput] = useState<string>('');
  const [customEndInput, setCustomEndInput] = useState<string>('');
  const [customScript, setCustomScript] = useState<string>('');
  const [customInlineError, setCustomInlineError] = useState<string | null>(null);
  const [autoDraftingYt, setAutoDraftingYt] = useState<boolean>(false);
  const [customCompanionProvenance, setCustomCompanionProvenance] = useState<string | null>(null);
  const [chaptersBook, setChaptersBook] = useState<AudiobookOption | null>(null);

  const [selectedPassage, setSelectedPassage] = useState<AudiobookOption | null>(null);
  const livePassageTextRef = useRef<string>('');
  useEffect(() => {
    livePassageTextRef.current = selectedPassage?.excerptText ?? '';
  }, [selectedPassage?.id, selectedPassage?.excerptText]);
  const [adaptingScript, setAdaptingScript] = useState<boolean>(false);
  const [agentTrace, setAgentTrace] = useState<AgentTraceStep[]>([]);
  const [whileListeningChecks, setWhileListeningChecks] = useState<string[]>([]);
  const [agentSteering, setAgentSteering] = useState<string>('');
  const [rerunningAgents, setRerunningAgents] = useState<boolean>(false);
  const [transcriptPolicy, setTranscriptPolicy] = useState<TranscriptPolicy>('realtime');

  const [selectedPreOptions, setSelectedPreOptions] = useState<PreListeningOptionId[]>([
    'vocab',
    'prediction',
  ]);
  const [preListening, setPreListening] = useState<PreListeningPlan>({
    enabled: true,
    strategy: 'Schema Activation',
    title: 'Pre-Listening Warm-Up',
    prompt: 'Review the key vocabulary cues and predict what the speaker will discuss.',
    keyVocabulary: [],
  });
  const [preChatTurns, setPreChatTurns] = useState<AgentChatTurn[]>([]);
  const [preChatInput, setPreChatInput] = useState<string>('');
  const [preCoDesigning, setPreCoDesigning] = useState<boolean>(false);

  const [selectedActivityTypes, setSelectedActivityTypes] = useState<ActivityType[]>([
    'comprehension',
    'cloze',
    'gist',
  ]);
  const [activities, setActivities] = useState<ActivityBlock[]>([]);
  const [postChatTurns, setPostChatTurns] = useState<AgentChatTurn[]>([]);
  const [postChatInput, setPostChatInput] = useState<string>('');
  const [postCoDesigning, setPostCoDesigning] = useState<boolean>(false);
  const preChatScrollRef = useRef<HTMLDivElement | null>(null);
  const postChatScrollRef = useRef<HTMLDivElement | null>(null);

  const [assignedScope, setAssignedScope] = useState<'all' | 'individual'>('all');
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [publishing, setPublishing] = useState<boolean>(false);
  const [publishedBanner, setPublishedBanner] = useState<string | null>(null);

  const rosterStudents = useMemo(
    () => getEnrolledStudents(students),
    [students]
  );

  useEffect(() => {
    return () => stopPreviewAudio();
  }, []);

  // Re-fetch active Public Archive page automatically when Intensive / Extensive changes
  useEffect(() => {
    if (sourceTab === 'archive') {
      handleSelectArchivePage(archivePage, mode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // Mirror Step 3 assignment state on Labby's live torso monitor
  useEffect(() => {
    if (step === 3) {
      setAgentStatus('Memory', 'Ready to assign', 'memory');
    }
  }, [step, setAgentStatus]);

  // NASA Science (Live): seed queries by default, or use the search box query.
  useEffect(() => {
    if (sourceTab !== 'nasa') return;
    let cancelled = false;
    const run = async () => {
      setLoadingNasa(true);
      setNasaError(null);
      try {
        setAgentStatus('NASA Archive', 'Fetching & classifying clip lengths…', 'working');
        const items = await fetchNasaCatalog(topicQuery, 8);
        if (cancelled) return;
        setNasaItems(items);
        if (items.length === 0) {
          setNasaError('No NASA videos with a playable MP4 were found for this search.');
          setAgentStatus('Studio Guide', 'Standby · Ready to help', 'idle');
        } else {
          void resolveNasaVideoDurations(items).then((probed) => {
            if (!cancelled) {
              setNasaItems(probed);
              setAgentStatus('Corpus Agent', `Classified ${probed.length} NASA videos by duration`, 'ready');
            }
          });
        }
      } catch (err) {
        if (cancelled) return;
        setNasaError(
          err instanceof Error ? err.message : 'Could not reach the NASA Image and Video Library.'
        );
        setAgentStatus('Studio Guide', 'Standby · Ready to help', 'idle');
      } finally {
        if (!cancelled) setLoadingNasa(false);
      }
    };
    const timer = setTimeout(run, topicQuery.trim() ? 450 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sourceTab, topicQuery, nasaRefreshTick]);

  // Auto-scroll Pre-Listening & Post-Listening chat panes to latest message
  useEffect(() => {
    const el = preChatScrollRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [preChatTurns, preCoDesigning]);

  useEffect(() => {
    const el = postChatScrollRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [postChatTurns, postCoDesigning]);

  function stopPreviewAudio() {
    previewReqIdRef.current += 1;
    if (previewTimerRef.current) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    if (previewAudioRef.current) {
      const audio = previewAudioRef.current;
      audio.onloadstart = null;
      audio.onwaiting = null;
      audio.onplaying = null;
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    previewUtterRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPreviewLoadingId(null);
    setPreviewingId(null);
  }

  useEffect(() => {
    return () => {
      previewReqIdRef.current += 1;
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  async function handleCurateCardToLevel(item: AudiobookOption) {
    stopPreviewAudio();
    setSourceQualityError(null);
    const initialWords = item.excerptText.trim().split(/\s+/).filter(Boolean).length;
    const localFallback =
      mode === 'extensive'
        ? getExtensivePublicDomainExcerpt(item)
        : getVerifiedClassicExcerpt(item);
    if (
      item.sourceType !== 'ted' &&
      initialWords === 0 &&
      !item.textUrl &&
      !localFallback
    ) {
      setArchiveError('No readable narrative excerpt is available for this title.');
      return;
    }
    setCuratingCardId(item.id);
    setAgentStatus('Corpus Agent', `Curating to ${cefrLevel}…`, 'working');
    setCuratedOverrides((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    try {
      let originalText = isArchiveOption(item)
        ? getVerifiedCuratedExcerpt(item, mode)
        : sanitizeSourceText(item.excerptText);
      let extractionTraceNote =
        isArchiveOption(item) && !item.textUrl && originalText
          ? 'No matching live Gutenberg text was available; a verified classic narrative excerpt is shown.'
          : '';

      if (isArchiveOption(item) && item.textUrl) {
        const fetched = await fetchGutenbergExcerptWithTrace(
          item.textUrl,
          cefrLevel,
          mode,
          item.title
        );
        const cleanedFetched = sanitizeSourceText(fetched.excerpt);
        extractionTraceNote = fetched.traceNote ?? '';
        const curatedFallback = getVerifiedCuratedExcerpt(item, mode);
        if (cleanedFetched.length >= 80 && findUncleanSourceIssues(cleanedFetched).length === 0) {
          originalText = cleanedFetched;
        } else if (curatedFallback) {
          originalText = curatedFallback;
          extractionTraceNote ||=
            'The live archive excerpt failed validation; a verified classic narrative excerpt was substituted.';
        } else {
          throw new Error(
            'No verified clean excerpt was available after retrying alternate Gutenberg slices.'
          );
        }
      }

      const pipeline = await runAgenticPedagogyPipeline({
        passageId: item.id,
        text: originalText,
        title: item.title,
        author: item.author,
        cefrLevel,
        mode,
        onStageChange: (agent, state, tone) => setAgentStatus(agent, state, tone),
      });
      if (pipeline.usedFallback) {
        setFallbackNotice({
          message:
            pipeline.fallbackReason ||
            'AI service was unavailable; showing local fallback adaptation.',
          stage: 'curate',
          item,
        });
      } else {
        setFallbackNotice(null);
      }
      const curatedText = sanitizeSourceText(pipeline.calibratedText);
      if (
        pipeline.calibratedText.trim().length < 80 ||
        findUncleanSourceIssues(pipeline.calibratedText).length > 0 ||
        curatedText.length < 80 ||
        findUncleanSourceIssues(curatedText).length > 0
      ) {
        throw new Error('The curated passage failed source-quality validation.');
      }
      if (extractionTraceNote) pipeline.trace[0].issues.push(extractionTraceNote);
      setAgentTrace(pipeline.trace);
      setWhileListeningChecks(pipeline.whileListeningChecks);
      setCuratedOverrides((prev) => ({
        ...prev,
        [item.id]: { excerptText: curatedText, cefrLevel, mode },
      }));
      setAgentStatus('Corpus Agent', `Ready · Curated to ${cefrLevel}`, 'ready');
    } catch (error) {
      setArchiveError(error instanceof Error ? error.message : 'Source curation was blocked.');
      setAgentStatus('Studio Guide', 'Standby · Ready', 'idle');
    } finally {
      setCuratingCardId(null);
    }
  }

  async function handleToggleCardPreview(item: AudiobookOption) {
    if (previewingId === item.id || previewLoadingId === item.id) {
      stopPreviewAudio();
      return;
    }
    stopPreviewAudio();
    const reqId = previewReqIdRef.current;

    const override = curatedOverrides[item.id];
    const isCuratedForCurrentLevel = hasCleanCuratedOverride(override, cefrLevel, mode);
    const parsedTedUrl = item.audioUrl ? parseCustomVideoLink(item.audioUrl) : null;
    if (item.sourceType === 'ted' && (Boolean(item.videoId) || Boolean(parsedTedUrl))) {
      setPreviewingId(item.id);
      return;
    }
    setPreviewLoadingId(item.id);
    const activeText = isCuratedForCurrentLevel ? override.excerptText : item.excerptText;

    const tryAudio = (url: string): Promise<boolean> =>
      new Promise((resolve) => {
        if (previewReqIdRef.current !== reqId) {
          resolve(false);
          return;
        }
        const audio = previewAudioRef.current ?? new Audio();
        previewAudioRef.current = audio;
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          resolve(ok);
        };
        audio.onloadstart = () => {
          if (previewReqIdRef.current === reqId) setPreviewLoadingId(item.id);
        };
        audio.onwaiting = () => {
          if (previewReqIdRef.current === reqId) setPreviewLoadingId(item.id);
        };
        audio.onplaying = () => {
          if (previewReqIdRef.current !== reqId) {
            audio.pause();
            finish(false);
            return;
          }
          setPreviewLoadingId(null);
          setPreviewingId(item.id);
          finish(true);
        };
        audio.onended = () => {
          if (previewReqIdRef.current === reqId) {
            setPreviewLoadingId(null);
            setPreviewingId(null);
          }
        };
        audio.onerror = () => {
          if (previewReqIdRef.current === reqId) {
            audio.removeAttribute('src');
          }
          finish(false);
        };
        audio.src = url;
        audio
          .play()
          .then(() => {
            if (previewReqIdRef.current === reqId) {
              setPreviewLoadingId(null);
              setPreviewingId(item.id);
            }
            finish(true);
          })
          .catch(() => finish(false));
      });

    if (
      item.sourceType !== 'animated' &&
      item.sourceType !== 'nasa' &&
      item.sourceType !== 'voa' &&
      !isCuratedForCurrentLevel &&
      item.audioUrl &&
      item.audioUrl.startsWith('http') &&
      !item.audioUrl.includes('youtube.com') &&
      !item.audioUrl.includes('youtu.be') &&
      !item.audioUrl.includes('ted.com')
    ) {
      const ok = await tryAudio(item.audioUrl);
      if (ok || previewReqIdRef.current !== reqId) return;
    }

    const neuralUrl = await getOrCreateNeuralAudioUrl(activeText, narratorVoice, cefrLevel);
    if (previewReqIdRef.current !== reqId) return;
    if (neuralUrl) {
      const ok = await tryAudio(neuralUrl);
      if (ok || previewReqIdRef.current !== reqId) return;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const synth = window.speechSynthesis;
      // Short yield after cancel() prevents Chrome from firing immediate "canceled" errors
      previewTimerRef.current = setTimeout(() => {
        if (previewReqIdRef.current !== reqId) return;
        const utter = new SpeechSynthesisUtterance(activeText);
        previewUtterRef.current = utter;
        utter.lang = 'en-US';
        utter.rate = cefrLevel === 'A1' || cefrLevel === 'A2' ? 0.88 : 0.96;
        utter.onstart = () => {
          if (previewReqIdRef.current === reqId) {
            setPreviewLoadingId(null);
            setPreviewingId(item.id);
          }
        };
        utter.onend = () => {
          if (previewReqIdRef.current === reqId) {
            previewUtterRef.current = null;
            setPreviewLoadingId(null);
            setPreviewingId(null);
          }
        };
        utter.onerror = () => {
          if (previewReqIdRef.current === reqId) {
            previewUtterRef.current = null;
            setPreviewLoadingId(null);
            setPreviewingId(null);
          }
        };
        try {
          synth.resume();
          synth.speak(utter);
          // Safety transition if browser starts speaking without emitting onstart promptly
          previewTimerRef.current = setTimeout(() => {
            if (previewReqIdRef.current === reqId) {
              if (synth.speaking || synth.pending) {
                setPreviewLoadingId(null);
                setPreviewingId(item.id);
              } else {
                setPreviewLoadingId(null);
                setPreviewingId(null);
              }
            }
          }, 1200);
        } catch {
          if (previewReqIdRef.current === reqId) {
            previewUtterRef.current = null;
            setPreviewLoadingId(null);
            setPreviewingId(null);
          }
        }
      }, 80);
    } else if (previewReqIdRef.current === reqId) {
      setPreviewLoadingId(null);
      setPreviewingId(null);
    }
  }

  const voaOptions = useMemo(
    () => [...VOA_LESSON_OPTIONS, ...voaCustomOptions],
    [voaCustomOptions]
  );

  const displayedPassages = useMemo(() => {
    const q = topicQuery.trim().toLowerCase();
    const matchesSearch = (p: AudiobookOption) =>
      !q ||
      p.title.toLowerCase().includes(q) ||
      p.author.toLowerCase().includes(q) ||
      p.topicMatch.toLowerCase().includes(q) ||
      p.excerptText.toLowerCase().includes(q);

    const matchesMode = (p: AudiobookOption) => getEffectiveListeningMode(p) === mode;

    const applyCardState = (p: AudiobookOption): AudiobookOption => {
      const override = curatedOverrides[p.id];
      const isCurrentOverride = hasCleanCuratedOverride(override, cefrLevel, mode);
      const effectiveMode = getEffectiveListeningMode(p);
      return {
        ...p,
        mode: effectiveMode,
        cefrLevel: isCurrentOverride ? override.cefrLevel : p.cefrLevel,
        excerptText: isCurrentOverride ? override.excerptText : p.excerptText,
      };
    };

    if (sourceTab === 'ted') {
      const tedModeFiltered = CURATED_TED_TALKS.filter(
        (p) => matchesMode(p) && matchesSearch(p)
      );
      const list =
        tedModeFiltered.length > 0
          ? tedModeFiltered
          : CURATED_TED_TALKS.filter(matchesMode);
      return list.map(applyCardState);
    }

    if (sourceTab === 'animated') {
      const byMode = ANIMATED_STORY_OPTIONS.filter(matchesMode);
      const filtered = byMode.filter(matchesSearch);
      return (filtered.length > 0 ? filtered : byMode).map(applyCardState);
    }

    if (sourceTab === 'originals') {
      const origModeFiltered = STUDIO_CURATED_PASSAGES.filter(
        (p) => matchesMode(p) && matchesSearch(p)
      );
      const list =
        origModeFiltered.length > 0
          ? origModeFiltered
          : STUDIO_CURATED_PASSAGES.filter(matchesMode);
      return list.map(applyCardState);
    }

    if (sourceTab === 'nasa') {
      const byMode = nasaItems.filter(matchesMode);
      const filtered = byMode.filter(matchesSearch);
      return (filtered.length > 0 ? filtered : byMode).map(applyCardState);
    }

    if (sourceTab === 'voa') {
      const byMode = voaOptions.filter(matchesMode);
      const filtered = byMode.filter(matchesSearch);
      return (filtered.length > 0 ? filtered : byMode).map(applyCardState);
    }

    if (sourceTab === 'archive') {
      return archiveItems.map(applyCardState);
    }

    const allCurated = [
      ...CURATED_TED_TALKS,
      ...STUDIO_CURATED_PASSAGES,
      ...ANIMATED_STORY_OPTIONS,
      ...nasaItems,
      ...voaOptions,
    ];
    const combinedCurated = allCurated.filter(
      (p) => matchesMode(p) && matchesSearch(p)
    );
    const base =
      combinedCurated.length > 0
        ? combinedCurated
        : allCurated.filter(matchesMode);
    const allArchiveItems =
      mode === 'extensive'
        ? archiveItems.filter((item) => !isAudioPreviewOnly(item))
        : archiveItems;
    const mappedArchive = allArchiveItems.map(applyCardState);
    return mappedArchive.length > 0
      ? [...base.map(applyCardState), ...mappedArchive]
      : base.map(applyCardState);
  }, [sourceTab, archiveItems, nasaItems, voaOptions, cefrLevel, mode, topicQuery, curatedOverrides]);

  async function handleAutoDraftYouTube(url: string) {
    if (!url.trim()) return;
    setAutoDraftingYt(true);
    setCustomInlineError(null);
    setAgentStatus('Corpus Agent', `Drafting ${cefrLevel} overview from YouTube metadata…`, 'working');
    try {
      const draft = await draftYouTubeCompanionText({
        url: url.trim(),
        cefrLevel,
        topic: customTopic.trim() || undefined,
      });
      if (!customTitle.trim() && draft.title) {
        setCustomTitle(draft.title);
      }
      if (!customTopic.trim() && draft.topic) {
        setCustomTopic(draft.topic);
      }
      setCustomScript(draft.companionText);
      setCustomCompanionProvenance(draft.provenanceLabel);
      setAgentStatus('Corpus Agent', `Drafted CEFR ${cefrLevel} companion overview`, 'ready');
    } catch (err) {
      setCustomInlineError(
        err instanceof Error ? err.message : 'Unable to auto-draft companion text.'
      );
      setAgentStatus('Studio Guide', 'Standby · Ready to help', 'idle');
    } finally {
      setAutoDraftingYt(false);
    }
  }

  function handleAddVoaLesson() {
    const title = voaFormTitle.trim();
    const url = voaFormUrl.trim();
    const script = sanitizeSourceText(voaFormScript);
    if (!title || !script) {
      setVoaFormError('Add a lesson title and a companion script.');
      return;
    }
    const issues = findUncleanSourceIssues(script);
    if (issues.length > 0) {
      setVoaFormError(issues[0]);
      return;
    }
    const parsed = url ? parseCustomVideoLink(url) : null;
    const isDirect = parsed?.kind === 'direct';
    const words = script.split(/\s+/).filter(Boolean).length;
    const option: AudiobookOption = {
      id: `voa_custom_${Date.now()}`,
      title,
      author: 'VOA Learning English · Teacher Added',
      cefrLevel,
      mode,
      durationMinutes: Math.max(1, Math.round(words / 130)),
      durationLabel: 'Custom VOA',
      audioUrl: isDirect ? parsed.videoUrl : url,
      videoUrl: isDirect ? parsed.videoUrl : undefined,
      embedUrl: isDirect ? parsed.videoUrl : undefined,
      embedType: isDirect ? parsed.embedType : undefined,
      sourcePageUrl: url || undefined,
      placeholderNote: isDirect
        ? undefined
        : 'No direct MP4 was added for this VOA page. Open it on VOA; the companion script still works with Read-Aloud Audio.',
      sourceLabel: 'VOA Learning English · Teacher Added',
      sourceType: 'voa',
      attribution: 'VOA Learning English (learningenglish.voanews.com)',
      description: script,
      excerptText: script,
      topicMatch: 'VOA Learning English · Custom Lesson',
    };
    setVoaCustomOptions((prev) => [...prev, option]);
    setVoaFormTitle('');
    setVoaFormUrl('');
    setVoaFormScript('');
    setVoaFormError(null);
    setShowVoaForm(false);
  }

  async function handleSelectArchivePage(
    targetPage: number,
    modeOverride: ListeningMode = mode
  ) {
    const clampedPage = Math.max(1, Math.min(30, targetPage));
    stopPreviewAudio();
    setArchivePage(clampedPage);
    setSourceTab('archive');
    setLoadingArchive(true);
    setArchiveError(null);
    setSourceQualityError(null);
    setAgentStatus('Corpus Agent', 'Loading Public Archive…', 'working');

    try {
      const res = await fetchPublicArchiveCatalog({
        page: clampedPage,
        topic: topicQuery,
        cefrLevel,
        mode: modeOverride,
      });
      setTotalArchiveCount(res.totalAvailable);
      setArchiveItems(res.items);
      setArchiveError(res.items.length === 0 ? (res.status ?? 'No matches found. Click Retry.') : null);
      setAgentStatus(
        'Studio Guide',
        res.items.length > 0 ? 'Standby · Ready' : 'Standby · Ready to help',
        res.items.length > 0 ? 'ready' : 'idle'
      );
    } catch (err) {
      setArchiveItems([]);
      setArchiveError(
        err instanceof Error ? err.message : 'Could not reach Public Archive catalog.'
      );
      setAgentStatus('Studio Guide', 'Standby · Ready', 'idle');
    } finally {
      setLoadingArchive(false);
    }
  }

  async function handleSelectPassage(option: AudiobookOption) {
    stopPreviewAudio();
    setArchiveError(null);
    setSourceQualityError(null);
    setSelectingPassageId(option.id);
    const defaultPostTypes: ActivityType[] =
      mode === 'extensive' ? ['gist', 'mainIdea', 'reflection'] : ['comprehension', 'cloze', 'gist'];
    try {
      const existingOverride = curatedOverrides[option.id];
      const overrideText =
        existingOverride?.cefrLevel === cefrLevel && existingOverride?.mode === mode
          ? existingOverride.excerptText.trim()
          : '';
      const validOverride =
        overrideText.length >= 80 && findUncleanSourceIssues(overrideText).length === 0;
      const verifiedArchiveExcerpt = isArchiveOption(option)
        ? getVerifiedCuratedExcerpt(option, mode)
        : sanitizeSourceText(option.excerptText);
      let activeExcerpt =
        validOverride ? overrideText : verifiedArchiveExcerpt;
      let extractionTraceNote =
        isArchiveOption(option) && !option.textUrl && verifiedArchiveExcerpt
          ? 'No matching live Gutenberg text was available; a verified classic narrative excerpt is shown.'
          : '';

      if (isArchiveOption(option) && option.textUrl && !validOverride) {
        const realExcerpt = await fetchGutenbergExcerptWithTrace(
          option.textUrl,
          cefrLevel,
          mode,
          option.title
        );
        const cleanedFetched = sanitizeSourceText(realExcerpt.excerpt);
        extractionTraceNote = realExcerpt.traceNote ?? '';
        const curatedFallback = getVerifiedCuratedExcerpt(option, mode);
        if (cleanedFetched.length >= 80 && findUncleanSourceIssues(cleanedFetched).length === 0) {
          activeExcerpt = cleanedFetched;
          setArchiveItems((items) =>
            items.map((item) =>
              item.id === option.id ? { ...item, excerptText: activeExcerpt } : item
            )
          );
        } else if (curatedFallback) {
          activeExcerpt = curatedFallback;
          extractionTraceNote ||=
            'The live archive excerpt failed validation; a verified classic narrative excerpt was substituted.';
        } else {
          throw new Error(
            'No verified clean excerpt was available after retrying alternate Gutenberg slices.'
          );
        }
      }

      const pipeline = await runAgenticPedagogyPipeline({
        passageId: option.id,
        text: activeExcerpt,
        title: option.title,
        author: option.author,
        cefrLevel,
        mode,
        topic: topicQuery || option.topicMatch,
        selectedActivityTypes: defaultPostTypes,
        onStageChange: (agent, state, tone) => setAgentStatus(agent, state, tone),
      });
      if (pipeline.usedFallback) {
        setFallbackNotice({
          message:
            pipeline.fallbackReason ||
            'AI service was unavailable; showing local fallback adaptation and tasks.',
          stage: 'select',
          item: option,
        });
      } else {
        setFallbackNotice(null);
      }
      if (extractionTraceNote) pipeline.trace[0].issues.push(extractionTraceNote);
      activeExcerpt = pipeline.calibratedText;
      setAgentTrace(pipeline.trace);
      setWhileListeningChecks(pipeline.whileListeningChecks);
      setCuratedOverrides((prev) => ({
        ...prev,
        [option.id]: { excerptText: activeExcerpt, cefrLevel, mode },
      }));

      const enrichedOption: AudiobookOption = {
        ...option,
        sourceType: option.sourceType,
        videoId: option.videoId,
        audioUrl: option.audioUrl,
        startSeconds: option.startSeconds,
        endSeconds: option.endSeconds,
        cefrLevel,
        mode,
        excerptText: activeExcerpt,
        illustrationUrl: resolveStoryIllustration(option),
      };

      setSelectedPassage(enrichedOption);
      const defaultPreOpts: PreListeningOptionId[] = ['vocab', 'prediction'];
      setSelectedPreOptions(defaultPreOpts);
      setSelectedActivityTypes(defaultPostTypes);
      setStep(2);

      setPreCoDesigning(true);
      setPostCoDesigning(true);
      const initial = pipeline;

      setPreListening({
        ...initial.lesson.preListening,
        enabled:
          initial.lesson.preListeningEnabled ??
          initial.lesson.preListening.enabled !== false,
      });
      setActivities(initial.lesson.activities);
      setSelectedPassage({ ...enrichedOption, excerptText: initial.calibratedText });
      const returnedTypes = Array.from(
        new Set(initial.lesson.activities.map((a) => a.type))
      );
      if (returnedTypes.length > 0) {
        setSelectedActivityTypes(returnedTypes);
      } else if (initial.lesson.recommendedActivityTypes?.length) {
        setSelectedActivityTypes(initial.lesson.recommendedActivityTypes);
      }

      const ts = new Date().toISOString();
      setPreChatTurns([
        {
          id: `pre_init_${Date.now()}`,
          role: 'agent',
          text: `Pre-listening warm-up drafted for "${enrichedOption.title}" (CEFR ${cefrLevel} · ${mode}). Tell me what scaffolds you want—your chat instructions automatically override and update the ticked options above.`,
          options: [
            'Pre-teach 4 key vocabulary items',
            'Focus on prediction & schema questions',
            'Skip pre-listening warm-up',
          ],
          timestamp: ts,
        },
      ]);
      setPostChatTurns([
        {
          id: `post_init_${Date.now()}`,
          role: 'agent',
          text: initial.lesson.agentReply,
          options: initial.lesson.quickOptions,
          timestamp: ts,
        },
      ]);
    } catch (error) {
      setArchiveError(error instanceof Error ? error.message : 'Source selection was blocked.');
    } finally {
      setSelectingPassageId(null);
      setPreCoDesigning(false);
      setPostCoDesigning(false);
    }
  }

  function handleUseCustomScript() {
    if (!customTitle.trim() || !customScript.trim()) return;
    setCustomInlineError(null);

    const parsedVideo = parseCustomVideoLink(customYoutubeUrl);
    const isVideo = Boolean(parsedVideo);

    const parsedStart = parseClipTimeInput(customStartInput);
    const parsedEnd = parseClipTimeInput(customEndInput);
    if (isVideo) {
      if (parsedStart === null) {
        setCustomInlineError('Clip Start must be blank, seconds (e.g. 90), or mm:ss (e.g. 1:30).');
        return;
      }
      if (parsedEnd === null) {
        setCustomInlineError('Clip End must be blank, seconds (e.g. 240), or mm:ss (e.g. 4:00).');
        return;
      }
      if (
        typeof parsedEnd === 'number' &&
        typeof parsedStart === 'number' &&
        parsedEnd <= parsedStart
      ) {
        setCustomInlineError('Clip End must be greater than Clip Start.');
        return;
      }
    }

    const cleanedScript = sanitizeSourceText(customScript);
    const scriptIssues = findUncleanSourceIssues(cleanedScript);
    if (scriptIssues.length > 0) {
      setCustomInlineError(scriptIssues[0]);
      return;
    }

    const effectiveStart =
      typeof parsedStart === 'number' ? Math.max(0, parsedStart) : undefined;
    const effectiveEnd =
      typeof parsedEnd === 'number' &&
      parsedEnd > (effectiveStart ?? 0)
        ? parsedEnd
        : undefined;

    const id = isVideo ? `custom_video_${Date.now()}` : `custom_${Date.now()}`;

    let audioUrl = '';
    let embedType: AudiobookOption['embedType'];
    let embedUrl: string | undefined;
    let videoUrl: string | undefined;
    let sourcePageUrl: string | undefined;
    let attribution: string | undefined;
    let providerSuffix = '';
    let sourceType: AudiobookOption['sourceType'] = 'custom';

    if (parsedVideo) {
      switch (parsedVideo.kind) {
        case 'youtube':
          audioUrl = parsedVideo.normalizedUrl;
          providerSuffix = 'YouTube';
          attribution = 'Embedded YouTube Video';
          sourceType = 'ted';
          break;
        case 'ted_talk':
          audioUrl = parsedVideo.tedUrl;
          embedUrl = parsedVideo.embedUrl;
          sourcePageUrl = parsedVideo.tedUrl;
          providerSuffix = 'TED';
          attribution = 'Official TED Talk Video';
          sourceType = 'ted';
          break;
        case 'archive':
          audioUrl = parsedVideo.externalUrl;
          embedUrl = parsedVideo.embedUrl;
          embedType = 'archive';
          sourcePageUrl = parsedVideo.externalUrl;
          providerSuffix = 'Internet Archive';
          attribution = 'Internet Archive Video (Archive Mirror)';
          break;
        case 'peertube':
          audioUrl = parsedVideo.externalUrl;
          embedUrl = parsedVideo.embedUrl;
          embedType = 'peertube';
          sourcePageUrl = parsedVideo.externalUrl;
          providerSuffix = 'PeerTube';
          attribution = 'PeerTube Video';
          break;
        case 'vimeo':
          audioUrl = parsedVideo.externalUrl;
          embedUrl = parsedVideo.embedUrl;
          embedType = 'vimeo';
          sourcePageUrl = parsedVideo.externalUrl;
          providerSuffix = 'Vimeo';
          attribution = 'Vimeo Video';
          break;
        case 'direct':
          audioUrl = parsedVideo.videoUrl;
          videoUrl = parsedVideo.videoUrl;
          embedUrl = parsedVideo.videoUrl;
          embedType = parsedVideo.embedType;
          sourcePageUrl = parsedVideo.externalUrl;
          providerSuffix = 'Direct Video';
          attribution = 'Direct MP4/WebM Video';
          break;
      }
    }

    const customOption: AudiobookOption = {
      id,
      title: customTitle.trim(),
      author: isVideo ? `${teacherName} · ${providerSuffix}` : teacherName,
      cefrLevel,
      mode,
      durationMinutes: isVideo
        ? typeof effectiveEnd === 'number'
          ? Math.max(1, Math.round(Math.max(60, effectiveEnd - (effectiveStart ?? 0)) / 60))
          : mode === 'intensive'
            ? 3
            : 6
        : mode === 'intensive'
          ? 3
          : 6,
      audioUrl,
      videoId: parsedVideo?.kind === 'youtube' ? parsedVideo.videoId : undefined,
      embedType,
      embedUrl,
      videoUrl,
      sourcePageUrl,
      startSeconds: isVideo ? effectiveStart : undefined,
      endSeconds: isVideo ? effectiveEnd : undefined,
      illustrationUrl:
        parsedVideo?.kind === 'youtube'
          ? `https://i.ytimg.com/vi/${parsedVideo.videoId}/hqdefault.jpg`
          : resolveStoryIllustration({
              id,
              title: customTitle.trim(),
              author: teacherName,
              cefrLevel,
            }),
      sourceLabel: isVideo ? `${providerSuffix} Clip · ${cefrLevel}` : `Teacher Script · ${cefrLevel}`,
      sourceType: isVideo ? sourceType : 'custom',
      attribution: isVideo ? attribution : undefined,
      description: cleanedScript,
      excerptText: cleanedScript,
      topicMatch: customTopic.trim() || 'Classroom Listening',
    };
    setShowCustomForm(false);
    setCustomInlineError(null);
    handleSelectPassage(customOption);
  }

  async function handleAdaptSelectedScript() {
    if (!selectedPassage) return;
    setSourceQualityError(null);
    setAdaptingScript(true);
    try {
      const liveText = livePassageTextRef.current || selectedPassage.excerptText;
      const result = await runAgenticPedagogyPipeline({
        passageId: selectedPassage.id,
        text: liveText,
        title: selectedPassage.title,
        author: selectedPassage.author,
        cefrLevel,
        mode,
        topic: topicQuery || selectedPassage.topicMatch,
        bypassCache: true,
        onStageChange: (agent, state, tone) => setAgentStatus(agent, state, tone),
      });
      if (result.usedFallback) {
        setFallbackNotice({
          message:
            result.fallbackReason ||
            'AI adaptation was unavailable; showing local fallback text.',
          stage: 'adapt',
        });
      } else {
        setFallbackNotice(null);
      }
      setAgentTrace(result.trace);
      setWhileListeningChecks(result.whileListeningChecks);
      const adapted = result.calibratedText;
      livePassageTextRef.current = adapted;
      setSelectedPassage((prev) =>
        prev ? { ...prev, excerptText: adapted, cefrLevel, mode } : prev
      );
      setCuratedOverrides((prev) => ({
        ...prev,
        [selectedPassage.id]: { excerptText: adapted, cefrLevel, mode },
      }));
    } catch (error) {
      setSourceQualityError(
        error instanceof Error
          ? error.message
          : 'Calibration could not run on the current notes text.'
      );
    } finally {
      setAdaptingScript(false);
    }
  }

  async function handleRerunAgents() {
    if (!selectedPassage) return;
    setAgentSteeringRuns((c) => c + 1);
    setRerunningAgents(true);
    setPreCoDesigning(true);
    setPostCoDesigning(true);
    try {
      const liveText = livePassageTextRef.current || selectedPassage.excerptText;
      const result = await runAgenticPedagogyPipeline({
        passageId: selectedPassage.id,
        text: liveText,
        title: selectedPassage.title,
        author: selectedPassage.author,
        cefrLevel,
        mode,
        topic: topicQuery || selectedPassage.topicMatch,
        steeringDirectives: agentSteering,
        selectedActivityTypes,
        bypassCache: true,
        onStageChange: (agent, state, tone) => setAgentStatus(agent, state, tone),
      });
      if (result.usedFallback) {
        setFallbackNotice({
          message:
            result.fallbackReason ||
            'AI service was unavailable; showing local fallback lesson.',
          stage: 'rerun',
        });
      } else {
        setFallbackNotice(null);
      }
      setAgentTrace(result.trace);
      setWhileListeningChecks(result.whileListeningChecks);
      setSelectedPassage({ ...selectedPassage, excerptText: result.calibratedText });
      setPreListening(result.lesson.preListening);
      setActivities(result.lesson.activities);
      const rerunTypes = Array.from(
        new Set(result.lesson.activities.map((a) => a.type))
      );
      if (rerunTypes.length > 0) {
        setSelectedActivityTypes(rerunTypes);
      } else if (result.lesson.recommendedActivityTypes?.length) {
        setSelectedActivityTypes(result.lesson.recommendedActivityTypes);
      }
      setPreChatTurns((turns) => [
        ...turns,
        {
          id: `pre_agent_${Date.now()}`,
          role: 'agent',
          text: result.lesson.preListening.prompt,
          timestamp: new Date().toISOString(),
        },
      ]);
      setPostChatTurns((turns) => [
        ...turns,
        {
          id: `post_agent_${Date.now()}`,
          role: 'agent',
          text: result.lesson.agentReply,
          options: result.lesson.quickOptions,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setRerunningAgents(false);
      setPreCoDesigning(false);
      setPostCoDesigning(false);
    }
  }

  function togglePreOption(id: PreListeningOptionId) {
    setSelectedPreOptions((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      const labels = PRE_LISTENING_OPTIONS.filter((o) => next.includes(o.id)).map(
        (o) => o.strategyName
      );
      setPreListening((curr) => ({
        ...curr,
        enabled: next.length > 0 ? true : curr.enabled,
        strategy: labels.length > 0 ? labels.join(' + ') : curr.strategy,
      }));
      return next;
    });
  }

  async function handleSendPreChatTurn(messageOverride?: string) {
    if (!selectedPassage) return;
    const msg = (messageOverride ?? preChatInput).trim();
    if (!msg) return;

    const teacherTurn: AgentChatTurn = {
      id: `pret_${Date.now()}`,
      role: 'teacher',
      text: msg,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...preChatTurns, teacherTurn];
    setPreChatTurns(nextHistory);
    if (!messageOverride) setPreChatInput('');
    setAgentSteeringRuns((c) => c + 1);
    setPreCoDesigning(true);

    const inferred = inferPreOptionsFromPrompt(msg, selectedPreOptions);
    setSelectedPreOptions(inferred.options);
    const activeLabels = PRE_LISTENING_OPTIONS.filter((o) =>
      inferred.options.includes(o.id)
    ).map((o) => o.label);

    try {
      const guidedPrompt =
        activeLabels.length > 0
          ? `${msg} (Selected pre-listening scaffolds: ${activeLabels.join(', ')})`
          : msg;

      const pipeline = await runAgenticPedagogyPipeline({
        passageId: selectedPassage.id,
        text: selectedPassage.excerptText,
        title: selectedPassage.title,
        author: selectedPassage.author,
        cefrLevel,
        mode,
        topic: topicQuery || selectedPassage.topicMatch,
        steeringDirectives: guidedPrompt,
        targetStage: 'pre',
        selectedActivityTypes,
        onStageChange: (agent, state, tone) => setAgentStatus(agent, state, tone),
      });
      if (pipeline.usedFallback) {
        setFallbackNotice({
          message:
            pipeline.fallbackReason ||
            'Pre-listening AI was unavailable; showing local fallback warm-up.',
          stage: 'pre',
          retryMessage: msg,
        });
      } else {
        setFallbackNotice(null);
      }
      setAgentTrace(pipeline.trace);
      setWhileListeningChecks(pipeline.whileListeningChecks);
      const res = pipeline.lesson;

      const finalEnabled =
        inferred.enabled === false
          ? false
          : (res.preListeningEnabled ?? res.preListening.enabled !== false);

      setPreListening({
        ...res.preListening,
        enabled: finalEnabled,
        strategy:
          activeLabels.length > 0 ? activeLabels.join(' · ') : res.preListening.strategy,
      });

      const preSafeOptions = res.quickOptions.filter(
        (opt) =>
          !/\b(cloze|detail comprehension|gist summary|inference task|personal reflection|post-listening)\b/i.test(
            opt
          )
      );
      setPreChatTurns([
        ...nextHistory,
        {
          id: `prea_${Date.now()}`,
          role: 'agent',
          text: res.agentReply,
          options: preSafeOptions.length > 0 ? preSafeOptions : [...PRE_LISTENING_QUICK_OPTIONS],
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      const reason =
        err instanceof Error && err.message
          ? err.message
          : 'Pre-listening AI was unavailable right now.';
      setFallbackNotice({
        message: `${reason} Click Retry to try again.`,
        stage: 'pre',
        retryMessage: msg,
      });
      setPreChatTurns([
        ...nextHistory,
        {
          id: `prea_err_${Date.now()}`,
          role: 'agent',
          text: `Could not update the pre-listening stage (${reason}). Try one of the options below or click Retry.`,
          options: [...PRE_LISTENING_QUICK_OPTIONS],
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setPreCoDesigning(false);
    }
  }

  function toggleActivityType(type: ActivityType) {
    setSelectedActivityTypes((prev) =>
      prev.includes(type) ? (prev.length > 1 ? prev.filter((t) => t !== type) : prev) : [...prev, type]
    );
  }

  async function handleRegenerateFromPostTicks() {
    if (!selectedPassage) return;
    setPostCoDesigning(true);
    try {
      const labels = selectedActivityTypes.map((t) => ACTIVITY_TYPE_META[t].shortLabel);
      const pipeline = await runAgenticPedagogyPipeline({
        passageId: selectedPassage.id,
        text: selectedPassage.excerptText,
        title: selectedPassage.title,
        author: selectedPassage.author,
        cefrLevel,
        mode,
        topic: topicQuery || selectedPassage.topicMatch,
        steeringDirectives: `Generate tasks matching only these ticked post-listening types: ${labels.join(', ')}`,
        targetStage: 'post',
        selectedActivityTypes,
        onStageChange: (agent, state, tone) => setAgentStatus(agent, state, tone),
      });
      if (pipeline.usedFallback) {
        setFallbackNotice({
          message:
            pipeline.fallbackReason ||
            'Post-listening AI was unavailable; showing local fallback tasks.',
          stage: 'post-ticks',
        });
      } else {
        setFallbackNotice(null);
      }
      setAgentTrace(pipeline.trace);
      setWhileListeningChecks(pipeline.whileListeningChecks);
      setActivities(pipeline.lesson.activities);
      const tickTypes = Array.from(
        new Set(pipeline.lesson.activities.map((a) => a.type))
      );
      if (tickTypes.length > 0) {
        setSelectedActivityTypes(tickTypes);
      }
    } catch (err) {
      const reason =
        err instanceof Error && err.message
          ? err.message
          : 'Post-listening AI was unavailable right now.';
      setFallbackNotice({
        message: `${reason} Click Retry to try again.`,
        stage: 'post-ticks',
      });
    } finally {
      setPostCoDesigning(false);
    }
  }

  async function handleSendPostChatTurn(messageOverride?: string) {
    if (!selectedPassage) return;
    const msg = (messageOverride ?? postChatInput).trim();
    if (!msg) return;

    const teacherTurn: AgentChatTurn = {
      id: `postt_${Date.now()}`,
      role: 'teacher',
      text: msg,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...postChatTurns, teacherTurn];
    setPostChatTurns(nextHistory);
    if (!messageOverride) setPostChatInput('');
    setAgentSteeringRuns((c) => c + 1);
    setPostCoDesigning(true);

    try {
      const pipeline = await runAgenticPedagogyPipeline({
        passageId: selectedPassage.id,
        text: selectedPassage.excerptText,
        title: selectedPassage.title,
        author: selectedPassage.author,
        cefrLevel,
        mode,
        topic: topicQuery || selectedPassage.topicMatch,
        steeringDirectives: msg,
        targetStage: 'post',
        selectedActivityTypes,
        onStageChange: (agent, state, tone) => setAgentStatus(agent, state, tone),
      });
      if (pipeline.usedFallback) {
        setFallbackNotice({
          message:
            pipeline.fallbackReason ||
            'Post-listening AI was unavailable; showing local fallback tasks.',
          stage: 'post',
          retryMessage: msg,
        });
      } else {
        setFallbackNotice(null);
      }
      setAgentTrace(pipeline.trace);
      setWhileListeningChecks(pipeline.whileListeningChecks);
      const res = pipeline.lesson;

      const returnedTaskTypes = Array.from(
        new Set(res.activities.map((a) => a.type))
      );
      if (returnedTaskTypes.length > 0) {
        setSelectedActivityTypes(returnedTaskTypes);
      } else if (Array.isArray(res.recommendedActivityTypes) && res.recommendedActivityTypes.length > 0) {
        setSelectedActivityTypes(res.recommendedActivityTypes);
      }
      setActivities(res.activities);
      setPostChatTurns([
        ...nextHistory,
        {
          id: `posta_${Date.now()}`,
          role: 'agent',
          text: res.agentReply,
          options: res.quickOptions,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      const reason =
        err instanceof Error && err.message
          ? err.message
          : 'Post-listening AI was unavailable right now.';
      setFallbackNotice({
        message: `${reason} Click Retry to try again.`,
        stage: 'post',
        retryMessage: msg,
      });
      setPostChatTurns([
        ...nextHistory,
        {
          id: `posta_err_${Date.now()}`,
          role: 'agent',
          text: `Could not update the post-listening tasks (${reason}). Try one of the options below or click Retry.`,
          options: [...POST_LISTENING_QUICK_OPTIONS],
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setPostCoDesigning(false);
    }
  }

  async function handlePublish() {
    if (!selectedPassage) return;
    if (assignedScope === 'individual' && selectedStudentIds.length === 0) {
      setSourceQualityError('Select at least one student to publish to a differentiated group.');
      return;
    }
    const sourceIssues = findUncleanSourceIssues(selectedPassage.excerptText);
    if (sourceIssues.length > 0) {
      setSourceQualityError(
        `Publishing blocked by the Critic Agent: ${sourceIssues.join(' ')}`
      );
      return;
    }
    setSourceQualityError(null);
    setPublishing(true);
    try {
      const now = new Date().toISOString();
      const targetStudents =
        assignedScope === 'all'
          ? rosterStudents
          : rosterStudents.filter((s) => selectedStudentIds.includes(s.uid));

      const assignment: Assignment = {
        id: `asg_${Date.now()}`,
        teacherId,
        title: selectedPassage.title,
        author: selectedPassage.author,
        cefrLevel,
        topic: selectedPassage.topicMatch || topicQuery.trim(),
        mode: getEffectiveListeningMode(selectedPassage),
        durationMinutes: Math.max(
          1,
          Math.round(
            (getOptionDurationSeconds(selectedPassage) || selectedPassage.durationMinutes * 60) / 60
          )
        ),
        durationSeconds: getOptionDurationSeconds(selectedPassage) || undefined,
        audioUrl:
          selectedPassage.audioUrl ||
          (selectedPassage.videoId
            ? `https://www.youtube.com/watch?v=${selectedPassage.videoId}`
            : ''),
        videoId: selectedPassage.videoId,
        embedType: selectedPassage.embedType,
        embedUrl: selectedPassage.embedUrl,
        videoUrl: selectedPassage.videoUrl ?? selectedPassage.audioUrl,
        sourcePageUrl: selectedPassage.sourcePageUrl,
        startSeconds: selectedPassage.startSeconds,
        endSeconds: selectedPassage.endSeconds,
        attribution: selectedPassage.attribution,
        illustrationUrl: resolveStoryIllustration(selectedPassage),
        sourceLabel: selectedPassage.sourceLabel,
        sourceType: selectedPassage.sourceType ?? 'custom',
        bookId: selectedPassage.id,
        narratorVoice,
        excerptText: selectedPassage.excerptText,
        preListening,
        whileListeningChecks,
        transcriptPolicy,
        activityTypes: selectedActivityTypes,
        activities,
        assignedScope,
        assignedStudentIds: targetStudents.map((s) => s.uid),
        assignedStudentEmails: targetStudents.map((s) => s.email ?? '').filter(Boolean),
        agentSteeringRuns,
        editsBeforePublish,
        createdAt: now,
        updatedAt: now,
      };

      setAgentStatus('Memory', 'Assigning lesson…', 'working');
      await onPublishAssignment(assignment);
      setAgentStatus('Memory', 'Ready · Lesson assigned', 'ready');
      setAgentSteeringRuns(0);
      setEditsBeforePublish(0);
      setPublishedBanner(
        `Published "${assignment.title}" (${cefrLevel} · ${mode}) to ${
          assignedScope === 'all'
            ? `all ${rosterStudents.length} learners`
            : `${targetStudents.length} selected learner(s)`
        }.`
      );
    } finally {
      setPublishing(false);
    }
  }

  function renderPageDropdown(ariaLabel: string) {
    return (
      <div className="inline-flex items-center gap-1">
        <button
          type="button"
          disabled={loadingArchive || archivePage <= 1}
          onClick={() => handleSelectArchivePage(archivePage - 1)}
          aria-label="Previous catalog page"
          className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-white border border-[#CBD1DC] text-[#141923] hover:bg-[#F6F7F9] disabled:opacity-40 cursor-pointer"
        >
          <ChevronLeft aria-hidden="true" className="w-3.5 h-3.5" />
        </button>

        <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg px-3 h-8">
          <Headphones aria-hidden="true" className="w-3.5 h-3.5 text-[#244372]" />
          <span>Page:</span>
          <select
            aria-label={ariaLabel}
            disabled={loadingArchive}
            value={archivePage}
            onChange={(e) => handleSelectArchivePage(Number(e.target.value))}
            className="font-mono text-xs font-semibold text-[#244372] bg-transparent focus:outline-none cursor-pointer"
          >
            {PAGE_NUMBERS.map((p) => (
              <option key={p} value={p}>
                Page {p}
              </option>
            ))}
          </select>
          {loadingArchive && (
            <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin text-[#244372]" />
          )}
        </label>

        <button
          type="button"
          disabled={loadingArchive || archivePage >= 30}
          onClick={() => handleSelectArchivePage(archivePage + 1)}
          aria-label="Next catalog page"
          className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-white border border-[#CBD1DC] text-[#141923] hover:bg-[#F6F7F9] disabled:opacity-40 cursor-pointer"
        >
          <ChevronRight aria-hidden="true" className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  const tedModeCount = CURATED_TED_TALKS.filter((p) => getEffectiveListeningMode(p) === mode).length;
  const animatedCount = ANIMATED_STORY_OPTIONS.filter((p) => getEffectiveListeningMode(p) === mode).length;
  const nasaCount = nasaItems.filter((p) => getEffectiveListeningMode(p) === mode).length;
  const voaCount = voaOptions.filter((p) => getEffectiveListeningMode(p) === mode).length;
  const origModeCount = STUDIO_CURATED_PASSAGES.filter((p) => getEffectiveListeningMode(p) === mode).length;
  const extensiveArchiveCount =
    mode === 'extensive'
      ? archiveItems.filter((item) => !isAudioPreviewOnly(item)).length
      : archiveItems.length;
  function handleRetryFallback() {
    if (!fallbackNotice) return;
    const notice = fallbackNotice;
    setFallbackNotice(null);
    if (notice.stage === 'curate' && notice.item) {
      void handleCurateCardToLevel(notice.item);
    } else if (notice.stage === 'select' && notice.item) {
      void handleSelectPassage(notice.item);
    } else if (notice.stage === 'adapt') {
      void handleAdaptSelectedScript();
    } else if (notice.stage === 'pre') {
      void handleSendPreChatTurn(notice.retryMessage);
    } else if (notice.stage === 'post') {
      void handleSendPostChatTurn(notice.retryMessage);
    } else if (notice.stage === 'post-ticks') {
      void handleRegenerateFromPostTicks();
    } else if (notice.stage === 'rerun') {
      void handleRerunAgents();
    }
  }

  const fallbackBanner = fallbackNotice && (
    <div
      role="status"
      className="px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-900"
    >
      <div className="flex items-center gap-2">
        <AlertCircle aria-hidden="true" className="w-4 h-4 text-amber-700 shrink-0" />
        <span>{fallbackNotice.message}</span>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleRetryFallback}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-medium hover:bg-amber-800 cursor-pointer"
        >
          <RefreshCw aria-hidden="true" className="w-3.5 h-3.5" />
          Retry
        </button>
        <button
          type="button"
          onClick={() => setFallbackNotice(null)}
          className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-amber-800 hover:text-amber-950 cursor-pointer"
        >
          Dismiss
        </button>
      </div>
    </div>
  );

  const agentTraceDrawer = agentTrace.length > 0 && (
    <details
      open={step === 2}
      className="bg-white border-2 border-[#8FAAD1] rounded-xl overflow-hidden shadow-sm"
    >
      <summary className="px-4 py-3 text-sm font-semibold text-[#244372] cursor-pointer">
        Agent Orchestration Trace · {agentTrace.length} stages
      </summary>
      <div className="px-4 pb-4 grid gap-2">
        {agentTrace.map((entry, index) => (
          <div
            key={`${entry.role}_${index}`}
            className="p-3 rounded-lg bg-[#F6F7F9] border border-[#E3E6EC] space-y-1"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="px-2 py-1 rounded-full bg-[#EDF2F8] text-[10px] font-semibold text-[#244372]">
                {entry.role}
              </span>
              <span className="text-[10px] font-mono text-[#525B6B]">
                {entry.repairTrace ? 'Self-Repair Trace' : entry.verificationStatus} ·{' '}
                {entry.durationMs} ms
              </span>
            </div>
            <p className="text-xs font-medium text-[#141923]">{entry.goal}</p>
            <p className="text-[11px] text-[#525B6B]">{entry.rationale}</p>
            {entry.issues.map((issue) => (
              <p key={issue} className="text-[11px] text-[#92400E]">
                Auto-repair: {issue}
              </p>
            ))}
            {entry.repairTrace && (
              <div className="mt-2 p-2.5 rounded-lg bg-white border border-[#C8D6EC] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[#244372]">
                    Generate → Critique → Revise
                  </span>
                  <span className="text-[11px] font-medium text-[#0F766E]">
                    {entry.repairTrace.summary}
                  </span>
                </div>
                <details className="group">
                  <summary className="text-[11px] font-medium text-[#244372] cursor-pointer select-none hover:underline">
                    View before / after diff
                  </summary>
                  <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2 rounded bg-[#FDF0EE]/70 border border-[#F5C6C2] space-y-1">
                      <p className="font-semibold text-[#B42318] text-[10px] uppercase">
                        Before (Draft)
                      </p>
                      <p className="text-[#141923] whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                        {entry.repairTrace.beforeText}
                      </p>
                    </div>
                    <div className="p-2 rounded bg-[#EAF5F3]/70 border border-[#B7E1DA] space-y-1">
                      <p className="font-semibold text-[#0F766E] text-[10px] uppercase">
                        After (Critic-Revised)
                      </p>
                      <p className="text-[#141923] whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                        {entry.repairTrace.afterText}
                      </p>
                    </div>
                  </div>
                </details>
              </div>
            )}
          </div>
        ))}
      </div>
    </details>
  );

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <audio ref={previewAudioRef} preload="none" className="hidden" aria-hidden="true" />
      <div className="border-b border-[#E3E6EC] pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#525B6B] mb-1">
            Teacher Studio · Agentic Pedagogical Co-Design ({teacherName})
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#141923]">
            Design a Listening Lesson
          </h1>
        </div>

        <div className="flex items-center gap-2">
          {([1, 2, 3] as const).map((s) => (
            <button
              key={s}
              type="button"
              disabled={s > 1 && !selectedPassage}
              onClick={() => setStep(s)}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 ${
                step === s
                  ? 'bg-[#244372] text-white'
                  : 'bg-white border border-[#E3E6EC] text-[#525B6B]'
              }`}
            >
              {s === 1 ? '1. Select Passage' : s === 2 ? '2. Co-Design Tasks' : '3. Assign & Publish'}
            </button>
          ))}
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-2 text-xs text-[#525B6B] hover:text-[#141923] cursor-pointer"
            >
              Close
            </button>
          )}
        </div>
      </div>

      {publishedBanner && (
        <div
          role="status"
          className="p-4 rounded-xl bg-[#EAF5F3] border border-[#B7E1DA] text-sm text-[#0F766E] flex items-center justify-between gap-3"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 aria-hidden="true" className="w-4 h-4 shrink-0" />
            {publishedBanner}
          </span>
          <button
            type="button"
            onClick={() => {
              setPublishedBanner(null);
              setStep(1);
            }}
            className="text-xs underline underline-offset-4 cursor-pointer"
          >
            Design Another Lesson
          </button>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-6">
          <div className="bg-white border border-[#E3E6EC] rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-[#525B6B] mb-1.5">
                Target CEFR Level
              </label>
              <div className="grid grid-cols-6 gap-1">
                {CEFR_LEVELS.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => {
                      setCefrLevel(lvl);
                      setArchiveError(null);
                    }}
                    className={`h-9 rounded-lg font-mono text-xs font-semibold cursor-pointer ${
                      cefrLevel === lvl
                        ? 'bg-[#244372] text-white'
                        : 'bg-[#F6F7F9] text-[#525B6B] hover:text-[#141923]'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-[#525B6B] mb-1.5">
                Listening Mode
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(['intensive', 'extensive'] as ListeningMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={`h-9 rounded-lg text-xs font-medium capitalize cursor-pointer ${
                      mode === m
                        ? 'bg-[#244372] text-white'
                        : 'bg-[#F6F7F9] text-[#525B6B] hover:text-[#141923]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="md:col-span-4">
              <label className="block text-xs font-medium text-[#525B6B] mb-1.5">
                Topic, Speaker, or Author Keyword
              </label>
              <div className="relative">
                <Search aria-hidden="true" className="w-4 h-4 text-[#525B6B] absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={topicQuery}
                  onChange={(e) => setTopicQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && sourceTab === 'archive') {
                      handleSelectArchivePage(1);
                    }
                  }}
                  placeholder="e.g., Dickens, Sherlock, TED, bilingual, Austen…"
                  className="w-full h-9 pl-9 pr-3 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[#525B6B] mb-1.5">
                Studio Voice
              </label>
              <select
                value={narratorVoice}
                onChange={(e) => setNarratorVoice(e.target.value as NarratorVoiceName)}
                className="w-full h-9 px-2.5 rounded-lg border border-[#CBD1DC] bg-white text-xs font-medium text-[#141923]"
              >
                <option value="Aoede">Aoede (Warm)</option>
                <option value="Kore">Kore (Clear)</option>
                <option value="Puck">Puck (Bright)</option>
                <option value="Charon">Charon (Deep)</option>
                <option value="Zephyr">Zephyr (Calm)</option>
                <option value="Fenrir">Fenrir (Measured)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className="inline-flex flex-wrap p-1 rounded-xl bg-white border border-[#E3E6EC] gap-1">
                <button
                  type="button"
                  onClick={() => {
                    stopPreviewAudio();
                    setArchiveError(null);
                    setSourceQualityError(null);
                    setSourceTab('all');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    sourceTab === 'all' ? 'bg-[#244372] text-white' : 'text-[#525B6B]'
                  }`}
                >
                  All {mode === 'extensive' ? 'Extensive' : 'Intensive'} (
                  {loadingArchive
                    ? '…'
                    : tedModeCount +
                      origModeCount +
                      animatedCount +
                      nasaCount +
                      voaCount +
                      extensiveArchiveCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopPreviewAudio();
                    setArchiveError(null);
                    setSourceQualityError(null);
                    setSourceTab('ted');
                    setAgentStatus('Corpus Agent', 'Loading TED & TED-Ed…', 'working');
                    window.setTimeout(() => setAgentStatus('Studio Guide', 'Standby · Ready', 'idle'), 350);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    sourceTab === 'ted' ? 'bg-[#B91C1C] text-white' : 'text-[#525B6B]'
                  }`}
                >
                  <Video aria-hidden="true" className="w-3.5 h-3.5" />
                  TED &amp; TED-Ed ({tedModeCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopPreviewAudio();
                    setArchiveError(null);
                    setSourceQualityError(null);
                    setSourceTab('animated');
                    setAgentStatus('Corpus Agent', 'Loading Animated Stories…', 'working');
                    window.setTimeout(() => setAgentStatus('Studio Guide', 'Standby · Ready', 'idle'), 350);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    sourceTab === 'animated' ? 'bg-[#5B21B6] text-white' : 'text-[#525B6B]'
                  }`}
                >
                  <Sparkles aria-hidden="true" className="w-3.5 h-3.5" />
                  Animated Stories ({animatedCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopPreviewAudio();
                    setArchiveError(null);
                    setSourceQualityError(null);
                    setSourceTab('nasa');
                    setAgentStatus('Corpus Agent', 'Loading NASA Science…', 'working');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    sourceTab === 'nasa' ? 'bg-[#1D4ED8] text-white' : 'text-[#525B6B]'
                  }`}
                >
                  <Video aria-hidden="true" className="w-3.5 h-3.5" />
                  NASA Science (Live) ({loadingNasa ? '…' : nasaCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopPreviewAudio();
                    setArchiveError(null);
                    setSourceQualityError(null);
                    setSourceTab('voa');
                    setAgentStatus('Corpus Agent', 'Loading VOA Learning English…', 'working');
                    window.setTimeout(() => setAgentStatus('Studio Guide', 'Standby · Ready', 'idle'), 350);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    sourceTab === 'voa' ? 'bg-[#0F766E] text-white' : 'text-[#525B6B]'
                  }`}
                >
                  <Headphones aria-hidden="true" className="w-3.5 h-3.5" />
                  VOA Learning English ({voaCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopPreviewAudio();
                    setArchiveError(null);
                    setSourceQualityError(null);
                    setSourceTab('originals');
                    setAgentStatus('Corpus Agent', 'Loading Studio Originals…', 'working');
                    window.setTimeout(() => setAgentStatus('Studio Guide', 'Standby · Ready', 'idle'), 350);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    sourceTab === 'originals' ? 'bg-[#244372] text-white' : 'text-[#525B6B]'
                  }`}
                >
                  Studio Originals ({origModeCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSourceQualityError(null);
                    if (archiveItems.length === 0) {
                      handleSelectArchivePage(1);
                    } else {
                      setSourceTab('archive');
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    sourceTab === 'archive' ? 'bg-[#244372] text-white' : 'text-[#525B6B]'
                  }`}
                >
                  <BookOpen aria-hidden="true" className="w-3.5 h-3.5" />
                  Public Archive · Gutenberg + LibriVox (
                  {loadingArchive ? 'Loading…' : `${totalArchiveCount.toLocaleString()}+`})
                </button>
              </div>

              {sourceTab === 'archive' && renderPageDropdown('Choose catalog page')}
            </div>

            <button
              type="button"
              onClick={() => setShowCustomForm((prev) => !prev)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#F6F7F9] whitespace-nowrap shrink-0 self-start lg:self-auto cursor-pointer"
            >
              <FilePlus2 aria-hidden="true" className="w-3.5 h-3.5 text-[#244372]" />
              Custom Script or TED / YouTube Link
            </button>
          </div>

          {archiveError && (
            <div
              role="status"
              className="p-3.5 rounded-xl bg-[#FDF6EC] border border-[#F5D0A9] text-xs text-[#A1520B] flex flex-wrap items-center gap-2"
            >
              <AlertCircle aria-hidden="true" className="w-4 h-4 shrink-0" />
              <span className="mr-auto">{archiveError}</span>
              <button
                type="button"
                onClick={() => {
                  setSourceTab('all');
                  setArchiveError(null);
                  setSourceQualityError(null);
                }}
                className="px-2.5 py-1 rounded-md bg-white border border-[#F5D0A9] font-medium text-[#244372] cursor-pointer"
              >
                All {mode === 'extensive' ? 'Extensive' : 'Intensive'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSourceTab('originals');
                  setArchiveError(null);
                  setSourceQualityError(null);
                }}
                className="px-2.5 py-1 rounded-md bg-white border border-[#F5D0A9] font-medium text-[#244372] cursor-pointer"
              >
                Studio Originals
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowCustomForm(true);
                  setArchiveError(null);
                  setSourceQualityError(null);
                }}
                className="px-2.5 py-1 rounded-md bg-white border border-[#F5D0A9] font-medium text-[#244372] cursor-pointer"
              >
                Custom Script
              </button>
            </div>
          )}

          {showCustomForm && (() => {
            const parsedCustomVideo = parseCustomVideoLink(customYoutubeUrl);
            const parsedStartPreview = parseClipTimeInput(customStartInput);
            const parsedEndPreview = parseClipTimeInput(customEndInput);
            const startValid = parsedStartPreview !== null;
            const endValid = parsedEndPreview !== null;
            const rangeInvalid =
              startValid &&
              endValid &&
              typeof parsedStartPreview === 'number' &&
              typeof parsedEndPreview === 'number' &&
              parsedEndPreview <= parsedStartPreview;
            const previewSrc = parsedCustomVideo
              ? buildVideoEmbedPreviewUrl(
                  parsedCustomVideo,
                  startValid ? parsedStartPreview : undefined,
                  endValid && !rangeInvalid ? parsedEndPreview : undefined
                )
              : null;
            const cleanedCustomPreview = customScript.trim()
              ? sanitizeSourceText(customScript)
              : '';
            const liveScriptIssues = cleanedCustomPreview
              ? findUncleanSourceIssues(cleanedCustomPreview)
              : [];
            const needsPunctuationFix = cleanedCustomPreview
              ? hasMissingTerminalPunctuationOnly(cleanedCustomPreview)
              : false;

            return (
              <div className="bg-white border border-[#244372]/30 rounded-xl p-5 space-y-4">
                <h3 className="font-display text-lg font-semibold text-[#141923]">
                  Create Lesson from Custom Script or Video Link
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder="Lesson Title (e.g., How to Speak So People Listen)"
                    className="h-9 px-3 rounded-lg border border-[#CBD1DC] text-sm"
                  />
                  <input
                    type="text"
                    value={customTopic}
                    onChange={(e) => setCustomTopic(e.target.value)}
                    placeholder="Topic Tag (e.g., Public Speaking & Prosody)"
                    className="h-9 px-3 rounded-lg border border-[#CBD1DC] text-sm"
                  />
                </div>

                <div className="space-y-3 bg-[#F6F7F9] p-3 rounded-lg border border-[#E3E6EC]">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                    <div className="sm:col-span-6">
                      <label className="block text-[11px] font-medium text-[#525B6B] mb-1">
                        Optional Video URL (TED, YouTube, Internet Archive, PeerTube, Vimeo, or direct MP4/WebM)
                      </label>
                      <input
                        type="url"
                        value={customYoutubeUrl}
                        onChange={(e) => {
                          setCustomYoutubeUrl(e.target.value);
                          setCustomInlineError(null);
                        }}
                        placeholder="https://archive.org/details/... or https://vimeo.com/... or a direct .mp4/.webm link"
                        className="w-full h-8 px-2.5 rounded bg-white border border-[#CBD1DC] text-xs"
                      />
                      {customYoutubeUrl.trim() && !parsedCustomVideo && (
                        <p className="mt-1 text-[11px] text-[#A1520B]">
                          Paste a TED talk, YouTube, Internet Archive, PeerTube, Vimeo, or direct MP4/WebM link to preview.
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 mt-2">
                        <span className="text-[11px] text-[#525B6B]">Starter cards:</span>
                        <button
                          type="button"
                          onClick={() => {
                            setCustomTitle('Matt Cutts: Try something new for 30 days (Archive Mirror)');
                            setCustomYoutubeUrl('https://archive.org/details/MattCutts_2011U');
                            setCustomScript(CURATED_TED_SCRIPTS.matt);
                            setCustomInlineError(null);
                          }}
                          className="px-2 py-1 rounded bg-white border border-[#CBD1DC] text-[11px] text-[#244372] hover:bg-[#EDF2F8] cursor-pointer"
                        >
                          Matt Cutts · Archive Mirror
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCustomTitle('Celeste Headlee: 10 ways to have a better conversation (Archive Mirror)');
                            setCustomYoutubeUrl('https://archive.org/details/CelesteHeadlee_2015X');
                            setCustomScript(CURATED_TED_SCRIPTS.celeste);
                            setCustomInlineError(null);
                          }}
                          className="px-2 py-1 rounded bg-white border border-[#CBD1DC] text-[11px] text-[#244372] hover:bg-[#EDF2F8] cursor-pointer"
                        >
                          Celeste Headlee · Archive Mirror
                        </button>
                      </div>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-medium text-[#525B6B] mb-1">
                        Clip Start (sec or mm:ss)
                      </label>
                      <input
                        type="text"
                        inputMode="text"
                        value={customStartInput}
                        onChange={(e) => {
                          setCustomStartInput(e.target.value);
                          setCustomInlineError(null);
                        }}
                        placeholder="e.g. 0 or 1:30"
                        className={`w-full h-8 px-2.5 rounded bg-white border text-xs font-mono ${
                          !startValid ? 'border-[#D92D20]' : 'border-[#CBD1DC]'
                        }`}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-medium text-[#525B6B] mb-1">
                        Clip End (sec or mm:ss)
                      </label>
                      <input
                        type="text"
                        inputMode="text"
                        value={customEndInput}
                        onChange={(e) => {
                          setCustomEndInput(e.target.value);
                          setCustomInlineError(null);
                        }}
                        placeholder="e.g. 240 or 4:00"
                        className={`w-full h-8 px-2.5 rounded bg-white border text-xs font-mono ${
                          !endValid || rangeInvalid ? 'border-[#D92D20]' : 'border-[#CBD1DC]'
                        }`}
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#525B6B]">
                    <span>
                      Leave blank to use full video.
                      {parsedCustomVideo?.kind === 'youtube' && (
                        <>
                          {' '}
                          YouTube audio stays original; agents calibrate the companion notes and tasks to your selected CEFR level.
                        </>
                      )}
                    </span>
                    {parsedCustomVideo?.kind === 'youtube' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={autoDraftingYt}
                          onClick={() => void handleAutoDraftYouTube(customYoutubeUrl)}
                          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#244372] hover:bg-[#1B3459] rounded-lg disabled:opacity-60 cursor-pointer"
                        >
                          {autoDraftingYt ? (
                            <>
                              <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin" />
                              Drafting…
                            </>
                          ) : (
                            <>
                              <Sparkles aria-hidden="true" className="w-3.5 h-3.5" />
                              Auto-Draft Companion Text
                            </>
                          )}
                        </button>
                        <a
                          href={buildYouTubeClipShortUrl(
                            parsedCustomVideo.videoId,
                            typeof parsedStartPreview === 'number' ? parsedStartPreview : undefined
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg"
                        >
                          Watch directly on YouTube ↗
                        </a>
                      </div>
                    )}
                  </div>
                  {(!startValid || !endValid || rangeInvalid) && (
                    <p className="text-[11px] text-[#B42318]">
                      {!startValid
                        ? 'Clip Start must be blank, seconds (e.g. 90), or mm:ss (e.g. 1:30).'
                        : !endValid
                          ? 'Clip End must be blank, seconds (e.g. 240), or mm:ss (e.g. 4:00).'
                          : 'Clip End must be greater than Clip Start.'}
                    </p>
                  )}

                  {previewSrc && parsedCustomVideo && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between text-[11px] text-[#525B6B]">
                        <span className="font-medium text-[#141923]">
                          Live Video Preview ({parsedCustomVideo.kind === 'youtube'
                            ? 'YouTube'
                            : parsedCustomVideo.kind === 'ted_talk'
                              ? 'TED'
                              : parsedCustomVideo.kind === 'archive'
                                ? 'Internet Archive'
                                : parsedCustomVideo.kind === 'peertube'
                                  ? 'PeerTube'
                                  : parsedCustomVideo.kind === 'vimeo'
                                    ? 'Vimeo'
                                    : 'Direct Video'})
                        </span>
                        {parsedCustomVideo.kind === 'youtube' &&
                          (typeof parsedStartPreview === 'number' ||
                            typeof parsedEndPreview === 'number') && (
                            <span className="font-mono text-[#244372]">
                              {typeof parsedStartPreview === 'number'
                                ? `Start: ${parsedStartPreview}s`
                                : 'Start: 0s'}
                              {typeof parsedEndPreview === 'number' && !rangeInvalid
                                ? ` · End: ${parsedEndPreview}s`
                                : ' · Full video'}
                            </span>
                          )}
                      </div>
                      <div className="aspect-video w-full overflow-hidden rounded-lg border border-[#CBD1DC] bg-black">
                        {parsedCustomVideo.kind === 'direct' ? (
                          <video
                            key={previewSrc}
                            src={previewSrc}
                            controls
                            playsInline
                            preload="metadata"
                            className="w-full h-full"
                          />
                        ) : (
                          <iframe
                            key={previewSrc}
                            src={previewSrc}
                            title="Custom video preview"
                            className="w-full h-full"
                            referrerPolicy="strict-origin-when-cross-origin"
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen
                          />
                        )}
                      </div>
                      {(parsedCustomVideo.kind === 'ted_talk' ||
                        parsedCustomVideo.kind === 'archive' ||
                        parsedCustomVideo.kind === 'peertube' ||
                        parsedCustomVideo.kind === 'vimeo') && (
                        <a
                          href={
                            parsedCustomVideo.kind === 'ted_talk'
                              ? parsedCustomVideo.tedUrl
                              : parsedCustomVideo.externalUrl
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#244372] underline underline-offset-2"
                        >
                          {parsedCustomVideo.kind === 'ted_talk'
                            ? 'Watch on TED.com ↗'
                            : parsedCustomVideo.kind === 'archive'
                              ? 'Open on Internet Archive ↗'
                              : parsedCustomVideo.kind === 'vimeo'
                                ? 'Watch directly on Vimeo ↗'
                                : 'Open on PeerTube ↗'}
                        </a>
                      )}
                      {parsedCustomVideo.kind === 'youtube' && (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-2.5 rounded-lg bg-[#F6F7F9] border border-[#CBD1DC]">
                          <a
                            href={buildYouTubeClipShortUrl(
                              parsedCustomVideo.videoId,
                              typeof parsedStartPreview === 'number'
                                ? parsedStartPreview
                                : undefined
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 block w-full sm:w-28 aspect-video overflow-hidden rounded border border-[#CBD1DC] bg-black"
                          >
                            <img
                              src={buildYouTubeThumbnailUrl(parsedCustomVideo.videoId)}
                              alt="YouTube video thumbnail"
                              className="w-full h-full object-cover"
                            />
                          </a>
                          <div className="flex-1 min-w-0 space-y-1">
                            <p className="text-[11px] text-[#525B6B]">
                              If YouTube shows a sign-in or bot check, open the clip directly or use Read-Aloud Audio with your companion notes.
                            </p>
                            <a
                              href={buildYouTubeClipShortUrl(
                                parsedCustomVideo.videoId,
                                typeof parsedStartPreview === 'number'
                                  ? parsedStartPreview
                                  : undefined
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg"
                            >
                              Watch directly on YouTube ↗
                            </a>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  {customCompanionProvenance && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#EDF2F8] border border-[#C8D6EC] text-[11px] font-medium text-[#244372]">
                      <span className="inline-flex items-center gap-1.5">
                        <Sparkles aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                        {customCompanionProvenance}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCustomCompanionProvenance(null)}
                        className="text-[10px] underline underline-offset-2 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                  <textarea
                    rows={4}
                    value={customScript}
                    onChange={(e) => {
                      setCustomScript(e.target.value);
                      setCustomInlineError(null);
                    }}
                    placeholder="Paste your companion study summary, key points, or teacher-authored script here..."
                    className={`w-full p-3 rounded-lg border text-sm ${
                      customInlineError || liveScriptIssues.length > 0
                        ? 'border-[#F5D0A9] focus:border-[#A1520B]'
                        : 'border-[#CBD1DC]'
                    }`}
                  />
                  {liveScriptIssues.length > 0 && (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#FDF6EC] border border-[#F5D0A9] text-xs text-[#A1520B]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <AlertCircle aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                        {needsPunctuationFix
                          ? 'This script is missing terminal punctuation at the end.'
                          : liveScriptIssues[0]}
                      </span>
                      {needsPunctuationFix && (
                        <button
                          type="button"
                          onClick={() => {
                            setCustomScript((prev) => appendTerminalPunctuation(prev));
                            setCustomInlineError(null);
                          }}
                          className="px-2.5 py-1 rounded-md bg-white border border-[#F5D0A9] font-medium text-[#244372] hover:bg-[#EDF2F8] cursor-pointer whitespace-nowrap"
                        >
                          Fix punctuation
                        </button>
                      )}
                    </div>
                  )}
                  {customInlineError && liveScriptIssues.length === 0 && (
                    <p role="alert" className="text-xs text-[#B42318]">
                      {customInlineError}
                    </p>
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCustomForm(false);
                      setCustomInlineError(null);
                    }}
                    className="px-3.5 py-2 text-xs text-[#525B6B] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!customTitle.trim() || !customScript.trim()}
                    onClick={handleUseCustomScript}
                    className="px-4 py-2 text-xs font-medium text-white bg-[#244372] rounded-lg disabled:opacity-50 cursor-pointer"
                  >
                    Use Source &amp; Co-Design Tasks
                  </button>
                </div>
              </div>
            );
          })()}

          {sourceTab === 'voa' && (
            <div className="bg-white border border-[#B7E1DA] rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-lg font-semibold text-[#141923]">
                    VOA Learning English · Let&apos;s Learn English (A1–B2)
                  </h3>
                  <p className="text-xs text-[#525B6B]">
                    Graded EFL video lessons with transcripts, from learningenglish.voanews.com.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href="https://learningenglish.voanews.com/p/5644.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#EAF5F3] border border-[#B7E1DA] text-[11px] font-medium text-[#0F766E]"
                  >
                    Course Index on VOA ↗
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowVoaForm((v) => !v)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#244372] text-white text-[11px] font-medium cursor-pointer"
                  >
                    {showVoaForm ? 'Close' : 'Add VOA Lesson URL / MP4'}
                  </button>
                </div>
              </div>
              {showVoaForm && (
                <div className="space-y-2 bg-[#F6F7F9] border border-[#E3E6EC] rounded-lg p-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={voaFormTitle}
                      onChange={(e) => setVoaFormTitle(e.target.value)}
                      placeholder="Lesson title (e.g., VOA Lesson 7: What Are You Doing?)"
                      className="h-8 px-2.5 rounded bg-white border border-[#CBD1DC] text-xs"
                    />
                    <input
                      type="url"
                      value={voaFormUrl}
                      onChange={(e) => setVoaFormUrl(e.target.value)}
                      placeholder="VOA lesson page URL or direct .mp4 link (optional)"
                      className="h-8 px-2.5 rounded bg-white border border-[#CBD1DC] text-xs"
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={voaFormScript}
                    onChange={(e) => setVoaFormScript(e.target.value)}
                    placeholder="Paste the VOA transcript or a companion script for Read-Aloud and CEFR calibration…"
                    className="w-full p-2.5 rounded bg-white border border-[#CBD1DC] text-xs"
                  />
                  {voaFormError && (
                    <p role="alert" className="text-[11px] text-[#B42318]">
                      {voaFormError}
                    </p>
                  )}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!voaFormTitle.trim() || !voaFormScript.trim()}
                      onClick={handleAddVoaLesson}
                      className="px-4 py-2 text-xs font-medium text-white bg-[#244372] rounded-lg disabled:opacity-50 cursor-pointer"
                    >
                      Add VOA Lesson
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {sourceTab === 'nasa' && nasaError && (
            <div
              role="alert"
              className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2"
            >
              <span className="inline-flex items-center gap-2">
                <AlertCircle aria-hidden="true" className="w-4 h-4 shrink-0" />
                {nasaError}
              </span>
              <button
                type="button"
                onClick={() => {
                  setNasaError(null);
                  setNasaItems([]);
                  setNasaLoadedTick((v) => v + 1);
                }}
                className="px-2.5 py-1 rounded-md bg-white border border-amber-300 font-medium text-[#244372] cursor-pointer"
              >
                Retry NASA Search
              </button>
            </div>
          )}

          {(loadingArchive && sourceTab === 'archive') || (loadingNasa && sourceTab === 'nasa') ? (
            <div className="bg-white border border-[#E3E6EC] rounded-xl p-10 flex flex-col items-center justify-center gap-2 text-xs text-[#525B6B]">
              <Loader2 aria-hidden="true" className="w-5 h-5 animate-spin text-[#244372]" />
              <span>
                {sourceTab === 'nasa'
                  ? `Searching NASA Image and Video Library for ${
                      topicQuery.trim() ? `"${topicQuery.trim()}"` : 'featured space topics'
                    }…`
                  : `Searching Project Gutenberg and LibriVox (Page ${archivePage})…`}
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {displayedPassages.map((item) => {
                const isSelecting = selectingPassageId === item.id;
                const isCuratingThis = curatingCardId === item.id;
                const isPreviewing = previewingId === item.id;
                const isLoadingPreview = previewLoadingId === item.id;
                const isSelected = selectedPassage?.id === item.id;
                const curatedRecord = curatedOverrides[item.id];
                const isCuratedForCurrentLevel = hasCleanCuratedOverride(
                  curatedRecord,
                  cefrLevel,
                  mode
                );
                const isArchiveOriginal =
                  (item.sourceType === 'gutenberg' || item.sourceType === 'librivox') &&
                  !isCuratedForCurrentLevel;

                const isTed = item.sourceType === 'ted' || Boolean(item.videoId);
                const isAnimated = item.sourceType === 'animated';
                const isNasa = item.sourceType === 'nasa';
                const isVoa = item.sourceType === 'voa';
                const isPlatformVideo = isNasa || isVoa;
                const isInlineVideo = isAnimated || isPlatformVideo;
                const isCustomEmbed = item.sourceType === 'custom' && Boolean(item.embedType);
                const isVideoCard = isTed || isCustomEmbed;
                const itemEmbed = item.embedType
                  ? resolveAnimatedEmbedSource(
                      item.embedType,
                      item.videoUrl ?? item.embedUrl ?? item.audioUrl,
                      item.embedUrl ?? item.videoUrl ?? item.audioUrl
                    )
                  : null;
                const isPlaceholderVideo = isInlineVideo && !itemEmbed;
                const platformExternalLabel = isNasa
                  ? 'View on NASA ↗'
                  : isVoa
                    ? 'Open on VOA Learning English ↗'
                    : isAnimated
                      ? item.sourcePageUrl
                        ? 'Open on Wikimedia Commons ↗'
                        : 'Open Original Video ↗'
                      : item.embedType === 'archive'
                        ? 'Open on Internet Archive ↗'
                        : item.embedType === 'vimeo'
                          ? 'Watch directly on Vimeo ↗'
                          : item.embedType === 'peertube'
                            ? 'Open on PeerTube ↗'
                            : 'Open Original Video ↗';
                const coverSrc = resolveStoryIllustration(item);
                const wordCount = item.excerptText.trim().split(/\s+/).filter(Boolean).length;
                const isAudioPreview = isAudioPreviewOnly(item);
                const listeningMinutes = estimateListeningMinutes(wordCount);
                const noReadableText = !isTed && wordCount === 0;
                const localArchiveFallback =
                  mode === 'extensive'
                    ? getExtensivePublicDomainExcerpt(item)
                    : getVerifiedClassicExcerpt(item);
                const noNarrativeAvailable =
                  noReadableText &&
                  isArchiveOption(item) &&
                  !item.textUrl &&
                  !localArchiveFallback;

                const cardTedEmbedUrl = getTedEmbedUrlFromOption(item);
                const cardTedPageUrl = cardTedEmbedUrl
                  ? item.sourcePageUrl ||
                    cardTedEmbedUrl.replace('https://embed.ted.com/', 'https://www.ted.com/').split('?')[0]
                  : null;
                const previewEmbedSrc = cardTedEmbedUrl
                  ? cardTedEmbedUrl
                  : itemEmbed?.kind === 'iframe'
                    ? itemEmbed.embedUrl
                    : item.videoId
                      ? `https://www.youtube-nocookie.com/embed/${item.videoId}?autoplay=1&rel=0&cc_load_policy=1&start=${item.startSeconds ?? 0}${
                          item.endSeconds ? `&end=${item.endSeconds}` : ''
                        }`
                      : null;

                return (
                  <article
                    key={item.id}
                    className={`bg-white rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors ${
                      isSelected
                        ? 'border-2 border-[#0F766E]'
                        : 'border border-[#E3E6EC] hover:border-[#244372]/50'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              isCuratedForCurrentLevel
                                ? 'bg-[#EAF5F3] text-[#0F766E]'
                                : isArchiveOriginal
                                  ? 'bg-[#FDF6EC] text-[#A1520B]'
                                  : isNasa
                                    ? 'bg-[#DBEAFE] text-[#1D4ED8]'
                                    : isVoa
                                      ? 'bg-[#EAF5F3] text-[#0F766E]'
                                      : isInlineVideo
                                        ? 'bg-[#EEF2FF] text-[#3730A3]'
                                        : isTed
                                          ? 'bg-[#FEE2E2] text-[#B91C1C]'
                                          : 'bg-[#EDF2F8] text-[#244372]'
                            }`}
                          >
                            {isCuratedForCurrentLevel
                              ? `Curated · CEFR ${cefrLevel}`
                              : isAudioPreview
                                ? 'LibriVox Audio'
                                : isArchiveOriginal
                                  ? 'Original Book Excerpt'
                                  : isNasa
                                    ? `NASA · CEFR ${item.cefrLevel}`
                                    : isVoa
                                      ? `VOA · CEFR ${item.cefrLevel}`
                                      : isAnimated
                                        ? `Animated · CEFR ${item.cefrLevel}`
                                        : isTed
                                          ? `TED · CEFR ${item.cefrLevel}`
                                          : `CEFR ${item.cefrLevel}`}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              getEffectiveListeningMode(item) === 'extensive' ||
                              ((item.sourceType === 'gutenberg' || item.sourceType === 'librivox') &&
                                mode === 'extensive')
                                ? 'bg-[#EDE9FE] text-[#5B21B6]'
                                : 'bg-[#F0F2F5] text-[#334155]'
                            }`}
                          >
                            {isAudioPreview
                              ? `Extensive · Audio Preview · ${wordCount}w`
                              : (item.sourceType === 'gutenberg' || item.sourceType === 'librivox') &&
                                  mode === 'extensive' &&
                                  getEffectiveListeningMode(item) !== 'extensive'
                                ? 'Extensive · Full Book'
                                : formatModeDurationBadge(
                                    getEffectiveListeningMode(item),
                                    getOptionDurationSeconds(item),
                                    listeningMinutes
                                  )}
                          </span>
                        </div>
                        <span className="text-[#244372] font-medium">
                          {isNasa
                            ? 'NASA Live Video'
                            : isVoa
                              ? 'VOA Graded Video Lesson'
                              : isAnimated
                                ? isPlaceholderVideo
                                  ? 'Placeholder Video Slot'
                                  : 'Embedded Animated Story'
                                : isTed
                                  ? 'Embedded TED Video'
                                  : item.audioUrl
                                    ? 'Public Archive Audio'
                                    : '1:1 Neural Voice Sync'}
                        </span>
                      </div>

                      <div>
                        <h2 className="font-display text-xl font-semibold text-[#141923]">
                          {item.title}
                        </h2>
                        <p className="text-xs text-[#525B6B]">
                          {item.author} · {item.topicMatch}
                        </p>
                      </div>

                      {isPlaceholderVideo && (
                        <div
                          role="status"
                          className="p-2.5 rounded-lg bg-[#F5F3FF] border border-[#DDD6FE] text-[11px] text-[#5B21B6]"
                        >
                          {item.placeholderNote ||
                            'Placeholder slot — add a verified Vimeo, Internet Archive, MP4, or WebM video URL.'}{' '}
                          The calibrated transcript and Read-Aloud audio still work.
                        </div>
                      )}

                      <div
                        className={`text-xs text-[#141923] p-3 rounded-lg border leading-relaxed max-h-56 overflow-y-auto whitespace-pre-line ${
                          isCuratedForCurrentLevel
                            ? 'bg-[#EAF5F3]/50 border-[#B7E1DA]'
                            : 'bg-[#F6F7F9] border-[#E3E6EC]'
                        }`}
                      >
                        {isCuratedForCurrentLevel && (
                          <div className="flex items-center justify-between text-[11px] font-mono text-[#0F766E] pb-1.5 mb-1.5 border-b border-[#B7E1DA]">
                            <span>
                              ✓ Curated to CEFR {cefrLevel} ({wordCount} words)
                            </span>
                            <button
                              type="button"
                              disabled={isCuratingThis}
                              onClick={() =>
                                setCuratedOverrides((prev) => {
                                  const next = { ...prev };
                                  delete next[item.id];
                                  return next;
                                })
                              }
                              className="underline hover:text-[#0B5A54] cursor-pointer"
                            >
                              Reset
                            </button>
                          </div>
                        )}
                        {(isInlineVideo || Boolean(item.embedType)) && (
                          <div className="text-[11px] font-semibold text-[#244372] pb-1.5 mb-1.5 border-b border-[#C8D6EC]">
                            Companion Narration Script (for Read-Aloud &amp; CEFR Calibration)
                          </div>
                        )}
                        {item.excerptText ||
                          (isArchiveOption(item)
                            ? 'No verified narrative excerpt is available for this title yet.'
                            : '')}
                      </div>

                      {isInlineVideo ? (
                        isPlaceholderVideo ? (
                          <div className="w-full aspect-video rounded-lg overflow-hidden border border-[#DDD6FE] bg-[#F5F3FF] flex flex-col items-center justify-center gap-1.5 p-4 text-center">
                            <span className="text-xs font-semibold text-[#5B21B6]">
                              {isAnimated ? 'Animated Story video unavailable' : 'Video unavailable'}
                            </span>
                            <span className="text-[11px] text-[#525B6B]">
                              {item.placeholderNote ||
                                'Add a verified Wikimedia Commons, Internet Archive, MP4, or WebM video URL to enable the video preview.'}
                            </span>
                            {item.sourcePageUrl && (
                              <a
                                href={item.sourcePageUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[11px] font-medium text-[#244372] underline underline-offset-2"
                              >
                                {platformExternalLabel}
                              </a>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {itemEmbed?.kind === 'mp4' ? (
                              <div className="w-full aspect-video rounded-lg overflow-hidden border border-[#CBD1DC] bg-black">
                                <video
                                  title={`Preview: ${item.title}`}
                                  src={itemEmbed.videoUrl}
                                  controls
                                  playsInline
                                  preload="metadata"
                                  className="w-full h-full"
                                />
                              </div>
                            ) : itemEmbed?.kind === 'iframe' ? (
                              <div className="w-full aspect-video rounded-lg overflow-hidden border border-[#CBD1DC] bg-black">
                                <iframe
                                  title={`Preview: ${item.title}`}
                                  src={itemEmbed.embedUrl}
                                  referrerPolicy="strict-origin-when-cross-origin"
                                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                                  allowFullScreen
                                  className="w-full h-full border-0"
                                />
                              </div>
                            ) : null}
                            {item.sourcePageUrl && (
                              <a
                                href={item.sourcePageUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#244372] hover:text-[#141923] underline underline-offset-2"
                              >
                                {platformExternalLabel}
                              </a>
                            )}
                          </div>
                        )
                      ) : isVideoCard && isPreviewing ? (
                        previewEmbedSrc ? (
                          <div className="space-y-2">
                          <div className="w-full aspect-video rounded-lg overflow-hidden border border-[#CBD1DC] bg-black">
                            <iframe
                              title={`Preview: ${item.title}`}
                              src={previewEmbedSrc}
                              referrerPolicy="strict-origin-when-cross-origin"
                              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                              allowFullScreen
                              className="w-full h-full border-0"
                            />
                          </div>
                          {item.videoId && (
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 p-2.5 rounded-lg bg-[#F6F7F9] border border-[#CBD1DC]">
                              <a
                                href={buildYouTubeClipShortUrl(item.videoId, item.startSeconds)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="shrink-0 block w-24 aspect-video overflow-hidden rounded border border-[#CBD1DC] bg-black"
                              >
                                <img
                                  src={buildYouTubeThumbnailUrl(item.videoId)}
                                  alt={`Thumbnail for ${item.title}`}
                                  className="w-full h-full object-cover"
                                />
                              </a>
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <p className="text-[11px] text-[#525B6B] leading-snug">
                                  If YouTube shows a sign-in or bot check, open the clip directly. Read-Aloud Audio stays available inside the lesson.
                                </p>
                                <a
                                  href={buildYouTubeClipShortUrl(item.videoId, item.startSeconds)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg"
                                >
                                  Watch directly on YouTube ↗
                                </a>
                              </div>
                            </div>
                          )}
                          {cardTedEmbedUrl && cardTedPageUrl && (
                            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-[#F6F7F9] border border-[#CBD1DC]">
                              <p className="text-[11px] text-[#525B6B]">
                                If the TED player is blocked in your browser, open the talk on TED.com.
                              </p>
                              <a
                                href={cardTedPageUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg"
                              >
                                Watch on TED.com ↗
                              </a>
                            </div>
                          )}
                          {!cardTedEmbedUrl && !item.videoId && itemEmbed?.kind === 'iframe' && (
                            <a
                              href={
                                item.sourcePageUrl ||
                                (itemEmbed.kind === 'iframe' ? itemEmbed.embedUrl : undefined)
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#244372] hover:text-[#141923] underline underline-offset-2"
                            >
                              {platformExternalLabel}
                            </a>
                          )}
                        </div>
                        ) : null
                      ) : (
                        <BookJacketCover
                          src={coverSrc}
                          title={item.title}
                          author={item.author}
                          layout="landscape"
                        />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E3E6EC]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isCuratingThis || noReadableText}
                          aria-pressed={isPreviewing}
                          aria-busy={isLoadingPreview}
                          onClick={() => handleToggleCardPreview(item)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer transition-colors ${
                            isPreviewing
                              ? 'bg-[#EDF2F8] text-[#244372] border-[#244372]'
                              : isLoadingPreview
                                ? 'bg-[#F6F7F9] text-[#244372] border-[#C8D6EC]'
                                : 'text-[#141923] bg-white border-[#CBD1DC] hover:bg-[#F6F7F9]'
                          }`}
                        >
                          {isLoadingPreview ? (
                            <>
                              <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin text-[#244372]" />
                              Loading…
                            </>
                          ) : isPreviewing ? (
                            <>
                              <Pause aria-hidden="true" className="w-3.5 h-3.5 text-[#244372]" />
                              {isVideoCard ? 'Close Video' : 'Stop'}
                            </>
                          ) : (
                            <>
                              <Play aria-hidden="true" className="w-3.5 h-3.5 text-[#244372]" />
                              {isVideoCard ? 'Watch Clip' : 'Listen'}
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={isCuratingThis || noReadableText}
                          onClick={() => handleCurateCardToLevel(item)}
                          className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold rounded-lg border shadow-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                            isCuratedForCurrentLevel
                              ? 'bg-[#EAF5F3] text-[#0F766E] border-[#B7E1DA]'
                              : 'bg-[#EDF2F8] text-[#244372] border-[#C8D6EC] hover:bg-[#DCE6F5]'
                          }`}
                        >
                          {isCuratingThis ? (
                            <>
                              <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin" />
                              Curating {cefrLevel}…
                            </>
                          ) : isCuratedForCurrentLevel ? (
                            <>
                              <Check aria-hidden="true" className="w-3.5 h-3.5" />
                              Curated · {cefrLevel}
                            </>
                          ) : (
                            <>
                              <Wand2 aria-hidden="true" className="w-3.5 h-3.5" />
                              Curate for {cefrLevel}
                            </>
                          )}
                        </button>
                        {(item.sourceType === 'librivox' || item.sourceType === 'gutenberg') &&
                          mode === 'extensive' && (
                            <button
                              type="button"
                              onClick={() => setChaptersBook(item)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border bg-[#EDE9FE] text-[#5B21B6] border-[#C4B5FD] hover:bg-[#DDD6FE] cursor-pointer"
                            >
                              <BookOpen aria-hidden="true" className="w-3.5 h-3.5" />
                              Full Book · Chapters
                            </button>
                          )}
                      </div>

                      <button
                        type="button"
                        disabled={isSelecting || isCuratingThis || noNarrativeAvailable}
                        onClick={() => handleSelectPassage(item)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white rounded-lg disabled:opacity-60 cursor-pointer ${
                          isSelected
                            ? 'bg-[#0F766E] hover:bg-[#0B5A54]'
                            : 'bg-[#244372] hover:bg-[#1B3459]'
                        }`}
                      >
                        {isSelecting ? (
                          <>
                            <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin" />
                            Preparing…
                          </>
                        ) : isSelected ? (
                          <>
                            <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5" />
                            Selected
                          </>
                        ) : noNarrativeAvailable ? (
                          <>Narrative unavailable</>
                        ) : (
                          <>
                            Select Source
                            <ArrowRight aria-hidden="true" className="w-3.5 h-3.5" />
                          </>
                        )}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <div className="pt-4 border-t border-[#E3E6EC] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              {sourceTab === 'archive' && renderPageDropdown('Choose page from dropdown')}

              <button
                type="button"
                onClick={() => {
                  setArchiveError(null);
                  setSourceQualityError(null);
                  setSourceTab('ted');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg hover:bg-[#FEE2E2] cursor-pointer"
              >
                <Video aria-hidden="true" className="w-3.5 h-3.5" />
                Show {mode === 'extensive' ? 'Extensive' : 'Intensive'} TED Talks ({tedModeCount})
              </button>
            </div>

            <span className="text-xs font-mono text-[#525B6B]">
              {loadingArchive
                ? `Loading page ${archivePage} sources (CEFR ${cefrLevel} · ${mode})…`
                : sourceTab === 'archive'
                  ? `Page ${archivePage} · CEFR ${cefrLevel} · ${mode} · Showing ${displayedPassages.length} ${displayedPassages.length === 1 ? 'source' : 'sources'}`
                  : `CEFR ${cefrLevel} · ${mode} · Showing ${displayedPassages.length} ${displayedPassages.length === 1 ? 'source' : 'sources'}`}
            </span>
          </div>
          {fallbackBanner}
          {agentTraceDrawer}
          {chaptersBook && (
            <BookChaptersView
              book={chaptersBook}
              userId={teacherId}
              onClose={() => setChaptersBook(null)}
              onCoDesignChapter={(chapterOption) => {
                setChaptersBook(null);
                void handleSelectPassage(chapterOption);
              }}
            />
          )}
        </div>
      )}

      {step === 2 && selectedPassage && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 space-y-5">
            <div className="bg-white border border-[#E3E6EC] rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-[#244372] font-semibold">
                  {selectedPassage.title} · CEFR {cefrLevel}
                </span>
                <button
                  type="button"
                  disabled={adaptingScript}
                  onClick={handleAdaptSelectedScript}
                  className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EDF2F8] text-[11px] font-medium text-[#244372] hover:bg-[#DCE6F5] cursor-pointer"
                >
                  {adaptingScript ? (
                    <Loader2 aria-hidden="true" className="w-3 h-3 animate-spin" />
                  ) : (
                    <Wand2 aria-hidden="true" className="w-3 h-3" />
                  )}
                  Calibrate Notes to {cefrLevel}
                </button>
              </div>

              {(selectedPassage.sourceType === 'ted' || Boolean(selectedPassage.videoId)) &&
                selectedPassage.excerptText.trim().split(/\s+/).filter(Boolean).length < 60 && (
                  <p className="text-[11px] text-[#525B6B]">
                    Paste the video&apos;s transcript or key notes for richer CEFR calibration and tasks.
                  </p>
                )}

              {((selectedPassage.sourceType === 'ted' && selectedPassage.videoId) ||
                Boolean(selectedPassage.embedType)) && (
                <div className="space-y-2 p-2.5 rounded-lg bg-[#FEF2F2]/70 border border-[#FECACA] text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-[#7F1D1D] font-medium">
                        Clip Start (sec)
                      </span>
                      <input
                        type="number"
                        min={0}
                        placeholder="0 (optional)"
                        value={selectedPassage.startSeconds ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          setSelectedPassage({
                            ...selectedPassage,
                            startSeconds: raw === '' ? undefined : Math.max(0, Number(raw)),
                          });
                        }}
                        className="h-7 px-2 rounded bg-white border border-[#FCA5A5] font-mono text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-[#7F1D1D] font-medium">
                        Clip End (sec)
                      </span>
                      <input
                        type="number"
                        min={1}
                        placeholder="Full video"
                        value={selectedPassage.endSeconds ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          setSelectedPassage({
                            ...selectedPassage,
                            endSeconds: raw === '' ? undefined : Math.max(1, Number(raw)),
                          });
                        }}
                        className="h-7 px-2 rounded bg-white border border-[#FCA5A5] font-mono text-xs"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7F1D1D]/90">
                    <span>
                      {selectedPassage.videoId
                        ? 'YouTube audio stays original; agents calibrate the companion notes and tasks to your selected CEFR level.'
                        : 'Original video stays unchanged; agents calibrate the companion notes and tasks to your selected CEFR level.'}
                    </span>
                    {(() => {
                      const ytId = getYouTubeIdFromOption(selectedPassage);
                      if (!ytId) return null;
                      return (
                        <a
                          href={buildYouTubeClipShortUrl(ytId, selectedPassage.startSeconds)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg"
                        >
                          Watch directly on YouTube ↗
                        </a>
                      );
                    })()}
                  </div>
                </div>
              )}

              {(() => {
                const ytId = getYouTubeIdFromOption(selectedPassage);
                const tedEmbed = getTedEmbedUrlFromOption(selectedPassage);
                const tedPageUrl = tedEmbed
                  ? selectedPassage.sourcePageUrl ||
                    tedEmbed.replace('https://embed.ted.com/', 'https://www.ted.com/').split('?')[0]
                  : null;
                const previewSrc =
                  tedEmbed ??
                  (ytId
                    ? `https://www.youtube-nocookie.com/embed/${ytId}?rel=0&cc_load_policy=1&start=${Math.max(
                        0,
                        Math.floor(selectedPassage.startSeconds ?? 0)
                      )}${
                        selectedPassage.endSeconds
                          ? `&end=${Math.floor(selectedPassage.endSeconds)}`
                          : ''
                      }`
                    : null);
                if (!previewSrc) return null;
                return (
                  <div className="space-y-2">
                    <div className="w-full aspect-video rounded-lg overflow-hidden border border-[#CBD1DC] bg-black">
                      <iframe
                        key={previewSrc}
                        src={previewSrc}
                        title={`Preview: ${selectedPassage.title}`}
                        referrerPolicy="strict-origin-when-cross-origin"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                        allowFullScreen
                        className="w-full h-full border-0"
                      />
                    </div>
                    {ytId ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-[#F6F7F9] border border-[#CBD1DC]">
                        <p className="text-[11px] text-[#525B6B]">
                          If YouTube shows a sign-in or bot check, open the clip directly. Read-Aloud Audio stays available in Student Mode.
                        </p>
                        <a
                          href={buildYouTubeClipShortUrl(ytId, selectedPassage.startSeconds)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg"
                        >
                          Watch directly on YouTube ↗
                        </a>
                      </div>
                    ) : tedEmbed && tedPageUrl ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-[#F6F7F9] border border-[#CBD1DC]">
                        <p className="text-[11px] text-[#525B6B]">
                          If the TED player is blocked in your browser, open the talk on TED.com. Read-Aloud Audio stays available in Student Mode.
                        </p>
                        <a
                          href={tedPageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg"
                        >
                          Watch on TED.com ↗
                        </a>
                      </div>
                    ) : null}
                  </div>
                );
              })()}

              {(selectedPassage.embedType || selectedPassage.videoUrl) && (() => {
                const embed = resolveAnimatedEmbedSource(
                  selectedPassage.embedType,
                  selectedPassage.videoUrl ?? selectedPassage.embedUrl ?? selectedPassage.audioUrl,
                  selectedPassage.embedUrl ?? selectedPassage.videoUrl ?? selectedPassage.audioUrl
                );
                if (!embed) return null;
                const externalLabel =
                  selectedPassage.sourceType === 'animated'
                    ? 'Open on Wikimedia Commons ↗'
                    : selectedPassage.sourceType === 'nasa'
                      ? 'View on NASA ↗'
                      : selectedPassage.sourceType === 'voa'
                        ? 'Open on VOA Learning English ↗'
                        : selectedPassage.embedType === 'archive'
                          ? 'Open on Internet Archive ↗'
                          : selectedPassage.embedType === 'vimeo'
                            ? 'Watch directly on Vimeo ↗'
                            : selectedPassage.embedType === 'peertube'
                              ? 'Open on PeerTube ↗'
                              : 'Open Original Video ↗';
                const externalHref =
                  selectedPassage.sourcePageUrl ||
                  (embed.kind === 'mp4' ? embed.videoUrl : embed.embedUrl);
                const externalLink = (
                  <a
                    href={externalHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#244372] hover:text-[#141923] underline underline-offset-2"
                  >
                    {externalLabel}
                  </a>
                );
                if (embed.kind === 'mp4') {
                  return (
                    <div className="space-y-1.5">
                      <div className="w-full aspect-video rounded-lg overflow-hidden border border-[#CBD1DC] bg-black">
                        <video
                          title={`Preview: ${selectedPassage.title}`}
                          src={embed.videoUrl}
                          controls
                          playsInline
                          preload="metadata"
                          className="w-full h-full"
                        />
                      </div>
                      {externalLink}
                    </div>
                  );
                }
                return (
                  <div className="space-y-1.5">
                    <div className="w-full aspect-video rounded-lg overflow-hidden border border-[#CBD1DC] bg-black">
                      <iframe
                        title={`Preview: ${selectedPassage.title}`}
                        src={embed.embedUrl}
                        referrerPolicy="strict-origin-when-cross-origin"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                        allowFullScreen
                        className="w-full h-full border-0"
                      />
                    </div>
                    {externalLink}
                  </div>
                );
              })()}

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#525B6B]">
                <span className="font-medium capitalize">
                  {mode} passage
                  {mode === 'extensive' ? ' (target ~420–650w)' : ' (target ~90–160w)'}
                </span>
                <span className="font-mono tabular-nums">
                  {(() => {
                    const count = selectedPassage.excerptText
                      .trim()
                      .split(/\s+/)
                      .filter(Boolean).length;
                    const wpm = cefrLevel === 'A1' || cefrLevel === 'A2' ? 120 : 140;
                    return `${count} words · ~${Math.max(1, Math.round(count / wpm))} min`;
                  })()}
                </span>
              </div>
              {(selectedPassage.sourceType === 'animated' ||
                selectedPassage.sourceType === 'nasa' ||
                selectedPassage.sourceType === 'voa' ||
                Boolean(selectedPassage.embedType)) && (
                <label className="block text-[11px] font-semibold text-[#244372]">
                  Companion Narration Script (for Read-Aloud &amp; CEFR Calibration)
                </label>
              )}
              <textarea
                rows={mode === 'extensive' ? 11 : 8}
                value={selectedPassage.excerptText}
                onChange={(e) => {
                  const nextText = e.target.value;
                  livePassageTextRef.current = nextText;
                  setSelectedPassage((prev) =>
                    prev ? { ...prev, excerptText: nextText } : prev
                  );
                  setSourceQualityError(null);
                }}
                className="w-full p-3 rounded-lg border border-[#CBD1DC] text-xs leading-relaxed text-[#141923]"
              />
              {sourceQualityError && (
                <p role="alert" className="text-xs text-red-700">
                  {sourceQualityError}
                </p>
              )}

              <div className="flex items-center justify-between text-xs pt-1">
                <span className="text-[#525B6B]">Companion Notes Policy:</span>
                <button
                  type="button"
                  onClick={() =>
                    setTranscriptPolicy((p) => (p === 'realtime' ? 'teacher_only' : 'realtime'))
                  }
                  className="inline-flex items-center gap-1.5 font-medium text-[#244372] cursor-pointer"
                >
                  {transcriptPolicy === 'realtime' ? (
                    <>
                      <Eye aria-hidden="true" className="w-3.5 h-3.5" />
                      Study Guide / Transcript Visible
                    </>
                  ) : (
                    <>
                      <EyeOff aria-hidden="true" className="w-3.5 h-3.5" />
                      Media-First (Teacher Hint Only)
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#525B6B] bg-white border border-[#CBD1DC] rounded-lg cursor-pointer"
              >
                <ArrowLeft aria-hidden="true" className="w-3.5 h-3.5" />
                Change Source
              </button>

              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] cursor-pointer"
              >
                Assign &amp; Publish
                <ArrowRight aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="lg:col-span-8 space-y-6">
            {fallbackBanner}
            {agentTraceDrawer}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void handleRerunAgents();
              }}
              className="bg-white border border-[#C8D6EC] rounded-xl p-4 flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                value={agentSteering}
                onChange={(event) => setAgentSteering(event.target.value)}
                placeholder="Steer agents (e.g., focus pre-listening on weak forms & connected speech)..."
                className="flex-1 h-9 px-3 rounded-lg border border-[#CBD1DC] text-xs"
              />
              <button
                type="submit"
                disabled={rerunningAgents}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 h-9 text-xs font-medium text-white bg-[#244372] rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {rerunningAgents ? (
                  <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw aria-hidden="true" className="w-3.5 h-3.5" />
                )}
                Re-run Agents
              </button>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-[#E3E6EC] rounded-xl px-5 py-3.5">
              <h2 className="font-display text-2xl font-semibold text-[#141923]">
                Lesson Blueprint (Editable)
              </h2>
              <span className="inline-flex items-center gap-1 text-xs text-[#244372]">
                <Sparkles aria-hidden="true" className="w-3.5 h-3.5" />
                {preCoDesigning || postCoDesigning
                  ? 'Agent updating stage…'
                  : 'Chat instructions override & guide ticked options'}
              </span>
            </div>

            <div className="bg-white border border-[#C8D6EC] rounded-xl p-5 space-y-2">
              <span className="text-xs font-semibold text-[#244372]">While-Listening Gist &amp; Detail Checks</span>
              {whileListeningChecks.map((check) => (
                <p key={check} className="text-xs text-[#525B6B]">
                  {check}
                </p>
              ))}
            </div>

            <div className="bg-white border border-[#E3E6EC] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3E6EC] pb-3">
                <div>
                  <span className="text-xs font-semibold text-[#244372]">
                    Stage 1 · Pre-Listening ({preListening.strategy})
                  </span>
                  <p className="text-[11px] text-[#525B6B]">
                    Tick scaffold options or instruct the Pre-Listening Agent below (chat overrides ticks).
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#141923] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preListening.enabled !== false}
                    onChange={(e) =>
                      setPreListening({ ...preListening, enabled: e.target.checked })
                    }
                  />
                  Include Warm-Up
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                {PRE_LISTENING_OPTIONS.map((opt) => {
                  const active =
                    preListening.enabled !== false && selectedPreOptions.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => togglePreOption(opt.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                        active
                          ? 'bg-[#244372] text-white border-[#244372]'
                          : 'bg-[#F6F7F9] text-[#525B6B] border-[#CBD1DC]'
                      }`}
                    >
                      {active && <Check aria-hidden="true" className="w-3 h-3" />}
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {preListening.enabled !== false && (
                <div className="space-y-2.5">
                  <textarea
                    rows={2}
                    value={preListening.prompt}
                    onChange={(e) => {
                      setEditsBeforePublish((c) => c + 1);
                      setPreListening({ ...preListening, prompt: e.target.value });
                    }}
                    className="w-full p-2.5 rounded-lg bg-[#F6F7F9] border border-[#CBD1DC] text-xs"
                  />
                  {preListening.keyVocabulary && preListening.keyVocabulary.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {preListening.keyVocabulary.map((item, i) => (
                        <span
                          key={`${item.term}_${i}`}
                          title={item.definition}
                          className="px-2.5 py-1 rounded-md bg-[#EDF2F8] border border-[#C8D6EC] text-[11px] text-[#244372]"
                        >
                          <strong>{item.term}</strong>: {item.definition}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-xl border border-[#CBD1DC] bg-[#F6F7F9]/60 overflow-hidden">
                <div className="px-3.5 py-2 border-b border-[#E3E6EC] bg-[#F6F7F9] flex items-center justify-between text-[11px] font-semibold text-[#244372]">
                  <span className="inline-flex items-center gap-1.5">
                    <MessageSquare aria-hidden="true" className="w-3.5 h-3.5" />
                    Pre-Listening Agent Chat
                  </span>
                  <span className="font-normal text-[#525B6B]">
                    Guides Stage 1 ticks &amp; warm-up
                  </span>
                </div>

                <div ref={preChatScrollRef} className="p-3 space-y-2 max-h-44 overflow-y-auto">
                  {preChatTurns.map((turn) => (
                    <div
                      key={turn.id}
                      className={`space-y-1.5 ${turn.role === 'teacher' ? 'text-right' : 'text-left'}`}
                    >
                      <div
                        className={`inline-block max-w-[92%] rounded-xl px-3 py-2 text-xs leading-relaxed text-left ${
                          turn.role === 'teacher'
                            ? 'bg-[#244372] text-white'
                            : 'bg-white border border-[#E3E6EC] text-[#141923]'
                        }`}
                      >
                        {turn.text}
                      </div>
                      {turn.role === 'agent' && turn.options && turn.options.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {turn.options.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              disabled={preCoDesigning}
                              onClick={() => handleSendPreChatTurn(opt)}
                              className="text-left text-[11px] font-medium text-[#244372] bg-white hover:bg-[#EDF2F8] border border-[#C8D6EC] rounded-lg px-2 py-0.5 cursor-pointer"
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendPreChatTurn();
                  }}
                  className="p-2.5 border-t border-[#E3E6EC] bg-white flex gap-2"
                >
                  <input
                    type="text"
                    value={preChatInput}
                    onChange={(e) => setPreChatInput(e.target.value)}
                    placeholder="Direct Pre-Listening scaffolds (e.g., 'Only pre-teach 4 key words' or 'Skip warm-up')…"
                    className="flex-1 h-8 px-3 rounded-lg border border-[#CBD1DC] text-xs"
                  />
                  <button
                    type="submit"
                    disabled={preCoDesigning || !preChatInput.trim()}
                    className="inline-flex items-center gap-1 px-3 h-8 text-xs font-medium text-white bg-[#244372] rounded-lg disabled:opacity-50 cursor-pointer"
                  >
                    <Send aria-hidden="true" className="w-3 h-3" />
                    Send
                  </button>
                </form>
              </div>
            </div>

            <div className="bg-white border border-[#E3E6EC] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3E6EC] pb-3">
                <div>
                  <span className="text-xs font-semibold text-[#0F766E]">
                    Stage 2 · Post-Listening Activity Mix
                  </span>
                  <p className="text-[11px] text-[#525B6B]">
                    Tick task types or direct the Post-Listening Agent below (chat overrides &amp; updates ticks).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={postCoDesigning}
                  onClick={handleRegenerateFromPostTicks}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EAF5F3] border border-[#B7E1DA] text-[11px] font-medium text-[#0F766E] hover:bg-[#D5EFEA] cursor-pointer"
                >
                  <RefreshCw
                    aria-hidden="true"
                    className={`w-3 h-3 ${postCoDesigning ? 'animate-spin' : ''}`}
                  />
                  Update Tasks from Ticks
                </button>
              </div>

              {(() => {
                const candidateStudents =
                  assignedScope === 'individual' && selectedStudentIds.length > 0
                    ? rosterStudents.filter((s) => selectedStudentIds.includes(s.uid))
                    : rosterStudents;
                const profilesWithTags = candidateStudents
                  .map((stu) => {
                    const memory = learnerProfiles[stu.uid];
                    const tags = listProfileTags(memory);
                    return { stu, memory, tags };
                  })
                  .filter((item) => item.tags.length > 0)
                  .sort((a, b) => b.tags[0].count - a.tags[0].count);
                if (profilesWithTags.length === 0) return null;
                const primary = profilesWithTags[0];
                const topTag = primary.tags[0];
                const firstName = primary.stu.displayName.split(' ')[0] || primary.stu.displayName;
                const extraCount = profilesWithTags.length - 1;
                const tooltipDetails = profilesWithTags
                  .map(
                    (p) =>
                      `${p.stu.displayName} (${p.stu.cefrLevel}): ${p.tags.map((t) => `${formatTagTitle(t.tag)} ×${t.count}`).join(', ')} · Updated ${formatMemoryTimestamp(p.memory?.updatedAt)}`
                  )
                  .join('\n');
                return (
                  <p
                    title={tooltipDetails}
                    className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#EDF2F8] border border-[#C8D6EC] text-[11px] font-medium text-[#244372]"
                  >
                    <Sparkles aria-hidden="true" className="w-3 h-3 shrink-0" />
                    <span>
                      Agent Memory · Memory loaded: {firstName} ({primary.stu.cefrLevel}) —
                      prioritizing {formatTagTitle(topTag.tag)} ×{topTag.count}
                      {extraCount > 0 ? ` (+${extraCount} more)` : ''}
                    </span>
                  </p>
                );
              })()}

              <div className="flex flex-wrap gap-2">
                {(Object.keys(ACTIVITY_TYPE_META) as ActivityType[]).map((t) => {
                  const active = selectedActivityTypes.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleActivityType(t)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                        active
                          ? 'bg-[#0F766E] text-white border-[#0F766E]'
                          : 'bg-[#F6F7F9] text-[#525B6B] border-[#CBD1DC]'
                      }`}
                    >
                      {active && <Check aria-hidden="true" className="w-3 h-3" />}
                      {ACTIVITY_TYPE_META[t].shortLabel}
                    </button>
                  );
                })}
              </div>

              <div className="rounded-xl border border-[#B7E1DA] bg-[#EAF5F3]/40 overflow-hidden">
                <div className="px-3.5 py-2 border-b border-[#B7E1DA] bg-[#EAF5F3]/80 flex items-center justify-between text-[11px] font-semibold text-[#0F766E]">
                  <span className="inline-flex items-center gap-1.5">
                    <MessageSquare aria-hidden="true" className="w-3.5 h-3.5" />
                    Post-Listening Agent Chat
                  </span>
                  <span className="font-normal text-[#141923]/70">
                    Overrides Stage 2 ticks &amp; generates tasks
                  </span>
                </div>

                <div ref={postChatScrollRef} className="p-3 space-y-2 max-h-48 overflow-y-auto">
                  {postChatTurns.map((turn) => (
                    <div
                      key={turn.id}
                      className={`space-y-1.5 ${turn.role === 'teacher' ? 'text-right' : 'text-left'}`}
                    >
                      <div
                        className={`inline-block max-w-[92%] rounded-xl px-3 py-2 text-xs leading-relaxed text-left ${
                          turn.role === 'teacher'
                            ? 'bg-[#0F766E] text-white'
                            : 'bg-white border border-[#E3E6EC] text-[#141923]'
                        }`}
                      >
                        {turn.text}
                      </div>
                      {turn.role === 'agent' && turn.options && turn.options.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {turn.options.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              disabled={postCoDesigning}
                              onClick={() => handleSendPostChatTurn(opt)}
                              className="text-left text-[11px] font-medium text-[#0F766E] bg-white hover:bg-[#EAF5F3] border border-[#B7E1DA] rounded-lg px-2 py-0.5 cursor-pointer"
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendPostChatTurn();
                  }}
                  className="p-2.5 border-t border-[#B7E1DA] bg-white flex gap-2"
                >
                  <input
                    type="text"
                    value={postChatInput}
                    onChange={(e) => setPostChatInput(e.target.value)}
                    placeholder="Direct Post-Listening tasks (e.g., 'Only analytical comprehension & connected-speech cloze')…"
                    className="flex-1 h-8 px-3 rounded-lg border border-[#CBD1DC] text-xs"
                  />
                  <button
                    type="submit"
                    disabled={postCoDesigning || !postChatInput.trim()}
                    className="inline-flex items-center gap-1 px-3 h-8 text-xs font-medium text-white bg-[#0F766E] rounded-lg disabled:opacity-50 cursor-pointer"
                  >
                    <Send aria-hidden="true" className="w-3 h-3" />
                    Send
                  </button>
                </form>
              </div>

              <div className="space-y-3 pt-1">
                {activities.map((act, idx) => (
                  <div
                    key={act.id}
                    className="p-4 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC] space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase text-[#244372]">
                        Task {idx + 1} · {ACTIVITY_TYPE_META[act.type]?.label ?? act.type}
                      </span>
                    </div>
                    <input
                      type="text"
                      value={act.title}
                      onChange={(e) => {
                        setEditsBeforePublish((c) => c + 1);
                        setActivities((prev) =>
                          prev.map((a) => (a.id === act.id ? { ...a, title: e.target.value } : a))
                        );
                      }}
                      className="w-full h-8 px-2.5 rounded bg-white border border-[#CBD1DC] text-xs font-semibold"
                    />
                    <textarea
                      rows={2}
                      value={act.instructions}
                      onChange={(e) => {
                        setEditsBeforePublish((c) => c + 1);
                        setActivities((prev) =>
                          prev.map((a) =>
                            a.id === act.id ? { ...a, instructions: e.target.value } : a
                          )
                        );
                      }}
                      className="w-full p-2 rounded bg-white border border-[#CBD1DC] text-xs"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end pt-1">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] cursor-pointer"
              >
                Proceed to Assign &amp; Publish
                <ArrowRight aria-hidden="true" className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 3 && selectedPassage && (
        <div className="max-w-3xl mx-auto bg-white border border-[#E3E6EC] rounded-xl p-6 sm:p-8 space-y-6">
          <div className="border-b border-[#E3E6EC] pb-4">
            <h2 className="font-display text-2xl font-semibold text-[#141923]">
              Assign &amp; Publish Lesson
            </h2>
            <p className="text-xs text-[#525B6B] mt-1">
              {selectedPassage.title} · CEFR {cefrLevel} · {mode} listening · {activities.length}{' '}
              post-listening {activities.length === 1 ? 'task' : 'tasks'}
            </p>
          </div>
          {sourceQualityError && (
            <p role="alert" className="text-xs text-red-700">
              {sourceQualityError}
            </p>
          )}

          <div className="space-y-3">
            <label className="block text-xs font-semibold text-[#141923]">
              Target Learner Group
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setAssignedScope('all')}
                className={`p-4 rounded-xl border text-left cursor-pointer ${
                  assignedScope === 'all'
                    ? 'bg-[#EDF2F8] border-[#244372]'
                    : 'bg-white border-[#E3E6EC]'
                }`}
              >
                <p className="text-sm font-semibold text-[#141923] inline-flex items-center gap-2">
                  <Users aria-hidden="true" className="w-4 h-4 text-[#244372]" />
                  Entire Cohort ({rosterStudents.length}{' '}
                  {rosterStudents.length === 1 ? 'student' : 'students'})
                </p>
                <p className="text-xs text-[#525B6B] mt-1">
                  Appears immediately on every enrolled student’s dashboard.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setAssignedScope('individual')}
                className={`p-4 rounded-xl border text-left cursor-pointer ${
                  assignedScope === 'individual'
                    ? 'bg-[#EDF2F8] border-[#244372]'
                    : 'bg-white border-[#E3E6EC]'
                }`}
              >
                <p className="text-sm font-semibold text-[#141923]">Differentiated Group</p>
                <p className="text-xs text-[#525B6B] mt-1">
                  Select specific students for targeted CEFR scaffolding.
                </p>
              </button>
            </div>
          </div>

          {assignedScope === 'individual' && (
            <div className="p-4 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC] space-y-3">
              {rosterStudents.length === 0 ? (
                <p className="text-xs text-[#525B6B]">
                  No student accounts registered yet. Switch to Entire Cohort so new students see it
                  as soon as they sign in.
                </p>
              ) : (
                (() => {
                  const recurringGroups = new Map<BreakdownTag, string[]>();
                  for (const stu of rosterStudents) {
                    for (const entry of listProfileTags(learnerProfiles[stu.uid])) {
                      if (!entry.recurring) continue;
                      const list = recurringGroups.get(entry.tag) ?? [];
                      list.push(stu.uid);
                      recurringGroups.set(entry.tag, list);
                    }
                  }
                  const suggestions = Array.from(recurringGroups.entries());
                  return (
                    <>
                      {suggestions.length > 0 && (
                        <div className="p-3 rounded-lg bg-[#FDF6EC] border border-[#F3D5A5] space-y-2">
                          <p className="text-[11px] font-semibold text-[#A1520B]">
                            Suggested Focus Groups (recurring breakdown patterns)
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {suggestions.map(([tag, uids]) => (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => setSelectedStudentIds(uids)}
                                className="px-2.5 py-1 rounded-md bg-white border border-[#E8C085] text-[11px] font-medium text-[#92400E] hover:bg-[#FEF3C7] cursor-pointer"
                              >
                                Select {formatBreakdownTag(tag)} ({uids.length})
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="space-y-2">
                        {rosterStudents.map((stu) => {
                          const checked = selectedStudentIds.includes(stu.uid);
                          const memory = learnerProfiles[stu.uid];
                          const profileTags = listProfileTags(memory);
                          const updatedTooltip = memory?.updatedAt
                            ? `Last updated: ${formatMemoryTimestamp(memory.updatedAt)}`
                            : 'Last updated: unavailable';
                          return (
                            <label
                              key={stu.uid}
                              className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-white border border-[#E3E6EC] text-xs cursor-pointer"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-[#141923]">
                                  {stu.displayName} ({stu.cefrLevel})
                                </span>
                                {profileTags.length === 0 ? (
                                  <span className="inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium bg-[#F6F7F9] border border-[#E3E6EC] text-[#525B6B]">
                                    No recurring gaps yet
                                  </span>
                                ) : (
                                  profileTags.map((t) => (
                                    <span
                                      key={t.tag}
                                      title={`${formatTagTitle(t.tag)} ×${t.count} · ${updatedTooltip}`}
                                      className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium border whitespace-nowrap ${
                                        t.recurring
                                          ? 'bg-[#FDF6EC] border-[#F3D5A5] text-[#A1520B]'
                                          : 'bg-[#F6F7F9] border-[#E3E6EC] text-[#525B6B]'
                                      }`}
                                    >
                                      {formatTagTitle(t.tag)} ×{t.count}
                                    </span>
                                  ))
                                )}
                              </div>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSelectedStudentIds((prev) =>
                                    checked
                                      ? prev.filter((id) => id !== stu.uid)
                                      : [...prev, stu.uid]
                                  )
                                }
                              />
                            </label>
                          );
                        })}
                      </div>
                    </>
                  );
                })()
              )}
            </div>
          )}

          <div className="flex items-center justify-between pt-4 border-t border-[#E3E6EC]">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#525B6B] bg-white border border-[#CBD1DC] rounded-lg cursor-pointer"
            >
              <ArrowLeft aria-hidden="true" className="w-3.5 h-3.5" />
              Back to Blueprint
            </button>

            <div className="flex flex-col items-end gap-1.5">
              <button
                type="button"
                disabled={
                  publishing ||
                  (assignedScope === 'individual' && selectedStudentIds.length === 0)
                }
                onClick={handlePublish}
                className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0B5A54] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
              >
                {publishing ? (
                  <>
                    <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" />
                    Publishing…
                  </>
                ) : (
                  <>
                    <CheckCircle2 aria-hidden="true" className="w-4 h-4" />
                    Publish Lesson to Students
                  </>
                )}
              </button>
              {assignedScope === 'individual' && selectedStudentIds.length === 0 && (
                <p className="text-[11px] text-[#A1520B]">
                  Select at least one student to publish to a differentiated group.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export default TeacherCoDesign;