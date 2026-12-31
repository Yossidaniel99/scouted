/** Squad players younger than 15 or older than 45 are treated as unknown. */
export const MIN_PLAYER_AGE = 15;
export const MAX_PLAYER_AGE = 45;

/**
 * Neutral/conservative stand-in when age is unknown.
 * 24 is the model's reference peak and would inflate missing-age prices.
 * 27 is a typical squad age slightly past peak, so unknown ages do not get a youth premium.
 */
export const UNKNOWN_AGE_ASSUMPTION = 27;

export function isValidPlayerAge(age: unknown): age is number {
  return typeof age === "number" && Number.isInteger(age) && age >= MIN_PLAYER_AGE && age <= MAX_PLAYER_AGE;
}

export function parseIsoDate(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return value;
}

export function computeAgeFromBirthDate(
  birthDate: string | null | undefined,
  asOfDate: string,
): number | null {
  const birth = parseIsoDate(birthDate);
  const asOf = parseIsoDate(asOfDate.slice(0, 10));
  if (!birth || !asOf) return null;
  if (birth > asOf) return null;
  const [by, bm, bd] = birth.split("-").map(Number);
  const [ay, am, ad] = asOf.split("-").map(Number);
  let age = ay! - by!;
  if (am! < bm! || (am === bm && ad! < bd!)) age -= 1;
  return isValidPlayerAge(age) ? age : null;
}

/** Keep a sourced birth date only when it implies a valid squad age. */
export function sanitizeBirthDate(
  birthDate: string | null | undefined,
  asOfDate: string,
): string | null {
  const parsed = parseIsoDate(birthDate ?? null);
  if (!parsed) return null;
  return computeAgeFromBirthDate(parsed, asOfDate) == null ? null : parsed;
}

export function sanitizeApiAge(age: unknown): number | null {
  if (typeof age === "string" && /^-?\d+$/.test(age.trim())) {
    age = Number(age);
  }
  return isValidPlayerAge(age) ? age : null;
}

/**
 * Prefer age from a valid birth date. Fall back to a validated API age.
 * Never invent a birth date.
 */
export function resolvePlayerAge(input: {
  birthDate?: string | null;
  apiAge?: unknown;
  storedAge?: unknown;
  asOfDate: string;
}): number | null {
  const fromBirth = computeAgeFromBirthDate(input.birthDate, input.asOfDate);
  if (fromBirth != null) return fromBirth;
  const fromApi = sanitizeApiAge(input.apiAge);
  if (fromApi != null) return fromApi;
  return sanitizeApiAge(input.storedAge);
}

export function ageForValuation(age: number | null | undefined): number {
  return isValidPlayerAge(age) ? age : UNKNOWN_AGE_ASSUMPTION;
}

export function formatPlayerAge(age: number | null | undefined): string {
  return isValidPlayerAge(age) ? `${age}y` : "—";
}

export function dateOnly(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value).slice(0, 10);
  return parseIsoDate(text);
}
