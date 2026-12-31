export const SOCIAL_TEMPLATES = [
  "daily_movers",
  "in_form",
  "if_you_bought",
  "wonderkid",
  "post_match",
  "weekly_leaderboard",
  "poll_buy_sell",
  "milestone",
  "market_stat",
] as const;

export type SocialTemplateId = (typeof SOCIAL_TEMPLATES)[number];

export const TEMPLATE_DAILY_CAP: Record<SocialTemplateId, number> = {
  daily_movers: 1,
  in_form: 1,
  if_you_bought: 1,
  wonderkid: 1,
  post_match: 1,
  weekly_leaderboard: 1,
  poll_buy_sell: 1,
  milestone: 1,
  market_stat: 1,
};

export const PLAYER_COOLDOWN_DAYS = 3;

export const PLAYER_TEMPLATES = new Set<SocialTemplateId>([
  "in_form",
  "if_you_bought",
  "wonderkid",
  "post_match",
  "poll_buy_sell",
  "milestone",
]);

export type SourceFacts = Record<string, unknown>;

export type SocialCandidate = {
  template_id: SocialTemplateId;
  entity_id: string;
  player_ids: string[];
  score: number;
  text: string;
  image_url: string;
  link: string;
  data_as_of: string;
  source_facts: SourceFacts;
  poll_options?: [string, string];
};

export type PostedRow = {
  template_id: string;
  entity_id: string;
  post_date: string;
  status: string;
};

export type MoverFact = {
  playerId: string;
  name: string;
  shortName: string;
  changePct: number;
  price: number;
  priceDate: string;
  atDailyCap?: boolean;
  dailyCapPct?: number;
  capCount?: number;
  targetPrice?: number | null;
  modelGapPct?: number;
  volume7d?: number;
};

export type FormFact = {
  playerId: string;
  name: string;
  shortName: string;
  avgRating: number;
  minutes: number;
  goals: number;
  assists: number;
  games: number;
  fromDate: string;
  toDate: string;
  price: number;
  changePct: number;
};

export type BoughtFact = {
  playerId: string;
  name: string;
  shortName: string;
  fromDate: string;
  toDate: string;
  fromPrice: number;
  toPrice: number;
  changePct: number;
  includesReconstruction: boolean;
  liveWindow?: "since_launch" | "30d" | "since_date";
  launchDate?: string;
};

export type WonderkidFact = {
  playerId: string;
  name: string;
  shortName: string;
  age: number;
  minutes: number;
  price: number;
  targetPrice: number;
  asOf: string;
};

export type PostMatchFact = {
  playerId: string;
  name: string;
  shortName: string;
  changePct: number;
  rating: number;
  minutes: number;
  matchDate: string;
  fixtureLabel: string;
  price: number;
  fixtureId?: number;
  goals?: number;
  assists?: number;
  fromPrice?: number;
  fromDate?: string;
};

export type LeaderboardFact = {
  seasonId: number;
  periodKey: string;
  closed: boolean;
  rows: Array<{
    rank: number;
    nickname: string;
    displayName: string;
    isBot: boolean;
    returnPct: number;
  }>;
};

export type PollFact = {
  playerId: string;
  name: string;
  shortName: string;
  volume7d: number;
  price: number;
  changePct: number;
  isMostTraded?: boolean;
};

export type MilestoneFact = {
  playerId: string;
  name: string;
  shortName: string;
  holders: number;
  price: number;
  botHolders?: number;
  isMostHeld?: boolean;
};

export type MarketStatFact = {
  tradesToday: number;
  date: string;
  botTrades?: number;
  playersTraded?: number;
};

export type SocialFacts = {
  date: string;
  dataAsOf: string;
  movers: { risers: MoverFact[]; fallers: MoverFact[] } | null;
  inForm: FormFact | null;
  bought: BoughtFact | null;
  wonderkid: WonderkidFact | null;
  postMatch: PostMatchFact[] | null;
  leaderboard: LeaderboardFact | null;
  poll: PollFact | null;
  milestone: MilestoneFact | null;
  marketStat: MarketStatFact | null;
  diagnostics?: Record<string, string>;
};

export type PlayerCardModel = {
  kind: "player";
  templateId: SocialTemplateId;
  date: string;
  playerId: string;
  name: string;
  club: string;
  clubColor: string;
  photoUrl: string | null;
  clubLogoUrl: string | null;
  initials: string;
  price: number;
  changePct: number;
  avgRating: number | null;
  spark: number[];
  sparkLabel?: string;
};

export type MoversCardModel = {
  kind: "movers";
  templateId: "daily_movers" | "post_match";
  date: string;
  risers: Array<{ name: string; changePct: number }>;
  fallers: Array<{ name: string; changePct: number }>;
};

export type LeaderboardCardModel = {
  kind: "leaderboard";
  templateId: "weekly_leaderboard";
  date: string;
  periodKey: string;
  rows: Array<{ rank: number; name: string; returnPct: number; isBot: boolean }>;
};

export type MarketCardModel = {
  kind: "market";
  templateId: "market_stat";
  date: string;
  tradesToday: number;
  botTrades?: number;
};

export type SocialCardModel =
  | PlayerCardModel
  | MoversCardModel
  | LeaderboardCardModel
  | MarketCardModel;
