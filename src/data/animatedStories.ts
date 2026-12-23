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
  thumbnailUrl: string;
  description: string;
  transcript: string;
  clipStartSec?: number;
  clipEndSec?: number;
  /** Shown when videoUrl is empty so a placeholder slot never fails silently. */
  placeholderNote?: string;
}

export const ANIMATED_STORIES: AnimatedStory[] = [
  {
    id: 'jack-frost-1934',
    title: 'Jack Frost (1934)',
    creator: 'Ub Iwerks · Internet Archive',
    durationLabel: '8 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'archive',
    videoUrl: 'https://archive.org/details/JackFrost_',
    embedUrl: 'https://archive.org/embed/JackFrost_',
    thumbnailUrl: '',
    description:
      'Jack Frost prepares the forest for winter while a curious young bear stays awake too long.',
    transcript:
      'Autumn has arrived in the quiet forest, and Jack Frost flies from tree to tree painting every leaf in bright red, orange, and gold. He warns all the woodland animals that cold weather is coming and tells them it is time to sleep for the winter. While the other bears settle into their warm beds, one curious young bear decides he wants to stay awake and see what winter looks like. Soon, Old Man Winter arrives with freezing wind and deep snow. The little bear quickly realizes the forest is far too cold and loses his way. Hearing his cries, Jack Frost rushes in to help the young bear get safely back home to his cozy bed before spring returns.',
  },
  {
    id: 'aladdin-1939',
    title: 'Aladdin and His Wonderful Lamp (1939)',
    creator: 'Ub Iwerks · Internet Archive',
    durationLabel: '8 Min',
    defaultCefr: 'B1',
    ageGroup: 'Young Learners',
    embedType: 'archive',
    videoUrl: 'https://archive.org/details/AladdinAndHisWonderfulLamp',
    embedUrl: 'https://archive.org/embed/AladdinAndHisWonderfulLamp',
    thumbnailUrl: '',
    description:
      'A classic animated retelling of Aladdin discovering the magic lamp.',
    transcript:
      'In this classic animated tale, a young man named Aladdin discovers an old lamp hidden far from home. At first it looks like an ordinary dusty object, but when he rubs it, a powerful genie appears and offers to grant his wishes. Suddenly, Aladdin must decide how to use this surprising gift wisely. Through clever thinking, bravery, and a series of magical adventures, he learns that kindness and quick decisions matter far more than treasure alone. When trouble threatens everything he cares about, Aladdin must rely on his courage to protect his friends and set things right.',
  },
  {
    id: 'christmas-once-a-year-1936',
    title: 'Christmas Comes But Once A Year (1936)',
    creator: 'Fleischer Studios · Internet Archive',
    durationLabel: '9 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'archive',
    videoUrl: 'https://archive.org/details/Christmas_Comes_But_Once_A_Year_1936',
    embedUrl: 'https://archive.org/embed/Christmas_Comes_But_Once_A_Year_1936',
    thumbnailUrl: '',
    description:
      'Professor Grampy rescues Christmas morning by inventing clever new toys for a group of children.',
    transcript:
      'On Christmas morning, a group of lonely children wake up excited to open their presents. However, every toy they unwrap is broken, old, or impossible to play with. Watching from outside, a kind inventor named Professor Grampy feels sorry for them and decides to help. He quickly collects ordinary household objects—like kettles, spoons, and spare parts—and turns them into creative, working toys. With energy, humor, and clever ideas, he surprises the children and fills the house with laughter, turning a disappointing morning into a Christmas they will never forget.',
  },
  {
    id: 'somewhere-in-dreamland-1936',
    title: 'Somewhere in Dreamland (1936)',
    creator: 'Max Fleischer · Internet Archive',
    durationLabel: '9 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'archive',
    videoUrl: 'https://archive.org/details/SomewhereInDreamland_24',
    embedUrl: 'https://archive.org/embed/SomewhereInDreamland_24',
    thumbnailUrl: '',
    description:
      'A colorful Max Fleischer animated classic filled with imagination and wonder.',
    transcript:
      'At the end of a long, tiring day, imagination opens the door to a bright world called Dreamland. In this classic animated short, ordinary worries fade away as colorful landscapes, playful toys, and magical surprises appear around every corner. The story follows a cheerful journey through a fantasy world where everything feels warm, friendly, and abundant. Music and bright animation carry the viewers from one scene to the next, celebrating hope, comfort, and the simple joy of dreaming big even when real life feels difficult.',
  },
  {
    id: 'sunshine-makers-1935',
    title: 'The Sunshine Makers (1935)',
    creator: 'Van Beuren Studios · Internet Archive',
    durationLabel: '8 Min',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'archive',
    videoUrl: 'https://archive.org/details/The_Sunshine_Makers_1935',
    embedUrl: 'https://archive.org/embed/The_Sunshine_Makers_1935',
    thumbnailUrl: '',
    description:
      'Cheerful gnomes share bottled sunshine with grumpy forest goblins until everyone smiles.',
    transcript:
      'In a bright village filled with warm colors, cheerful gnomes work together every day to gather sunshine and bottle it like fresh milk. They deliver the glowing bottles to neighbors across the town so everyone stays healthy and happy. Nearby, in a dark blue forest, a group of sad goblins cannot stand the brightness because sunshine makes them smile. One day, the goblins decide to attack the sunny village. Instead of fighting back with anger, the gnomes toss bottles of warm sunshine milk toward them. As the light splashes over the goblins, their frowns slowly turn into smiles, and soon the entire forest celebrates together in peace.',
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
    embedType: story.embedType,
    placeholderNote:
      story.placeholderNote ||
      (story.videoUrl ? undefined : 'Add a verified Internet Archive video URL.'),
    startSeconds: story.clipStartSec,
    endSeconds: story.clipEndSec,
    illustrationUrl: story.thumbnailUrl || undefined,
    sourceLabel: `Internet Archive · Classic Animation · ${story.ageGroup}`,
    sourceType: 'animated',
    attribution: story.creator,
    description: story.description,
    excerptText: story.transcript,
    topicMatch: `Classic Animation · ${story.ageGroup}`,
  };
}

export const ANIMATED_STORY_OPTIONS: AudiobookOption[] =
  ANIMATED_STORIES.map(animatedStoryToOption);
