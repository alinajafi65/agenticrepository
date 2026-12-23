import type { AnimatedEmbedType } from '../types';

export type AnimatedEmbedSource =
  | { kind: 'iframe'; embedUrl: string }
  | { kind: 'mp4'; videoUrl: string };

function isYouTubeHost(host: string): boolean {
  return (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtu.be' ||
    host === 'youtube-nocookie.com'
  );
}

function isYouTubeOrTedUrl(host: string): boolean {
  return isYouTubeHost(host) || host === 'ted.com' || host === 'embed.ted.com';
}

function extractVimeoId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host !== 'vimeo.com' && host !== 'player.vimeo.com') return null;
    const segments = parsed.pathname.split('/').filter(Boolean);
    const numeric = [...segments].reverse().find((segment) => /^\d+$/.test(segment));
    return numeric ?? null;
  } catch {
    return null;
  }
}

function extractArchiveId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host !== 'archive.org') return null;
    const segments = parsed.pathname.split('/').filter(Boolean);
    const markerIndex = segments.findIndex((segment) => segment === 'details' || segment === 'embed');
    const id = markerIndex >= 0 ? segments[markerIndex + 1] : segments[0];
    return id && /^[a-zA-Z0-9._-]+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * Resolve a non-YouTube video source for Animated Stories.
 * Returns null for empty placeholders or unsupported links, so callers can show
 * a clear placeholder state instead of a broken player.
 */
export function resolveAnimatedEmbedSource(
  embedType: AnimatedEmbedType | undefined,
  videoUrl: string | undefined,
  embedUrl?: string
): AnimatedEmbedSource | null {
  const raw = (videoUrl ?? '').trim();
  const rawEmbed = (embedUrl ?? '').trim();
  if (!embedType || (!raw && !rawEmbed)) return null;

  if (embedType === 'vimeo') {
    const id = extractVimeoId(rawEmbed) ?? extractVimeoId(raw);
    return id ? { kind: 'iframe', embedUrl: `https://player.vimeo.com/video/${id}` } : null;
  }

  if (embedType === 'archive') {
    const id = extractArchiveId(rawEmbed) ?? extractArchiveId(raw);
    return id ? { kind: 'iframe', embedUrl: `https://archive.org/embed/${id}` } : null;
  }

  if (embedType === 'peertube') {
    const candidate = rawEmbed || raw;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      const watchMatch = parsed.pathname.match(/^\/(?:w|videos\/watch)\/([A-Za-z0-9-]+)/);
      if (watchMatch?.[1]) {
        return { kind: 'iframe', embedUrl: `${parsed.origin}/videos/embed/${watchMatch[1]}` };
      }
      if (/^\/videos\/embed\/[A-Za-z0-9-]+/.test(parsed.pathname)) {
        return { kind: 'iframe', embedUrl: parsed.toString() };
      }
      return null;
    } catch {
      return null;
    }
  }

  if (embedType === 'mp4' || embedType === 'webm') {
    const candidate = raw || rawEmbed;
    try {
      const parsed = new URL(candidate);
      const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      if (isYouTubeOrTedUrl(host)) return null;
      if (!/\.(mp4|webm)$/i.test(parsed.pathname)) return null;
      return { kind: 'mp4', videoUrl: parsed.toString() };
    } catch {
      return null;
    }
  }

  return null;
}
