import type { AudiobookOption, ListeningMode } from '../types';

/**
 * Strict duration boundary between Intensive and Extensive listening:
 * - Intensive: <= 480 seconds (8 minutes or shorter)
 * - Extensive: > 480 seconds (longer than 8 minutes)
 */
export const INTENSIVE_MAX_SECONDS = 480;

export function classifyListeningMode(durationSeconds: number): ListeningMode {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return 'intensive';
  return durationSeconds > INTENSIVE_MAX_SECONDS ? 'extensive' : 'intensive';
}

export function formatCompactDuration(durationSeconds: number): string {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return '0s';
  const total = Math.max(1, Math.round(durationSeconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (hrs > 0) {
    return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  }
  if (mins > 0) {
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }
  return `${secs}s`;
}

export function formatModeDurationBadge(
  mode: ListeningMode,
  durationSeconds: number | undefined,
  fallbackMinutes?: number
): string {
  const effectiveSeconds =
    typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0
      ? durationSeconds
      : typeof fallbackMinutes === 'number' && Number.isFinite(fallbackMinutes) && fallbackMinutes > 0
        ? fallbackMinutes * 60
        : 0;
  const label = mode === 'extensive' ? 'Extensive' : 'Intensive';
  if (effectiveSeconds <= 0) return label;
  return `${label} · ${formatCompactDuration(effectiveSeconds)}`;
}

export function parseDurationLabelToSeconds(label?: string): number | undefined {
  if (!label) return undefined;
  const trimmed = label.trim().toLowerCase();
  if (!trimmed) return undefined;

  // Match hh:mm:ss or mm:ss
  const clockMatch = trimmed.match(/(\d+):([0-5]?\d)(?::([0-5]?\d))?/);
  if (clockMatch) {
    if (clockMatch[3] !== undefined) {
      return (
        Number(clockMatch[1]) * 3600 + Number(clockMatch[2]) * 60 + Number(clockMatch[3])
      );
    }
    return Number(clockMatch[1]) * 60 + Number(clockMatch[2]);
  }

  // Match "1h 12m", "1 hr 5 min", "4 Min", "45s"
  let total = 0;
  let matched = false;
  const hrMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/);
  const minMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/);
  const secMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b/);

  if (hrMatch) {
    total += Number(hrMatch[1]) * 3600;
    matched = true;
  }
  if (minMatch) {
    total += Number(minMatch[1]) * 60;
    matched = true;
  }
  if (secMatch) {
    total += Number(secMatch[1]);
    matched = true;
  }

  if (matched && total > 0) return Math.round(total);
  return undefined;
}

/**
 * Resolves the effective duration in seconds for any AudiobookOption.
 * Prefers explicit `durationSeconds`, then clip bounds (`endSeconds - startSeconds`),
 * then parsed `durationLabel`, then `durationMinutes * 60`.
 */
export function getOptionDurationSeconds(option: Pick<
  AudiobookOption,
  'durationSeconds' | 'durationMinutes' | 'durationLabel' | 'startSeconds' | 'endSeconds'
>): number {
  if (
    typeof option.durationSeconds === 'number' &&
    Number.isFinite(option.durationSeconds) &&
    option.durationSeconds > 0
  ) {
    return Math.round(option.durationSeconds);
  }
  if (
    typeof option.endSeconds === 'number' &&
    Number.isFinite(option.endSeconds) &&
    option.endSeconds > 0
  ) {
    const start =
      typeof option.startSeconds === 'number' && Number.isFinite(option.startSeconds) && option.startSeconds >= 0
        ? option.startSeconds
        : 0;
    if (option.endSeconds > start) {
      return Math.round(option.endSeconds - start);
    }
  }
  const fromLabel = parseDurationLabelToSeconds(option.durationLabel);
  if (fromLabel && fromLabel > 0) return fromLabel;
  if (
    typeof option.durationMinutes === 'number' &&
    Number.isFinite(option.durationMinutes) &&
    option.durationMinutes > 0
  ) {
    return Math.round(option.durationMinutes * 60);
  }
  return 0;
}

/**
 * Returns the strict duration-based ListeningMode for a catalog item.
 */
export function getEffectiveListeningMode(option: Pick<
  AudiobookOption,
  'durationSeconds' | 'durationMinutes' | 'durationLabel' | 'startSeconds' | 'endSeconds' | 'mode'
>): ListeningMode {
  const secs = getOptionDurationSeconds(option);
  if (secs > 0) {
    return classifyListeningMode(secs);
  }
  return option.mode;
}

const durationProbeCache = new Map<string, number>();

/**
 * Asynchronously probes an HTML5 video/audio URL for its real metadata duration.
 * Cached in memory so repeated switches between tabs/modes are instant.
 */
export function probeMediaDurationSeconds(
  url: string,
  timeoutMs = 8000
): Promise<number | null> {
  if (typeof document === 'undefined' || !url || !/^https?:\/\//i.test(url)) {
    return Promise.resolve(null);
  }
  const cached = durationProbeCache.get(url);
  if (cached !== undefined) {
    return Promise.resolve(cached);
  }

  return new Promise((resolve) => {
    const isAudioOnly = /\.(mp3|m4a|ogg|wav)(\?|$)/i.test(url);
    const el = document.createElement(isAudioOnly ? 'audio' : 'video');
    el.preload = 'metadata';
    el.muted = true;
    let settled = false;

    const finish = (seconds: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      el.removeAttribute('src');
      try {
        el.load();
      } catch {
        // Ignore teardown issues
      }
      if (seconds !== null && seconds > 0) {
        durationProbeCache.set(url, seconds);
      }
      resolve(seconds);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);

    el.addEventListener('loadedmetadata', () => {
      const dur = Number(el.duration);
      if (Number.isFinite(dur) && dur > 0) {
        finish(Math.round(dur));
      } else {
        finish(null);
      }
    });
    el.addEventListener('error', () => finish(null));
    el.src = url;
  });
}
