import { timingSafeEqual } from "node:crypto";

export function socialApiToken(): string {
  return process.env.SOCIAL_API_TOKEN?.trim() ?? "";
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function socialTokenFromRequest(request: Request): string {
  const header = request.headers.get("authorization")?.trim() ?? "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  const url = new URL(request.url);
  return url.searchParams.get("token")?.trim() ?? "";
}

export function socialRequestAuthorized(request: Request): boolean {
  const expected = socialApiToken();
  if (!expected) return false;
  const provided = socialTokenFromRequest(request);
  if (!provided) return false;
  return safeEqual(provided, expected);
}

export function socialTokenMatches(provided: string | null | undefined): boolean {
  const expected = socialApiToken();
  if (!expected) return false;
  const value = provided?.trim() ?? "";
  if (!value) return false;
  return safeEqual(value, expected);
}
