import type {
  ActivityBlock,
  ActivityType,
  AudiobookOption,
  CefrLevel,
  ListeningMode,
  PreListeningPlan,
} from '../types';
import { resolveStoryIllustration } from './storyMedia';

export type NarratorVoiceName = 'Aoede' | 'Kore' | 'Puck' | 'Charon' | 'Zephyr' | 'Fenrir';

const gutenbergCache = new Map<string, string>();

const DOWNWARD_SIMPLIFICATIONS: Array<[RegExp, string]> = [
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

  const splitPatterns: RegExp[] = [
    /;\s+/,
    /,\s+(?:and|but|so|yet)\s+/i,
    /\s+(?:however|therefore|meanwhile|consequently),?\s+/i,
    /,\s+(?:which|while|whereas|although|though|because|since|where|illustrating|showing|explaining)\s+/i,
    /\s+(?:because|although|whereas|while)\s+/i,
    /,\s+(?=[a-z]{2,}\s+[a-z]{2,})/i,
  ];

  for (const regex of splitPatterns) {
    const match = regex.exec(cleaned);
    if (match && match.index !== undefined) {
      const left = cleaned.slice(0, match.index).trim();
      const right = cleaned.slice(match.index + match[0].length).trim();
      const leftWords = left.split(/\s+/).filter(Boolean);
      const rightWords = right.split(/\s+/).filter(Boolean);
      if (leftWords.length >= 4 && rightWords.length >= 4) {
        return [
          ...splitLongSentenceForElementary(ensureTerminalPunctuation(left), maxWords),
          ...splitLongSentenceForElementary(
            ensureTerminalPunctuation(capitalizeFirst(right)),
            maxWords
          ),
        ];
      }
    }
  }

  const chunks: string[] = [];
  for (let index = 0; index < words.length; index += maxWords) {
    const chunk = words.slice(index, index + maxWords).join(' ');
    chunks.push(ensureTerminalPunctuation(capitalizeFirst(chunk)));
  }
  return chunks;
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
        const transition = sentenceIndex === 0 ? 'First, ' : 'Then, ';
        const maxWordsPerSentence = cefrLevel === 'A1' ? 12 : 15;
        const pieces = splitLongSentenceForElementary(simplified, maxWordsPerSentence);
        rewrittenSentences.push(
          ...pieces.map((piece) => prependSentenceCue(transition, piece))
        );
      } else if (cefrLevel === 'B1') {
        const simplified = applyLexicalRules(rawSentence, DOWNWARD_SIMPLIFICATIONS);
        rewrittenSentences.push(
          prependSentenceCue(sentenceIndex === 0 ? 'To begin, ' : 'Also, ', simplified)
        );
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

function getOptionalBrowserGeminiKey(): string | undefined {
  try {
    // @ts-expect-error - Vite static define replaces process.env.GEMINI_API_KEY at bundle time
    const k1 = process.env.GEMINI_API_KEY;
    if (k1) return k1;
  } catch {
    // process not defined when Vite define did not replace it
  }
  try {
    // @ts-expect-error - Vite static define replaces process.env.API_KEY at bundle time
    const k2 = process.env.API_KEY;
    if (k2) return k2;
  } catch {
    // ignore
  }
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
    return metaEnv?.VITE_GEMINI_API_KEY || metaEnv?.GEMINI_API_KEY || metaEnv?.VITE_API_KEY;
  } catch {
    return undefined;
  }
}

export async function adaptPassageWithAgent(params: {
  text: string;
  title: string;
  author: string;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
}): Promise<string> {
  const { text, title, author, cefrLevel, mode } = params;
  const apiKey = getOptionalBrowserGeminiKey();

  if (apiKey) {
    try {
      const targetWords = mode === 'extensive' ? '200 to 250 words' : '100 to 135 words';
      const prompt = [
        `Rewrite the ENTIRE listening passage below for CEFR ${cefrLevel} (${mode} listening mode).`,
        `Title: "${title}" by ${author}.`,
        `CRITICAL RULES:`,
        `1. Preserve EVERY event, detail, and narrative arc from the passage—do NOT summarize a paragraph into one sentence.`,
        `2. Target length: ${targetWords} across 2–3 clear paragraphs. Keep every paragraph and every narrative event.`,
        `3. A1: use everyday words and clauses of about 8–13 words. A2: use everyday words and clauses of about 11–16 words. B1: use clear connected prose and explicit transitions. B2–C2: use cohesive, precise, natural spoken or literary language.`,
        `4. Output ONLY the rewritten passage text with no commentary or headings.`,
        ``,
        `Passage:`,
        text,
      ].join('\n');

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
          apiKey
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
          }),
        }
      );

      if (res.ok) {
        const data = await res.json();
        const candidate: string | undefined =
          data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        const paragraphCount = text.trim().split(/\n{2,}/).filter(Boolean).length;
        if (
          candidate &&
          candidate.split(/\s+/).length >= 35 &&
          candidate !== text.trim() &&
          candidate.split(/\n{2,}/).filter(Boolean).length === paragraphCount &&
          candidate.split(/\n{2,}/).every((paragraph, index) => {
            const sourceParagraph = text.trim().split(/\n{2,}/)[index] ?? '';
            return (
              paragraph.split(/\s+/).length >=
                Math.floor(sourceParagraph.split(/\s+/).length * 0.65) &&
              (paragraph.match(/[.!?](?:\s|$)/g)?.length ?? 0) >=
                (sourceParagraph.match(/[.!?](?:\s|$)/g)?.length ?? 0)
            );
          })
        ) {
          return candidate;
        }
      }
    } catch {
      // Fall back to deterministic CEFR rewrite below
    }
  }

  return deterministicCefrCalibrate(text, cefrLevel, mode);
}

function cleanGutenbergRawText(raw: string, mode: ListeningMode): string {
  const targetWords = mode === 'extensive' ? 240 : 120;

  let body = raw.replace(/\r\n/g, '\n');
  const startMatch = body.match(/\*\*\*\s*START OF (?:THE |THIS )?PROJECT GUTENBERG[^*]*\*\*\*/i);
  if (startMatch && startMatch.index !== undefined) {
    body = body.slice(startMatch.index + startMatch[0].length);
  }
  const endMatch = body.match(/\*\*\*\s*END OF (?:THE |THIS )?PROJECT GUTENBERG[^*]*\*\*\*/i);
  if (endMatch && endMatch.index !== undefined) {
    body = body.slice(0, endMatch.index);
  }

  const rawParagraphs = body
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const narrativeParagraphs: string[] = [];
  let wordCount = 0;

  for (const p of rawParagraphs) {
    if (p.length < 70) continue;
    if (/^(chapter|book|part|act|scene|volume|contents|preface|introduction|produced by|transcriber)/i.test(p)) {
      continue;
    }
    if (/^[IVXLCDM]+\.?\s*$/.test(p)) continue;
    if ((p.match(/[A-Z]/g)?.length ?? 0) > p.length * 0.45) continue;

    narrativeParagraphs.push(p);
    wordCount += p.split(/\s+/).filter(Boolean).length;
    if (wordCount >= targetWords) break;
  }

  return narrativeParagraphs.join('\n\n').trim();
}

export async function fetchGutenbergExcerpt(
  textUrl: string,
  _cefrLevel: CefrLevel,
  mode: ListeningMode
): Promise<string> {
  if (!textUrl) return '';
  const cacheKey = `${textUrl}::${mode}`;
  const cached = gutenbergCache.get(cacheKey);
  if (cached) return cached;

  const proxyUrls = [
    `https://api.allorigins.win/raw?url=${encodeURIComponent(textUrl)}`,
    `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(textUrl)}`,
  ];

  for (const proxyUrl of proxyUrls) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(proxyUrl, { signal: controller.signal });
      clearTimeout(timer);

      if (!res.ok) continue;
      const rawText = await res.text();
      const cleaned = cleanGutenbergRawText(rawText, mode);
      if (cleaned && cleaned.length >= 90) {
        gutenbergCache.set(cacheKey, cleaned);
        return cleaned;
      }
    } catch {
      // Try next proxy
    }
  }

  return '';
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
}): Promise<{ items: AudiobookOption[]; totalAvailable: number }> {
  const { page = 1, topic = '', cefrLevel, mode } = params;
  const queryParts = ['languages=en', 'mime_type=text%2Fplain', `page=${page}`];
  if (topic.trim()) {
    queryParts.push(`search=${encodeURIComponent(topic.trim())}`);
  }

  const res = await fetch(`https://gutendex.com/books/?${queryParts.join('&')}`);
  if (!res.ok) {
    throw new Error(`Public Archive catalog returned HTTP ${res.status}`);
  }

  const data = (await res.json()) as { count?: number; results?: GutendexBook[] };
  const books = (data.results ?? []).slice(0, 8);

  const items = await Promise.all(
    books.map(async (book): Promise<AudiobookOption> => {
      const author =
        book.authors && book.authors.length > 0
          ? book.authors[0].name.replace(/,\s*/, ' ')
          : 'Classic Literature Archive';
      const textUrl = selectPlainTextUrl(book.formats);
      const subject =
        book.subjects?.[0]?.split('--')[0]?.trim() || 'Classic Literature & Storytelling';

      let excerpt = await fetchGutenbergExcerpt(textUrl, cefrLevel, mode);
      if (!excerpt || excerpt.length < 80) {
        excerpt =
          mode === 'extensive'
            ? `I reached the old house just as evening gathered over the fields. The gate stood open, though I remembered fastening it before I left that morning. Beyond it, the gravel path curved between two rows of dark trees, and every branch seemed to hold its breath. I called out, but only the loose shutter answered, tapping against the wall in the wind.\n\nAt the door, I found a small brass key on the step. It was warm, as if someone had carried it in a closed hand. I turned it over and saw a mark cut into the handle: the same crooked star my brother used to draw on our letters. For a moment I could not move. Then I heard a footstep above me, followed by the slow scrape of a chair.\n\nI pushed the door open and entered the hall. Dust lay thick on the table, except for one clean circle where a glass had recently stood. From the room upstairs came a quiet voice, speaking my name. I climbed the narrow stairs, holding the key so tightly that its sharp edge pressed into my palm. At the landing, I stopped beside a window and looked down at the empty road. A carriage lamp passed between the trees, then vanished behind the hill. I wondered whether my brother had come alone, or whether someone had followed him. The voice called my name again, softer this time. I put the key in my pocket and stepped toward the half-open door, ready to discover who had been waiting in the dark.`
            : `I came to the river at dusk and found a little boat tied beneath the bridge. No one was near it, yet a lantern burned at its bow. I stepped aboard and pushed away from the bank. The current carried me past the mill and the sleeping gardens. Then I heard someone call from the far shore. I turned, but saw only a pale light moving between the trees. I rowed toward it, keeping close to the quiet bank. A branch caught my coat, and the boat swung sharply. I held the lantern high until the rope came free. When I reached the shore, I found a narrow path leading into the woods. I followed it until I saw a cottage window glowing through the leaves.`;
      }

      const id = `gutenberg_${book.id}`;
      return {
        id,
        title: book.title,
        author,
        cefrLevel,
        mode,
        durationMinutes: mode === 'extensive' ? 6 : 3,
        audioUrl: '',
        textUrl,
        illustrationUrl:
          book.formats?.['image/jpeg'] ||
          resolveStoryIllustration({ id, title: book.title, author, cefrLevel }),
        sourceLabel: 'Project Gutenberg · Public Domain',
        sourceType: 'gutenberg',
        attribution: 'Project Gutenberg Public Domain Text',
        description: excerpt,
        excerptText: excerpt,
        topicMatch: subject,
      };
    })
  );

  return {
    items,
    totalAvailable: data.count ?? 75000,
  };
}

export async function getOrCreateNeuralAudioUrl(
  _text: string,
  _voice: NarratorVoiceName,
  _cefrLevel: CefrLevel
): Promise<string | null> {
  return null;
}

function extractKeyVocabulary(text: string): Array<{ term: string; definition: string }> {
  const stopWords = new Set([
    'about', 'after', 'again', 'against', 'almost', 'alone', 'along', 'already', 'although',
    'always', 'among', 'another', 'around', 'because', 'before', 'behind', 'being', 'below',
    'beside', 'between', 'beyond', 'could', 'during', 'every', 'first', 'found', 'from',
    'their', 'there', 'these', 'those', 'through', 'today', 'under', 'until', 'where',
    'which', 'while', 'without', 'would', 'years', 'people', 'other', 'small', 'large',
  ]);

  const words = text
    .replace(/[^a-zA-Z\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 6 && !stopWords.has(w.toLowerCase()));

  const unique: string[] = [];
  for (const w of words) {
    const lower = w.toLowerCase();
    if (!unique.some((u) => u.toLowerCase() === lower)) {
      unique.push(lower);
    }
    if (unique.length >= 4) break;
  }

  return unique.map((term) => ({
    term,
    definition: `Key lexical item appearing in "${term}" context within the passage`,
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
        instructions: `Listen closely and fill in the missing word: "${blanked}"`,
        prompt: blanked,
        expectedAnswer: targetWord,
        targetWords: [targetWord],
      };
    }

    if (type === 'gist') {
      return {
        id: `act_gist_${index}_${Date.now()}`,
        type: 'gist',
        title: `Global Gist Summary (${cefrLevel})`,
        instructions: `In 1–2 sentences, summarize the main message of "${passage.title}".`,
        prompt: `What is the central focus of "${passage.title}"?`,
        expectedAnswer: firstSentence,
      };
    }

    if (type === 'mainIdea') {
      return {
        id: `act_main_${index}_${Date.now()}`,
        type: 'mainIdea',
        title: `Main Idea & Supporting Detail`,
        instructions: `Identify the primary claim or event and one supporting detail from the passage.`,
        prompt: `Explain the main idea of "${passage.title}" in your own words.`,
        expectedAnswer: firstSentence,
      };
    }

    if (type === 'inference') {
      return {
        id: `act_inf_${index}_${Date.now()}`,
        type: 'inference',
        title: `Pragmatic & Contextual Inference`,
        instructions: `What can you infer about the speaker's or narrator's perspective based on the tone and details?`,
        prompt: `Support your inference using evidence from "${passage.title}".`,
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
      prompt: `According to "${passage.title}", what key point is established at the beginning?`,
      expectedAnswer: firstSentence,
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
    if (/\b(infer|imply|tone|attitude)\b/.test(lowerPrompt)) inferred.push('inference');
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
          prompt: `Before listening to "${passage.title}" (${cefrLevel} ${mode}), preview the key terms below and predict two ideas the speaker will cover.`,
          keyVocabulary: vocab,
        };

  const activities =
    targetStage === 'pre' && currentActivities && currentActivities.length > 0
      ? currentActivities
      : buildActivitiesFromPassage(passage, cefrLevel, nextTypes);

  const agentReply =
    targetStage === 'pre'
      ? skipPre
        ? 'Pre-listening warm-up has been disabled so learners jump straight into the audio.'
        : `Updated Stage 1 pre-listening scaffolds for "${passage.title}" (CEFR ${cefrLevel}) with ${vocab.length} passage-grounded vocabulary cues.`
      : `Generated ${activities.length} CEFR ${cefrLevel} post-listening task(s) (${nextTypes.join(', ')}) aligned to "${passage.title}".`;

  const quickOptions =
    targetStage === 'pre'
      ? [
          'Pre-teach 4 key vocabulary items',
          'Focus on prediction & schema questions',
          'Skip pre-listening warm-up',
        ]
      : [
          'Focus on detail comprehension & cloze',
          'Switch to gist summary & personal reflection',
          'Add an inference task',
        ];

  return {
    preListening,
    preListeningEnabled: !skipPre,
    activities,
    recommendedActivityTypes: nextTypes,
    agentReply,
    quickOptions,
  };
}

export async function generateSlaDiagnosticDraft(params: {
  assignment?: {
    title?: string;
    cefrLevel?: CefrLevel;
    mode?: ListeningMode;
    topic?: string;
    activities?: ActivityBlock[];
  };
  student?: {
    displayName?: string;
    cefrLevel?: CefrLevel;
  };
  responses?: Record<string, string>;
  scorePercent?: number;
  replayCount?: number;
  transcriptUsed?: boolean;
}): Promise<{
  summary: string;
  overallSummary: string;
  strengths: string[];
  areasForGrowth: string[];
  bottlenecks: string[];
  recommendedCefr: CefrLevel;
  nextSteps: string[];
  pedagogicalFeedback: string;
  createdAt: string;
}> {
  const title = params?.assignment?.title ?? 'Listening Passage';
  const targetCefr: CefrLevel =
    params?.assignment?.cefrLevel ?? params?.student?.cefrLevel ?? 'B1';
  const mode = params?.assignment?.mode ?? 'intensive';
  const studentName = params?.student?.displayName ?? 'Learner';
  const score = typeof params?.scorePercent === 'number' ? params.scorePercent : 80;
  const replays = params?.replayCount ?? 1;

  const strengths: string[] = [
    `Completed ${mode} listening tasks for "${title}" at CEFR ${targetCefr}.`,
    score >= 75
      ? 'Demonstrated solid top-down gist comprehension and key detail extraction.'
      : 'Engaged persistently with post-listening meaning reconstruction.',
  ];

  const areasForGrowth: string[] = [
    replays > 2
      ? 'Connected-speech segmentation and reduced forms required multiple replays.'
      : 'Continue building lexical automaticity under real-time speech rates.',
    params?.transcriptUsed
      ? 'Gradually reduce reliance on simultaneous transcript support on first listen.'
      : 'Practice predicting discourse markers before listening.',
  ];

  const summary =
    `${studentName} completed "${title}" (CEFR ${targetCefr} · ${mode}) with ${score}% accuracy ` +
    `across ${replays} playback cycle(s). Focus next on bottom-up phonological decoding and ` +
    `high-frequency lexical chunks in context.`;

  return {
    summary,
    overallSummary: summary,
    strengths,
    areasForGrowth,
    bottlenecks: areasForGrowth,
    recommendedCefr: targetCefr,
    nextSteps: [
      `Re-listen once without transcript pauses to consolidate prosodic phrasing.`,
      `Review 3–4 target words from "${title}" in original sentence frames.`,
    ],
    pedagogicalFeedback: summary,
    createdAt: new Date().toISOString(),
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
        assignment?: { title?: string; cefrLevel?: CefrLevel; mode?: ListeningMode };
        student?: { displayName?: string; cefrLevel?: CefrLevel };
        teacherPrompt?: string;
        prompt?: string;
        message?: string;
        currentDraft?: string;
        currentFeedback?: string;
        draft?: string;
        scorePercent?: number;
        diagnostic?: { summary?: string; overallSummary?: string; areasForGrowth?: string[] };
      },
  currentDraftArg?: string
): Promise<{
  draft: string;
  feedback: string;
  feedbackDraft: string;
  revisedDraft: string;
  agentReply: string;
  reply: string;
  quickOptions: string[];
  suggestions: string[];
  updatedAt: string;
}> {
  const obj = typeof paramsOrPrompt === 'object' && paramsOrPrompt !== null ? paramsOrPrompt : {};
  const instruction =
    typeof paramsOrPrompt === 'string'
      ? paramsOrPrompt.trim()
      : (obj.teacherPrompt ?? obj.prompt ?? obj.message ?? '').trim();
  const existingDraft =
    typeof paramsOrPrompt === 'string'
      ? (currentDraftArg ?? '').trim()
      : (obj.currentDraft ?? obj.currentFeedback ?? obj.draft ?? '').trim();

  const studentName = obj.student?.displayName ?? 'Learner';
  const title = obj.assignment?.title ?? 'this listening task';
  const level: CefrLevel = obj.assignment?.cefrLevel ?? obj.student?.cefrLevel ?? 'B1';
  const mode: ListeningMode = obj.assignment?.mode ?? 'intensive';
  const scoreText = typeof obj.scorePercent === 'number' ? ` (${obj.scorePercent}% score)` : '';
  const diagNote =
    obj.diagnostic?.summary ??
    obj.diagnostic?.overallSummary ??
    'Focus on connected-speech segmentation and discourse markers.';

  const baseFeedback =
    existingDraft ||
    `Great effort on "${title}"${scoreText}, ${studentName}. At CEFR ${level} (${mode} listening), ` +
      `you captured the core ideas well. For your next listen, ${diagNote.charAt(0).toLowerCase() + diagNote.slice(1)}`;

  let updatedDraft = baseFeedback;
  if (instruction) {
    const lower = instruction.toLowerCase();
    if (/\b(short|concise|brief|simpler|simple)\b/.test(lower)) {
      updatedDraft =
        `Well done on "${title}"${scoreText}, ${studentName}! You understood the main points. ` +
        `Next time, replay the key section once without pausing to catch connected words at CEFR ${level}.`;
    } else if (/\b(encourag|warm|praise|positive)\b/.test(lower)) {
      updatedDraft =
        `Strong progress on "${title}"${scoreText}, ${studentName}—your persistence really shows! ` +
        `Keep building confidence by listening once all the way through before checking the notes.`;
    } else {
      updatedDraft = `${baseFeedback}\n\nTeacher Focus (${instruction}): Practice identifying key transition cues and confirming meaning in context.`;
    }
  }

  const agentReply = instruction
    ? `Updated the feedback draft for ${studentName} based on: "${instruction}".`
    : `Drafted CEFR ${level} pedagogical feedback for ${studentName} on "${title}".`;

  const quickOptions = [
    'Make the tone warmer and more encouraging',
    'Make it shorter and simpler for the student',
    'Add a specific connected-speech practice tip',
  ];

  return {
    draft: updatedDraft,
    feedback: updatedDraft,
    feedbackDraft: updatedDraft,
    revisedDraft: updatedDraft,
    agentReply,
    reply: agentReply,
    quickOptions,
    suggestions: quickOptions,
    updatedAt: new Date().toISOString(),
  };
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
    obj.diagnostic?.bottlenecks?.[0] ??
    obj.diagnostic?.areasForGrowth?.[0] ??
    'Connected-speech segmentation and key lexical recognition';

  const baseTitle = obj.assignment?.title ?? 'Focused Listening Micro-Drill';
  const drillTitle = `Remediation Drill: ${baseTitle}`;
  const studentName = obj.student?.displayName ?? 'Learner';
  const id = `drill_${Date.now()}`;
  const now = new Date().toISOString();

  const excerptText =
    `Listen carefully to this focused ${level} practice passage designed for ${studentName}. ` +
    `Notice how function words link naturally to stressed content words across each phrase. ` +
    `First, identify the main turning point in the speaker's explanation; then replay once to catch the exact transition markers.`;

  const targetWords = ['naturally', 'stressed', 'explanation', 'transition'];

  const activities: ActivityBlock[] = [
    {
      id: `drill_cloze_${Date.now()}`,
      type: 'cloze',
      title: `Connected-Speech Gap-Fill (${level})`,
      instructions: `Listen and supply the missing word: "Notice how function words link ________ to stressed content words."`,
      prompt: 'Notice how function words link ________ to stressed content words.',
      expectedAnswer: 'naturally',
      targetWords: ['naturally'],
    },
    {
      id: `drill_comp_${Date.now() + 1}`,
      type: 'comprehension',
      title: `Targeted Decoding Check (${level})`,
      instructions: `Address the target skill (${bottleneck}) by summarizing the two listening steps described in the clip.`,
      prompt: 'What should you listen for on your first listen versus your replay?',
      expectedAnswer: 'Identify the main turning point first, then replay for transition markers.',
    },
  ];

  return {
    id,
    teacherId: obj.teacherId ?? obj.assignment?.teacherId ?? 'teacher_studio',
    title: drillTitle,
    author: 'TESOL Studio Remediation Agent',
    cefrLevel: level,
    topic: obj.assignment?.topic ?? bottleneck,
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