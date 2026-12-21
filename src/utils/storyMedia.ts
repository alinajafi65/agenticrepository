export interface StoryMediaInput {
  id?: string;
  title?: string;
  author?: string;
  topic?: string;
  topicMatch?: string;
  cefrLevel?: string;
  videoId?: string;
  illustrationUrl?: string;
  sourceType?: string;
}

export function proxyCoverImageUrl(url: string): string {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return trimmed;
  const secureUrl = trimmed.replace(/^http:\/\//i, 'https://');
  return `/api/cover?url=${encodeURIComponent(secureUrl)}`;
}

function makeSceneSvg(
  topColor: string,
  bottomColor: string,
  accentColor: string,
  sunX: number
): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${topColor}"/>
        <stop offset="100%" stop-color="${bottomColor}"/>
      </linearGradient>
    </defs>
    <rect width="800" height="450" fill="url(#sky)"/>
    <circle cx="${sunX}" cy="115" r="52" fill="${accentColor}" opacity="0.16"/>
    <path d="M0 315 Q210 255 420 315 T800 295 L800 450 L0 450 Z" fill="${accentColor}" opacity="0.18"/>
    <path d="M0 360 Q260 315 530 360 T800 345 L800 450 L0 450 Z" fill="#0F766E" opacity="0.22"/>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const SCENE_PALETTE: Record<string, string> = {
  default: makeSceneSvg('#EDF2F8', '#D6E4F0', '#244372', 620),
  harbor: makeSceneSvg('#E6F4F1', '#CBE7E2', '#0F766E', 590),
  market: makeSceneSvg('#FEF6EC', '#F9E4C8', '#B45309', 640),
  train: makeSceneSvg('#EDF2F8', '#CBD8EA', '#244372', 190),
  library: makeSceneSvg('#F3EFEA', '#E2D8CC', '#5B4636', 610),
  garden: makeSceneSvg('#EAF5F3', '#CDE8DF', '#0F766E', 570),
  lighthouse: makeSceneSvg('#E8EEF6', '#C7D6EA', '#1E3A68', 630),
  cinema: makeSceneSvg('#EEF0F6', '#D5DAE8', '#334155', 220),
  science: makeSceneSvg('#EAF3FA', '#CCE0F2', '#1D4ED8', 600),
  ted: makeSceneSvg('#FEF2F2', '#FDE2E2', '#B91C1C', 620),
};

export const STORY_ILLUSTRATIONS: Record<string, string> = new Proxy(
  SCENE_PALETTE,
  {
    get(target, prop: string | symbol) {
      if (typeof prop === 'string') {
        const key = prop.toLowerCase();
        if (key in target) return target[key];
        for (const candidate of Object.keys(target)) {
          if (key.includes(candidate)) return target[candidate];
        }
        return target.default;
      }
      return Reflect.get(target, prop);
    },
  }
);

const CLASSIC_COVERS: Array<{ title: RegExp; path: string }> = [
  { title: /pride and prejudice/i, path: '/covers/pride-and-prejudice.svg' },
  { title: /frankenstein/i, path: '/covers/frankenstein.svg' },
  { title: /moby[- ]dick/i, path: '/covers/moby-dick.svg' },
  { title: /alice['’]s adventures in wonderland/i, path: '/covers/alice-in-wonderland.svg' },
];

export function resolveStoryIllustration(input?: StoryMediaInput | null): string {
  if (!input) return SCENE_PALETTE.default;

  const classicCover = CLASSIC_COVERS.find(({ title }) => title.test(input.title ?? ''));
  if (classicCover) return classicCover.path;

  if (input.illustrationUrl && input.illustrationUrl.trim()) {
    return proxyCoverImageUrl(input.illustrationUrl);
  }

  if (input.videoId && input.videoId.trim()) {
    return proxyCoverImageUrl(
      `https://i.ytimg.com/vi/${input.videoId.trim()}/hqdefault.jpg`
    );
  }

  if (input.sourceType === 'gutenberg' || input.sourceType === 'librivox') {
    return '';
  }

  const fingerprint = `${input.id ?? ''} ${input.title ?? ''} ${input.topic ?? ''} ${input.topicMatch ?? ''} ${input.sourceType ?? ''}`.toLowerCase();

  for (const key of Object.keys(SCENE_PALETTE)) {
    if (key !== 'default' && fingerprint.includes(key)) {
      return SCENE_PALETTE[key];
    }
  }

  const variants = Object.values(SCENE_PALETTE);
  let hash = 0;
  for (let i = 0; i < fingerprint.length; i += 1) {
    hash = (hash * 31 + fingerprint.charCodeAt(i)) >>> 0;
  }
  return variants[hash % variants.length] ?? SCENE_PALETTE.default;
}

export const getStoryIllustration = resolveStoryIllustration;
export default resolveStoryIllustration;