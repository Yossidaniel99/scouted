import type { SocialFacts } from "./types";

/** Deterministic fixture facts for template tests and sample copy. Not live DB rows. */
export const FIXTURE_DATE = "2026-12-31";
export const FIXTURE_AS_OF = "2026-12-31T18:00:00.000Z";

export const FIXTURE_FACTS: SocialFacts = {
  date: FIXTURE_DATE,
  dataAsOf: FIXTURE_AS_OF,
  movers: {
    risers: [
      { playerId: "haaland", name: "Erling Haaland", shortName: "Haaland", changePct: 4.2, price: 188.2, priceDate: FIXTURE_DATE },
      { playerId: "saka", name: "Bukayo Saka", shortName: "Saka", changePct: 3.1, price: 128.5, priceDate: FIXTURE_DATE },
      { playerId: "palmer", name: "Cole Palmer", shortName: "Palmer", changePct: 2.8, price: 112.4, priceDate: FIXTURE_DATE },
    ],
    fallers: [
      { playerId: "kane", name: "Harry Kane", shortName: "Kane", changePct: -3.5, price: 84.1, priceDate: FIXTURE_DATE },
      { playerId: "foden", name: "Phil Foden", shortName: "Foden", changePct: -2.4, price: 96.0, priceDate: FIXTURE_DATE },
      { playerId: "pedri", name: "Pedri", shortName: "Pedri", changePct: -2.1, price: 91.3, priceDate: FIXTURE_DATE },
    ],
  },
  inForm: {
    playerId: "yamal",
    name: "Lamine Yamal",
    shortName: "Yamal",
    avgRating: 8.42,
    minutes: 438,
    goals: 3,
    assists: 2,
    games: 5,
    fromDate: "2026-12-06",
    toDate: "2026-12-28",
    price: 168.4,
    changePct: 1.2,
  },
  bought: {
    playerId: "bellingham",
    name: "Jude Bellingham",
    shortName: "Bellingham",
    fromDate: "2026-12-01",
    toDate: "2026-12-31",
    fromPrice: 140.0,
    toPrice: 158.2,
    changePct: 13.0,
    includesReconstruction: false,
  },
  wonderkid: {
    playerId: "dowman",
    name: "Max Dowman",
    shortName: "Dowman",
    age: 16,
    minutes: 412,
    price: 13.8,
    targetPrice: 18.6,
    asOf: FIXTURE_DATE,
  },
  postMatch: [
    {
      playerId: "mbappe",
      name: "Kylian Mbappe",
      shortName: "Mbappe",
      changePct: 5.1,
      rating: 8.7,
      minutes: 90,
      matchDate: FIXTURE_DATE,
      fixtureLabel: "Real Madrid vs Sevilla",
      price: 172.5,
    },
  ],
  leaderboard: {
    seasonId: 12,
    periodKey: "2026-W52",
    closed: true,
    rows: [
      { rank: 1, nickname: "ScoutKing", displayName: "ScoutKing", isBot: false, returnPct: 8.4 },
      { rank: 2, nickname: "PitchIQ", displayName: "PitchIQ", isBot: false, returnPct: 6.1 },
      { rank: 3, nickname: "XIHunter", displayName: "XIHunter", isBot: false, returnPct: 5.02 },
    ],
  },
  poll: {
    playerId: "vinicius",
    name: "Vinicius Junior",
    shortName: "Vinicius",
    volume7d: 42.5,
    price: 165.0,
    changePct: 0.8,
  },
  milestone: {
    playerId: "musiala",
    name: "Jamal Musiala",
    shortName: "Musiala",
    holders: 42,
    price: 121.0,
  },
  marketStat: {
    tradesToday: 312,
    date: FIXTURE_DATE,
  },
};

export const EMPTY_FACTS: SocialFacts = {
  date: FIXTURE_DATE,
  dataAsOf: FIXTURE_AS_OF,
  movers: null,
  inForm: null,
  bought: null,
  wonderkid: null,
  postMatch: null,
  leaderboard: null,
  poll: null,
  milestone: null,
  marketStat: null,
};

export const RECON_BOUGHT_FACTS: SocialFacts = {
  ...EMPTY_FACTS,
  bought: {
    playerId: "haaland",
    name: "Erling Haaland",
    shortName: "Haaland",
    fromDate: "2026-09-15",
    toDate: "2026-10-15",
    fromPrice: 150,
    toPrice: 171,
    changePct: 14,
    includesReconstruction: true,
  },
};
