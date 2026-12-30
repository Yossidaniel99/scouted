function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export type CardTier = "bronze" | "silver" | "gold" | "icon";

/**
 * Display overall for the original Exchange XI collectible card.
 * Uses the published model value V (1 coin ≈ €1M-equivalent):
 *   overall = clamp(round(48 + 20 * log10(V)), 40, 99)
 * Season rating is the fallback when V is missing. This is not an EA/FIFA rating.
 */
export function cardOverall(input: {
  modelValue?: number | null;
  seasonRating?: number | null;
}): number {
  const value = input.modelValue;
  if (value != null && Number.isFinite(value) && value > 0) {
    return Math.round(clamp(48 + 20 * Math.log10(value), 40, 99));
  }
  const rating = input.seasonRating;
  if (rating != null && Number.isFinite(rating) && rating > 0) {
    return Math.round(clamp(rating * 10, 40, 99));
  }
  return 50;
}

export function cardTier(overall: number): CardTier {
  if (overall >= 90) return "icon";
  if (overall >= 80) return "gold";
  if (overall >= 70) return "silver";
  return "bronze";
}

export const CARD_TIER_STYLE: Record<
  CardTier,
  { frame: string; glow: string; ink: string; label: string }
> = {
  bronze: {
    frame: "linear-gradient(165deg, #c4894a 0%, #6b3d1e 42%, #3a2414 100%)",
    glow: "rgba(196, 137, 74, 0.35)",
    ink: "#f6e6d0",
    label: "Bronze",
  },
  silver: {
    frame: "linear-gradient(165deg, #e8eef5 0%, #8b97a8 45%, #3d4654 100%)",
    glow: "rgba(180, 196, 214, 0.32)",
    ink: "#f4f7fb",
    label: "Silver",
  },
  gold: {
    frame: "linear-gradient(165deg, #f3d27a 0%, #c49a2a 42%, #6a4e12 100%)",
    glow: "rgba(240, 193, 74, 0.38)",
    ink: "#fff6d8",
    label: "Gold",
  },
  icon: {
    frame: "linear-gradient(165deg, #e9ff8a 0%, #c8f542 38%, #3d5a10 100%)",
    glow: "rgba(200, 245, 66, 0.4)",
    ink: "#14200a",
    label: "Icon",
  },
};
