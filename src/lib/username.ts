import { reservedNameError } from "./display-name";

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
export const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

const RESERVED_USERNAMES = new Set([
  "admin",
  "administrator",
  "support",
  "exchangexi",
  "exchange_xi",
  "exchange",
  "moderator",
  "mod",
  "root",
  "system",
  "help",
  "security",
  "staff",
  "owner",
  "null",
  "undefined",
  "guest",
  "api",
  "www",
  "signin",
  "signup",
  "login",
  "password",
]);

export type UsernameResult =
  | { ok: true; username: string; normalized: string }
  | { ok: false; error: string };

export function normalizeUsername(raw: string): string {
  return raw.trim();
}

export function usernameKey(raw: string): string {
  return normalizeUsername(raw).toLowerCase();
}

export function reservedUsernameError(raw: string): string | null {
  const key = usernameKey(raw);
  if (RESERVED_USERNAMES.has(key)) return "That username is reserved";
  const reserved = reservedNameError(raw);
  if (reserved) return reserved;
  return null;
}

export function validateUsername(raw: unknown): UsernameResult {
  if (typeof raw !== "string") {
    return { ok: false, error: "Enter a username" };
  }
  const username = normalizeUsername(raw);
  if (username.length < USERNAME_MIN || username.length > USERNAME_MAX) {
    return { ok: false, error: "Use 3–20 characters" };
  }
  if (!USERNAME_RE.test(username)) {
    return {
      ok: false,
      error: "Use letters, numbers, or underscores",
    };
  }
  const reserved = reservedUsernameError(username);
  if (reserved) return { ok: false, error: reserved };
  return { ok: true, username, normalized: username.toLowerCase() };
}
