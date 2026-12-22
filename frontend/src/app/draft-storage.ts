// Storage can be unavailable even when cookies and network requests work.
export function readTab(key: string) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

export function writeTab(key: string, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch { /* The open session can still run in memory. */ }
}

const prefix = "exam:unsynced:";

export function draftKey(userId: string, sessionId: string) {
  return `${prefix}${userId}:${sessionId}`;
}

type LocalDraft = {
  answeredCount: number;
  questionId: string;
  optionIndex: number;
  expectedVersion: number;
  deadline: number;
};

function parse(raw: string): LocalDraft | null {
  try {
    const value = JSON.parse(raw);
    if (typeof value?.questionId === "string" && Number.isSafeInteger(value.answeredCount) && value.answeredCount >= 0 &&
        Number.isSafeInteger(value.optionIndex) && value.optionIndex >= 0 &&
        Number.isSafeInteger(value.expectedVersion) && value.expectedVersion >= 0 &&
        Number.isSafeInteger(value.deadline) && value.deadline > Date.now()) return value;
  } catch { /* Discard invalid cache entries. */ }
  return null;
}

export function discardDraft(key: string, raw: string) {
  try {
    // An older request may finish after another tab has changed the choice.
    if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
  } catch { /* Best effort when browser storage is disabled. */ }
}

export function readDraft(key: string) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const draft = parse(raw);
    if (draft) return { raw, draft };
    discardDraft(key, raw);
  } catch { /* No persistent storage. */ }
  return null;
}

export function hasUnsyncedDraft(userId: string) {
  try {
    return Object.keys(localStorage).some(key => key.startsWith(draftKey(userId, "")) && readDraft(key));
  } catch { return false; }
}

export function isAhead(draft: LocalDraft, answeredCount: number, version: number) {
  return draft.answeredCount > answeredCount || (draft.answeredCount === answeredCount && draft.expectedVersion > version);
}

export function writeDraft(key: string, draft: LocalDraft, previous?: string) {
  if (draft.deadline <= Date.now()) return;
  try {
    const current = readDraft(key);
    if (previous !== undefined && current?.raw !== previous) return;
    // A stale tab can still be showing an earlier question or draft version.
    if (current && isAhead(current.draft, draft.answeredCount, draft.expectedVersion)) return;
    const raw = JSON.stringify(draft);
    localStorage.setItem(key, raw);
    return raw;
  } catch { /* Use the in-memory queue instead. */ }
}

export function cleanDrafts(loggedOutUserId?: string) {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const raw = localStorage.getItem(key);
      if (raw !== null && (!parse(raw) || (loggedOutUserId && key.startsWith(draftKey(loggedOutUserId, ""))))) {
        discardDraft(key, raw);
      }
    }
  } catch { /* Storage is optional. */ }
}
