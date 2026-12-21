import {
  SEED_APPROVED_FEEDBACK,
  SEED_ASSIGNMENTS,
  SEED_DRAFTS,
  SEED_SUBMISSIONS,
  SEED_USERS,
} from '../data/seedData';
import type {
  ApprovedFeedback,
  Assignment,
  FeedbackDraft,
  Submission,
  UserProfile,
} from '../types';

export interface StudioState {
  users: UserProfile[];
  assignments: Assignment[];
  submissions: Submission[];
  feedbackDrafts: FeedbackDraft[];
  approvedFeedback: ApprovedFeedback[];
}

const STORAGE_KEY = 'agentic_listening_studio_state_v1';

export function getInitialDemoState(): StudioState {
  return {
    users: SEED_USERS,
    assignments: SEED_ASSIGNMENTS,
    submissions: SEED_SUBMISSIONS,
    feedbackDrafts: SEED_DRAFTS,
    approvedFeedback: SEED_APPROVED_FEEDBACK,
  };
}

export function loadDemoState(): StudioState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return getInitialDemoState();
    const parsed = JSON.parse(raw) as Partial<StudioState>;
    if (!Array.isArray(parsed.assignments) || !Array.isArray(parsed.users)) {
      return getInitialDemoState();
    }
    const seedEmailByUid = new Map(
      SEED_USERS.filter((u) => u.email).map((u) => [u.uid, u.email as string])
    );
    const users = parsed.users.map((u) =>
      u.email ? u : { ...u, email: seedEmailByUid.get(u.uid) }
    );
    return {
      users,
      assignments: parsed.assignments,
      submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
      feedbackDrafts: Array.isArray(parsed.feedbackDrafts) ? parsed.feedbackDrafts : [],
      approvedFeedback: Array.isArray(parsed.approvedFeedback) ? parsed.approvedFeedback : [],
    };
  } catch {
    return getInitialDemoState();
  }
}

export function saveDemoState(state: StudioState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function resetDemoState(): StudioState {
  const initial = getInitialDemoState();
  saveDemoState(initial);
  return initial;
}
