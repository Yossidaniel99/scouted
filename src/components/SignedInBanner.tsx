"use client";

import { useEffect, useState } from "react";

export function SignedInBanner({
  signedIn,
  label,
}: {
  signedIn: boolean;
  label: string | null;
}) {
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn || !label) return;
    const params = new URLSearchParams(window.location.search);
    const stored = sessionStorage.getItem("xi-signed-in");
    if (params.get("signedIn") === "1" || stored) {
      setText(`Signed in as ${stored || label}`);
      sessionStorage.removeItem("xi-signed-in");
    }
  }, [signedIn, label]);

  if (!text) return null;
  return (
    <p className="up" style={{ margin: "8px 16px 0", fontSize: 13, fontWeight: 700 }}>
      {text}
    </p>
  );
}
