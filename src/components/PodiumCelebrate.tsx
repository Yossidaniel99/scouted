"use client";

import { useEffect } from "react";
import { celebrate } from "@/components/CelebrationHost";

export function PodiumCelebrate({
  seasonId,
  onPodium,
}: {
  seasonId: number;
  onPodium: boolean;
}) {
  useEffect(() => {
    if (!onPodium) return;
    const key = `xi-podium-${seasonId}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    celebrate("Season podium");
  }, [seasonId, onPodium]);
  return null;
}
