export function TraderAvatar({
  nickname,
  isBot,
  avatarSeed,
  size = 36,
}: {
  nickname: string;
  isBot: boolean;
  avatarSeed?: string | null;
  size?: number;
}) {
  if (isBot) {
    const seed = encodeURIComponent(avatarSeed || nickname);
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`/api/bot-avatar/${seed}`}
        alt={`${nickname} generated bot avatar`}
        width={size}
        height={size}
        style={{
          width: size,
          height: size,
          borderRadius: 12,
          display: "block",
          background: "#11151d",
        }}
      />
    );
  }

  const initials = nickname.slice(0, 2).toUpperCase();
  return (
    <div
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: 12,
        background: "linear-gradient(160deg, #314016, #11151d)",
        color: "var(--lime)",
        display: "grid",
        placeItems: "center",
        fontWeight: 800,
        fontSize: size * 0.32,
      }}
    >
      {initials}
    </div>
  );
}
