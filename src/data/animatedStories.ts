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
  thumbnailUrl: string;
  transcript: string;
  clipStartSec?: number;
  clipEndSec?: number;
  /** Shown when videoUrl is empty so a placeholder slot never fails silently. */
  placeholderNote?: string;
}

export const ANIMATED_STORIES: AnimatedStory[] = [
  {
    id: 'milo_paper_boat',
    title: 'Milo and the Paper Boat',
    creator: 'TESOL Studio Animated Stories',
    durationLabel: '2:10',
    defaultCefr: 'A1',
    ageGroup: 'Young Learners',
    embedType: 'vimeo',
    videoUrl: '',
    thumbnailUrl: '',
    placeholderNote: 'Placeholder slot — add a verified Vimeo video URL.',
    transcript:
      'One sunny morning, Milo found a sheet of blue paper on the kitchen table. He folded it carefully and made a small paper boat. Then he ran to the park with his boat in his hands. The pond in the park was calm and bright. Milo put the boat on the water and gave it a gentle push. A soft wind blew across the pond, and the little boat moved slowly away. A yellow duck swam beside it for a moment, then turned toward the reeds. Milo laughed and clapped his hands. He watched the boat until it reached the other side. An old man on a bench smiled and said, "Your boat sails well." Milo nodded and said thank you. Then he sat down and made a plan for his next boat.',
  },
  {
    id: 'little_lighthouse_keeper',
    title: 'The Little Lighthouse Keeper',
    creator: 'TESOL Studio Animated Stories',
    durationLabel: '2:40',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'archive',
    videoUrl: '',
    thumbnailUrl: '',
    placeholderNote:
      'Placeholder slot — add a verified Internet Archive item URL (archive.org/details/...).',
    transcript:
      'Every evening, Lena climbed the stone stairs of the old lighthouse to light the great lamp. Her grandfather had kept the light for forty years, and now the work belonged to her. She cleaned the glass, checked the oil, and wrote the weather in a small blue book. One stormy night, the wind shook the windows and the sea rose high against the rocks. Lena heard a bell ring far out in the dark. She kept the light steady and watched the waves. In the morning, a fishing boat came safely into the harbor. The captain walked up the hill and knocked on her door. He held a basket of fresh bread and said, "Your light guided us home." Lena smiled and invited him inside for hot tea. She knew then that her quiet work mattered every single night.',
  },
  {
    id: 'nora_night_garden',
    title: 'Nora and the Night Garden',
    creator: 'TESOL Studio Animated Stories',
    durationLabel: '2:20',
    defaultCefr: 'A1',
    ageGroup: 'Young Learners',
    embedType: 'mp4',
    videoUrl: '',
    thumbnailUrl: '',
    placeholderNote: 'Placeholder slot — add a verified direct MP4 video URL.',
    transcript:
      'Nora could not sleep, so she walked into the garden behind her house. The night was cool, and the moon hung above the trees like a silver lamp. She sat on the wooden step and listened. She heard a small rustle in the leaves. Then she saw a little hedgehog walking across the grass. It stopped near the flower bed and looked up at her. Nora stayed very still and did not speak. The hedgehog sniffed the cool air, found a fallen apple, and began to eat. Nora smiled in the dark. After a while, the hedgehog walked back under the garden gate. Nora went inside and lay down on her bed. She closed her eyes and remembered the quiet garden. Soon, she was fast asleep.',
  },
  {
    id: 'festival_of_kites',
    title: 'The Festival of Kites',
    creator: 'TESOL Studio Animated Stories',
    durationLabel: '3:05',
    defaultCefr: 'B1',
    ageGroup: 'Young Learners',
    embedType: 'vimeo',
    videoUrl: '',
    thumbnailUrl: '',
    placeholderNote: 'Placeholder slot — add a verified Vimeo video URL.',
    transcript:
      'Each spring, the people of our town climb to the top of Green Hill for the Kite Festival. Families bring baskets of food, colorful blankets, and kites of every shape. My uncle makes kites from thin bamboo and bright paper. I help him tie the strings and test the balance in the wind. On the morning of the festival, the hill is full of noise and laughter. We wait for the strongest breeze, then run across the grass and let our kites go. This year, a little girl beside us lost her kite in a tall tree. My uncle climbed up carefully and brought it down. The girl thanked him with a huge smile. At sunset, the sky is filled with red, yellow, and blue. We sit together and watch them dance above the town. I always feel happy on that day.',
  },
  {
    id: 'bruno_brave_bear',
    title: 'Bruno the Brave Bear',
    creator: 'TESOL Studio Animated Stories',
    durationLabel: '2:50',
    defaultCefr: 'A2',
    ageGroup: 'Young Learners',
    embedType: 'mp4',
    videoUrl: '',
    thumbnailUrl: '',
    placeholderNote: 'Placeholder slot — add a verified direct MP4 video URL.',
    transcript:
      'Bruno was a small brown bear who lived near the edge of a quiet forest. He wanted to see the big waterfall that his friends often talked about. One morning, he packed a red apple, a bottle of water, and a soft blanket. Then he began to walk along the narrow path. The forest was full of tall trees and singing birds. After an hour, Bruno reached a wooden bridge. He felt a little afraid, because the river below moved fast. He took a deep breath and walked across one step at a time. On the other side, he heard a loud, happy sound. There was the waterfall, white and bright in the sun. Bruno sat on a warm rock and ate his apple. He felt proud, because he had been brave enough to finish the walk.',
  },
];

export function countAnimatedStoryWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function animatedStoryToOption(story: AnimatedStory): AudiobookOption {
  const words = countAnimatedStoryWords(story.transcript);
  return {
    id: `animated_${story.id}`,
    title: story.title,
    author: `${story.creator} · Animated Story`,
    cefrLevel: story.defaultCefr,
    mode: 'extensive',
    durationMinutes: Math.max(1, Math.round(words / 130)),
    audioUrl: story.videoUrl,
    videoUrl: story.videoUrl,
    embedType: story.embedType,
    placeholderNote: story.placeholderNote,
    startSeconds: story.clipStartSec,
    endSeconds: story.clipEndSec,
    illustrationUrl: story.thumbnailUrl || undefined,
    sourceLabel: `Animated Story · ${story.ageGroup} · ${story.embedType.toUpperCase()}`,
    sourceType: 'animated',
    attribution: story.creator,
    description: story.transcript,
    excerptText: story.transcript,
    topicMatch: `${story.ageGroup} · Animated Story`,
  };
}

export const ANIMATED_STORY_OPTIONS: AudiobookOption[] =
  ANIMATED_STORIES.map(animatedStoryToOption);
