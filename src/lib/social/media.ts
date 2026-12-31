import { createHash } from "node:crypto";
import { API_FOOTBALL_PLACEHOLDER_SHA256 } from "../player-media";
import { isPlaceholderPhotoUrl, normalizeMediaUrl } from "../player-media";

const FETCH_MS = 2500;
const MAX_BYTES = 400_000;

export async function fetchCardImageDataUri(
  url: string | null | undefined,
  size: number,
): Promise<string | null> {
  const normalized = normalizeMediaUrl(url);
  if (!normalized || isPlaceholderPhotoUrl(normalized)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_MS);
  try {
    const response = await fetch(normalized, {
      signal: controller.signal,
      redirect: "follow",
      headers: { accept: "image/*" },
    });
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_BYTES) return null;
    if (
      buffer.byteLength <= 12_000 &&
      createHash("sha256").update(buffer).digest("hex") === API_FOOTBALL_PLACEHOLDER_SHA256
    ) return null;
    const sharp = (await import("sharp")).default;
    const out = await sharp(buffer)
      .rotate()
      .resize(size, size, { fit: "cover", position: "top" })
      .jpeg({ quality: 72, mozjpeg: false })
      .toBuffer();
    return `data:image/jpeg;base64,${out.toString("base64")}`;
  } catch (error) {
    console.warn("[social] card image fetch failed: " + (error instanceof Error ? error.message : String(error)));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function sparklineDataUri(values: number[], color: string): string | null {
  const clean = values.filter((value) => Number.isFinite(value) && value > 0);
  if (clean.length < 2) return null;
  const width = 560;
  const height = 150;
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const middle = (min + max) / 2;
  if ((max - min) / min < 0.01) return null;
  // Pad the vertical range and keep a minimum scale so small moves are not exaggerated.
  const span = Math.max((max - min) * 1.5, middle * 0.08);
  const low = middle - span / 2;
  const points = clean.map((value, index) => ({
    x: ((index / (clean.length - 1)) * (width - 12) + 6).toFixed(1),
    y: (height - 6 - ((value - low) / span) * (height - 12)).toFixed(1),
  }));
  const polyline = points.map((point) => point.x + "," + point.y).join(" ");
  const last = points[points.length - 1]!;
  const area = "6," + (height - 4) + " " + polyline + " " + (width - 6) + "," + (height - 4);
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">' +
    '<line x1="6" y1="' + (height - 4) + '" x2="' + (width - 6) + '" y2="' + (height - 4) + '" stroke="#242b38" stroke-width="2"/>' +
    '<polygon points="' + area + '" fill="' + color + '" fill-opacity="0.10"/>' +
    '<polyline fill="none" stroke="' + color + '" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" points="' + polyline + '"/>' +
    '<circle cx="' + last.x + '" cy="' + last.y + '" r="6" fill="' + color + '"/></svg>';
  return "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
}
