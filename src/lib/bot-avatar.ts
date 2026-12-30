import { hashSeed } from "./bot-roster";

const PALETTE = [
  ["#c8f542", "#14200a"],
  ["#7dd3fc", "#082032"],
  ["#f0c14a", "#2a2108"],
  ["#fb7185", "#2a0d14"],
  ["#c4b5fd", "#1b1430"],
  ["#5eead4", "#06241f"],
  ["#fdba74", "#2a1608"],
  ["#93c5fd", "#0b1730"],
] as const;

export function botAvatarSvg(seed: string, size = 64): string {
  const hash = hashSeed(seed || "bot");
  const pair = PALETTE[hash % PALETTE.length]!;
  const accent = PALETTE[(hash >>> 5) % PALETTE.length]![0];
  const tilt = (hash % 40) - 20;
  const eye = 18 + (hash % 6);
  const mouth = 38 + ((hash >>> 3) % 8);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" role="img" aria-label="Generated bot avatar">
  <rect width="64" height="64" rx="16" fill="${pair[1]}"/>
  <circle cx="32" cy="32" r="22" fill="${pair[0]}"/>
  <rect x="16" y="14" width="32" height="10" rx="4" fill="${accent}" transform="rotate(${tilt} 32 19)"/>
  <circle cx="24" cy="${eye + 8}" r="3.2" fill="${pair[1]}"/>
  <circle cx="40" cy="${eye + 8}" r="3.2" fill="${pair[1]}"/>
  <rect x="22" y="${mouth}" width="20" height="3.5" rx="1.7" fill="${pair[1]}"/>
  <text x="32" y="58" text-anchor="middle" font-size="8" font-family="sans-serif" font-weight="700" fill="${pair[0]}">BOT</text>
</svg>`;
}
