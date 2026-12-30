"use client";

import { useState } from "react";

export function PlayerAvatar({
  initials,
  clubColor,
  name,
  shirtNumber,
  photoUrl,
  showMedia = false,
  size = 44,
}: {
  initials: string;
  clubColor: string;
  name?: string;
  shirtNumber?: number | null;
  photoUrl?: string | null;
  showMedia?: boolean;
  size?: number;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const useImage = showMedia && Boolean(photoUrl) && !imgFailed;

  return (
    <div
      style={{
        position: "relative",
        width: size,
        height: size,
        flex: "0 0 auto",
      }}
    >
      {useImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photoUrl!}
          alt={name ?? initials}
          width={size}
          height={size}
          loading="lazy"
          onError={() => setImgFailed(true)}
          style={{
            width: size,
            height: size,
            borderRadius: "50%",
            objectFit: "cover",
            background: "#11151d",
            border: `2px solid ${clubColor}`,
            display: "block",
          }}
        />
      ) : (
        <div
          aria-hidden
          style={{
            width: size,
            height: size,
            borderRadius: "50%",
            background: `linear-gradient(160deg, ${clubColor}, #11151d)`,
            color: "white",
            display: "grid",
            placeItems: "center",
            fontWeight: 800,
            fontSize: size * 0.32,
            letterSpacing: "-0.04em",
            border: "1px solid rgba(255,255,255,0.14)",
          }}
        >
          {initials}
        </div>
      )}
      {shirtNumber != null && (
        <span
          style={{
            position: "absolute",
            right: -3,
            bottom: -3,
            minWidth: Math.max(16, Math.round(size * 0.38)),
            height: Math.max(16, Math.round(size * 0.38)),
            padding: "0 3px",
            borderRadius: 999,
            background: "#0d1117",
            color: "#e6edf3",
            border: "1px solid rgba(255,255,255,0.22)",
            fontSize: Math.max(9, Math.round(size * 0.21)),
            fontWeight: 800,
            display: "grid",
            placeItems: "center",
            lineHeight: 1,
          }}
        >
          {shirtNumber}
        </span>
      )}
    </div>
  );
}
