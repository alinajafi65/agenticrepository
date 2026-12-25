import type { AudiobookOption } from '../types';
import {
  classifyListeningMode,
  formatCompactDuration,
} from '../utils/mediaClassification';

export interface VoaLesson {
  id: string;
  title: string;
  pageUrl: string;
  videoUrl: string;
  defaultCefr: 'A1' | 'A2';
  description: string;
  transcript: string;
}

// Verified on learningenglish.voanews.com (Let's Learn English, Level 1).
// Each MP4 link was read from the official lesson page and returned HTTP 200.
export const VOA_LESSONS: VoaLesson[] = [
  {
    id: 'voa_l1_lesson_4',
    title: "Lesson 4: What Is It?",
    pageUrl: 'https://learningenglish.voanews.com/a/lets-learn-english-lesson-4/3168920.html',
    videoUrl:
      'https://voa-video-ns.akamaized.net/pangeavideo/2016/05/c/c8/c829a13b-9764-4b89-ad70-1edbdc3d8013_hq.mp4?cb=ecfb9e17b',
    defaultCefr: 'A2',
    description:
      'Anna meets her friends Pete and Marsha for coffee. She looks in her bag for a pen, but she finds many other things first.',
    transcript: `Anna: Pete, hi! Hi, we are here!
Pete: Hi, Anna! Hi, Marsha!
Anna: Hi!
Pete: How are you two?
Marsha: I am great!
Anna: You know, Pete, I am new to D.C. The city is big.
Pete: Yeah. But you learn a little more every day. How's the new apartment?
Anna: The new apartment is great! Let's get coffee!
Marsha: Anna, do you have a pen?
Anna: Yes. I have a pen in my bag.
Anna: I have a ...
Pete: It is not a pen. It is a book. It is a big book.
Anna: Yes. Yes it is, Pete. I know I have a pen, though...
Anna: I have a ...
Marsha: It is not a pen, Anna ... a toy?
Anna: I have a ...
Pete: And it is a pillow!
Anna: Pete, Marsha, I know I have a pen.
Marsha: Anna, it is a map.
Pete: Why do you have a map of the world?
Anna: Pete, Marsha. Now I know I have a pen.
Pete: And now you have a lamp.
Marsha: Anna.
Anna: I have a pen! Let's get coffee!`,
  },
  {
    id: 'voa_l1_lesson_2',
    title: "Lesson 2: Hello, I'm Anna!",
    pageUrl:
      'https://learningenglish.voanews.com/a/lets-learn-english-lesson-2-hello/3113733.html',
    videoUrl:
      'https://voa-video-ns.akamaized.net/pangeavideo/2017/03/1/19/19950733-4857-4462-b2c7-607b2ba10bd1_hq.mp4?cb=ed054e691',
    defaultCefr: 'A1',
    description:
      'Anna arrives at her new apartment building in Washington, D.C. and meets her neighbors for the first time.',
    transcript: `Jonathan: Hey, Pete! Who's your friend?
Pete: She is Anna. She is new to D.C.
Jonathan: Where are you from?
Anna: I am from a small town.
Jonathan: Well, welcome to D.C.
Anna: Thank you.
Jonathan: I am Jonathan. I am in apartment B4.
Anna: I am in apartment C2. Marsha is my roommate.
Jonathan: I know Marsha. She is nice.
Pete: And I am in Apartment D7. I have to go now.
Anna: Oh!
Pete: Remember to call Marsha at work. Tell her you're here.
Anna: Right, thanks, Pete. Nice to meet you!
Jonathan: You too, Bye.
Anna: Apartment C2, here I come!`,
  },
  {
    id: 'voa_l1_lesson_3',
    title: "Lesson 3: I'm Here!",
    pageUrl:
      'https://learningenglish.voanews.com/a/lets-learn-english-lesson-3-i-am-here/3126527.html',
    videoUrl:
      'https://voa-video-ns.akamaized.net/pangeavideo/2016/05/0/02/027f8fdd-e9b0-409c-8618-45be49fcefe8_hq.mp4?cb=ecfb9e14d',
    defaultCefr: 'A1',
    description:
      'Anna is in her new apartment and wants to cook dinner. She calls her roommate Marsha to ask where the supermarket is.',
    transcript: `Anna: I am in my new apartment! Great!
I live with Marsha. We're roommates.
I want to cook dinner. Oh! Hmmm. Is there a supermarket near here?
Marsha knows. Marsha's work number is 555-8986.
Man: Hello.
Anna: Hello. Is this Marsha? It is Anna.
Man: I am sorry. You have the wrong number.
Anna: Oh. Is this 555-8986?
Man: No. This is 555-8689.
Anna: Oh. Excuse me!
Man: Okay. 'Bye.
Anna: One more time. 555-8986. Please be Marsha.
Marsha: Hello. This is Marsha.
Anna: Yes, Marsha. I want to cook dinner.
Marsha: Excuse me? Anna? Is that you?
Anna: Oh, yes. I am here!
Marsha: Good. You are there.
Anna: I want to find a supermarket.
Marsha: Oh, okay. The supermarket is at 1500 Irving Street. It is near the apartment.
Anna: Great! Goodbye!
Marsha: Goodbye, Anna.
(Later)
Anna: There is a big supermarket on our street. And Marsha says I am a good cook! Until next time! Bye!`,
  },
  {
    id: 'voa_l1_lesson_5',
    title: 'Lesson 5: Where Are You?',
    pageUrl:
      'https://learningenglish.voanews.com/a/lets-learn-english-lesson-5-where-are-you/3168971.html',
    videoUrl:
      'https://voa-video-ns.akamaized.net/pangeavideo/2016/05/c/ce/ce630bdd-1ffd-4c63-aca7-4bdff50fc7ba_hq.mp4?cb=ed0a575e6',
    defaultCefr: 'A1',
    description:
      'Anna visits a beautiful house with Marsha and learns the names of rooms and everyday actions.',
    transcript: `Anna: Hello, everyone! Today my friend Marsha is at her friend's house. She says it is beautiful. I want to see this house! Here we are!
Anna: Marsha, I am in the kitchen! It is a beautiful kitchen!
Marsha: It is beautiful. We cook in the kitchen.
Anna: I eat in the kitchen.
Marsha: We relax in the living room.
Anna: I relax in the living room. Marsha, let's go upstairs!
Marsha: Anna? Where are you?
Anna: Marsha, I am in the bathroom! I wash in the bathroom.
Marsha: I am in the bedroom. We sleep in the bedroom.
Anna: I sleep in the bedroom!`,
  },
  {
    id: 'voa_l1_lesson_6',
    title: 'Lesson 6: Where Is the Gym?',
    pageUrl:
      'https://learningenglish.voanews.com/a/lets-learn-english-lesson-6-where-is-the-gym/3225958.html',
    videoUrl:
      'https://voa-video-ns.akamaized.net/pangeavideo/2016/05/1/17/17b61020-32a1-4021-9575-adbf9ee76979_hq.mp4?cb=ecfb9e2bf',
    defaultCefr: 'A2',
    description:
      'Anna wants to find the gym in her building. Pete gives her directions, but Anna goes the wrong way again and again.',
    transcript: `Anna: Hi there! I'm Anna and I live in Washington, D.C. Every day I learn more about this great city. People in Washington like to work out! Oh, hi, Pete. How's it going?
Pete: Hi, Anna. It's going great. How's it going with you?
Anna: Things are awesome! Pete, I want to work out. Where is the gym?
Pete: The gym is across from the lounge. It's next to the mailroom. Go that way.
Anna: Thanks, Pete!
(Anna walks away)
Pete: No, Anna! Not that way! Go that way!
(In the mailroom)
Anna: Oh, Pete. This is not the gym.
Pete: That's right, Anna. This is the mailroom.
Anna: The gym is across from ... what?
Pete: The gym is across from the lounge.
Anna: Across from the lounge. Right. Thanks!
(In the lounge)
Anna: Pete! This is not the gym!
Pete: The gym is across from the lounge. It is behind the lobby.
Anna: Right. Right. See you.
Pete: See you, Anna!
Anna: See you.
Pete: See you, Anna.
(In the garage)
Anna: This is not the gym. This is a parking garage.
Anna: Hello? Pete?
(On the rooftop)
Anna: This is not a gym. This is a rooftop.
(In the gym)
Anna: Pete! Pete?
Pete: I want to work out too! Join me!
Anna: I'm good.`,
  },
];

export function voaLessonToOption(lesson: VoaLesson): AudiobookOption {
  const words = lesson.transcript.trim().split(/\s+/).filter(Boolean).length;
  const durationSeconds = Math.max(90, Math.round((words / 90) * 60));
  const minutes = Math.max(1, Math.round(durationSeconds / 60));
  return {
    id: lesson.id,
    title: lesson.title,
    author: 'VOA Learning English · Let’s Learn English Level 1',
    cefrLevel: lesson.defaultCefr,
    mode: classifyListeningMode(durationSeconds),
    durationMinutes: minutes,
    durationSeconds,
    durationLabel: formatCompactDuration(durationSeconds),
    audioUrl: lesson.videoUrl,
    videoUrl: lesson.videoUrl,
    embedUrl: lesson.videoUrl,
    embedType: 'mp4',
    sourcePageUrl: lesson.pageUrl,
    sourceLabel: 'VOA Learning English · Graded EFL Video (A1–B2)',
    sourceType: 'voa',
    attribution: 'VOA Learning English (learningenglish.voanews.com)',
    description: lesson.description,
    excerptText: lesson.transcript,
    topicMatch: 'Everyday English · A1–B2 Graded EFL',
  };
}

export const VOA_LESSON_OPTIONS: AudiobookOption[] = VOA_LESSONS.map(voaLessonToOption);
