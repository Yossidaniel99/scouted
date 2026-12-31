import { createHmac } from "node:crypto";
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


export const SOCIAL_PREVIEW_COOKIE = "exi_social_preview";
export const SOCIAL_PREVIEW_MAX_AGE = 7 * 24 * 3600;

export function socialPreviewCookieValue(): string {
  const token = socialApiToken();
  if (!token) return "";
  return createHmac("sha256", token).update("exchange-xi-social-preview-v1").digest("hex");
}

export function socialPreviewCookieMatches(value: string | null | undefined): boolean {
  const expected = socialPreviewCookieValue();
  if (!expected || !value) return false;
  return safeEqual(value, expected);
}

export function socialPreviewCookieAuthorized(request: Request): boolean {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === SOCIAL_PREVIEW_COOKIE) {
      return socialPreviewCookieMatches(part.slice(index + 1).trim());
    }
  }
  return false;
}
