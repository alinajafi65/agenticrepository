import type {
  AnimatedEmbedType,
  AudiobookOption,
} from '../types';

export interface AnimatedStory {
  id: string;
  title: string;
  creator: string;
  durationLabel: string;
  defaultCefr: 'A1' | 'A2' | 'B1';
  ageGroup: 'Young Learners';
  embedType: AnimatedEmbedType;
  videoUrl: string;
  embedUrl: string;
  /** Direct link to the source file page so the stream URL can be refreshed. */
  sourcePageUrl: string;
  thumbnailUrl: string;
  description: string;
  transcript: string;
  clipStartSec?: number;
  clipEndSec?: number;
  /** Shown when videoUrl is empty so a placeholder slot never fails silently. */
  placeholderNote?: string;
}

const COMMONS_480P = 'https://upload.wikimedia.org/wikipedia/commons/transcoded';

export const ANIMATED_STORIES: AnimatedStory[] = [
  {
    id: 'wing-it-2023',
    title: 'Wing It! (2023)',
    creator: 'Blender Studio · Wikimedia Commons',
    durationLabel: '4 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_480P}/3/38/WING_IT%21_-_Blender_Open_Movie-full_movie.webm/WING_IT%21_-_Blender_Open_Movie-full_movie.webm.480p.vp9.webm`,
    embedUrl: `${COMMONS_480P}/3/38/WING_IT%21_-_Blender_Open_Movie-full_movie.webm/WING_IT%21_-_Blender_Open_Movie-full_movie.webm.480p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:WING_IT!_-_Blender_Open_Movie-full_movie.webm',
    thumbnailUrl: '',
    description:
      'A careful cat engineer and an excited dog pilot take a homemade space shuttle on its first flight.',
    transcript:
      'In a quiet barn, a careful cat engineer works on a homemade space shuttle. He checks every part and reads his long list twice. His plan is simple: test the rocket on the ground and make sure everything is safe. Then an excited dog arrives. The dog dreams of flying and wants to help right now. He jumps into the pilot seat and presses a big red button. The engines roar, and the shuttle lifts off with both animals inside. Now the cat must use his clever planning, and the dog must use his brave heart. Together they try to land safely before the wild ride ends.',
  },
  {
    id: 'caminandes-3-llamigos-2016',
    title: 'Caminandes 3: Llamigos (2016)',
    creator: 'Blender Studio · Wikimedia Commons',
    durationLabel: '3 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_480P}/a/ab/Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm/Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm.480p.vp9.webm`,
    embedUrl: `${COMMONS_480P}/a/ab/Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm/Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm.480p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm',
    thumbnailUrl: '',
    description:
      'Koro the llama and Oti the penguin compete for the last berry in snowy Patagonia.',
    transcript:
      'It is winter in Patagonia, and food is hard to find. Koro the llama walks through the snow looking for something to eat. On a tall rock, he sees a bright red berry. It is the last one left. Before Koro can reach it, Oti the cheeky penguin jumps in and takes it first. Koro tries to climb, jump, and slide after the little bird, but Oti is fast and clever. Their funny fight goes on and on. At last, the two rivals stop and look at each other. They are both hungry and cold. So they decide to share the food and become friends.',
  },
  {
    id: 'glass-half-2015',
    title: 'Glass Half (2015)',
    creator: 'Blender Studio · Wikimedia Commons',
    durationLabel: '3 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_480P}/0/02/Glass_Half_-_Blender_Open_Movie-full_movie.webm/Glass_Half_-_Blender_Open_Movie-full_movie.webm.480p.vp9.webm`,
    embedUrl: `${COMMONS_480P}/0/02/Glass_Half_-_Blender_Open_Movie-full_movie.webm/Glass_Half_-_Blender_Open_Movie-full_movie.webm.480p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:Glass_Half_-_Blender_Open_Movie-full_movie.webm',
    thumbnailUrl: '',
    description:
      'Two art critics visit a gallery and argue about every painting they see.',
    transcript:
      'Two art critics, Max and Min, meet in a quiet art gallery. Max thinks a painting is full of joy. Min thinks the same painting is full of sadness. They walk from room to room and argue about every piece. Their voices get louder and louder. They wave their arms, step in front of other visitors, and make a big mess in the gallery. Then they stop in front of one small picture and look at it together. For the first time, they see the same thing in the same way. They smile and finally agree: a glass can be half full and half empty.',
  },
  {
    id: 'hero-2018',
    title: 'HERO (2018)',
    creator: 'Blender Studio · Wikimedia Commons',
    durationLabel: '4 Min',
    defaultCefr: 'B1',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_480P}/a/a9/HERO_-_Blender_Open_Movie-full_movie.webm/HERO_-_Blender_Open_Movie-full_movie.webm.480p.vp9.webm`,
    embedUrl: `${COMMONS_480P}/a/a9/HERO_-_Blender_Open_Movie-full_movie.webm/HERO_-_Blender_Open_Movie-full_movie.webm.480p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:HERO_-_Blender_Open_Movie-full_movie.webm',
    thumbnailUrl: '',
    description:
      'Two rival warriors battle in the sky over a glowing object that powers their homelands.',
    transcript:
      'In a world of steam and metal, two warriors meet high in the sky. Each one carries a special glowing object. This object gives light and power to their homeland, so neither of them wants to give it up. They fly through clouds, spin around towers, and chase each other over the city. Both are brave and strong. Both believe that they are the true hero. The fight moves faster and faster. Who will keep the light? The film is full of hand-drawn action, and the last part of the story holds a surprising lesson about what it really means to be a hero.',
  },
  {
    id: 'sintel-2010',
    title: 'Sintel (2010)',
    creator: 'Blender Studio · Wikimedia Commons',
    durationLabel: '15 Min',
    defaultCefr: 'B1',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_480P}/f/f1/Sintel_movie_4K.webm/Sintel_movie_4K.webm.480p.vp9.webm`,
    embedUrl: `${COMMONS_480P}/f/f1/Sintel_movie_4K.webm/Sintel_movie_4K.webm.480p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:Sintel_movie_4K.webm',
    thumbnailUrl: '',
    description:
      'A lonely warrior searches for her lost baby dragon and learns what love and loss can cost.',
    transcript:
      'A young woman named Sintel lives alone in a cold, hard world. One day she finds a wounded baby dragon and cares for it. The two become close friends, and Scales grows bigger and stronger. But one day, another large dragon flies down and takes Scales away. Sintel sets out on a long and dangerous journey to find him. She crosses deserts, climbs mountains, and never gives up hope. When she finally finds her friend, she sees that he has grown into a huge dragon, and he has a family of his own. Years have passed, and both of them have changed. Sintel must decide how to say goodbye.',
  },
];

export function countAnimatedStoryWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function parseDurationMinutes(label: string, fallbackWords: number): number {
  const match = label.match(/\d+(?:\.\d+)?/);
  if (match) {
    const minutes = Number(match[0]);
    if (Number.isFinite(minutes) && minutes > 0) return Math.max(1, Math.round(minutes));
  }
  return Math.max(1, Math.round(fallbackWords / 130));
}

export function animatedStoryToOption(story: AnimatedStory): AudiobookOption {
  const words = countAnimatedStoryWords(story.transcript);
  return {
    id: `animated_${story.id}`,
    title: story.title,
    author: story.creator,
    cefrLevel: story.defaultCefr,
    mode: 'extensive',
    durationMinutes: parseDurationMinutes(story.durationLabel, words),
    durationLabel: story.durationLabel,
    audioUrl: story.videoUrl,
    videoUrl: story.videoUrl,
    embedUrl: story.embedUrl || undefined,
    sourcePageUrl: story.sourcePageUrl || undefined,
    embedType: story.embedType,
    placeholderNote:
      story.placeholderNote ||
      (story.videoUrl ? undefined : 'Add a verified Wikimedia Commons or direct video URL.'),
    startSeconds: story.clipStartSec,
    endSeconds: story.clipEndSec,
    illustrationUrl: story.thumbnailUrl || undefined,
    sourceLabel: `Blender Open Movie · Creative Commons · ${story.ageGroup}`,
    sourceType: 'animated',
    attribution: story.creator,
    description: story.description,
    excerptText: story.transcript,
    topicMatch: `Open Movie Animation · ${story.ageGroup}`,
  };
}

export const ANIMATED_STORY_OPTIONS: AudiobookOption[] =
  ANIMATED_STORIES.map(animatedStoryToOption);
