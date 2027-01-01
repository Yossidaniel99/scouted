import { createHash, timingSafeEqual } from "node:crypto";

export function authSecret(): string {
  return (
    process.env.AUTH_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    "dev-only-exchange-xi-auth-secret"
  );
}

export function requestUsesHttps(request: Request): boolean {
  const authUrl = process.env.AUTH_URL?.trim() || process.env.NEXTAUTH_URL?.trim();
  if (authUrl) {
    try {
      return new URL(authUrl).protocol === "https:";
    } catch {
      // Fall through to the request URL.
    }
  }
  const forwarded = request.headers.get("x-forwarded-proto");
  if (forwarded) return forwarded.split(",")[0]?.trim() === "https";
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return process.env.NODE_ENV === "production";
  }
}

export function csrfCookieName(request: Request): string {
  return requestUsesHttps(request)
    ? "__Host-authjs.csrf-token"
    : "authjs.csrf-token";
}

export function authSessionCookieName(request: Request): string {
  return requestUsesHttps(request)
    ? "__Secure-authjs.session-token"
    : "authjs.session-token";
}

function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${name}=`)) continue;
    return decodeURIComponent(trimmed.slice(name.length + 1));
  }
  return null;
}

function hashesEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function verifyAuthCsrf(request: Request, bodyToken: unknown): boolean {
  if (typeof bodyToken !== "string" || bodyToken.length < 16) return false;
  const cookie = cookieValue(request, csrfCookieName(request));
  if (!cookie) return false;
  const [csrfToken, csrfTokenHash] = cookie.split("|");
  if (!csrfToken || !csrfTokenHash) return false;
  const expected = createHash("sha256")
    .update(`${csrfToken}${authSecret()}`)
    .digest("hex");
  if (!hashesEqual(csrfTokenHash, expected)) return false;
  const given = Buffer.from(bodyToken);
  const stored = Buffer.from(csrfToken);
  if (given.length !== stored.length) return false;
  return timingSafeEqual(given, stored);
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const renderClient = hops.at(-1);
    if (renderClient) return renderClient.slice(0, 128);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 128);
  return "unknown";
}
