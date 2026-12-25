import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import {
  extractNarrativeExcerpt,
  findUncleanSourceIssues,
  sanitizeSourceText,
  truncateAtSentenceBoundary,
} from './src/utils/sourceText';
import { getVerifiedClassicExcerpt } from './src/utils/archiveFallback';
import {
  countPassageWords,
  getExtensivePublicDomainExcerpt,
} from './src/data/extensivePublicDomain';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env manually if present without requiring extra dependencies
const envPath = path.resolve(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'studio-state.json');

const TEXT_MODEL = 'gemini-3.5-flash-lite';
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

// Audio TTS requires v1beta (SDK 3.0+ defaults to v1).
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

function hasGeminiApiKey(): boolean {
  return Boolean((process.env.GEMINI_API_KEY || '').trim());
}

const MAX_CATALOG_PAGES = 30;
const ARCHIVE_PAGE_SIZE = 10;
const ARCHIVE_CACHE_TTL_MS = 5 * 60 * 1000;
const archiveSearchCache = new Map<
  string,
  { expiresAt: number; value: Record<string, unknown> }
>();
const COVER_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const coverImageCache = new Map<
  string,
  { expiresAt: number; contentType: string; body: Buffer }
>();
const ALLOWED_VOICES = new Set([
  'Aoede',
  'Kore',
  'Puck',
  'Zephyr',
  'Charon',
  'Fenrir',
  'Leda',
  'Orus',
  'Schedar',
]);

interface TedCatalogEntry {
  id: string;
  title: string;
  author: string;
  description: string;
  url: string;
  embedUrl: string;
  externalUrl: string;
  sourceLabel: 'TED Talk' | 'TED-Ed' | 'YouTube';
  sourceType: 'ted' | 'youtube';
  durationMinutes: number;
  cefrLevel: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
  topicMatch: string;
  excerptText: string;
}

const TED_CATALOG: TedCatalogEntry[] = [
  {
    id: 'ted_growth_mindset',
    title: 'The Power of Believing That You Can Improve',
    author: 'Carol Dweck',
    description: 'Clear, engaging talk introducing growth mindset and the phrase “not yet” in learning.',
    url: 'https://www.ted.com/talks/carol_dweck_the_power_of_believing_that_you_can_improve',
    externalUrl: 'https://www.ted.com/talks/carol_dweck_the_power_of_believing_that_you_can_improve',
    embedUrl: 'https://embed.ted.com/talks/carol_dweck_the_power_of_believing_that_you_can_improve',
    sourceLabel: 'TED Talk',
    sourceType: 'ted',
    durationMinutes: 10,
    cefrLevel: 'B1',
    topicMatch: 'Education & Growth Mindset',
    excerptText:
      'In a high school in Chicago, students who did not pass a course received the grade "Not Yet" instead of failing. That single phrase reframed setbacks as part of a learning curve, encouraging learners to keep trying, ask for feedback, and believe their abilities grow with effort.',
  },
  {
    id: 'ted_procrastinator',
    title: 'Inside the Mind of a Master Procrastinator',
    author: 'Tim Urban',
    description: 'Humorous storytelling illustrating short-term distraction versus long-term goals.',
    url: 'https://www.ted.com/talks/tim_urban_inside_the_mind_of_a_master_procrastinator',
    externalUrl: 'https://www.ted.com/talks/tim_urban_inside_the_mind_of_a_master_procrastinator',
    embedUrl: 'https://embed.ted.com/talks/tim_urban_inside_the_mind_of_a_master_procrastinator',
    sourceLabel: 'TED Talk',
    sourceType: 'ted',
    durationMinutes: 14,
    cefrLevel: 'B2',
    topicMatch: 'Psychology & Habits',
    excerptText:
      'We all have a rational decision-maker in our brain, but procrastinators also share the wheel with an instant-gratification monkey. Only when the deadline approaches does the panic monster wake up and steer everyone back toward the work that truly matters.',
  },
  {
    id: 'ted_sleep',
    title: 'Sleep Is Your Superpower',
    author: 'Matt Walker',
    description: 'Accessible science presentation explaining how sleep strengthens memory and focus.',
    url: 'https://www.ted.com/talks/matt_walker_sleep_is_your_superpower',
    externalUrl: 'https://www.ted.com/talks/matt_walker_sleep_is_your_superpower',
    embedUrl: 'https://embed.ted.com/talks/matt_walker_sleep_is_your_superpower',
    sourceLabel: 'TED Talk',
    sourceType: 'ted',
    durationMinutes: 19,
    cefrLevel: 'B2',
    topicMatch: 'Health & Neuroscience',
    excerptText:
      'A full night of sleep does far more than restore physical energy. Before you study, sleep prepares the brain to absorb new information; after you study, it saves and connects those memories so you can recall them accurately the next day.',
  },
  {
    id: 'teded_bilingual',
    title: 'The Benefits of a Bilingual Brain',
    author: 'Mia Nacamulli · TED-Ed',
    description: 'Animated TED-Ed lesson explaining how learning multiple languages shapes the brain.',
    url: 'https://www.youtube.com/watch?v=MMmOLN5zBLY',
    externalUrl: 'https://www.youtube.com/watch?v=MMmOLN5zBLY',
    embedUrl: 'https://www.youtube-nocookie.com/embed/MMmOLN5zBLY?rel=0&modestbranding=1',
    sourceLabel: 'TED-Ed',
    sourceType: 'youtube',
    durationMinutes: 5,
    cefrLevel: 'B1',
    topicMatch: 'Language Learning & Science',
    excerptText:
      'Knowing two or more languages gives the brain a constant workout. As bilingual speakers switch between vocabulary and grammar systems, they strengthen attention, problem-solving flexibility, and long-term cognitive resilience across every stage of life.',
  },
  {
    id: 'teded_ocean_currents',
    title: 'How Do Ocean Currents Work?',
    author: 'Jennifer Verduin · TED-Ed',
    description: 'Crisp scientific explanation of wind, temperature, and salinity moving Earth’s oceans.',
    url: 'https://www.youtube.com/watch?v=p4pWafuvdrY',
    externalUrl: 'https://www.youtube.com/watch?v=p4pWafuvdrY',
    embedUrl: 'https://www.youtube-nocookie.com/embed/p4pWafuvdrY?rel=0&modestbranding=1',
    sourceLabel: 'TED-Ed',
    sourceType: 'youtube',
    durationMinutes: 5,
    cefrLevel: 'B2',
    topicMatch: 'Ocean Exploration',
    excerptText:
      'Massive rivers of water circulate continuously across the globe, driven by surface winds, Earth’s rotation, and differences in temperature and saltiness. These ocean currents regulate coastal climates and carry nutrients vital to marine ecosystems.',
  },
  {
    id: 'ted_listen_better',
    title: '5 Ways to Listen Better',
    author: 'Julian Treasure',
    description: 'Practical communication talk exploring conscious listening habits and soundscapes.',
    url: 'https://www.ted.com/talks/julian_treasure_5_ways_to_listen_better',
    externalUrl: 'https://www.ted.com/talks/julian_treasure_5_ways_to_listen_better',
    embedUrl: 'https://embed.ted.com/talks/julian_treasure_5_ways_to_listen_better',
    sourceLabel: 'TED Talk',
    sourceType: 'ted',
    durationMinutes: 8,
    cefrLevel: 'C1',
    topicMatch: 'Communication & Listening',
    excerptText:
      'Although we spend roughly sixty percent of our communication time listening, we retain only a fraction of what we hear. Practicing short periods of silence, savoring everyday sounds, and summarizing with care helps restore attentive listening.',
  },
  {
    id: 'ted_speak_listen',
    title: 'How to Speak So That People Want to Listen',
    author: 'Julian Treasure',
    description: 'Clear breakdown of vocal variety, register, pacing, and honest communication.',
    url: 'https://www.ted.com/talks/julian_treasure_how_to_speak_so_that_people_want_to_listen',
    externalUrl: 'https://www.ted.com/talks/julian_treasure_how_to_speak_so_that_people_want_to_listen',
    embedUrl: 'https://embed.ted.com/talks/julian_treasure_how_to_speak_so_that_people_want_to_listen',
    sourceLabel: 'TED Talk',
    sourceType: 'ted',
    durationMinutes: 10,
    cefrLevel: 'C1',
    topicMatch: 'Public Speaking & Prosody',
    excerptText:
      'Effective speakers combine honest intention with thoughtful vocal tools: register, timbre, prosody, pace, silence, and pitch. Even small adjustments in rhythm and clarity help listeners stay engaged and understand complex ideas effortlessly.',
  },
  {
    id: 'teded_stress',
    title: 'How Stress Affects Your Brain',
    author: 'Madhumita Murgia · TED-Ed',
    description: 'Concise academic explainer on chronic stress, cortisol, and neuroplasticity.',
    url: 'https://www.youtube.com/watch?v=WuyPuH9ojCE',
    externalUrl: 'https://www.youtube.com/watch?v=WuyPuH9ojCE',
    embedUrl: 'https://www.youtube-nocookie.com/embed/WuyPuH9ojCE?rel=0&modestbranding=1',
    sourceLabel: 'TED-Ed',
    sourceType: 'youtube',
    durationMinutes: 4,
    cefrLevel: 'C1',
    topicMatch: 'Health & Academic Skills',
    excerptText:
      'Short bursts of stress can sharpen focus right before an exam or race, but chronic stress gradually reshapes neural pathways in the brain. Fortunately, regular exercise, mindful breathing, and rest help restore healthy balance and learning capacity.',
  },
];

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readStudioState(): Record<string, unknown> {
  try {
    ensureDataDir();
    if (!fs.existsSync(STATE_FILE)) return {};
    const raw = fs.readFileSync(STATE_FILE, 'utf-8');
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function writeStudioState(payload: Record<string, unknown>) {
  ensureDataDir();
  fs.writeFileSync(STATE_FILE, JSON.stringify(payload, null, 2), 'utf-8');
}

function clampPage(raw: unknown): number {
  const n = Math.floor(Number(raw) || 1);
  return Math.max(1, Math.min(MAX_CATALOG_PAGES, n));
}

function stripHtml(input: string): string {
  return input.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractArchiveAudioUrl(book: { url_rss?: string; url_iarchive?: string }): string {
  if (book.url_rss && book.url_rss.startsWith('https://')) return book.url_rss;
  if (book.url_rss && book.url_rss.startsWith('http://')) {
    return book.url_rss.replace(/^http:\/\//i, 'https://');
  }
  if (book.url_iarchive && book.url_iarchive.startsWith('http')) {
    return book.url_iarchive.replace(/^http:\/\//i, 'https://');
  }
  return '';
}

function getArchiveCoverUrl(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    if (!['archive.org', 'www.archive.org'].includes(parsed.hostname.toLowerCase())) return '';
    const match = parsed.pathname.match(/^\/details\/([^/]+)/);
    return match?.[1]
      ? `https://archive.org/services/img/${encodeURIComponent(decodeURIComponent(match[1]))}`
      : '';
  } catch {
    return '';
  }
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 7500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  options: RequestInit = {}
): Promise<{ response: Response; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const data = response.ok ? await response.json() : null;
    return { response, data };
  } finally {
    clearTimeout(timer);
  }
}

function getPlainTextUrl(formats?: Record<string, string>): string {
  if (!formats) return '';
  return (
    formats['text/plain; charset=utf-8'] ||
    formats['text/plain; charset=us-ascii'] ||
    formats['text/plain'] ||
    Object.entries(formats).find(([key]) => key.startsWith('text/plain'))?.[1] ||
    ''
  ).replace(/^http:\/\//i, 'https://');
}

async function findGutenbergMatch(
  title: string
): Promise<{ textUrl: string; illustrationUrl: string }> {
  try {
    const url = `https://gutendex.com/books/?search=${encodeURIComponent(title)}`;
    const { response, data } = await fetchJsonWithTimeout(url, 3000);
    if (!response.ok) return { textUrl: '', illustrationUrl: '' };
    const results = (data as { results?: Array<{
      title?: string;
      formats?: Record<string, string>;
    }> } | null)?.results ?? [];
    const normalizeTitle = (value: string) =>
      value
        .toLowerCase()
        .replace(/\([^)]*\)/g, ' ')
        .replace(/[^a-z0-9]+/g, ' ')
        .replace(/^(?:the|a|an)\s+/, '')
        .trim();
    const normalizedTitle = normalizeTitle(title);
    const match = results.find((book) => {
      const candidate = normalizeTitle(book.title ?? '');
      return Boolean(
        candidate &&
          (candidate === normalizedTitle ||
            candidate.startsWith(`${normalizedTitle} `) ||
            normalizedTitle.startsWith(`${candidate} `))
      );
    });
    return {
      textUrl: getPlainTextUrl(match?.formats),
      illustrationUrl: match?.formats?.['image/jpeg'] ?? '',
    };
  } catch {
    return { textUrl: '', illustrationUrl: '' };
  }
}

async function resolveFirstMp3FromRss(rssUrl: string, timeoutMs = 3500): Promise<string> {
  if (!rssUrl.includes('librivox.org/rss/')) return '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const safeUrl = rssUrl.replace(/^http:\/\//i, 'https://');
    const resp = await fetch(safeUrl, { signal: controller.signal });
    if (!resp.ok) return '';
    const xml = await resp.text();
    const match = xml.match(/<enclosure[^>]+url="([^"]+\.mp3)"/i);
    return match?.[1] ? match[1].replace(/^http:\/\//i, 'https://') : '';
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

function getArchiveCache(key: string): Record<string, unknown> | null {
  const cached = archiveSearchCache.get(key);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    archiveSearchCache.delete(key);
    return null;
  }
  return cached.value;
}

function setArchiveCache(key: string, value: Record<string, unknown>) {
  for (const [cacheKey, entry] of archiveSearchCache) {
    if (entry.expiresAt <= Date.now()) archiveSearchCache.delete(cacheKey);
  }
  if (archiveSearchCache.size >= 100) {
    const oldestKey = archiveSearchCache.keys().next().value;
    if (oldestKey) archiveSearchCache.delete(oldestKey);
  }
  archiveSearchCache.set(key, { expiresAt: Date.now() + ARCHIVE_CACHE_TTL_MS, value });
}

function cleanGutenbergExcerpt(rawText: string, mode: 'intensive' | 'extensive' = 'intensive'): string {
  const excerpt =
    mode === 'extensive'
      ? extractNarrativeExcerpt(rawText, 500, 600)
      : extractNarrativeExcerpt(rawText, 150, 180);
  const words = countPassageWords(excerpt);
  const minimumWords = mode === 'extensive' ? 150 : 80;
  return excerpt.length >= 80 &&
    words >= minimumWords &&
    findUncleanSourceIssues(excerpt).length === 0
    ? excerpt
    : '';
}

function isAllowedGutenbergHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return parsed.hostname === 'www.gutenberg.org' || parsed.hostname === 'gutenberg.org';
  } catch {
    return false;
  }
}

function getAlternateGutenbergTextUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const ebookId = parsed.pathname.match(/^\/ebooks\/(\d+)\/?$/)?.[1];
    return ebookId ? `https://www.gutenberg.org/cache/epub/${ebookId}/pg${ebookId}.txt` : '';
  } catch {
    return '';
  }
}

function parseServerVideoUrl(rawUrl: string): {
  provider: 'ted' | 'youtube';
  canonicalUrl: string;
  embedUrl: string;
  externalUrl: string;
} | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be' ||
      host === 'youtube-nocookie.com'
    ) {
      let videoId = '';
      if (host === 'youtu.be') {
        videoId = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
      } else if (parsed.pathname.startsWith('/embed/') || parsed.pathname.startsWith('/shorts/')) {
        videoId = parsed.pathname.split('/')[2] ?? '';
      } else {
        videoId = parsed.searchParams.get('v') ?? '';
      }
      if (!videoId || !/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) return null;
      const canonical = `https://www.youtube.com/watch?v=${videoId}`;
      return {
        provider: 'youtube',
        canonicalUrl: canonical,
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1`,
        externalUrl: canonical,
      };
    }

    if (host === 'ted.com' || host === 'embed.ted.com') {
      const talkMatch = parsed.pathname.replace(/\/+$/, '').match(/^\/talks\/([^/?#]+)/);
      if (!talkMatch) return null;
      const slug = talkMatch[1];
      const canonical = `https://www.ted.com/talks/${slug}`;
      return {
        provider: 'ted',
        canonicalUrl: canonical,
        embedUrl: `https://embed.ted.com/talks/${slug}`,
        externalUrl: canonical,
      };
    }

    return null;
  } catch {
    return null;
  }
}

type GeminiJsonResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; reason?: 'rate_limited' };

const GEMINI_CACHE_TTL_MS = 15 * 60 * 1000;
const GEMINI_CACHE_MAX_ENTRIES = 200;

const geminiRouteCache = new Map<
  string,
  { expiresAt: number; payload: Record<string, unknown> }
>();

function hashCachePart(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function buildGeminiCacheKey(
  route: string,
  passageId: string,
  targetCEFR: string,
  mode: string,
  steering = ''
): string {
  const base = `${route}:${passageId.trim().toLowerCase()}:${targetCEFR.toUpperCase()}:${mode.toLowerCase()}`;
  const trimmedSteering = steering.trim();
  return trimmedSteering ? `${base}:${hashCachePart(trimmedSteering)}` : base;
}

function getCachedGeminiResponse(key: string): Record<string, unknown> | null {
  const entry = geminiRouteCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    geminiRouteCache.delete(key);
    return null;
  }
  return entry.payload;
}

function setCachedGeminiResponse(key: string, payload: Record<string, unknown>): void {
  if (geminiRouteCache.size >= GEMINI_CACHE_MAX_ENTRIES) {
    const oldestKey = geminiRouteCache.keys().next().value;
    if (oldestKey) geminiRouteCache.delete(oldestKey);
  }
  geminiRouteCache.set(key, {
    expiresAt: Date.now() + GEMINI_CACHE_TTL_MS,
    payload,
  });
}

function isRateLimitError(status: number, message: string): boolean {
  return (
    status === 429 ||
    /RESOURCE_EXHAUSTED|rate[\s_-]*limit|too many requests|quota/i.test(message)
  );
}

async function callGeminiJson<T>(
  prompt: string,
  systemInstruction?: string,
  maxOutputTokens?: number
): Promise<GeminiJsonResult<T>> {
  if (!hasGeminiApiKey()) {
    return {
      ok: false,
      status: 503,
      error: 'Gemini API key is not configured on the server.',
    };
  }
  try {
    const interaction = await ai.interactions.create({
      model: TEXT_MODEL,
      input: prompt,
      ...(maxOutputTokens ? { max_output_tokens: maxOutputTokens } : {}),
      ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
      },
      store: false,
    });
    const rawText = interaction.output_text ?? '';
    const cleaned = rawText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (!cleaned) {
      return {
        ok: false,
        status: 502,
        error: 'Gemini returned an empty response.',
      };
    }
    return { ok: true, data: JSON.parse(cleaned) as T };
  } catch (err) {
    const status =
      typeof (err as { status?: unknown })?.status === 'number' &&
      (err as { status: number }).status >= 400 &&
      (err as { status: number }).status < 600
        ? (err as { status: number }).status
        : 502;
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Gemini API request failed.';
    if (isRateLimitError(status, message)) {
      return { ok: false, status: 429, reason: 'rate_limited', error: message };
    }
    return { ok: false, status, error: message };
  }
}

// Wrap 24kHz 16-bit mono PCM bytes from Gemini TTS in a standard 44-byte RIFF WAV header
function pcmBase64ToWavBase64(pcmBase64: string, sampleRate = 24000): string {
  const pcmBuffer = Buffer.from(pcmBase64, 'base64');
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;

  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]).toString('base64');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '6mb' }));

  app.use('/api', (_req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (_req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.get('/api/cover', async (req, res) => {
    const rawUrl = String(req.query.url ?? '').trim();
    let coverUrl: URL;
    try {
      coverUrl = new URL(rawUrl);
    } catch {
      res.status(400).end();
      return;
    }

    const allowedHosts = new Set([
      'archive.org',
      'www.archive.org',
      'gutenberg.org',
      'www.gutenberg.org',
      'i.ytimg.com',
    ]);
    if (
      coverUrl.protocol !== 'https:' ||
      Boolean(coverUrl.port) ||
      coverUrl.username ||
      coverUrl.password ||
      !allowedHosts.has(coverUrl.hostname.toLowerCase())
    ) {
      res.status(400).end();
      return;
    }

    const cached = coverImageCache.get(coverUrl.href);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(cached.body);
      return;
    }
    if (cached) coverImageCache.delete(coverUrl.href);

    try {
      const upstream = await fetchWithTimeout(
        coverUrl.href,
        { headers: { 'User-Agent': 'TESOL-Listening-Studio/1.0' }, redirect: 'manual' },
        5000
      );
      const contentType = upstream.headers.get('content-type')?.split(';')[0].trim() ?? '';
      if (!upstream.ok || !/^image\/(?:jpeg|png|webp|gif)$/i.test(contentType)) {
        res.status(502).end();
        return;
      }

      const declaredLength = Number(upstream.headers.get('content-length') ?? 0);
      if (declaredLength > MAX_COVER_BYTES || !upstream.body) {
        res.status(413).end();
        return;
      }
      const reader = upstream.body.getReader();
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_COVER_BYTES) {
          await reader.cancel();
          res.status(413).end();
          return;
        }
        chunks.push(Buffer.from(value));
      }
      const body = Buffer.concat(chunks, totalBytes);
      if (coverImageCache.size >= 128) {
        const oldestKey = coverImageCache.keys().next().value;
        if (oldestKey) coverImageCache.delete(oldestKey);
      }
      coverImageCache.set(coverUrl.href, {
        expiresAt: Date.now() + COVER_CACHE_TTL_MS,
        contentType,
        body,
      });
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(body);
    } catch {
      res.status(502).end();
    }
  });

  // 1. Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: hasGeminiApiKey(),
      timestamp: new Date().toISOString(),
    });
  });

  // 2. Cross-device persistent state (Teacher/Student auth, assignments, submissions)
  app.get('/api/studio-state', (_req, res) => {
    res.json(readStudioState());
  });

  app.post('/api/studio-state', (req, res) => {
    try {
      const incoming = (req.body ?? {}) as Record<string, unknown>;
      const current = readStudioState();
      const merged = { ...current, ...incoming, updatedAt: new Date().toISOString() };
      writeStudioState(merged);
      res.json({ ok: true, state: merged });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to save studio state',
      });
    }
  });

  // 3A. Paginated LibriVox search (Pages 1–30)
  app.get('/api/librivox/search', async (req, res) => {
    const topic = String(req.query.topic ?? '').trim() || 'adventure';
    const page = clampPage(req.query.page);
    const offset = (page - 1) * ARCHIVE_PAGE_SIZE;
    const cacheKey = `librivox:${topic.toLowerCase()}:${page}`;
    const cached = getArchiveCache(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const firstWord = encodeURIComponent(topic.split(/\s+/)[0] || 'adventure');
    const titleUrl = `https://librivox.org/api/feed/audiobooks?title=^${firstWord}&format=json&limit=${ARCHIVE_PAGE_SIZE}&offset=${offset}`;
    const broadUrl = `https://librivox.org/api/feed/audiobooks?format=json&limit=${ARCHIVE_PAGE_SIZE}&offset=${offset}`;

    type LvBook = {
      id?: string | number;
      title?: string;
      description?: string;
      url_rss?: string;
      url_iarchive?: string;
      totaltimesecs?: string | number;
      authors?: Array<{ first_name?: string; last_name?: string }>;
    };

    try {
      const readBooks = async (url: string, timeoutMs: number): Promise<LvBook[]> => {
        const { response, data } = await fetchJsonWithTimeout(url, timeoutMs);
        if (!response.ok) throw new Error(`LibriVox returned HTTP ${response.status}`);
        const books = (data as { books?: LvBook[] } | null)?.books;
        return Array.isArray(books) ? books : [];
      };

      let books: LvBook[];
      try {
        books = await readBooks(titleUrl, 4500);
      } catch {
        books = [];
      }
      if (books.length === 0) books = await readBooks(broadUrl, 1800);

      const unique = new Map<string, LvBook>();
      for (const b of books) {
        const key = String(b.id ?? b.title ?? '');
        if (key && !unique.has(key) && b.title) {
          unique.set(key, b);
        }
      }
      const topBooks = Array.from(unique.values()).slice(0, ARCHIVE_PAGE_SIZE);
      const items = await Promise.all(
        topBooks.map(async (book) => {
          const author =
            (book.authors ?? [])
              .map((a) => `${a.first_name ?? ''} ${a.last_name ?? ''}`.trim())
              .filter(Boolean)
              .join(', ') || 'LibriVox Narrator';
          const [mp3, gutenbergMatch] = await Promise.all([
            book.url_rss ? resolveFirstMp3FromRss(book.url_rss, 1200) : Promise.resolve(''),
            findGutenbergMatch(book.title ?? ''),
          ]);
          const secs = Number(book.totaltimesecs ?? 0);
          const bookTitle = book.title ?? 'Public Domain Audiobook';
          const verifiedExcerpt = getVerifiedClassicExcerpt({ title: bookTitle });
          return {
            id: `lv_${book.id ?? Math.random().toString(36).slice(2, 8)}`,
            title: bookTitle,
            author,
            description: truncateAtSentenceBoundary(stripHtml(book.description ?? ''), 420),
            excerptText: verifiedExcerpt,
            audioUrl: mp3 || extractArchiveAudioUrl(book),
            textUrl: gutenbergMatch.textUrl,
            illustrationUrl:
              getArchiveCoverUrl(book.url_iarchive) || gutenbergMatch.illustrationUrl,
            totalSeconds: Number.isFinite(secs) && secs > 0 ? secs : 900,
            sourceLabel: 'LibriVox Public Domain',
            sourceType: 'librivox' as const,
            fromLiveApi: true,
          };
        })
      );
      const readableItems = items.filter((item) => Boolean(item.excerptText || item.textUrl));

      const payload = {
        books: readableItems,
        totalAvailable: 75000,
        source: readableItems.length > 0 ? 'librivox_live' : 'empty',
        page,
        totalPages: MAX_CATALOG_PAGES,
        hasNext: items.length === ARCHIVE_PAGE_SIZE && page < MAX_CATALOG_PAGES,
      };
      setArchiveCache(cacheKey, payload);
      res.json(payload);
    } catch (error) {
      res.status(502).json({
        error: {
          code: 'LIBRIVOX_UNAVAILABLE',
          message: error instanceof Error ? error.message : 'LibriVox search is unavailable.',
        },
        books: [],
        source: 'unreachable',
        page,
        totalPages: MAX_CATALOG_PAGES,
        hasNext: false,
      });
    }
  });

  // 3B. Paginated Project Gutenberg / Gutendex search (Pages 1–30)
  app.get('/api/gutenberg/search', async (req, res) => {
    const topic = String(req.query.topic ?? '').trim();
    const page = clampPage(req.query.page);
    const cacheKey = `gutenberg:${topic.toLowerCase()}:${page}`;
    const cached = getArchiveCache(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }
    const params = new URLSearchParams({
      languages: 'en',
      page: String(page),
    });
    if (topic) params.set('search', topic);
    const url = `https://gutendex.com/books/?${params.toString()}`;

    type GutBook = {
      id: number;
      title: string;
      authors?: Array<{ name?: string }>;
      summaries?: string[];
      subjects?: string[];
      formats?: Record<string, string>;
    };

    try {
      let responseData: unknown = null;
      let lastStatus = 0;
      const searchCandidates = [
        url,
        `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
      ];
      for (const candidate of searchCandidates) {
        try {
          const { response, data } = await fetchJsonWithTimeout(candidate, 6500);
          lastStatus = response.status;
          if (response.ok && data && typeof data === 'object' && Array.isArray((data as { results?: unknown }).results)) {
            responseData = data;
            break;
          }
        } catch {
          // Try next proxy candidate
        }
      }
      if (!responseData) {
        res.status(502).json({
          error: {
            code: 'GUTENBERG_UNAVAILABLE',
            message: lastStatus ? `Gutendex returned HTTP ${lastStatus}.` : 'Gutendex search timed out.',
          },
          books: [],
          source: 'unreachable',
          page,
          totalPages: MAX_CATALOG_PAGES,
          hasNext: false,
        });
        return;
      }
      const data = responseData as {
        results?: GutBook[];
        count?: number;
        next?: string | null;
      };
      const raw = Array.isArray(data.results) ? data.results.slice(0, ARCHIVE_PAGE_SIZE) : [];
      const items = raw.map((book) => {
        const rawAuthor = book.authors?.[0]?.name ?? 'Public Domain Author';
        const formattedAuthor = rawAuthor.includes(',')
          ? rawAuthor
              .split(',')
              .map((s) => s.trim())
              .reverse()
              .join(' ')
          : rawAuthor;
        const plainTextUrl =
          book.formats?.['text/plain; charset=utf-8'] ||
          book.formats?.['text/plain; charset=us-ascii'] ||
          book.formats?.['text/plain'] ||
          '';
        const safeTextUrl = plainTextUrl.replace(/^http:\/\//i, 'https://');
        const subjectSummary = (book.subjects ?? []).slice(0, 3).join(' · ');
        const verifiedExcerpt = getVerifiedClassicExcerpt({ title: book.title });
        return {
          id: `pg_${book.id}`,
          title: book.title,
          author: formattedAuthor,
          description:
            truncateAtSentenceBoundary(book.summaries?.[0] ?? '', 260) ||
            (subjectSummary
              ? `Project Gutenberg classic covering: ${subjectSummary}.`
              : 'Public-domain English text from Project Gutenberg ready for read-aloud and close reading.'),
          excerptText: verifiedExcerpt,
          audioUrl: '',
          textUrl: safeTextUrl,
          illustrationUrl: book.formats?.['image/jpeg'] || '',
          totalSeconds: 900,
          sourceLabel: 'Project Gutenberg',
          sourceType: 'gutenberg' as const,
          fromLiveApi: true,
        };
      });
      const readableItems = items.filter((item) => Boolean(item.excerptText || item.textUrl));
      const countPages =
        typeof data.count === 'number' && data.count > 0
          ? Math.min(MAX_CATALOG_PAGES, Math.max(1, Math.ceil(data.count / 32)))
          : MAX_CATALOG_PAGES;

      const payload = {
        books: readableItems,
        totalAvailable: typeof data.count === 'number' ? data.count : 75000,
        source: readableItems.length > 0 ? 'gutenberg_live' : 'empty',
        page,
        totalPages: countPages,
        hasNext: Boolean(data.next) && page < MAX_CATALOG_PAGES,
      };
      setArchiveCache(cacheKey, payload);
      res.json(payload);
    } catch (error) {
      res.status(502).json({
        error: {
          code: 'GUTENBERG_UNAVAILABLE',
          message:
            error instanceof Error && error.name === 'AbortError'
              ? 'Gutendex search timed out.'
              : 'Gutendex search is unavailable.',
        },
        books: [],
        source: 'unreachable',
        page,
        totalPages: MAX_CATALOG_PAGES,
        hasNext: false,
      });
    }
  });

  // 3C. Project Gutenberg plain-text excerpt fetch
  app.post('/api/gutenberg/excerpt', async (req, res) => {
    const textUrl = String(req.body?.textUrl ?? '').trim();
    const title = String(req.body?.title ?? '').trim();
    const mode: 'intensive' | 'extensive' =
      String(req.body?.mode ?? '').toLowerCase() === 'extensive' ? 'extensive' : 'intensive';
    const chunkBytes = mode === 'extensive' ? 64000 : 32000;
    if (!textUrl || !isAllowedGutenbergHost(textUrl)) {
      res.status(400).json({ error: 'Only Project Gutenberg URLs are supported.', excerpt: null });
      return;
    }
    const verifiedClassicExcerpt =
      mode === 'intensive' && title ? getVerifiedClassicExcerpt({ title }) : '';
    if (verifiedClassicExcerpt) {
      res.json({
        excerpt: verifiedClassicExcerpt,
        traceNote: 'The verified narrative opening was used for this known classic.',
      });
      return;
    }
    const extensiveFallback =
      mode === 'extensive' && title ? getExtensivePublicDomainExcerpt({ title }) : '';
    try {
      const sourceUrl = textUrl.replace(/^http:\/\//i, 'https://');
      const alternateUrl = getAlternateGutenbergTextUrl(sourceUrl);
      const idMatch = sourceUrl.match(/(?:epub|files)\/(\d+)\//i) || sourceUrl.match(/pg(\d+)\.txt/i);
      const mirrorUrls = idMatch
        ? [
            `https://www.gutenberg.org/cache/epub/${idMatch[1]}/pg${idMatch[1]}.txt`,
            `https://www.gutenberg.org/files/${idMatch[1]}/${idMatch[1]}-0.txt`,
          ].filter((u) => u !== sourceUrl && u !== alternateUrl)
        : [];
      const proxyCandidates = [
        `https://api.allorigins.win/raw?url=${encodeURIComponent(sourceUrl)}`,
        `https://corsproxy.io/?${encodeURIComponent(sourceUrl)}`,
      ];
      const attempts = [
        { url: sourceUrl, start: 0 },
        { url: sourceUrl, start: chunkBytes },
        { url: sourceUrl, start: chunkBytes * 2 },
        ...(alternateUrl ? [{ url: alternateUrl, start: 0 }] : []),
        ...mirrorUrls.map((u) => ({ url: u, start: 0 })),
        ...proxyCandidates.map((u) => ({ url: u, start: 0 })),
      ];
      let traceNote = 'The opening archive slice was not clean; a later text slice or alternate Gutenberg mirror/proxy was checked.';

      for (let index = 0; index < attempts.length; index += 1) {
        const attempt = attempts[index];
        const end = attempt.start + chunkBytes - 1;
        try {
          const resp = await fetchWithTimeout(
            attempt.url,
            {
              headers: {
                Range: `bytes=${attempt.start}-${end}`,
                'User-Agent': 'TESOL-Listening-Studio/1.0',
              },
            },
            5000
          );
          if (!resp.ok) continue;

          const rawText = await resp.text();
          const chunkStart = resp.status === 200 ? attempt.start : 0;
          const excerpt = cleanGutenbergExcerpt(
            rawText.slice(chunkStart, chunkStart + chunkBytes),
            mode
          );
          if (!excerpt) continue;

          res.json({
            excerpt,
            ...(index > 0 ? { traceNote } : {}),
          });
          return;
        } catch {
          traceNote = 'The opening archive slice timed out or was blocked; alternate Gutenberg slices were checked.';
        }
      }

      traceNote = 'Live Gutenberg text remained unavailable or unclean after alternate slices were checked.';
      if (extensiveFallback) {
        res.json({
          excerpt: extensiveFallback,
          traceNote: 'Live Gutenberg text was unavailable or too short; an extensive public-domain passage was used.',
        });
        return;
      }
      res.status(422).json({
        error: { code: 'GUTENBERG_EXCERPT_UNAVAILABLE', message: 'No clean readable excerpt was found.' },
        excerpt: null,
        traceNote,
      });
    } catch {
      if (extensiveFallback) {
        res.json({
          excerpt: extensiveFallback,
          traceNote: 'Live Gutenberg text could not be fetched; an extensive public-domain passage was used.',
        });
        return;
      }
      res.status(502).json({
        error: { code: 'GUTENBERG_EXCERPT_UNAVAILABLE', message: 'Timed out contacting Project Gutenberg.' },
        excerpt: null,
        traceNote: 'Live Gutenberg text could not be fetched after alternate slices were attempted.',
      });
    }
  });

  // 3D. Combined archive catalog endpoint (backward compatible with fixed URLs)
  app.get('/api/archive/catalog', async (req, res) => {
    const page = clampPage(req.query.page);
    const query = String(req.query.q ?? req.query.topic ?? '').trim();
    const limitPerSource = 6;
    const offset = (page - 1) * limitPerSource;

    const gutenUrl = query
      ? `https://gutendex.com/books?languages=en&search=${encodeURIComponent(query)}&page=${page}`
      : `https://gutendex.com/books?languages=en&page=${page}`;

    const libriUrl = query
      ? `https://librivox.org/api/feed/audiobooks?format=json&extended=1&title=${encodeURIComponent(
          '^' + query
        )}&offset=${offset}&limit=4`
      : `https://librivox.org/api/feed/audiobooks?format=json&extended=1&offset=${offset}&limit=4`;

    const fetchJsonSafe = async (url: string) => {
      try {
        const r = await fetchWithTimeout(
          url,
          { headers: { 'User-Agent': 'TESOL-Listening-Studio/1.0' } },
          7500
        );
        if (!r.ok) return null;
        return (await r.json()) as Record<string, unknown>;
      } catch {
        return null;
      }
    };

    const [gutenData, libriData] = await Promise.all([
      fetchJsonSafe(gutenUrl),
      fetchJsonSafe(libriUrl),
    ]);

    const gutenberg = Array.isArray(gutenData?.results)
      ? gutenData.results.slice(0, limitPerSource).map((book) => {
          const entry = book as { formats?: Record<string, string> };
          return {
            ...entry,
            textUrl: getPlainTextUrl(entry.formats),
            illustrationUrl: entry.formats?.['image/jpeg'] || '',
          };
        })
      : [];
    const librivox = await Promise.all(
      (Array.isArray(libriData?.books) ? libriData.books.slice(0, 4) : []).map(async (book) => {
        const entry = book as { title?: string; url_iarchive?: string };
        const gutenbergMatch = await findGutenbergMatch(entry.title ?? '');
        return {
          ...entry,
          textUrl: gutenbergMatch.textUrl,
          illustrationUrl:
            getArchiveCoverUrl(entry.url_iarchive) || gutenbergMatch.illustrationUrl,
        };
      })
    );

    res.json({
      page,
      totalPages: MAX_CATALOG_PAGES,
      totalGutenberg: typeof gutenData?.count === 'number' ? gutenData.count : 75000,
      hasNextPage: Boolean(gutenData?.next) || librivox.length > 0,
      gutenberg,
      librivox,
    });
  });

  app.post('/api/archive/passage-text', async (req, res) => {
    const textUrl = String(req.body?.textUrl ?? '').trim();
    const title = String(req.body?.title ?? '').trim();
    if (!textUrl || !/^https?:\/\//i.test(textUrl)) {
      res.status(400).json({ excerpt: null });
      return;
    }
    const verifiedClassicExcerpt = title ? getVerifiedClassicExcerpt({ title }) : '';
    if (verifiedClassicExcerpt) {
      res.json({ excerpt: verifiedClassicExcerpt });
      return;
    }
    try {
      const r = await fetchWithTimeout(
        textUrl,
        { headers: { 'User-Agent': 'TESOL-Listening-Studio/1.0' } },
        7000
      );
      if (!r.ok) {
        res.json({ excerpt: null });
        return;
      }
      const raw = await r.text();
      const excerpt = cleanGutenbergExcerpt(raw.slice(0, 32000));
      res.json({ excerpt: excerpt || null });
    } catch {
      res.json({ excerpt: null });
    }
  });

  // 4A. TED / TED-Ed curated search endpoint
  app.get('/api/ted/search', (req, res) => {
    const topic = String(req.query.topic ?? '').trim().toLowerCase();
    const cefr = String(req.query.cefr ?? '').trim().toUpperCase();
    const page = clampPage(req.query.page);

    const matches = TED_CATALOG.filter((talk) => {
      if (cefr && cefr !== 'ALL' && talk.cefrLevel !== cefr) {
        if (!topic) return false;
      }
      if (!topic) return true;
      const hay = `${talk.title} ${talk.author} ${talk.topicMatch} ${talk.description}`.toLowerCase();
      return hay.includes(topic);
    });

    const talks = page === 1 ? matches : [];
    res.json({
      talks,
      source: 'ted_catalog',
      page,
      totalPages: Math.max(1, Math.min(MAX_CATALOG_PAGES, Math.ceil(matches.length / 8))),
    });
  });

  // 4B. Safe TED / YouTube oEmbed lookup proxy
  app.post('/api/ted/oembed', async (req, res) => {
    const url = String(req.body?.url ?? '').trim();
    if (!url) {
      res.status(400).json({ error: 'A valid TED or YouTube URL is required.' });
      return;
    }
    const parsed = parseServerVideoUrl(url);
    if (!parsed) {
      res.status(400).json({ error: 'Only valid TED (ted.com/talks/...) or YouTube URLs are supported.' });
      return;
    }

    const oembedEndpoint =
      parsed.provider === 'youtube'
        ? `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.canonicalUrl)}&format=json`
        : `https://www.ted.com/services/v1/oembed.json?url=${encodeURIComponent(parsed.canonicalUrl)}`;

    try {
      const resp = await fetchWithTimeout(oembedEndpoint, {}, 5000);
      if (!resp.ok) {
        res.json({
          provider: parsed.provider,
          embedUrl: parsed.embedUrl,
          externalUrl: parsed.externalUrl,
        });
        return;
      }
      const data = (await resp.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      res.json({
        title: data.title,
        author: data.author_name,
        thumbnailUrl: data.thumbnail_url,
        provider: parsed.provider,
        embedUrl: parsed.embedUrl,
        externalUrl: parsed.externalUrl,
      });
    } catch {
      res.json({
        provider: parsed.provider,
        embedUrl: parsed.embedUrl,
        externalUrl: parsed.externalUrl,
      });
    }
  });

  // 5A. Suggest 3 leveled materials (used by friend's TeacherCoDesign "Suggest 3 Leveled Options")
  app.post('/api/gemini/suggest-materials', async (req, res) => {
    const { cefrLevel = 'B1', topic = 'General', mode = 'intensive', candidates = [] } = req.body ?? {};
    const durationGuide =
      mode === 'intensive'
        ? 'short focused excerpts (2 to 4 minutes)'
        : 'full chapters or longer narrative arcs (12 to 25 minutes)';

    const prompt = `You are a senior TESOL curriculum specialist designing ${mode} listening materials for CEFR ${cefrLevel} learners on the topic "${topic}".
Target length: ${durationGuide}.
Candidate metadata: ${JSON.stringify(Array.isArray(candidates) ? candidates.slice(0, 8) : [])}

Return ONLY valid JSON with 3 distinct CEFR-${cefrLevel}-appropriate options (each with a 70-110 word excerptText):
{
  "options": [
    {
      "title": "string",
      "author": "string",
      "cefrLevel": "${cefrLevel}",
      "mode": "${mode}",
      "durationMinutes": 3,
      "audioUrl": "",
      "sourceLabel": "LibriVox Public Domain",
      "description": "string",
      "excerptText": "string",
      "topicMatch": "${topic}"
    }
  ]
}`;

    const result = await callGeminiJson<{ options?: Array<Record<string, unknown>> }>(
      prompt,
      undefined,
      1200
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, options: [] });
      return;
    }
    const options = (result.data?.options ?? []).slice(0, 3).map((opt, idx) => {
      const label = String(opt.sourceLabel ?? '');
      const sourceType = label.toLowerCase().includes('gutenberg') ? 'gutenberg' : 'librivox';
      return {
        ...opt,
        sourceType,
        id: `opt_${Date.now()}_${idx}`,
      };
    });
    res.json({ options });
  });

  // 5B. CEFR Text Adaptation (supports both /adapt-text and /adapt-passage)
  const handleAdaptText = async (req: express.Request, res: express.Response) => {
    const body = req.body ?? {};
    const sourceText = truncateAtSentenceBoundary(
      sanitizeSourceText(String(body.text ?? body.excerptText ?? '')),
      6000
    );
    if (!sourceText) {
      res.status(400).json({ error: 'Passage text is required.', adaptedText: null });
      return;
    }
    const title = String(body.title ?? '').slice(0, 200);
    const author = String(body.author ?? '').slice(0, 200);
    const requestedCefrLevel = String(body.cefrLevel ?? 'B1').toUpperCase();
    const cefrLevel =
      (['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const).find(
        (level) => level === requestedCefrLevel
      ) ?? 'B1';
    const mode = String(body.mode ?? 'intensive').toLowerCase() === 'extensive' ? 'extensive' : 'intensive';
    const bypassCache = Boolean(body.bypassCache);
    const passageId = String(
      body.passageId ?? body.id ?? title ?? hashCachePart(sourceText)
    ).slice(0, 200);
    const cacheKey = buildGeminiCacheKey('adapt-passage', passageId, cefrLevel, mode, sourceText);
    if (!bypassCache) {
      const cached = getCachedGeminiResponse(cacheKey);
      if (cached) {
        res.json({ ...cached, cached: true });
        return;
      }
    }

    const sourceWordCount = sourceText.split(/\s+/).filter(Boolean).length;
    const minProportional = Math.max(25, Math.round(sourceWordCount * 0.7));
    const maxProportional = Math.max(minProportional + 15, Math.round(sourceWordCount * 1.15));
    const targetWords =
      mode === 'extensive'
        ? '420 to 650 words across 3 to 5 continuous paragraphs'
        : sourceWordCount >= 40 && sourceWordCount <= 220
          ? `${minProportional} to ${maxProportional} words (roughly 70–100%+ of the ${sourceWordCount}-word source passage)`
          : '90 to 160 words';
    const levelConstraints: Record<typeof cefrLevel, string> = {
      A1: 'Rewrite in clean 5–9 word Subject-Verb-Object sentences using ONLY the top 500 everyday concrete words. Never split a phrase or sentence at an arbitrary word boundary. Replace academic terms with these everyday phrases: “utterances” → “spoken words”; “seldom” → “almost never”; “decode” → “understand”; “solely” → “only”; “rely heavily on” → “use”; “declarative sentence” → “simple statement”; “signal” → “show”; “genuine enthusiasm” → “real excitement”; “ironic skepticism” → “joking doubt”; “nuclear stress” → “the main strong word”; “boundary tone” → “voice ending”; “spontaneous conversation” → “everyday talk”; “lexical semantics” → “word meanings”; “prosodic cues” → “how a voice goes up and down”; “tonic prominence” → “stressing a key word”; “hedged reluctance” → “sounding unsure”. Never start multiple sentences with “First,” or “Then,”.',
      A2: 'Write 9–13 word sentences with familiar everyday vocabulary and basic connectors such as “and,” “but,” “because,” and “when.” Unpack technical terms into plain words.',
      B1: 'Write clear standard English in 12–17 words per sentence. Explain specialized concepts naturally in context.',
      B2: 'Use fluent upper-intermediate phrasing with varied clauses while keeping every idea clear.',
      C1: 'Preserve or elevate the passage into an authentic academic or educated register, with precise lexical nuance and cohesive syntax.',
      C2: 'Preserve or elevate the passage into an authentic academic or educated register, with precise lexical nuance and cohesive syntax.',
    };

    const prompt = [
      `Rewrite the ENTIRE listening passage below for CEFR ${cefrLevel} (${mode} listening mode).`,
      title ? `Title: "${title}"${author ? ` by ${author}` : ''}.` : '',
      `CRITICAL RULES:`,
      `1. Preserve EVERY event, detail, and narrative arc from the passage—do NOT summarize or collapse the passage into a short blurb.`,
      `2. Target length: ${targetWords}. Preserve paragraph breaks and all narrative events.`,
      mode === 'extensive'
        ? `2b. Because this is EXTENSIVE listening for global gist and fluency, if the source passage is shorter than 420 words, naturally expand it with cohesive, level-appropriate supporting detail and context into a rich 3–5 paragraph continuous text while remaining faithful to the original events and topic.`
        : `2b. Because this is INTENSIVE listening for focused decoding, keep EVERY key idea at roughly 70–100% of the original passage's length (${sourceWordCount} words) with clear sentence boundaries.`,
      `3. CEFR ${cefrLevel} syntax and vocabulary requirements: ${levelConstraints[cefrLevel]}`,
      `4. Adapt BOTH sentence structure and vocabulary to the requested level; do not merely shorten, summarize, or add transitions.`,
      `5. Return ONLY valid JSON: { "adaptedText": "..." } with paragraph breaks preserved as \\n\\n and no commentary or headings.`,
      ``,
      `Passage:`,
      sourceText,
    ]
      .filter(Boolean)
      .join('\n');

    const result = await callGeminiJson<{ adaptedText?: string }>(prompt);
    if (!result.ok) {
      if (result.reason === 'rate_limited') {
        res.json({
          fallback: true,
          reason: 'rate_limited',
          error: result.error,
          adaptedText: null,
        });
        return;
      }
      res.status(result.status).json({ error: result.error, adaptedText: null });
      return;
    }
    const payload = { adaptedText: result.data?.adaptedText ?? null };
    if (typeof payload.adaptedText === 'string' && payload.adaptedText.trim()) {
      setCachedGeminiResponse(cacheKey, payload);
    }
    res.json({ ...payload, cached: false });
  };

  app.post('/api/gemini/adapt-text', handleAdaptText);
  app.post('/api/gemini/adapt-passage', handleAdaptText);

  // 5C. Pre-Listening Scaffold Co-Design Chat
  app.post('/api/gemini/pre-listening', async (req, res) => {
    const body = req.body ?? {};
    const teacherInstruction = String(body.teacherMessage ?? '').trim().slice(0, 1500);
    if (!teacherInstruction) {
      res.status(400).json({ error: 'teacherMessage is required.' });
      return;
    }

    const title = String(body.title ?? '').slice(0, 200);
    const excerptText = String(body.excerptText ?? '').slice(0, 4000);
    const cefrLevel = String(body.cefrLevel ?? 'B1').toUpperCase();
    const mode = String(body.mode ?? 'intensive');
    const passageId = String(body.passageId ?? body.id ?? title ?? hashCachePart(excerptText)).slice(
      0,
      200
    );
    const cacheKey = buildGeminiCacheKey(
      'pre-listening',
      passageId,
      cefrLevel,
      mode,
      teacherInstruction
    );
    const cached = getCachedGeminiResponse(cacheKey);
    if (cached) {
      res.json({ ...cached, cached: true });
      return;
    }

    const systemInstruction =
      'You are an expert SLA and L2 listening curriculum co-designer. Tailor the pre-listening scaffold to the teacher instruction and audio passage. NEVER copy or quote the teacher instruction or phrases like "Teacher Focus (...)", "Focus: Replace...", or "follow your teacher\'s prompt" into student-facing title or prompt text. Keep keyVocabulary strictly to common lexical words (exclude proper nouns and stop words). Keep quickOptions strictly about pre-listening warm-up/scaffolds (never post-listening tasks). Return valid JSON with keys: agentReply, strategy, title, prompt, keyVocabulary (array of {term, definition}), quickOptions (array of 3 short strings).';

    const payload = JSON.stringify({
      lessonTitle: title,
      cefrLevel,
      mode,
      excerptText,
      currentPreListening: body.currentPreListening ?? null,
      teacherInstruction,
    });

    const result = await callGeminiJson<Record<string, unknown>>(payload, systemInstruction);
    if (!result.ok) {
      if (result.reason === 'rate_limited') {
        res.json({
          fallback: true,
          reason: 'rate_limited',
          error: result.error,
        });
        return;
      }
      res.status(result.status).json({ error: result.error });
      return;
    }
    const sanitizeStudentFacingText = (value: unknown, teacherText = ''): string => {
      if (typeof value !== 'string') return '';
      let cleaned = value
        .replace(/^\s*Teacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gim, '')
        .replace(/\bTeacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gi, '')
        .replace(/^\s*Focus\s*:\s*[^.\n]*[.?!]\s*/gim, '')
        .replace(/\bFocus\s*:\s*Replace\s+the\s+current\b[^.\n]*[.?!]?/gi, '')
        .replace(/\bNote\s+from\s+teacher\s*:.*$/gim, '')
        .replace(/\band\s+follow\s+your\s+teacher['’]s\s+prompt\s*:.*$/gim, 'before you listen.')
        .replace(/\bfollow\s+your\s+teacher['’]s\s+prompt\s*:.*$/gim, '')
        .trim();
      const trimmedTeacher = teacherText.trim();
      if (trimmedTeacher.length >= 12 && cleaned.toLowerCase().includes(trimmedTeacher.toLowerCase())) {
        cleaned = cleaned
          .replace(new RegExp(trimmedTeacher.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '')
          .trim();
      }
      return cleaned
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/^[\s):.,;—–-]+/, '')
        .trim();
    };

    const sanitizedData: Record<string, unknown> = {
      ...result.data,
      ...(typeof result.data.title === 'string'
        ? { title: sanitizeStudentFacingText(result.data.title, teacherInstruction) }
        : {}),
      ...(typeof result.data.prompt === 'string'
        ? { prompt: sanitizeStudentFacingText(result.data.prompt, teacherInstruction) }
        : {}),
    };
    setCachedGeminiResponse(cacheKey, sanitizedData);
    res.json({ ...sanitizedData, cached: false });
  });

  // 5D. Post-Listening Activities Co-Design Chat
  app.post('/api/gemini/post-listening', async (req, res) => {
    const body = req.body ?? {};
    const teacherInstruction = String(body.teacherMessage ?? '').trim().slice(0, 1500);
    if (!teacherInstruction) {
      res.status(400).json({ error: 'teacherMessage is required.' });
      return;
    }

    const systemInstruction =
      'You are an expert L2 listening assessment designer. Create or revise post-listening activities based on the teacher instruction and audio passage. Every activity must require active student text/choice input (never passive checkboxes). NEVER quote or echo the teacher instruction or phrases like "Teacher Focus (...)" or "Focus: Replace..." inside student-facing titles, instructions, or prompts. Return valid JSON with keys: agentReply, activities (array of ActivityBlock), quickOptions (array of 3 strings).';

    const payload = JSON.stringify({
      lessonTitle: String(body.title ?? '').slice(0, 200),
      cefrLevel: String(body.cefrLevel ?? 'B1'),
      mode: String(body.mode ?? 'intensive'),
      excerptText: String(body.excerptText ?? '').slice(0, 4000),
      currentActivities: Array.isArray(body.currentActivities) ? body.currentActivities : [],
      teacherInstruction,
    });

    const result = await callGeminiJson<Record<string, unknown>>(payload, systemInstruction);
    if (!result.ok) {
      if (result.reason === 'rate_limited') {
        res.json({
          fallback: true,
          reason: 'rate_limited',
          error: result.error,
          activities: [],
        });
        return;
      }
      res.status(result.status).json({ error: result.error });
      return;
    }
    const sanitizeStudentFacingText = (value: unknown, teacherText = ''): string => {
      if (typeof value !== 'string') return '';
      let cleaned = value
        .replace(/^\s*Teacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gim, '')
        .replace(/\bTeacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gi, '')
        .replace(/^\s*Focus\s*:\s*[^.\n]*[.?!]\s*/gim, '')
        .replace(/\bFocus\s*:\s*Replace\s+the\s+current\b[^.\n]*[.?!]?/gi, '')
        .replace(/\bNote\s+from\s+teacher\s*:.*$/gim, '')
        .trim();
      const trimmedTeacher = teacherText.trim();
      if (trimmedTeacher.length >= 12 && cleaned.toLowerCase().includes(trimmedTeacher.toLowerCase())) {
        cleaned = cleaned
          .replace(new RegExp(trimmedTeacher.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '')
          .trim();
      }
      return cleaned
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/^[\s):.,;—–-]+/, '')
        .trim();
    };
    const sanitizedActivities = Array.isArray(result.data.activities)
      ? result.data.activities.map((raw) => {
          if (!raw || typeof raw !== 'object') return raw;
          const act = raw as Record<string, unknown>;
          return {
            ...act,
            ...(typeof act.title === 'string'
              ? { title: sanitizeStudentFacingText(act.title, teacherInstruction) }
              : {}),
            ...(typeof act.instructions === 'string'
              ? { instructions: sanitizeStudentFacingText(act.instructions, teacherInstruction) }
              : {}),
            ...(typeof act.prompt === 'string'
              ? { prompt: sanitizeStudentFacingText(act.prompt, teacherInstruction) }
              : {}),
          };
        })
      : result.data.activities;
    res.json({ ...result.data, activities: sanitizedActivities });
  });

  // 6. Teacher-Agent Lesson Co-Design Chat
  app.post('/api/gemini/co-design', async (req, res) => {
    const {
      passage,
      passageId: rawPassageId,
      cefrLevel = 'B1',
      mode = 'intensive',
      topic = '',
      teacherPrompt = '',
      targetStage = 'both',
      chatHistory = [],
      selectedActivityTypes = ['comprehension', 'cloze', 'gist'],
    } = req.body ?? {};

    const normalizedStage =
      targetStage === 'pre' || targetStage === 'post' ? targetStage : 'both';
    const excerptText = String(passage?.excerptText ?? '').slice(0, 1800);
    const passageId = String(
      rawPassageId ?? passage?.id ?? passage?.title ?? hashCachePart(excerptText)
    ).slice(0, 200);
    const cacheMode = `${mode}:${normalizedStage}`;
    const cacheKey = buildGeminiCacheKey(
      'co-design',
      passageId,
      String(cefrLevel),
      cacheMode,
      String(teacherPrompt ?? '')
    );
    const cached = getCachedGeminiResponse(cacheKey);
    if (cached) {
      res.json({ ...cached, cached: true });
      return;
    }

    const stageChipRule =
      normalizedStage === 'pre'
        ? 'quickOptions MUST contain ONLY 3 short pre-listening warm-up/vocabulary/prediction suggestions (never post-listening tasks like cloze, detail comprehension, gist summary, or inference).'
        : normalizedStage === 'post'
          ? 'quickOptions MUST contain ONLY 3 short post-listening task suggestions (comprehension, cloze, gist, reflection, or inference).'
          : 'quickOptions should contain 3 clickable follow-up co-design suggestions.';

    const prompt = `You are an SLA-grounded TESOL Instructional Co-Design Agent helping a teacher build a listening lesson.
Passage Title: "${passage?.title ?? 'Listening Passage'}"
CEFR Level: ${cefrLevel} | Mode: ${mode} | Topic: ${topic} | Target Stage: ${normalizedStage}
Selected Post-Listening Task Types: ${JSON.stringify(selectedActivityTypes)}
Transcript: "${excerptText}"
Teacher's Latest Instruction (internal steering only—DO NOT quote, paraphrase, or paste into student-facing text): "${teacherPrompt}"
Recent Chat History: ${JSON.stringify(Array.isArray(chatHistory) ? chatHistory.slice(-4) : [])}

CRITICAL RULES:
- Never include "Teacher Focus (...)", "Focus: Replace...", or internal teacher commands inside student-facing preListening.prompt, activity.title, activity.instructions, or activity.prompt.
- Keep preListening.keyVocabulary strictly to common content words (exclude proper nouns, character names, and stop words).
- ${stageChipRule}

Generate a warm, concise conversational reply, 3 clickable follow-up co-design suggestions, a pre-listening plan, and post-listening activities matching the selected types (using exact words from the transcript for any cloze items).
Return ONLY valid JSON with this exact shape:
{
  "agentReply": "string",
  "quickOptions": ["string", "string", "string"],
  "preListening": {
    "enabled": true,
    "strategy": "Schema Activation | Keyword Prediction | Vocabulary Preview",
    "title": "string",
    "prompt": "string",
    "keyVocabulary": [{ "term": "string", "definition": "string" }]
  },
  "activities": [
    {
      "id": "act_1",
      "type": "comprehension | cloze | gist | mainIdea | reflection | custom",
      "title": "string",
      "instructions": "string",
      "questions": [{ "id": "q_1", "format": "multiple_choice", "question": "string", "options": ["A","B","C"], "correctAnswer": "A" }],
      "clozeItems": [{ "id": "c_1", "sentenceWithBlank": "string with _____", "answer": "exactWord", "hint": "string" }],
      "prompt": "string"
    }
  ]
}`;

    const result = await callGeminiJson<Record<string, unknown>>(prompt);
    if (!result.ok) {
      if (result.reason === 'rate_limited') {
        res.json({
          fallback: true,
          reason: 'rate_limited',
          error: result.error,
        });
        return;
      }
      res.status(result.status).json({ error: result.error });
      return;
    }
    const sanitizeStudentFacingText = (value: unknown, teacherText = ''): string => {
      if (typeof value !== 'string') return '';
      let cleaned = value
        .replace(/^\s*Teacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gim, '')
        .replace(/\bTeacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gi, '')
        .replace(/^\s*Focus\s*:\s*[^.\n]*[.?!]\s*/gim, '')
        .replace(/\bFocus\s*:\s*Replace\s+the\s+current\b[^.\n]*[.?!]?/gi, '')
        .replace(/\bNote\s+from\s+teacher\s*:.*$/gim, '')
        .replace(/\band\s+follow\s+your\s+teacher['’]s\s+prompt\s*:.*$/gim, 'before you listen.')
        .replace(/\bfollow\s+your\s+teacher['’]s\s+prompt\s*:.*$/gim, '')
        .trim();
      const trimmedTeacher = teacherText.trim();
      if (trimmedTeacher.length >= 12 && cleaned.toLowerCase().includes(trimmedTeacher.toLowerCase())) {
        cleaned = cleaned
          .replace(new RegExp(trimmedTeacher.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '')
          .trim();
      }
      return cleaned
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/^[\s):.,;—–-]+/, '')
        .trim();
    };
    const teacherText = String(teacherPrompt ?? '');
    const rawPre = result.data.preListening;
    const sanitizedPre =
      rawPre && typeof rawPre === 'object'
        ? {
            ...(rawPre as Record<string, unknown>),
            ...(typeof (rawPre as Record<string, unknown>).title === 'string'
              ? { title: sanitizeStudentFacingText((rawPre as Record<string, unknown>).title, teacherText) }
              : {}),
            ...(typeof (rawPre as Record<string, unknown>).prompt === 'string'
              ? { prompt: sanitizeStudentFacingText((rawPre as Record<string, unknown>).prompt, teacherText) }
              : {}),
          }
        : rawPre;
    const sanitizedActivities = Array.isArray(result.data.activities)
      ? result.data.activities.map((raw) => {
          if (!raw || typeof raw !== 'object') return raw;
          const act = raw as Record<string, unknown>;
          return {
            ...act,
            ...(typeof act.title === 'string'
              ? { title: sanitizeStudentFacingText(act.title, teacherText) }
              : {}),
            ...(typeof act.instructions === 'string'
              ? { instructions: sanitizeStudentFacingText(act.instructions, teacherText) }
              : {}),
            ...(typeof act.prompt === 'string'
              ? { prompt: sanitizeStudentFacingText(act.prompt, teacherText) }
              : {}),
          };
        })
      : result.data.activities;
    const sanitizedData: Record<string, unknown> = {
      ...result.data,
      preListening: sanitizedPre,
      activities: sanitizedActivities,
    };
    setCachedGeminiResponse(cacheKey, sanitizedData);
    res.json({ ...sanitizedData, cached: false });
  });

  // 6b. Quick Remediation Semantic Check (Student Step 3)
  app.post('/api/gemini/check-remediation', async (req, res) => {
    const {
      prompt = '',
      expectedAnswer = '',
      scaffoldingHint = '',
      studentAnswer = '',
    } = req.body ?? {};

    const cleanStudent = String(studentAnswer ?? '').trim().slice(0, 600);
    if (!cleanStudent) {
      const hint = 'Write a brief listening cue you will use before checking.';
      return res.json({
        passed: false,
        feedback: hint,
        mastered: false,
        misconceptionTag: 'inference',
        targetedHint: hint,
      });
    }

    const evalPrompt = `You are a supportive TESOL listening coach grading a student's short strategy response for a quick remediation check.
Accept any semantically equivalent, valid answer — do NOT require exact keyword wording (for example, "surrounding context clues" is equivalent to "context clues" or "listen to the words around it").
Only mark passed=false (and mastered=false) if the response is off-topic, empty, nonsensical, or contradicts the helpful listening strategy.

Question: ${String(prompt).slice(0, 400)}
Expected concept / cue: ${String(expectedAnswer).slice(0, 400)}
Scaffolding hint: ${String(scaffoldingHint).slice(0, 500)}
Student's answer: "${cleanStudent}"

When mastered is false, choose misconceptionTag from: "lexical_gap", "connected_speech", "weak_forms", "inference". When mastered is true, set misconceptionTag to "".

Return ONLY valid JSON:
{
  "passed": true,
  "mastered": true,
  "misconceptionTag": "",
  "targetedHint": "One short encouraging sentence explaining why it works or what to refine.",
  "feedback": "One short encouraging sentence explaining why it works or what to refine."
}`;

    const result = await callGeminiJson<{
      passed?: boolean;
      mastered?: boolean;
      misconceptionTag?: string;
      targetedHint?: string;
      feedback?: string;
    }>(
      evalPrompt,
      'You evaluate short L2 listening strategy answers by meaning, not exact string matching.'
    );
    if (!result.ok) {
      if (isRateLimitError(result.status, result.error)) {
        return res.json({ fallback: true, reason: 'rate_limited', error: result.error });
      }
      return res.json({ fallback: true, reason: 'unavailable', error: result.error });
    }
    const allowedTags = new Set(['lexical_gap', 'connected_speech', 'weak_forms', 'inference']);
    const mastered = Boolean(
      typeof result.data?.mastered === 'boolean' ? result.data.mastered : result.data?.passed
    );
    const rawTag = String(result.data?.misconceptionTag ?? '').trim();
    const misconceptionTag = mastered
      ? ''
      : allowedTags.has(rawTag)
        ? rawTag
        : 'inference';
    const message =
      (typeof result.data?.targetedHint === 'string' && result.data.targetedHint.trim()) ||
      (typeof result.data?.feedback === 'string' && result.data.feedback.trim()) ||
      (mastered
        ? 'Good work — you identified a useful listening cue.'
        : `Try again. Hint: ${String(scaffoldingHint).slice(0, 240)}`);
    return res.json({
      passed: mastered,
      feedback: message,
      mastered,
      misconceptionTag,
      targetedHint: message,
    });
  });

  // 6c. Structured Rubric Grading for Open Post-Listening Responses
  app.post('/api/gemini/grade-open', async (req, res) => {
    const {
      id = '',
      prompt = '',
      expectedAnswer = '',
      studentAnswer = '',
    } = req.body ?? {};

    const cleanStudent = String(studentAnswer ?? '').trim().slice(0, 1200);
    if (!cleanStudent) {
      return res.json({
        id: String(id),
        mastered: false,
        misconceptionTag: 'inference',
        targetedHint: 'Add one specific detail you heard in the passage.',
      });
    }

    const gradePrompt = `You are a TESOL listening assessor applying a concise structured rubric to a student's open-ended post-listening response.
Accept valid paraphrases and concise evidence grounded in the prompt. Mark mastered=false if off-topic, too vague, placeholder text, or missing key listening evidence.

Task prompt: ${String(prompt).slice(0, 500)}
Target / expected idea (may be blank): ${String(expectedAnswer).slice(0, 500)}
Student's response: "${cleanStudent}"

When mastered is false, pick misconceptionTag from: "lexical_gap", "connected_speech", "weak_forms", "inference". When mastered is true, set misconceptionTag to "".

Return ONLY valid JSON:
{
  "mastered": true,
  "misconceptionTag": "",
  "targetedHint": "One short sentence praising the evidence or giving one concrete listening tip."
}`;

    const result = await callGeminiJson<{
      mastered?: boolean;
      misconceptionTag?: string;
      targetedHint?: string;
    }>(
      gradePrompt,
      'You return concise structured rubric grades for L2 listening open responses.'
    );
    if (!result.ok) {
      if (isRateLimitError(result.status, result.error)) {
        return res.json({ fallback: true, reason: 'rate_limited', error: result.error });
      }
      return res.json({ fallback: true, reason: 'unavailable', error: result.error });
    }
    const allowedTags = new Set(['lexical_gap', 'connected_speech', 'weak_forms', 'inference']);
    const mastered = Boolean(result.data?.mastered);
    const rawTag = String(result.data?.misconceptionTag ?? '').trim();
    const misconceptionTag = mastered
      ? ''
      : allowedTags.has(rawTag)
        ? rawTag
        : 'inference';
    const targetedHint =
      typeof result.data?.targetedHint === 'string' && result.data.targetedHint.trim()
        ? result.data.targetedHint.trim()
        : mastered
          ? 'Your answer shows clear understanding of the listening passage.'
          : 'Listen once more and add one concrete detail from the speaker.';
    return res.json({
      id: String(id),
      mastered,
      misconceptionTag,
      targetedHint,
    });
  });

  // 7. SLA Diagnostic Feedback & Conversational Refinement
  app.post('/api/gemini/draft-feedback', async (req, res) => {
    const {
      mode = 'initial',
      teacherInstruction = '',
      teacherMessage = '',
      currentDraft = null,
      assignment = {},
      submission = {},
      automatedDiagnosticSummary = null,
    } = req.body ?? {};

    let systemInstruction: string | undefined;
    let prompt: string;

    if (mode === 'diagnose') {
      systemInstruction =
        'You are a candid, rigorous Second Language Acquisition (SLA) teacher assistant evaluating student listening responses against the exact audio transcript, task prompts, and telemetry. NEVER praise off-topic, minimal, placeholder, or nonsensical responses, and NEVER use generic boilerplate (e.g., "Completed intensive listening tasks...", "Engaged persistently...") or vague jargon like "meaning reconstruction". Strict gating for strengths (string[]): (1) Only cite listening completion if audioProgressPercent >= 85. (2) Only cite comprehension strengths for specific skills/questions where objective accuracy >= 70% or a rubric item has mastered: true. (3) Only cite persistence/strategy use if sentenceLoopCount >= 2, max sentence replay >= 2, full replays >= 2 with substantive answers, or transcriptUsed === true with answers. If zero criteria are met, return strengths: [] and state the factual reason in draftFeedback using the real metrics. Return valid JSON with keys: draftFeedback, strengths (string[]), growthAreas (string[]), recommendTranscriptHint (boolean), transcriptHintReason (string), nextStepRecommendation ({title, author, cefrLevel, mode, topic, rationale}).';
      prompt = JSON.stringify({
        assignmentTitle: String(assignment?.title ?? '').slice(0, 200),
        passageTranscript: String(assignment?.excerptText ?? '').slice(0, 4000),
        tasks: Array.isArray(assignment?.activities) ? assignment.activities : [],
        studentName: String(submission?.studentName ?? 'Learner').slice(0, 120),
        telemetry: {
          replays: submission?.fullReplayCount ?? submission?.replayCount ?? 0,
          sentenceLoopCount: submission?.sentenceLoopCount ?? 0,
          sentenceReplayCounts: submission?.sentenceReplayCounts ?? {},
          slowSpeedSelections: submission?.slowSpeedSelections ?? 0,
          speed: submission?.playbackSpeedUsed ?? 1,
          minutes: submission?.minutesListened ?? 0,
          audioProgressPercent: submission?.audioProgressPercent ?? null,
          transcriptUsed: Boolean(submission?.transcriptUsed),
          autoScore: submission?.autoScore ?? null,
        },
        openResponseGrades: Array.isArray(submission?.openResponseGrades)
          ? submission.openResponseGrades
          : [],
        studentAnswers: submission?.answers ?? {},
        automatedDiagnosticSummary,
      });
    } else if (mode === 'refine_feedback') {
      systemInstruction =
        'You refine formative L2 teacher feedback drafts based on teacher instructions while remaining completely honest about whether the student answers actually addressed the listening passage. NEVER invent praise or use boilerplate/jargon like "meaning reconstruction"; keep strengths strictly grounded in audioProgressPercent >= 85, objective score >= 70%, rubric mastered: true, or verified replay/transcript telemetry, otherwise return strengths: []. Return valid JSON with keys: agentReply, draftFeedback, strengths, growthAreas, recommendTranscriptHint, transcriptHintReason, quickOptions.';
      prompt = JSON.stringify({
        assignmentTitle: String(assignment?.title ?? '').slice(0, 200),
        passageTranscript: String(assignment?.excerptText ?? '').slice(0, 4000),
        studentName: String(submission?.studentName ?? 'Learner').slice(0, 120),
        studentAnswers: submission?.answers ?? {},
        currentDraft,
        teacherMessage: String(teacherMessage || teacherInstruction).slice(0, 1500),
      });
    } else if (mode === 'refine') {
      prompt = `You are an SLA-informed TESOL assessment partner refining a formative feedback note for a student.
Current Draft: ${JSON.stringify(currentDraft)}
Teacher's Refinement Request: "${String(teacherInstruction || teacherMessage).slice(0, 1500)}"
Student Name: ${submission?.studentName ?? 'Student'}
Lesson: ${assignment?.title ?? 'Listening Lesson'} (${assignment?.cefrLevel ?? 'B1'})

Update the feedback message, strengths, growthAreas, and recommendTranscriptHint boolean according to the teacher's instruction.
Do NOT invent ungrounded praise or generic boilerplate; return strengths: [] if no concrete criterion is met.
Return ONLY valid JSON:
{
  "agentReply": "string",
  "quickOptions": ["string", "string"],
  "draftFeedback": "string",
  "strengths": ["string"],
  "growthAreas": ["string"],
  "recommendTranscriptHint": true,
  "transcriptHintReason": "string"
}`;
    } else {
      prompt = `You are an SLA-informed TESOL assessment partner analyzing a learner's listening submission.
Lesson: "${assignment?.title ?? 'Listening Lesson'}" | CEFR: ${assignment?.cefrLevel ?? 'B1'} | Mode: ${assignment?.mode ?? 'intensive'}
Student: ${submission?.studentName ?? 'Learner'}
Telemetry: Full Replays=${submission?.fullReplayCount ?? submission?.replayCount ?? 0}, Sentence Loops=${submission?.sentenceLoopCount ?? 0}, Speed=${submission?.playbackSpeedUsed ?? 1}x, Minutes=${submission?.minutesListened ?? 0}, Audio Progress=${submission?.audioProgressPercent ?? 'unknown'}%, Transcript Used=${Boolean(submission?.transcriptUsed)}, Objective Score=${submission?.autoScore ?? -1}%
Answers: ${JSON.stringify(submission?.answers ?? {})}

Strict rules for "strengths": only include concrete items supported by data (audio progress >= 85%, objective score >= 70%, rubric mastered: true, or verified replay/transcript strategy). Never emit generic praise or jargon like "meaning reconstruction". Return [] if no criterion is met.
Return ONLY valid JSON:
{
  "draftFeedback": "string",
  "strengths": [],
  "growthAreas": ["string"],
  "recommendTranscriptHint": false,
  "transcriptHintReason": "string",
  "nextStepRecommendation": {
    "title": "string",
    "author": "TESOL Studio Adaptive Drill",
    "cefrLevel": "${assignment?.cefrLevel ?? 'B1'}",
    "mode": "intensive",
    "topic": "${assignment?.topic ?? 'Connected Speech'}",
    "rationale": "string"
  }
}`;
    }

    const result = await callGeminiJson<Record<string, unknown>>(prompt, systemInstruction);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.data);
  });

  // 8. Gemini Neural TTS (supports both voiceName and voice, returns audioDataUrl and audioBase64)
  app.post('/api/gemini/tts', async (req, res) => {
    const body = req.body ?? {};
    const text = String(body.text ?? '').trim().slice(0, 2200);
    const requestedVoice = String(body.voiceName ?? body.voice ?? 'Aoede');
    const safeVoice = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : 'Aoede';
    const cefrLevel = String(body.cefrLevel ?? 'B1');

    if (!text) {
      res.status(400).json({ error: 'Text is required.', audioDataUrl: null, audioBase64: null });
      return;
    }
    if (!hasGeminiApiKey()) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server.',
        audioDataUrl: null,
        audioBase64: null,
      });
      return;
    }

    const styleCue =
      cefrLevel === 'A1' || cefrLevel === 'A2'
        ? 'Read clearly at a measured, welcoming pace for beginner English learners'
        : 'Read naturally with warm, expressive storytelling prosody';

    try {
      const interaction = await audioAi.interactions.create({
        model: TTS_MODEL,
        input: [
          {
            type: 'text',
            text,
            annotations: [
              {
                type: 'speech_metadata',
                style: styleCue,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'en-US',
              voice: safeVoice,
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({
          error: 'No audio returned by Gemini TTS.',
          audioDataUrl: null,
          audioBase64: null,
        });
        return;
      }

      const mime = (audio.mime_type || 'audio/wav').toLowerCase();
      if (mime.includes('wav') || mime.includes('mp3') || mime.includes('ogg')) {
        res.json({
          audioDataUrl: `data:${audio.mime_type || 'audio/wav'};base64,${audio.data}`,
          audioBase64: audio.data,
          mimeType: audio.mime_type || 'audio/wav',
          voice: safeVoice,
        });
        return;
      }

      const wavBase64 = pcmBase64ToWavBase64(audio.data, 24000);
      res.json({
        audioDataUrl: `data:audio/wav;base64,${wavBase64}`,
        audioBase64: wavBase64,
        mimeType: 'audio/wav',
        voice: safeVoice,
      });
    } catch (err) {
      const status =
        typeof (err as { status?: unknown })?.status === 'number' &&
        (err as { status: number }).status >= 400 &&
        (err as { status: number }).status < 600
          ? (err as { status: number }).status
          : 502;
      const message =
        err instanceof Error && err.message ? err.message : 'Gemini TTS request failed.';
      res.status(status).json({ error: message, audioDataUrl: null, audioBase64: null });
    }
  });

  // 9. Contextual Word Gloss for Click-to-Define Transcript
  app.post('/api/gemini/gloss', async (req, res) => {
    const { word = '', sentence = '', cefrLevel = 'B1' } = req.body ?? {};
    const safeWord = String(word).trim().slice(0, 80);
    if (!safeWord) {
      res.status(400).json({ error: 'word is required.' });
      return;
    }
    const prompt = `Define the word "${safeWord}" as used in this sentence for a CEFR ${String(cefrLevel).slice(0, 8)} English learner:
"${String(sentence).slice(0, 600)}"
Return ONLY JSON: { "word": "${safeWord}", "pos": "noun/verb/adj/adv", "definition": "short learner-friendly definition", "example": "short example sentence" }`;

    const result = await callGeminiJson<{
      word: string;
      pos: string;
      definition: string;
      example: string;
    }>(prompt);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.data);
  });

  // NASA Image and Video Library captions proxy (asset host has no CORS headers)
  app.get('/api/nasa/captions', async (req, res) => {
    const nasaId = String(req.query.id ?? '').trim();
    if (!nasaId || nasaId.length > 300) {
      res.status(400).json({ error: 'A valid NASA id is required.' });
      return;
    }
    try {
      const captionsRes = await fetch(
        `https://images-api.nasa.gov/captions/${encodeURIComponent(nasaId)}`
      );
      if (!captionsRes.ok) {
        res.json({ text: '' });
        return;
      }
      const captionsJson = (await captionsRes.json()) as { location?: string };
      const location = String(captionsJson.location ?? '').trim();
      if (!/^https:\/\/images-assets\.nasa\.gov\//i.test(location)) {
        res.json({ text: '' });
        return;
      }
      const fileRes = await fetch(location);
      if (!fileRes.ok) {
        res.json({ text: '' });
        return;
      }
      const text = (await fileRes.text()).slice(0, 250000);
      res.json({ text });
    } catch {
      res.json({ text: '' });
    }
  });

  // LibriVox chapterized audiobook metadata/RSS parser (returns real track list + durations)
  app.get('/api/librivox/chapters', async (req, res) => {
    const rawId = String(req.query.id ?? '').replace(/^lv_/i, '').trim();
    if (!/^\d{1,10}$/.test(rawId)) {
      res.status(400).json({ error: 'A valid numeric LibriVox book id is required.', chapters: [] });
      return;
    }

    const parseDurationSeconds = (val: string | number | undefined | null): number => {
      if (typeof val === 'number') {
        return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
      }
      const trimmed = String(val ?? '').trim();
      if (!trimmed) return 0;
      if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
        const parsed = Math.round(Number.parseFloat(trimmed));
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
      }
      const parts = trimmed.split(':').map((p) => Number.parseInt(p, 10));
      if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      return 0;
    };

    const normalizeAudioUrl = (url: string): string =>
      url.replace(/^http:/i, 'https:').replace(/&amp;/gi, '&').trim();

    type RawChapter = {
      index: number;
      chapterNumber: number;
      title: string;
      durationSeconds: number;
      audioUrl: string;
    };

    const parseRssChapters = (rssText: string): RawChapter[] => {
      const itemBlocks = rssText.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
      return itemBlocks
        .map((block, idx) => {
          const titleMatch = block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
          const encMatch =
            block.match(/<enclosure[^>]+url=["']([^"']+\.mp3[^"']*)["']/i) ||
            block.match(/<enclosure[^>]+url=["']([^"']+)["']/i) ||
            block.match(/<link>([^<]+\.mp3[^<]*)<\/link>/i);
          const durMatch = block.match(/<itunes:duration[^>]*>([^<]+)<\/itunes:duration>/i);
          const title = stripHtml(titleMatch?.[1] ?? `Chapter ${idx + 1}`).trim() || `Chapter ${idx + 1}`;
          const audioUrl = normalizeAudioUrl(encMatch?.[1] ?? '');
          const durationSeconds = parseDurationSeconds(durMatch?.[1] ?? '');
          return {
            index: idx,
            chapterNumber: idx + 1,
            title,
            durationSeconds,
            audioUrl,
          };
        })
        .filter((ch) => Boolean(ch.audioUrl));
    };

    // 1. Prefer LibriVox extended JSON API (includes exact `sections[].playtime` in seconds)
    try {
      const jsonUrl = `https://librivox.org/api/feed/audiobooks?id=${encodeURIComponent(rawId)}&extended=1&format=json`;
      const { response, data } = await fetchJsonWithTimeout(jsonUrl, 7000);
      if (response.ok && data && typeof data === 'object') {
        const books = (data as {
          books?: Array<{
            totaltime?: string;
            totaltimesecs?: number | string;
            sections?: Array<{
              section_number?: string | number;
              title?: string;
              listen_url?: string;
              playtime?: string | number;
            }>;
          }>;
        }).books;
        const book = Array.isArray(books) ? books[0] : undefined;
        const sections = Array.isArray(book?.sections) ? book.sections : [];
        if (sections.length > 0) {
          const chapters: RawChapter[] = sections
            .map((sec, idx) => {
              const audioUrl = normalizeAudioUrl(String(sec.listen_url ?? ''));
              const secNum = Number.parseInt(String(sec.section_number ?? idx + 1), 10);
              return {
                index: idx,
                chapterNumber: Number.isFinite(secNum) && secNum > 0 ? secNum : idx + 1,
                title: stripHtml(String(sec.title ?? `Chapter ${idx + 1}`)).trim() || `Chapter ${idx + 1}`,
                durationSeconds: parseDurationSeconds(sec.playtime),
                audioUrl,
              };
            })
            .filter((ch) => Boolean(ch.audioUrl));
          if (chapters.length > 0) {
            res.json({ bookId: `lv_${rawId}`, source: 'librivox_json', chapters });
            return;
          }
        }
      }
    } catch {
      // Fall through to RSS parser
    }

    // 2. Fall back to LibriVox RSS feed (`<itunes:duration>` + `<enclosure>`)
    try {
      const rssCandidates = [
        `https://librivox.org/rss/${rawId}`,
        `https://api.allorigins.win/raw?url=${encodeURIComponent(`https://librivox.org/rss/${rawId}`)}`,
      ];
      for (const rssUrl of rssCandidates) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        try {
          const rssRes = await fetch(rssUrl, {
            signal: controller.signal,
            headers: {
              Accept: 'application/rss+xml, application/xml, text/xml',
              'User-Agent': 'TESOL-Listening-Studio/1.0',
            },
          });
          if (!rssRes.ok) continue;
          const rssText = await rssRes.text();
          const chapters = parseRssChapters(rssText);
          if (chapters.length > 0) {
            res.json({ bookId: `lv_${rawId}`, source: 'librivox_rss', chapters });
            return;
          }
        } catch {
          // Try next RSS candidate
        } finally {
          clearTimeout(timer);
        }
      }
      res.json({ bookId: `lv_${rawId}`, chapters: [] });
    } catch {
      res.json({ bookId: `lv_${rawId}`, chapters: [] });
    }
  });

  // YouTube oEmbed metadata + CEFR-calibrated companion study overview generator
  app.post('/api/youtube/auto-draft', async (req, res) => {
    const rawUrl = String(req.body?.url ?? '').trim();
    const cefrLevel = String(req.body?.cefrLevel ?? 'B1').toUpperCase();
    const topicHint = String(req.body?.topic ?? '').trim();

    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      res.status(400).json({ error: 'A valid YouTube URL is required.' });
      return;
    }

    const ytMatch = rawUrl.match(
      /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube-nocookie\.com\/embed\/)([a-zA-Z0-9_-]{11})|[?&]v=([a-zA-Z0-9_-]{11})/
    );
    const videoId = ytMatch?.[1] || ytMatch?.[2] || '';
    if (!videoId) {
      res.status(400).json({ error: 'Could not extract a YouTube video ID from that link.' });
      return;
    }

    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    let title = '';
    let author = '';
    let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const oembedRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
          { signal: controller.signal }
        );
        if (oembedRes.ok) {
          const data = (await oembedRes.json()) as {
            title?: string;
            author_name?: string;
            thumbnail_url?: string;
          };
          title = String(data.title ?? '').trim();
          author = String(data.author_name ?? '').trim();
          if (data.thumbnail_url && /^https?:\/\//i.test(data.thumbnail_url)) {
            thumbnailUrl = data.thumbnail_url;
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // oEmbed failed or blocked; continue with fallback label
    }

    const effectiveTitle = title || `YouTube Video (${videoId})`;
    const effectiveAuthor = author || 'YouTube Channel';
    const provenanceLabel =
      'AI-Generated Companion Overview (from metadata — edit or paste transcript if desired)';

    const prompt = `You are a TESOL Listening Corpus & Calibration Agent.
Given ONLY the public YouTube metadata below (NO verbatim transcript is available — DO NOT fabricate verbatim quotes or claim to have watched the video):
- Title: "${effectiveTitle}"
- Channel / Creator: "${effectiveAuthor}"
${topicHint ? `- Teacher Topic Note: "${topicHint}"\n` : ''}- Target CEFR Level: ${cefrLevel}

Write a clear, natural CEFR ${cefrLevel} companion study overview (~110–160 words) that helps learners prepare for and reflect on this topic, without inventing fake quotes or timestamps. Also propose 3 likely key themes and 5 target vocabulary items suited to CEFR ${cefrLevel}.

Return ONLY valid JSON:
{
  "overview": "Multi-sentence CEFR ${cefrLevel} companion study overview with clean terminal punctuation.",
  "themes": ["Theme 1", "Theme 2", "Theme 3"],
  "vocabulary": [{ "term": "word", "definition": "simple CEFR ${cefrLevel} definition" }],
  "topic": "Short 2-4 word topic tag"
}`;

    const ai = await callGeminiJson<{
      overview?: string;
      themes?: string[];
      vocabulary?: Array<{ term?: string; definition?: string }>;
      topic?: string;
    }>(prompt);

    if (ai.ok && ai.data?.overview) {
      const themes = Array.isArray(ai.data.themes)
        ? ai.data.themes.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 4)
        : [];
      const vocab = Array.isArray(ai.data.vocabulary)
        ? ai.data.vocabulary
            .filter((v) => v && typeof v.term === 'string' && typeof v.definition === 'string')
            .slice(0, 6)
        : [];
      const sections: string[] = [ai.data.overview.trim()];
      if (themes.length > 0) {
        sections.push(`Key Themes: ${themes.join('; ')}.`);
      }
      if (vocab.length > 0) {
        sections.push(
          `Target Vocabulary (${cefrLevel}): ${vocab.map((v) => `${v.term} (${v.definition})`).join('; ')}.`
        );
      }
      res.json({
        videoId,
        title: effectiveTitle,
        author: effectiveAuthor,
        thumbnailUrl,
        topic: ai.data.topic?.trim() || topicHint || 'Listening Study',
        companionText: sections.join('\n\n'),
        themes,
        vocabulary: vocab,
        hasVerbatimTranscript: false,
        provenanceLabel,
      });
      return;
    }

    // Deterministic metadata-only fallback (never invents quotes)
    const cleanOverview = [
      `This listening lesson uses the video "${effectiveTitle}" by ${effectiveAuthor}. Because a verbatim transcript was not automatically accessible, this companion overview prepares CEFR ${cefrLevel} learners using the video title and creator information. Before listening, predict what central ideas ${effectiveAuthor} may introduce about ${effectiveTitle}.`,
      `While watching or listening, note two main points, listen for transition phrases that signal new ideas, and write down any unfamiliar words you want to review afterward. Replace or expand these notes with the full transcript whenever it is available for richer cloze and detail checks.`,
    ].join('\n\n');

    res.json({
      videoId,
      title: effectiveTitle,
      author: effectiveAuthor,
      thumbnailUrl,
      topic: topicHint || 'Listening Study',
      companionText: cleanOverview,
      themes: [effectiveTitle, 'Main ideas & supporting details', 'Active listening strategy'],
      vocabulary: [],
      hasVerbatimTranscript: false,
      provenanceLabel,
      fallback: true,
    });
  });

  // Return 404 JSON for unknown /api routes instead of falling through to index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Always mount live Vite dev middleware when running TypeScript source so src/ edits reflect immediately
  const runningTsSource = __filename.endsWith('.ts') || Boolean(process.argv[1]?.endsWith('.ts'));
  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const shouldServeDist =
    process.env.SERVE_DIST === 'true' ||
    (process.env.NODE_ENV === 'production' && !runningTsSource && fs.existsSync(distIndex));

  if (!shouldServeDist) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `TESOL Listening Studio server running on http://localhost:${PORT} (${
        shouldServeDist ? 'static dist/' : 'live Vite src/'
      })`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});