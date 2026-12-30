import type { Player } from "@/lib/players";

export function PlayerAvatar({
  player,
  size = 44,
}: {
  player: Player;
  size?: number;
}) {
  return (
    <div
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: `linear-gradient(160deg, ${player.clubColor}, #11151d)`,
        color: "white",
        display: "grid",
        placeItems: "center",
        fontWeight: 800,
        fontSize: size * 0.32,
        letterSpacing: "-0.04em",
        flex: "0 0 auto",
        border: "1px solid rgba(255,255,255,0.12)",
      }}
    >
      {player.initials}
    </div>
  );
}
