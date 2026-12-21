import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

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

const PORT = Number(process.env.PORT) || 3001;
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const DATA_DIR = path.resolve(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'studio-state.json');

const MAX_CATALOG_PAGES = 30;
const ARCHIVE_PAGE_SIZE = 10;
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

async function resolveFirstMp3FromRss(rssUrl: string): Promise<string> {
  if (!rssUrl.includes('librivox.org/rss/')) return '';
  try {
    const safeUrl = rssUrl.replace(/^http:\/\//i, 'https://');
    const resp = await fetchWithTimeout(safeUrl, {}, 3500);
    if (!resp.ok) return '';
    const xml = await resp.text();
    const match = xml.match(/<enclosure[^>]+url="([^"]+\.mp3)"/i);
    return match?.[1] ? match[1].replace(/^http:\/\//i, 'https://') : '';
  } catch {
    return '';
  }
}

function cleanGutenbergExcerpt(rawText: string): string {
  let text = rawText.replace(/\r\n/g, '\n');
  const startMatch = text.match(/\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG[^\n]*\*\*\*/i);
  if (startMatch && startMatch.index !== undefined) {
    text = text.slice(startMatch.index + startMatch[0].length);
  }
  const endMatch = text.match(/\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG/i);
  if (endMatch && endMatch.index !== undefined) {
    text = text.slice(0, endMatch.index);
  }
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(
      (p) =>
        p.length >= 120 &&
        !/^(chapter|book|part|contents|preface|introduction|produced by|transcribed by|illustration)/i.test(p)
    );
  const selected = paragraphs.slice(0, 2).join(' ').trim();
  const words = selected.split(/\s+/);
  return words.length > 130 ? `${words.slice(0, 130).join(' ')}…` : selected;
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

async function callGeminiJson<T>(
  prompt: string,
  model = 'gemini-2.5-flash'
): Promise<T | null> {
  if (!GEMINI_API_KEY) return null;
  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      GEMINI_API_KEY
    )}`;
    const resp = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.45,
          },
        }),
      },
      12000
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const cleaned = rawText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (!cleaned) return null;
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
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

  // 1. Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: Boolean(GEMINI_API_KEY),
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
    const firstWord = encodeURIComponent(topic.split(/\s+/)[0] || 'adventure');

    const titleUrl = `[https://librivox.org/api/feed/audiobooks?title=](https://librivox.org/api/feed/audiobooks?title=)^${firstWord}&format=json&limit=${ARCHIVE_PAGE_SIZE}&offset=${offset}`;
    const genreUrl = `[https://librivox.org/api/feed/audiobooks?genre=$](https://librivox.org/api/feed/audiobooks?genre=$){firstWord}&format=json&limit=${ARCHIVE_PAGE_SIZE}&offset=${offset}`;
    const broadUrl = `[https://librivox.org/api/feed/audiobooks?format=json&limit=$](https://librivox.org/api/feed/audiobooks?format=json&limit=$){ARCHIVE_PAGE_SIZE}&offset=${offset}`;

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
      let books: LvBook[] = [];
      for (const candidateUrl of [titleUrl, genreUrl, broadUrl]) {
        if (books.length >= 6) break;
        try {
          const response = await fetchWithTimeout(candidateUrl, {}, 5000);
          if (response.ok) {
            const data = (await response.json()) as { books?: LvBook[] };
            const batch = Array.isArray(data?.books) ? data.books : [];
            books = [...books, ...batch];
          }
        } catch {
          // Try next fallback query
        }
      }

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
          const mp3 = book.url_rss ? await resolveFirstMp3FromRss(book.url_rss) : '';
          const secs = Number(book.totaltimesecs ?? 0);
          return {
            id: `lv_${book.id ?? Math.random().toString(36).slice(2, 8)}`,
            title: book.title ?? 'Public Domain Audiobook',
            author,
            description: stripHtml(book.description ?? '').slice(0, 420),
            audioUrl: mp3 || extractArchiveAudioUrl(book),
            totalSeconds: Number.isFinite(secs) && secs > 0 ? secs : 900,
            sourceLabel: 'LibriVox Public Domain',
            sourceType: 'librivox' as const,
            fromLiveApi: true,
          };
        })
      );

      res.json({
        books: items,
        source: items.length > 0 ? 'librivox_live' : 'empty',
        page,
        totalPages: MAX_CATALOG_PAGES,
        hasNext: items.length === ARCHIVE_PAGE_SIZE && page < MAX_CATALOG_PAGES,
      });
    } catch {
      res.json({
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
    const params = new URLSearchParams({
      languages: 'en',
      page: String(page),
    });
    if (topic) params.set('search', topic);
    const url = `[https://gutendex.com/books/?$](https://gutendex.com/books/?$){params.toString()}`;

    type GutBook = {
      id: number;
      title: string;
      authors?: Array<{ name?: string }>;
      summaries?: string[];
      subjects?: string[];
      formats?: Record<string, string>;
    };

    try {
      const response = await fetchWithTimeout(url, {}, 7000);
      if (!response.ok) {
        res.json({
          books: [],
          source: 'unreachable',
          page,
          totalPages: MAX_CATALOG_PAGES,
          hasNext: false,
        });
        return;
      }
      const data = (await response.json()) as {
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
        return {
          id: `pg_${book.id}`,
          title: book.title,
          author: formattedAuthor,
          description:
            book.summaries?.[0]?.slice(0, 260) ||
            (subjectSummary
              ? `Project Gutenberg classic covering: ${subjectSummary}.`
              : 'Public-domain English text from Project Gutenberg ready for read-aloud and close reading.'),
          audioUrl: '',
          textUrl: safeTextUrl || `[https://www.gutenberg.org/ebooks/$](https://www.gutenberg.org/ebooks/$){book.id}`,
          totalSeconds: 900,
          sourceLabel: 'Project Gutenberg',
          sourceType: 'gutenberg' as const,
          fromLiveApi: true,
        };
      });
      const countPages =
        typeof data.count === 'number' && data.count > 0
          ? Math.min(MAX_CATALOG_PAGES, Math.max(1, Math.ceil(data.count / 32)))
          : MAX_CATALOG_PAGES;

      res.json({
        books: items,
        source: items.length > 0 ? 'gutenberg_live' : 'empty',
        page,
        totalPages: countPages,
        hasNext: Boolean(data.next) && page < MAX_CATALOG_PAGES,
      });
    } catch {
      res.json({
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
    if (!textUrl || !isAllowedGutenbergHost(textUrl)) {
      res.status(400).json({ error: 'Only Project Gutenberg URLs are supported.', excerpt: null });
      return;
    }
    try {
      const resp = await fetchWithTimeout(
        textUrl.replace(/^http:\/\//i, 'https://'),
        { headers: { Range: 'bytes=0-32000', 'User-Agent': 'TESOL-Listening-Studio/1.0' } },
        7000
      );
      if (!resp.ok) {
        res.status(502).json({ error: 'Could not retrieve plain-text excerpt.', excerpt: null });
        return;
      }
      const chunk = (await resp.text()).slice(0, 32000);
      const excerpt = cleanGutenbergExcerpt(chunk);
      if (!excerpt) {
        res.status(422).json({ error: 'No readable opening paragraph found.', excerpt: null });
        return;
      }
      res.json({ excerpt });
    } catch {
      res.status(502).json({ error: 'Timed out contacting Project Gutenberg.', excerpt: null });
    }
  });

  // 3D. Combined archive catalog endpoint (backward compatible with fixed URLs)
  app.get('/api/archive/catalog', async (req, res) => {
    const page = clampPage(req.query.page);
    const query = String(req.query.q ?? req.query.topic ?? '').trim();
    const limitPerSource = 6;
    const offset = (page - 1) * limitPerSource;

    const gutenUrl = query
      ? `[https://gutendex.com/books?languages=en&search=$](https://gutendex.com/books?languages=en&search=$){encodeURIComponent(query)}&page=${page}`
      : `[https://gutendex.com/books?languages=en&page=$](https://gutendex.com/books?languages=en&page=$){page}`;

    const libriUrl = query
      ? `[https://librivox.org/api/feed/audiobooks?format=json&extended=1&title=$](https://librivox.org/api/feed/audiobooks?format=json&extended=1&title=$){encodeURIComponent(
          '^' + query
        )}&offset=${offset}&limit=4`
      : `[https://librivox.org/api/feed/audiobooks?format=json&extended=1&offset=$](https://librivox.org/api/feed/audiobooks?format=json&extended=1&offset=$){offset}&limit=4`;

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
      ? gutenData.results.slice(0, limitPerSource)
      : [];
    const librivox = Array.isArray(libriData?.books) ? libriData.books.slice(0, 4) : [];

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
    if (!textUrl || !/^https?:\/\//i.test(textUrl)) {
      res.status(400).json({ excerpt: null });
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
      res.status(400).json({ error: 'Only valid TED ([ted.com/talks/](https://ted.com/talks/)...) or YouTube URLs are supported.' });
      return;
    }

    const oembedEndpoint =
      parsed.provider === 'youtube'
        ? `[https://www.youtube.com/oembed?url=$](https://www.youtube.com/oembed?url=$){encodeURIComponent(parsed.canonicalUrl)}&format=json`
        : `[https://www.ted.com/services/v1/oembed.json?url=$](https://www.ted.com/services/v1/oembed.json?url=$){encodeURIComponent(parsed.canonicalUrl)}`;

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

    const parsed = await callGeminiJson<{ options?: Array<Record<string, unknown>> }>(prompt);
    const options = (parsed?.options ?? []).slice(0, 3).map((opt, idx) => {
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
    const sourceText = String(body.text ?? body.excerptText ?? '');
    const title = String(body.title ?? '');
    const cefrLevel = String(body.cefrLevel ?? 'B1');
    const mode = String(body.mode ?? 'intensive');
    const targetWords = mode === 'extensive' ? '150 to 210 words' : '85 to 130 words';

    const prompt = `You are an expert TESOL materials developer.
Rewrite and adapt the following listening script titled "${title}" for CEFR ${cefrLevel} learners in ${mode} listening mode (${targetWords}).
Preserve the core meaning, narrative arc, and natural spoken rhythm while calibrating lexical range and syntactic complexity strictly to CEFR ${cefrLevel}.
Return JSON: { "adaptedText": "..." }

Source text:
${sourceText.slice(0, 2500)}`;

    const result = await callGeminiJson<{ adaptedText?: string }>(prompt);
    res.json({ adaptedText: result?.adaptedText ?? null });
  };

  app.post('/api/gemini/adapt-text', handleAdaptText);
  app.post('/api/gemini/adapt-passage', handleAdaptText);

  // 6. Teacher-Agent Lesson Co-Design Chat
  app.post('/api/gemini/co-design', async (req, res) => {
    const {
      passage,
      cefrLevel = 'B1',
      mode = 'intensive',
      topic = '',
      teacherPrompt = '',
      chatHistory = [],
      selectedActivityTypes = ['comprehension', 'cloze', 'gist'],
    } = req.body ?? {};

    const prompt = `You are an SLA-grounded TESOL Instructional Co-Design Agent helping a teacher build a listening lesson.
Passage Title: "${passage?.title ?? 'Listening Passage'}"
CEFR Level: ${cefrLevel} | Mode: ${mode} | Topic: ${topic}
Selected Post-Listening Task Types: ${JSON.stringify(selectedActivityTypes)}
Transcript: "${String(passage?.excerptText ?? '').slice(0, 1800)}"
Teacher's Latest Instruction: "${teacherPrompt}"
Recent Chat History: ${JSON.stringify(chatHistory.slice(-4))}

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
    res.json(result ?? {});
  });

  // 7. SLA Diagnostic Feedback & Conversational Refinement
  app.post('/api/gemini/draft-feedback', async (req, res) => {
    const {
      mode = 'initial',
      teacherInstruction = '',
      currentDraft = null,
      assignment = {},
      submission = {},
    } = req.body ?? {};

    const prompt =
      mode === 'refine'
        ? `You are an SLA-informed TESOL assessment partner refining a formative feedback note for a student.
Current Draft: ${JSON.stringify(currentDraft)}
Teacher's Refinement Request: "${teacherInstruction}"
Student Name: ${submission?.studentName ?? 'Student'}
Lesson: ${assignment?.title ?? 'Listening Lesson'} (${assignment?.cefrLevel ?? 'B1'})

Update the feedback message, strengths, growthAreas, and recommendTranscriptHint boolean according to the teacher's instruction.
Return ONLY valid JSON:
{
  "agentReply": "string",
  "quickOptions": ["string", "string"],
  "draftFeedback": "string",
  "strengths": ["string"],
  "growthAreas": ["string"],
  "recommendTranscriptHint": true,
  "transcriptHintReason": "string"
}`
        : `You are an SLA-informed TESOL assessment partner analyzing a learner's listening submission.
Lesson: "${assignment?.title ?? 'Listening Lesson'}" | CEFR: ${assignment?.cefrLevel ?? 'B1'} | Mode: ${assignment?.mode ?? 'intensive'}
Student: ${submission?.studentName ?? 'Learner'}
Telemetry: Full Replays=${submission?.fullReplayCount ?? submission?.replayCount ?? 1}, Sentence Loops=${submission?.sentenceLoopCount ?? 0}, Speed=${submission?.playbackSpeedUsed ?? 1}x, Minutes=${submission?.minutesListened ?? 1}, Objective Score=${submission?.autoScore ?? -1}%
Answers: ${JSON.stringify(submission?.answers ?? {})}

Write supportive, specific formative feedback referencing their listening strategy (e.g., targeted A-B sentence looping vs full replays) and comprehension responses.
Return ONLY valid JSON:
{
  "draftFeedback": "string",
  "strengths": ["string", "string"],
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

    const result = await callGeminiJson<Record<string, unknown>>(prompt);
    res.json(result ?? {});
  });

  // 8. Gemini Neural TTS (supports both voiceName and voice, returns audioDataUrl and audioBase64)
  app.post('/api/gemini/tts', async (req, res) => {
    const body = req.body ?? {};
    const text = String(body.text ?? '').trim().slice(0, 2200);
    const requestedVoice = String(body.voiceName ?? body.voice ?? 'Aoede');
    const safeVoice = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : 'Aoede';
    const cefrLevel = String(body.cefrLevel ?? 'B1');

    if (!GEMINI_API_KEY || !text) {
      res.json({ audioDataUrl: null, audioBase64: null });
      return;
    }

    const paceCue =
      cefrLevel === 'A1' || cefrLevel === 'A2'
        ? 'Read clearly at a measured, welcoming pace for beginner English learners: '
        : 'Read naturally with warm, expressive storytelling prosody: ';

    try {
      const endpoint = `[https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-tts:generateContent?key=$](https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-tts:generateContent?key=$){encodeURIComponent(
        GEMINI_API_KEY
      )}`;
      const resp = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: `${paceCue}${text}` }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: safeVoice,
                  },
                },
              },
            },
          }),
        },
        14000
      );

      if (!resp.ok) {
        res.json({ audioDataUrl: null, audioBase64: null });
        return;
      }

      const data = (await resp.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              inlineData?: { mimeType?: string; data?: string };
            }>;
          };
        }>;
      };

      const inline = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
        ?.inlineData;
      if (!inline?.data) {
        res.json({ audioDataUrl: null, audioBase64: null });
        return;
      }

      const mime = (inline.mimeType || '').toLowerCase();
      if (mime.includes('wav') || mime.includes('mp3') || mime.includes('ogg')) {
        res.json({
          audioDataUrl: `data:${inline.mimeType};base64,${inline.data}`,
          audioBase64: inline.data,
          mimeType: inline.mimeType,
          voice: safeVoice,
        });
        return;
      }

      const wavBase64 = pcmBase64ToWavBase64(inline.data, 24000);
      res.json({
        audioDataUrl: `data:audio/wav;base64,${wavBase64}`,
        audioBase64: wavBase64,
        mimeType: 'audio/wav',
        voice: safeVoice,
      });
    } catch {
      res.json({ audioDataUrl: null, audioBase64: null });
    }
  });

  // 9. Contextual Word Gloss for Click-to-Define Transcript
  app.post('/api/gemini/gloss', async (req, res) => {
    const { word = '', sentence = '', cefrLevel = 'B1' } = req.body ?? {};
    const prompt = `Define the word "${word}" as used in this sentence for a CEFR ${cefrLevel} English learner:
"${sentence}"
Return ONLY JSON: { "word": "${word}", "pos": "noun/verb/adj/adv", "definition": "short learner-friendly definition", "example": "short example sentence" }`;

    const result = await callGeminiJson<{
      word: string;
      pos: string;
      definition: string;
      example: string;
    }>(prompt);
    res.json(result ?? {});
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