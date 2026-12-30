export type CardTier = "bronze" | "silver" | "gold" | "icon";

/** Frame tier from Exchange XI Value in coins (1 coin = €1M play money). */
export function cardTierFromValue(modelValue: number | null | undefined): CardTier {
  const value = modelValue ?? 0;
  if (value >= 100) return "icon";
  if (value >= 40) return "gold";
  if (value >= 15) return "silver";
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
