// server.ts
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";

// src/utils/sourceText.ts
var GUTENBERG_START = /\*\*\*\s*START OF (?:THE |THIS )?PROJECT GUTENBERG[^\n]*\*\*\*/i;
var GUTENBERG_END = /\*\*\*\s*END OF (?:THE |THIS )?PROJECT GUTENBERG[^\n]*\*\*\*/i;
var SECTION_HEADING = /^\s*(?:(?:chapter|letter|book|part|volume)\s+(?:\d+|[ivxlcdm]+|the\s+\w+)\b|(?:chapter|letter)\s+(?:first|one)\b)/i;
var NARRATIVE_START_HEADING = /^\s*(?:chapter\s+(?:1|i|first|one)|letter\s+(?:1|i|first|one))\b/i;
var INDEX_HEADING = /^\s*(?:chapter|letter|book|part|volume)\s+(?:\d+|[ivxlcdm]+|the\s+\w+)\s*[.:—-]?\s*$/i;
var ROMAN_HEADING = /^\s*[IVXLCDM]+\.(?:\s+.*)?\s*$/;
var FRONT_MATTER_HEADING = /^\s*(?:table of )?contents\b|^\s*(?:dedication|acknowledg(?:e)?ments?|preface|foreword|introduction)\s*[.:—-]?\s*$/i;
var BOILERPLATE_LINE = /^\s*(?:project gutenberg(?:'s)?|produced by\b|transcribed by\b|proofread by\b|release date\b|language:\s|ebook #?\d+\b|illustration[s]?\b)/i;
var WIKIPEDIA_SUMMARY = /\(\s*summary from wikipedia\s*\)|\b(?:is|was)\s+(?:a|an)\s+(?:novel|collection of (?:\w+|\d+) stories|short[- ]story collection)\b/i;
var FRONT_MATTER_MARKERS = /\[Illustration|PUBLISHER|CHISWICK PRESS|CHARING CROSS|Preface by|edited by|translated by/i;
function isNarrativeParagraph(paragraph) {
  const text = paragraph.replace(/\s+/g, " ").trim();
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const uppercaseCount = (text.match(/[A-Z]/g) ?? []).length;
  return text.length >= 120 && wordCount >= 18 && /[.!?]["'’”)]*(?:\s|$)/.test(text) && uppercaseCount <= text.length * 0.45 && !FRONT_MATTER_MARKERS.test(text);
}
function isNarrativeLead(paragraph) {
  const text = paragraph.replace(/\s+/g, " ").trim();
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const uppercaseCount = (text.match(/[A-Z]/g) ?? []).length;
  return text.length >= 20 && wordCount >= 4 && /[.!?]["'’”)]*(?:\s|$)/.test(text) && /\b(?:the|a|an|i|he|she|it|we|they|my|our|who|when|as|of|to|and|but|that|this|there|was|were|is|are|had|has|have)\b/i.test(
    text
  ) && uppercaseCount <= text.length * 0.45 && !FRONT_MATTER_MARKERS.test(text);
}
function findNarrativeStart(lines) {
  const paragraphs = [];
  let start = 0;
  while (start < lines.length) {
    while (start < lines.length && !lines[start].trim()) start += 1;
    if (start >= lines.length) break;
    let end = start;
    while (end + 1 < lines.length && lines[end + 1].trim()) end += 1;
    paragraphs.push({ start, text: lines.slice(start, end + 1).join(" ").trim() });
    start = end + 1;
  }
  for (let index = 0; index < paragraphs.length; index += 1) {
    const heading = paragraphs[index].text.replace(/\s+/g, " ").trim();
    if (!NARRATIVE_START_HEADING.test(heading)) continue;
    let firstProseStart = -1;
    for (let bodyIndex = index + 1; bodyIndex < paragraphs.length; bodyIndex += 1) {
      const paragraph = paragraphs[bodyIndex];
      if (SECTION_HEADING.test(paragraph.text.replace(/\s+/g, " ").trim())) break;
      if (isNarrativeParagraph(paragraph.text)) {
        return firstProseStart >= 0 ? firstProseStart : paragraph.start;
      }
      if (firstProseStart < 0 && isNarrativeLead(paragraph.text)) {
        firstProseStart = paragraph.start;
      }
    }
  }
  return -1;
}
function isDenseIndexLine(line) {
  const labels = line.match(/\b(?:chapter|letter|book|part|volume)\s+(?:\d+|[ivxlcdm]+)\b/gi) ?? [];
  return labels.length >= 3;
}
function stripGutenbergEnvelope(raw) {
  let text = raw.replace(/\r\n?/g, "\n");
  const start = GUTENBERG_START.exec(text);
  if (start?.index !== void 0) text = text.slice(start.index + start[0].length);
  const end = GUTENBERG_END.exec(text);
  if (end?.index !== void 0) text = text.slice(0, end.index);
  return text;
}
function sanitizeSourceText(raw) {
  const text = stripGutenbergEnvelope(raw).replace(/\[Illustration:[\s\S]*?\]/gi, "").replace(/_+([^_]+)_+/g, "$1");
  let lines = text.split("\n");
  const narrativeStart = findNarrativeStart(lines);
  if (narrativeStart >= 0) lines = lines.slice(narrativeStart);
  const kept = [];
  let skippingFrontMatter = false;
  let skippingContents = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (kept.length > 0 && kept[kept.length - 1] !== "") kept.push("");
      continue;
    }
    if (BOILERPLATE_LINE.test(line)) continue;
    if (isDenseIndexLine(line)) continue;
    if (FRONT_MATTER_HEADING.test(line)) {
      const isContents = /contents/i.test(line);
      if (isContents) kept.length = 0;
      skippingFrontMatter = !isContents;
      skippingContents = isContents;
      continue;
    }
    if (skippingFrontMatter) {
      if (SECTION_HEADING.test(line)) skippingFrontMatter = false;
      else continue;
    }
    if (skippingContents) {
      if (INDEX_HEADING.test(line) || ROMAN_HEADING.test(line)) continue;
      if (SECTION_HEADING.test(line)) continue;
      skippingContents = false;
    }
    if (INDEX_HEADING.test(line) || ROMAN_HEADING.test(line)) continue;
    kept.push(rawLine);
  }
  return kept.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
function findUncleanSourceIssues(text) {
  const issues = [];
  if (WIKIPEDIA_SUMMARY.test(text)) {
    issues.push("An encyclopedia or Wikipedia summary is not a listening passage.");
  }
  if (/\*\*\*\s*(?:START|END) OF (?:THE |THIS )?PROJECT GUTENBERG/i.test(text) || /\b(?:produced by|transcribed by|proofread by)\b/i.test(text) || /^\s*(?:dedication|acknowledg(?:e)?ments?|preface|foreword|introduction)\s*$/im.test(text)) {
    issues.push("Project Gutenberg boilerplate remains in the passage.");
  }
  if (FRONT_MATTER_MARKERS.test(text)) {
    issues.push("Publisher, illustration, or editorial front matter remains in the passage.");
  }
  const nonEmptyLines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const isAllCapsLine = (line) => /[A-Z]/.test(line) && !/[a-z]/.test(line) && (line.match(/[A-Z]/g)?.length ?? 0) >= 4 && line.length <= 100;
  if (nonEmptyLines.some((line, index) => isAllCapsLine(line) && isAllCapsLine(nonEmptyLines[index + 1] ?? ""))) {
    issues.push("Consecutive all-caps printer or imprint lines remain in the passage.");
  }
  if (/^\s*(?:table of )?contents\s*$/im.test(text)) {
    issues.push("A table-of-contents heading remains in the passage.");
  }
  const indexLabels = text.match(/\b(?:chapter|letter)\s+(?:\d+|[ivxlcdm]+)\b/gi) ?? [];
  if (indexLabels.length >= 6) {
    issues.push("Chapter or letter index density remains in the passage.");
  }
  if (text.trim() && (!/[.!?]["'’”)]*\s*$/.test(text.trim()) || /\b(?:and|but|because|although|which|that|when|while|if|to|of|with|for),?\s*[.!?]["'’”)]*$/i.test(
    text.trim()
  ))) {
    issues.push("The passage ends mid-clause or without terminal punctuation.");
  }
  return issues;
}
function extractNarrativeExcerpt(raw, targetWords, maxWords) {
  const body = sanitizeSourceText(raw);
  const paragraphs = body.split(/\n{2,}/).map((p) => p.replace(/\s+/g, " ").trim()).filter((p) => {
    if (p.length < 70) return false;
    if (/^(chapter|book|part|act|scene|volume|contents|preface|introduction|produced by|transcriber)/i.test(p)) {
      return false;
    }
    if (/^[IVXLCDM]+\.?\s*$/.test(p)) return false;
    if ((p.match(/[A-Z]/g)?.length ?? 0) > p.length * 0.45) return false;
    return true;
  });
  if (paragraphs.length === 0) return "";
  const text = paragraphs.join(" ").replace(/\s+/g, " ").trim();
  const protectedText = text.replace(
    /\b(Mr|Mrs|Ms|Dr|St|Mt|Jr|Sr|Capt|Col|Gen|Lieut|Rev|Hon)\./g,
    "$1\0"
  );
  const sentences = protectedText.match(/[^.!?]+[.!?]+["'’”)]*|[^.!?]+$/g)?.map((sentence) => sentence.replace(/\u0000/g, ".").trim()).filter(Boolean);
  if (!sentences || sentences.length === 0) return "";
  const selected = [];
  let wordCount = 0;
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).filter(Boolean).length;
    if (selected.length > 0 && wordCount + words > maxWords) break;
    selected.push(sentence);
    wordCount += words;
    if (wordCount >= targetWords) break;
  }
  return truncateAtSentenceBoundary(selected.join(" "), Number.MAX_SAFE_INTEGER);
}
function truncateAtSentenceBoundary(text, maxLength) {
  const normalized = text.trim();
  const limit = Math.max(0, maxLength);
  const sentenceEnds = Array.from(normalized.matchAll(/[.!?]["'’”)]*(?=\s|$)/g));
  const end = sentenceEnds.filter((match) => (match.index ?? -1) + match[0].length <= limit).at(-1);
  if (end) return normalized.slice(0, (end.index ?? 0) + end[0].length).trim();
  return "";
}

// src/utils/archiveFallback.ts
var VERIFIED_CLASSIC_EXCERPTS = [
  {
    title: /adventures of huckleberry finn|huckleberry finn/i,
    excerpt: "You don\u2019t know about me, without you have read a book by the name of The Adventures of Tom Sawyer; but that ain\u2019t no matter. That book was made by Mr. Mark Twain, and he told the truth, mainly."
  },
  {
    title: /adventures of pinocchio|pinocchio/i,
    excerpt: "Centuries ago there lived a king? No, my little readers, you are mistaken. Once upon a time there was a piece of wood. It was not an expensive piece of wood. Far from it. Just a common block of firewood, one of those thick, solid logs that are put on the fire in winter to make cold rooms cozy and warm."
  },
  {
    title: /adventures of tom sawyer|tom sawyer/i,
    excerpt: "\u201CTom!\u201D No answer. \u201CTom!\u201D No answer. \u201CWhat\u2019s gone with that boy, I wonder? You TOM!\u201D No answer. The old lady pulled her spectacles down and looked over them about the room; then she put them up and looked out under them. She seldom or never looked through them for so small a thing as a boy."
  },
  {
    title: /adventures of sherlock holmes|sherlock holmes/i,
    excerpt: "Mr. Sherlock Holmes, who was usually very late in the mornings, save upon those not infrequent occasions when he was up all night, was seated at the breakfast table."
  },
  {
    title: /pride and prejudice/i,
    excerpt: "It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife. However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one of their daughters."
  },
  {
    title: /frankenstein/i,
    excerpt: "You will rejoice to hear that no disaster has accompanied the commencement of an enterprise which you have regarded with such evil forebodings. I arrived here yesterday, and my first task is to assure my dear sister of my welfare."
  },
  {
    title: /moby[- ]dick/i,
    excerpt: "Call me Ishmael. Some years ago\u2014never mind how long precisely\u2014having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world."
  },
  {
    title: /alice['’]s adventures in wonderland/i,
    excerpt: "Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it, \u201Cand what is the use of a book,\u201D thought Alice \u201Cwithout pictures or conversations?\u201D"
  },
  {
    title: /jane eyre/i,
    excerpt: "There was no possibility of taking a walk that day. We had been wandering, indeed, in the leafless shrubbery an hour in the morning; but since dinner the cold winter wind had brought clouds so sombre, and rain so penetrating, that further outdoor exercise was out of the question."
  },
  {
    title: /dracula/i,
    excerpt: "Left Munich at 8:35 P. M., on 1st May, arriving at Vienna early next morning; should have arrived at 6:46, but train was an hour late. Buda-Pesth seems a wonderful place, from the glimpse which I got of it from the train and the little I could walk through the streets."
  },
  {
    title: /treasure island/i,
    excerpt: "Squire Trelawney, Dr. Livesey, and the rest of these gentlemen having asked me to write down the whole particulars about Treasure Island, from the beginning to the end, keeping nothing back but the bearings of the island, and that only because there is still treasure not yet lifted, I take up my pen in the year of grace 17\u2014, and go back to the time when my father kept the Admiral Benbow inn."
  },
  {
    title: /a tale of two cities|tale of two cities/i,
    excerpt: "It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness, it was the epoch of belief, it was the epoch of incredulity, it was the season of Light, it was the season of Darkness, it was the spring of hope, it was the winter of despair, we had everything before us, we had nothing before us, we were all going direct to Heaven, we were all going direct the other way\u2014in short, the period was so far like the present period, that some of its noisiest authorities insisted on its being received, for good or for evil, in the superlative degree of comparison only."
  },
  {
    title: /picture of dorian gray|picture of dorian grey/i,
    excerpt: "The studio was filled with the rich odour of roses, and when the light summer wind stirred amidst the trees of the garden, there came through the open door the heavy scent of the lilac, or the more delicate perfume of the pink-flowering thorn."
  }
];
function getVerifiedClassicExcerpt(option) {
  const match = VERIFIED_CLASSIC_EXCERPTS.find(({ title }) => title.test(option.title));
  if (!match) return "";
  const excerpt = sanitizeSourceText(match.excerpt);
  return excerpt.length >= 80 && findUncleanSourceIssues(excerpt).length === 0 ? excerpt : "";
}

// src/data/extensivePublicDomain.ts
var EXTENSIVE_PUBLIC_DOMAIN_EXCERPTS = [
  {
    id: "sherlock_holmes",
    title: "The Adventures of Sherlock Holmes",
    author: "Arthur Conan Doyle",
    titlePattern: /adventures of sherlock holmes|sherlock holmes/i,
    excerpt: "To Sherlock Holmes she is always the woman. I have seldom heard him mention her under any other name. In his eyes she eclipses and predominates the whole of her sex. It was not that he felt any emotion akin to love for Irene Adler. All emotions, and that one particularly, were abhorrent to his cold, precise but admirably balanced mind. He was, I take it, the most perfect reasoning and observing machine that the world has seen, but as a lover he would have placed himself in a false position. He never spoke of the softer passions, save with a gibe and a sneer. They were admirable things for the observer\u2014excellent for drawing the veil from men\u2019s motives and actions. But for the trained reasoner to admit such intrusions into his own delicate and finely adjusted temperament was to introduce a distracting factor which might throw a doubt upon all his mental results. Grit in a sensitive instrument, or a crack in one of his own high-power lenses, would not be more disturbing than a strong emotion in a nature such as his. And yet there was but one woman to him, and that woman was the late Irene Adler, of dubious and questionable memory. I had seen little of Holmes lately. My marriage had drifted us away from each other. My own complete happiness, and the home-centred interests which rise up around the man who first finds himself master of his own establishment, were sufficient to absorb all my attention, while Holmes, who loathed every form of society with his whole Bohemian soul, remained in our lodgings in Baker Street, buried among his old books, and alternating from week to week between cocaine and ambition, the drowsiness of the drug, and the fierce energy of his own keen nature. He was still, as ever, deeply attracted by the study of crime, and occupied his immense faculties and extraordinary powers of observation in following out those clues, and clearing up those mysteries which had been abandoned as hopeless by the official police. From time to time I heard some vague account of his doings: of his summons to Odessa in the case of the Trepoff murder, of his clearing up of the singular tragedy of the Atkinson brothers at Trincomalee, and finally of the mission which he had accomplished so delicately and successfully for the reigning family of Holland. Beyond these signs of his activity, however, which I merely shared with all the readers of the daily press, I knew little of my former friend and companion. One night\u2014it was on the twentieth of March, 1888\u2014I was returning from a journey to a patient (for I had now returned to civil practice), when my way led me through Baker Street."
  },
  {
    id: "huckleberry_finn",
    title: "Adventures of Huckleberry Finn",
    author: "Mark Twain",
    titlePattern: /adventures of huckleberry finn|huckleberry finn/i,
    excerpt: "You don\u2019t know about me without you have read a book by the name of The Adventures of Tom Sawyer; but that ain\u2019t no matter. That book was made by Mr. Mark Twain, and he told the truth, mainly. There was things which he stretched, but mainly he told the truth. That is nothing. I never seen anybody but lied one time or another, without it was Aunt Polly, or the widow, or maybe Mary. Aunt Polly\u2014Tom\u2019s Aunt Polly, she is\u2014and Mary, and the Widow Douglas is all told about in that book, which is mostly a true book, with some stretchers, as I said before. Now the way that the book winds up is this: Tom and me found the money that the robbers hid in the cave, and it made us rich. We got six thousand dollars apiece\u2014all gold. It was an awful sight of money when it was piled up. Well, Judge Thatcher he took it and put it out at interest, and it fetched us a dollar a day apiece all the year round\u2014more than a body could tell what to do with. The Widow Douglas she took me for her son, and allowed she would sivilize me; but it was rough living in the house all the time, considering how dismal regular and decent the widow was in all her ways; and so when I couldn\u2019t stand it no longer I lit out. I got into my old rags and my sugar-hogshead again, and was free and satisfied. But Tom Sawyer he hunted me up and said he was going to start a band of robbers, and I might join if I would go back to the widow and be respectable. So I went back. The widow she cried over me, and called me a poor lost lamb, and she called me a lot of other names, too, but she never meant no harm by it. She put me in them new clothes again, and I couldn\u2019t do nothing but sweat and sweat, and feel all cramped up. Well, then, the old thing commenced again. The widow rung a bell for supper, and you had to come to time. When you got to the table you couldn\u2019t go right to eating, but you had to wait for the widow to tuck down her head and grumble a little over the victuals, though there warn\u2019t really anything the matter with them,\u2014that is, nothing only everything was cooked by itself. In a barrel of odds and ends it is different; things get mixed up, and the juice kind of swaps around, and the things go better. After supper she got out her book and learned me about Moses and the Bulrushers, and I was in a sweat to find out all about him; but by-and-by she let it out that Moses had been dead a considerable long time; so then I didn\u2019t care no more about him, because I don\u2019t take no stock in dead people."
  },
  {
    id: "tom_sawyer",
    title: "The Adventures of Tom Sawyer",
    author: "Mark Twain",
    titlePattern: /adventures of tom sawyer|tom sawyer/i,
    excerpt: "\u201CTom!\u201D No answer. \u201CTOM!\u201D No answer. \u201CWhat\u2019s gone with that boy, I wonder? You TOM!\u201D No answer. The old lady pulled her spectacles down and looked over them about the room; then she put them up and looked out under them. She seldom or never looked through them for so small a thing as a boy; they were her state pair, the pride of her heart, and were built for \u201Cstyle,\u201D not service\u2014she could have seen through a pair of stove-lids just as well. She looked perplexed for a moment, and then said, not fiercely, but still loud enough for the furniture to hear: \u201CWell, I lay if I get hold of you I\u2019ll\u2014\u201D She did not finish, for by this time she was bending down and punching under the bed with the broom, and so she needed breath to punctuate the punches with. She resurrected nothing but the cat. \u201CI never did see the beat of that boy!\u201D She went to the open door and stood in it and looked out among the tomato vines and \u201Cjimpson\u201D weeds that constituted the garden. No Tom. So she lifted up her voice at an angle calculated for distance and shouted: \u201CY-o-u-u TOM!\u201D There was a slight noise behind her and she turned just in time to seize a small boy by the slack of his roundabout and arrest his flight. \u201CThere! I might \u2019a\u2019 thought of that closet. What you been doing in there?\u201D \u201CNothing.\u201D \u201CNothing! Look at your hands. And look at your mouth. What is that truck?\u201D \u201CI don\u2019t know, aunt.\u201D \u201CWell, I know. It\u2019s jam\u2014that\u2019s what it is. Forty times I\u2019ve said if you didn\u2019t let that jam alone I\u2019d skin you. Hand me that switch.\u201D The switch hovered in the air\u2014the peril was desperate\u2014 \u201CMy! Look behind you, aunt!\u201D The old lady whirled round, and snatched her skirts out of danger. The lad fled on the instant, scrambled up the high board-fence, and disappeared over it. His aunt Polly stood surprised a moment, and then broke into a gentle laugh. \u201CHang the boy, can\u2019t I never learn anything? Ain\u2019t he played me tricks enough like that for me to be looking out for him by this time? But old fools is the biggest fools there is. Can\u2019t learn an old dog new tricks, as the saying is. But my goodness, he never plays them alike, two days, and how is a body to know what\u2019s coming? He \u2019pears to know just how long he can torment me before I get my dander up, and he knows if he can make out to put me off for a minute or make me laugh, it\u2019s all down again and I can\u2019t hit him a lick."
  },
  {
    id: "pinocchio",
    title: "The Adventures of Pinocchio",
    author: "Carlo Collodi",
    titlePattern: /adventures of pinocchio|pinocchio/i,
    excerpt: "Centuries ago there lived-- \u201CA king!\u201D my little readers will say immediately. No, children, you are mistaken. Once upon a time there was a piece of wood. It was not an expensive piece of wood. Far from it. Just a common block of firewood, one of those thick, solid logs that are put on the fire in winter to make cold rooms cozy and warm. I do not know how this really happened, yet the fact remains that one fine day this piece of wood found itself in the shop of an old carpenter. His real name was Mastro Antonio, but everyone called him Mastro Cherry, for the tip of his nose was so round and red and shiny that it looked like a ripe cherry. As soon as he saw that piece of wood, Mastro Cherry was filled with joy. Rubbing his hands together happily, he mumbled half to himself: \u201CThis has come in the nick of time. I shall use it to make the leg of a table.\u201D He grasped the hatchet quickly to peel off the bark and shape the wood. But as he was about to give it the first blow, he stood still with arm uplifted, for he had heard a wee, little voice say in a beseeching tone: \u201CPlease be careful! Do not hit me so hard!\u201D What a look of surprise shone on Mastro Cherry\u2019s face! His funny face became still funnier. He turned frightened eyes about the room to find out where that wee, little voice had come from and he saw no one! He looked under the bench--no one! He peeped inside the closet--no one! He searched among the shavings--no one! He opened the door to look up and down the street--and still no one! \u201COh, I see!\u201D he then said, laughing and scratching his wig. \u201CIt can easily be seen that I only thought I heard the tiny voice say the words! Well, well--to work once more.\u201D He struck a most solemn blow upon the piece of wood. \u201COh, oh! You hurt!\u201D cried the same far-away little voice. Mastro Cherry grew dumb, his eyes popped out of his head, his mouth opened wide, and his tongue hung down on his chin. As soon as he regained the use of his senses, he said, trembling and stuttering from fright: \u201CWhere did that voice come from, when there is no one around? Might it be that this piece of wood has learned to weep and cry like a child? I can hardly believe it. Here it is--a piece of common firewood, good only to burn in the stove, the same as any other. Yet--might someone be hidden in it? If so, the worse for him."
  },
  {
    id: "alice_wonderland",
    title: "Alice's Adventures in Wonderland",
    author: "Lewis Carroll",
    titlePattern: /alice['’]s adventures in wonderland|alice in wonderland/i,
    excerpt: "Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it, \u201Cand what is the use of a book,\u201D thought Alice \u201Cwithout pictures or conversations?\u201D So she was considering in her own mind (as well as she could, for the hot day made her feel very sleepy and stupid), whether the pleasure of making a daisy-chain would be worth the trouble of getting up and picking the daisies, when suddenly a White Rabbit with pink eyes ran close by her. There was nothing so very remarkable in that; nor did Alice think it so very much out of the way to hear the Rabbit say to itself, \u201COh dear! Oh dear! I shall be late!\u201D (when she thought it over afterwards, it occurred to her that she ought to have wondered at this, but at the time it all seemed quite natural); but when the Rabbit actually took a watch out of its waistcoat-pocket, and looked at it, and then hurried on, Alice started to her feet, for it flashed across her mind that she had never before seen a rabbit with either a waistcoat-pocket, or a watch to take out of it, and burning with curiosity, she ran across the field after it, and fortunately was just in time to see it pop down a large rabbit-hole under the hedge. In another moment down went Alice after it, never once considering how in the world she was to get out again. The rabbit-hole went straight on like a tunnel for some way, and then dipped suddenly down, so suddenly that Alice had not a moment to think about stopping herself before she found herself falling down a very deep well. Either the well was very deep, or she fell very slowly, for she had plenty of time as she went down to look about her and to wonder what was going to happen next. First, she tried to look down and make out what she was coming to, but it was too dark to see anything; then she looked at the sides of the well, and noticed that they were filled with cupboards and book-shelves; here and there she saw maps and pictures hung upon pegs. She took down a jar from one of the shelves as she passed; it was labelled \u201CORANGE MARMALADE\u201D, but to her great disappointment it was empty: she did not like to drop the jar for fear of killing somebody underneath, so managed to put it into one of the cupboards as she fell past it."
  },
  {
    id: "jungle_book",
    title: "The Jungle Book",
    author: "Rudyard Kipling",
    titlePattern: /the jungle book|\bjungle book\b/i,
    excerpt: "It was seven o\u2019clock of a very warm evening in the Seeonee hills when Father Wolf woke up from his day\u2019s rest, scratched himself, yawned, and spread out his paws one after the other to get rid of the sleepy feeling in their tips. Mother Wolf lay with her big gray nose dropped across her four tumbling, squealing cubs, and the moon shone into the mouth of the cave where they all lived. \u201CAugrh!\u201D said Father Wolf. \u201CIt is time to hunt again.\u201D He was going to spring down hill when a little shadow with a bushy tail crossed the threshold and whined: \u201CGood luck go with you, O Chief of the Wolves. And good luck and strong white teeth go with noble children that they may never forget the hungry in this world.\u201D It was the jackal--Tabaqui, the Dish-licker--and the wolves of India despise Tabaqui because he runs about making mischief, and telling tales, and eating rags and pieces of leather from the village rubbish-heaps. But they are afraid of him too, because Tabaqui, more than anyone else in the jungle, is apt to go mad, and then he forgets that he was ever afraid of anyone, and runs through the forest biting everything in his way. Even the tiger runs and hides when little Tabaqui goes mad, for madness is the most disgraceful thing that can overtake a wild creature. We call it hydrophobia, but they call it dewanee--the madness--and run. \u201CEnter, then, and look,\u201D said Father Wolf stiffly, \u201Cbut there is no food here.\u201D \u201CFor a wolf, no,\u201D said Tabaqui, \u201Cbut for so mean a person as myself a dry bone is a good feast. Who are we, the Gidur-log [the jackal people], to pick and choose?\u201D He scuttled to the back of the cave, where he found the bone of a buck with some meat on it, and sat cracking the end merrily. \u201CAll thanks for this good meal,\u201D he said, licking his lips. \u201CHow beautiful are the noble children! How large are their eyes! And so young too! Indeed, indeed, I might have remembered that the children of kings are men from the beginning.\u201D Now, Tabaqui knew as well as anyone else that there is nothing so unlucky as to compliment children to their faces. It pleased him to see Mother and Father Wolf look uncomfortable. Tabaqui sat still, rejoicing in the mischief that he had made, and then he said spitefully: \u201CShere Khan, the Big One, has shifted his hunting grounds. He will hunt among these hills for the next moon, so he has told me.\u201D Shere Khan was the tiger who lived near the Waingunga River, twenty miles away. \u201CHe has no right!\u201D"
  }
];
function countPassageWords(text) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}
function findExtensivePublicDomainEntry(option) {
  return EXTENSIVE_PUBLIC_DOMAIN_EXCERPTS.find(({ titlePattern }) => titlePattern.test(option.title));
}
function getExtensivePublicDomainExcerpt(option) {
  const entry = findExtensivePublicDomainEntry(option);
  if (!entry) return "";
  const excerpt = sanitizeSourceText(entry.excerpt);
  return countPassageWords(excerpt) >= 150 && findUncleanSourceIssues(excerpt).length === 0 ? excerpt : "";
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var envPath = path.resolve(__dirname, ".env");
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, "utf-8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, "");
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}
var PORT = Number(process.env.PORT) || 3e3;
var DATA_DIR = path.resolve(__dirname, "data");
var STATE_FILE = path.join(DATA_DIR, "studio-state.json");
var TEXT_MODEL = "gemini-3.5-flash-lite";
var TTS_MODEL = "gemini-3.8-flash-lite-tts";
var ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { "User-Agent": "aistudio-build" }
  }
});
var audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: { "User-Agent": "aistudio-build" }
  }
});
function hasGeminiApiKey() {
  return Boolean((process.env.GEMINI_API_KEY || "").trim());
}
var MAX_CATALOG_PAGES = 30;
var ARCHIVE_PAGE_SIZE = 10;
var ARCHIVE_CACHE_TTL_MS = 5 * 60 * 1e3;
var archiveSearchCache = /* @__PURE__ */ new Map();
var COVER_CACHE_TTL_MS = 24 * 60 * 60 * 1e3;
var MAX_COVER_BYTES = 5 * 1024 * 1024;
var coverImageCache = /* @__PURE__ */ new Map();
var ALLOWED_VOICES = /* @__PURE__ */ new Set([
  "Aoede",
  "Kore",
  "Puck",
  "Zephyr",
  "Charon",
  "Fenrir",
  "Leda",
  "Orus",
  "Schedar"
]);
var TED_CATALOG = [
  {
    id: "ted_growth_mindset",
    title: "The Power of Believing That You Can Improve",
    author: "Carol Dweck",
    description: "Clear, engaging talk introducing growth mindset and the phrase \u201Cnot yet\u201D in learning.",
    url: "https://www.ted.com/talks/carol_dweck_the_power_of_believing_that_you_can_improve",
    externalUrl: "https://www.ted.com/talks/carol_dweck_the_power_of_believing_that_you_can_improve",
    embedUrl: "https://embed.ted.com/talks/carol_dweck_the_power_of_believing_that_you_can_improve",
    sourceLabel: "TED Talk",
    sourceType: "ted",
    durationMinutes: 10,
    cefrLevel: "B1",
    topicMatch: "Education & Growth Mindset",
    excerptText: 'In a high school in Chicago, students who did not pass a course received the grade "Not Yet" instead of failing. That single phrase reframed setbacks as part of a learning curve, encouraging learners to keep trying, ask for feedback, and believe their abilities grow with effort.'
  },
  {
    id: "ted_procrastinator",
    title: "Inside the Mind of a Master Procrastinator",
    author: "Tim Urban",
    description: "Humorous storytelling illustrating short-term distraction versus long-term goals.",
    url: "https://www.ted.com/talks/tim_urban_inside_the_mind_of_a_master_procrastinator",
    externalUrl: "https://www.ted.com/talks/tim_urban_inside_the_mind_of_a_master_procrastinator",
    embedUrl: "https://embed.ted.com/talks/tim_urban_inside_the_mind_of_a_master_procrastinator",
    sourceLabel: "TED Talk",
    sourceType: "ted",
    durationMinutes: 14,
    cefrLevel: "B2",
    topicMatch: "Psychology & Habits",
    excerptText: "We all have a rational decision-maker in our brain, but procrastinators also share the wheel with an instant-gratification monkey. Only when the deadline approaches does the panic monster wake up and steer everyone back toward the work that truly matters."
  },
  {
    id: "ted_sleep",
    title: "Sleep Is Your Superpower",
    author: "Matt Walker",
    description: "Accessible science presentation explaining how sleep strengthens memory and focus.",
    url: "https://www.ted.com/talks/matt_walker_sleep_is_your_superpower",
    externalUrl: "https://www.ted.com/talks/matt_walker_sleep_is_your_superpower",
    embedUrl: "https://embed.ted.com/talks/matt_walker_sleep_is_your_superpower",
    sourceLabel: "TED Talk",
    sourceType: "ted",
    durationMinutes: 19,
    cefrLevel: "B2",
    topicMatch: "Health & Neuroscience",
    excerptText: "A full night of sleep does far more than restore physical energy. Before you study, sleep prepares the brain to absorb new information; after you study, it saves and connects those memories so you can recall them accurately the next day."
  },
  {
    id: "teded_bilingual",
    title: "The Benefits of a Bilingual Brain",
    author: "Mia Nacamulli \xB7 TED-Ed",
    description: "Animated TED-Ed lesson explaining how learning multiple languages shapes the brain.",
    url: "https://www.youtube.com/watch?v=MMmOLN5zBLY",
    externalUrl: "https://www.youtube.com/watch?v=MMmOLN5zBLY",
    embedUrl: "https://www.youtube-nocookie.com/embed/MMmOLN5zBLY?rel=0&modestbranding=1",
    sourceLabel: "TED-Ed",
    sourceType: "youtube",
    durationMinutes: 5,
    cefrLevel: "B1",
    topicMatch: "Language Learning & Science",
    excerptText: "Knowing two or more languages gives the brain a constant workout. As bilingual speakers switch between vocabulary and grammar systems, they strengthen attention, problem-solving flexibility, and long-term cognitive resilience across every stage of life."
  },
  {
    id: "teded_ocean_currents",
    title: "How Do Ocean Currents Work?",
    author: "Jennifer Verduin \xB7 TED-Ed",
    description: "Crisp scientific explanation of wind, temperature, and salinity moving Earth\u2019s oceans.",
    url: "https://www.youtube.com/watch?v=p4pWafuvdrY",
    externalUrl: "https://www.youtube.com/watch?v=p4pWafuvdrY",
    embedUrl: "https://www.youtube-nocookie.com/embed/p4pWafuvdrY?rel=0&modestbranding=1",
    sourceLabel: "TED-Ed",
    sourceType: "youtube",
    durationMinutes: 5,
    cefrLevel: "B2",
    topicMatch: "Ocean Exploration",
    excerptText: "Massive rivers of water circulate continuously across the globe, driven by surface winds, Earth\u2019s rotation, and differences in temperature and saltiness. These ocean currents regulate coastal climates and carry nutrients vital to marine ecosystems."
  },
  {
    id: "ted_listen_better",
    title: "5 Ways to Listen Better",
    author: "Julian Treasure",
    description: "Practical communication talk exploring conscious listening habits and soundscapes.",
    url: "https://www.ted.com/talks/julian_treasure_5_ways_to_listen_better",
    externalUrl: "https://www.ted.com/talks/julian_treasure_5_ways_to_listen_better",
    embedUrl: "https://embed.ted.com/talks/julian_treasure_5_ways_to_listen_better",
    sourceLabel: "TED Talk",
    sourceType: "ted",
    durationMinutes: 8,
    cefrLevel: "C1",
    topicMatch: "Communication & Listening",
    excerptText: "Although we spend roughly sixty percent of our communication time listening, we retain only a fraction of what we hear. Practicing short periods of silence, savoring everyday sounds, and summarizing with care helps restore attentive listening."
  },
  {
    id: "ted_speak_listen",
    title: "How to Speak So That People Want to Listen",
    author: "Julian Treasure",
    description: "Clear breakdown of vocal variety, register, pacing, and honest communication.",
    url: "https://www.ted.com/talks/julian_treasure_how_to_speak_so_that_people_want_to_listen",
    externalUrl: "https://www.ted.com/talks/julian_treasure_how_to_speak_so_that_people_want_to_listen",
    embedUrl: "https://embed.ted.com/talks/julian_treasure_how_to_speak_so_that_people_want_to_listen",
    sourceLabel: "TED Talk",
    sourceType: "ted",
    durationMinutes: 10,
    cefrLevel: "C1",
    topicMatch: "Public Speaking & Prosody",
    excerptText: "Effective speakers combine honest intention with thoughtful vocal tools: register, timbre, prosody, pace, silence, and pitch. Even small adjustments in rhythm and clarity help listeners stay engaged and understand complex ideas effortlessly."
  },
  {
    id: "teded_stress",
    title: "How Stress Affects Your Brain",
    author: "Madhumita Murgia \xB7 TED-Ed",
    description: "Concise academic explainer on chronic stress, cortisol, and neuroplasticity.",
    url: "https://www.youtube.com/watch?v=WuyPuH9ojCE",
    externalUrl: "https://www.youtube.com/watch?v=WuyPuH9ojCE",
    embedUrl: "https://www.youtube-nocookie.com/embed/WuyPuH9ojCE?rel=0&modestbranding=1",
    sourceLabel: "TED-Ed",
    sourceType: "youtube",
    durationMinutes: 4,
    cefrLevel: "C1",
    topicMatch: "Health & Academic Skills",
    excerptText: "Short bursts of stress can sharpen focus right before an exam or race, but chronic stress gradually reshapes neural pathways in the brain. Fortunately, regular exercise, mindful breathing, and rest help restore healthy balance and learning capacity."
  }
];
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}
function readStudioState() {
  try {
    ensureDataDir();
    if (!fs.existsSync(STATE_FILE)) return {};
    const raw = fs.readFileSync(STATE_FILE, "utf-8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}
function writeStudioState(payload) {
  ensureDataDir();
  fs.writeFileSync(STATE_FILE, JSON.stringify(payload, null, 2), "utf-8");
}
function clampPage(raw) {
  const n = Math.floor(Number(raw) || 1);
  return Math.max(1, Math.min(MAX_CATALOG_PAGES, n));
}
function stripHtml(input) {
  return input.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
function extractArchiveAudioUrl(book) {
  if (book.url_rss && book.url_rss.startsWith("https://")) return book.url_rss;
  if (book.url_rss && book.url_rss.startsWith("http://")) {
    return book.url_rss.replace(/^http:\/\//i, "https://");
  }
  if (book.url_iarchive && book.url_iarchive.startsWith("http")) {
    return book.url_iarchive.replace(/^http:\/\//i, "https://");
  }
  return "";
}
function getArchiveCoverUrl(rawUrl) {
  if (!rawUrl) return "";
  try {
    const parsed = new URL(rawUrl);
    if (!["archive.org", "www.archive.org"].includes(parsed.hostname.toLowerCase())) return "";
    const match = parsed.pathname.match(/^\/details\/([^/]+)/);
    return match?.[1] ? `https://archive.org/services/img/${encodeURIComponent(decodeURIComponent(match[1]))}` : "";
  } catch {
    return "";
  }
}
async function fetchWithTimeout(url, options = {}, timeoutMs = 7500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}
async function fetchJsonWithTimeout(url, timeoutMs, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const data = response.ok ? await response.json() : null;
    return { response, data };
  } finally {
    clearTimeout(timer);
  }
}
function getPlainTextUrl(formats) {
  if (!formats) return "";
  return (formats["text/plain; charset=utf-8"] || formats["text/plain; charset=us-ascii"] || formats["text/plain"] || Object.entries(formats).find(([key]) => key.startsWith("text/plain"))?.[1] || "").replace(/^http:\/\//i, "https://");
}
async function findGutenbergMatch(title) {
  try {
    const url = `https://gutendex.com/books/?search=${encodeURIComponent(title)}`;
    const { response, data } = await fetchJsonWithTimeout(url, 3e3);
    if (!response.ok) return { textUrl: "", illustrationUrl: "" };
    const results = data?.results ?? [];
    const normalizeTitle = (value) => value.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").replace(/^(?:the|a|an)\s+/, "").trim();
    const normalizedTitle = normalizeTitle(title);
    const match = results.find((book) => {
      const candidate = normalizeTitle(book.title ?? "");
      return Boolean(
        candidate && (candidate === normalizedTitle || candidate.startsWith(`${normalizedTitle} `) || normalizedTitle.startsWith(`${candidate} `))
      );
    });
    return {
      textUrl: getPlainTextUrl(match?.formats),
      illustrationUrl: match?.formats?.["image/jpeg"] ?? ""
    };
  } catch {
    return { textUrl: "", illustrationUrl: "" };
  }
}
async function resolveFirstMp3FromRss(rssUrl, timeoutMs = 3500) {
  if (!rssUrl.includes("librivox.org/rss/")) return "";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const safeUrl = rssUrl.replace(/^http:\/\//i, "https://");
    const resp = await fetch(safeUrl, { signal: controller.signal });
    if (!resp.ok) return "";
    const xml = await resp.text();
    const match = xml.match(/<enclosure[^>]+url="([^"]+\.mp3)"/i);
    return match?.[1] ? match[1].replace(/^http:\/\//i, "https://") : "";
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}
function getArchiveCache(key) {
  const cached = archiveSearchCache.get(key);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    archiveSearchCache.delete(key);
    return null;
  }
  return cached.value;
}
function setArchiveCache(key, value) {
  for (const [cacheKey, entry] of archiveSearchCache) {
    if (entry.expiresAt <= Date.now()) archiveSearchCache.delete(cacheKey);
  }
  if (archiveSearchCache.size >= 100) {
    const oldestKey = archiveSearchCache.keys().next().value;
    if (oldestKey) archiveSearchCache.delete(oldestKey);
  }
  archiveSearchCache.set(key, { expiresAt: Date.now() + ARCHIVE_CACHE_TTL_MS, value });
}
function cleanGutenbergExcerpt(rawText, mode = "intensive") {
  const excerpt = mode === "extensive" ? extractNarrativeExcerpt(rawText, 500, 600) : extractNarrativeExcerpt(rawText, 150, 180);
  const words = countPassageWords(excerpt);
  const minimumWords = mode === "extensive" ? 150 : 80;
  return excerpt.length >= 80 && words >= minimumWords && findUncleanSourceIssues(excerpt).length === 0 ? excerpt : "";
}
function isAllowedGutenbergHost(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    return parsed.hostname === "www.gutenberg.org" || parsed.hostname === "gutenberg.org";
  } catch {
    return false;
  }
}
function getAlternateGutenbergTextUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const ebookId = parsed.pathname.match(/^\/ebooks\/(\d+)\/?$/)?.[1];
    return ebookId ? `https://www.gutenberg.org/cache/epub/${ebookId}/pg${ebookId}.txt` : "";
  } catch {
    return "";
  }
}
function parseServerVideoUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
      let videoId = "";
      if (host === "youtu.be") {
        videoId = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
      } else if (parsed.pathname.startsWith("/embed/") || parsed.pathname.startsWith("/shorts/")) {
        videoId = parsed.pathname.split("/")[2] ?? "";
      } else {
        videoId = parsed.searchParams.get("v") ?? "";
      }
      if (!videoId || !/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) return null;
      const canonical = `https://www.youtube.com/watch?v=${videoId}`;
      return {
        provider: "youtube",
        canonicalUrl: canonical,
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1`,
        externalUrl: canonical
      };
    }
    if (host === "ted.com" || host === "embed.ted.com") {
      const talkMatch = parsed.pathname.replace(/\/+$/, "").match(/^\/talks\/([^/?#]+)/);
      if (!talkMatch) return null;
      const slug = talkMatch[1];
      const canonical = `https://www.ted.com/talks/${slug}`;
      return {
        provider: "ted",
        canonicalUrl: canonical,
        embedUrl: `https://embed.ted.com/talks/${slug}`,
        externalUrl: canonical
      };
    }
    return null;
  } catch {
    return null;
  }
}
var GEMINI_CACHE_TTL_MS = 15 * 60 * 1e3;
var GEMINI_CACHE_MAX_ENTRIES = 200;
var geminiRouteCache = /* @__PURE__ */ new Map();
function hashCachePart(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}
function buildGeminiCacheKey(route, passageId, targetCEFR, mode, steering = "") {
  const base = `${route}:${passageId.trim().toLowerCase()}:${targetCEFR.toUpperCase()}:${mode.toLowerCase()}`;
  const trimmedSteering = steering.trim();
  return trimmedSteering ? `${base}:${hashCachePart(trimmedSteering)}` : base;
}
function getCachedGeminiResponse(key) {
  const entry = geminiRouteCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    geminiRouteCache.delete(key);
    return null;
  }
  return entry.payload;
}
function setCachedGeminiResponse(key, payload) {
  if (geminiRouteCache.size >= GEMINI_CACHE_MAX_ENTRIES) {
    const oldestKey = geminiRouteCache.keys().next().value;
    if (oldestKey) geminiRouteCache.delete(oldestKey);
  }
  geminiRouteCache.set(key, {
    expiresAt: Date.now() + GEMINI_CACHE_TTL_MS,
    payload
  });
}
function isRateLimitError(status, message) {
  return status === 429 || /RESOURCE_EXHAUSTED|rate[\s_-]*limit|too many requests|quota/i.test(message);
}
async function callGeminiJson(prompt, systemInstruction, maxOutputTokens) {
  if (!hasGeminiApiKey()) {
    return {
      ok: false,
      status: 503,
      error: "Gemini API key is not configured on the server."
    };
  }
  try {
    const interaction = await ai.interactions.create({
      model: TEXT_MODEL,
      input: prompt,
      ...maxOutputTokens ? { max_output_tokens: maxOutputTokens } : {},
      ...systemInstruction ? { system_instruction: systemInstruction } : {},
      response_format: {
        type: "text",
        mime_type: "application/json"
      },
      store: false
    });
    const rawText = interaction.output_text ?? "";
    const cleaned = rawText.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
    if (!cleaned) {
      return {
        ok: false,
        status: 502,
        error: "Gemini returned an empty response."
      };
    }
    return { ok: true, data: JSON.parse(cleaned) };
  } catch (err) {
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 600 ? err.status : 502;
    const message = err instanceof Error && err.message ? err.message : "Gemini API request failed.";
    if (isRateLimitError(status, message)) {
      return { ok: false, status: 429, reason: "rate_limited", error: message };
    }
    return { ok: false, status, error: message };
  }
}
function pcmBase64ToWavBase64(pcmBase64, sampleRate = 24e3) {
  const pcmBuffer = Buffer.from(pcmBase64, "base64");
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * bitsPerSample / 8;
  const blockAlign = numChannels * bitsPerSample / 8;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBuffer]).toString("base64");
}
async function startServer() {
  const app = express();
  app.use(express.json({ limit: "6mb" }));
  app.use("/api", (_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (_req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.get("/api/cover", async (req, res) => {
    const rawUrl = String(req.query.url ?? "").trim();
    let coverUrl;
    try {
      coverUrl = new URL(rawUrl);
    } catch {
      res.status(400).end();
      return;
    }
    const allowedHosts = /* @__PURE__ */ new Set([
      "archive.org",
      "www.archive.org",
      "gutenberg.org",
      "www.gutenberg.org",
      "i.ytimg.com"
    ]);
    if (coverUrl.protocol !== "https:" || Boolean(coverUrl.port) || coverUrl.username || coverUrl.password || !allowedHosts.has(coverUrl.hostname.toLowerCase())) {
      res.status(400).end();
      return;
    }
    const cached = coverImageCache.get(coverUrl.href);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader("Content-Type", cached.contentType);
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(cached.body);
      return;
    }
    if (cached) coverImageCache.delete(coverUrl.href);
    try {
      const upstream = await fetchWithTimeout(
        coverUrl.href,
        { headers: { "User-Agent": "TESOL-Listening-Studio/1.0" }, redirect: "manual" },
        5e3
      );
      const contentType = upstream.headers.get("content-type")?.split(";")[0].trim() ?? "";
      if (!upstream.ok || !/^image\/(?:jpeg|png|webp|gif)$/i.test(contentType)) {
        res.status(502).end();
        return;
      }
      const declaredLength = Number(upstream.headers.get("content-length") ?? 0);
      if (declaredLength > MAX_COVER_BYTES || !upstream.body) {
        res.status(413).end();
        return;
      }
      const reader = upstream.body.getReader();
      const chunks = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_COVER_BYTES) {
          await reader.cancel();
          res.status(413).end();
          return;
        }
        chunks.push(Buffer.from(value));
      }
      const body = Buffer.concat(chunks, totalBytes);
      if (coverImageCache.size >= 128) {
        const oldestKey = coverImageCache.keys().next().value;
        if (oldestKey) coverImageCache.delete(oldestKey);
      }
      coverImageCache.set(coverUrl.href, {
        expiresAt: Date.now() + COVER_CACHE_TTL_MS,
        contentType,
        body
      });
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(body);
    } catch {
      res.status(502).end();
    }
  });
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: hasGeminiApiKey(),
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  app.get("/api/studio-state", (_req, res) => {
    res.json(readStudioState());
  });
  app.post("/api/studio-state", (req, res) => {
    try {
      const incoming = req.body ?? {};
      const current = readStudioState();
      const merged = { ...current, ...incoming, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
      writeStudioState(merged);
      res.json({ ok: true, state: merged });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "Failed to save studio state"
      });
    }
  });
  app.get("/api/librivox/search", async (req, res) => {
    const topic = String(req.query.topic ?? "").trim() || "adventure";
    const page = clampPage(req.query.page);
    const offset = (page - 1) * ARCHIVE_PAGE_SIZE;
    const cacheKey = `librivox:${topic.toLowerCase()}:${page}`;
    const cached = getArchiveCache(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }
    const firstWord = encodeURIComponent(topic.split(/\s+/)[0] || "adventure");
    const titleUrl = `https://librivox.org/api/feed/audiobooks?title=^${firstWord}&format=json&limit=${ARCHIVE_PAGE_SIZE}&offset=${offset}`;
    const broadUrl = `https://librivox.org/api/feed/audiobooks?format=json&limit=${ARCHIVE_PAGE_SIZE}&offset=${offset}`;
    try {
      const readBooks = async (url, timeoutMs) => {
        const { response, data } = await fetchJsonWithTimeout(url, timeoutMs);
        if (!response.ok) throw new Error(`LibriVox returned HTTP ${response.status}`);
        const books2 = data?.books;
        return Array.isArray(books2) ? books2 : [];
      };
      let books;
      try {
        books = await readBooks(titleUrl, 4500);
      } catch {
        books = [];
      }
      if (books.length === 0) books = await readBooks(broadUrl, 1800);
      const unique = /* @__PURE__ */ new Map();
      for (const b of books) {
        const key = String(b.id ?? b.title ?? "");
        if (key && !unique.has(key) && b.title) {
          unique.set(key, b);
        }
      }
      const topBooks = Array.from(unique.values()).slice(0, ARCHIVE_PAGE_SIZE);
      const items = await Promise.all(
        topBooks.map(async (book) => {
          const author = (book.authors ?? []).map((a) => `${a.first_name ?? ""} ${a.last_name ?? ""}`.trim()).filter(Boolean).join(", ") || "LibriVox Narrator";
          const [mp3, gutenbergMatch] = await Promise.all([
            book.url_rss ? resolveFirstMp3FromRss(book.url_rss, 1200) : Promise.resolve(""),
            findGutenbergMatch(book.title ?? "")
          ]);
          const secs = Number(book.totaltimesecs ?? 0);
          const bookTitle = book.title ?? "Public Domain Audiobook";
          const verifiedExcerpt = getVerifiedClassicExcerpt({ title: bookTitle });
          return {
            id: `lv_${book.id ?? Math.random().toString(36).slice(2, 8)}`,
            title: bookTitle,
            author,
            description: truncateAtSentenceBoundary(stripHtml(book.description ?? ""), 420),
            excerptText: verifiedExcerpt,
            audioUrl: mp3 || extractArchiveAudioUrl(book),
            textUrl: gutenbergMatch.textUrl,
            illustrationUrl: getArchiveCoverUrl(book.url_iarchive) || gutenbergMatch.illustrationUrl,
            totalSeconds: Number.isFinite(secs) && secs > 0 ? secs : 900,
            sourceLabel: "LibriVox Public Domain",
            sourceType: "librivox",
            fromLiveApi: true
          };
        })
      );
      const readableItems = items.filter((item) => Boolean(item.excerptText || item.textUrl));
      const payload = {
        books: readableItems,
        totalAvailable: 75e3,
        source: readableItems.length > 0 ? "librivox_live" : "empty",
        page,
        totalPages: MAX_CATALOG_PAGES,
        hasNext: items.length === ARCHIVE_PAGE_SIZE && page < MAX_CATALOG_PAGES
      };
      setArchiveCache(cacheKey, payload);
      res.json(payload);
    } catch (error) {
      res.status(502).json({
        error: {
          code: "LIBRIVOX_UNAVAILABLE",
          message: error instanceof Error ? error.message : "LibriVox search is unavailable."
        },
        books: [],
        source: "unreachable",
        page,
        totalPages: MAX_CATALOG_PAGES,
        hasNext: false
      });
    }
  });
  app.get("/api/gutenberg/search", async (req, res) => {
    const topic = String(req.query.topic ?? "").trim();
    const page = clampPage(req.query.page);
    const cacheKey = `gutenberg:${topic.toLowerCase()}:${page}`;
    const cached = getArchiveCache(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }
    const params = new URLSearchParams({
      languages: "en",
      page: String(page)
    });
    if (topic) params.set("search", topic);
    const url = `https://gutendex.com/books/?${params.toString()}`;
    try {
      let responseData = null;
      let lastStatus = 0;
      const searchCandidates = [
        url,
        `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`
      ];
      for (const candidate of searchCandidates) {
        try {
          const { response, data: data2 } = await fetchJsonWithTimeout(candidate, 6500);
          lastStatus = response.status;
          if (response.ok && data2 && typeof data2 === "object" && Array.isArray(data2.results)) {
            responseData = data2;
            break;
          }
        } catch {
        }
      }
      if (!responseData) {
        res.status(502).json({
          error: {
            code: "GUTENBERG_UNAVAILABLE",
            message: lastStatus ? `Gutendex returned HTTP ${lastStatus}.` : "Gutendex search timed out."
          },
          books: [],
          source: "unreachable",
          page,
          totalPages: MAX_CATALOG_PAGES,
          hasNext: false
        });
        return;
      }
      const data = responseData;
      const raw = Array.isArray(data.results) ? data.results.slice(0, ARCHIVE_PAGE_SIZE) : [];
      const items = raw.map((book) => {
        const rawAuthor = book.authors?.[0]?.name ?? "Public Domain Author";
        const formattedAuthor = rawAuthor.includes(",") ? rawAuthor.split(",").map((s) => s.trim()).reverse().join(" ") : rawAuthor;
        const plainTextUrl = book.formats?.["text/plain; charset=utf-8"] || book.formats?.["text/plain; charset=us-ascii"] || book.formats?.["text/plain"] || "";
        const safeTextUrl = plainTextUrl.replace(/^http:\/\//i, "https://");
        const subjectSummary = (book.subjects ?? []).slice(0, 3).join(" \xB7 ");
        const verifiedExcerpt = getVerifiedClassicExcerpt({ title: book.title });
        return {
          id: `pg_${book.id}`,
          title: book.title,
          author: formattedAuthor,
          description: truncateAtSentenceBoundary(book.summaries?.[0] ?? "", 260) || (subjectSummary ? `Project Gutenberg classic covering: ${subjectSummary}.` : "Public-domain English text from Project Gutenberg ready for read-aloud and close reading."),
          excerptText: verifiedExcerpt,
          audioUrl: "",
          textUrl: safeTextUrl,
          illustrationUrl: book.formats?.["image/jpeg"] || "",
          totalSeconds: 900,
          sourceLabel: "Project Gutenberg",
          sourceType: "gutenberg",
          fromLiveApi: true
        };
      });
      const readableItems = items.filter((item) => Boolean(item.excerptText || item.textUrl));
      const countPages = typeof data.count === "number" && data.count > 0 ? Math.min(MAX_CATALOG_PAGES, Math.max(1, Math.ceil(data.count / 32))) : MAX_CATALOG_PAGES;
      const payload = {
        books: readableItems,
        totalAvailable: typeof data.count === "number" ? data.count : 75e3,
        source: readableItems.length > 0 ? "gutenberg_live" : "empty",
        page,
        totalPages: countPages,
        hasNext: Boolean(data.next) && page < MAX_CATALOG_PAGES
      };
      setArchiveCache(cacheKey, payload);
      res.json(payload);
    } catch (error) {
      res.status(502).json({
        error: {
          code: "GUTENBERG_UNAVAILABLE",
          message: error instanceof Error && error.name === "AbortError" ? "Gutendex search timed out." : "Gutendex search is unavailable."
        },
        books: [],
        source: "unreachable",
        page,
        totalPages: MAX_CATALOG_PAGES,
        hasNext: false
      });
    }
  });
  app.post("/api/gutenberg/excerpt", async (req, res) => {
    const textUrl = String(req.body?.textUrl ?? "").trim();
    const title = String(req.body?.title ?? "").trim();
    const mode = String(req.body?.mode ?? "").toLowerCase() === "extensive" ? "extensive" : "intensive";
    const chunkBytes = mode === "extensive" ? 64e3 : 32e3;
    if (!textUrl || !isAllowedGutenbergHost(textUrl)) {
      res.status(400).json({ error: "Only Project Gutenberg URLs are supported.", excerpt: null });
      return;
    }
    const verifiedClassicExcerpt = mode === "intensive" && title ? getVerifiedClassicExcerpt({ title }) : "";
    if (verifiedClassicExcerpt) {
      res.json({
        excerpt: verifiedClassicExcerpt,
        traceNote: "The verified narrative opening was used for this known classic."
      });
      return;
    }
    const extensiveFallback = mode === "extensive" && title ? getExtensivePublicDomainExcerpt({ title }) : "";
    try {
      const sourceUrl = textUrl.replace(/^http:\/\//i, "https://");
      const alternateUrl = getAlternateGutenbergTextUrl(sourceUrl);
      const idMatch = sourceUrl.match(/(?:epub|files)\/(\d+)\//i) || sourceUrl.match(/pg(\d+)\.txt/i);
      const mirrorUrls = idMatch ? [
        `https://www.gutenberg.org/cache/epub/${idMatch[1]}/pg${idMatch[1]}.txt`,
        `https://www.gutenberg.org/files/${idMatch[1]}/${idMatch[1]}-0.txt`
      ].filter((u) => u !== sourceUrl && u !== alternateUrl) : [];
      const proxyCandidates = [
        `https://api.allorigins.win/raw?url=${encodeURIComponent(sourceUrl)}`,
        `https://corsproxy.io/?${encodeURIComponent(sourceUrl)}`
      ];
      const attempts = [
        { url: sourceUrl, start: 0 },
        { url: sourceUrl, start: chunkBytes },
        { url: sourceUrl, start: chunkBytes * 2 },
        ...alternateUrl ? [{ url: alternateUrl, start: 0 }] : [],
        ...mirrorUrls.map((u) => ({ url: u, start: 0 })),
        ...proxyCandidates.map((u) => ({ url: u, start: 0 }))
      ];
      let traceNote = "The opening archive slice was not clean; a later text slice or alternate Gutenberg mirror/proxy was checked.";
      for (let index = 0; index < attempts.length; index += 1) {
        const attempt = attempts[index];
        const end = attempt.start + chunkBytes - 1;
        try {
          const resp = await fetchWithTimeout(
            attempt.url,
            {
              headers: {
                Range: `bytes=${attempt.start}-${end}`,
                "User-Agent": "TESOL-Listening-Studio/1.0"
              }
            },
            5e3
          );
          if (!resp.ok) continue;
          const rawText = await resp.text();
          const chunkStart = resp.status === 200 ? attempt.start : 0;
          const excerpt = cleanGutenbergExcerpt(
            rawText.slice(chunkStart, chunkStart + chunkBytes),
            mode
          );
          if (!excerpt) continue;
          res.json({
            excerpt,
            ...index > 0 ? { traceNote } : {}
          });
          return;
        } catch {
          traceNote = "The opening archive slice timed out or was blocked; alternate Gutenberg slices were checked.";
        }
      }
      traceNote = "Live Gutenberg text remained unavailable or unclean after alternate slices were checked.";
      if (extensiveFallback) {
        res.json({
          excerpt: extensiveFallback,
          traceNote: "Live Gutenberg text was unavailable or too short; an extensive public-domain passage was used."
        });
        return;
      }
      res.status(422).json({
        error: { code: "GUTENBERG_EXCERPT_UNAVAILABLE", message: "No clean readable excerpt was found." },
        excerpt: null,
        traceNote
      });
    } catch {
      if (extensiveFallback) {
        res.json({
          excerpt: extensiveFallback,
          traceNote: "Live Gutenberg text could not be fetched; an extensive public-domain passage was used."
        });
        return;
      }
      res.status(502).json({
        error: { code: "GUTENBERG_EXCERPT_UNAVAILABLE", message: "Timed out contacting Project Gutenberg." },
        excerpt: null,
        traceNote: "Live Gutenberg text could not be fetched after alternate slices were attempted."
      });
    }
  });
  app.get("/api/archive/catalog", async (req, res) => {
    const page = clampPage(req.query.page);
    const query = String(req.query.q ?? req.query.topic ?? "").trim();
    const limitPerSource = 6;
    const offset = (page - 1) * limitPerSource;
    const gutenUrl = query ? `https://gutendex.com/books?languages=en&search=${encodeURIComponent(query)}&page=${page}` : `https://gutendex.com/books?languages=en&page=${page}`;
    const libriUrl = query ? `https://librivox.org/api/feed/audiobooks?format=json&extended=1&title=${encodeURIComponent(
      "^" + query
    )}&offset=${offset}&limit=4` : `https://librivox.org/api/feed/audiobooks?format=json&extended=1&offset=${offset}&limit=4`;
    const fetchJsonSafe = async (url) => {
      try {
        const r = await fetchWithTimeout(
          url,
          { headers: { "User-Agent": "TESOL-Listening-Studio/1.0" } },
          7500
        );
        if (!r.ok) return null;
        return await r.json();
      } catch {
        return null;
      }
    };
    const [gutenData, libriData] = await Promise.all([
      fetchJsonSafe(gutenUrl),
      fetchJsonSafe(libriUrl)
    ]);
    const gutenberg = Array.isArray(gutenData?.results) ? gutenData.results.slice(0, limitPerSource).map((book) => {
      const entry = book;
      return {
        ...entry,
        textUrl: getPlainTextUrl(entry.formats),
        illustrationUrl: entry.formats?.["image/jpeg"] || ""
      };
    }) : [];
    const librivox = await Promise.all(
      (Array.isArray(libriData?.books) ? libriData.books.slice(0, 4) : []).map(async (book) => {
        const entry = book;
        const gutenbergMatch = await findGutenbergMatch(entry.title ?? "");
        return {
          ...entry,
          textUrl: gutenbergMatch.textUrl,
          illustrationUrl: getArchiveCoverUrl(entry.url_iarchive) || gutenbergMatch.illustrationUrl
        };
      })
    );
    res.json({
      page,
      totalPages: MAX_CATALOG_PAGES,
      totalGutenberg: typeof gutenData?.count === "number" ? gutenData.count : 75e3,
      hasNextPage: Boolean(gutenData?.next) || librivox.length > 0,
      gutenberg,
      librivox
    });
  });
  app.post("/api/archive/passage-text", async (req, res) => {
    const textUrl = String(req.body?.textUrl ?? "").trim();
    const title = String(req.body?.title ?? "").trim();
    if (!textUrl || !/^https?:\/\//i.test(textUrl)) {
      res.status(400).json({ excerpt: null });
      return;
    }
    const verifiedClassicExcerpt = title ? getVerifiedClassicExcerpt({ title }) : "";
    if (verifiedClassicExcerpt) {
      res.json({ excerpt: verifiedClassicExcerpt });
      return;
    }
    try {
      const r = await fetchWithTimeout(
        textUrl,
        { headers: { "User-Agent": "TESOL-Listening-Studio/1.0" } },
        7e3
      );
      if (!r.ok) {
        res.json({ excerpt: null });
        return;
      }
      const raw = await r.text();
      const excerpt = cleanGutenbergExcerpt(raw.slice(0, 32e3));
      res.json({ excerpt: excerpt || null });
    } catch {
      res.json({ excerpt: null });
    }
  });
  app.get("/api/ted/search", (req, res) => {
    const topic = String(req.query.topic ?? "").trim().toLowerCase();
    const cefr = String(req.query.cefr ?? "").trim().toUpperCase();
    const page = clampPage(req.query.page);
    const matches = TED_CATALOG.filter((talk) => {
      if (cefr && cefr !== "ALL" && talk.cefrLevel !== cefr) {
        if (!topic) return false;
      }
      if (!topic) return true;
      const hay = `${talk.title} ${talk.author} ${talk.topicMatch} ${talk.description}`.toLowerCase();
      return hay.includes(topic);
    });
    const talks = page === 1 ? matches : [];
    res.json({
      talks,
      source: "ted_catalog",
      page,
      totalPages: Math.max(1, Math.min(MAX_CATALOG_PAGES, Math.ceil(matches.length / 8)))
    });
  });
  app.post("/api/ted/oembed", async (req, res) => {
    const url = String(req.body?.url ?? "").trim();
    if (!url) {
      res.status(400).json({ error: "A valid TED or YouTube URL is required." });
      return;
    }
    const parsed = parseServerVideoUrl(url);
    if (!parsed) {
      res.status(400).json({ error: "Only valid TED (ted.com/talks/...) or YouTube URLs are supported." });
      return;
    }
    const oembedEndpoint = parsed.provider === "youtube" ? `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.canonicalUrl)}&format=json` : `https://www.ted.com/services/v1/oembed.json?url=${encodeURIComponent(parsed.canonicalUrl)}`;
    try {
      const resp = await fetchWithTimeout(oembedEndpoint, {}, 5e3);
      if (!resp.ok) {
        res.json({
          provider: parsed.provider,
          embedUrl: parsed.embedUrl,
          externalUrl: parsed.externalUrl
        });
        return;
      }
      const data = await resp.json();
      res.json({
        title: data.title,
        author: data.author_name,
        thumbnailUrl: data.thumbnail_url,
        provider: parsed.provider,
        embedUrl: parsed.embedUrl,
        externalUrl: parsed.externalUrl
      });
    } catch {
      res.json({
        provider: parsed.provider,
        embedUrl: parsed.embedUrl,
        externalUrl: parsed.externalUrl
      });
    }
  });
  app.post("/api/gemini/suggest-materials", async (req, res) => {
    const { cefrLevel = "B1", topic = "General", mode = "intensive", candidates = [] } = req.body ?? {};
    const durationGuide = mode === "intensive" ? "short focused excerpts (2 to 4 minutes)" : "full chapters or longer narrative arcs (12 to 25 minutes)";
    const prompt = `You are a senior TESOL curriculum specialist designing ${mode} listening materials for CEFR ${cefrLevel} learners on the topic "${topic}".
Target length: ${durationGuide}.
Candidate metadata: ${JSON.stringify(Array.isArray(candidates) ? candidates.slice(0, 8) : [])}

Return ONLY valid JSON with 3 distinct CEFR-${cefrLevel}-appropriate options (each with a 70-110 word excerptText):
{
  "options": [
    {
      "title": "string",
      "author": "string",
      "cefrLevel": "${cefrLevel}",
      "mode": "${mode}",
      "durationMinutes": 3,
      "audioUrl": "",
      "sourceLabel": "LibriVox Public Domain",
      "description": "string",
      "excerptText": "string",
      "topicMatch": "${topic}"
    }
  ]
}`;
    const result = await callGeminiJson(
      prompt,
      void 0,
      1200
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, options: [] });
      return;
    }
    const options = (result.data?.options ?? []).slice(0, 3).map((opt, idx) => {
      const label = String(opt.sourceLabel ?? "");
      const sourceType = label.toLowerCase().includes("gutenberg") ? "gutenberg" : "librivox";
      return {
        ...opt,
        sourceType,
        id: `opt_${Date.now()}_${idx}`
      };
    });
    res.json({ options });
  });
  const handleAdaptText = async (req, res) => {
    const body = req.body ?? {};
    const sourceText = truncateAtSentenceBoundary(
      sanitizeSourceText(String(body.text ?? body.excerptText ?? "")),
      6e3
    );
    if (!sourceText) {
      res.status(400).json({ error: "Passage text is required.", adaptedText: null });
      return;
    }
    const title = String(body.title ?? "").slice(0, 200);
    const author = String(body.author ?? "").slice(0, 200);
    const requestedCefrLevel = String(body.cefrLevel ?? "B1").toUpperCase();
    const cefrLevel = ["A1", "A2", "B1", "B2", "C1", "C2"].find(
      (level) => level === requestedCefrLevel
    ) ?? "B1";
    const mode = String(body.mode ?? "intensive").toLowerCase() === "extensive" ? "extensive" : "intensive";
    const bypassCache = Boolean(body.bypassCache);
    const passageId = String(
      body.passageId ?? body.id ?? title ?? hashCachePart(sourceText)
    ).slice(0, 200);
    const cacheKey = buildGeminiCacheKey("adapt-passage", passageId, cefrLevel, mode, sourceText);
    if (!bypassCache) {
      const cached = getCachedGeminiResponse(cacheKey);
      if (cached) {
        res.json({ ...cached, cached: true });
        return;
      }
    }
    const sourceWordCount = sourceText.split(/\s+/).filter(Boolean).length;
    const minProportional = Math.max(25, Math.round(sourceWordCount * 0.7));
    const maxProportional = Math.max(minProportional + 15, Math.round(sourceWordCount * 1.15));
    const targetWords = mode === "extensive" ? "420 to 650 words across 3 to 5 continuous paragraphs" : sourceWordCount >= 40 && sourceWordCount <= 220 ? `${minProportional} to ${maxProportional} words (roughly 70\u2013100%+ of the ${sourceWordCount}-word source passage)` : "90 to 160 words";
    const levelConstraints = {
      A1: "Rewrite in clean 5\u20139 word Subject-Verb-Object sentences using ONLY the top 500 everyday concrete words. Never split a phrase or sentence at an arbitrary word boundary. Replace academic terms with these everyday phrases: \u201Cutterances\u201D \u2192 \u201Cspoken words\u201D; \u201Cseldom\u201D \u2192 \u201Calmost never\u201D; \u201Cdecode\u201D \u2192 \u201Cunderstand\u201D; \u201Csolely\u201D \u2192 \u201Conly\u201D; \u201Crely heavily on\u201D \u2192 \u201Cuse\u201D; \u201Cdeclarative sentence\u201D \u2192 \u201Csimple statement\u201D; \u201Csignal\u201D \u2192 \u201Cshow\u201D; \u201Cgenuine enthusiasm\u201D \u2192 \u201Creal excitement\u201D; \u201Cironic skepticism\u201D \u2192 \u201Cjoking doubt\u201D; \u201Cnuclear stress\u201D \u2192 \u201Cthe main strong word\u201D; \u201Cboundary tone\u201D \u2192 \u201Cvoice ending\u201D; \u201Cspontaneous conversation\u201D \u2192 \u201Ceveryday talk\u201D; \u201Clexical semantics\u201D \u2192 \u201Cword meanings\u201D; \u201Cprosodic cues\u201D \u2192 \u201Chow a voice goes up and down\u201D; \u201Ctonic prominence\u201D \u2192 \u201Cstressing a key word\u201D; \u201Chedged reluctance\u201D \u2192 \u201Csounding unsure\u201D. Never start multiple sentences with \u201CFirst,\u201D or \u201CThen,\u201D.",
      A2: "Write 9\u201313 word sentences with familiar everyday vocabulary and basic connectors such as \u201Cand,\u201D \u201Cbut,\u201D \u201Cbecause,\u201D and \u201Cwhen.\u201D Unpack technical terms into plain words.",
      B1: "Write clear standard English in 12\u201317 words per sentence. Explain specialized concepts naturally in context.",
      B2: "Use fluent upper-intermediate phrasing with varied clauses while keeping every idea clear.",
      C1: "Preserve or elevate the passage into an authentic academic or educated register, with precise lexical nuance and cohesive syntax.",
      C2: "Preserve or elevate the passage into an authentic academic or educated register, with precise lexical nuance and cohesive syntax."
    };
    const prompt = [
      `Rewrite the ENTIRE listening passage below for CEFR ${cefrLevel} (${mode} listening mode).`,
      title ? `Title: "${title}"${author ? ` by ${author}` : ""}.` : "",
      `CRITICAL RULES:`,
      `1. Preserve EVERY event, detail, and narrative arc from the passage\u2014do NOT summarize or collapse the passage into a short blurb.`,
      `2. Target length: ${targetWords}. Preserve paragraph breaks and all narrative events.`,
      mode === "extensive" ? `2b. Because this is EXTENSIVE listening for global gist and fluency, if the source passage is shorter than 420 words, naturally expand it with cohesive, level-appropriate supporting detail and context into a rich 3\u20135 paragraph continuous text while remaining faithful to the original events and topic.` : `2b. Because this is INTENSIVE listening for focused decoding, keep EVERY key idea at roughly 70\u2013100% of the original passage's length (${sourceWordCount} words) with clear sentence boundaries.`,
      `3. CEFR ${cefrLevel} syntax and vocabulary requirements: ${levelConstraints[cefrLevel]}`,
      `4. Adapt BOTH sentence structure and vocabulary to the requested level; do not merely shorten, summarize, or add transitions.`,
      `5. Return ONLY valid JSON: { "adaptedText": "..." } with paragraph breaks preserved as \\n\\n and no commentary or headings.`,
      ``,
      `Passage:`,
      sourceText
    ].filter(Boolean).join("\n");
    const result = await callGeminiJson(prompt);
    if (!result.ok) {
      if (result.reason === "rate_limited") {
        res.json({
          fallback: true,
          reason: "rate_limited",
          error: result.error,
          adaptedText: null
        });
        return;
      }
      res.status(result.status).json({ error: result.error, adaptedText: null });
      return;
    }
    const payload = { adaptedText: result.data?.adaptedText ?? null };
    if (typeof payload.adaptedText === "string" && payload.adaptedText.trim()) {
      setCachedGeminiResponse(cacheKey, payload);
    }
    res.json({ ...payload, cached: false });
  };
  app.post("/api/gemini/adapt-text", handleAdaptText);
  app.post("/api/gemini/adapt-passage", handleAdaptText);
  app.post("/api/gemini/pre-listening", async (req, res) => {
    const body = req.body ?? {};
    const teacherInstruction = String(body.teacherMessage ?? "").trim().slice(0, 1500);
    if (!teacherInstruction) {
      res.status(400).json({ error: "teacherMessage is required." });
      return;
    }
    const title = String(body.title ?? "").slice(0, 200);
    const excerptText = String(body.excerptText ?? "").slice(0, 4e3);
    const cefrLevel = String(body.cefrLevel ?? "B1").toUpperCase();
    const mode = String(body.mode ?? "intensive");
    const passageId = String(body.passageId ?? body.id ?? title ?? hashCachePart(excerptText)).slice(
      0,
      200
    );
    const cacheKey = buildGeminiCacheKey(
      "pre-listening",
      passageId,
      cefrLevel,
      mode,
      teacherInstruction
    );
    const cached = getCachedGeminiResponse(cacheKey);
    if (cached) {
      res.json({ ...cached, cached: true });
      return;
    }
    const systemInstruction = `You are an expert SLA and L2 listening curriculum co-designer. Tailor the pre-listening scaffold to the teacher instruction and audio passage. NEVER copy or quote the teacher instruction or phrases like "Teacher Focus (...)", "Focus: Replace...", or "follow your teacher's prompt" into student-facing title or prompt text. Keep keyVocabulary strictly to common lexical words (exclude proper nouns and stop words). Keep quickOptions strictly about pre-listening warm-up/scaffolds (never post-listening tasks). Return valid JSON with keys: agentReply, strategy, title, prompt, keyVocabulary (array of {term, definition}), quickOptions (array of 3 short strings).`;
    const payload = JSON.stringify({
      lessonTitle: title,
      cefrLevel,
      mode,
      excerptText,
      currentPreListening: body.currentPreListening ?? null,
      teacherInstruction
    });
    const result = await callGeminiJson(payload, systemInstruction);
    if (!result.ok) {
      if (result.reason === "rate_limited") {
        res.json({
          fallback: true,
          reason: "rate_limited",
          error: result.error
        });
        return;
      }
      res.status(result.status).json({ error: result.error });
      return;
    }
    const sanitizeStudentFacingText = (value, teacherText = "") => {
      if (typeof value !== "string") return "";
      let cleaned = value.replace(/^\s*Teacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gim, "").replace(/\bTeacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gi, "").replace(/^\s*Focus\s*:\s*[^.\n]*[.?!]\s*/gim, "").replace(/\bFocus\s*:\s*Replace\s+the\s+current\b[^.\n]*[.?!]?/gi, "").replace(/\bNote\s+from\s+teacher\s*:.*$/gim, "").replace(/\band\s+follow\s+your\s+teacher['’]s\s+prompt\s*:.*$/gim, "before you listen.").replace(/\bfollow\s+your\s+teacher['’]s\s+prompt\s*:.*$/gim, "").trim();
      const trimmedTeacher = teacherText.trim();
      if (trimmedTeacher.length >= 12 && cleaned.toLowerCase().includes(trimmedTeacher.toLowerCase())) {
        cleaned = cleaned.replace(new RegExp(trimmedTeacher.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "").trim();
      }
      return cleaned.replace(/[ \t]{2,}/g, " ").replace(/^[\s):.,;—–-]+/, "").trim();
    };
    const sanitizedData = {
      ...result.data,
      ...typeof result.data.title === "string" ? { title: sanitizeStudentFacingText(result.data.title, teacherInstruction) } : {},
      ...typeof result.data.prompt === "string" ? { prompt: sanitizeStudentFacingText(result.data.prompt, teacherInstruction) } : {}
    };
    setCachedGeminiResponse(cacheKey, sanitizedData);
    res.json({ ...sanitizedData, cached: false });
  });
  app.post("/api/gemini/post-listening", async (req, res) => {
    const body = req.body ?? {};
    const teacherInstruction = String(body.teacherMessage ?? "").trim().slice(0, 1500);
    if (!teacherInstruction) {
      res.status(400).json({ error: "teacherMessage is required." });
      return;
    }
    const systemInstruction = 'You are an expert L2 listening assessment designer. Create or revise post-listening activities based on the teacher instruction and audio passage. Every activity must require active student text/choice input (never passive checkboxes). NEVER quote or echo the teacher instruction or phrases like "Teacher Focus (...)" or "Focus: Replace..." inside student-facing titles, instructions, or prompts. Return valid JSON with keys: agentReply, activities (array of ActivityBlock), quickOptions (array of 3 strings).';
    const payload = JSON.stringify({
      lessonTitle: String(body.title ?? "").slice(0, 200),
      cefrLevel: String(body.cefrLevel ?? "B1"),
      mode: String(body.mode ?? "intensive"),
      excerptText: String(body.excerptText ?? "").slice(0, 4e3),
      currentActivities: Array.isArray(body.currentActivities) ? body.currentActivities : [],
      teacherInstruction
    });
    const result = await callGeminiJson(payload, systemInstruction);
    if (!result.ok) {
      if (result.reason === "rate_limited") {
        res.json({
          fallback: true,
          reason: "rate_limited",
          error: result.error,
          activities: []
        });
        return;
      }
      res.status(result.status).json({ error: result.error });
      return;
    }
    const sanitizeStudentFacingText = (value, teacherText = "") => {
      if (typeof value !== "string") return "";
      let cleaned = value.replace(/^\s*Teacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gim, "").replace(/\bTeacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gi, "").replace(/^\s*Focus\s*:\s*[^.\n]*[.?!]\s*/gim, "").replace(/\bFocus\s*:\s*Replace\s+the\s+current\b[^.\n]*[.?!]?/gi, "").replace(/\bNote\s+from\s+teacher\s*:.*$/gim, "").trim();
      const trimmedTeacher = teacherText.trim();
      if (trimmedTeacher.length >= 12 && cleaned.toLowerCase().includes(trimmedTeacher.toLowerCase())) {
        cleaned = cleaned.replace(new RegExp(trimmedTeacher.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "").trim();
      }
      return cleaned.replace(/[ \t]{2,}/g, " ").replace(/^[\s):.,;—–-]+/, "").trim();
    };
    const sanitizedActivities = Array.isArray(result.data.activities) ? result.data.activities.map((raw) => {
      if (!raw || typeof raw !== "object") return raw;
      const act = raw;
      return {
        ...act,
        ...typeof act.title === "string" ? { title: sanitizeStudentFacingText(act.title, teacherInstruction) } : {},
        ...typeof act.instructions === "string" ? { instructions: sanitizeStudentFacingText(act.instructions, teacherInstruction) } : {},
        ...typeof act.prompt === "string" ? { prompt: sanitizeStudentFacingText(act.prompt, teacherInstruction) } : {}
      };
    }) : result.data.activities;
    res.json({ ...result.data, activities: sanitizedActivities });
  });
  app.post("/api/gemini/co-design", async (req, res) => {
    const {
      passage,
      passageId: rawPassageId,
      cefrLevel = "B1",
      mode = "intensive",
      topic = "",
      teacherPrompt = "",
      targetStage = "both",
      chatHistory = [],
      selectedActivityTypes = ["comprehension", "cloze", "gist"]
    } = req.body ?? {};
    const normalizedStage = targetStage === "pre" || targetStage === "post" ? targetStage : "both";
    const excerptText = String(passage?.excerptText ?? "").slice(0, 1800);
    const passageId = String(
      rawPassageId ?? passage?.id ?? passage?.title ?? hashCachePart(excerptText)
    ).slice(0, 200);
    const cacheMode = `${mode}:${normalizedStage}`;
    const cacheKey = buildGeminiCacheKey(
      "co-design",
      passageId,
      String(cefrLevel),
      cacheMode,
      String(teacherPrompt ?? "")
    );
    const cached = getCachedGeminiResponse(cacheKey);
    if (cached) {
      res.json({ ...cached, cached: true });
      return;
    }
    const stageChipRule = normalizedStage === "pre" ? "quickOptions MUST contain ONLY 3 short pre-listening warm-up/vocabulary/prediction suggestions (never post-listening tasks like cloze, detail comprehension, gist summary, or inference)." : normalizedStage === "post" ? "quickOptions MUST contain ONLY 3 short post-listening task suggestions (comprehension, cloze, gist, reflection, or inference)." : "quickOptions should contain 3 clickable follow-up co-design suggestions.";
    const prompt = `You are an SLA-grounded TESOL Instructional Co-Design Agent helping a teacher build a listening lesson.
Passage Title: "${passage?.title ?? "Listening Passage"}"
CEFR Level: ${cefrLevel} | Mode: ${mode} | Topic: ${topic} | Target Stage: ${normalizedStage}
Selected Post-Listening Task Types: ${JSON.stringify(selectedActivityTypes)}
Transcript: "${excerptText}"
Teacher's Latest Instruction (internal steering only\u2014DO NOT quote, paraphrase, or paste into student-facing text): "${teacherPrompt}"
Recent Chat History: ${JSON.stringify(Array.isArray(chatHistory) ? chatHistory.slice(-4) : [])}

CRITICAL RULES:
- Never include "Teacher Focus (...)", "Focus: Replace...", or internal teacher commands inside student-facing preListening.prompt, activity.title, activity.instructions, or activity.prompt.
- Keep preListening.keyVocabulary strictly to common content words (exclude proper nouns, character names, and stop words).
- ${stageChipRule}

Generate a warm, concise conversational reply, 3 clickable follow-up co-design suggestions, a pre-listening plan, and post-listening activities matching the selected types (using exact words from the transcript for any cloze items).
Return ONLY valid JSON with this exact shape:
{
  "agentReply": "string",
  "quickOptions": ["string", "string", "string"],
  "preListening": {
    "enabled": true,
    "strategy": "Schema Activation | Keyword Prediction | Vocabulary Preview",
    "title": "string",
    "prompt": "string",
    "keyVocabulary": [{ "term": "string", "definition": "string" }]
  },
  "activities": [
    {
      "id": "act_1",
      "type": "comprehension | cloze | gist | mainIdea | reflection | custom",
      "title": "string",
      "instructions": "string",
      "questions": [{ "id": "q_1", "format": "multiple_choice", "question": "string", "options": ["A","B","C"], "correctAnswer": "A" }],
      "clozeItems": [{ "id": "c_1", "sentenceWithBlank": "string with _____", "answer": "exactWord", "hint": "string" }],
      "prompt": "string"
    }
  ]
}`;
    const result = await callGeminiJson(prompt);
    if (!result.ok) {
      if (result.reason === "rate_limited") {
        res.json({
          fallback: true,
          reason: "rate_limited",
          error: result.error
        });
        return;
      }
      res.status(result.status).json({ error: result.error });
      return;
    }
    const sanitizeStudentFacingText = (value, teacherText2 = "") => {
      if (typeof value !== "string") return "";
      let cleaned = value.replace(/^\s*Teacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gim, "").replace(/\bTeacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gi, "").replace(/^\s*Focus\s*:\s*[^.\n]*[.?!]\s*/gim, "").replace(/\bFocus\s*:\s*Replace\s+the\s+current\b[^.\n]*[.?!]?/gi, "").replace(/\bNote\s+from\s+teacher\s*:.*$/gim, "").replace(/\band\s+follow\s+your\s+teacher['’]s\s+prompt\s*:.*$/gim, "before you listen.").replace(/\bfollow\s+your\s+teacher['’]s\s+prompt\s*:.*$/gim, "").trim();
      const trimmedTeacher = teacherText2.trim();
      if (trimmedTeacher.length >= 12 && cleaned.toLowerCase().includes(trimmedTeacher.toLowerCase())) {
        cleaned = cleaned.replace(new RegExp(trimmedTeacher.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "").trim();
      }
      return cleaned.replace(/[ \t]{2,}/g, " ").replace(/^[\s):.,;—–-]+/, "").trim();
    };
    const teacherText = String(teacherPrompt ?? "");
    const rawPre = result.data.preListening;
    const sanitizedPre = rawPre && typeof rawPre === "object" ? {
      ...rawPre,
      ...typeof rawPre.title === "string" ? { title: sanitizeStudentFacingText(rawPre.title, teacherText) } : {},
      ...typeof rawPre.prompt === "string" ? { prompt: sanitizeStudentFacingText(rawPre.prompt, teacherText) } : {}
    } : rawPre;
    const sanitizedActivities = Array.isArray(result.data.activities) ? result.data.activities.map((raw) => {
      if (!raw || typeof raw !== "object") return raw;
      const act = raw;
      return {
        ...act,
        ...typeof act.title === "string" ? { title: sanitizeStudentFacingText(act.title, teacherText) } : {},
        ...typeof act.instructions === "string" ? { instructions: sanitizeStudentFacingText(act.instructions, teacherText) } : {},
        ...typeof act.prompt === "string" ? { prompt: sanitizeStudentFacingText(act.prompt, teacherText) } : {}
      };
    }) : result.data.activities;
    const sanitizedData = {
      ...result.data,
      preListening: sanitizedPre,
      activities: sanitizedActivities
    };
    setCachedGeminiResponse(cacheKey, sanitizedData);
    res.json({ ...sanitizedData, cached: false });
  });
  app.post("/api/gemini/check-remediation", async (req, res) => {
    const {
      prompt = "",
      expectedAnswer = "",
      scaffoldingHint = "",
      studentAnswer = ""
    } = req.body ?? {};
    const cleanStudent = String(studentAnswer ?? "").trim().slice(0, 600);
    if (!cleanStudent) {
      const hint = "Write a brief listening cue you will use before checking.";
      return res.json({
        passed: false,
        feedback: hint,
        mastered: false,
        misconceptionTag: "inference",
        targetedHint: hint
      });
    }
    const evalPrompt = `You are a supportive TESOL listening coach grading a student's short strategy response for a quick remediation check.
Accept any semantically equivalent, valid answer \u2014 do NOT require exact keyword wording (for example, "surrounding context clues" is equivalent to "context clues" or "listen to the words around it").
Only mark passed=false (and mastered=false) if the response is off-topic, empty, nonsensical, or contradicts the helpful listening strategy.

Question: ${String(prompt).slice(0, 400)}
Expected concept / cue: ${String(expectedAnswer).slice(0, 400)}
Scaffolding hint: ${String(scaffoldingHint).slice(0, 500)}
Student's answer: "${cleanStudent}"

When mastered is false, choose misconceptionTag from: "lexical_gap", "connected_speech", "weak_forms", "inference". When mastered is true, set misconceptionTag to "".

Return ONLY valid JSON:
{
  "passed": true,
  "mastered": true,
  "misconceptionTag": "",
  "targetedHint": "One short encouraging sentence explaining why it works or what to refine.",
  "feedback": "One short encouraging sentence explaining why it works or what to refine."
}`;
    const result = await callGeminiJson(
      evalPrompt,
      "You evaluate short L2 listening strategy answers by meaning, not exact string matching."
    );
    if (!result.ok) {
      if (isRateLimitError(result.status, result.error)) {
        return res.json({ fallback: true, reason: "rate_limited", error: result.error });
      }
      return res.json({ fallback: true, reason: "unavailable", error: result.error });
    }
    const allowedTags = /* @__PURE__ */ new Set(["lexical_gap", "connected_speech", "weak_forms", "inference"]);
    const mastered = Boolean(
      typeof result.data?.mastered === "boolean" ? result.data.mastered : result.data?.passed
    );
    const rawTag = String(result.data?.misconceptionTag ?? "").trim();
    const misconceptionTag = mastered ? "" : allowedTags.has(rawTag) ? rawTag : "inference";
    const message = typeof result.data?.targetedHint === "string" && result.data.targetedHint.trim() || typeof result.data?.feedback === "string" && result.data.feedback.trim() || (mastered ? "Good work \u2014 you identified a useful listening cue." : `Try again. Hint: ${String(scaffoldingHint).slice(0, 240)}`);
    return res.json({
      passed: mastered,
      feedback: message,
      mastered,
      misconceptionTag,
      targetedHint: message
    });
  });
  app.post("/api/gemini/grade-open", async (req, res) => {
    const {
      id = "",
      prompt = "",
      expectedAnswer = "",
      studentAnswer = ""
    } = req.body ?? {};
    const cleanStudent = String(studentAnswer ?? "").trim().slice(0, 1200);
    if (!cleanStudent) {
      return res.json({
        id: String(id),
        mastered: false,
        misconceptionTag: "inference",
        targetedHint: "Add one specific detail you heard in the passage."
      });
    }
    const gradePrompt = `You are a TESOL listening assessor applying a concise structured rubric to a student's open-ended post-listening response.
Accept valid paraphrases and concise evidence grounded in the prompt. Mark mastered=false if off-topic, too vague, placeholder text, or missing key listening evidence.

Task prompt: ${String(prompt).slice(0, 500)}
Target / expected idea (may be blank): ${String(expectedAnswer).slice(0, 500)}
Student's response: "${cleanStudent}"

When mastered is false, pick misconceptionTag from: "lexical_gap", "connected_speech", "weak_forms", "inference". When mastered is true, set misconceptionTag to "".

Return ONLY valid JSON:
{
  "mastered": true,
  "misconceptionTag": "",
  "targetedHint": "One short sentence praising the evidence or giving one concrete listening tip."
}`;
    const result = await callGeminiJson(
      gradePrompt,
      "You return concise structured rubric grades for L2 listening open responses."
    );
    if (!result.ok) {
      if (isRateLimitError(result.status, result.error)) {
        return res.json({ fallback: true, reason: "rate_limited", error: result.error });
      }
      return res.json({ fallback: true, reason: "unavailable", error: result.error });
    }
    const allowedTags = /* @__PURE__ */ new Set(["lexical_gap", "connected_speech", "weak_forms", "inference"]);
    const mastered = Boolean(result.data?.mastered);
    const rawTag = String(result.data?.misconceptionTag ?? "").trim();
    const misconceptionTag = mastered ? "" : allowedTags.has(rawTag) ? rawTag : "inference";
    const targetedHint = typeof result.data?.targetedHint === "string" && result.data.targetedHint.trim() ? result.data.targetedHint.trim() : mastered ? "Your answer shows clear understanding of the listening passage." : "Listen once more and add one concrete detail from the speaker.";
    return res.json({
      id: String(id),
      mastered,
      misconceptionTag,
      targetedHint
    });
  });
  app.post("/api/gemini/draft-feedback", async (req, res) => {
    const {
      mode = "initial",
      teacherInstruction = "",
      teacherMessage = "",
      currentDraft = null,
      assignment = {},
      submission = {},
      automatedDiagnosticSummary = null
    } = req.body ?? {};
    let systemInstruction;
    let prompt;
    if (mode === "diagnose") {
      systemInstruction = 'You are a candid, rigorous Second Language Acquisition (SLA) teacher assistant evaluating student listening responses against the exact audio transcript, task prompts, and telemetry. NEVER praise off-topic, minimal, placeholder, or nonsensical responses, and NEVER use generic boilerplate (e.g., "Completed intensive listening tasks...", "Engaged persistently...") or vague jargon like "meaning reconstruction". Strict gating for strengths (string[]): (1) Only cite listening completion if audioProgressPercent >= 85. (2) Only cite comprehension strengths for specific skills/questions where objective accuracy >= 70% or a rubric item has mastered: true. (3) Only cite persistence/strategy use if sentenceLoopCount >= 2, max sentence replay >= 2, full replays >= 2 with substantive answers, or transcriptUsed === true with answers. If zero criteria are met, return strengths: [] and state the factual reason in draftFeedback using the real metrics. Return valid JSON with keys: draftFeedback, strengths (string[]), growthAreas (string[]), recommendTranscriptHint (boolean), transcriptHintReason (string), nextStepRecommendation ({title, author, cefrLevel, mode, topic, rationale}).';
      prompt = JSON.stringify({
        assignmentTitle: String(assignment?.title ?? "").slice(0, 200),
        passageTranscript: String(assignment?.excerptText ?? "").slice(0, 4e3),
        tasks: Array.isArray(assignment?.activities) ? assignment.activities : [],
        studentName: String(submission?.studentName ?? "Learner").slice(0, 120),
        telemetry: {
          replays: submission?.fullReplayCount ?? submission?.replayCount ?? 0,
          sentenceLoopCount: submission?.sentenceLoopCount ?? 0,
          sentenceReplayCounts: submission?.sentenceReplayCounts ?? {},
          slowSpeedSelections: submission?.slowSpeedSelections ?? 0,
          speed: submission?.playbackSpeedUsed ?? 1,
          minutes: submission?.minutesListened ?? 0,
          audioProgressPercent: submission?.audioProgressPercent ?? null,
          transcriptUsed: Boolean(submission?.transcriptUsed),
          autoScore: submission?.autoScore ?? null
        },
        openResponseGrades: Array.isArray(submission?.openResponseGrades) ? submission.openResponseGrades : [],
        studentAnswers: submission?.answers ?? {},
        automatedDiagnosticSummary
      });
    } else if (mode === "refine_feedback") {
      systemInstruction = 'You refine formative L2 teacher feedback drafts based on teacher instructions while remaining completely honest about whether the student answers actually addressed the listening passage. NEVER invent praise or use boilerplate/jargon like "meaning reconstruction"; keep strengths strictly grounded in audioProgressPercent >= 85, objective score >= 70%, rubric mastered: true, or verified replay/transcript telemetry, otherwise return strengths: []. Return valid JSON with keys: agentReply, draftFeedback, strengths, growthAreas, recommendTranscriptHint, transcriptHintReason, quickOptions.';
      prompt = JSON.stringify({
        assignmentTitle: String(assignment?.title ?? "").slice(0, 200),
        passageTranscript: String(assignment?.excerptText ?? "").slice(0, 4e3),
        studentName: String(submission?.studentName ?? "Learner").slice(0, 120),
        studentAnswers: submission?.answers ?? {},
        currentDraft,
        teacherMessage: String(teacherMessage || teacherInstruction).slice(0, 1500)
      });
    } else if (mode === "refine") {
      prompt = `You are an SLA-informed TESOL assessment partner refining a formative feedback note for a student.
Current Draft: ${JSON.stringify(currentDraft)}
Teacher's Refinement Request: "${String(teacherInstruction || teacherMessage).slice(0, 1500)}"
Student Name: ${submission?.studentName ?? "Student"}
Lesson: ${assignment?.title ?? "Listening Lesson"} (${assignment?.cefrLevel ?? "B1"})

Update the feedback message, strengths, growthAreas, and recommendTranscriptHint boolean according to the teacher's instruction.
Do NOT invent ungrounded praise or generic boilerplate; return strengths: [] if no concrete criterion is met.
Return ONLY valid JSON:
{
  "agentReply": "string",
  "quickOptions": ["string", "string"],
  "draftFeedback": "string",
  "strengths": ["string"],
  "growthAreas": ["string"],
  "recommendTranscriptHint": true,
  "transcriptHintReason": "string"
}`;
    } else {
      prompt = `You are an SLA-informed TESOL assessment partner analyzing a learner's listening submission.
Lesson: "${assignment?.title ?? "Listening Lesson"}" | CEFR: ${assignment?.cefrLevel ?? "B1"} | Mode: ${assignment?.mode ?? "intensive"}
Student: ${submission?.studentName ?? "Learner"}
Telemetry: Full Replays=${submission?.fullReplayCount ?? submission?.replayCount ?? 0}, Sentence Loops=${submission?.sentenceLoopCount ?? 0}, Speed=${submission?.playbackSpeedUsed ?? 1}x, Minutes=${submission?.minutesListened ?? 0}, Audio Progress=${submission?.audioProgressPercent ?? "unknown"}%, Transcript Used=${Boolean(submission?.transcriptUsed)}, Objective Score=${submission?.autoScore ?? -1}%
Answers: ${JSON.stringify(submission?.answers ?? {})}

Strict rules for "strengths": only include concrete items supported by data (audio progress >= 85%, objective score >= 70%, rubric mastered: true, or verified replay/transcript strategy). Never emit generic praise or jargon like "meaning reconstruction". Return [] if no criterion is met.
Return ONLY valid JSON:
{
  "draftFeedback": "string",
  "strengths": [],
  "growthAreas": ["string"],
  "recommendTranscriptHint": false,
  "transcriptHintReason": "string",
  "nextStepRecommendation": {
    "title": "string",
    "author": "TESOL Studio Adaptive Drill",
    "cefrLevel": "${assignment?.cefrLevel ?? "B1"}",
    "mode": "intensive",
    "topic": "${assignment?.topic ?? "Connected Speech"}",
    "rationale": "string"
  }
}`;
    }
    const result = await callGeminiJson(prompt, systemInstruction);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.data);
  });
  app.post("/api/gemini/tts", async (req, res) => {
    const body = req.body ?? {};
    const text = String(body.text ?? "").trim().slice(0, 2200);
    const requestedVoice = String(body.voiceName ?? body.voice ?? "Aoede");
    const safeVoice = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : "Aoede";
    const cefrLevel = String(body.cefrLevel ?? "B1");
    if (!text) {
      res.status(400).json({ error: "Text is required.", audioDataUrl: null, audioBase64: null });
      return;
    }
    if (!hasGeminiApiKey()) {
      res.status(503).json({
        error: "Gemini API key is not configured on the server.",
        audioDataUrl: null,
        audioBase64: null
      });
      return;
    }
    const styleCue = cefrLevel === "A1" || cefrLevel === "A2" ? "Read clearly at a measured, welcoming pace for beginner English learners" : "Read naturally with warm, expressive storytelling prosody";
    try {
      const interaction = await audioAi.interactions.create({
        model: TTS_MODEL,
        input: [
          {
            type: "text",
            text,
            annotations: [
              {
                type: "speech_metadata",
                style: styleCue
              }
            ]
          }
        ],
        response_format: { type: "audio" },
        generation_config: {
          speech_config: [
            {
              language: "en-US",
              voice: safeVoice
            }
          ]
        },
        store: false
      });
      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({
          error: "No audio returned by Gemini TTS.",
          audioDataUrl: null,
          audioBase64: null
        });
        return;
      }
      const mime = (audio.mime_type || "audio/wav").toLowerCase();
      if (mime.includes("wav") || mime.includes("mp3") || mime.includes("ogg")) {
        res.json({
          audioDataUrl: `data:${audio.mime_type || "audio/wav"};base64,${audio.data}`,
          audioBase64: audio.data,
          mimeType: audio.mime_type || "audio/wav",
          voice: safeVoice
        });
        return;
      }
      const wavBase64 = pcmBase64ToWavBase64(audio.data, 24e3);
      res.json({
        audioDataUrl: `data:audio/wav;base64,${wavBase64}`,
        audioBase64: wavBase64,
        mimeType: "audio/wav",
        voice: safeVoice
      });
    } catch (err) {
      const status = typeof err?.status === "number" && err.status >= 400 && err.status < 600 ? err.status : 502;
      const message = err instanceof Error && err.message ? err.message : "Gemini TTS request failed.";
      res.status(status).json({ error: message, audioDataUrl: null, audioBase64: null });
    }
  });
  app.post("/api/gemini/gloss", async (req, res) => {
    const { word = "", sentence = "", cefrLevel = "B1" } = req.body ?? {};
    const safeWord = String(word).trim().slice(0, 80);
    if (!safeWord) {
      res.status(400).json({ error: "word is required." });
      return;
    }
    const prompt = `Define the word "${safeWord}" as used in this sentence for a CEFR ${String(cefrLevel).slice(0, 8)} English learner:
"${String(sentence).slice(0, 600)}"
Return ONLY JSON: { "word": "${safeWord}", "pos": "noun/verb/adj/adv", "definition": "short learner-friendly definition", "example": "short example sentence" }`;
    const result = await callGeminiJson(prompt);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.data);
  });
  app.get("/api/nasa/captions", async (req, res) => {
    const nasaId = String(req.query.id ?? "").trim();
    if (!nasaId || nasaId.length > 300) {
      res.status(400).json({ error: "A valid NASA id is required." });
      return;
    }
    try {
      const captionsRes = await fetch(
        `https://images-api.nasa.gov/captions/${encodeURIComponent(nasaId)}`
      );
      if (!captionsRes.ok) {
        res.json({ text: "" });
        return;
      }
      const captionsJson = await captionsRes.json();
      const location = String(captionsJson.location ?? "").trim();
      if (!/^https:\/\/images-assets\.nasa\.gov\//i.test(location)) {
        res.json({ text: "" });
        return;
      }
      const fileRes = await fetch(location);
      if (!fileRes.ok) {
        res.json({ text: "" });
        return;
      }
      const text = (await fileRes.text()).slice(0, 25e4);
      res.json({ text });
    } catch {
      res.json({ text: "" });
    }
  });
  app.get("/api/librivox/chapters", async (req, res) => {
    const rawId = String(req.query.id ?? "").replace(/^lv_/i, "").trim();
    if (!/^\d{1,10}$/.test(rawId)) {
      res.status(400).json({ error: "A valid numeric LibriVox book id is required.", chapters: [] });
      return;
    }
    const parseDurationSeconds = (val) => {
      if (typeof val === "number") {
        return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
      }
      const trimmed = String(val ?? "").trim();
      if (!trimmed) return 0;
      if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
        const parsed = Math.round(Number.parseFloat(trimmed));
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
      }
      const parts = trimmed.split(":").map((p) => Number.parseInt(p, 10));
      if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      return 0;
    };
    const normalizeAudioUrl = (url) => url.replace(/^http:/i, "https:").replace(/&amp;/gi, "&").trim();
    const parseRssChapters = (rssText) => {
      const itemBlocks = rssText.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
      return itemBlocks.map((block, idx) => {
        const titleMatch = block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
        const encMatch = block.match(/<enclosure[^>]+url=["']([^"']+\.mp3[^"']*)["']/i) || block.match(/<enclosure[^>]+url=["']([^"']+)["']/i) || block.match(/<link>([^<]+\.mp3[^<]*)<\/link>/i);
        const durMatch = block.match(/<itunes:duration[^>]*>([^<]+)<\/itunes:duration>/i);
        const title = stripHtml(titleMatch?.[1] ?? `Chapter ${idx + 1}`).trim() || `Chapter ${idx + 1}`;
        const audioUrl = normalizeAudioUrl(encMatch?.[1] ?? "");
        const durationSeconds = parseDurationSeconds(durMatch?.[1] ?? "");
        return {
          index: idx,
          chapterNumber: idx + 1,
          title,
          durationSeconds,
          audioUrl
        };
      }).filter((ch) => Boolean(ch.audioUrl));
    };
    try {
      const jsonUrl = `https://librivox.org/api/feed/audiobooks?id=${encodeURIComponent(rawId)}&extended=1&format=json`;
      const { response, data } = await fetchJsonWithTimeout(jsonUrl, 7e3);
      if (response.ok && data && typeof data === "object") {
        const books = data.books;
        const book = Array.isArray(books) ? books[0] : void 0;
        const sections = Array.isArray(book?.sections) ? book.sections : [];
        if (sections.length > 0) {
          const chapters = sections.map((sec, idx) => {
            const audioUrl = normalizeAudioUrl(String(sec.listen_url ?? ""));
            const secNum = Number.parseInt(String(sec.section_number ?? idx + 1), 10);
            return {
              index: idx,
              chapterNumber: Number.isFinite(secNum) && secNum > 0 ? secNum : idx + 1,
              title: stripHtml(String(sec.title ?? `Chapter ${idx + 1}`)).trim() || `Chapter ${idx + 1}`,
              durationSeconds: parseDurationSeconds(sec.playtime),
              audioUrl
            };
          }).filter((ch) => Boolean(ch.audioUrl));
          if (chapters.length > 0) {
            res.json({ bookId: `lv_${rawId}`, source: "librivox_json", chapters });
            return;
          }
        }
      }
    } catch {
    }
    try {
      const rssCandidates = [
        `https://librivox.org/rss/${rawId}`,
        `https://api.allorigins.win/raw?url=${encodeURIComponent(`https://librivox.org/rss/${rawId}`)}`
      ];
      for (const rssUrl of rssCandidates) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7e3);
        try {
          const rssRes = await fetch(rssUrl, {
            signal: controller.signal,
            headers: {
              Accept: "application/rss+xml, application/xml, text/xml",
              "User-Agent": "TESOL-Listening-Studio/1.0"
            }
          });
          if (!rssRes.ok) continue;
          const rssText = await rssRes.text();
          const chapters = parseRssChapters(rssText);
          if (chapters.length > 0) {
            res.json({ bookId: `lv_${rawId}`, source: "librivox_rss", chapters });
            return;
          }
        } catch {
        } finally {
          clearTimeout(timer);
        }
      }
      res.json({ bookId: `lv_${rawId}`, chapters: [] });
    } catch {
      res.json({ bookId: `lv_${rawId}`, chapters: [] });
    }
  });
  app.post("/api/youtube/auto-draft", async (req, res) => {
    const rawUrl = String(req.body?.url ?? "").trim();
    const cefrLevel = String(req.body?.cefrLevel ?? "B1").toUpperCase();
    const topicHint = String(req.body?.topic ?? "").trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      res.status(400).json({ error: "A valid YouTube URL is required." });
      return;
    }
    const ytMatch = rawUrl.match(
      /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube-nocookie\.com\/embed\/)([a-zA-Z0-9_-]{11})|[?&]v=([a-zA-Z0-9_-]{11})/
    );
    const videoId = ytMatch?.[1] || ytMatch?.[2] || "";
    if (!videoId) {
      res.status(400).json({ error: "Could not extract a YouTube video ID from that link." });
      return;
    }
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    let title = "";
    let author = "";
    let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6e3);
      try {
        const oembedRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
          { signal: controller.signal }
        );
        if (oembedRes.ok) {
          const data = await oembedRes.json();
          title = String(data.title ?? "").trim();
          author = String(data.author_name ?? "").trim();
          if (data.thumbnail_url && /^https?:\/\//i.test(data.thumbnail_url)) {
            thumbnailUrl = data.thumbnail_url;
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
    }
    const effectiveTitle = title || `YouTube Video (${videoId})`;
    const effectiveAuthor = author || "YouTube Channel";
    const provenanceLabel = "AI-Generated Companion Overview (from metadata \u2014 edit or paste transcript if desired)";
    const prompt = `You are a TESOL Listening Corpus & Calibration Agent.
Given ONLY the public YouTube metadata below (NO verbatim transcript is available \u2014 DO NOT fabricate verbatim quotes or claim to have watched the video):
- Title: "${effectiveTitle}"
- Channel / Creator: "${effectiveAuthor}"
${topicHint ? `- Teacher Topic Note: "${topicHint}"
` : ""}- Target CEFR Level: ${cefrLevel}

Write a clear, natural CEFR ${cefrLevel} companion study overview (~110\u2013160 words) that helps learners prepare for and reflect on this topic, without inventing fake quotes or timestamps. Also propose 3 likely key themes and 5 target vocabulary items suited to CEFR ${cefrLevel}.

Return ONLY valid JSON:
{
  "overview": "Multi-sentence CEFR ${cefrLevel} companion study overview with clean terminal punctuation.",
  "themes": ["Theme 1", "Theme 2", "Theme 3"],
  "vocabulary": [{ "term": "word", "definition": "simple CEFR ${cefrLevel} definition" }],
  "topic": "Short 2-4 word topic tag"
}`;
    const ai2 = await callGeminiJson(prompt);
    if (ai2.ok && ai2.data?.overview) {
      const themes = Array.isArray(ai2.data.themes) ? ai2.data.themes.filter((t) => typeof t === "string" && t.trim().length > 0).slice(0, 4) : [];
      const vocab = Array.isArray(ai2.data.vocabulary) ? ai2.data.vocabulary.filter((v) => v && typeof v.term === "string" && typeof v.definition === "string").slice(0, 6) : [];
      const sections = [ai2.data.overview.trim()];
      if (themes.length > 0) {
        sections.push(`Key Themes: ${themes.join("; ")}.`);
      }
      if (vocab.length > 0) {
        sections.push(
          `Target Vocabulary (${cefrLevel}): ${vocab.map((v) => `${v.term} (${v.definition})`).join("; ")}.`
        );
      }
      res.json({
        videoId,
        title: effectiveTitle,
        author: effectiveAuthor,
        thumbnailUrl,
        topic: ai2.data.topic?.trim() || topicHint || "Listening Study",
        companionText: sections.join("\n\n"),
        themes,
        vocabulary: vocab,
        hasVerbatimTranscript: false,
        provenanceLabel
      });
      return;
    }
    const cleanOverview = [
      `This listening lesson uses the video "${effectiveTitle}" by ${effectiveAuthor}. Because a verbatim transcript was not automatically accessible, this companion overview prepares CEFR ${cefrLevel} learners using the video title and creator information. Before listening, predict what central ideas ${effectiveAuthor} may introduce about ${effectiveTitle}.`,
      `While watching or listening, note two main points, listen for transition phrases that signal new ideas, and write down any unfamiliar words you want to review afterward. Replace or expand these notes with the full transcript whenever it is available for richer cloze and detail checks.`
    ].join("\n\n");
    res.json({
      videoId,
      title: effectiveTitle,
      author: effectiveAuthor,
      thumbnailUrl,
      topic: topicHint || "Listening Study",
      companionText: cleanOverview,
      themes: [effectiveTitle, "Main ideas & supporting details", "Active listening strategy"],
      vocabulary: [],
      hasVerbatimTranscript: false,
      provenanceLabel,
      fallback: true
    });
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });
  const runningTsSource = __filename.endsWith(".ts") || Boolean(process.argv[1]?.endsWith(".ts"));
  const distDir = path.resolve(__dirname, "dist");
  const distIndex = path.join(distDir, "index.html");
  const shouldServeDist = process.env.SERVE_DIST === "true" || process.env.NODE_ENV === "production" && !runningTsSource && fs.existsSync(distIndex);
  if (!shouldServeDist) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(distIndex);
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(
      `TESOL Listening Studio server running on http://localhost:${PORT} (${shouldServeDist ? "static dist/" : "live Vite src/"})`
    );
  });
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
