import { isPlaceholderPhotoUrl, normalizeMediaUrl } from "../player-media";

const FETCH_MS = 900;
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
    const sharp = (await import("sharp")).default;
    const out = await sharp(buffer)
      .rotate()
      .resize(size, size, { fit: "cover", position: "top" })
      .jpeg({ quality: 72, mozjpeg: false })
      .toBuffer();
    return `data:image/jpeg;base64,${out.toString("base64")}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function sparklineDataUri(values: number[], color: string): string | null {
  if (values.length < 2) return null;
  const width = 560;
  const height = 150;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * (width - 4) + 2;
      const y = height - 4 - ((value - min) / span) * (height - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><polyline fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" points="${points}"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
