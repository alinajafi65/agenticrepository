export interface FeedbackToolkitChip {
  id: string;
  label: string;
  instruction: string;
  category: 'tone' | 'action';
}

export const FEEDBACK_TONE_CHIPS: FeedbackToolkitChip[] = [
  {
    id: 'tone_warm',
    category: 'tone',
    label: 'Warm & Encouraging',
    instruction: 'Use a warm, supportive, and encouraging tone without exaggerating progress.',
  },
  {
    id: 'tone_tough_love',
    category: 'tone',
    label: 'Tough Love & Accountability',
    instruction: 'Use a candid, high-expectation accountability tone that calls out concrete effort gaps directly and respectfully.',
  },
  {
    id: 'tone_pep_talk',
    category: 'tone',
    label: 'Motivational Pep Talk',
    instruction: 'Energize the learner with a forward-looking motivational pep talk tied to achievable next wins.',
  },
  {
    id: 'tone_growth_mindset',
    category: 'tone',
    label: 'Growth Mindset Reframe',
    instruction: 'Reframe struggles as trainable listening skills using growth-mindset language.',
  },
  {
    id: 'tone_direct',
    category: 'tone',
    label: 'Direct & Concise',
    instruction: 'Keep the feedback short, direct, and easy to scan in 3–4 crisp sentences.',
  },
  {
    id: 'tone_formal',
    category: 'tone',
    label: 'Formal Academic',
    instruction: 'Use a clear, formal academic register appropriate for university TESOL assessment.',
  },
];

export const FEEDBACK_ACTION_CHIPS: FeedbackToolkitChip[] = [
  {
    id: 'act_praise_evidence',
    category: 'action',
    label: 'Praise Specific Evidence',
    instruction: 'Cite only verified strengths from actual audio progress, replay telemetry, or correct answers.',
  },
  {
    id: 'act_socratic',
    category: 'action',
    label: 'Socratic Reflection Question',
    instruction: 'End with one focused Socratic reflection question guiding the learner to self-diagnose.',
  },
  {
    id: 'act_metacognitive',
    category: 'action',
    label: 'Metacognitive Strategy Tip',
    instruction: 'Add one concrete metacognitive listening strategy (predict, monitor, verify) for the next listen.',
  },
  {
    id: 'act_study_plan',
    category: 'action',
    label: 'Step-by-Step Study Plan',
    instruction: 'Include a numbered 3-step micro study plan for the learner to complete in 10 minutes.',
  },
  {
    id: 'act_cefr_exam',
    category: 'action',
    label: 'CEFR / Exam Readiness Framing',
    instruction: 'Connect performance to CEFR level descriptors and practical exam-listening habits.',
  },
  {
    id: 'act_compare_replay',
    category: 'action',
    label: 'Compare Replay Telemetry',
    instruction: 'Reference the learner’s actual replay count, A–B loops, listening duration, and playback speed.',
  },
  {
    id: 'act_next_chapter',
    category: 'action',
    label: 'Suggest Next Chapter/Task',
    instruction: 'Recommend a concrete next chapter or targeted follow-up task matching the learner’s current readiness.',
  },
  {
    id: 'act_l1_bridge',
    category: 'action',
    label: 'Bilingual / L1 Bridge Hint',
    instruction: 'Add a supportive L1-bridging tip encouraging the learner to compare sound/word cues across languages.',
  },
  {
    id: 'act_unlock_transcript',
    category: 'action',
    label: 'Unlock Transcript Hint',
    instruction: 'Unlock the transcript hint for this student to support post-listening checking.',
  },
  {
    id: 'act_hide_transcript',
    category: 'action',
    label: 'Keep Transcript Hidden',
    instruction: 'Keep the transcript hidden and push for focused audio-first listening.',
  },
];

export const ALL_FEEDBACK_CHIPS: FeedbackToolkitChip[] = [
  ...FEEDBACK_TONE_CHIPS,
  ...FEEDBACK_ACTION_CHIPS,
];

export function composeFeedbackSteeringPrompt(
  selectedChipIds: string[],
  freeText: string
): string {
  const parts: string[] = [];
  for (const id of selectedChipIds) {
    const chip = ALL_FEEDBACK_CHIPS.find((c) => c.id === id);
    if (chip) parts.push(`${chip.label}: ${chip.instruction}`);
  }
  const trimmed = freeText.trim();
  if (trimmed) {
    parts.push(trimmed);
  }
  return parts.join('\n');
}

export interface EvidenceTelemetry {
  scorePercent?: number;
  audioProgressPercent?: number;
  replayCount?: number;
  sentenceLoopCount?: number;
  playbackSpeedUsed?: number;
  secondsListened?: number;
}

/**
 * Generates an evidence-gated summary paragraph for multi-chip feedback refinement.
 * Never fabricates mastery strengths when accuracy is 0% or playback wasn't recorded.
 */
export function buildEvidenceGroundedToolkitDraft(params: {
  studentName: string;
  title: string;
  cefrLevel: string;
  mode: string;
  selectedChipIds: string[];
  freeText: string;
  telemetry: EvidenceTelemetry;
  baseFeedback: string;
}): string {
  const { studentName, title, cefrLevel, mode, selectedChipIds, freeText, telemetry, baseFeedback } =
    params;
  const set = new Set(selectedChipIds);
  const lowerFree = freeText.toLowerCase();

  const score = typeof telemetry.scorePercent === 'number' ? telemetry.scorePercent : null;
  const progress =
    typeof telemetry.audioProgressPercent === 'number' ? telemetry.audioProgressPercent : null;
  const replays = telemetry.replayCount ?? 0;
  const loops = telemetry.sentenceLoopCount ?? 0;
  const speed = telemetry.playbackSpeedUsed ?? 1;
  const secs = telemetry.secondsListened ?? 0;

  const hasVerifiedMastery =
    (score !== null && score >= 70) || (progress !== null && progress >= 85 && score !== 0);
  const zeroAccuracyOrNoAudio = score === 0 || (progress !== null && progress < 30 && secs < 15);

  const lines: string[] = [];

  // Opening line shaped by tone chip
  if (set.has('tone_tough_love') || /\btough love|accountability\b/.test(lowerFree)) {
    if (zeroAccuracyOrNoAudio) {
      lines.push(
        `${studentName}, "${title}" needs a real second attempt before we can move forward.` +
          `${score !== null ? ` Current objective score: ${score}%.` : ''}` +
          `${progress !== null ? ` Audio completed: ${Math.round(progress)}%.` : ''}`
      );
    } else {
      lines.push(
        `${studentName}, you have the ability to push further on "${title}" (${cefrLevel} ${mode}).` +
          `${score !== null ? ` At ${score}%, aim for tighter accuracy before moving on.` : ''}`
      );
    }
  } else if (set.has('tone_pep_talk') || /\bpep talk|motivat/i.test(lowerFree)) {
    lines.push(
      hasVerifiedMastery
        ? `Momentum is building on "${title}", ${studentName}! Your work shows real progress at CEFR ${cefrLevel}.`
        : `${studentName}, every strong listener builds skill one careful pass at a time—you can turn "${title}" around on your next run!`
    );
  } else if (set.has('tone_formal') || /\bformal|academic/i.test(lowerFree)) {
    lines.push(
      `Formative assessment for ${studentName} on "${title}" (CEFR ${cefrLevel}, ${mode} listening).` +
        `${score !== null ? ` Recorded objective accuracy: ${score}%.` : ''}`
    );
  } else if (set.has('tone_direct') || /\bshort|concise|brief/i.test(lowerFree)) {
    lines.push(
      hasVerifiedMastery
        ? `${studentName}: solid work on "${title}"${score !== null ? ` (${score}%)` : ''}. Keep sharpening fine details at CEFR ${cefrLevel}.`
        : `${studentName}: "${title}"${score !== null ? ` (${score}%)` : ''} needs another focused listen before advancing.`
    );
  } else if (set.has('tone_growth_mindset') || /\bgrowth mindset/i.test(lowerFree)) {
    lines.push(
      `${studentName}, listening accuracy on "${title}" is a skill you build through deliberate passes—not something you either have or don't.`
    );
  } else if (set.has('tone_warm') || /\bwarm|encourag/i.test(lowerFree)) {
    lines.push(
      hasVerifiedMastery
        ? `Warm congratulations on "${title}", ${studentName}—the effort you put in shows in your results.`
        : `Thank you for submitting "${title}", ${studentName}. This task is a great starting point, and we will build your confidence step by step.`
    );
  } else {
    lines.push(baseFeedback);
  }

  // Action add-ons (strictly evidence-gated)
  if (set.has('act_praise_evidence') || /\bpraise|specific evidence/i.test(lowerFree)) {
    if (score !== null && score >= 70) {
      lines.push(`Verified strength: you scored ${score}% on the objective checks.`);
    } else if (progress !== null && progress >= 85) {
      lines.push(`Verified habit: you listened through ${Math.round(progress)}% of the audio.`);
    } else {
      lines.push(
        `Honest checkpoint: no mastery strengths were recorded yet (${
          score !== null ? `${score}% objective accuracy` : 'no objective score'
        }${progress !== null ? `, ${Math.round(progress)}% audio played` : ''}).`
      );
    }
  }

  if (set.has('act_compare_replay') || /\breplay telemetry|compare replay/i.test(lowerFree)) {
    lines.push(
      `Playback data: ${replays} full ${replays === 1 ? 'replay' : 'replays'}, ${loops} A–B ${
        loops === 1 ? 'loop' : 'loops'
      }, ${secs}s active listening at ${speed}x speed.`
    );
  }

  if (set.has('act_metacognitive') || /\bmetacognitive/i.test(lowerFree)) {
    lines.push(
      `Strategy tip: Before pressing play next time, write 2 quick predictions, then check them once without pausing.`
    );
  }

  if (set.has('act_study_plan') || /\bstudy plan/i.test(lowerFree)) {
    lines.push(
      `10-minute plan: (1) Listen once for gist at ${speed < 1 ? '0.9x' : '1.0x'}. (2) Loop one tricky 15-second sentence twice. (3) Re-answer the check items in your own words.`
    );
  }

  if (set.has('act_cefr_exam') || /\bcefr|exam/i.test(lowerFree)) {
    lines.push(
      `CEFR ${cefrLevel} focus: Exam-ready listeners track main points even when one or two words sound unclear.`
    );
  }

  if (set.has('act_l1_bridge') || /\bl1|bilingual/i.test(lowerFree)) {
    lines.push(
      `L1 bridge hint: Compare any unfamiliar English phrase with how your first language marks tense, negation, or stress—then listen again for the English cue.`
    );
  }

  if (set.has('act_next_chapter') || /\bnext chapter|next task/i.test(lowerFree)) {
    lines.push(
      hasVerifiedMastery
        ? `Next step: move on to the next chapter or an extensive fluency clip at CEFR ${cefrLevel}.`
        : `Next step: retry a short intensive micro-drill before opening the next chapter.`
    );
  }

  if (set.has('act_socratic') || /\bsocratic|reflection question/i.test(lowerFree)) {
    lines.push(
      `Reflection question: At which exact moment did the speaker's meaning become unclear—was it a fast sound link, a new word, or losing track of the previous sentence?`
    );
  }

  return lines.filter(Boolean).join('\n\n');
}
