export const TARGET_BOT_COUNT = 300;

export const BOT_PERSONAS = [
  "wonderkid",
  "bluechip",
  "momentum",
  "contrarian",
  "value",
  "league",
  "form",
] as const;

export type BotPersona = (typeof BOT_PERSONAS)[number];

export type BotParams = {
  persona: BotPersona;
  dailyTradeLimit: number;
  cashReservePct: number;
  maxHoldings: number;
  buyBudgetPct: number;
  minPrice: number;
  maxPrice: number;
  ageMax: number | null;
  minRating: number | null;
  leagueId: number | null;
  sellGainPct: number;
};

const PREFIX = [
  "Amber", "North", "Quiet", "Rapid", "Lucky", "Iron", "Solar", "Mint", "Copper", "Velvet",
  "Nova", "Cedar", "Pixel", "Harbor", "Maple", "Frost", "Ember", "Cobalt", "Nimbus", "Pebble",
  "Saffron", "Onyx", "Willow", "Quartz", "Comet", "Drift", "Grove", "Lumen", "Marble", "Nectar",
  "Orbit", "Prairie", "Ridge", "Sable", "Timber", "Umber", "Vivid", "Wisp", "Yarrow", "Zephyr",
];

const SUFFIX = [
  "Scout", "Desk", "Book", "Lane", "Fox", "Owl", "Kite", "Pike", "Wren", "Hare",
  "Lynx", "Crow", "Moth", "Finch", "Otter", "Heron", "Badger", "Falcon", "Raven", "Marten",
];

const LEGACY_HANDLES = [
  "NorthBank",
  "LaMasia",
  "Wonderkid",
  "OldGuard",
  "ScoutBR",
  "PitchSide",
] as const;

const LEAGUE_IDS = [39, 140, 135, 78, 61] as const;

export function personaLabel(persona: string | null | undefined): string {
  switch (persona) {
    case "wonderkid":
      return "Wonderkid hunter";
    case "bluechip":
      return "Blue-chip buyer";
    case "momentum":
      return "Momentum trader";
    case "contrarian":
      return "Contrarian buyer";
    case "value":
      return "Value buyer";
    case "league":
      return "League specialist";
    case "form":
      return "Form chaser";
    default:
      return "Bot trader";
  }
}

export function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function unit(seed: number, salt: number): number {
  const mixed = Math.imul(seed ^ Math.imul(salt, 374761393), 668265263) >>> 0;
  return mixed / 4294967295;
}

function pick<T>(items: readonly T[], seed: number, salt: number): T {
  return items[Math.floor(unit(seed, salt) * items.length) % items.length]!;
}

export function buildBotHandles(count = TARGET_BOT_COUNT): string[] {
  const handles: string[] = [...LEGACY_HANDLES];
  const seen = new Set(handles.map((name) => name.toLowerCase()));
  let cursor = 0;
  while (handles.length < count) {
    const prefix = PREFIX[cursor % PREFIX.length]!;
    const suffix = SUFFIX[Math.floor(cursor / PREFIX.length) % SUFFIX.length]!;
    const serial = Math.floor(cursor / (PREFIX.length * SUFFIX.length));
    const raw = serial === 0 ? `${prefix}${suffix}` : `${prefix}${suffix}${serial}`;
    const handle = raw.slice(0, 16);
    cursor += 1;
    if (handle.length < 3) continue;
    const key = handle.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    handles.push(handle);
  }
  return handles.slice(0, count);
}

export function personaForIndex(index: number): BotPersona {
  return BOT_PERSONAS[index % BOT_PERSONAS.length]!;
}

export function buildBotParams(handle: string, persona: BotPersona): BotParams {
  const seed = hashSeed(`${handle}:${persona}`);
  const leagueId = persona === "league" ? pick(LEAGUE_IDS, seed, 11) : null;
  return {
    persona,
    dailyTradeLimit: 1 + Math.floor(unit(seed, 1) * 2),
    cashReservePct: 0.08 + unit(seed, 2) * 0.22,
    maxHoldings: 4 + Math.floor(unit(seed, 3) * 5),
    buyBudgetPct: 0.08 + unit(seed, 4) * 0.16,
    minPrice: persona === "bluechip" ? 40 + unit(seed, 5) * 30 : 1 + unit(seed, 5) * 8,
    maxPrice: persona === "wonderkid" ? 35 + unit(seed, 6) * 40 : 80 + unit(seed, 6) * 140,
    ageMax: persona === "wonderkid" ? 20 + Math.floor(unit(seed, 7) * 2) : null,
    minRating: persona === "form" ? 6.9 + unit(seed, 8) * 0.5 : null,
    leagueId,
    sellGainPct: 6 + unit(seed, 9) * 14,
  };
}

export function isBotPersona(value: string | null | undefined): value is BotPersona {
  return BOT_PERSONAS.includes(value as BotPersona);
}
