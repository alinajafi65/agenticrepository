import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Loader2,
  Play,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import type { AudiobookOption } from '../types';
import {
  applyChapterMetadataDuration,
  fetchBookChapters,
  formatChapterCountLabel,
  formatResumeBannerLabel,
  formatResumeTimestamp,
  loadBookProgress,
  markChapterCompleted,
  saveBookProgress,
  type BookChapter,
  type BookChaptersResult,
  type ChapterPlaybackProgress,
} from '../utils/chapterProgress';
import { formatCompactDuration } from '../utils/mediaClassification';

interface BookChaptersViewProps {
  book: AudiobookOption;
  userId: string;
  onClose: () => void;
  onCoDesignChapter: (chapterOption: AudiobookOption) => void;
}

export function BookChaptersView({
  book,
  userId,
  onClose,
  onCoDesignChapter,
}: BookChaptersViewProps) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<BookChaptersResult | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [progress, setProgress] = useState<ChapterPlaybackProgress | null>(null);
  const [resumeRequestedAt, setResumeRequestedAt] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const lastSavedSecRef = useRef<number>(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const saved = loadBookProgress(userId, book.id);
    if (saved) {
      setProgress(saved);
      setSelectedIdx(saved.chapterIndex);
    }

    const sourceType: 'librivox' | 'gutenberg' =
      book.sourceType === 'librivox' ? 'librivox' : 'gutenberg';

    void fetchBookChapters({
      bookId: book.id,
      title: book.title,
      author: book.author,
      sourceType,
      audioUrl: book.audioUrl,
      excerptText: book.excerptText,
      durationMinutes: book.durationMinutes,
    }).then((res) => {
      if (!active) return;
      setData(res);
      if (saved && saved.chapterIndex < res.chapters.length) {
        setSelectedIdx(saved.chapterIndex);
      } else {
        setSelectedIdx(0);
      }
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [book, userId]);

  const chapters = data?.chapters ?? [];
  const activeChapter: BookChapter | undefined = chapters[selectedIdx];
  const completedSet = new Set(progress?.completedChapters ?? []);

  useEffect(() => {
    if (resumeRequestedAt === null || !audioRef.current) return;
    const el = audioRef.current;
    const target = resumeRequestedAt;
    const applySeek = () => {
      try {
        el.currentTime = Math.min(
          target,
          Number.isFinite(el.duration) && el.duration > 0 ? Math.max(0, el.duration - 1) : target
        );
        void el.play().catch(() => {});
      } catch {
        // Ignore seek errors before metadata is ready
      }
      setResumeRequestedAt(null);
    };
    if (el.readyState >= 1) {
      applySeek();
    } else {
      el.addEventListener('loadedmetadata', applySeek, { once: true });
    }
  }, [resumeRequestedAt, selectedIdx]);

  function persistTime(currentTime: number, force = false) {
    if (!activeChapter) return;
    if (!force && Math.abs(currentTime - lastSavedSecRef.current) < 5) return;
    lastSavedSecRef.current = currentTime;
    const updated = saveBookProgress({
      userId,
      bookId: book.id,
      chapterIndex: activeChapter.index,
      currentTime,
      completedChapters: progress?.completedChapters ?? [],
      lastPlayedAt: new Date().toISOString(),
    });
    setProgress(updated);
  }

  function handleMarkComplete(chapter: BookChapter) {
    const updated = markChapterCompleted(
      userId,
      book.id,
      chapter.index,
      audioRef.current?.currentTime ?? 0
    );
    setProgress(updated);
  }

  function handleResumeFromBanner() {
    if (!progress) return;
    setSelectedIdx(progress.chapterIndex);
    setResumeRequestedAt(progress.currentTime);
  }

  function handleCoDesign(chapter: BookChapter) {
    const chapterOption: AudiobookOption = {
      ...book,
      id: `${book.id}_ch_${chapter.chapterNumber}`,
      title: `${book.title} — ${chapter.title}`,
      mode: chapter.durationSeconds > 480 ? 'extensive' : 'intensive',
      durationSeconds: chapter.durationSeconds,
      durationMinutes: Math.max(1, Math.round(chapter.durationSeconds / 60)),
      durationLabel: formatCompactDuration(chapter.durationSeconds),
      audioUrl: chapter.audioUrl || book.audioUrl,
      excerptText:
        chapter.textExcerpt?.trim() ||
        `Chapter ${chapter.chapterNumber}: "${chapter.title}" from "${book.title}" by ${book.author}. Use the chapter audio for extensive listening, noting the main plot developments, key speakers, and 3 unfamiliar expressions in context.`,
      sourceLabel: `${book.sourceLabel} · Chapter ${chapter.chapterNumber}`,
    };
    onCoDesignChapter(chapterOption);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Full Book Chapters for ${book.title}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-4xl max-h-[90vh] bg-white border border-[#E3E6EC] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E3E6EC] flex items-start justify-between gap-4 bg-[#F6F7F9]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#244372] mb-1">
              <BookOpen aria-hidden="true" className="w-3.5 h-3.5" />
              <span>Full Book · Chapters</span>
              {data && (
                <>
                  <span>·</span>
                  <span>{formatChapterCountLabel(data.chapters.length)}</span>
                  {data.totalDurationSeconds > 0 && (
                    <>
                      <span>·</span>
                      <span>{formatCompactDuration(data.totalDurationSeconds)} total</span>
                    </>
                  )}
                </>
              )}
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#141923] truncate">
              {book.title}
            </h2>
            <p className="text-xs text-[#525B6B]">{book.author}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chapters view"
            className="p-2 rounded-lg text-[#525B6B] hover:text-[#141923] hover:bg-white border border-transparent hover:border-[#E3E6EC] cursor-pointer"
          >
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {progress && progress.currentTime > 0 && (
            <div className="p-4 rounded-xl bg-[#EDF2F8] border border-[#C8D6EC] flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-[#244372]">
                  {formatResumeBannerLabel(progress)}
                </p>
                <p className="text-[11px] text-[#525B6B]">
                  {progress.completedChapters.length} of {chapters.length || '—'} chapters completed ·
                  Saved automatically every 5s and on pause.
                </p>
              </div>
              <button
                type="button"
                onClick={handleResumeFromBanner}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#244372] text-white text-xs font-semibold hover:bg-[#1B3459] cursor-pointer"
              >
                <Play aria-hidden="true" className="w-3.5 h-3.5" />
                {formatResumeBannerLabel(progress)}
              </button>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#525B6B]">
              <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin text-[#244372]" />
              Loading chapter tracks and durations…
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Chapter List */}
              <div className="lg:col-span-5 space-y-2 max-h-[52vh] overflow-y-auto pr-1">
                {chapters.map((ch) => {
                  const isActive = ch.index === selectedIdx;
                  const isDone = completedSet.has(ch.index);
                  return (
                    <button
                      key={`${book.id}_${ch.index}`}
                      type="button"
                      onClick={() => {
                        setSelectedIdx(ch.index);
                        lastSavedSecRef.current = 0;
                      }}
                      className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                        isActive
                          ? 'bg-[#EDF2F8] border-[#244372] text-[#141923]'
                          : 'bg-white border-[#E3E6EC] hover:border-[#244372]/50 text-[#141923]'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        {isDone ? (
                          <CheckCircle2 aria-hidden="true" className="w-4 h-4 text-[#0F766E] shrink-0" />
                        ) : (
                          <span className="w-5 h-5 rounded-full bg-[#F0F2F5] text-[10px] font-mono font-semibold text-[#525B6B] flex items-center justify-center shrink-0">
                            {ch.chapterNumber}
                          </span>
                        )}
                        <span className="text-xs font-medium truncate">{ch.title}</span>
                      </div>
                      <span className="font-mono text-[10px] text-[#525B6B] shrink-0">
                        {ch.durationLabel}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Active Chapter Player & Co-Design Action */}
              <div className="lg:col-span-7 space-y-4">
                {activeChapter && (
                  <div className="p-5 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC] space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-[11px] font-mono text-[#244372]">
                          Chapter {activeChapter.chapterNumber}
                          {activeChapter.durationSeconds > 0
                            ? ` · ${formatCompactDuration(activeChapter.durationSeconds)}`
                            : ' · Duration loading…'}
                        </p>
                        <h3 className="font-display text-lg font-semibold text-[#141923] mt-0.5">
                          {activeChapter.title}
                        </h3>
                      </div>
                      {completedSet.has(activeChapter.index) && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#EAF5F3] border border-[#B7E1DA] text-[11px] font-semibold text-[#0F766E]">
                          <CheckCircle2 aria-hidden="true" className="w-3 h-3" />
                          Completed
                        </span>
                      )}
                    </div>

                    {activeChapter.audioUrl ? (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#525B6B]">
                          <Volume2 aria-hidden="true" className="w-3.5 h-3.5 text-[#244372]" />
                          <span>Chapter Audio (auto-saves progress every 5s and on pause)</span>
                        </div>
                        <audio
                          key={`${activeChapter.index}_${activeChapter.audioUrl}`}
                          ref={audioRef}
                          controls
                          preload="metadata"
                          src={activeChapter.audioUrl}
                          onLoadedMetadata={(e) => {
                            const dur = e.currentTarget.duration;
                            if (Number.isFinite(dur) && dur > 0) {
                              setData((prev) =>
                                prev
                                  ? applyChapterMetadataDuration(prev, activeChapter.index, dur)
                                  : prev
                              );
                            }
                          }}
                          onTimeUpdate={(e) => persistTime(e.currentTarget.currentTime)}
                          onPause={(e) => persistTime(e.currentTarget.currentTime, true)}
                          onEnded={() => handleMarkComplete(activeChapter)}
                          className="w-full"
                        />
                        {progress &&
                          progress.chapterIndex === activeChapter.index &&
                          progress.currentTime > 0 && (
                            <p className="text-[11px] font-mono text-[#525B6B]">
                              Saved position: {formatResumeTimestamp(progress.currentTime)}
                            </p>
                          )}
                      </div>
                    ) : (
                      <p className="text-xs text-[#525B6B] bg-white p-3 rounded-lg border border-[#E3E6EC]">
                        This text-only edition uses Read-Aloud Audio inside the lesson designer.
                      </p>
                    )}

                    {activeChapter.textExcerpt && (
                      <div className="p-3.5 rounded-lg bg-white border border-[#E3E6EC] max-h-44 overflow-y-auto">
                        <p className="text-xs leading-relaxed text-[#141923] whitespace-pre-line">
                          {activeChapter.textExcerpt}
                        </p>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E3E6EC]">
                      <button
                        type="button"
                        onClick={() => handleMarkComplete(activeChapter)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#F0F2F5] cursor-pointer"
                      >
                        <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5 text-[#0F766E]" />
                        {completedSet.has(activeChapter.index)
                          ? 'Chapter Completed'
                          : 'Mark Chapter Complete'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleCoDesign(activeChapter)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] cursor-pointer"
                      >
                        <Sparkles aria-hidden="true" className="w-3.5 h-3.5" />
                        Co-Design Chapter Tasks
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
