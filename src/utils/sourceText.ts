const GUTENBERG_START =
  /\*\*\*\s*START OF (?:THE |THIS )?PROJECT GUTENBERG[^\n]*\*\*\*/i;
const GUTENBERG_END =
  /\*\*\*\s*END OF (?:THE |THIS )?PROJECT GUTENBERG[^\n]*\*\*\*/i;
const SECTION_HEADING =
  /^\s*(?:(?:chapter|letter|book|part|volume)\s+(?:\d+|[ivxlcdm]+|the\s+\w+)\b|(?:chapter|letter)\s+(?:first|one)\b)/i;
const NARRATIVE_START_HEADING =
  /^\s*(?:chapter\s+(?:1|i|first|one)|letter\s+(?:1|i|first|one))\b/i;
const INDEX_HEADING =
  /^\s*(?:chapter|letter|book|part|volume)\s+(?:\d+|[ivxlcdm]+|the\s+\w+)\s*[.:—-]?\s*$/i;
const ROMAN_HEADING = /^\s*[IVXLCDM]+\.(?:\s+.*)?\s*$/;
const FRONT_MATTER_HEADING =
  /^\s*(?:table of )?contents\b|^\s*(?:dedication|acknowledg(?:e)?ments?|preface|foreword|introduction)\s*[.:—-]?\s*$/i;
const BOILERPLATE_LINE =
  /^\s*(?:project gutenberg(?:'s)?|produced by\b|transcribed by\b|proofread by\b|release date\b|language:\s|ebook #?\d+\b|illustration[s]?\b)/i;
const WIKIPEDIA_SUMMARY =
  /\(\s*summary from wikipedia\s*\)|\b(?:is|was)\s+(?:a|an)\s+(?:novel|collection of (?:\w+|\d+) stories|short[- ]story collection)\b/i;
const FRONT_MATTER_MARKERS =
  /\[Illustration|PUBLISHER|CHISWICK PRESS|CHARING CROSS|Preface by|edited by|translated by/i;

function isNarrativeParagraph(paragraph: string): boolean {
  const text = paragraph.replace(/\s+/g, ' ').trim();
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const uppercaseCount = (text.match(/[A-Z]/g) ?? []).length;
  return (
    text.length >= 120 &&
    wordCount >= 18 &&
    /[.!?]["'’”)]*(?:\s|$)/.test(text) &&
    uppercaseCount <= text.length * 0.45 &&
    !FRONT_MATTER_MARKERS.test(text)
  );
}

function isNarrativeLead(paragraph: string): boolean {
  const text = paragraph.replace(/\s+/g, ' ').trim();
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const uppercaseCount = (text.match(/[A-Z]/g) ?? []).length;
  return (
    text.length >= 20 &&
    wordCount >= 4 &&
    /[.!?]["'’”)]*(?:\s|$)/.test(text) &&
    /\b(?:the|a|an|i|he|she|it|we|they|my|our|who|when|as|of|to|and|but|that|this|there|was|were|is|are|had|has|have)\b/i.test(
      text
    ) &&
    uppercaseCount <= text.length * 0.45 &&
    !FRONT_MATTER_MARKERS.test(text)
  );
}

function findNarrativeStart(lines: string[]): number {
  const paragraphs: Array<{ start: number; text: string }> = [];
  let start = 0;
  while (start < lines.length) {
    while (start < lines.length && !lines[start].trim()) start += 1;
    if (start >= lines.length) break;
    let end = start;
    while (end + 1 < lines.length && lines[end + 1].trim()) end += 1;
    paragraphs.push({ start, text: lines.slice(start, end + 1).join(' ').trim() });
    start = end + 1;
  }

  for (let index = 0; index < paragraphs.length; index += 1) {
    const heading = paragraphs[index].text.replace(/\s+/g, ' ').trim();
    if (!NARRATIVE_START_HEADING.test(heading)) continue;

    let firstProseStart = -1;
    for (let bodyIndex = index + 1; bodyIndex < paragraphs.length; bodyIndex += 1) {
      const paragraph = paragraphs[bodyIndex];
      if (SECTION_HEADING.test(paragraph.text.replace(/\s+/g, ' ').trim())) break;
      if (isNarrativeParagraph(paragraph.text)) {
        return firstProseStart >= 0 ? firstProseStart : paragraph.start;
      }
      if (firstProseStart < 0 && isNarrativeLead(paragraph.text)) {
        firstProseStart = paragraph.start;
      }
    }
  }

  return -1;
}

function isDenseIndexLine(line: string): boolean {
  const labels = line.match(/\b(?:chapter|letter|book|part|volume)\s+(?:\d+|[ivxlcdm]+)\b/gi) ?? [];
  return labels.length >= 3;
}

function stripGutenbergEnvelope(raw: string): string {
  let text = raw.replace(/\r\n?/g, '\n');
  const start = GUTENBERG_START.exec(text);
  if (start?.index !== undefined) text = text.slice(start.index + start[0].length);
  const end = GUTENBERG_END.exec(text);
  if (end?.index !== undefined) text = text.slice(0, end.index);
  return text;
}

export function sanitizeSourceText(raw: string): string {
  const text = stripGutenbergEnvelope(raw)
    .replace(/\[Illustration:[\s\S]*?\]/gi, '')
    .replace(/_+([^_]+)_+/g, '$1');
  let lines = text.split('\n');
  const narrativeStart = findNarrativeStart(lines);
  if (narrativeStart >= 0) lines = lines.slice(narrativeStart);

  const kept: string[] = [];
  let skippingFrontMatter = false;
  let skippingContents = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (kept.length > 0 && kept[kept.length - 1] !== '') kept.push('');
      continue;
    }
    if (BOILERPLATE_LINE.test(line)) continue;
    if (isDenseIndexLine(line)) continue;

    if (FRONT_MATTER_HEADING.test(line)) {
      const isContents = /contents/i.test(line);
      if (isContents) kept.length = 0;
      skippingFrontMatter = !isContents;
      skippingContents = isContents;
      continue;
    }

    if (skippingFrontMatter) {
      if (SECTION_HEADING.test(line)) skippingFrontMatter = false;
      else continue;
    }

    if (skippingContents) {
      if (INDEX_HEADING.test(line) || ROMAN_HEADING.test(line)) continue;
      if (SECTION_HEADING.test(line)) continue;
      skippingContents = false;
    }

    if (INDEX_HEADING.test(line) || ROMAN_HEADING.test(line)) continue;
    kept.push(rawLine);
  }

  return kept
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function findUncleanSourceIssues(text: string): string[] {
  const issues: string[] = [];
  if (WIKIPEDIA_SUMMARY.test(text)) {
    issues.push('An encyclopedia or Wikipedia summary is not a listening passage.');
  }
  if (
    /\*\*\*\s*(?:START|END) OF (?:THE |THIS )?PROJECT GUTENBERG/i.test(text) ||
    /\b(?:produced by|transcribed by|proofread by)\b/i.test(text) ||
    /^\s*(?:dedication|acknowledg(?:e)?ments?|preface|foreword|introduction)\s*$/im.test(text)
  ) {
    issues.push('Project Gutenberg boilerplate remains in the passage.');
  }
  if (FRONT_MATTER_MARKERS.test(text)) {
    issues.push('Publisher, illustration, or editorial front matter remains in the passage.');
  }
  const nonEmptyLines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const isAllCapsLine = (line: string) =>
    /[A-Z]/.test(line) &&
    !/[a-z]/.test(line) &&
    (line.match(/[A-Z]/g)?.length ?? 0) >= 4 &&
    line.length <= 100;
  if (nonEmptyLines.some((line, index) => isAllCapsLine(line) && isAllCapsLine(nonEmptyLines[index + 1] ?? ''))) {
    issues.push('Consecutive all-caps printer or imprint lines remain in the passage.');
  }
  if (/^\s*(?:table of )?contents\s*$/im.test(text)) {
    issues.push('A table-of-contents heading remains in the passage.');
  }
  const indexLabels = text.match(/\b(?:chapter|letter)\s+(?:\d+|[ivxlcdm]+)\b/gi) ?? [];
  if (indexLabels.length >= 6) {
    issues.push('Chapter or letter index density remains in the passage.');
  }
  if (
    text.trim() &&
    (!/[.!?]["'’”)]*\s*$/.test(text.trim()) ||
      /\b(?:and|but|because|although|which|that|when|while|if|to|of|with|for),?\s*[.!?]["'’”)]*$/i.test(
        text.trim()
      ))
  ) {
    issues.push('The passage ends mid-clause or without terminal punctuation.');
  }
  return issues;
}

export function extractNarrativeExcerpt(raw: string, targetWords: number, maxWords: number): string {
  const body = sanitizeSourceText(raw);
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => {
      if (p.length < 70) return false;
      if (/^(chapter|book|part|act|scene|volume|contents|preface|introduction|produced by|transcriber)/i.test(p)) {
        return false;
      }
      if (/^[IVXLCDM]+\.?\s*$/.test(p)) return false;
      if ((p.match(/[A-Z]/g)?.length ?? 0) > p.length * 0.45) return false;
      return true;
    });
  if (paragraphs.length === 0) return '';

  const text = paragraphs.join(' ').replace(/\s+/g, ' ').trim();
  const protectedText = text.replace(
    /\b(Mr|Mrs|Ms|Dr|St|Mt|Jr|Sr|Capt|Col|Gen|Lieut|Rev|Hon)\./g,
    '$1\u0000'
  );
  const sentences = protectedText
    .match(/[^.!?]+[.!?]+["'’”)]*|[^.!?]+$/g)
    ?.map((sentence) => sentence.replace(/\u0000/g, '.').trim())
    .filter(Boolean);
  if (!sentences || sentences.length === 0) return '';

  const selected: string[] = [];
  let wordCount = 0;
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).filter(Boolean).length;
    if (selected.length > 0 && wordCount + words > maxWords) break;
    selected.push(sentence);
    wordCount += words;
    if (wordCount >= targetWords) break;
  }

  return truncateAtSentenceBoundary(selected.join(' '), Number.MAX_SAFE_INTEGER);
}

export function truncateAtSentenceBoundary(text: string, maxLength: number): string {
  const normalized = text.trim();
  const limit = Math.max(0, maxLength);
  const sentenceEnds = Array.from(normalized.matchAll(/[.!?]["'’”)]*(?=\s|$)/g));
  const end = sentenceEnds
    .filter((match) => (match.index ?? -1) + match[0].length <= limit)
    .at(-1);
  if (end) return normalized.slice(0, (end.index ?? 0) + end[0].length).trim();
  return '';
}

const MISSING_PUNCTUATION_ISSUE =
  'The passage ends mid-clause or without terminal punctuation.';
const DANGLING_CLAUSE_END_RE =
  /\b(?:and|but|because|although|which|that|when|while|if|to|of|with|for),?\s*$/i;

export function hasMissingTerminalPunctuationOnly(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const issues = findUncleanSourceIssues(trimmed);
  if (issues.length !== 1 || issues[0] !== MISSING_PUNCTUATION_ISSUE) return false;
  if (/[.!?]["'’”)]*\s*$/.test(trimmed)) return false;
  if (DANGLING_CLAUSE_END_RE.test(trimmed)) return false;
  return true;
}

export function appendTerminalPunctuation(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  if (/[.!?]["'’”)]*$/.test(trimmed)) return trimmed;
  const withoutTrailingSep = trimmed.replace(/[,;:\s]+$/, '');
  return `${withoutTrailingSep}.`;
}

/**
 * Parses clip timestamp input accepting blank (undefined), raw seconds (e.g. "90"),
 * mm:ss (e.g. "1:30"), or hh:mm:ss (e.g. "1:02:03"). Returns null for invalid input.
 */
export function parseClipTimeInput(raw: string): number | undefined | null {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (/^\d+$/.test(trimmed)) {
    const secs = Number.parseInt(trimmed, 10);
    return Number.isFinite(secs) && secs >= 0 ? secs : null;
  }

  const mmss = trimmed.match(/^(\d+):([0-5]?\d)$/);
  if (mmss) {
    const mins = Number.parseInt(mmss[1], 10);
    const secs = Number.parseInt(mmss[2], 10);
    if (!Number.isFinite(mins) || !Number.isFinite(secs)) return null;
    return mins * 60 + secs;
  }

  const hhmmss = trimmed.match(/^(\d+):([0-5]?\d):([0-5]?\d)$/);
  if (hhmmss) {
    const hrs = Number.parseInt(hhmmss[1], 10);
    const mins = Number.parseInt(hhmmss[2], 10);
    const secs = Number.parseInt(hhmmss[3], 10);
    if (!Number.isFinite(hrs) || !Number.isFinite(mins) || !Number.isFinite(secs)) {
      return null;
    }
    return hrs * 3600 + mins * 60 + secs;
  }

  return null;
}

export type ParsedVideoLink =
  | { kind: 'youtube'; videoId: string; normalizedUrl: string }
  | { kind: 'ted_talk'; tedUrl: string; embedUrl: string }
  | { kind: 'archive'; archiveId: string; embedUrl: string; externalUrl: string }
  | { kind: 'peertube'; embedUrl: string; externalUrl: string }
  | { kind: 'vimeo'; videoId: string; embedUrl: string; externalUrl: string }
  | {
      kind: 'direct';
      videoUrl: string;
      externalUrl: string;
      embedType: 'mp4' | 'webm';
    };

/**
 * Detect common non-YouTube and YouTube video links and convert them to a
 * safe embed or direct stream URL. Returns null when the link is not supported.
 */
export function parseVideoLink(rawUrl: string): ParsedVideoLink | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return {
      kind: 'youtube',
      videoId: trimmed,
      normalizedUrl: `https://www.youtube.com/watch?v=${trimmed}`,
    };
  }

  const ytPatterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/|youtube-nocookie\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
    /[?&]v=([a-zA-Z0-9_-]{11})/,
  ];
  for (const re of ytPatterns) {
    const match = trimmed.match(re);
    if (match?.[1]) {
      return {
        kind: 'youtube',
        videoId: match[1],
        normalizedUrl: `https://www.youtube.com/watch?v=${match[1]}`,
      };
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

    if (host === 'ted.com' || host === 'embed.ted.com') {
      const slugMatch = parsed.pathname.replace(/\/+$/, '').match(/^\/talks\/([^/?#]+)/);
      if (slugMatch?.[1]) {
        return {
          kind: 'ted_talk',
          tedUrl: `https://www.ted.com/talks/${slugMatch[1]}`,
          embedUrl: `https://embed.ted.com/talks/${slugMatch[1]}?language=en`,
        };
      }
    }

    if (host === 'archive.org') {
      const segments = parsed.pathname.split('/').filter(Boolean);
      const markerIndex = segments.findIndex((s) => s === 'details' || s === 'embed');
      const id = markerIndex >= 0 ? segments[markerIndex + 1] : segments[0];
      if (id && /^[a-zA-Z0-9._-]+$/.test(id)) {
        return {
          kind: 'archive',
          archiveId: id,
          embedUrl: `https://archive.org/embed/${id}`,
          externalUrl: `https://archive.org/details/${id}`,
        };
      }
    }

    const peerTubeMatch = parsed.pathname.match(/^\/(?:w|videos\/watch)\/([A-Za-z0-9-]+)/);
    if (peerTubeMatch?.[1]) {
      return {
        kind: 'peertube',
        embedUrl: `${parsed.origin}/videos/embed/${peerTubeMatch[1]}`,
        externalUrl: trimmed,
      };
    }

    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const segments = parsed.pathname.split('/').filter(Boolean);
      const numeric = [...segments].reverse().find((s) => /^\d+$/.test(s));
      if (numeric) {
        return {
          kind: 'vimeo',
          videoId: numeric,
          embedUrl: `https://player.vimeo.com/video/${numeric}`,
          externalUrl: `https://vimeo.com/${numeric}`,
        };
      }
    }

    if (/\.(mp4|webm)$/i.test(parsed.pathname)) {
      return {
        kind: 'direct',
        videoUrl: parsed.toString(),
        externalUrl: parsed.toString(),
        embedType: /\.webm$/i.test(parsed.pathname) ? 'webm' : 'mp4',
      };
    }
  } catch {
    return null;
  }

  return null;
}

export function buildVideoEmbedPreviewUrl(
  parsed:
    | { kind: 'youtube'; videoId: string }
    | { kind: 'ted_talk'; embedUrl: string }
    | { kind: 'archive'; embedUrl: string }
    | { kind: 'peertube'; embedUrl: string }
    | { kind: 'vimeo'; embedUrl: string }
    | { kind: 'direct'; videoUrl: string },
  startSeconds?: number,
  endSeconds?: number
): string {
  if (parsed.kind === 'direct') return parsed.videoUrl;
  if (parsed.kind === 'ted_talk' || parsed.kind === 'vimeo' || parsed.kind === 'peertube') {
    return parsed.embedUrl;
  }
  const params = new URLSearchParams();
  if (typeof startSeconds === 'number' && Number.isFinite(startSeconds) && startSeconds > 0) {
    params.set('start', String(Math.floor(startSeconds)));
  }
  if (
    typeof endSeconds === 'number' &&
    Number.isFinite(endSeconds) &&
    endSeconds > 0 &&
    (typeof startSeconds !== 'number' || endSeconds > startSeconds)
  ) {
    params.set('end', String(Math.floor(endSeconds)));
  }
  if (parsed.kind === 'archive') {
    const qs = params.toString();
    return qs ? `${parsed.embedUrl}?${qs}` : parsed.embedUrl;
  }
  params.set('rel', '0');
  params.set('cc_load_policy', '1');
  return `https://www.youtube-nocookie.com/embed/${parsed.videoId}?${params.toString()}`;
}

export function buildYouTubeWatchUrl(videoId: string, startSeconds?: number): string {
  const params = new URLSearchParams({ v: videoId });
  if (typeof startSeconds === 'number' && Number.isFinite(startSeconds) && startSeconds > 0) {
    params.set('t', `${Math.floor(startSeconds)}s`);
  }
  return `https://www.youtube.com/watch?${params.toString()}`;
}

export function buildYouTubeClipShortUrl(videoId: string, startSeconds?: number): string {
  const cleanStart =
    typeof startSeconds === 'number' && Number.isFinite(startSeconds) && startSeconds > 0
      ? Math.floor(startSeconds)
      : 0;
  return `https://youtu.be/${videoId}?t=${cleanStart}`;
}

export function buildYouTubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

