/** API-Football serves this generic silhouette when a player has no real headshot. */
export const API_FOOTBALL_PLACEHOLDER_PHOTO =
  "https://media.api-sports.io/football/players/0.png";

/** SHA-256 of the official API-Football placeholder PNG (players/0.png). */
export const API_FOOTBALL_PLACEHOLDER_SHA256 =
  "2ff7d52a628fce5d954c58480dde4e47396db4bb405b7b7d6a6567134bf86422";

export function normalizeMediaUrl(url: string | null | undefined): string | null {
  const trimmed = url?.trim() ?? "";
  return trimmed ? trimmed : null;
}

export function isPlaceholderPhotoUrl(url: string | null | undefined): boolean {
  const normalized = normalizeMediaUrl(url);
  if (!normalized) return true;
  const lower = normalized.toLowerCase();
  if (lower.includes("placeholder") || lower.includes("no-photo") || lower.includes("nophoto")) {
    return true;
  }
  return /\/players\/0\.png(?:[?#]|$)/.test(lower);
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function photoResponseIsPlaceholder(response: Response): Promise<boolean> {
  if (!response.ok) return true;
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength === 0) return true;
  // The official placeholder is a small grey silhouette PNG (~5 KB).
  if (buffer.byteLength > 12_000) return false;
  const hash = await sha256Hex(buffer);
  return hash === API_FOOTBALL_PLACEHOLDER_SHA256;
}
