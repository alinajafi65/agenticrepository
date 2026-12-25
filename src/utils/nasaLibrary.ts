import type { AudiobookOption } from '../types';
import {
  classifyListeningMode,
  formatCompactDuration,
  probeMediaDurationSeconds,
} from './mediaClassification';

export const NASA_SEED_QUERIES = [
  'mars rover',
  'apollo 11',
  'james webb',
  'earth climate',
  'international space station',
];

interface NasaSearchItem {
  href?: string;
  data?: Array<{
    nasa_id?: string;
    title?: string;
    description?: string;
    date_created?: string;
  }>;
}

interface NasaSearchResponse {
  collection?: {
    items?: NasaSearchItem[];
  };
}

function decodeHtml(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function stripHtml(text: string): string {
  return decodeHtml(text)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Convert SRT or WebVTT captions to plain readable transcript text. */
export function captionsToPlainText(raw: string): string {
  const text = raw.replace(/\r\n?/g, '\n');
  if (/^WEBVTT/i.test(text.trim()) || /-->/.test(text) || /^\d+\s*$/m.test(text)) {
    const lines = text
      .split('\n')
      .map((line) => line.trim())
      .filter(
        (line) =>
          line &&
          !/^WEBVTT/i.test(line) &&
          !/^NOTE\b/.test(line) &&
          !/^\d+$/.test(line) &&
          !line.includes('-->')
      )
      .map((line) =>
        line
          .replace(/^>\s*/, '')
          .replace(/<[^>]+>/g, '')
          .replace(/\{\\[^}]+\}/g, '')
          .trim()
      )
      .filter(Boolean);
    const deduped: string[] = [];
    for (const line of lines) {
      if (deduped[deduped.length - 1] !== line) deduped.push(line);
    }
    return deduped.join(' ').replace(/\s+/g, ' ').trim();
  }
  return stripHtml(text);
}

function pickMp4Url(hrefs: string[]): string | null {
  const videos = hrefs
    .map((href) => href.replace(/^http:/i, 'https:').replace(/ /g, '%20'))
    .filter((href) => /\.mp4(\?|$)/i.test(href));
  const preferred = ['~mobile.mp4', '~small.mp4', '~medium.mp4', '~orig.mp4'];
  for (const suffix of preferred) {
    const match = videos.find((href) => href.toLowerCase().includes(suffix));
    if (match) return match;
  }
  return videos[0] ?? null;
}

async function fetchNasaVideo(nasaId: string, limit: number): Promise<string | null> {
  const res = await fetch(`https://images-api.nasa.gov/asset/${encodeURIComponent(nasaId)}`);
  if (!res.ok) return null;
  const json = (await res.json()) as { collection?: { items?: Array<{ href?: string }> } };
  const hrefs = (json.collection?.items ?? [])
    .map((item) => item.href ?? '')
    .filter(Boolean);
  // Ignore captions inside the asset list; keep only MP4 files.
  void limit;
  return pickMp4Url(hrefs);
}

async function fetchNasaCaptionData(
  nasaId: string
): Promise<{ text: string; durationSeconds?: number }> {
  try {
    const res = await fetch(`/api/nasa/captions?id=${encodeURIComponent(nasaId)}`);
    if (!res.ok) return { text: '' };
    const json = (await res.json()) as { text?: string };
    const raw = json.text || '';
    const durationSeconds = raw ? extractMaxCaptionSeconds(raw) : undefined;
    const text = raw ? captionsToPlainText(raw) : '';
    return { text: text.length >= 40 ? text : '', durationSeconds };
  } catch {
    return { text: '' };
  }
}

function buildNasaOption(
  input: { nasaId: string; title: string; description: string; date?: string },
  videoUrl: string,
  transcript: string,
  index: number,
  captionDurationSeconds?: number
): AudiobookOption {
  const cleanTitle = stripHtml(input.title) || input.nasaId;
  const cleanDescription = stripHtml(input.description);
  const text = transcript || cleanDescription || cleanTitle;
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const isBriefingTitle = /\b(briefing|press conference|webinar|lecture|full\s+launch|full\s+event|mission\s+update|live\s+coverage|q&a|town\s+hall|symposium|panel|broadcast)\b/i.test(
    `${cleanTitle} ${cleanDescription}`
  );
  const estimatedSeconds =
    typeof captionDurationSeconds === 'number' && captionDurationSeconds > 0
      ? Math.round(captionDurationSeconds)
      : transcript
        ? Math.max(60, Math.round((words / 130) * 60))
        : isBriefingTitle
          ? 1800
          : Math.max(90, Math.round((words / 130) * 60));
  const minutes = Math.max(1, Math.round(estimatedSeconds / 60));
  const mode = classifyListeningMode(estimatedSeconds);
  const detailsUrl = `https://images.nasa.gov/details/${encodeURIComponent(input.nasaId)}`;
  return {
    id: `nasa_${index}_${input.nasaId.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 48)}`,
    title: cleanTitle,
    author: 'NASA Image and Video Library',
    cefrLevel: 'B1',
    mode,
    durationMinutes: minutes,
    durationSeconds: estimatedSeconds,
    durationLabel: formatCompactDuration(estimatedSeconds),
    audioUrl: videoUrl,
    videoUrl,
    embedUrl: videoUrl,
    embedType: 'mp4',
    sourcePageUrl: detailsUrl,
    sourceLabel: 'NASA Image and Video Library (Public Domain)',
    sourceType: 'nasa',
    attribution: 'NASA Image and Video Library (Public Domain)',
    description:
      cleanDescription ||
      `NASA video from the Image and Video Library: ${cleanTitle}.`,
    excerptText: text,
    topicMatch: 'Space Science & Exploration · Live NASA Archive',
    fromLiveApi: true,
  };
}

function extractMaxCaptionSeconds(raw: string): number | undefined {
  const matches = Array.from(
    raw.matchAll(/-->\s*(\d{1,2}):(\d{2}):(\d{2})(?:[.,]\d+)?/g)
  );
  if (matches.length === 0) return undefined;
  let maxSec = 0;
  for (const m of matches) {
    const secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    if (secs > maxSec) maxSec = secs;
  }
  return maxSec > 0 ? maxSec : undefined;
}

/**
 * Probes real MP4 metadata duration for NASA items and reclassifies each item
 * strictly into Intensive (<= 480s) or Extensive (> 480s).
 */
export async function resolveNasaVideoDurations(
  items: AudiobookOption[]
): Promise<AudiobookOption[]> {
  const updates = await Promise.all(
    items.map(async (item) => {
      const url = item.videoUrl || item.embedUrl || item.audioUrl;
      if (!url) return item;
      const secs = await probeMediaDurationSeconds(url, 6000);
      if (!secs || secs <= 0) return item;
      return {
        ...item,
        durationSeconds: secs,
        durationMinutes: Math.max(1, Math.round(secs / 60)),
        durationLabel: formatCompactDuration(secs),
        mode: classifyListeningMode(secs),
      };
    })
  );
  return updates;
}

/**
 * Search the NASA Image and Video Library for videos and resolve each item to a
 * lightweight MP4 stream plus captions (or its description as a fallback).
 */
export async function fetchNasaCatalog(query: string, maxItems = 8): Promise<AudiobookOption[]> {
  const trimmed = query.trim();
  const queries = trimmed ? [trimmed] : NASA_SEED_QUERIES;
  const seedMode = !trimmed;
  const perQuery = seedMode ? 2 : maxItems;

  const searchResults = await Promise.all(
    queries.map(async (q) => {
      try {
        const url = `https://images-api.nasa.gov/search?q=${encodeURIComponent(q)}&media_type=video&page_size=${perQuery}`;
        const res = await fetch(url);
        if (!res.ok) return [] as NasaSearchItem[];
        const json = (await res.json()) as NasaSearchResponse;
        return json.collection?.items ?? [];
      } catch {
        return [] as NasaSearchItem[];
      }
    })
  );

  const seen = new Set<string>();
  const candidates: Array<{
    nasaId: string;
    title: string;
    description: string;
    date?: string;
  }> = [];
  for (const item of searchResults.flat()) {
    const data = item.data?.[0];
    const nasaId = data?.nasa_id?.trim();
    if (!nasaId || seen.has(nasaId)) continue;
    seen.add(nasaId);
    candidates.push({
      nasaId,
      title: data?.title ?? nasaId,
      description: data?.description ?? '',
      date: data?.date_created,
    });
    if (candidates.length >= maxItems) break;
  }

  const options = await Promise.all(
    candidates.map(async (candidate, index) => {
      const [videoUrl, captionData] = await Promise.all([
        fetchNasaVideo(candidate.nasaId, maxItems),
        fetchNasaCaptionData(candidate.nasaId),
      ]);
      if (!videoUrl) return null;
      return buildNasaOption(
        candidate,
        videoUrl,
        captionData.text,
        index,
        captionData.durationSeconds
      );
    })
  );

  return options.filter((option): option is AudiobookOption => Boolean(option));
}
