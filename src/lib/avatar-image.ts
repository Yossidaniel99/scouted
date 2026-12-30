import sharp from "sharp";

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_SIZE = 256;
export const AVATAR_ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export type AvatarValidationError = {
  ok: false;
  error: string;
};

export type ProcessedAvatar = {
  ok: true;
  bytes: Buffer;
  contentType: "image/webp";
  width: number;
  height: number;
};

const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];
const WEBP_RIFF = [0x52, 0x49, 0x46, 0x46];

function startsWith(bytes: Buffer, magic: number[]): boolean {
  return magic.every((value, index) => bytes[index] === value);
}

export function sniffImageType(bytes: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length < 12) return null;
  if (startsWith(bytes, JPEG_MAGIC)) return "image/jpeg";
  if (startsWith(bytes, PNG_MAGIC)) return "image/png";
  if (
    startsWith(bytes, WEBP_RIFF) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export function validateAvatarUpload(input: {
  bytes: Buffer;
  declaredType?: string | null;
  size?: number;
}): AvatarValidationError | { ok: true; sniffed: "image/jpeg" | "image/png" | "image/webp" } {
  const size = input.size ?? input.bytes.length;
  if (size <= 0 || input.bytes.length <= 0) {
    return { ok: false, error: "Choose a photo to upload" };
  }
  if (size > AVATAR_MAX_BYTES || input.bytes.length > AVATAR_MAX_BYTES) {
    return { ok: false, error: "Photo must be 2 MB or smaller" };
  }
  const sniffed = sniffImageType(input.bytes);
  if (!sniffed) {
    return { ok: false, error: "Use a JPEG, PNG, or WebP photo" };
  }
  const declared = (input.declaredType ?? "").toLowerCase().split(";")[0]?.trim();
  if (declared && declared !== "application/octet-stream" && !AVATAR_ALLOWED_TYPES.has(declared)) {
    return { ok: false, error: "Use a JPEG, PNG, or WebP photo" };
  }
  if (declared && AVATAR_ALLOWED_TYPES.has(declared) && declared !== sniffed) {
    return { ok: false, error: "The file type does not match the photo" };
  }
  return { ok: true, sniffed };
}

export async function processAvatarUpload(input: {
  bytes: Buffer;
  declaredType?: string | null;
}): Promise<ProcessedAvatar | AvatarValidationError> {
  const valid = validateAvatarUpload(input);
  if (!valid.ok) return valid;
  try {
    const image = sharp(input.bytes, { failOn: "error", animated: false }).rotate();
    const meta = await image.metadata();
    if (!meta.width || !meta.height) {
      return { ok: false, error: "Could not read that photo" };
    }
    const bytes = await image
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: "cover", position: "centre" })
      .webp({ quality: 82 })
      .toBuffer();
    return {
      ok: true,
      bytes,
      contentType: "image/webp",
      width: AVATAR_SIZE,
      height: AVATAR_SIZE,
    };
  } catch {
    return { ok: false, error: "Could not process that photo" };
  }
}

export function generatedAvatarSvg(name: string, seed: string): string {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("")
    .slice(0, 2) || "XI";
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  const hue2 = (hue + 42) % 360;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256" role="img" aria-label="${escapeXml(name)}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="hsl(${hue} 70% 42%)"/>
      <stop offset="100%" stop-color="hsl(${hue2} 65% 22%)"/>
    </linearGradient>
  </defs>
  <rect width="256" height="256" rx="128" fill="url(#g)"/>
  <text x="128" y="148" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="92" font-weight="800" fill="#f4f7fb">${escapeXml(initials)}</text>
</svg>`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
