"use client";

import { useState } from "react";

export function ShareBestCall({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);

  async function share() {
    try {
      if (navigator.share) {
        await navigator.share({ title, url, text: title });
        return;
      }
    } catch {
      // Fall through to copy.
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button type="button" className="lime-btn" onClick={() => void share()}>
      {copied ? "Link copied" : "Share"}
    </button>
  );
}
