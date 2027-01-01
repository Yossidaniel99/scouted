import { buildBotHandles } from "./bot-roster";

const DISPLAY_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{1,22}[A-Za-z0-9]$|^[A-Za-z0-9]{3}$/;
const RESERVED_BOT_NAMES = new Set(
  buildBotHandles().map((name) => name.toLowerCase()),
);

const BLOCKED = [
  "fuck",
  "shit",
  "bitch",
  "asshole",
  "bastard",
  "cunt",
  "dick",
  "piss",
  "slut",
  "whore",
  "nigger",
  "nigga",
  "faggot",
  "retard",
  "rape",
  "nazi",
  "hitler",
  "porn",
  "sex",
];

export const DISPLAY_NAME_MIN = 3;
export const DISPLAY_NAME_MAX = 24;
export const NAME_CHANGE_LIMIT = 3;
export const NAME_CHANGE_WINDOW_MS = 24 * 60 * 60 * 1000;

export type DisplayNameResult =
  | { ok: true; displayName: string; normalized: string }
  | { ok: false; error: string };

export function normalizeDisplayName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export function displayNameKey(raw: string): string {
  return normalizeDisplayName(raw).toLowerCase();
}

function containsBlockedTerm(normalized: string): boolean {
  const compact = normalized.toLowerCase().replace(/[^a-z0-9]/g, "");
  return BLOCKED.some((term) => compact.includes(term));
}

export function hasBotTag(raw: string): boolean {
  const spaced = raw.trim().replace(/[^A-Za-z0-9]+/g, " ");
  return /\bbot\b/i.test(spaced);
}

export function isReservedBotName(raw: string): boolean {
  const key = displayNameKey(raw).replace(/[^a-z0-9]/g, "");
  if (!key) return false;
  if (RESERVED_BOT_NAMES.has(key)) return true;
  return RESERVED_BOT_NAMES.has(displayNameKey(raw));
}

export function reservedNameError(raw: string): string | null {
  if (hasBotTag(raw)) return "Names cannot use a BOT tag";
  if (isReservedBotName(raw)) return "That name is reserved for a bot trader";
  return null;
}

export function validateDisplayName(raw: unknown): DisplayNameResult {
  if (typeof raw !== "string") {
    return { ok: false, error: "Enter a display name" };
  }
  const displayName = normalizeDisplayName(raw);
  if (displayName.length < DISPLAY_NAME_MIN || displayName.length > DISPLAY_NAME_MAX) {
    return { ok: false, error: "Use 3–24 characters" };
  }
  if (!DISPLAY_NAME_RE.test(displayName)) {
    return {
      ok: false,
      error: "Use letters, numbers, spaces, hyphens, or underscores",
    };
  }
  if (containsBlockedTerm(displayName)) {
    return { ok: false, error: "That name is not allowed" };
  }
  const reserved = reservedNameError(displayName);
  if (reserved) return { ok: false, error: reserved };
  return {
    ok: true,
    displayName,
    normalized: displayName.toLowerCase(),
  };
}

export function displayNameWasCustomized(input: {
  displayName: string;
  nickname: string;
  nameChangedAt?: string | Date | null;
}): boolean {
  if (input.nameChangedAt) return true;
  return displayNameKey(input.displayName) !== displayNameKey(input.nickname);
}

export function nicknameFromDisplayName(displayName: string): string {
  const slug = displayName.replace(/[^A-Za-z0-9_]/g, "").slice(0, 16);
  if (slug.length >= 3) return slug;
  return `scout${Math.floor(Math.random() * 900 + 100)}`;
}
