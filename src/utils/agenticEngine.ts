import type {
  ActivityBlock,
  ActivityType,
  AudiobookOption,
  BreakdownTag,
  CefrLevel,
  FeedbackDraft,
  ListeningMode,
  PreListeningPlan,
} from '../types';
import {
  buildEvidenceGroundedToolkitDraft,
  composeFeedbackSteeringPrompt,
  FEEDBACK_TONE_CHIPS,
  type EvidenceTelemetry,
} from './feedbackToolkit';
import {
  buildTailoredRemediationForTag,
  getSlaPhaseMeta,
  type SlaPhaseId,
} from './slaTaxonomy';
import { isProperNounToken } from './studentQa';
import { resolveStoryIllustration } from './storyMedia';
import {
  extractNarrativeExcerpt,
  findUncleanSourceIssues,
  sanitizeSourceText,
  truncateAtSentenceBoundary,
} from './sourceText';
import { getVerifiedClassicExcerpt } from './archiveFallback';
import {
  countPassageWords,
  estimateListeningMinutes,
  getExtensivePublicDomainExcerpt,
} from '../data/extensivePublicDomain';

export type NarratorVoiceName = 'Aoede' | 'Kore' | 'Puck' | 'Charon' | 'Zephyr' | 'Fenrir';

export type AgentRole =
  | 'Corpus & Calibration Agent'
  | 'Pedagogical Quality Critic Agent'
  | 'Task Architect Agent'
  | 'SLA Diagnostic & Remediation Agent';

export type SlaErrorCategory =
  | 'Phonological Decoding & Connected Speech'
  | 'Lexical Gap'
  | 'Syntactic Parsing'
  | 'Pragmatic Inference';

export interface CriticRepairTrace {
  summary: string;
  beforeText: string;
  afterText: string;
}

export interface AgentTraceStep {
  role: AgentRole;
  goal: string;
  rationale: string;
  verificationStatus: 'Verified' | 'Auto-Repaired';
  durationMs: number;
  issues: string[];
  repairTrace?: CriticRepairTrace;
}

export interface AdaptiveMicroDrill {
  category: SlaErrorCategory | string;
  breakdownTag?: BreakdownTag;
  phase?: SlaPhaseId;
  citation?: string;
  targetPhrases: string[];
  scaffoldingHint: string;
  quickCheck: { prompt: string; expectedAnswer: string };
  recommendedDirection: 'down' | 'hold' | 'up';
  recommendedCefr: CefrLevel;
}

export interface AgentPipelineRun {
  calibratedText: string;
  lesson: Awaited<ReturnType<typeof coDesignLessonWithAgent>>;
  whileListeningChecks: string[];
  diagnostic: AdaptiveMicroDrill;
  trace: AgentTraceStep[];
  usedFallback?: boolean;
  fallbackReason?: string;
}

export const PRE_LISTENING_QUICK_OPTIONS: string[] = [
  'Pre-teach 4 key vocabulary items',
  'Focus on prediction & schema questions',
  'Skip pre-listening warm-up',
];

export const POST_LISTENING_QUICK_OPTIONS: string[] = [
  'Focus on detail comprehension & cloze',
  'Switch to gist summary & personal reflection',
  'Add an inference task',
];

function toTrimmedString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (typeof rec.draftFeedback === 'string') return rec.draftFeedback.trim();
    if (typeof rec.feedback === 'string') return rec.feedback.trim();
    if (typeof rec.text === 'string') return rec.text.trim();
  }
  return '';
}

export function stripLeakedTeacherPrompt(text: string, teacherPrompt?: string): string {
  let cleaned = toTrimmedString(text);
  if (!cleaned) return '';

  cleaned = cleaned
    .replace(/^\s*Teacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gim, '')
    .replace(/\bTeacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gi, '')
    .replace(/^\s*Focus\s*:\s*[^.\n]*[.?!]\s*/gim, '')
    .replace(/\bFocus\s*:\s*Replace\s+the\s+current\b[^.\n]*[.?!]?/gi, '')
    .replace(/\bNote\s+from\s+teacher\s*:.*$/gim, '')
    .replace(/\band\s+follow\s+your\s+teacher['’]s\s+prompt\s*:.*$/gim, 'before you listen.')
    .replace(/\bfollow\s+your\s+teacher['’]s\s+prompt\s*:.*$/gim, '')
    .replace(/\(Selected\s+pre-listening\s+scaffolds\s*:[^)]*\)/gi, '');

  const trimmedPrompt = typeof teacherPrompt === 'string' ? teacherPrompt.trim() : '';
  if (trimmedPrompt.length >= 12 && cleaned.toLowerCase().includes(trimmedPrompt.toLowerCase())) {
    cleaned = cleaned.replace(
      new RegExp(trimmedPrompt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
      ''
    );
  }

  return cleaned
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^[\s):.,;—–-]+/, '')
    .trim();
}

const gutenbergCache = new Map<string, string>();
const gutenbergTraceNotes = new Map<string, string>();

const DOWNWARD_SIMPLIFICATIONS: Array<[RegExp, string]> = [
  [/\brely heavily on\b/gi, 'use'],
  [/\bdeclarative sentence\b/gi, 'simple statement'],
  [/\bgenuine enthusiasm\b/gi, 'real excitement'],
  [/\bironic skepticism\b/gi, 'joking doubt'],
  [/\bnuclear stress\b/gi, 'the main strong word'],
  [/\bboundary tone\b/gi, 'voice ending'],
  [/\butterances\b/gi, 'spoken words'],
  [/\bseldom\b/gi, 'almost never'],
  [/\bdecode\b/gi, 'understand'],
  [/\bsolely\b/gi, 'only'],
  [/\benthusiasm\b/gi, 'excitement'],
  [/\bsignal\b/gi, 'show'],
  [/\bspontaneous conversation\b/gi, 'everyday talk'],
  [/\blexical semantics\b/gi, 'word meanings'],
  [/\bprosodic cues\b/gi, 'how a voice goes up and down'],
  [/\bprosody\b/gi, 'how a voice goes up and down'],
  [/\btonic prominence\b/gi, 'stressing a key word'],
  [/\bhedged reluctance\b/gi, 'sounding unsure'],
  [/\breluctance\b/gi, 'not wanting to'],
  [/\bskepticism\b/gi, 'doubt'],
  [/\bspontaneous\b/gi, 'unplanned'],
  [/\btechnical\b/gi, 'special'],
  [/\bacademic\b/gi, 'school'],
  [/\bregister\b/gi, 'way of speaking'],
  [/\btimbre\b/gi, 'sound of a voice'],
  [/\bpitch\b/gi, 'how high or low a voice sounds'],
  [/\brhythm\b/gi, 'beat'],
  [/\bcohesive\b/gi, 'well connected'],
  [/\bnuance\b/gi, 'small difference'],
  [/\bphonology\b/gi, 'speech sounds'],
  [/\bmorphology\b/gi, 'word parts'],
  [/\bsyntax\b/gi, 'word order'],
  [/\bsemantics\b/gi, 'word meaning'],
  [/\blexicon\b/gi, 'words'],
  [/\blexical\b/gi, 'word'],
  [/\bdiscourse\b/gi, 'talk'],
  [/\bpragmatics\b/gi, 'how words work in a situation'],
  [/\bintonation\b/gi, 'how the voice rises and falls'],
  [/\bstress pattern\b/gi, 'way a word is stressed'],
  [/\bphonetic\b/gi, 'speech sound'],
  [/\bphonological\b/gi, 'speech sound'],
  [/\bgrammatical\b/gi, 'word'],
  [/\bdeclarative\b/gi, 'statement'],
  [/\bprosodic\b/gi, 'voice'],
  [/\bempirical evidence\b/gi, 'facts from what people saw'],
  [/\bmethodology\b/gi, 'way of doing the work'],
  [/\btheoretical framework\b/gi, 'main idea'],
  [/\binterpretation\b/gi, 'meaning'],
  [/\bimplication\b/gi, 'effect'],
  [/\bphenomenon\b/gi, 'event'],
  [/\bphenomena\b/gi, 'events'],
  [/\bconversational\b/gi, 'spoken'],
  [/\bcommunication\b/gi, 'talk'],
  [/\binteraction\b/gi, 'conversation'],
  [/\bintention\b/gi, 'plan'],
  [/\bconvey\b/gi, 'show'],
  [/\bindicate\b/gi, 'show'],
  [/\bperceive\b/gi, 'see'],
  [/\bperception\b/gi, 'what someone sees'],
  [/\babstract\b/gi, 'hard to see'],
  [/\bconceptual\b/gi, 'about ideas'],
  [/\bcomplexity\b/gi, 'difficulty'],
  [/\bnevertheless\b/gi, 'however'],
  [/\bnonetheless\b/gi, 'still'],
  [/\bsubsequently\b/gi, 'later'],
  [/\bconsequently\b/gi, 'so'],
  [/\bfurthermore\b/gi, 'also'],
  [/\bmoreover\b/gi, 'also'],
  [/\bapproximately\b/gi, 'about'],
  [/\broughly\b/gi, 'about'],
  [/\bsufficient\b/gi, 'enough'],
  [/\bextraordinary\b/gi, 'very special'],
  [/\btremendous\b/gi, 'very big'],
  [/\bsubstantial\b/gi, 'large'],
  [/\bconsiderable\b/gi, 'large'],
  [/\bcommenced\b/gi, 'started'],
  [/\bcommence\b/gi, 'start'],
  [/\bperceived\b/gi, 'saw'],
  [/\bperceive\b/gi, 'see'],
  [/\bendeavored\b/gi, 'tried'],
  [/\bendeavor\b/gi, 'try'],
  [/\bmelancholy\b/gi, 'sad'],
  [/\btranquil\b/gi, 'calm'],
  [/\bdiminished\b/gi, 'became smaller'],
  [/\bdemonstrates\b/gi, 'shows'],
  [/\bdemonstrate\b/gi, 'show'],
  [/\billustrating\b/gi, 'showing'],
  [/\billustrates\b/gi, 'shows'],
  [/\billustrate\b/gi, 'show'],
  [/\boutlines\b/gi, 'explains'],
  [/\boutline\b/gi, 'explain'],
  [/\bexamines\b/gi, 'looks at'],
  [/\bexamined\b/gi, 'looked at'],
  [/\bexamine\b/gi, 'look at'],
  [/\bcontends\b/gi, 'says'],
  [/\bargues that\b/gi, 'says that'],
  [/\bcommitting to\b/gi, 'doing'],
  [/\btransform\b/gi, 'change'],
  [/\btransforms\b/gi, 'changes'],
  [/\bconcrete examples\b/gi, 'clear examples'],
  [/\bprocedural adjustments\b/gi, 'small changes'],
  [/\binitial\b/gi, 'first'],
  [/\binitially\b/gi, 'at first'],
  [/\bacquiring\b/gi, 'learning'],
  [/\bacquire\b/gi, 'get'],
  [/\bacquired\b/gi, 'got'],
  [/\bmultiple languages\b/gi, 'more than one language'],
  [/\bcognitive flexibility\b/gi, 'flexible thinking'],
  [/\bexecutive function\b/gi, 'mental focus'],
  [/\bdistinguishes among\b/gi, 'shows the difference between'],
  [/\btraditional\b/gi, 'old'],
  [/\bfinancial incentives\b/gi, 'money rewards'],
  [/\bmechanical\b/gi, 'simple'],
  [/\bcultivate\b/gi, 'build'],
  [/\bintrinsic motivation\b/gi, 'inner drive'],
  [/\bautonomy\b/gi, 'freedom'],
  [/\bnonverbal cues\b/gi, 'body signals'],
  [/\bexpansive\b/gi, 'open'],
  [/\bparticipate\b/gi, 'join in'],
  [/\bcontemporary\b/gi, 'modern'],
  [/\bsustainable\b/gi, 'eco-friendly'],
  [/\bprevailing\b/gi, 'regular'],
  [/\barid regions\b/gi, 'dry areas'],
  [/\bperpetual darkness\b/gi, 'total darkness'],
  [/\bconsensus\b/gi, 'shared belief'],
  [/\boverturned\b/gi, 'changed'],
  [/\bspecialized\b/gi, 'special'],
  [/\bobserve\b/gi, 'see'],
  [/\bobserved\b/gi, 'saw'],
  [/\breside\b/gi, 'live'],
  [/\bresided\b/gi, 'lived'],
  [/\bdeparted\b/gi, 'left'],
  [/\binquired\b/gi, 'asked'],
  [/\breplied\b/gi, 'said'],
  [/\bcontemplated\b/gi, 'thought about'],
  [/\bcomprehend\b/gi, 'understand'],
  [/\bnumerous\b/gi, 'many'],
  [/\bfrequently\b/gi, 'often'],
  [/\bimmediately\b/gi, 'right away'],
  [/\boccasionally\b/gi, 'sometimes'],
  [/\bparticularly\b/gi, 'especially'],
  [/\bpredominantly\b/gi, 'mostly'],
  [/\bpeculiar\b/gi, 'strange'],
  [/\bastonished\b/gi, 'surprised'],
  [/\bexhausted\b/gi, 'very tired'],
  [/\bwealthy\b/gi, 'rich'],
  [/\bpurchase\b/gi, 'buy'],
  [/\bpurchased\b/gi, 'bought'],
  [/\bassist\b/gi, 'help'],
  [/\bassisted\b/gi, 'helped'],
  [/\bdiscover\b/gi, 'find'],
  [/\bdiscovered\b/gi, 'found'],
  [/\bconcluded\b/gi, 'decided'],
  [/\bdistinct\b/gi, 'clear'],
  [/\bcomplex\b/gi, 'detailed'],
  [/\bsimultaneously\b/gi, 'at the same time'],
  [/\bpredicament\b/gi, 'problem'],
  [/\bcircumstances\b/gi, 'conditions'],
  [/\bhabitually\b/gi, 'usually'],
  [/\breluctant\b/gi, 'unwilling'],
  [/\benthusiastic\b/gi, 'excited'],
  [/\bcapacity\b/gi, 'ability'],
  [/\bconscious\b/gi, 'careful'],
  [/\bsensitivity\b/gi, 'ability to notice'],
  [/\bretain\b/gi, 'remember'],
  [/\bframework\b/gi, 'plan'],
  [/\bautonomy\b/gi, 'choice'],
  [/\bmastery\b/gi, 'skill'],
  [/\bpurpose\b/gi, 'goal'],
  [/\bnonverbal\b/gi, 'body'],
  [/\bposture\b/gi, 'way we stand'],
  [/\bconformity\b/gi, 'following the same rules'],
  [/\bstigmatizing\b/gi, 'making people feel bad about'],
  [/\bcurricular hierarchy\b/gi, 'order of school subjects'],
  [/\breductive\b/gi, 'too simple'],
  [/\bincompleteness\b/gi, 'missing parts'],
];

const UPWARD_ENRICHMENTS: Array<[RegExp, string]> = [
  [/\bshows\b/gi, 'demonstrates'],
  [/\bshow\b/gi, 'illustrate'],
  [/\bexplains\b/gi, 'articulates'],
  [/\bexplain\b/gi, 'elucidate'],
  [/\bvery big\b/gi, 'substantial'],
  [/\bvery special\b/gi, 'extraordinary'],
  [/\bvery tired\b/gi, 'exhausted'],
  [/\bstarted\b/gi, 'commenced'],
  [/\bstart\b/gi, 'initiate'],
  [/\bhelps\b/gi, 'facilitates'],
  [/\bhelp\b/gi, 'assist'],
  [/\buses\b/gi, 'employs'],
  [/\buse\b/gi, 'utilize'],
  [/\bchanges\b/gi, 'transforms'],
  [/\bchange\b/gi, 'modify'],
  [/\bmany\b/gi, 'numerous'],
  [/\boften\b/gi, 'frequently'],
  [/\babout\b/gi, 'approximately'],
  [/\bclear\b/gi, 'distinct'],
  [/\bimportant\b/gi, 'pivotal'],
  [/\bdifferent\b/gi, 'diverse'],
  [/\bproblem\b/gi, 'challenge'],
  [/\bproblems\b/gi, 'challenges'],
  [/\bidea\b/gi, 'concept'],
  [/\bideas\b/gi, 'perspectives'],
  [/\bpeople\b/gi, 'individuals'],
  [/\bperson\b/gi, 'individual'],
  [/\bhowever\b/gi, 'nevertheless'],
  [/\balso\b/gi, 'furthermore'],
  [/\bso\b/gi, 'consequently'],
];

function preserveCaseReplace(source: string, replacement: string): string {
  if (!source) return replacement;
  if (source[0] === source[0].toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function applyLexicalRules(text: string, rules: Array<[RegExp, string]>): string {
  let out = text;
  for (const [pattern, replacement] of rules) {
    out = out.replace(pattern, (match) => preserveCaseReplace(match, replacement));
  }
  return out;
}

function capitalizeFirst(sentence: string): string {
  const trimmed = sentence.trim();
  if (!trimmed) return '';
  return trimmed[0].toUpperCase() + trimmed.slice(1);
}

function ensureTerminalPunctuation(sentence: string): string {
  const trimmed = sentence.trim().replace(/[,;:—–-]+$/, '');
  if (!trimmed) return '';
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function prependSentenceCue(cue: string, sentence: string): string {
  const clean = ensureTerminalPunctuation(sentence);
  return `${cue}${clean[0]?.toLowerCase() ?? ''}${clean.slice(1)}`;
}

function expandEmDashesForElementary(sentence: string): string {
  return sentence.replace(/\s*[—–]\s*([^—–]+?)\s*[—–]\s*/g, (_m, inner: string) => {
    const cleanedInner = inner.replace(/^(?:such as|including|for example)\s+/i, '').trim();
    return `. For example, this includes ${cleanedInner}. `;
  });
}

const SAFE_CLAUSE_BOUNDARY_PATTERNS: RegExp[] = [
  /,\s+and\s+/i,
  /,\s+but\s+/i,
  /;\s+/,
  /:\s+/,
];

function splitAtClauseBoundary(sentence: string): string[] | null {
  const cleaned = sentence.trim();
  for (const pattern of SAFE_CLAUSE_BOUNDARY_PATTERNS) {
    const match = pattern.exec(cleaned);
    if (!match || match.index === undefined) continue;
    const left = cleaned.slice(0, match.index).trim();
    const right = cleaned.slice(match.index + match[0].length).trim();
    const leftWords = left.split(/\s+/).filter(Boolean);
    const rightWords = right.split(/\s+/).filter(Boolean);
    if (leftWords.length < 4 || rightWords.length < 4) continue;
    if (/^(?:that|which|who)\b/i.test(right)) continue;
    return [
      ensureTerminalPunctuation(left),
      ensureTerminalPunctuation(capitalizeFirst(right)),
    ];
  }
  return null;
}

function splitLongSentenceForElementary(sentence: string, maxWords: number): string[] {
  const expanded = expandEmDashesForElementary(sentence);
  if (expanded !== sentence) {
    return expanded
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .flatMap((part) => splitLongSentenceForElementary(part, maxWords));
  }

  const cleaned = sentence.trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) {
    return [ensureTerminalPunctuation(cleaned)];
  }

  const boundary = splitAtClauseBoundary(cleaned);
  if (boundary) {
    return boundary.flatMap((part) => splitLongSentenceForElementary(part, maxWords));
  }

  return [ensureTerminalPunctuation(cleaned)];
}

function splitElementarySentenceForRepair(sentence: string, maxWords: number): string[] {
  const cleaned = sentence.trim();
  if (cleaned.split(/\s+/).filter(Boolean).length <= maxWords) {
    return [ensureTerminalPunctuation(cleaned)];
  }

  const boundary = splitAtClauseBoundary(cleaned);
  if (boundary) {
    return [
      ...splitElementarySentenceForRepair(boundary[0], maxWords),
      ...splitElementarySentenceForRepair(boundary[1], maxWords),
    ];
  }

  return splitLongSentenceForElementary(cleaned, maxWords);
}

/**
 * Rewrites the FULL passage across all CEFR levels (A1–C2) and listening modes
 * while keeping every narrative event and paragraph intact.
 */
export function deterministicCefrCalibrate(
  text: string,
  cefrLevel: CefrLevel,
  mode: ListeningMode
): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const outputParagraphs: string[] = [];

  for (const para of paragraphs) {
    const rawSentences = para
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const rewrittenSentences: string[] = [];

    for (const [sentenceIndex, rawSentence] of rawSentences.entries()) {
      if (cefrLevel === 'A1' || cefrLevel === 'A2') {
        const simplified = applyLexicalRules(rawSentence, DOWNWARD_SIMPLIFICATIONS);
        const maxWordsPerSentence = cefrLevel === 'A1' ? 9 : 13;
        const pieces = splitLongSentenceForElementary(simplified, maxWordsPerSentence);
        rewrittenSentences.push(...pieces);
      } else if (cefrLevel === 'B1') {
        const simplified = applyLexicalRules(rawSentence, DOWNWARD_SIMPLIFICATIONS);
        rewrittenSentences.push(simplified);
      } else {
        const enriched = applyLexicalRules(rawSentence, UPWARD_ENRICHMENTS);
        const levelLead: Record<'B2' | 'C1' | 'C2', string> = {
          B2: sentenceIndex === 0 ? 'At the outset, ' : 'Moreover, ',
          C1: sentenceIndex === 0 ? 'More fundamentally, ' : 'In turn, ',
          C2: sentenceIndex === 0 ? 'At its heart, ' : 'More precisely, ',
        };
        rewrittenSentences.push(prependSentenceCue(levelLead[cefrLevel], enriched));
      }
    }

    if (rewrittenSentences.length > 0) {
      outputParagraphs.push(rewrittenSentences.join(' '));
    }
  }

  return outputParagraphs.join('\n\n').trim();
}

async function adaptPassageWithStatus(params: {
  passageId?: string;
  text: string;
  title: string;
  author: string;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
  bypassCache?: boolean;
}): Promise<{ text: string; usedFallback: boolean; fallbackReason?: string }> {
  const { passageId, text, title, author, cefrLevel, mode, bypassCache } = params;

  try {
    const res = await fetch('/api/gemini/adapt-passage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        passageId: passageId || title,
        text,
        title,
        author,
        cefrLevel,
        mode,
        bypassCache: Boolean(bypassCache),
      }),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        adaptedText?: string | null;
        fallback?: boolean;
        reason?: string;
      };
      if (data?.fallback || data?.reason === 'rate_limited') {
        return {
          text: deterministicCefrCalibrate(text, cefrLevel, mode),
          usedFallback: true,
          fallbackReason:
            data.reason === 'rate_limited'
              ? 'Rate limit reached (HTTP 429). Showing local fallback adaptation.'
              : 'Adaptation service unavailable. Showing local fallback adaptation.',
        };
      }
      const candidate =
        typeof data?.adaptedText === 'string' ? data.adaptedText.trim() : '';
      if (candidate) {
        return { text: candidate, usedFallback: false };
      }
      console.warn('Gemini passage adaptation returned no adapted text; using local calibration.');
      return {
        text: deterministicCefrCalibrate(text, cefrLevel, mode),
        usedFallback: true,
        fallbackReason: 'The adaptation service returned an empty result, so local calibration was used.',
      };
    }
    console.warn(
      `Gemini passage adaptation request failed (${res.status}); using local calibration.`
    );
    return {
      text: deterministicCefrCalibrate(text, cefrLevel, mode),
      usedFallback: true,
      fallbackReason:
        res.status === 429
          ? 'Rate limit reached (HTTP 429). Showing local fallback adaptation.'
          : `Adaptation service unavailable (HTTP ${res.status}). Showing local fallback adaptation.`,
    };
  } catch (error) {
    console.warn('Gemini passage adaptation could not complete; using local calibration.', error);
    return {
      text: deterministicCefrCalibrate(text, cefrLevel, mode),
      usedFallback: true,
      fallbackReason: 'Adaptation request timed out or failed. Showing local fallback adaptation.',
    };
  }
}

export async function adaptPassageWithAgent(params: {
  passageId?: string;
  text: string;
  title: string;
  author: string;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
}): Promise<string> {
  const result = await adaptPassageWithStatus(params);
  return result.text;
}

function cleanGutenbergRawText(raw: string, mode: ListeningMode): string {
  return mode === 'extensive'
    ? extractNarrativeExcerpt(raw, 500, 600)
    : extractNarrativeExcerpt(raw, 150, 180);
}

export async function fetchGutenbergExcerpt(
  textUrl: string,
  cefrLevel: CefrLevel,
  mode: ListeningMode,
  title = ''
): Promise<string> {
  const result = await fetchGutenbergExcerptWithTrace(textUrl, cefrLevel, mode, title);
  return result.excerpt;
}

export async function fetchGutenbergExcerptWithTrace(
  textUrl: string,
  _cefrLevel: CefrLevel,
  mode: ListeningMode,
  title = ''
): Promise<{ excerpt: string; traceNote?: string }> {
  const extensiveFallback = mode === 'extensive' && title ? getExtensivePublicDomainExcerpt({ title }) : '';
  const verifiedClassicExcerpt =
    mode === 'intensive' && title ? getVerifiedClassicExcerpt({ title }) : '';
  if (verifiedClassicExcerpt) {
    return {
      excerpt: verifiedClassicExcerpt,
      traceNote: 'The verified narrative opening was used for this known classic.',
    };
  }
  if (!textUrl) {
    return {
      excerpt: extensiveFallback,
      traceNote: extensiveFallback
        ? 'No matching live Gutenberg text was available; an extensive public-domain passage was used.'
        : undefined,
    };
  }
  const cacheKey = `${textUrl}::${mode}::${title.toLowerCase()}`;
  const cached = gutenbergCache.get(cacheKey);
  if (cached) return { excerpt: cached, traceNote: gutenbergTraceNotes.get(cacheKey) };

  const fallbackResult = (traceNote?: string) => ({
    excerpt: extensiveFallback,
    traceNote:
      extensiveFallback
        ? traceNote ||
          'The live archive extract was too short or unavailable; an extensive public-domain passage was used.'
        : traceNote,
  });

  try {
    const res = await fetch('/api/gutenberg/excerpt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ textUrl, title, mode }),
    });
    const data = (await res.json()) as { excerpt?: string | null; traceNote?: string };
    if (!res.ok) return fallbackResult(data.traceNote);
    const cleaned = data.excerpt ? cleanGutenbergRawText(data.excerpt, mode) : '';
    const words = countPassageWords(cleaned);
    const minimumWords = mode === 'extensive' ? 150 : 120;
    if (
      words >= minimumWords &&
      findUncleanSourceIssues(cleaned).length === 0
    ) {
      gutenbergCache.set(cacheKey, cleaned);
      if (data.traceNote) gutenbergTraceNotes.set(cacheKey, data.traceNote);
      return { excerpt: cleaned, traceNote: data.traceNote };
    }
    if (mode === 'extensive' && words > 0 && words < 150 && !extensiveFallback) {
      return { excerpt: cleaned, traceNote: data.traceNote };
    }
    return fallbackResult(
      data.traceNote || 'The live archive extract did not pass narrative text validation.'
    );
  } catch {
    return fallbackResult(
      'The live archive extract could not be fetched; a verified excerpt was used when available.'
    );
  }
}

interface GutendexBook {
  id: number;
  title: string;
  authors?: Array<{ name: string }>;
  subjects?: string[];
  formats?: Record<string, string>;
}

function selectPlainTextUrl(formats?: Record<string, string>): string {
  if (!formats) return '';
  return (
    formats['text/plain; charset=utf-8'] ||
    formats['text/plain; charset=us-ascii'] ||
    formats['text/plain'] ||
    Object.entries(formats).find(([k]) => k.startsWith('text/plain'))?.[1] ||
    ''
  );
}

export async function fetchPublicArchiveCatalog(params: {
  page?: number;
  topic?: string;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
}): Promise<{ items: AudiobookOption[]; totalAvailable: number; status?: string }> {
  const { page = 1, topic = '', cefrLevel, mode } = params;
  const query = new URLSearchParams({ page: String(page), topic: topic.trim() });

  const searchProvider = async (provider: 'gutenberg' | 'librivox') => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`/api/${provider}/search?${query}`, {
        signal: controller.signal,
      });
      const data = (await res.json()) as {
        books?: Array<{
          id?: string | number;
          title?: string;
          author?: string;
          description?: string;
          excerptText?: string;
          audioUrl?: string;
          textUrl?: string;
          illustrationUrl?: string;
          sourceLabel?: string;
          sourceType?: 'gutenberg' | 'librivox';
          subjects?: string[];
          formats?: Record<string, string>;
        }>;
        totalAvailable?: number;
      };
      if (!res.ok) {
        throw new Error(`${provider === 'gutenberg' ? 'Project Gutenberg' : 'LibriVox'} search failed.`);
      }
      const books = (data.books ?? []).slice(0, 10);
      if (books.length === 0) {
        throw new Error(`No ${provider === 'gutenberg' ? 'Project Gutenberg' : 'LibriVox'} titles found.`);
      }

      const items = books.map((book): AudiobookOption => {
        const id = `${provider}_${book.id ?? book.title ?? 'archive'}`;
        const author = book.author || 'Public Domain';
        const textUrl = book.textUrl || selectPlainTextUrl(book.formats);
        const subject =
          book.subjects?.[0]?.split('--')[0]?.trim() || 'Classic Literature & Storytelling';
        const description =
          book.description ||
          (provider === 'gutenberg'
            ? `Public-domain English text from Project Gutenberg about ${subject}.`
            : 'Public-domain audiobook from LibriVox.');
        return {
          id,
          title: book.title || 'Public Domain Classic',
          author,
          cefrLevel,
          mode,
          durationMinutes: mode === 'extensive' ? 6 : 3,
          audioUrl: book.audioUrl || '',
          textUrl,
          illustrationUrl:
            book.illustrationUrl ||
            book.formats?.['image/jpeg'] ||
            '',
          sourceLabel: book.sourceLabel || (provider === 'gutenberg' ? 'Project Gutenberg' : 'LibriVox Public Domain'),
          sourceType: provider,
          attribution: provider === 'gutenberg' ? 'Project Gutenberg Public Domain Text' : 'LibriVox Public Domain Audio',
          description,
          excerptText: book.excerptText || '',
          topicMatch: subject,
        };
      });
      const itemsWithText = await Promise.all(items.map(async (item) => {
        const modeFallback =
          mode === 'extensive'
            ? getExtensivePublicDomainExcerpt(item)
            : item.excerptText || getVerifiedClassicExcerpt(item);
        const serverExcerpt = sanitizeSourceText(item.excerptText || '');
        const serverWords = countPassageWords(serverExcerpt);
        const serverExcerptUsable =
          serverExcerpt.length >= 80 &&
          (mode === 'extensive' ? serverWords >= 150 : true) &&
          findUncleanSourceIssues(serverExcerpt).length === 0;

        let finalExcerpt = '';
        if (!item.textUrl) {
          finalExcerpt = serverExcerptUsable ? serverExcerpt : modeFallback;
        } else if (serverExcerptUsable) {
          finalExcerpt = serverExcerpt;
        } else {
          const fetched = await fetchGutenbergExcerptWithTrace(
            item.textUrl,
            cefrLevel,
            mode,
            item.title
          );
          const excerpt = cleanGutenbergRawText(fetched.excerpt, mode);
          const excerptWords = countPassageWords(excerpt);
          const minimumWords = mode === 'extensive' ? 150 : 120;
          if (
            excerpt.length >= 80 &&
            excerptWords >= minimumWords &&
            findUncleanSourceIssues(excerpt).length === 0
          ) {
            finalExcerpt = excerpt;
          } else if (mode === 'extensive' && excerptWords > 0 && excerptWords < 150) {
            finalExcerpt = excerpt;
          } else {
            finalExcerpt = modeFallback;
          }
        }

        if (!finalExcerpt && mode === 'extensive' && item.sourceType === 'librivox') {
          const blurb = sanitizeSourceText(item.excerptText || item.description || '');
          if (blurb && findUncleanSourceIssues(blurb).length === 0) {
            finalExcerpt = truncateAtSentenceBoundary(blurb, 600);
          }
        }

        const finalWords = countPassageWords(finalExcerpt);
        return {
          ...item,
          excerptText: finalExcerpt,
          durationMinutes:
            mode === 'extensive' && finalWords > 0
              ? estimateListeningMinutes(finalWords)
              : item.durationMinutes,
        };
      }));
      const readableItems = itemsWithText.filter(
        (item) => item.excerptText.trim().split(/\s+/).filter(Boolean).length > 0
      );
      return { items: readableItems, totalAvailable: data.totalAvailable ?? 75000, provider };
    } finally {
      clearTimeout(timer);
    }
  };

  const attempts = [
    searchProvider('gutenberg').catch((error: unknown) => {
      throw new Error(
        error instanceof Error && error.name === 'AbortError'
          ? 'Project Gutenberg search timed out.'
          : error instanceof Error
            ? error.message
            : 'Project Gutenberg search failed.'
      );
    }),
    searchProvider('librivox').catch((error: unknown) => {
      throw new Error(
        error instanceof Error && error.name === 'AbortError'
          ? 'LibriVox search timed out.'
          : error instanceof Error
            ? error.message
            : 'LibriVox search failed.'
      );
    }),
  ];

  try {
    const result = await Promise.any(attempts);
    const status =
      result.items.length === 0
        ? 'No public-domain books matched. Try another topic or click Retry.'
        : undefined;
    return { items: result.items, totalAvailable: result.totalAvailable, status };
  } catch {
    return {
      items: [],
      totalAvailable: 75000,
      status: 'No public-domain books loaded right now. Click Retry to search again.',
    };
  }
}

const neuralAudioCache = new Map<string, string>();

export async function getOrCreateNeuralAudioUrl(
  text: string,
  voice: NarratorVoiceName,
  cefrLevel: CefrLevel
): Promise<string | null> {
  const cleanText = String(text ?? '').trim().slice(0, 2200);
  if (!cleanText) return null;
  const cacheKey = `${voice}|${cefrLevel}|${cleanText}`;
  const cached = neuralAudioCache.get(cacheKey);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch('/api/gemini/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cleanText, voiceName: voice, cefrLevel }),
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { audioDataUrl?: string | null };
    const url = typeof data.audioDataUrl === 'string' && data.audioDataUrl.startsWith('data:audio/')
      ? data.audioDataUrl
      : null;
    if (url) {
      if (neuralAudioCache.size >= 20) {
        const oldest = neuralAudioCache.keys().next().value;
        if (oldest) neuralAudioCache.delete(oldest);
      }
      neuralAudioCache.set(cacheKey, url);
    }
    return url;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function buildSentenceContextGloss(text: string, term: string): string {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const matcher = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  const matchSentence = sentences.find((sentence) => matcher.test(sentence));
  if (!matchSentence) {
    return `Listen for “${term}” in this passage.`;
  }
  const maxLen = 115;
  let snippet = matchSentence;
  if (snippet.length > maxLen) {
    const cut = snippet.slice(0, maxLen);
    const lastSpace = cut.lastIndexOf(' ');
    snippet = `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim()}…`;
  }
  return `In context: “${snippet}”`;
}

export function extractKeyVocabulary(
  text: string,
  maxItems = 4
): Array<{ term: string; definition: string }> {
  const stopWords = new Set([
    'about', 'above', 'across', 'after', 'again', 'against', 'almost', 'alone', 'along',
    'already', 'although', 'always', 'among', 'another', 'anyone', 'anything', 'anyway',
    'around', 'asked', 'became', 'because', 'become', 'before', 'began', 'behind', 'being',
    'below', 'beneath', 'beside', 'better', 'between', 'beyond', 'called', 'cannot', 'closed',
    'coming', 'could', 'during', 'either', 'enough', 'every', 'everyone', 'everything', 'except',
    'first', 'found', 'further', 'getting', 'going', 'great', 'having', 'heard', 'herself',
    'himself', 'however', 'inside', 'instead', 'itself', 'known', 'large', 'later', 'little',
    'living', 'looked', 'looking', 'making', 'matter', 'might', 'moment', 'money', 'morning',
    'mostly', 'mother', 'father', 'myself', 'nearly', 'neither', 'never', 'nothing', 'often',
    'opened', 'other', 'others', 'outside', 'passed', 'people', 'perhaps', 'place', 'places',
    'please', 'point', 'pretty', 'professor', 'quite', 'rather', 'really', 'replied', 'right',
    'saying', 'second', 'seems', 'several', 'shall', 'should', 'since', 'small', 'someone',
    'something', 'sometimes', 'somewhere', 'started', 'still', 'stood', 'story', 'taking',
    'talking', 'their', 'theirs', 'there', 'therefore', 'these', 'thing', 'things', 'think',
    'thinking', 'those', 'though', 'thought', 'three', 'through', 'times', 'today', 'together',
    'toward', 'towards', 'turned', 'under', 'until', 'using', 'usually', 'walked', 'wanted',
    'water', 'where', 'whereas', 'whether', 'which', 'while', 'whole', 'whose', 'within',
    'without', 'women', 'would', 'years', 'young', 'yourself',
  ]);

  const properNouns = new Set<string>();
  const tokenRegex = /([A-Za-z][A-Za-z'-]*)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(text)) !== null) {
    const word = match[1];
    if (!/^[A-Z]/.test(word)) continue;
    const before = text.slice(0, match.index);
    const atSentenceStart =
      before.trim().length === 0 || /(?:[.!?]["'”’)]?\s*|\n\s*|["“‘])$/.test(before);
    if (!atSentenceStart) {
      properNouns.add(word.toLowerCase());
    }
  }

  const words = text
    .replace(/[^a-zA-Z\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => {
      const lower = w.toLowerCase();
      if (lower.length < 6) return false;
      if (stopWords.has(lower)) return false;
      if (properNouns.has(lower)) return false;
      if (isProperNounToken(w, text)) return false;
      if (/^[A-Z]/.test(w) && /^[A-Z][a-z]+$/.test(w) && text.indexOf(lower) === -1) {
        return false;
      }
      return true;
    });

  const unique: string[] = [];
  for (const w of words) {
    const lower = w.toLowerCase();
    if (!unique.some((u) => u.toLowerCase() === lower)) {
      unique.push(lower);
    }
    if (unique.length >= maxItems) break;
  }

  return unique.map((term) => ({
    term,
    definition: buildSentenceContextGloss(text, term),
  }));
}

function buildActivitiesFromPassage(
  passage: AudiobookOption,
  cefrLevel: CefrLevel,
  types: ActivityType[]
): ActivityBlock[] {
  const sentences = passage.excerptText
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).length >= 5);

  const firstSentence = sentences[0] || passage.excerptText;
  const secondSentence = sentences[1] || firstSentence;

  return types.map((type, index) => {
    if (type === 'cloze') {
      const words = secondSentence.split(/\s+/);
      const targetIdx = Math.min(Math.max(2, Math.floor(words.length / 2)), words.length - 1);
      const targetWord = words[targetIdx].replace(/[^a-zA-Z'-]/g, '') || 'listen';
      const blanked = words
        .map((w, i) => (i === targetIdx ? '________' : w))
        .join(' ');
      return {
        id: `act_cloze_${index}_${Date.now()}`,
        type: 'cloze',
        title: `Focused Gap-Fill (${cefrLevel})`,
        instructions: 'Listen closely and fill in the missing word.',
        prompt: blanked,
        clozeItems: [
          {
            id: `cloze_item_${index}_${Date.now()}`,
            sentenceWithBlank: blanked,
            answer: targetWord,
          },
        ],
      };
    }

    if (type === 'gist') {
      return {
        id: `act_gist_${index}_${Date.now()}`,
        type: 'gist',
        title: `Global Gist Summary (${cefrLevel})`,
        instructions: `In 1–2 sentences, summarize the main message of "${passage.title}".`,
        prompt: `What is the central focus of "${passage.title}"?`,
      };
    }

    if (type === 'mainIdea') {
      return {
        id: `act_main_${index}_${Date.now()}`,
        type: 'mainIdea',
        title: `Main Idea & Supporting Detail`,
        instructions: `Identify the primary claim or event and one supporting detail from the passage.`,
        prompt: `Explain the main idea of "${passage.title}" in your own words.`,
        sampleKeyPoint: firstSentence,
      };
    }

    if (type === 'custom') {
      return {
        id: `act_inference_${index}_${Date.now()}`,
        type: 'custom',
        title: `Pragmatic & Contextual Inference`,
        instructions: 'Infer the speaker’s or narrator’s perspective from the tone and details.',
        prompt: `What can you infer about the perspective in "${passage.title}"? Support your answer with evidence.`,
      };
    }

    if (type === 'reflection') {
      return {
        id: `act_ref_${index}_${Date.now()}`,
        type: 'reflection',
        title: `Personal & Critical Reflection`,
        instructions: `Connect a theme from "${passage.title}" (${passage.topicMatch}) to your own experience or studies.`,
        prompt: `Share a short reflection (2–3 sentences).`,
      };
    }

    return {
      id: `act_comp_${index}_${Date.now()}`,
      type: 'comprehension',
      title: `Detail Comprehension Check (${cefrLevel})`,
      instructions: `Based on the passage, explain what happens first and why it matters.`,
      questions: [
        {
          id: `detail_${index}_${Date.now()}`,
          format: 'short_answer',
          question: `According to "${passage.title}", what key point is established at the beginning?`,
          correctAnswer: firstSentence,
        },
      ],
    };
  });
}

export async function coDesignLessonWithAgent(params: {
  passage: AudiobookOption;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
  topic?: string;
  teacherPrompt?: string;
  targetStage?: 'pre' | 'post' | 'both';
  chatHistory: Array<{ role: 'teacher' | 'agent'; text: string }>;
  currentPreListening?: PreListeningPlan;
  currentActivities?: ActivityBlock[];
  selectedActivityTypes?: ActivityType[];
}): Promise<{
  preListening: PreListeningPlan;
  preListeningEnabled: boolean;
  activities: ActivityBlock[];
  recommendedActivityTypes: ActivityType[];
  agentReply: string;
  quickOptions: string[];
}> {
  const {
    passage,
    cefrLevel,
    mode,
    teacherPrompt = '',
    targetStage = 'both',
    currentPreListening,
    currentActivities,
    selectedActivityTypes = ['comprehension', 'cloze', 'gist'],
  } = params;

  const lowerPrompt = teacherPrompt.toLowerCase();
  const skipPre = /\b(skip|no pre|disable|without warm|turn off|none)\b/.test(lowerPrompt);

  let nextTypes: ActivityType[] = [...selectedActivityTypes];
  if (targetStage !== 'pre' && teacherPrompt.trim()) {
    const inferred: ActivityType[] = [];
    if (/\b(comprehension|detail|question)\b/.test(lowerPrompt)) inferred.push('comprehension');
    if (/\b(cloze|gap|blank|dictation|connected)\b/.test(lowerPrompt)) inferred.push('cloze');
    if (/\b(gist|summary|overview)\b/.test(lowerPrompt)) inferred.push('gist');
    if (/\b(main idea|claim|argument)\b/.test(lowerPrompt)) inferred.push('mainIdea');
    if (/\b(infer|imply|tone|attitude)\b/.test(lowerPrompt)) inferred.push('custom');
    if (/\b(reflect|opinion|discuss|personal)\b/.test(lowerPrompt)) inferred.push('reflection');
    if (inferred.length > 0) {
      nextTypes = inferred;
    }
  }

  const vocab = extractKeyVocabulary(passage.excerptText);
  const preListening: PreListeningPlan =
    targetStage === 'post' && currentPreListening
      ? currentPreListening
      : {
          enabled: !skipPre,
          strategy: skipPre ? 'Disabled' : 'Vocabulary Priming + Schema Activation',
          title: `Pre-Listening Warm-Up · ${passage.title}`,
          prompt: `Before listening to "${passage.title}" (${cefrLevel} ${mode}), preview the key terms below and predict two ideas the speaker will cover.${
            /\b(weak forms|connected speech|reduced forms)\b/i.test(teacherPrompt)
              ? ' Notice how short function words connect to the stressed words.'
              : ''
          }`,
          keyVocabulary: vocab,
          ...(teacherPrompt.trim() ? { teacherIdeas: teacherPrompt.trim() } : {}),
        };

  const activities =
    targetStage === 'pre' && currentActivities && currentActivities.length > 0
      ? currentActivities
      : buildActivitiesFromPassage(passage, cefrLevel, nextTypes);

  const agentReply =
    targetStage === 'pre'
      ? skipPre
        ? 'Pre-listening warm-up has been disabled so learners jump straight into the audio.'
        : `Updated Stage 1 pre-listening scaffolds for "${passage.title}" (CEFR ${cefrLevel}) with ${vocab.length} fallback cues (click Retry for AI definitions).`
      : `Generated ${activities.length} CEFR ${cefrLevel} post-listening task(s) (${nextTypes.join(', ')}) aligned to "${passage.title}".`;

  const quickOptions =
    targetStage === 'pre'
      ? [...PRE_LISTENING_QUICK_OPTIONS]
      : [...POST_LISTENING_QUICK_OPTIONS];

  return {
    preListening,
    preListeningEnabled: !skipPre,
    activities,
    recommendedActivityTypes: nextTypes,
    agentReply,
    quickOptions,
  };
}

export interface GroundedStrengthsInput {
  assignment?: {
    id?: string;
    teacherId?: string;
    title?: string;
    author?: string;
    cefrLevel?: CefrLevel;
    mode?: ListeningMode;
    topic?: string;
    activities?: ActivityBlock[];
  };
  submission?: {
    id?: string;
    assignmentId?: string;
    teacherId?: string;
    studentId?: string;
    studentName?: string;
    mode?: ListeningMode;
    replayCount?: number;
    fullReplayCount?: number;
    sentenceLoopCount?: number;
    sentenceReplayCounts?: Record<string, number>;
    slowSpeedSelections?: number;
    playbackSpeedUsed?: number;
    minutesListened?: number;
    audioProgressPercent?: number;
    transcriptUsed?: boolean;
    hintUnlocked?: boolean;
    transcriptHintAllowed?: boolean;
    autoScore?: number;
    openResponseGrades?: Array<{
      id?: string;
      mastered: boolean;
      misconceptionTag: string;
      targetedHint: string;
    }>;
    answers?: {
      comprehension?: Record<string, string>;
      cloze?: Record<string, string>;
      gist?: string;
      mainIdea?: string;
      reflection?: string;
      custom?: Record<string, string>;
    };
  };
  responses?: Record<string, string>;
  scorePercent?: number;
  replayCount?: number;
  fullReplayCount?: number;
  sentenceLoopCount?: number;
  sentenceReplayCounts?: Record<string, number>;
  slowSpeedSelections?: number;
  playbackSpeedUsed?: number;
  audioProgressPercent?: number;
  transcriptUsed?: boolean;
}

interface ObjectiveBreakdown {
  compTotal: number;
  compCorrect: number;
  clozeTotal: number;
  clozeCorrect: number;
  total: number;
  correct: number;
}

function normalizeCheckAnswer(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]{}]/g, '')
    .replace(/\s+/g, ' ');
}

function computeObjectiveBreakdown(input: GroundedStrengthsInput): ObjectiveBreakdown {
  const activities = input.assignment?.activities ?? [];
  const subAnswers = input.submission?.answers;
  const flatResponses = input.responses ?? {};

  let compTotal = 0;
  let compCorrect = 0;
  let clozeTotal = 0;
  let clozeCorrect = 0;

  for (const block of activities) {
    if (block.type === 'comprehension' && block.questions) {
      for (const q of block.questions) {
        if (q.format === 'multiple_choice' && q.correctAnswer) {
          compTotal += 1;
          const raw = subAnswers?.comprehension?.[q.id] ?? flatResponses[q.id] ?? '';
          if (normalizeCheckAnswer(raw) === normalizeCheckAnswer(q.correctAnswer)) {
            compCorrect += 1;
          }
        }
      }
    }
    if (block.type === 'cloze' && block.clozeItems) {
      for (const item of block.clozeItems) {
        if (item.answer) {
          clozeTotal += 1;
          const raw = subAnswers?.cloze?.[item.id] ?? flatResponses[item.id] ?? '';
          if (normalizeCheckAnswer(raw) === normalizeCheckAnswer(item.answer)) {
            clozeCorrect += 1;
          }
        }
      }
    }
  }

  return {
    compTotal,
    compCorrect,
    clozeTotal,
    clozeCorrect,
    total: compTotal + clozeTotal,
    correct: compCorrect + clozeCorrect,
  };
}

function hasSubmittedAnyResponse(input: GroundedStrengthsInput): boolean {
  const subAnswers = input.submission?.answers;
  if (subAnswers) {
    const pools = [
      ...Object.values(subAnswers.comprehension ?? {}),
      ...Object.values(subAnswers.cloze ?? {}),
      ...Object.values(subAnswers.custom ?? {}),
      subAnswers.gist ?? '',
      subAnswers.mainIdea ?? '',
      subAnswers.reflection ?? '',
    ];
    if (pools.some((v) => String(v ?? '').trim().length > 0)) return true;
  }
  if (input.responses) {
    if (Object.values(input.responses).some((v) => String(v ?? '').trim().length > 0)) {
      return true;
    }
  }
  return false;
}

function resolveRubricItemLabel(
  itemId: string | undefined,
  activities: ActivityBlock[]
): string {
  if (!itemId) return 'open-ended response';
  for (const act of activities) {
    if (act.id === itemId) return act.title || act.type;
    const q = act.questions?.find((item) => item.id === itemId);
    if (q) return q.question.length > 52 ? `${q.question.slice(0, 49).trim()}…` : q.question;
  }
  if (itemId === 'gist') return 'gist summary';
  if (itemId === 'mainIdea') return 'main idea response';
  if (itemId === 'reflection') return 'reflection note';
  return 'open-ended response';
}

export function buildGroundedStrengths(input: GroundedStrengthsInput): string[] {
  const strengths: string[] = [];
  const audioProgress =
    typeof input.audioProgressPercent === 'number'
      ? input.audioProgressPercent
      : typeof input.submission?.audioProgressPercent === 'number'
        ? input.submission.audioProgressPercent
        : undefined;

  // 1. Listening completion: ONLY cite if audio progress >= 85%
  if (typeof audioProgress === 'number' && Number.isFinite(audioProgress) && audioProgress >= 85) {
    const clamped = Math.min(100, Math.round(audioProgress));
    strengths.push(`Played ${clamped}% of the listening recording.`);
  }

  // 2. Comprehension strengths: ONLY cite specific skills/items with score >= 70% or rubric mastered: true
  const breakdown = computeObjectiveBreakdown(input);
  const scorePercent =
    typeof input.scorePercent === 'number'
      ? input.scorePercent
      : typeof input.submission?.autoScore === 'number' && input.submission.autoScore >= 0
        ? input.submission.autoScore
        : undefined;

  let citedSpecificObjective = false;
  if (breakdown.compTotal > 0) {
    const compPct = Math.round((breakdown.compCorrect / breakdown.compTotal) * 100);
    if (compPct >= 70) {
      strengths.push(
        `Answered ${breakdown.compCorrect}/${breakdown.compTotal} comprehension check(s) correctly (${compPct}%).`
      );
      citedSpecificObjective = true;
    }
  }
  if (breakdown.clozeTotal > 0) {
    const clozePct = Math.round((breakdown.clozeCorrect / breakdown.clozeTotal) * 100);
    if (clozePct >= 70) {
      strengths.push(
        `Completed ${breakdown.clozeCorrect}/${breakdown.clozeTotal} cloze blank(s) accurately (${clozePct}%).`
      );
      citedSpecificObjective = true;
    }
  }
  if (!citedSpecificObjective && breakdown.total === 0 && typeof scorePercent === 'number' && scorePercent >= 70) {
    strengths.push(`Scored ${Math.round(scorePercent)}% on objective post-listening checks.`);
  }

  const activities = input.assignment?.activities ?? [];
  const masteredGrades = (input.submission?.openResponseGrades ?? []).filter(
    (g) => g && g.mastered === true
  );
  for (const grade of masteredGrades.slice(0, 2)) {
    const label = resolveRubricItemLabel(grade.id, activities);
    strengths.push(`Mastered "${label}" based on the open-response rubric.`);
  }

  // 3. Persistence / strategy use: ONLY cite if actual replay/scaffolding telemetry supports it
  const hasAnswer = hasSubmittedAnyResponse(input);
  const sentenceLoops = input.sentenceLoopCount ?? input.submission?.sentenceLoopCount ?? 0;
  const segCounts = Object.values(
    input.sentenceReplayCounts ?? input.submission?.sentenceReplayCounts ?? {}
  ).filter((n) => Number.isFinite(n) && n > 0);
  const maxSegReplay = segCounts.length > 0 ? Math.max(...segCounts) : 0;
  const fullReplays =
    input.fullReplayCount ??
    input.submission?.fullReplayCount ??
    input.replayCount ??
    input.submission?.replayCount ??
    0;
  const slowCount = input.slowSpeedSelections ?? input.submission?.slowSpeedSelections ?? 0;
  const speedUsed = input.playbackSpeedUsed ?? input.submission?.playbackSpeedUsed ?? 1;
  const transcriptUsed = Boolean(
    input.transcriptUsed ?? input.submission?.transcriptUsed ?? false
  );

  if (maxSegReplay >= 2) {
    strengths.push(`Replayed a difficult segment ${maxSegReplay} times to check details.`);
  } else if (sentenceLoops >= 2) {
    strengths.push(`Used ${sentenceLoops} targeted sentence loops to re-listen to key lines.`);
  } else if (fullReplays >= 2 && hasAnswer) {
    strengths.push(`Replayed the full recording ${fullReplays} times while working on answers.`);
  }

  if (transcriptUsed && hasAnswer) {
    strengths.push('Checked the transcript before finalizing responses.');
  } else if (slowCount >= 1 && speedUsed < 1 && hasAnswer) {
    strengths.push(`Slowed playback to ${speedUsed}x to catch specific phrasing.`);
  }

  return strengths;
}

export function buildEmptyStrengthsNotice(input: GroundedStrengthsInput): string {
  const audioProgress =
    typeof input.audioProgressPercent === 'number'
      ? input.audioProgressPercent
      : typeof input.submission?.audioProgressPercent === 'number'
        ? input.submission.audioProgressPercent
        : undefined;

  const breakdown = computeObjectiveBreakdown(input);
  const scorePercent =
    typeof input.scorePercent === 'number'
      ? input.scorePercent
      : typeof input.submission?.autoScore === 'number' && input.submission.autoScore >= 0
        ? input.submission.autoScore
        : undefined;

  const audioPart =
    typeof audioProgress === 'number' && Number.isFinite(audioProgress)
      ? audioProgress >= 85
        ? `Audio progress reached ${Math.min(100, Math.round(audioProgress))}%`
        : audioProgress > 0
          ? `Audio was only partially played (${Math.round(audioProgress)}%)`
          : 'Audio playback was not recorded (0%)'
      : 'Audio completion was not recorded';

  const grades = input.submission?.openResponseGrades ?? [];
  const masteredCount = grades.filter((g) => g.mastered === true).length;

  let checkPart = 'no post-listening items met the mastery threshold yet';
  if (breakdown.total > 0) {
    checkPart = `${breakdown.correct}/${breakdown.total} post-listening checks were correct`;
  } else if (typeof scorePercent === 'number') {
    checkPart = `objective score was ${Math.round(scorePercent)}% (below the 70% threshold)`;
  } else if (grades.length > 0) {
    checkPart = `${masteredCount}/${grades.length} open-response rubric items were marked mastered`;
  }

  return `${audioPart} and ${checkPart}.`;
}

export async function generateSlaDiagnosticDraft(
  params: GroundedStrengthsInput & {
    student?: {
      displayName?: string;
      cefrLevel?: CefrLevel;
    };
  }
): Promise<
  FeedbackDraft & {
    summary: string;
    overallSummary: string;
    areasForGrowth: string[];
    bottlenecks: string[];
    recommendedCefr: CefrLevel;
    nextSteps: string[];
    pedagogicalFeedback: string;
  }
> {
  const title = params?.assignment?.title ?? 'Listening Passage';
  const targetCefr: CefrLevel =
    params?.assignment?.cefrLevel ?? params?.student?.cefrLevel ?? 'B1';
  const mode: ListeningMode =
    params?.assignment?.mode ?? params?.submission?.mode ?? 'intensive';
  const studentName =
    params?.submission?.studentName ?? params?.student?.displayName ?? 'Learner';
  const fullReplays =
    params?.fullReplayCount ??
    params?.submission?.fullReplayCount ??
    params?.replayCount ??
    params?.submission?.replayCount ??
    0;
  const audioProgress =
    typeof params?.audioProgressPercent === 'number'
      ? params.audioProgressPercent
      : typeof params?.submission?.audioProgressPercent === 'number'
        ? params.submission.audioProgressPercent
        : undefined;
  const transcriptUsed = Boolean(
    params?.transcriptUsed ?? params?.submission?.transcriptUsed ?? false
  );
  const breakdown = computeObjectiveBreakdown(params);
  const score =
    typeof params?.scorePercent === 'number'
      ? params.scorePercent
      : typeof params?.submission?.autoScore === 'number' && params.submission.autoScore >= 0
        ? params.submission.autoScore
        : undefined;

  const strengths = buildGroundedStrengths(params);
  const emptyReason = buildEmptyStrengthsNotice(params);

  const areasForGrowth: string[] = [];
  if (typeof audioProgress === 'number' && audioProgress < 85) {
    areasForGrowth.push(
      `Listen through at least 85% of "${title}" before submitting (currently ${Math.round(audioProgress)}%).`
    );
  }
  if (breakdown.total > 0 && breakdown.correct < breakdown.total) {
    areasForGrowth.push(
      `Review the missed post-listening items (${breakdown.correct}/${breakdown.total} correct) and point to exact words from the recording.`
    );
  } else if (typeof score === 'number' && score < 70) {
    areasForGrowth.push(
      `Objective accuracy was ${Math.round(score)}%—replay the relevant segment and verify specific details.`
    );
  }
  const unmasteredGrades = (params?.submission?.openResponseGrades ?? []).filter(
    (g) => g && g.mastered === false
  );
  if (unmasteredGrades.length > 0 && unmasteredGrades[0].targetedHint) {
    areasForGrowth.push(unmasteredGrades[0].targetedHint);
  }
  if (fullReplays > 2) {
    areasForGrowth.push(
      'Practice catching word boundaries and reduced forms on the first two listens.'
    );
  }
  if (transcriptUsed) {
    areasForGrowth.push(
      'Try one first listen without the transcript before checking wording.'
    );
  }
  if (areasForGrowth.length === 0) {
    areasForGrowth.push(
      `On your next listen, cite one exact phrase from "${title}" to back up your answer.`
    );
  }

  const nextSteps = [
    typeof audioProgress === 'number' && audioProgress < 85
      ? `Play "${title}" through to the end before retrying the questions.`
      : `Re-listen to one challenging sentence from "${title}" without pausing.`,
    `Review 3–4 target words from "${title}" in context.`,
  ];

  const summary =
    strengths.length === 0
      ? `${studentName}'s submission for "${title}" (CEFR ${targetCefr} · ${mode}) does not show mastery strengths yet. ${emptyReason}`
      : `${studentName}'s submission for "${title}" (CEFR ${targetCefr} · ${mode}): ${strengths[0]}${
          typeof score === 'number' ? ` Objective score: ${Math.round(score)}%.` : ''
        } Next, focus on the growth items below.`;

  const now = new Date().toISOString();
  const recommendTranscriptHint =
    (typeof score === 'number' && score < 70) ||
    (breakdown.total > 0 && breakdown.correct / breakdown.total < 0.7) ||
    unmasteredGrades.length > 0;

  return {
    submissionId: params?.submission?.id ?? '',
    assignmentId: params?.submission?.assignmentId ?? params?.assignment?.id ?? '',
    teacherId: params?.submission?.teacherId ?? params?.assignment?.teacherId ?? '',
    studentId: params?.submission?.studentId ?? '',
    draftFeedback: summary,
    strengths,
    growthAreas: areasForGrowth,
    recommendTranscriptHint,
    transcriptHintReason: recommendTranscriptHint
      ? 'Unlocking the transcript can help verify exact phrasing for missed checks.'
      : '',
    nextStepRecommendation: {
      title,
      author: params?.assignment?.author ?? 'Studio',
      cefrLevel: targetCefr,
      mode,
      topic: params?.assignment?.topic ?? 'Listening fluency',
      rationale: nextSteps.join(' '),
    },
    status: 'pending_review',
    createdAt: now,
    updatedAt: now,
    summary,
    overallSummary: summary,
    areasForGrowth,
    bottlenecks: areasForGrowth,
    recommendedCefr: targetCefr,
    nextSteps,
    pedagogicalFeedback: summary,
  };
}

export async function lookupContextualWordDefinition(
  wordOrParams:
    | string
    | { word: string; context?: string; sentence?: string; cefrLevel?: CefrLevel },
  contextArg?: string,
  cefrArg?: CefrLevel
): Promise<{
  word: string;
  phonetic: string;
  partOfSpeech: string;
  definition: string;
  meaning: string;
  contextualMeaning: string;
  example: string;
  cefrLevel: CefrLevel;
}> {
  const rawWord =
    typeof wordOrParams === 'string' ? wordOrParams : wordOrParams?.word ?? '';
  const cleanWord = rawWord.replace(/^[^a-zA-Z'-]+|[^a-zA-Z'-]+$/g, '').trim();
  const contextSentence =
    typeof wordOrParams === 'string'
      ? contextArg ?? ''
      : wordOrParams?.context ?? wordOrParams?.sentence ?? '';
  const level: CefrLevel =
    typeof wordOrParams === 'string'
      ? cefrArg ?? 'B1'
      : wordOrParams?.cefrLevel ?? 'B1';

  let phonetic = '';
  let partOfSpeech = 'vocabulary';
  let definition = `Key word used in context: "${contextSentence || cleanWord}".`;
  let example = contextSentence || `Listen to how "${cleanWord}" is used in the passage.`;

  if (cleanWord) {
    try {
      const glossRes = await fetch('/api/gemini/gloss', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          word: cleanWord,
          sentence: contextSentence,
          cefrLevel: level,
        }),
      });
      if (glossRes.ok) {
        const glossData = (await glossRes.json()) as {
          word?: string;
          pos?: string;
          partOfSpeech?: string;
          definition?: string;
          example?: string;
        };
        if (glossData && typeof glossData.definition === 'string' && glossData.definition.trim()) {
          const defText = glossData.definition.trim();
          const exText =
            typeof glossData.example === 'string' && glossData.example.trim()
              ? glossData.example.trim()
              : example;
          return {
            word: glossData.word?.trim() || cleanWord || rawWord,
            phonetic,
            partOfSpeech:
              glossData.pos?.trim() || glossData.partOfSpeech?.trim() || partOfSpeech,
            definition: defText,
            meaning: defText,
            contextualMeaning: defText,
            example: exText,
            cefrLevel: level,
          };
        }
      }
    } catch {
      // Fall back to dictionary lookup below
    }

    try {
      const res = await fetch(
        `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(
          cleanWord.toLowerCase()
        )}`
      );
      if (res.ok) {
        const entries = await res.json();
        const first = entries?.[0];
        const firstMeaning = first?.meanings?.[0];
        const firstDef = firstMeaning?.definitions?.[0];
        if (first?.phonetic) phonetic = first.phonetic;
        if (firstMeaning?.partOfSpeech) partOfSpeech = firstMeaning.partOfSpeech;
        if (firstDef?.definition) definition = firstDef.definition;
        if (firstDef?.example) example = firstDef.example;
      }
    } catch {
      // Keep contextual fallback
    }
  }

  return {
    word: cleanWord || rawWord,
    phonetic,
    partOfSpeech,
    definition,
    meaning: definition,
    contextualMeaning: definition,
    example,
    cefrLevel: level,
  };
}

export async function collaborateFeedbackDraft(
  paramsOrPrompt?:
    | string
    | {
        assignment?: {
          id?: string;
          teacherId?: string;
          title?: string;
          cefrLevel?: CefrLevel;
          mode?: ListeningMode;
        };
        submission?: {
          id?: string;
          studentId?: string;
          studentName?: string;
          audioProgressPercent?: number;
          replayCount?: number;
          sentenceLoopCount?: number;
          playbackSpeedUsed?: number;
          minutesListened?: number;
          autoScore?: number;
        };
        student?: { displayName?: string; cefrLevel?: CefrLevel };
        chatHistory?: Array<{ role: string; text: string }>;
        teacherPrompt?: string;
        teacherMessage?: string;
        prompt?: string;
        message?: string;
        selectedChipIds?: string[];
        telemetry?: EvidenceTelemetry;
        currentDraft?: FeedbackDraft | string;
        currentFeedback?: string;
        draft?: FeedbackDraft | string;
        scorePercent?: number;
        diagnostic?: { summary?: string; overallSummary?: string; areasForGrowth?: string[] };
      },
  currentDraftArg?: FeedbackDraft | string
): Promise<{
  draft: string;
  feedback: string;
  feedbackDraft: string;
  revisedDraft: string;
  updatedDraft: FeedbackDraft;
  agentReply: string;
  reply: string;
  quickOptions: string[];
  suggestions: string[];
  updatedAt: string;
}> {
  const obj = typeof paramsOrPrompt === 'object' && paramsOrPrompt !== null ? paramsOrPrompt : {};
  const selectedChipIds = Array.isArray(obj.selectedChipIds) ? obj.selectedChipIds : [];
  const rawInstruction =
    typeof paramsOrPrompt === 'string'
      ? paramsOrPrompt.trim()
      : toTrimmedString(obj.teacherPrompt ?? obj.teacherMessage ?? obj.prompt ?? obj.message ?? '');
  const instruction =
    selectedChipIds.length > 0
      ? composeFeedbackSteeringPrompt(selectedChipIds, rawInstruction)
      : rawInstruction;
  const draftInput =
    typeof paramsOrPrompt === 'string'
      ? currentDraftArg
      : (obj.currentDraft ?? obj.currentFeedback ?? obj.draft ?? '');
  const existingDraft = toTrimmedString(draftInput);
  const existingDraftObj =
    draftInput && typeof draftInput === 'object' ? (draftInput as FeedbackDraft) : null;

  const studentName =
    obj.student?.displayName ??
    (typeof obj.submission?.studentName === 'string' ? obj.submission.studentName : undefined) ??
    'Learner';
  const title = obj.assignment?.title ?? 'this listening task';
  const level: CefrLevel = obj.assignment?.cefrLevel ?? obj.student?.cefrLevel ?? 'B1';
  const mode: ListeningMode = obj.assignment?.mode ?? 'intensive';
  const resolvedScore =
    typeof obj.scorePercent === 'number'
      ? obj.scorePercent
      : typeof obj.submission?.autoScore === 'number' && obj.submission.autoScore >= 0
        ? obj.submission.autoScore
        : undefined;
  const scoreText = typeof resolvedScore === 'number' ? ` (${resolvedScore}% score)` : '';
  const diagNote =
    obj.diagnostic?.summary ??
    obj.diagnostic?.overallSummary ??
    'Focus on connected-speech segmentation and discourse markers.';

  const telemetry: EvidenceTelemetry = {
    scorePercent: obj.telemetry?.scorePercent ?? resolvedScore,
    audioProgressPercent:
      obj.telemetry?.audioProgressPercent ?? obj.submission?.audioProgressPercent,
    replayCount: obj.telemetry?.replayCount ?? obj.submission?.replayCount ?? 0,
    sentenceLoopCount: obj.telemetry?.sentenceLoopCount ?? obj.submission?.sentenceLoopCount ?? 0,
    playbackSpeedUsed: obj.telemetry?.playbackSpeedUsed ?? obj.submission?.playbackSpeedUsed ?? 1,
    secondsListened:
      obj.telemetry?.secondsListened ??
      (typeof obj.submission?.minutesListened === 'number'
        ? Math.round(obj.submission.minutesListened * 60)
        : 0),
  };

  const hasVerifiedScore = typeof resolvedScore === 'number' && resolvedScore >= 70;
  const baseFeedback =
    existingDraft ||
    (hasVerifiedScore
      ? `Strong work on "${title}"${scoreText}, ${studentName}. At CEFR ${level} (${mode} listening), you answered most checks accurately. For your next listen, ${diagNote.charAt(0).toLowerCase() + diagNote.slice(1)}`
      : `Thank you for submitting "${title}"${scoreText}, ${studentName}. At CEFR ${level} (${mode} listening), let's build accuracy step by step. For your next listen, ${diagNote.charAt(0).toLowerCase() + diagNote.slice(1)}`);

  let revisedText = baseFeedback;
  let recommendTranscriptHint = existingDraftObj?.recommendTranscriptHint ?? false;
  if (instruction || selectedChipIds.length > 0) {
    const lower = instruction.toLowerCase();
    if (
      selectedChipIds.includes('act_unlock_transcript') ||
      (/\b(unlock|show|enable)\b/.test(lower) && /\btranscript\b/.test(lower))
    ) {
      recommendTranscriptHint = true;
    } else if (
      selectedChipIds.includes('act_hide_transcript') ||
      (/\b(hide|keep.*hidden|disable|lock)\b/.test(lower) && /\btranscript\b/.test(lower))
    ) {
      recommendTranscriptHint = false;
    }

    revisedText = buildEvidenceGroundedToolkitDraft({
      studentName,
      title,
      cefrLevel: level,
      mode,
      selectedChipIds,
      freeText: rawInstruction,
      telemetry,
      baseFeedback,
    });
  }

  revisedText = stripLeakedTeacherPrompt(revisedText, rawInstruction);
  const now = new Date().toISOString();

  const updatedDraft: FeedbackDraft = {
    submissionId: existingDraftObj?.submissionId ?? obj.submission?.id ?? '',
    assignmentId: existingDraftObj?.assignmentId ?? obj.assignment?.id ?? '',
    teacherId: existingDraftObj?.teacherId ?? obj.assignment?.teacherId ?? '',
    studentId: existingDraftObj?.studentId ?? obj.submission?.studentId ?? '',
    draftFeedback: revisedText,
    strengths: existingDraftObj?.strengths ?? [],
    growthAreas: existingDraftObj?.growthAreas ?? [],
    recommendTranscriptHint,
    transcriptHintReason: existingDraftObj?.transcriptHintReason,
    nextStepRecommendation: existingDraftObj?.nextStepRecommendation ?? {
      title,
      author: 'Studio',
      cefrLevel: level,
      mode,
      topic: 'Listening fluency',
      rationale: 'Continue building listening fluency at the current level.',
    },
    status: existingDraftObj?.status ?? 'pending_review',
    createdAt: existingDraftObj?.createdAt ?? now,
    updatedAt: now,
  };

  const agentReply = instruction
    ? `Updated the feedback draft for ${studentName}${selectedChipIds.length > 0 ? ` using ${selectedChipIds.length} selected strategy ${selectedChipIds.length === 1 ? 'chip' : 'chips'}` : ''} (evidence-gated).`
    : `Drafted CEFR ${level} pedagogical feedback for ${studentName} on "${title}".`;

  const quickOptions = FEEDBACK_TONE_CHIPS.slice(0, 3).map((c) => c.label);

  return {
    draft: revisedText,
    feedback: revisedText,
    feedbackDraft: revisedText,
    revisedDraft: revisedText,
    updatedDraft,
    agentReply,
    reply: agentReply,
    quickOptions,
    suggestions: quickOptions,
    updatedAt: now,
  };
}

export interface YouTubeAutoDraftResult {
  videoId: string;
  title: string;
  author: string;
  thumbnailUrl: string;
  topic: string;
  companionText: string;
  themes: string[];
  vocabulary: Array<{ term?: string; definition?: string }>;
  hasVerbatimTranscript: boolean;
  provenanceLabel: string;
  fallback?: boolean;
}

export async function draftYouTubeCompanionText(params: {
  url: string;
  cefrLevel: CefrLevel;
  topic?: string;
}): Promise<YouTubeAutoDraftResult> {
  const res = await fetch('/api/youtube/auto-draft', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Could not auto-draft companion text (HTTP ${res.status}).`);
  }
  return (await res.json()) as YouTubeAutoDraftResult;
}

export async function generateRemediationDrill(
  paramsOrBottleneck?:
    | string
    | {
        assignment?: {
          id?: string;
          teacherId?: string;
          title?: string;
          author?: string;
          cefrLevel?: CefrLevel;
          topic?: string;
          mode?: ListeningMode;
          excerptText?: string;
        };
        student?: {
          uid?: string;
          displayName?: string;
          cefrLevel?: CefrLevel;
        };
        studentName?: string;
        diagnostic?: {
          summary?: string;
          overallSummary?: string;
          bottlenecks?: string[];
          areasForGrowth?: string[];
          recommendedCefr?: CefrLevel;
        };
        bottleneck?: string;
        focusArea?: string;
        cefrLevel?: CefrLevel;
        topic?: string;
        growthAreas?: string[];
        sourceExcerpt?: string;
        preListeningPrompt?: string;
        checkQuestion?: string;
        checkAnswer?: string;
        teacherId?: string;
      },
  cefrArg?: CefrLevel
): Promise<{
  id: string;
  teacherId: string;
  title: string;
  author: string;
  cefrLevel: CefrLevel;
  topic: string;
  preListeningPrompt: string;
  clozeItems: Array<{ sentenceWithBlank: string; answer: string; hint?: string }>;
  checkQuestion: string;
  checkAnswer: string;
  mode: ListeningMode;
  durationMinutes: number;
  audioUrl: string;
  illustrationUrl: string;
  sourceLabel: string;
  sourceType: 'custom';
  narratorVoice: NarratorVoiceName;
  excerptText: string;
  passage: string;
  script: string;
  focusArea: string;
  bottleneck: string;
  instructions: string;
  prompt: string;
  targetWords: string[];
  preListening: PreListeningPlan;
  transcriptPolicy: 'realtime';
  activityTypes: ActivityType[];
  activities: ActivityBlock[];
  questions: ActivityBlock[];
  assignedScope: 'individual' | 'all';
  assignedStudentIds: string[];
  assignedStudentEmails: string[];
  createdAt: string;
  updatedAt: string;
}> {
  const obj =
    typeof paramsOrBottleneck === 'object' && paramsOrBottleneck !== null
      ? paramsOrBottleneck
      : {};

  const level: CefrLevel =
    (typeof paramsOrBottleneck === 'string' ? cefrArg : undefined) ??
    obj.cefrLevel ??
    obj.diagnostic?.recommendedCefr ??
    obj.student?.cefrLevel ??
    obj.assignment?.cefrLevel ??
    'B1';

  const bottleneck =
    (typeof paramsOrBottleneck === 'string' ? paramsOrBottleneck : undefined) ??
    obj.bottleneck ??
    obj.focusArea ??
    obj.growthAreas?.[0] ??
    obj.diagnostic?.bottlenecks?.[0] ??
    obj.diagnostic?.areasForGrowth?.[0] ??
    'Connected-speech segmentation and key lexical recognition';

  const baseTitle = obj.assignment?.title ?? 'Focused Listening Micro-Drill';
  const drillTitle = `Remediation Drill: ${baseTitle}`;
  const studentName = obj.studentName ?? obj.student?.displayName ?? 'Learner';
  const id = `drill_${Date.now()}`;
  const now = new Date().toISOString();

  const generatedExcerpt =
    `Listen carefully to this focused ${level} practice passage designed for ${studentName}. ` +
    `Notice how function words link naturally to stressed content words across each phrase. ` +
    `First, identify the main turning point in the speaker's explanation; then replay once to catch the exact transition markers.`;
  const excerptText = obj.sourceExcerpt?.trim() || generatedExcerpt;

  const targetWords = ['naturally', 'stressed', 'explanation', 'transition'];
  const firstSentence =
    excerptText.match(/[^.!?]+[.!?]+|[^.!?]+$/)?.[0]?.trim() ?? excerptText;
  const sentenceWords = firstSentence.split(/\s+/);
  const targetIndex = Math.min(Math.max(2, Math.floor(sentenceWords.length / 2)), sentenceWords.length - 1);
  const targetAnswer = (sentenceWords[targetIndex] ?? 'listen').replace(/[^a-zA-Z'-]/g, '') || 'listen';
  const clozeItems = [
    {
      sentenceWithBlank: sentenceWords
        .map((word, index) => (index === targetIndex ? '________' : word))
        .join(' '),
      answer: targetAnswer,
      hint: `Listen for a key word in: "${firstSentence}"`,
    },
  ];
  const preListeningPrompt =
    obj.preListeningPrompt ??
    `Before listening, preview the key phrase and focus on ${bottleneck.toLowerCase()}.`;
  const checkQuestion =
    obj.checkQuestion ?? 'What key idea or detail did you hear in the passage?';
  const checkAnswer =
    obj.checkAnswer ?? 'Identify an accurate key idea or detail from the passage.';

  const activities: ActivityBlock[] = [
    {
      id: `drill_cloze_${Date.now()}`,
      type: 'cloze',
      title: `Connected-Speech Gap-Fill (${level})`,
      instructions: `Listen and supply the missing word: "Notice how function words link ________ to stressed content words."`,
      prompt: 'Notice how function words link ________ to stressed content words.',
      clozeItems: [
        {
          id: `drill_cloze_item_${Date.now()}`,
          sentenceWithBlank: clozeItems[0].sentenceWithBlank,
          answer: clozeItems[0].answer,
          hint: clozeItems[0].hint,
        },
      ],
    },
    {
      id: `drill_comp_${Date.now() + 1}`,
      type: 'comprehension',
      title: `Targeted Decoding Check (${level})`,
      instructions: `Address the target skill (${bottleneck}) by summarizing the two listening steps described in the clip.`,
      questions: [
        {
          id: `drill_check_${Date.now()}`,
          format: 'short_answer',
          question: checkQuestion,
          correctAnswer: checkAnswer,
        },
      ],
    },
  ];

  return {
    id,
    teacherId: obj.teacherId ?? obj.assignment?.teacherId ?? 'teacher_studio',
    title: drillTitle,
    author: 'TESOL Studio Remediation Agent',
    cefrLevel: level,
    topic: obj.topic ?? obj.assignment?.topic ?? bottleneck,
    preListeningPrompt,
    clozeItems,
    checkQuestion,
    checkAnswer,
    mode: 'intensive',
    durationMinutes: 2,
    audioUrl: '',
    illustrationUrl: resolveStoryIllustration({
      id,
      title: drillTitle,
      author: 'TESOL Studio',
      cefrLevel: level,
    }),
    sourceLabel: `Micro-Remediation · CEFR ${level}`,
    sourceType: 'custom',
    narratorVoice: 'Aoede',
    excerptText,
    passage: excerptText,
    script: excerptText,
    focusArea: bottleneck,
    bottleneck,
    instructions: `Targeted micro-drill addressing: ${bottleneck}.`,
    prompt: `Complete both focused listening tasks at CEFR ${level}.`,
    targetWords,
    preListening: {
      enabled: true,
      strategy: 'Targeted Phonological Priming',
      title: `Focus Cues · ${level}`,
      prompt: `Preview the target words below before listening to the remediation clip.`,
      keyVocabulary: targetWords.map((term) => ({
        term,
        definition: `High-value listening cue in the ${level} drill`,
      })),
    },
    transcriptPolicy: 'realtime',
    activityTypes: ['cloze', 'comprehension'],
    activities,
    questions: activities,
    assignedScope: obj.student?.uid ? 'individual' : 'all',
    assignedStudentIds: obj.student?.uid ? [obj.student.uid] : [],
    assignedStudentEmails: [],
    createdAt: now,
    updatedAt: now,
  };
}

const CEFR_ORDER: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export function auditCalibratedPassage(
  text: string,
  sourceText: string,
  level: CefrLevel
): string[] {
  const issues: string[] = [];
  const sourceWords = sourceText.trim().split(/\s+/).filter(Boolean).length;
  const candidateWords = text.trim().split(/\s+/).filter(Boolean).length;
  if (sourceWords >= 40 && candidateWords < Math.round(sourceWords * 0.65)) {
    issues.push(
      `The calibrated passage collapsed too much of the source detail (${candidateWords}/${sourceWords} words; minimum target is ~65–70%).`
    );
  }
  const paragraphs = text.split(/\n{2,}/).filter((paragraph) => paragraph.trim());
  const sourceParagraphCount = sourceText.split(/\n{2,}/).filter((paragraph) => paragraph.trim()).length;
  if (sourceParagraphCount > 1 && paragraphs.length < sourceParagraphCount) {
    issues.push('The calibrated passage did not preserve all source paragraph breaks.');
  }
  if (/^(?:first|then),/im.test(text) || /[.!?]\s+(?:first|then),/i.test(text)) {
    issues.push('Repeated First/Then sentence cues were introduced.');
  }

  if (level === 'A1' || level === 'A2') {
    const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [];
    const averageWords = sentences.length
      ? sentences.reduce((total, sentence) => total + sentence.trim().split(/\s+/).length, 0) /
        sentences.length
      : 0;
    const minWords = 5;
    const maxWords = 9;
    if (averageWords < minWords || averageWords > maxWords) {
      issues.push(
        `Average sentence length (${averageWords.toFixed(1)} words) is outside the ${minWords}-${maxWords} word ${level} target.`
      );
    }

    if (sentences.some((sentence) => sentence.trim().split(/\s+/).filter(Boolean).length < 3)) {
      issues.push('Broken sentence fragments shorter than three words remain.');
    }

    const jargon = /\b(?:utterances|seldom|decode|solely|enthusiasm|skepticism|boundary tone|lexical semantics|prosodic cues|tonic prominence|nuclear stress|declarative sentence|hedged reluctance|ironic skepticism|methodology|theoretical framework|phonology|morphology|pragmatics|empirical evidence|cohesive|phenomenon|implication|substantial|conversational|cognitive flexibility|executive function|intrinsic motivation)\b/i;
    if (jargon.test(text)) {
      issues.push('Advanced academic or SLA jargon remains in the elementary-level passage.');
    }
  }
  return issues;
}

function repairCalibratedPassage(
  sourceText: string,
  text: string,
  level: CefrLevel,
  mode: ListeningMode
): string {
  const paragraphCount = sourceText.split(/\n{2,}/).filter((paragraph) => paragraph.trim()).length;
  let repaired = deterministicCefrCalibrate(sourceText, level, mode);
  if (level === 'A1' || level === 'A2') {
    repaired = applyLexicalRules(repaired, DOWNWARD_SIMPLIFICATIONS);
    repaired = repaired.replace(/\b(?:First|Then),\s*/gi, '');
    repaired = repaired.replace(/^(.)/gm, (match) => match.toUpperCase());
    const minWords = 5;
    const maxWords = 9;
    repaired = repaired
      .split(/\n{2,}/)
      .map((paragraph) => {
        const sentences = paragraph.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [];
        const joined: string[] = [];
        for (let index = 0; index < sentences.length; index += 1) {
          let current = sentences[index]
            .trim()
            .replace(
              /^(?:depending|based)\b[^.!?]*\b(?:on|in|at|of|to|for|with|from)\s*[.!?]+$/i,
              ''
            )
            .replace(
              /\s+\b(?:depending|based)\b[^.!?]*\b(?:on|in|at|of|to|for|with|from)\s*[.!?]+$/i,
              '.'
            )
            .replace(/^(?:because|when|whether)\s+/i, '')
            .replace(/^where\s+/i, '');
          const whereClause = /^where\s+(.+?)[.!?]*$/i.exec(sentences[index].trim());
          if (whereClause) {
            current = `${whereClause[1].trim().replace(/[.!?]+$/, '')} there.`;
          }
          if (!current) continue;
          current = capitalizeFirst(current);
          while (
            current.split(/\s+/).filter(Boolean).length < minWords &&
            index + 1 < sentences.length &&
            current.split(/\s+/).filter(Boolean).length +
              sentences[index + 1].trim().split(/\s+/).filter(Boolean).length +
              1 <=
              maxWords
          ) {
            const next = sentences[++index].trim();
            const nextSentence = next[0].toLowerCase() + next.slice(1);
            current = `${current.replace(/[.!?]+$/, '')}, and ${nextSentence}`;
          }
          if (current.trim()) {
            joined.push(
              ...splitElementarySentenceForRepair(
                current,
                maxWords
              )
            );
          }
        }
        const normalized: string[] = [];
        for (let index = 0; index < joined.length; index += 1) {
          const sentence = joined[index];
          const wordCount = sentence.split(/\s+/).filter(Boolean).length;
          const previous = normalized[normalized.length - 1];
          if (
            wordCount < minWords &&
            previous &&
            previous.split(/\s+/).filter(Boolean).length + wordCount <= maxWords
          ) {
            normalized[normalized.length - 1] =
              `${previous.replace(/[.!?]+$/, '')}, and ${sentence[0].toLowerCase()}${sentence.slice(1)}`;
          } else if (
            wordCount < minWords &&
            index + 1 < joined.length &&
            wordCount + joined[index + 1].split(/\s+/).filter(Boolean).length <= maxWords
          ) {
            const next = joined[++index];
            normalized.push(
              `${sentence.replace(/[.!?]+$/, '')}, and ${next[0].toLowerCase()}${next.slice(1)}`
            );
          } else {
            normalized.push(sentence);
          }
        }
        return normalized.join(' ');
      })
      .join('\n\n');
  }
  if (paragraphCount > 1 && repaired.split(/\n{2,}/).filter(Boolean).length < paragraphCount) {
    const sourceParagraphs = sourceText.split(/\n{2,}/).filter((paragraph) => paragraph.trim());
    const calibratedParagraphs = repaired.split(/\n{2,}/).filter((paragraph) => paragraph.trim());
    repaired = sourceParagraphs
      .map((_, index) => calibratedParagraphs[index] ?? '')
      .filter(Boolean)
      .join('\n\n');
  }
  return repaired || text;
}

function averageSentenceLength(text: string): number {
  const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [];
  return sentences.length
    ? sentences.reduce(
        (total, sentence) => total + sentence.trim().split(/\s+/).filter(Boolean).length,
        0
      ) / sentences.length
    : 0;
}

export const CEFR_SENTENCE_BANDS: Record<CefrLevel, { min: number; max: number }> = {
  A1: { min: 5, max: 9 },
  A2: { min: 5, max: 9 },
  B1: { min: 8, max: 16 },
  B2: { min: 10, max: 18 },
  C1: { min: 12, max: 22 },
  C2: { min: 14, max: 28 },
};

function forceSplitLongSentence(sentence: string, maxWords: number): string[] {
  const cleaned = sentence.trim();
  if (!cleaned) return [];
  const boundary = splitAtClauseBoundary(cleaned);
  if (!boundary) return [ensureTerminalPunctuation(cleaned)];
  return boundary.flatMap((part) =>
    part.trim().split(/\s+/).filter(Boolean).length > maxWords
      ? forceSplitLongSentence(part, maxWords)
      : [ensureTerminalPunctuation(part)]
  );
}

export function constrainAverageSentenceLength(text: string, maxWords: number): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => {
      const sentences = paragraph.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [paragraph];
      return sentences
        .flatMap((sentence) => forceSplitLongSentence(sentence, maxWords))
        .filter(Boolean)
        .join(' ');
    })
    .filter((paragraph) => paragraph.trim())
    .join('\n\n');
}

export function describeCriticRepair(
  draftText: string,
  revisedText: string,
  level: CefrLevel
): CriticRepairTrace {
  const band = CEFR_SENTENCE_BANDS[level];
  const draftAvg = averageSentenceLength(draftText);
  const revisedAvg = averageSentenceLength(revisedText);
  const verdict =
    draftAvg > band.max
      ? `Exceeds ${level} target`
      : draftAvg > 0 && draftAvg < band.min
        ? `Below ${level} target`
        : `Within ${level} target`;
  return {
    summary: `Draft avg sentence length: ${draftAvg.toFixed(1)} words -> ${verdict} -> Revised to ${revisedAvg.toFixed(1)} words`,
    beforeText: draftText,
    afterText: revisedText,
  };
}

function createAdaptiveMicroDrill(params: {
  text: string;
  cefrLevel: CefrLevel;
  responses?: Record<string, string>;
  activities?: ActivityBlock[];
  scorePercent?: number;
  replayCount?: number;
  steering?: string;
  diagnosticSignals?: string;
}): AdaptiveMicroDrill {
  const responseText = Object.values(params.responses ?? {}).join(' ').toLowerCase();
  const steering = `${params.steering ?? ''} ${params.diagnosticSignals ?? ''}`.toLowerCase();
  const clozeStruggle = (params.activities ?? []).some((activity) =>
    (activity.clozeItems ?? []).some((item) => {
      const answer = (params.responses?.[item.id] ?? '').trim().toLowerCase().replace(/[.!?]+$/, '');
      return !answer || answer !== item.answer.trim().toLowerCase().replace(/[.!?]+$/, '');
    })
  );
  const inferenceStruggle = (params.activities ?? []).some((activity) =>
    (activity.questions ?? []).some((question) => {
      if (!/\b(infer|imply|tone|attitude|intention|perspective)\b/i.test(question.question)) return false;
      const answer = (params.responses?.[question.id] ?? '').trim();
      return !answer || answer.length < 12;
    })
  );
  const combined = `${responseText} ${steering}`;
  let detectedTag: BreakdownTag = 'connected_speech';

  if (/\b(phoneme|minimal pair|vowel|consonant|sound contrast)\b/.test(combined)) {
    detectedTag = 'phoneme_discrimination';
  } else if (/\b(segment|word boundar|blend together|run together)\b/.test(combined)) {
    detectedTag = 'word_segmentation';
  } else if (/\b(prosod|stress|intonation|pitch|emphasis)\b/.test(combined)) {
    detectedTag = 'prosody_stress_intonation';
  } else if (/\b(too fast|speed|rate|fast speech|rushed)\b/.test(combined)) {
    detectedTag = 'speech_rate_tracking';
  } else if (/\b(weak form|schwa|unstressed)\b/.test(combined)) {
    detectedTag = 'weak_forms';
  } else if (/\b(pronounc|recognized in print|spoken form|sounded different)\b/.test(combined)) {
    detectedTag = 'spoken_lexical_recognition';
  } else if (/\b(working memory|forgot the start|remember|too long to hold)\b/.test(combined)) {
    detectedTag = 'working_memory_decay';
  } else if (/\b(pronoun|refer|who is he|who is she|they mean)\b/.test(combined)) {
    detectedTag = 'referential_cohesion';
  } else if (/\b(negat|hardly|rarely|unless|never|not only|modifier)\b/.test(combined)) {
    detectedTag = 'negation_complex_modifiers';
  } else if (/\b(discourse|signpost|transition|however|therefore|moreover)\b/.test(combined)) {
    detectedTag = 'discourse_markers';
  } else if (/\b(sentence|grammar|clause|word order|syntax|chunk)\b/.test(combined)) {
    detectedTag = 'syntactic_chunking';
  } else if (/\b(false friend|cognate|look-alike|looks like)\b/.test(combined)) {
    detectedTag = 'false_friend_cognate';
  } else if (/\b(sarcasm|polite|humor|indirect|pragmatic|intent)\b/.test(combined)) {
    detectedTag = 'pragmatic_intent_tone';
  } else if (/\b(stance|bias|opinion|hedg|attitude)\b/.test(combined)) {
    detectedTag = 'speaker_stance_bias';
  } else if (/\b(cultur|schema|background|idiom|reference)\b/.test(combined)) {
    detectedTag = 'schema_cultural_context';
  } else if (/\b(over-monitor|stuck on one word|fell behind|translating)\b/.test(combined)) {
    detectedTag = 'over_monitoring';
  } else if (/\b(guess|assumption|top-down|jumped to)\b/.test(combined)) {
    detectedTag = 'premature_guessing';
  } else if (/\b(anxiet|nervous|tired|fatigue|overwhelm|long)\b/.test(combined)) {
    detectedTag = 'listening_anxiety_fatigue';
  } else if (/\b(replay strategy|restarted|passive replay)\b/.test(combined)) {
    detectedTag = 'ineffective_replay_strategy';
  } else if (inferenceStruggle || /\b(infer|imply|tone)\b/.test(combined)) {
    detectedTag = 'inference';
  } else if (clozeStruggle || /\b(vocab|word|meaning|lexical|definition)\b/.test(combined)) {
    detectedTag = 'lexical_gap';
  } else if ((params.replayCount ?? 0) >= 4) {
    detectedTag = 'ineffective_replay_strategy';
  } else if ((params.replayCount ?? 0) >= 2 || /\b(connected speech|reduced forms|sound|link)\b/.test(combined)) {
    detectedTag = 'connected_speech';
  }

  const tailored = buildTailoredRemediationForTag({
    tag: detectedTag,
    cefrLevel: params.cefrLevel,
    excerptText: params.text,
  });

  const score = params.scorePercent;
  let recommendedDirection: AdaptiveMicroDrill['recommendedDirection'] = tailored.recommendedDirection;
  if (score !== undefined && score < 60) recommendedDirection = 'down';
  else if (score !== undefined && score >= 90 && (params.replayCount ?? 0) <= 2) {
    recommendedDirection = 'up';
  }
  const currentIndex = CEFR_ORDER.indexOf(params.cefrLevel);
  const recommendedIndex = Math.max(
    0,
    Math.min(
      CEFR_ORDER.length - 1,
      currentIndex + (recommendedDirection === 'down' ? -1 : recommendedDirection === 'up' ? 1 : 0)
    )
  );
  if (recommendedIndex === currentIndex) recommendedDirection = 'hold';

  // Ensure phase metadata is imported and valid
  void getSlaPhaseMeta(detectedTag);

  return {
    category: tailored.category,
    breakdownTag: detectedTag,
    phase: tailored.phase,
    citation: tailored.citation,
    targetPhrases: tailored.targetPhrases,
    scaffoldingHint: tailored.scaffoldingHint,
    quickCheck: tailored.quickCheck,
    recommendedDirection,
    recommendedCefr: CEFR_ORDER[recommendedIndex],
  };
}

export function createLocalRemediationDrill(params: {
  text: string;
  cefrLevel: CefrLevel;
  responses?: Record<string, string>;
  activities?: ActivityBlock[];
  scorePercent?: number;
  replayCount?: number;
  steering?: string;
}): AdaptiveMicroDrill {
  return createAdaptiveMicroDrill(params);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isActivityType(value: unknown): value is ActivityType {
  const validTypes: ActivityType[] = [
    'comprehension',
    'cloze',
    'gist',
    'mainIdea',
    'reflection',
    'custom',
  ];
  return typeof value === 'string' && validTypes.some((type) => type === value);
}

async function withTimeoutFallback<T>(
  operation: Promise<T>,
  fallback: T,
  timeoutMs: number
): Promise<T> {
  let timeout: ReturnType<typeof globalThis.setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((resolve) => {
        timeout = globalThis.setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout !== undefined) globalThis.clearTimeout(timeout);
  }
}

const AGENT_ENDPOINT_TIMEOUT_MS = 30000;

interface AgentEndpointResult {
  data: Record<string, unknown> | null;
  status: number;
  error?: string;
}

async function requestAgentEndpoint(
  path: string,
  body: Record<string, unknown>
): Promise<AgentEndpointResult> {
  try {
    return await withTimeoutFallback(
      (async () => {
        const result = await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!result.ok) {
          return {
            data: null,
            status: result.status,
            error:
              result.status === 429
                ? 'Rate limit reached (HTTP 429).'
                : `Request failed (HTTP ${result.status}).`,
          };
        }
        const data: unknown = await result.json();
        if (isRecord(data) && (data.fallback === true || data.reason === 'rate_limited')) {
          return {
            data: null,
            status: data.reason === 'rate_limited' ? 429 : 503,
            error:
              data.reason === 'rate_limited'
                ? 'Rate limit reached (HTTP 429).'
                : 'AI service returned a fallback notice.',
          };
        }
        return isRecord(data)
          ? { data, status: result.status }
          : { data: null, status: 502, error: 'Malformed server response.' };
      })(),
      { data: null, status: 504, error: 'Request timed out.' },
      AGENT_ENDPOINT_TIMEOUT_MS
    );
  } catch {
    return { data: null, status: 500, error: 'Network error.' };
  }
}

function useRemoteLessonIfValid(
  data: Record<string, unknown> | null,
  fallback: Awaited<ReturnType<typeof coDesignLessonWithAgent>>,
  targetStage: 'pre' | 'post' | 'both' = 'both',
  teacherPrompt?: string
): Awaited<ReturnType<typeof coDesignLessonWithAgent>> {
  if (!data || !isRecord(data.preListening) || !Array.isArray(data.activities)) return fallback;
  const rawPre = data.preListening;
  if (typeof rawPre.title !== 'string' || typeof rawPre.prompt !== 'string') return fallback;
  const keyVocabulary = Array.isArray(rawPre.keyVocabulary)
    ? rawPre.keyVocabulary
        .filter((item): item is Record<string, unknown> => isRecord(item))
        .filter((item) => typeof item.term === 'string' && typeof item.definition === 'string')
        .map((item) => ({ term: String(item.term), definition: String(item.definition) }))
    : [];
  const activities: ActivityBlock[] = data.activities.flatMap((raw): ActivityBlock[] => {
    if (
      !isRecord(raw) ||
      typeof raw.id !== 'string' ||
      typeof raw.title !== 'string' ||
      typeof raw.instructions !== 'string' ||
      !isActivityType(raw.type)
    ) {
      return [];
    }
    const cleanInstructions = stripLeakedTeacherPrompt(raw.instructions, teacherPrompt);
    const cleanPrompt =
      typeof raw.prompt === 'string'
        ? stripLeakedTeacherPrompt(raw.prompt, teacherPrompt)
        : undefined;
    const activity: ActivityBlock = {
      id: raw.id,
      type: raw.type,
      title: stripLeakedTeacherPrompt(raw.title, teacherPrompt) || raw.title,
      instructions: cleanInstructions || raw.instructions,
      ...(cleanPrompt ? { prompt: cleanPrompt } : {}),
    };
    if (Array.isArray(raw.questions)) {
      activity.questions = raw.questions.flatMap(
        (question): NonNullable<ActivityBlock['questions']> => {
        if (
          !isRecord(question) ||
          typeof question.id !== 'string' ||
          typeof question.question !== 'string' ||
          typeof question.correctAnswer !== 'string' ||
          !['multiple_choice', 'short_answer'].includes(String(question.format))
        ) {
          return [];
        }
        return [
          {
            id: question.id,
            question: question.question,
            format: question.format as 'multiple_choice' | 'short_answer',
            correctAnswer: question.correctAnswer,
            ...(Array.isArray(question.options)
              ? { options: question.options.filter((option): option is string => typeof option === 'string') }
              : {}),
          },
        ];
        }
      );
    }
    if (Array.isArray(raw.clozeItems)) {
      activity.clozeItems = raw.clozeItems.flatMap((item): NonNullable<ActivityBlock['clozeItems']> => {
        if (
          !isRecord(item) ||
          typeof item.id !== 'string' ||
          typeof item.sentenceWithBlank !== 'string' ||
          typeof item.answer !== 'string'
        ) {
          return [];
        }
        return [
          {
            id: item.id,
            sentenceWithBlank: item.sentenceWithBlank,
            answer: item.answer,
            ...(typeof item.hint === 'string' ? { hint: item.hint } : {}),
          },
        ];
      });
    }
    return [activity];
  });
  if (activities.length === 0) return fallback;
  const recommendedActivityTypes = Array.from(new Set(activities.map((activity) => activity.type)));
  const cleanPrePrompt = stripLeakedTeacherPrompt(rawPre.prompt, teacherPrompt) || fallback.preListening.prompt;
  const remoteOptions = Array.isArray(data.quickOptions)
    ? data.quickOptions.filter((option): option is string => typeof option === 'string' && option.trim().length > 0)
    : [];

  let scopedQuickOptions: string[];
  if (targetStage === 'pre') {
    const preSafe = remoteOptions.filter(
      (opt) =>
        !/\b(cloze|detail comprehension|gist summary|inference task|personal reflection|post-listening)\b/i.test(
          opt
        )
    );
    scopedQuickOptions = preSafe.length > 0 ? preSafe.slice(0, 3) : [...PRE_LISTENING_QUICK_OPTIONS];
  } else if (targetStage === 'post') {
    const postSafe = remoteOptions.filter(
      (opt) => !/\b(pre-listening|pre-teach|skip pre-listening|warm-up)\b/i.test(opt)
    );
    scopedQuickOptions = postSafe.length > 0 ? postSafe.slice(0, 3) : [...POST_LISTENING_QUICK_OPTIONS];
  } else {
    scopedQuickOptions = remoteOptions.length > 0 ? remoteOptions : fallback.quickOptions;
  }

  return {
    preListening:
      targetStage === 'post'
        ? fallback.preListening
        : {
            enabled: rawPre.enabled !== false,
            strategy: typeof rawPre.strategy === 'string' ? rawPre.strategy : fallback.preListening.strategy,
            title: stripLeakedTeacherPrompt(rawPre.title, teacherPrompt) || rawPre.title,
            prompt: cleanPrePrompt,
            keyVocabulary: keyVocabulary.length > 0 ? keyVocabulary : fallback.preListening.keyVocabulary,
          },
    preListeningEnabled:
      targetStage === 'post' ? fallback.preListeningEnabled : rawPre.enabled !== false,
    activities: targetStage === 'pre' ? fallback.activities : activities,
    recommendedActivityTypes:
      targetStage === 'pre' ? fallback.recommendedActivityTypes : recommendedActivityTypes,
    agentReply: typeof data.agentReply === 'string' ? data.agentReply : fallback.agentReply,
    quickOptions: scopedQuickOptions,
  };
}

export async function runAgenticPedagogyPipeline(params: {
  passageId?: string;
  text: string;
  title: string;
  author: string;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
  topic?: string;
  steeringDirectives?: string;
  targetStage?: 'pre' | 'post' | 'both';
  responses?: Record<string, string>;
  activities?: ActivityBlock[];
  scorePercent?: number;
  replayCount?: number;
  selectedActivityTypes?: ActivityType[];
  bypassCache?: boolean;
  onStageChange?: (agent: string, state: string, tone: 'working' | 'ready') => void;
}): Promise<AgentPipelineRun> {
  const trace: AgentTraceStep[] = [];
  const fallbackReasons: string[] = [];
  const targetStage = params.targetStage ?? 'both';
  const sourceText = sanitizeSourceText(params.text);
  const sourceIssues = findUncleanSourceIssues(sourceText);
  if (!sourceText || sourceIssues.length > 0) {
    throw new Error(
      `Source text failed the corpus quality gate: ${
        sourceIssues.join(' ') || 'No readable passage remained after cleanup.'
      }`
    );
  }
  const timed = async <T>(run: () => Promise<T>): Promise<{ value: T; durationMs: number }> => {
    const start = Date.now();
    const value = await run();
    return { value, durationMs: Date.now() - start };
  };

  params.onStageChange?.('Corpus & Calibration', `Calibrating to ${params.cefrLevel}…`, 'working');
  const calibration = await timed(async () => {
    const localFallback = deterministicCefrCalibrate(sourceText, params.cefrLevel, params.mode);
    try {
      const adapted = await withTimeoutFallback(
        adaptPassageWithStatus({
          passageId: params.passageId || params.title,
          text: sourceText,
          title: params.title,
          author: params.author,
          cefrLevel: params.cefrLevel,
          mode: params.mode,
          bypassCache: Boolean(params.bypassCache),
        }),
        {
          text: localFallback,
          usedFallback: true,
          fallbackReason: 'Adaptation request timed out. Showing local fallback adaptation.',
        },
        AGENT_ENDPOINT_TIMEOUT_MS
      );
      if (adapted.usedFallback && adapted.fallbackReason) {
        fallbackReasons.push(adapted.fallbackReason);
      }
      return adapted.text || localFallback;
    } catch {
      fallbackReasons.push('Adaptation service failed. Showing local fallback adaptation.');
      return localFallback;
    }
  });
  let calibratedText = calibration.value;
  trace.push({
    role: 'Corpus & Calibration Agent',
    goal: `Calibrate “${params.title}” to CEFR ${params.cefrLevel} for ${params.mode} listening.`,
    rationale: 'Level-appropriate language and listening-mode length support comprehensible input without losing the source narrative.',
    verificationStatus: fallbackReasons.length > 0 ? 'Auto-Repaired' : 'Verified',
    durationMs: calibration.durationMs,
    issues: [
      ...(params.text.trim() === sourceText
        ? []
        : ['Removed front matter, index entries, or archive boilerplate before calibration.']),
      ...fallbackReasons,
    ],
  });

  params.onStageChange?.('Pedagogical Quality Critic', `Auditing ${params.cefrLevel} quality…`, 'working');
  const quality = await timed(async () => {
    const cleanedCandidate = sanitizeSourceText(calibratedText);
    const issues = [
      ...auditCalibratedPassage(cleanedCandidate, sourceText, params.cefrLevel),
      ...findUncleanSourceIssues(cleanedCandidate),
    ];
    calibratedText = cleanedCandidate;
    if (issues.length) {
      calibratedText = repairCalibratedPassage(
        sourceText,
        calibratedText,
        params.cefrLevel,
        params.mode
      );
    }
    const band = CEFR_SENTENCE_BANDS[params.cefrLevel];
    if (
      params.cefrLevel !== 'A1' &&
      params.cefrLevel !== 'A2' &&
      averageSentenceLength(calibratedText) > band.max
    ) {
      const tightened = constrainAverageSentenceLength(calibratedText, band.max);
      if (tightened.trim() && findUncleanSourceIssues(tightened).length === 0) {
        calibratedText = tightened;
      }
    }
    return {
      draftText: cleanedCandidate,
      issues,
      remainingIssues: issues.length
        ? [
            ...auditCalibratedPassage(calibratedText, sourceText, params.cefrLevel),
            ...findUncleanSourceIssues(calibratedText),
          ]
        : [],
    };
  });
  if (quality.value.remainingIssues.length > 0) {
    calibratedText = sourceText;
    quality.value.remainingIssues.push(
      'Calibration was quarantined; using the verified, sanitized source excerpt instead.'
    );
  }
  const criticChangedDraft =
    quality.value.draftText.trim() !== calibratedText.trim();
  const beforeForTrace =
    !criticChangedDraft && sourceText.trim() !== calibratedText.trim()
      ? sourceText
      : quality.value.draftText;
  const repairTrace = describeCriticRepair(
    beforeForTrace,
    calibratedText,
    params.cefrLevel
  );
  trace.push({
    role: 'Pedagogical Quality Critic Agent',
    goal: `Verify CEFR ${params.cefrLevel} constraints and preserve source structure.`,
    rationale: `Generate, critique, and revise before lesson tasks are built. ${repairTrace.summary}`,
    verificationStatus:
      quality.value.issues.length || quality.value.remainingIssues.length || repairTrace.beforeText.trim() !== repairTrace.afterText.trim()
        ? 'Auto-Repaired'
        : 'Verified',
    durationMs: quality.durationMs,
    issues: [
      ...quality.value.issues,
      ...quality.value.remainingIssues.map((issue) => `Repair needs review: ${issue}`),
    ],
    repairTrace,
  });

  const passage: AudiobookOption = {
    id: params.passageId || `agent_${Date.now()}`,
    title: params.title,
    author: params.author,
    cefrLevel: params.cefrLevel,
    mode: params.mode,
    durationMinutes: params.mode === 'extensive' ? 12 : 3,
    audioUrl: '',
    sourceLabel: 'Agent-calibrated passage',
    sourceType: 'custom',
    description: calibratedText,
    excerptText: calibratedText,
    topicMatch: params.topic ?? 'Listening comprehension',
  };
  params.onStageChange?.('Task Architect', 'Drafting listening tasks…', 'working');
  const lessonResult = await timed(async () => {
    const localLesson = await coDesignLessonWithAgent({
      passage,
      cefrLevel: params.cefrLevel,
      mode: params.mode,
      topic: params.topic,
      teacherPrompt: params.steeringDirectives,
      targetStage,
      chatHistory: [],
      selectedActivityTypes: Array.from(
        new Set(['comprehension', 'gist', ...(params.selectedActivityTypes ?? [])])
      ),
    });
    const remoteRes = await requestAgentEndpoint('/api/gemini/co-design', {
      passageId: passage.id,
      passage: { id: passage.id, title: passage.title, excerptText: passage.excerptText },
      cefrLevel: params.cefrLevel,
      mode: params.mode,
      topic: params.topic ?? '',
      teacherPrompt: params.steeringDirectives ?? '',
      targetStage,
      chatHistory: [],
      selectedActivityTypes: localLesson.recommendedActivityTypes,
    });
    if (!remoteRes.data) {
      fallbackReasons.push(
        remoteRes.status === 429
          ? 'Lesson co-design hit a rate limit (HTTP 429). Showing local fallback tasks.'
          : remoteRes.error || 'Lesson co-design used local fallback tasks.'
      );
    }
    return useRemoteLessonIfValid(
      remoteRes.data,
      localLesson,
      targetStage,
      params.steeringDirectives
    );
  });
  trace.push({
    role: 'Task Architect Agent',
    goal: 'Create pre-listening schema activation, while-listening gist/detail checks, and post-listening transfer tasks.',
    rationale: params.steeringDirectives?.trim()
      ? 'Teacher steering is applied to lesson tasks without exposing internal instructions to students.'
      : 'Tasks are grounded in the verified passage and sequence learners from activation to comprehension and transfer.',
    verificationStatus: 'Verified',
    durationMs: lessonResult.durationMs,
    issues: [],
  });

  const firstSentence =
    calibratedText.match(/[^.!?]+[.!?]+|[^.!?]+$/)?.[0]?.trim() ?? params.title;
  const whileListeningChecks = [
    `Gist check: What is the central message of “${params.title}”? Listen for repeated ideas and the speaker’s final point.`,
    `Detail check: What key event or supporting fact does the opening establish? Listen for details connected to “${firstSentence}”.`,
  ];

  params.onStageChange?.('SLA Diagnostic & Remediation', 'Checking diagnostic alignment…', 'working');
  const diagnosticResult = await timed(async () => {
    const remoteDiagnosticRes = params.responses
      ? await requestAgentEndpoint('/api/gemini/draft-feedback', {
          mode: 'diagnose',
          assignment: {
            title: params.title,
            excerptText: calibratedText,
            cefrLevel: params.cefrLevel,
            mode: params.mode,
            topic: params.topic ?? '',
            activities: lessonResult.value.activities,
          },
          submission: {
            studentName: 'Learner',
            answers: params.responses,
            replayCount: params.replayCount ?? 0,
            autoScore: params.scorePercent ?? -1,
          },
          automatedDiagnosticSummary: {
            steeringDirectives: params.steeringDirectives ?? '',
          },
        })
      : null;
    const remoteDiagnostic = remoteDiagnosticRes?.data ?? null;
    const diagnosticSignals = [
      ...(Array.isArray(remoteDiagnostic?.growthAreas)
        ? remoteDiagnostic.growthAreas.filter((area): area is string => typeof area === 'string')
        : []),
      typeof remoteDiagnostic?.draftFeedback === 'string' ? remoteDiagnostic.draftFeedback : '',
    ].join(' ');
    return createAdaptiveMicroDrill({
      text: calibratedText,
      cefrLevel: params.cefrLevel,
      responses: params.responses,
      activities: params.activities,
      scorePercent: params.scorePercent,
      replayCount: params.replayCount,
      steering: params.steeringDirectives,
      diagnosticSignals,
    });
  });
  trace.push({
    role: 'SLA Diagnostic & Remediation Agent',
    goal: 'Classify learner breakdowns, generate a targeted micro-drill, and recommend the next CEFR step.',
    rationale: 'Response patterns, accuracy, replay behavior, and teacher focus guide a bounded down/hold/up progression.',
    verificationStatus: 'Verified',
    durationMs: diagnosticResult.durationMs,
    issues: [],
  });

  params.onStageChange?.('Task Architect', 'Ready · Tasks drafted', 'ready');
  const uniqueFallbackReasons = Array.from(new Set(fallbackReasons.filter(Boolean)));
  return {
    calibratedText,
    lesson: lessonResult.value,
    whileListeningChecks,
    diagnostic: diagnosticResult.value,
    trace,
    usedFallback: uniqueFallbackReasons.length > 0,
    fallbackReason: uniqueFallbackReasons[0],
  };
}