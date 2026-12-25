import type {
  AnimatedEmbedType,
  AudiobookOption,
} from '../types';
import {
  classifyListeningMode,
  formatCompactDuration,
} from '../utils/mediaClassification';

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

// All stream URLs are 1080p VP9 WebM transcodes resolved from the Wikimedia
// Commons videoinfo API (origin=*). We avoid 4K/8K masters so playback starts fast.
const COMMONS_1080P = 'https://upload.wikimedia.org/wikipedia/commons/transcoded';
const COMMONS_CREDIT = 'Blender Studio · CC BY 4.0 · Wikimedia Commons';

export const ANIMATED_STORIES: AnimatedStory[] = [
  {
    id: 'wing-it-2023',
    title: 'Wing It! (2023)',
    creator: COMMONS_CREDIT,
    durationLabel: '4 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_1080P}/3/38/WING_IT%21_-_Blender_Open_Movie-full_movie.webm/WING_IT%21_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    embedUrl: `${COMMONS_1080P}/3/38/WING_IT%21_-_Blender_Open_Movie-full_movie.webm/WING_IT%21_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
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
    creator: COMMONS_CREDIT,
    durationLabel: '3 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_1080P}/a/ab/Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm/Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm.1080p.vp9.webm`,
    embedUrl: `${COMMONS_1080P}/a/ab/Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm/Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm.1080p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm',
    thumbnailUrl: '',
    description:
      'Koro the llama and Oti the penguin compete for the last berry in snowy Patagonia.',
    transcript:
      'It is winter in Patagonia, and food is hard to find. Koro the llama walks through the snow looking for something to eat. On a tall rock, he sees a bright red berry. It is the last one left. Before Koro can reach it, Oti the cheeky penguin jumps in and takes it first. Koro tries to climb, jump, and slide after the little bird, but Oti is fast and clever. Their funny fight goes on and on. At last, the two rivals stop and look at each other. They are both hungry and cold. So they decide to share the food and become friends.',
  },
  {
    id: 'caminandes-2-gran-dillama-2013',
    title: 'Caminandes 2: Gran Dillama (2013)',
    creator: COMMONS_CREDIT,
    durationLabel: '2 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_1080P}/8/8b/Caminandes%2C_Gran_Dillama_-_Blender_Foundation.webm/Caminandes%2C_Gran_Dillama_-_Blender_Foundation.webm.1080p.vp9.webm`,
    embedUrl: `${COMMONS_1080P}/8/8b/Caminandes%2C_Gran_Dillama_-_Blender_Foundation.webm/Caminandes%2C_Gran_Dillama_-_Blender_Foundation.webm.1080p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:Caminandes,_Gran_Dillama_-_Blender_Foundation.webm',
    thumbnailUrl: '',
    description:
      'Koro the llama tries to cross a busy road in Patagonia to reach a green bush on the other side.',
    transcript:
      'Koro the llama is hungry. He sees a big green bush across a wide road in Patagonia. Only one problem stands in his way: the road is full of fast cars. Koro waits for a gap, but the traffic never stops. He tries to run, jump, and roll across, yet each plan fails in a funny way. A small armadillo on the other side watches him with a smile. In the end, Koro finds a clever way to cross and finally eats his lunch.',
  },
  {
    id: 'daily-dweebs-2017',
    title: 'The Daily Dweebs (2017)',
    creator: COMMONS_CREDIT,
    durationLabel: '1 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_1080P}/b/b2/The_Daily_Dweebs_-_Blender_Open_Movie-full_movie.webm/The_Daily_Dweebs_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    embedUrl: `${COMMONS_1080P}/b/b2/The_Daily_Dweebs_-_Blender_Open_Movie-full_movie.webm/The_Daily_Dweebs_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:The_Daily_Dweebs_-_Blender_Open_Movie-full_movie.webm',
    thumbnailUrl: '',
    description:
      'A tiny cheerful creature follows a busy office worker and brings fun to his dull day.',
    transcript:
      'Bob works in a busy office. Every day looks the same: emails, papers, and coffee. One morning he finds a tiny blue creature on his desk. The little creature wants to play. It follows Bob to a meeting and makes everyone laugh. At first, Bob wants to hide it, but the creature helps him see the fun in small things. By the end of the day, Bob is smiling and his office feels much brighter.',
  },
  {
    id: 'coffee-run-2020',
    title: 'Coffee Run (2020)',
    creator: COMMONS_CREDIT,
    durationLabel: '3 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_1080P}/3/3f/Coffee_Run_-_Blender_Open_Movie-full_movie.webm/Coffee_Run_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    embedUrl: `${COMMONS_1080P}/3/3f/Coffee_Run_-_Blender_Open_Movie-full_movie.webm/Coffee_Run_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:Coffee_Run_-_Blender_Open_Movie-full_movie.webm',
    thumbnailUrl: '',
    description:
      'A young woman races through the city to find coffee before an important job interview.',
    transcript:
      'A young woman wakes up and finds that she has no coffee. She has an important job interview today, and she needs a cup to feel ready. She runs out of her apartment and into the busy city. Every street leads to a new problem: a closed café, a broken lift, and a crowded bus. She does not give up. At last, she finds a small coffee shop and gets a hot cup. She arrives at the interview on time and with a big smile.',
  },
  {
    id: 'glass-half-2015',
    title: 'Glass Half (2015)',
    creator: COMMONS_CREDIT,
    durationLabel: '3 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_1080P}/0/02/Glass_Half_-_Blender_Open_Movie-full_movie.webm/Glass_Half_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    embedUrl: `${COMMONS_1080P}/0/02/Glass_Half_-_Blender_Open_Movie-full_movie.webm/Glass_Half_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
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
    creator: COMMONS_CREDIT,
    durationLabel: '4 Min',
    defaultCefr: 'B1',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_1080P}/a/a9/HERO_-_Blender_Open_Movie-full_movie.webm/HERO_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    embedUrl: `${COMMONS_1080P}/a/a9/HERO_-_Blender_Open_Movie-full_movie.webm/HERO_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:HERO_-_Blender_Open_Movie-full_movie.webm',
    thumbnailUrl: '',
    description:
      'Two rival warriors battle in the sky over a glowing object that powers their homelands.',
    transcript:
      'In a world of steam and metal, two warriors meet high in the sky. Each one carries a special glowing object. This object gives light and power to their homeland, so neither of them wants to give it up. They fly through clouds, spin around towers, and chase each other over the city. Both are brave and strong. Both believe that they are the true hero. The fight moves faster and faster. Who will keep the light? The film is full of hand-drawn action, and the last part of the story holds a surprising lesson about what it really means to be a hero.',
  },
  {
    id: 'charge-2022',
    title: 'Charge (2022)',
    creator: COMMONS_CREDIT,
    durationLabel: '4 Min',
    defaultCefr: 'B1',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_1080P}/7/7a/Charge_-_Blender_Open_Movie-full_movie.webm/Charge_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    embedUrl: `${COMMONS_1080P}/7/7a/Charge_-_Blender_Open_Movie-full_movie.webm/Charge_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:Charge_-_Blender_Open_Movie-full_movie.webm',
    thumbnailUrl: '',
    description:
      'Small robots protect a glowing power source from an angry machine in a future city.',
    transcript:
      'In a future city, a group of small robots guards a bright energy source. The source gives power to their home, and the robots know that it is very important. One day, an angry machine comes to take the energy away. The machine is big and fast, and it breaks through every wall. The small robots are afraid, but they do not run away. They work as a team and use their different skills to stop it. In the end, the robots learn that courage and friendship are stronger than size.',
  },
  {
    id: 'spring-2019',
    title: 'Spring (2019)',
    creator: COMMONS_CREDIT,
    durationLabel: '8 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_1080P}/a/a5/Spring_-_Blender_Open_Movie.webm/Spring_-_Blender_Open_Movie.webm.1080p.vp9.webm`,
    embedUrl: `${COMMONS_1080P}/a/a5/Spring_-_Blender_Open_Movie.webm/Spring_-_Blender_Open_Movie.webm.1080p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:Spring_-_Blender_Open_Movie.webm',
    thumbnailUrl: '',
    description:
      'A shepherd girl and her dog protect their mountain home as the seasons change.',
    transcript:
      'A young shepherd girl lives high on a mountain with her loyal dog. She cares for the sheep and plays a wooden horn to call them home. Winter is long and cold, and the mountain is full of snow. One day, dark clouds bring a fierce storm. The girl and her dog must protect the animals and their home. They climb through the snow and face strange spirits in the night. At last, the sun returns. The snow melts, the flowers open, and spring brings new life to the mountain.',
  },
  {
    id: 'singularity-2025',
    title: 'Singularity (2025)',
    creator: COMMONS_CREDIT,
    durationLabel: '7 Min',
    defaultCefr: 'B1',
    ageGroup: 'Young Learners',
    embedType: 'webm',
    videoUrl: `${COMMONS_1080P}/f/f2/SINGULARITY_-_Blender_Open_Movie-full_movie.webm/SINGULARITY_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    embedUrl: `${COMMONS_1080P}/f/f2/SINGULARITY_-_Blender_Open_Movie-full_movie.webm/SINGULARITY_-_Blender_Open_Movie-full_movie.webm.1080p.vp9.webm`,
    sourcePageUrl:
      'https://commons.wikimedia.org/wiki/File:SINGULARITY_-_Blender_Open_Movie-full_movie.webm',
    thumbnailUrl: '',
    description:
      'A small robot in a huge machine world finds something alive and tries to protect it.',
    transcript:
      'In a dark future, a small cleaning robot wakes up alone in a quiet factory. Every day is the same, and the robot follows the same path. Then one day it finds a tiny piece of life. The robot wants to protect it, but the huge machine world is full of danger. It travels through tunnels, climbs tall towers, and escapes from heavy machines. The story asks a simple question: what does it mean to be alive, and what does it mean to care for something small?',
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
  const minutes = parseDurationMinutes(story.durationLabel, words);
  const durationSeconds =
    typeof story.clipEndSec === 'number' && story.clipEndSec > (story.clipStartSec ?? 0)
      ? Math.round(story.clipEndSec - (story.clipStartSec ?? 0))
      : minutes * 60;
  return {
    id: `animated_${story.id}`,
    title: story.title,
    author: story.creator,
    cefrLevel: story.defaultCefr,
    mode: classifyListeningMode(durationSeconds),
    durationMinutes: minutes,
    durationSeconds,
    durationLabel: formatCompactDuration(durationSeconds),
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
