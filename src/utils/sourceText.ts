const GUTENBERG_START =
  /\*\*\*\s*START OF (?:THE |THIS )?PROJECT GUTENBERG[^\n]*\*\*\*/i;
const GUTENBERG_END =
  /\*\*\*\s*END OF (?:THE |THIS )?PROJECT GUTENBERG[^\n]*\*\*\*/i;
const SECTION_HEADING =
  /^\s*(?:(?:chapter|letter|book|part|volume)\s+(?:\d+|[ivxlcdm]+|the\s+\w+)\b|(?:chapter|letter)\s+(?:first|one)\b)/i;
const INDEX_HEADING =
  /^\s*(?:chapter|letter|book|part|volume)\s+(?:\d+|[ivxlcdm]+|the\s+\w+)\s*[.:—-]?\s*$/i;
const FRONT_MATTER_HEADING =
  /^\s*(?:table of )?contents\b|^\s*(?:dedication|acknowledg(?:e)?ments?|preface|foreword)\s*[.:—-]?\s*$/i;
const BOILERPLATE_LINE =
  /^\s*(?:project gutenberg(?:'s)?|produced by\b|transcribed by\b|proofread by\b|release date\b|language:\s|ebook #?\d+\b|illustration[s]?\b)/i;
const WIKIPEDIA_SUMMARY =
  /\(\s*summary from wikipedia\s*\)|\b(?:is|was)\s+(?:a|an)\s+(?:novel|collection of (?:\w+|\d+) stories|short[- ]story collection)\b/i;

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
  const hasGutenbergEnvelope = GUTENBERG_START.test(raw);
  const text = stripGutenbergEnvelope(raw);
  let lines = text.split('\n');
  if (hasGutenbergEnvelope) {
    const firstSection = lines.findIndex((line, index) => {
      if (!SECTION_HEADING.test(line.trim())) return false;
      for (const candidate of lines.slice(index + 1, index + 9)) {
        const nextLine = candidate.trim();
        if (!nextLine) continue;
        if (SECTION_HEADING.test(nextLine)) return false;
        if (nextLine.length >= 120) return true;
      }
      return false;
    });
    if (firstSection > 0) lines = lines.slice(firstSection);
  }
  const kept: string[] = [];
  let skippingFrontMatter = false;
  let skippingContents = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || BOILERPLATE_LINE.test(line)) continue;
    if (isDenseIndexLine(line)) continue;

    if (FRONT_MATTER_HEADING.test(line)) {
      skippingFrontMatter = !/contents/i.test(line);
      skippingContents = /contents/i.test(line);
      continue;
    }

    if (skippingFrontMatter) {
      if (SECTION_HEADING.test(line)) skippingFrontMatter = false;
      else continue;
    }

    if (skippingContents) {
      if (INDEX_HEADING.test(line)) continue;
      if (SECTION_HEADING.test(line)) continue;
      skippingContents = false;
    }

    if (INDEX_HEADING.test(line)) continue;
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
    /^\s*(?:dedication|acknowledg(?:e)?ments?|preface|foreword)\s*$/im.test(text)
  ) {
    issues.push('Project Gutenberg boilerplate remains in the passage.');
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
