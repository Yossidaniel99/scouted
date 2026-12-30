import { BOT_BADGE_EXPLANATION } from "@/lib/bots-enabled";

export function BotBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      title={BOT_BADGE_EXPLANATION}
      className="chip"
      style={{
        minHeight: compact ? 22 : 26,
        padding: compact ? "0 7px" : "0 8px",
        fontSize: compact ? 10 : 11,
        fontWeight: 800,
        letterSpacing: "0.06em",
        color: "var(--gold)",
        borderColor: "#3a3320",
      }}
    >
      BOT
    </span>
  );
}
