export function botsEnabled(): boolean {
  const raw = process.env.BOTS_ENABLED?.trim().toLowerCase() ?? "";
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") return false;
  return true;
}

export const BOT_BADGE_EXPLANATION =
  "BOT — a computer-controlled rival, not a real person. It started with €10M play money (10 coins at €1M per coin) and trades fractional shares at the same published prices and limits as human scouts. Bot trades do not move prices.";
