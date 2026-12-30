import { getFootballFeed, type FootballFeed } from "./football";
import { formatCoins, formatPct, round2, STARTING_CASH } from "./format";
import { getNewsFeed, newsForPlayer, type NewsFeed, type NewsItem } from "./news";
import { PLAYERS, playerAge, type Player } from "./players";
import { ensureRefreshLoop } from "./refresh";
import { readRefreshState } from "./refresh-state";
import { formatJerusalem } from "./schedule";
import { storedPriceHistory } from "./price-history";

export const MARKET_EPOCH = "2026-09-01";
export { formatCoins, formatPct, round2, STARTING_CASH };

export type PriceFactor = {
  kind: "simulated" | "goal" | "assist" | "card" | "rating" | "injury" | "news";
  label: string;
  detail: string;
  impactPct: number;
  source: string;
  sourceUrl?: string;
  date?: string;
};

export type PricePoint = {
  date: string;
  price: number;
  changePct: number;
  factors: PriceFactor[];
};

export type PlayerQuote = {
  player: Player;
  age: number;
  price: number;
  prevPrice: number;
  changePct: number;
  weekChangePct: number;
  history: PricePoint[];
  factors: PriceFactor[];
  news: NewsItem[];
};

export type QuoteCardData = {
  player: Player;
  age: number;
  price: number;
  changePct: number;
  spark: number[];
};

export type SourceStatus = {
  sportsDbUpdatedAt: string | null;
  newsUpdatedAt: string | null;
  apiFootballKeyPresent: boolean;
  apiFootballStatus: string;
  newsSources: string[];
  notes: string[];
};

export type MarketSnapshot = {
  asOf: string;
  quotes: PlayerQuote[];
  byId: Record<string, PlayerQuote>;
  sources: SourceStatus;
  football: FootballFeed;
  news: NewsFeed;
  liveDataLoading: boolean;
  dataUpdatedAt: string | null;
};

let cached: { key: string; snapshot: MarketSnapshot } | null = null;
let inflight: Promise<MarketSnapshot> | null = null;

export function utcToday(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Called after a completed refresh: backfill once, then append finished days. */
export async function recordDailyPrices(now = new Date()): Promise<void> {
  const asOf = utcToday(now);
  const [football, news] = await Promise.all([getFootballFeed(), getNewsFeed()]);
  if (!football.fetchedAt) return;
  await storedPriceHistory(
    asOf,
    (player) => buildHistory(player, asOf, football, news),
    (player, previous, date) =>
      advancePrice(player, previous.price, date, asOf, football, news),
    true,
    football.games.some((game) => Boolean(game.fixture)),
  );
}

export async function getMarket(now = new Date()): Promise<MarketSnapshot> {
  ensureRefreshLoop();
  const asOf = utcToday(now);
  const [football, news, refreshState] = await Promise.all([
    getFootballFeed(),
    getNewsFeed(),
    readRefreshState(),
  ]);
  // Show the older feed timestamp so a partial refresh does not imply that both feeds are current.
  const feedTimes = [football.fetchedAt, news.fetchedAt]
    .filter((value): value is string => value != null && Number.isFinite(Date.parse(value)))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  const dataUpdatedAt = feedTimes[0] ?? refreshState.lastSuccessAt;
  const key = [
    asOf,
    football.fetchedAt ?? "",
    news.fetchedAt ?? "",
    dataUpdatedAt ?? "",
    football.apiFootballKeyPresent ? "api" : "safe",
  ].join(":");
  if (cached && cached.key === key) return cached.snapshot;
  inflight ??= buildMarket(asOf, football, news, key, dataUpdatedAt).finally(() => {
    inflight = null;
  });
  return inflight;
}

async function buildMarket(
  asOf: string,
  football: FootballFeed,
  news: NewsFeed,
  key: string,
  dataUpdatedAt: string | null,
): Promise<MarketSnapshot> {
  // Persist completed days once; stored past prices are never recomputed.
  // Page reads never backfill; they only read stored days and append finished days.
  // The one-time backfill runs after a refresh (recordDailyPrices), so it uses real match facts.
  const stored = await storedPriceHistory(
    asOf,
    (player) => buildHistory(player, asOf, football, news),
    (player, previous, date) =>
      advancePrice(player, previous.price, date, asOf, football, news),
  );
  const quotes = PLAYERS.map((player) =>
    quotePlayer(player, asOf, football, news, stored?.get(player.id) ?? null),
  );
  const byId: Record<string, PlayerQuote> = {};
  for (const quote of quotes) byId[quote.player.id] = quote;
  const snapshot: MarketSnapshot = {
    asOf,
    quotes,
    byId,
    football,
    news,
    liveDataLoading: !football.fetchedAt || !news.fetchedAt,
    dataUpdatedAt,
    sources: {
      sportsDbUpdatedAt: football.sportsDbUpdatedAt,
      newsUpdatedAt: news.fetchedAt,
      apiFootballKeyPresent: football.apiFootballKeyPresent,
      apiFootballStatus: football.apiFootballStatus,
      newsSources: news.sources,
      notes: [...football.notes, ...(news.error ? [news.error] : [])],
    },
  };
  cached = { key, snapshot };
  return snapshot;
}

export function quotePlayer(
  player: Player,
  asOf: string,
  football: FootballFeed,
  news: NewsFeed,
  storedPast: PricePoint[] | null = null,
): PlayerQuote {
  const history = storedPast && storedPast.length > 0
    ? continueFromStored(player, storedPast, asOf, football, news)
    : buildHistory(player, asOf, football, news);
  const last = history[history.length - 1];
  const prev = history[history.length - 2] ?? last;
  const week = history[Math.max(0, history.length - 8)] ?? history[0];
  return {
    player,
    age: playerAge(player, asOf),
    price: last.price,
    prevPrice: prev.price,
    changePct: last.changePct,
    weekChangePct: pctChange(week.price, last.price),
    history,
    factors: last.factors,
    news: newsForPlayer(news, player.id),
  };
}

function advancePrice(
  player: Player,
  price: number,
  date: string,
  asOf: string,
  football: FootballFeed,
  news: NewsFeed,
): PricePoint {
  const factors = factorsFor(player, date, asOf, football, news);
  const changePct = round2(
    factors.reduce((sum, factor) => sum + factor.impactPct, 0),
  );
  const next = Math.max(
    round2(player.marketValueM * 0.28),
    round2(price * (1 + changePct / 100)),
  );
  const applied = pctChange(price, next);
  return { date, price: next, changePct: applied, factors: reconcileFactors(factors, applied) };
}

/**
 * Past days come from Postgres exactly as stored. Days after the last stored day
 * (normally just today) are computed forward from the last stored price.
 */
function continueFromStored(
  player: Player,
  storedPast: PricePoint[],
  asOf: string,
  football: FootballFeed,
  news: NewsFeed,
): PricePoint[] {
  const past = storedPast.filter((point) => point.date < asOf);
  if (past.length === 0) return buildHistory(player, asOf, football, news);
  const points = [...past];
  let last = past[past.length - 1]!;
  for (const date of eachDate(last.date, asOf).slice(1)) {
    last = advancePrice(player, last.price, date, asOf, football, news);
    points.push(last);
  }
  return points;
}

function buildHistory(
  player: Player,
  asOf: string,
  football: FootballFeed,
  news: NewsFeed,
): PricePoint[] {
  const dates = eachDate(MARKET_EPOCH, asOf);
  const points: PricePoint[] = [];
  let price = round2(player.marketValueM);
  for (const date of dates) {
    const point = advancePrice(player, price, date, asOf, football, news);
    price = point.price;
    points.push(point);
  }
  return points;
}

function factorsFor(
  player: Player,
  date: string,
  asOf: string,
  football: FootballFeed,
  news: NewsFeed,
): PriceFactor[] {
  const factors: PriceFactor[] = [simulatedDrift(player, date)];
  const rated = football.games.filter(
    (game) => game.playerId === player.id && game.date === date,
  );
  if (rated.length > 0) {
    for (const game of rated) {
      if (game.goals && game.goals > 0) {
        factors.push({
          kind: "goal",
          label: `${game.goals} goal${game.goals === 1 ? "" : "s"} vs ${game.opponent}`,
          detail: `${game.competition} · API-Football fixture ${game.fixtureId}`,
          impactPct: round2(1.5 * game.goals),
          source: "API-Football",
          date,
        });
      }
      if (game.assists && game.assists > 0) {
        factors.push({
          kind: "assist",
          label: `${game.assists} assist${game.assists === 1 ? "" : "s"} vs ${game.opponent}`,
          detail: `${game.competition} · API-Football fixture ${game.fixtureId}`,
          impactPct: round2(0.8 * game.assists),
          source: "API-Football",
          date,
        });
      }
      if (game.rating != null) {
        factors.push({
          kind: "rating",
          label: `Match rating ${game.rating.toFixed(1)} vs ${game.opponent}`,
          detail: `${game.competition} · API-Football fixture ${game.fixtureId}`,
          impactPct: round2((game.rating - 6.5) * 0.35),
          source: "API-Football",
          date,
        });
      }
    }
  } else {
    for (const event of football.events.filter(
      (item) => item.playerId === player.id && item.date === date,
    )) {
      const impact =
        event.kind === "goal" ? 1.5 : event.kind === "assist" ? 0.8 : -0.4;
      factors.push({
        kind: event.kind,
        label: event.detail,
        detail: "Named in the TheSportsDB match timeline",
        impactPct: impact,
        source: event.source,
        sourceUrl: event.sourceUrl,
        date,
      });
    }
  }

  if (date === asOf) {
    const injury = football.injuries.find((item) => item.playerId === player.id);
    if (injury) {
      factors.push({
        kind: "injury",
        label: `${injury.type}: ${injury.reason}`,
        detail: injury.fixture
          ? `Listed for fixture ${injury.fixture}`
          : "Current sidelined record",
        impactPct: -2,
        source: injury.source,
        date: injury.date ?? date,
      });
    }
    for (const item of newsForPlayer(news, player.id)) {
      if (item.publishedAt.slice(0, 10) !== date) continue;
      factors.push({
        kind: "news",
        label: item.headline,
        detail: item.impactReason,
        impactPct: item.impactPct,
        source: item.source,
        sourceUrl: item.url,
        date: item.publishedAt.slice(0, 10),
      });
    }
  } else {
    for (const item of newsForPlayer(news, player.id)) {
      if (item.publishedAt.slice(0, 10) !== date || item.impactPct === 0) continue;
      factors.push({
        kind: "news",
        label: item.headline,
        detail: item.impactReason,
        impactPct: item.impactPct,
        source: item.source,
        sourceUrl: item.url,
        date,
      });
    }
  }

  return factors;
}

function reconcileFactors(factors: PriceFactor[], applied: number): PriceFactor[] {
  const raw = round2(factors.reduce((sum, factor) => sum + factor.impactPct, 0));
  const delta = round2(applied - raw);
  if (delta === 0) return factors;
  return factors.map((factor, index) =>
    index === 0
      ? { ...factor, impactPct: round2(factor.impactPct + delta) }
      : factor,
  );
}

function simulatedDrift(player: Player, date: string): PriceFactor {
  const rng = rngFor(`${player.id}:${date}:drift`);
  const age = playerAge(player, date);
  const youth = age <= 21 ? 0.04 : age >= 32 ? -0.03 : 0;
  const potentialBias = (player.potential - 90) * 0.01;
  const noise = (rng() - 0.5) * (age <= 21 ? 1.2 : 0.8);
  return {
    kind: "simulated",
    label: "Simulated market drift",
    detail:
      "Play-money noise from age, estimated potential, and a daily seed. This is not a real match, injury, or news event.",
    impactPct: round2(youth + potentialBias + noise),
    source: "Exchange XI simulation",
    date,
  };
}

function eachDate(start: string, end: string): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (cursor <= last) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function rngFor(seed: string): () => number {
  let a = hash32(seed);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash32(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function pctChange(from: number, to: number): number {
  if (from === 0) return 0;
  return round2(((to - from) / from) * 100);
}

export function toQuoteCard(quote: PlayerQuote): QuoteCardData {
  return {
    player: quote.player,
    age: quote.age,
    price: quote.price,
    changePct: quote.changePct,
    spark: quote.history.slice(-21).map((point) => point.price),
  };
}

export function topProspects(snapshot: MarketSnapshot, limit = 8): PlayerQuote[] {
  return snapshot.quotes
    .filter((quote) => quote.player.prospect)
    .sort((a, b) => b.player.potential - a.player.potential || b.price - a.price)
    .slice(0, limit);
}

export function biggestMovers(snapshot: MarketSnapshot, limit = 8): PlayerQuote[] {
  return [...snapshot.quotes]
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
    .slice(0, limit);
}

export function todaysTape(snapshot: MarketSnapshot, limit = 6): PlayerQuote[] {
  return snapshot.quotes
    .filter((quote) => quote.factors.some((factor) => factor.kind !== "simulated"))
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
    .slice(0, limit);
}

export function formatUpdated(value: string | null): string {
  if (!value) return "not updated yet";
  return `${value.replace("T", " ").slice(0, 16)} UTC`;
}

export function formatDataUpdatedAt(value: string | null): string {
  return formatJerusalem(value);
}
