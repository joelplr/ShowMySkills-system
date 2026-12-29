export const GUEST_DECISIONS_STORAGE_KEY = "showmyskills:guest-internship-decisions:v1";
export const GUEST_DECISIONS_SCHEMA_VERSION = 1;
export const LAST_ACCOUNT_STORAGE_KEY = "showmyskills:last-account-id:v1";
export const RETURN_CARD_STORAGE_KEY = "showmyskills:internships-return-card:v1";

function getDefaultLocalStorage() {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function getDefaultSessionStorage() {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function normalizeGuestDecision(action) {
  const normalized = String(action || "").trim().toLowerCase();
  if (normalized === "accepted" || normalized === "accept" || normalized === "right") {
    return "accepted";
  }
  if (
    normalized === "rejected" ||
    normalized === "reject" ||
    normalized === "skipped" ||
    normalized === "skip" ||
    normalized === "left"
  ) {
    return "rejected";
  }
  return null;
}

export function isGuestDecisionAction(action) {
  return normalizeGuestDecision(action) !== null;
}

function sanitizeStoredEntries(rawEntries) {
  if (!Array.isArray(rawEntries)) return [];
  const byId = new Map();

  for (const entry of rawEntries) {
    if (!entry || typeof entry !== "object") continue;
    const internshipId = String(entry.internshipId || "").trim();
    const decision = normalizeGuestDecision(entry.decision);
    if (!internshipId || !decision) continue;
    const rawTs = Number(entry.timestamp);
    const timestamp = Number.isFinite(rawTs) && rawTs > 0 ? rawTs : 0;

    const existing = byId.get(internshipId);
    if (!existing || timestamp >= existing.timestamp) {
      // Store only the minimal required fields
      byId.set(internshipId, { internshipId, decision, timestamp });
    }
  }

  return [...byId.values()];
}

export function loadGuestDecisions(storage = getDefaultLocalStorage()) {
  if (!storage || typeof storage.getItem !== "function") return [];
  try {
    const raw = storage.getItem(GUEST_DECISIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return [];
    if (parsed.version !== GUEST_DECISIONS_SCHEMA_VERSION) return [];
    return sanitizeStoredEntries(parsed.decisions);
  } catch {
    return [];
  }
}

export function saveGuestDecision(
  internshipId,
  action,
  { storage = getDefaultLocalStorage(), timestamp = Date.now() } = {}
) {
  const id = String(internshipId || "").trim();
  const decision = normalizeGuestDecision(action);
  const current = loadGuestDecisions(storage);
  if (!id || !decision) return current;

  const ts = Number(timestamp);
  const safeTimestamp = Number.isFinite(ts) && ts > 0 ? ts : Date.now();
  const next = sanitizeStoredEntries([
    ...current.filter((entry) => entry.internshipId !== id),
    { internshipId: id, decision, timestamp: safeTimestamp },
  ]);

  if (storage && typeof storage.setItem === "function") {
    try {
      storage.setItem(
        GUEST_DECISIONS_STORAGE_KEY,
        JSON.stringify({
          version: GUEST_DECISIONS_SCHEMA_VERSION,
          decisions: next,
        })
      );
    } catch {
      // Ignore quota/storage errors so guest UX keeps working in-memory
    }
  }

  return next;
}

export function clearGuestDecisions(storage = getDefaultLocalStorage()) {
  if (!storage || typeof storage.removeItem !== "function") return;
  try {
    storage.removeItem(GUEST_DECISIONS_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function getGuestDecisionIdSet(storage = getDefaultLocalStorage()) {
  return new Set(loadGuestDecisions(storage).map((entry) => entry.internshipId));
}

export function filterOutGuestDecisions(items = [], storage = getDefaultLocalStorage()) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const decidedIds = getGuestDecisionIdSet(storage);
  if (decidedIds.size === 0) return list;

  return list.filter((item) => {
    const id = String(item?.id ?? item?._id ?? "").trim();
    return id && !decidedIds.has(id);
  });
}

export function getLastAccountId(storage = getDefaultLocalStorage()) {
  if (!storage || typeof storage.getItem !== "function") return null;
  try {
    const value = String(storage.getItem(LAST_ACCOUNT_STORAGE_KEY) || "").trim();
    return value || null;
  } catch {
    return null;
  }
}

export function recordLastAccountId(userId, storage = getDefaultLocalStorage()) {
  const id = String(userId || "").trim();
  if (!id || !storage || typeof storage.setItem !== "function") return;
  try {
    storage.setItem(LAST_ACCOUNT_STORAGE_KEY, id);
  } catch {
    // Ignore storage access errors
  }
}

export function needsGuestImportConfirmation({
  lastAccountId,
  currentUserId,
  decisionCount,
} = {}) {
  const prev = String(lastAccountId || "").trim();
  const current = String(currentUserId || "").trim();
  const count = Number(decisionCount || 0);
  return Boolean(prev && current && prev !== current && count > 0);
}

export function saveReturnInternshipId(internshipId, storage = getDefaultSessionStorage()) {
  const id = String(internshipId || "").trim();
  if (!id || !storage || typeof storage.setItem !== "function") return;
  try {
    storage.setItem(RETURN_CARD_STORAGE_KEY, id);
  } catch {
    // Ignore storage access errors
  }
}

export function consumeReturnInternshipId(storage = getDefaultSessionStorage()) {
  if (!storage || typeof storage.getItem !== "function") return null;
  try {
    const value = String(storage.getItem(RETURN_CARD_STORAGE_KEY) || "").trim();
    if (typeof storage.removeItem === "function") {
      storage.removeItem(RETURN_CARD_STORAGE_KEY);
    }
    return value || null;
  } catch {
    return null;
  }
}

export function prioritizeReturnCard(cards = [], returnInternshipId = "") {
  const list = Array.isArray(cards) ? cards : [];
  const targetId = String(returnInternshipId || "").trim();
  if (!targetId || list.length <= 1) return list;

  const index = list.findIndex((card) => String(card?.id ?? card?._id ?? "") === targetId);
  if (index <= 0) return list;

  return [list[index], ...list.slice(0, index), ...list.slice(index + 1)];
}

export function sanitizeReturnPath(rawPath) {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/")) return null;
  if (trimmed.startsWith("//")) return null;
  if (trimmed.includes("\\")) return null;
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  return trimmed;
}

export function buildLoginUrlWithReturn(returnTo, basePath = "/login") {
  const safePath = sanitizeReturnPath(returnTo);
  if (!safePath) return basePath;
  const separator = basePath.includes("?") ? "&" : "?";
  return `${basePath}${separator}returnTo=${encodeURIComponent(safePath)}`;
}

export async function syncGuestDecisionsToAccount({
  storage = getDefaultLocalStorage(),
  currentUserId,
  syncFn,
  confirmed = false,
} = {}) {
  const decisions = loadGuestDecisions(storage);
  if (decisions.length === 0) {
    return {
      status: "empty",
      synced: 0,
      alreadyRecorded: 0,
      ignored: 0,
      remaining: [],
    };
  }

  const lastAccountId = getLastAccountId(storage);
  if (
    !confirmed &&
    needsGuestImportConfirmation({
      lastAccountId,
      currentUserId,
      decisionCount: decisions.length,
    })
  ) {
    return {
      status: "needs_confirmation",
      lastAccountId,
      decisions,
      remaining: decisions,
    };
  }

  if (typeof syncFn !== "function") {
    return {
      status: "error",
      error: "Sync handler is unavailable.",
      remaining: decisions,
    };
  }

  try {
    const response = await syncFn(decisions);
    if (!response || response.success !== true) {
      return {
        status: "error",
        error: response?.message || "We couldn't sync your saved decisions. Please try again.",
        remaining: decisions,
      };
    }

    // Clear only after the server confirms success.
    clearGuestDecisions(storage);
    recordLastAccountId(currentUserId, storage);

    return {
      status: "synced",
      synced: Number(response.data?.synced || 0),
      alreadyRecorded: Number(response.data?.alreadyRecorded || 0),
      ignored: Number(response.data?.ignored || 0),
      eligibility: response.eligibility || null,
      remaining: [],
    };
  } catch (error) {
    return {
      status: "error",
      error: error?.message || "We couldn't sync your saved decisions. Please try again.",
      remaining: decisions,
    };
  }
}
