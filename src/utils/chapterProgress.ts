export interface BookChapter {
  index: number;
  chapterNumber: number;
  title: string;
  durationSeconds: number;
  durationLabel: string;
  audioUrl: string;
  textExcerpt?: string;
}

export interface BookChaptersResult {
  bookId: string;
  title: string;
  author: string;
  sourceType: 'librivox' | 'gutenberg';
  chapters: BookChapter[];
  totalDurationSeconds: number;
}

export interface ChapterPlaybackProgress {
  userId: string;
  bookId: string;
  chapterIndex: number;
  currentTime: number;
  completedChapters: number[];
  lastPlayedAt: string;
}

const PROGRESS_STORAGE_PREFIX = 'listenlab_chapter_progress_v1';

function buildStorageKey(userId: string, bookId: string): string {
  const safeUser = userId.trim() || 'anon';
  const safeBook = bookId.trim() || 'book';
  return `${PROGRESS_STORAGE_PREFIX}::${safeUser}::${safeBook}`;
}

export function formatResumeTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatChapterDurationLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  return formatResumeTimestamp(seconds);
}

export function formatChapterCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'chapter' : 'chapters'}`;
}

export function applyChapterMetadataDuration(
  current: BookChaptersResult,
  chapterIndex: number,
  rawDurationSeconds: number
): BookChaptersResult {
  if (!Number.isFinite(rawDurationSeconds) || rawDurationSeconds <= 0) {
    return current;
  }
  const rounded = Math.round(rawDurationSeconds);
  const existing = current.chapters.find((c) => c.index === chapterIndex);
  if (!existing || existing.durationSeconds === rounded) {
    return current;
  }
  const chapters = current.chapters.map((ch) =>
    ch.index === chapterIndex
      ? {
          ...ch,
          durationSeconds: rounded,
          durationLabel: formatResumeTimestamp(rounded),
        }
      : ch
  );
  return {
    ...current,
    chapters,
    totalDurationSeconds: chapters.reduce(
      (sum, c) => sum + (Number.isFinite(c.durationSeconds) && c.durationSeconds > 0 ? c.durationSeconds : 0),
      0
    ),
  };
}

export function formatResumeBannerLabel(progress: ChapterPlaybackProgress): string {
  return `Resume Chapter ${progress.chapterIndex + 1} at ${formatResumeTimestamp(progress.currentTime)}`;
}

export function loadBookProgress(
  userId: string,
  bookId: string
): ChapterPlaybackProgress | null {
  try {
    const raw = localStorage.getItem(buildStorageKey(userId, bookId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ChapterPlaybackProgress>;
    if (
      typeof parsed.chapterIndex !== 'number' ||
      typeof parsed.currentTime !== 'number'
    ) {
      return null;
    }
    return {
      userId,
      bookId,
      chapterIndex: Math.max(0, Math.floor(parsed.chapterIndex)),
      currentTime: Math.max(0, parsed.currentTime),
      completedChapters: Array.isArray(parsed.completedChapters)
        ? Array.from(new Set(parsed.completedChapters.filter((n) => typeof n === 'number')))
        : [],
      lastPlayedAt:
        typeof parsed.lastPlayedAt === 'string'
          ? parsed.lastPlayedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveBookProgress(
  progress: ChapterPlaybackProgress
): ChapterPlaybackProgress {
  const normalized: ChapterPlaybackProgress = {
    ...progress,
    chapterIndex: Math.max(0, Math.floor(progress.chapterIndex)),
    currentTime: Math.max(0, Number(progress.currentTime.toFixed(1))),
    completedChapters: Array.from(new Set(progress.completedChapters)).sort((a, b) => a - b),
    lastPlayedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(
      buildStorageKey(normalized.userId, normalized.bookId),
      JSON.stringify(normalized)
    );
  } catch {
    // Ignore quota errors
  }
  return normalized;
}

export function markChapterCompleted(
  userId: string,
  bookId: string,
  chapterIndex: number,
  currentTime = 0
): ChapterPlaybackProgress {
  const existing = loadBookProgress(userId, bookId);
  const completed = new Set(existing?.completedChapters ?? []);
  completed.add(chapterIndex);
  return saveBookProgress({
    userId,
    bookId,
    chapterIndex,
    currentTime,
    completedChapters: Array.from(completed),
    lastPlayedAt: new Date().toISOString(),
  });
}

export function buildFallbackChaptersFromText(params: {
  bookId: string;
  title: string;
  author: string;
  sourceType: 'librivox' | 'gutenberg';
  audioUrl: string;
  text: string;
  totalDurationMinutes?: number;
}): BookChaptersResult {
  const paragraphs = params.text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 0);

  const chunks: string[] = [];
  if (paragraphs.length >= 3) {
    const perChapter = Math.max(1, Math.ceil(paragraphs.length / 4));
    for (let i = 0; i < paragraphs.length; i += perChapter) {
      chunks.push(paragraphs.slice(i, i + perChapter).join('\n\n'));
    }
  } else {
    const words = params.text.trim().split(/\s+/).filter(Boolean);
    const chunkSize = Math.max(80, Math.ceil(words.length / 3));
    for (let i = 0; i < words.length; i += chunkSize) {
      chunks.push(words.slice(i, i + chunkSize).join(' '));
    }
  }

  const safeChunks = chunks.length > 0 ? chunks : [params.text.trim() || params.title];

  const chapters: BookChapter[] = safeChunks.map((excerpt, idx) => {
    const words = excerpt.split(/\s+/).filter(Boolean).length;
    // External audio with unknown metadata starts at 0 so `<audio onLoadedMetadata>` populates real duration.
    // Text-only excerpts estimate from word count at 150 wpm (no hardcoded 2:00 / 3:00 placeholders).
    const secs = params.audioUrl
      ? 0
      : words > 0
        ? Math.max(15, Math.round((words / 150) * 60))
        : 0;
    return {
      index: idx,
      chapterNumber: idx + 1,
      title: `Chapter ${idx + 1}: Part ${idx + 1}`,
      durationSeconds: secs,
      durationLabel: formatChapterDurationLabel(secs),
      audioUrl: params.audioUrl || '',
      textExcerpt: excerpt,
    };
  });

  return {
    bookId: params.bookId,
    title: params.title,
    author: params.author,
    sourceType: params.sourceType,
    chapters,
    totalDurationSeconds: chapters.reduce(
      (sum, c) => sum + (c.durationSeconds > 0 ? c.durationSeconds : 0),
      0
    ),
  };
}

export async function fetchBookChapters(params: {
  bookId: string;
  title: string;
  author: string;
  sourceType: 'librivox' | 'gutenberg';
  audioUrl: string;
  excerptText: string;
  durationMinutes?: number;
}): Promise<BookChaptersResult> {
  const numericLvId = params.bookId.replace(/^lv_/i, '');
  if (params.sourceType === 'librivox' && /^\d+$/.test(numericLvId)) {
    try {
      const res = await fetch(`/api/librivox/chapters?id=${encodeURIComponent(numericLvId)}`);
      if (res.ok) {
        const data = (await res.json()) as {
          chapters?: Array<{
            index?: number;
            chapterNumber?: number;
            title?: string;
            durationSeconds?: number;
            audioUrl?: string;
          }>;
        };
        if (Array.isArray(data.chapters) && data.chapters.length > 0) {
          const chapters: BookChapter[] = data.chapters.map((ch, i) => {
            const dur =
              typeof ch.durationSeconds === 'number' &&
              Number.isFinite(ch.durationSeconds) &&
              ch.durationSeconds > 0
                ? Math.round(ch.durationSeconds)
                : 0;
            return {
              index: i,
              chapterNumber: ch.chapterNumber ?? i + 1,
              title: ch.title?.trim() || `Chapter ${i + 1}`,
              durationSeconds: dur,
              durationLabel: formatChapterDurationLabel(dur),
              audioUrl: ch.audioUrl || params.audioUrl,
              textExcerpt: i === 0 ? params.excerptText : undefined,
            };
          });
          return {
            bookId: params.bookId,
            title: params.title,
            author: params.author,
            sourceType: params.sourceType,
            chapters,
            totalDurationSeconds: chapters.reduce(
              (sum, c) => sum + (c.durationSeconds > 0 ? c.durationSeconds : 0),
              0
            ),
          };
        }
      }
    } catch {
      // Fall back to deterministic chapter segmentation
    }
  }

  return buildFallbackChaptersFromText({
    bookId: params.bookId,
    title: params.title,
    author: params.author,
    sourceType: params.sourceType,
    audioUrl: params.audioUrl,
    text: params.excerptText,
    totalDurationMinutes: params.durationMinutes,
  });
}
