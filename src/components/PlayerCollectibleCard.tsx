"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { CARD_TIER_STYLE, cardTierFromValue } from "@/lib/card-rating";
import { cardAverageLabel } from "@/lib/form-rank";
import {
  isPlaceholderPhotoUrl,
  normalizeMediaUrl,
  photoResponseIsPlaceholder,
} from "@/lib/player-media";

export type CollectibleCardPlayer = {
  name: string;
  shortName?: string;
  initials: string;
  position: string;
  flag?: string | null;
  nationality?: string | null;
  club: string;
  clubShort?: string;
  clubColor: string;
  clubLogoUrl?: string | null;
  photoUrl?: string | null;
  shirtNumber?: number | null;
  modelValue?: number | null;
  seasonRating?: number | null;
  seasonMinutes?: number | null;
  seasonGoals?: number | null;
  seasonAssists?: number | null;
  recentAvgRating?: number | null;
  recentGamesCount?: number;
  recentMinutes?: number;
};

const CARD_CLIP = "polygon(8% 0, 92% 0, 100% 7%, 100% 86%, 50% 100%, 0 86%, 0 7%)";

export function PlayerCollectibleCard({
  player,
  showMedia = false,
  variant = "hero",
}: {
  player: CollectibleCardPlayer;
  showMedia?: boolean;
  variant?: "hero" | "compact";
}) {
  const average = cardAverageLabel({
    recentAvgRating: player.recentAvgRating,
    recentGamesCount: player.recentGamesCount ?? 0,
    recentMinutes: player.recentMinutes ?? 0,
  });
  const tier = cardTierFromValue(player.modelValue);
  const style = CARD_TIER_STYLE[tier];
  const compact = variant === "compact";
  const width = compact ? 66 : 240;
  const height = compact ? 104 : 356;
  const photoUrl = showMedia ? normalizeMediaUrl(player.photoUrl) : null;
  const logoUrl = showMedia ? normalizeMediaUrl(player.clubLogoUrl) : null;

  return (
    <div
      className="xi-card"
      data-tier={tier}
      data-variant={variant}
      data-media={showMedia ? "on" : "off"}
      style={{
        width,
        height,
        position: "relative",
        flex: "0 0 auto",
        filter: `drop-shadow(0 10px 18px ${style.glow})`,
      }}
      aria-label={`${player.name} card, average rating ${average}`}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          clipPath: CARD_CLIP,
          background: style.frame,
          padding: compact ? 2 : 3,
        }}
      >
        <div
          style={{
            height: "100%",
            clipPath: CARD_CLIP,
            background: `linear-gradient(180deg, ${player.clubColor} 0%, #10141c 48%, #0a0d12 100%)`,
            color: "white",
            position: "relative",
            overflow: "hidden",
          }}
        >
          <div
            aria-hidden
            style={{
              position: "absolute",
              inset: 0,
              background:
                "linear-gradient(115deg, rgba(255,255,255,0.16) 0%, transparent 30%, transparent 72%, rgba(255,255,255,0.07) 100%)",
            }}
          />

          <div
            style={{
              position: "absolute",
              top: compact ? 6 : 12,
              left: compact ? 7 : 12,
              display: "grid",
              justifyItems: "center",
              lineHeight: 1,
              zIndex: 3,
            }}
          >
            <span
              title="AVG is the average match rating from recent games."
              style={{
                fontSize: compact ? 7 : 10,
                fontWeight: 800,
                letterSpacing: "0.08em",
                opacity: 0.85,
              }}
            >
              AVG
            </span>
            <strong
              title="AVG is the average match rating from recent games."
              style={{
                fontSize: compact ? 16 : 32,
                letterSpacing: "-0.06em",
                color: "#fff",
                textShadow: "0 1px 8px rgba(0,0,0,0.65)",
              }}
            >
              {average}
            </strong>
            <span style={{ fontSize: compact ? 8 : 12, fontWeight: 800, marginTop: 2 }}>
              {player.position}
            </span>
            {!compact && (
              <span style={{ fontSize: 16, marginTop: 4 }} title={player.nationality ?? undefined}>
                {player.flag || "🏳️"}
              </span>
            )}
          </div>

          {logoUrl && (
            <ClubLogo
              src={logoUrl}
              size={compact ? 16 : 30}
              style={{
                position: "absolute",
                top: compact ? 6 : 12,
                right: compact ? 6 : 12,
                zIndex: 3,
              }}
            />
          )}

          <CardPortrait
            initials={player.initials}
            clubColor={player.clubColor}
            photoUrl={photoUrl}
            compact={compact}
          />

          {!compact && (
            <div
              style={{
                position: "absolute",
                left: 14,
                right: 14,
                bottom: 40,
                textAlign: "center",
                zIndex: 3,
              }}
            >
              <div
                style={{
                  fontWeight: 800,
                  fontSize: 15,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  textShadow: "0 1px 8px rgba(0,0,0,0.55)",
                }}
              >
                {player.name}
              </div>
              <div style={{ fontSize: 12, marginTop: 2, color: "rgba(255,255,255,0.8)" }}>
                {player.club}
                {player.shirtNumber != null ? ` · #${player.shirtNumber}` : ""}
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, 1fr)",
                  gap: 4,
                  marginTop: 8,
                }}
              >
                <MiniStat label="MIN" value={player.seasonMinutes != null ? String(player.seasonMinutes) : "—"} />
                <MiniStat label="G" value={player.seasonGoals != null ? String(player.seasonGoals) : "—"} />
                <MiniStat label="A" value={player.seasonAssists != null ? String(player.seasonAssists) : "—"} />
                <MiniStat
                  label="RTG"
                  value={player.seasonRating != null ? player.seasonRating.toFixed(1) : "—"}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        background: "rgba(0,0,0,0.34)",
        borderRadius: 6,
        padding: "3px 0",
      }}
    >
      <div style={{ fontSize: 9, opacity: 0.72, fontWeight: 700 }}>{label}</div>
      <div style={{ fontSize: 12, fontWeight: 800 }}>{value}</div>
    </div>
  );
}

function ClubLogo({
  src,
  size,
  style,
}: {
  src: string;
  size: number;
  style?: CSSProperties;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <span
      style={{
        ...style,
        width: size,
        height: size,
        borderRadius: 999,
        background: "rgba(255,255,255,0.94)",
        display: "grid",
        placeItems: "center",
        boxShadow: "0 1px 6px rgba(0,0,0,0.28)",
        overflow: "hidden",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        width={size - 6}
        height={size - 6}
        onError={() => setFailed(true)}
        style={{
          width: size - 6,
          height: size - 6,
          objectFit: "contain",
          display: "block",
        }}
      />
    </span>
  );
}

function CardPortrait({
  initials,
  clubColor,
  photoUrl,
  compact,
}: {
  initials: string;
  clubColor: string;
  photoUrl: string | null;
  compact: boolean;
}) {
  const [photoState, setPhotoState] = useState<"pending" | "ready" | "fallback">(
    photoUrl && !isPlaceholderPhotoUrl(photoUrl) ? "pending" : "fallback",
  );
  const size = compact ? 34 : 148;

  useEffect(() => {
    if (!photoUrl || isPlaceholderPhotoUrl(photoUrl)) {
      setPhotoState("fallback");
      return;
    }
    let cancelled = false;
    setPhotoState("pending");
    void (async () => {
      try {
        const response = await fetch(photoUrl, { mode: "cors" });
        const placeholder = await photoResponseIsPlaceholder(response);
        if (!cancelled) setPhotoState(placeholder ? "fallback" : "ready");
      } catch {
        if (!cancelled) setPhotoState("fallback");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [photoUrl]);

  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        top: compact ? 48 : 58,
        transform: "translateX(-50%)",
        width: size,
        height: size,
        zIndex: 2,
      }}
    >
      {photoState === "ready" && photoUrl ? (
        <div
          style={{
            width: size,
            height: size,
            borderRadius: "50%",
            overflow: "hidden",
            background: "#d7dbe2",
            border: compact ? "1.5px solid rgba(255,255,255,0.55)" : "2px solid rgba(255,255,255,0.5)",
            boxShadow: "0 8px 18px rgba(0,0,0,0.35)",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photoUrl}
            alt=""
            width={size}
            height={size}
            onError={() => setPhotoState("fallback")}
            style={{
              width: size,
              height: size,
              objectFit: "cover",
              objectPosition: "center 18%",
              display: "block",
              transform: compact ? "scale(1.12)" : "scale(1.08)",
              transformOrigin: "center 20%",
            }}
          />
        </div>
      ) : (
        <SilhouetteAvatar
          initials={initials}
          clubColor={clubColor}
          size={size}
          compact={compact}
        />
      )}
    </div>
  );
}

function SilhouetteAvatar({
  initials,
  clubColor,
  size,
  compact,
}: {
  initials: string;
  clubColor: string;
  size: number;
  compact: boolean;
}) {
  return (
    <div
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: `radial-gradient(circle at 50% 28%, ${clubColor}, #0c1016 74%)`,
        display: "grid",
        placeItems: "center",
        position: "relative",
        overflow: "hidden",
        border: compact ? "1.5px solid rgba(255,255,255,0.35)" : "2px solid rgba(255,255,255,0.28)",
      }}
    >
      <svg viewBox="0 0 80 80" width={size} height={size} style={{ position: "absolute", inset: 0, opacity: 0.55 }}>
        <circle cx="40" cy="28" r="13" fill="rgba(255,255,255,0.55)" />
        <path d="M16 70c4-16 14-24 24-24s20 8 24 24" fill="rgba(255,255,255,0.45)" />
      </svg>
      <strong
        style={{
          position: "relative",
          fontSize: compact ? 12 : 28,
          letterSpacing: "-0.04em",
          textShadow: "0 1px 8px rgba(0,0,0,0.45)",
        }}
      >
        {initials}
      </strong>
    </div>
  );
}
