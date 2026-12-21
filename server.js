// server.ts
import express from "express";
import dotenv from "dotenv";
import path from "path";
import { createHash } from "crypto";
import { fileURLToPath } from "url";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
dotenv.config();
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } }
});
var audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } }
});
var MODEL_NAME = "gemini-helium";
var TTS_MODEL_NAME = "gemini-3.8-flash-lite-tts";
var ALLOWED_VOICES = /* @__PURE__ */ new Set(["Aoede", "Kore", "Puck", "Zephyr", "Charon", "Fenrir"]);
var ttsCache = /* @__PURE__ */ new Map();
var MAX_TTS_CACHE_ITEMS = 40;
function extractJson(rawText, fallbackMsg) {
  const cleaned = (rawText ?? "").trim();
  if (!cleaned) {
    throw new Error(fallbackMsg);
  }
  const withoutFences = cleaned.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
  return JSON.parse(withoutFences);
}
function formatGeminiError(error) {
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.includes("API_KEY_INVALID") || raw.includes("API key not valid") || raw.includes("GEMINI_API_KEY")) {
    return {
      status: 400,
      message: "Please check your GEMINI_API_KEY in Settings > Secrets and retry."
    };
  }
  if (raw.includes("PERMISSION_DENIED") || raw.includes("403")) {
    return {
      status: 403,
      message: "Gemini API access was denied. Please verify your API key in Settings > Secrets."
    };
  }
  if (raw.includes("RESOURCE_EXHAUSTED") || raw.includes("429")) {
    return {
      status: 429,
      message: "Gemini API quota reached. Please wait briefly or check your quota in Settings > Secrets."
    };
  }
  return {
    status: 500,
    message: raw || "An unexpected error occurred while contacting Gemini."
  };
}
function stripHtml(input) {
  return input.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
function extractArchiveAudioUrl(book) {
  if (book.url_rss && book.url_rss.startsWith("http")) {
    return book.url_rss;
  }
  if (book.url_iarchive && book.url_iarchive.startsWith("http")) {
    return book.url_iarchive;
  }
  return "";
}
async function resolveFirstMp3FromRss(rssUrl) {
  if (!rssUrl.includes("librivox.org/rss/")) return "";
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(rssUrl, { signal: controller.signal });
    clearTimeout(timeout);
    if (!resp.ok) return "";
    const xml = await resp.text();
    const match = xml.match(/<enclosure[^>]+url="([^"]+\.mp3)"/i);
    return match?.[1] ?? "";
  } catch {
    return "";
  }
}
function cleanGutenbergExcerpt(rawText) {
  let text = rawText.replace(/\r\n/g, "\n");
  const startMatch = text.match(/\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*/i);
  if (startMatch && startMatch.index !== void 0) {
    text = text.slice(startMatch.index + startMatch[0].length);
  }
  const endMatch = text.match(/\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK/i);
  if (endMatch && endMatch.index !== void 0) {
    text = text.slice(0, endMatch.index);
  }
  const paragraphs = text.split(/\n{2,}/).map((p) => p.replace(/\s+/g, " ").trim()).filter(
    (p) => p.length >= 120 && !/^(chapter|book|part|contents|preface|introduction|produced by|transcribed by|illustration)/i.test(p)
  );
  const selected = paragraphs.slice(0, 2).join(" ").trim();
  const words = selected.split(/\s+/);
  return words.length > 120 ? `${words.slice(0, 120).join(" ")}\u2026` : selected;
}
function isAllowedGutenbergHost(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    return parsed.hostname === "www.gutenberg.org" || parsed.hostname === "gutenberg.org";
  } catch {
    return false;
  }
}
async function startServer() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.get("/api/librivox/search", async (req, res) => {
    const topic = String(req.query.topic ?? "").trim() || "adventure";
    const cleanQuery = encodeURIComponent(topic.split(/\s+/)[0] || "adventure");
    const url = `https://librivox.org/api/feed/audiobooks?title=^${cleanQuery}&format=json&limit=10`;
    const altUrl = `https://librivox.org/api/feed/audiobooks?genre=${cleanQuery}&format=json&limit=10`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5e3);
      let response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      let books = [];
      if (response.ok) {
        const data = await response.json();
        books = Array.isArray(data?.books) ? data.books : [];
      }
      if (books.length < 6) {
        const controller2 = new AbortController();
        const timeout2 = setTimeout(() => controller2.abort(), 5e3);
        response = await fetch(altUrl, { signal: controller2.signal });
        clearTimeout(timeout2);
        if (response.ok) {
          const data = await response.json();
          const extra = Array.isArray(data?.books) ? data.books : [];
          books = [...books, ...extra];
        }
      }
      const unique = /* @__PURE__ */ new Map();
      for (const b of books) {
        const key = String(b.id ?? b.title ?? "");
        if (key && !unique.has(key) && b.title) {
          unique.set(key, b);
        }
      }
      const topBooks = Array.from(unique.values()).slice(0, 10);
      const items = await Promise.all(
        topBooks.map(async (book) => {
          const author = (book.authors ?? []).map((a) => `${a.first_name ?? ""} ${a.last_name ?? ""}`.trim()).filter(Boolean).join(", ") || "LibriVox Narrator";
          const mp3 = book.url_rss ? await resolveFirstMp3FromRss(book.url_rss) : "";
          const secs = Number(book.totaltimesecs ?? 0);
          return {
            id: `lv_${book.id ?? Math.random().toString(36).slice(2, 8)}`,
            title: book.title ?? "Public Domain Audiobook",
            author,
            description: stripHtml(book.description ?? "").slice(0, 420),
            audioUrl: mp3 || extractArchiveAudioUrl(book),
            totalSeconds: Number.isFinite(secs) && secs > 0 ? secs : 900,
            sourceLabel: "LibriVox Public Domain",
            sourceType: "librivox",
            fromLiveApi: true
          };
        })
      );
      res.json({ books: items, source: items.length > 0 ? "librivox_live" : "empty" });
    } catch {
      res.json({ books: [], source: "unreachable" });
    }
  });
  app.get("/api/gutenberg/search", async (req, res) => {
    const topic = String(req.query.topic ?? "").trim() || "short stories";
    const encoded = encodeURIComponent(topic);
    const url = `https://gutendex.com/books/?search=${encoded}&languages=en`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7e3);
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (!response.ok) {
        res.json({ books: [], source: "unreachable" });
        return;
      }
      const data = await response.json();
      const raw = Array.isArray(data.results) ? data.results.slice(0, 10) : [];
      const items = raw.map((book) => {
        const rawAuthor = book.authors?.[0]?.name ?? "Public Domain Author";
        const formattedAuthor = rawAuthor.includes(",") ? rawAuthor.split(",").map((s) => s.trim()).reverse().join(" ") : rawAuthor;
        const plainTextUrl = book.formats?.["text/plain; charset=utf-8"] || book.formats?.["text/plain; charset=us-ascii"] || book.formats?.["text/plain"] || "";
        const subjectSummary = (book.subjects ?? []).slice(0, 3).join(" \xB7 ");
        return {
          id: `pg_${book.id}`,
          title: book.title,
          author: formattedAuthor,
          description: book.summaries?.[0]?.slice(0, 260) || (subjectSummary ? `Project Gutenberg classic covering: ${subjectSummary}.` : "Public-domain English text from Project Gutenberg ready for read-aloud and close reading."),
          audioUrl: "",
          textUrl: plainTextUrl || `https://www.gutenberg.org/ebooks/${book.id}`,
          totalSeconds: 900,
          sourceLabel: "Project Gutenberg",
          sourceType: "gutenberg",
          fromLiveApi: true
        };
      });
      res.json({ books: items, source: items.length > 0 ? "gutenberg_live" : "empty" });
    } catch {
      res.json({ books: [], source: "unreachable" });
    }
  });
  app.post("/api/gutenberg/excerpt", async (req, res) => {
    const { textUrl } = req.body;
    if (!textUrl || !isAllowedGutenbergHost(textUrl)) {
      res.status(400).json({ error: "Only HTTPS Project Gutenberg URLs are supported." });
      return;
    }
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7e3);
      const resp = await fetch(textUrl, {
        signal: controller.signal,
        headers: { Range: "bytes=0-32000" }
      });
      clearTimeout(timeout);
      if (!resp.ok) {
        res.status(502).json({ error: "Could not retrieve the plain-text excerpt from Project Gutenberg." });
        return;
      }
      const chunk = (await resp.text()).slice(0, 32e3);
      const excerpt = cleanGutenbergExcerpt(chunk);
      if (!excerpt) {
        res.status(422).json({ error: "No readable opening paragraph found for this book." });
        return;
      }
      res.json({ excerpt });
    } catch {
      res.status(502).json({ error: "Timed out contacting Project Gutenberg." });
    }
  });
  app.post("/api/gemini/suggest-materials", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(400).json({
          error: "GEMINI_API_KEY is not configured. Please check Settings > Secrets."
        });
        return;
      }
      const { cefrLevel, topic, mode, candidates = [] } = req.body;
      const durationGuide = mode === "intensive" ? "short focused excerpts (2 to 4 minutes)" : "full chapters or longer narrative arcs (12 to 25 minutes)";
      const prompt = `You are a senior TESOL curriculum specialist designing ${mode} listening materials for CEFR ${cefrLevel} learners on the topic "${topic}".
Target length: ${durationGuide}.
Live public-domain candidate metadata from LibriVox and Project Gutenberg (use these when suitable, keeping valid audioUrl and sourceLabel verbatim; if fewer than 3 strong matches exist, propose classic public-domain works from LibriVox or Project Gutenberg with empty audioUrl so the teacher can attach a URL or use built-in read-aloud):
${JSON.stringify(candidates.slice(0, 8))}

Return exactly 3 distinct, CEFR-${cefrLevel}-appropriate options. Each option must include a natural, well-written 70\u2013110 word public-domain-style excerptText that matches ${cefrLevel} vocabulary and syntax so it can power cloze exercises, transcripts, and playback.`;
      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        input: prompt,
        system_instruction: "You are an expert TESOL listening coach. Return strictly valid JSON matching the schema.",
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              options: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    title: { type: "string" },
                    author: { type: "string" },
                    cefrLevel: { type: "string", enum: ["A1", "A2", "B1", "B2", "C1", "C2"] },
                    mode: { type: "string", enum: ["intensive", "extensive"] },
                    durationMinutes: { type: "number" },
                    audioUrl: { type: "string" },
                    sourceLabel: { type: "string" },
                    description: { type: "string" },
                    excerptText: { type: "string" },
                    topicMatch: { type: "string" }
                  },
                  required: [
                    "title",
                    "author",
                    "cefrLevel",
                    "mode",
                    "durationMinutes",
                    "audioUrl",
                    "sourceLabel",
                    "description",
                    "excerptText",
                    "topicMatch"
                  ]
                }
              }
            },
            required: ["options"]
          }
        }
      });
      const parsed = extractJson(
        interaction.output_text,
        "Gemini returned an empty material suggestion."
      );
      const options = (parsed.options ?? []).slice(0, 3).map((opt, idx) => {
        const label = String(opt.sourceLabel ?? "");
        const sourceType = label.toLowerCase().includes("gutenberg") ? "gutenberg" : "librivox";
        return {
          ...opt,
          sourceType,
          id: `opt_${Date.now()}_${idx}`
        };
      });
      res.json({ options });
    } catch (error) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });
  app.post("/api/gemini/pre-listening", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(400).json({ error: "GEMINI_API_KEY is not configured in Settings > Secrets." });
        return;
      }
      const { title, author, cefrLevel, topic, mode, excerptText, teacherIdeas, currentPlan } = req.body;
      const ideasSection = teacherIdeas?.trim() ? `
Teacher's own ideas and instructions (IMPORTANT \u2014 actively weave ALL of these into the strategy, warm-up prompt, and vocabulary):
"${teacherIdeas.trim()}"
` : "";
      const currentPlanSection = currentPlan?.prompt ? `
Previous draft for reference (revise and improve it with the teacher's ideas):
Strategy: ${currentPlan.strategy ?? ""}
Heading: ${currentPlan.title ?? ""}
Prompt: ${currentPlan.prompt}
` : "";
      const prompt = `Before generating post-listening questions for this TESOL lesson, propose ONE thoughtful pre-listening warm-up strategy (choose from "Keyword Prediction", "Schema Activation", or "Vocabulary Preview").
Lesson: "${title}" by ${author || "Unknown"} | CEFR ${cefrLevel} | Mode: ${mode} | Topic: ${topic}
Excerpt:
${excerptText}
${currentPlanSection}${ideasSection}
Include a crisp, student-facing warm-up prompt (2\u20134 sentences) and 4 essential keyVocabulary items with clear ${cefrLevel}-friendly definitions. Also include a short teacherNote explaining how you incorporated any teacher ideas (or why you recommend this strategy) so the teacher can approve or edit it.`;
      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        input: prompt,
        system_instruction: "You are a collaborative TESOL instructional designer. Always propose pedagogically grounded pre-listening scaffolding before creating comprehension tasks.",
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              strategy: {
                type: "string",
                enum: ["Keyword Prediction", "Schema Activation", "Vocabulary Preview"]
              },
              title: { type: "string" },
              prompt: { type: "string" },
              teacherNote: { type: "string" },
              keyVocabulary: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    term: { type: "string" },
                    definition: { type: "string" }
                  },
                  required: ["term", "definition"]
                }
              }
            },
            required: ["strategy", "title", "prompt", "teacherNote", "keyVocabulary"]
          }
        }
      });
      const parsed = extractJson(
        interaction.output_text,
        "Gemini returned an empty pre-listening plan."
      );
      res.json(parsed);
    } catch (error) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });
  app.post("/api/gemini/post-listening", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(400).json({ error: "GEMINI_API_KEY is not configured in Settings > Secrets." });
        return;
      }
      const { title, cefrLevel, mode, excerptText, preListening, activityTypes, teacherIdeas } = req.body;
      const postIdeasSection = teacherIdeas?.trim() ? `
Teacher's specific post-listening ideas and requests (IMPORTANT \u2014 incorporate these directly into the questions, cloze blanks, prompts, and focus):
"${teacherIdeas.trim()}"
` : "";
      const preIdeasContext = preListening.teacherIdeas?.trim() ? `
Teacher's pre-listening focus note: ${preListening.teacherIdeas.trim()}
` : "";
      const prompt = `Generate post-listening activities strictly for the activity types selected by the teacher: ${JSON.stringify(activityTypes)}.
Lesson: "${title}" | CEFR ${cefrLevel} | Mode: ${mode}
Teacher-approved pre-listening (${preListening.strategy}): ${preListening.prompt}${preIdeasContext}${postIdeasSection}
Listening excerpt:
${excerptText}

Guidelines per requested type:
- "comprehension": Include 2 multiple_choice questions (each with 3 plausible options and exact matching correctAnswer) and 1 short_answer question.
- "cloze": Include 2 sentenceWithBlank items taken faithfully from the excerpt using exactly "_____" for the missing word, plus exact single-word answer and brief hint.
- "gist": 1 prompt asking the learner to summarize mood/purpose in 1\u20132 sentences + sampleKeyPoint.
- "mainIdea": 1 prompt identifying the central argument or turning point + sampleKeyPoint.
- "reflection": 1 Extensive Listening Reflection Log prompt capturing fluency, speed comfort, and memorable language.

Only include blocks whose type is in ${JSON.stringify(activityTypes)}.`;
      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        input: prompt,
        system_instruction: "You are an experienced TESOL assessment writer. Return strictly valid JSON matching the requested schema.",
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              activities: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    type: {
                      type: "string",
                      enum: ["comprehension", "cloze", "gist", "mainIdea", "reflection"]
                    },
                    title: { type: "string" },
                    instructions: { type: "string" },
                    questions: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          id: { type: "string" },
                          format: { type: "string", enum: ["multiple_choice", "short_answer"] },
                          question: { type: "string" },
                          options: { type: "array", items: { type: "string" } },
                          correctAnswer: { type: "string" }
                        },
                        required: ["id", "format", "question", "correctAnswer"]
                      }
                    },
                    clozeItems: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          id: { type: "string" },
                          sentenceWithBlank: { type: "string" },
                          answer: { type: "string" },
                          hint: { type: "string" }
                        },
                        required: ["id", "sentenceWithBlank", "answer"]
                      }
                    },
                    prompt: { type: "string" },
                    sampleKeyPoint: { type: "string" }
                  },
                  required: ["type", "title", "instructions"]
                }
              }
            },
            required: ["activities"]
          }
        }
      });
      const parsed = extractJson(
        interaction.output_text,
        "Gemini returned empty activities."
      );
      const normalized = (parsed.activities ?? []).map((block, idx) => ({
        ...block,
        id: `act_${Date.now()}_${idx}`
      }));
      res.json({ activities: normalized });
    } catch (error) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });
  app.post("/api/gemini/draft-feedback", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(400).json({ error: "GEMINI_API_KEY is not configured in Settings > Secrets." });
        return;
      }
      const { assignment, submission } = req.body;
      const prompt = `Analyze this TESOL student's listening submission and draft constructive pedagogical feedback for the TEACHER to review and approve BEFORE sending it to the student.

Assignment: "${assignment.title}" | CEFR ${assignment.cefrLevel} | Mode: ${assignment.mode} | Topic: ${assignment.topic} | Transcript policy: ${assignment.transcriptPolicy ?? "realtime"}
Excerpt: ${assignment.excerptText}
Activities: ${JSON.stringify(assignment.activities)}

Student Submission:
- Name: ${submission.studentName}
- Replay count: ${submission.replayCount}
- Playback speed used: ${submission.playbackSpeedUsed}x
- Minutes listened: ${submission.minutesListened}
- Objective auto-score: ${submission.autoScore >= 0 ? `${submission.autoScore}%` : "Open-ended reflection task"}
- Answers: ${JSON.stringify(submission.answers)}

Produce:
1. draftFeedback: 3\u20134 encouraging, specific sentences evaluating comprehension, listening strategy (replays/speed), and one actionable tip.
2. strengths: 2 concrete strengths.
3. growthAreas: 1\u20132 gentle, targeted next focus areas.
4. recommendTranscriptHint: Boolean \u2014 true if the student made notable comprehension or cloze mistakes (e.g., auto-score under 80%, missed key details, or needed many replays) and would benefit from seeing the written transcript as a scaffolding hint before retrying; false otherwise.
5. transcriptHintReason: One concise sentence addressed to the TEACHER explaining why you recommend (or do not recommend) unlocking the transcript as a hint.
6. nextStepRecommendation: One adaptive follow-up public-domain listening suggestion (title, author, cefrLevel, mode, topic, rationale, and an authentic 60\u201390 word excerptText so the teacher can assign it in one click).`;
      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        input: prompt,
        system_instruction: "You are an empathetic TESOL mentor drafting feedback strictly for teacher review. Be accurate, concrete, and supportive.",
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              draftFeedback: { type: "string" },
              strengths: { type: "array", items: { type: "string" } },
              growthAreas: { type: "array", items: { type: "string" } },
              recommendTranscriptHint: { type: "boolean" },
              transcriptHintReason: { type: "string" },
              nextStepRecommendation: {
                type: "object",
                properties: {
                  title: { type: "string" },
                  author: { type: "string" },
                  cefrLevel: { type: "string", enum: ["A1", "A2", "B1", "B2", "C1", "C2"] },
                  mode: { type: "string", enum: ["intensive", "extensive"] },
                  topic: { type: "string" },
                  rationale: { type: "string" },
                  excerptText: { type: "string" }
                },
                required: ["title", "author", "cefrLevel", "mode", "topic", "rationale", "excerptText"]
              }
            },
            required: [
              "draftFeedback",
              "strengths",
              "growthAreas",
              "recommendTranscriptHint",
              "transcriptHintReason",
              "nextStepRecommendation"
            ]
          }
        }
      });
      const parsed = extractJson(
        interaction.output_text,
        "Gemini returned an empty feedback draft."
      );
      res.json(parsed);
    } catch (error) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });
  app.post("/api/gemini/adapt-passage", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(400).json({ error: "GEMINI_API_KEY is not configured in Settings > Secrets." });
      return;
    }
    const { text, title, cefrLevel, mode } = req.body;
    const lengthHint = mode === "intensive" ? "75 to 110 words" : "140 to 200 words";
    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      input: `Rewrite or summarize the following listening passage "${title}" so its vocabulary, sentence length, and syntax match CEFR ${cefrLevel} (${lengthHint}) while preserving the speaker's core facts and tone:\n\n${text}`,
      system_instruction: "You are a TESOL curriculum writer. Return only the adapted plain-text passage with no markdown or preamble.",
      store: false
    });
    res.json({ adaptedText: (interaction.output_text || text).trim() });
  } catch (error) {
    const { status, message } = formatGeminiError(error);
    res.status(status).json({ error: message });
  }
});
  app.post("/api/gemini/tts", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(400).json({ error: "GEMINI_API_KEY is not configured in Settings > Secrets." });
        return;
      }
      const { text, voice = "Kore", style, cefrLevel } = req.body;
      const cleanText = String(text ?? "").trim().slice(0, 2800);
      if (!cleanText) {
        res.status(400).json({ error: "Narration text is required." });
        return;
      }
      const safeVoice = ALLOWED_VOICES.has(voice) ? voice : "Kore";
      const defaultStyle = cefrLevel === "A1" || cefrLevel === "A2" ? "Warm, gentle, unhurried storybook narrator with crisp natural diction for English learners" : "Expressive, warm human audiobook narrator with natural pacing, subtle emotion, and clear articulation";
      const safeStyle = String(style ?? defaultStyle).trim().slice(0, 200);
      const cacheKey = createHash("sha256").update(`${safeVoice}::${safeStyle}::${cleanText}`).digest("hex");
      const cached = ttsCache.get(cacheKey);
      if (cached) {
        res.json({ audioBase64: cached, mimeType: "audio/wav", voice: safeVoice, cached: true });
        return;
      }
      const interaction = await audioAi.interactions.create({
        model: TTS_MODEL_NAME,
        input: [
          {
            type: "text",
            text: cleanText,
            annotations: [
              {
                type: "speech_metadata",
                style: safeStyle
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
        res.status(502).json({ error: "Gemini TTS did not return narration audio." });
        return;
      }
      if (ttsCache.size >= MAX_TTS_CACHE_ITEMS) {
        const oldestKey = ttsCache.keys().next().value;
        if (oldestKey) ttsCache.delete(oldestKey);
      }
      ttsCache.set(cacheKey, audio.data);
      res.json({
        audioBase64: audio.data,
        mimeType: audio.mime_type || "audio/wav",
        voice: safeVoice,
        cached: false
      });
    } catch (error) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });
  if (true) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
  const PORT = Number(process.env.PORT || 3e3);
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Agentic Listening Studio server running on http://localhost:${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
