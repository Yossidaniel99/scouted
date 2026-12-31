import { avatarUrlFor } from "./avatar-url";
import { asNumber, sql } from "./db";
import { round2, round6, STARTING_CASH } from "./format";
import { seedLegacyPlayersIfNeeded } from "./universe-sync";
import { botsEnabled } from "./bots-enabled";
import { personaLabel } from "./bot-roster";
import { userVsIndex, type IndexSnapshot, readIndexSnapshot } from "./exchange-index";
import type { PositionGroup } from "./club-meta";
import {
  assignLineup,
  parseFormation,
  type AssignedLineup,
  type FormationId,
} from "./lineup";
import { readMarketCache, writeMarketCache, invalidateMarketCache } from "./market-cache";

export type HoldingView = {
  playerId: string;
  name: string;
  shortName: string;
  shares: number;
  avgCost: number;
  price: number;
  value: number;
  pnl: number;
  pnlPct: number;
  changePct: number;
  active: boolean;
  position: string;
  positionGroup: PositionGroup;
  initials: string;
  club: string;
  clubShort: string;
  clubColor: string;
  photoUrl: string | null;
  flag: string;
};

export type PortfolioView = {
  nickname: string;
  displayName: string;
  avatarUrl: string;
  cash: number;
  holdingsValue: number;
  totalValue: number;
  pnl: number;
  pnlPct: number;
  holdings: HoldingView[];
  trades: TradeView[];
  startedAt: string;
  vsIndex: VsIndexView | null;
  formation: FormationId;
  lineup: AssignedLineup<HoldingView>;
};

export type TradeView = {
  id: number;
  playerId: string;
  shortName: string;
  side: "buy" | "sell";
  shares: number;
  price: number;
  total: number;
  createdAt: string;
};

export type VsIndexView = {
  indexReturnPct: number;
  userReturnPct: number;
  deltaPct: number;
  beating: boolean;
  startDate: string;
};

export type LeaderboardFilter = "all" | "humans" | "bots";
export type LeaderboardSort = "value" | "return";

export type LeaderboardRow = {
  rank: number;
  humanRank: number | null;
  nickname: string;
  displayName: string;
  avatarUrl: string | null;
  totalValue: number;
  pnl: number;
  pnlPct: number;
  isBot: boolean;
  persona: string | null;
  personaLabel: string | null;
  avatarSeed: string | null;
};

export type LeaderboardView = {
  rows: LeaderboardRow[];
  total: number;
  page: number;
  pageSize: number;
  filter: LeaderboardFilter;
  sort: LeaderboardSort;
  index: IndexSnapshot;
  viewer: {
    nickname: string;
    rank: number;
    humanRank: number;
    totalValue: number;
    gapToNext: number | null;
    nextNickname: string | null;
    nextIsBot: boolean;
  } | null;
};

export type PublicTraderView = {
  nickname: string;
  displayName: string;
  avatarUrl: string | null;
  isBot: boolean;
  persona: string | null;
  personaLabel: string | null;
  avatarSeed: string | null;
  cash: number;
  holdingsValue: number;
  totalValue: number;
  pnl: number;
  pnlPct: number;
  startedAt: string;
  holdings: HoldingView[];
  trades: TradeView[];
  vsIndex: VsIndexView | null;
  rank: number | null;
  humanRank: number | null;
  formation: FormationId;
  lineup: AssignedLineup<HoldingView>;
};

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

async function loadHoldings(userId: number): Promise<HoldingView[]> {
  const holdingRows = await sql<{
    player_id: string;
    shares: number | string;
    avg_cost: string | number;
    name: string;
    short_name: string;
    current_price: string | number;
    change_pct: string | number;
    active: boolean;
    position: string;
    position_group: PositionGroup;
    initials: string;
    club: string;
    club_short: string;
    club_color: string;
    photo_url: string | null;
    flag: string;
  }>(
    `select h.player_id, h.shares, h.avg_cost,
            p.name, p.short_name, p.current_price, p.change_pct, p.active,
            p.position, p.position_group, p.initials, p.club, p.club_short,
            p.club_color, p.photo_url, p.flag
     from holdings h
     join players p on p.id = h.player_id
     where h.user_id = $1
     order by (h.shares * p.current_price) desc, h.player_id asc`,
    [userId],
  );

  return holdingRows.map((row) => {
    const shares = asNumber(row.shares);
    const avgCost = asNumber(row.avg_cost);
    const price = asNumber(row.current_price);
    const value = round6(shares * price);
    const cost = round6(shares * avgCost);
    const pnl = round6(value - cost);
    return {
      playerId: row.player_id,
      name: row.name,
      shortName: row.short_name,
      shares,
      avgCost,
      price,
      value,
      pnl,
      pnlPct: cost === 0 ? 0 : round2((pnl / cost) * 100),
      changePct: asNumber(row.change_pct),
      active: row.active,
      position: row.position,
      positionGroup: row.position_group,
      initials: row.initials,
      club: row.club,
      clubShort: row.club_short,
      clubColor: row.club_color,
      photoUrl: row.photo_url,
      flag: row.flag,
    };
  });
}

async function loadTrades(userId: number, limit = 40): Promise<TradeView[]> {
  const tradeRows = await sql<{
    id: string | number;
    player_id: string;
    short_name: string | null;
    side: "buy" | "sell";
    shares: number | string;
    price: string | number;
    total: string | number;
    created_at: string | Date;
  }>(
    `select t.id, t.player_id, p.short_name, t.side, t.shares, t.price, t.total, t.created_at
     from trades t
     left join players p on p.id = t.player_id
     where t.user_id = $1
     order by t.created_at desc
     limit $2`,
    [userId, limit],
  );

  return tradeRows.map((row) => ({
    id: asNumber(row.id),
    playerId: row.player_id,
    shortName: row.short_name ?? row.player_id,
    side: row.side,
    shares: asNumber(row.shares),
    price: asNumber(row.price),
    total: asNumber(row.total),
    createdAt: iso(row.created_at),
  }));
}

export async function getPortfolio(userId: number): Promise<PortfolioView | null> {
  await seedLegacyPlayersIfNeeded();
  const users = await sql<{
    nickname: string;
    display_name: string | null;
    cash: string | number;
    created_at: string | Date;
    photo_updated_at: string | Date | null;
    formation: string | null;
  }>(
    `select u.nickname, u.display_name, u.cash, u.created_at, p.updated_at as photo_updated_at,
            u.formation
     from users u
     left join profile_photos p on p.user_id = u.id
     where u.id = $1 and u.is_house = false and u.is_bot = false and u.deleted_at is null
     limit 1`,
    [userId],
  );
  const user = users[0];
  if (!user) return null;

  const holdings = await loadHoldings(userId);
  const trades = await loadTrades(userId, 20);
  const cash = asNumber(user.cash);
  const holdingsValue = round6(holdings.reduce((sum, row) => sum + row.value, 0));
  const totalValue = round6(cash + holdingsValue);
  const pnl = round6(totalValue - STARTING_CASH);
  const pnlPct = round2((pnl / STARTING_CASH) * 100);
  const formation = parseFormation(user.formation);

  return {
    nickname: user.nickname,
    displayName: user.display_name || user.nickname,
    avatarUrl: avatarUrlFor(userId, user.photo_updated_at ?? user.display_name ?? user.nickname),
    cash,
    holdingsValue,
    totalValue,
    pnl,
    pnlPct,
    holdings,
    trades,
    startedAt: iso(user.created_at),
    vsIndex: await userVsIndex({ startedAt: user.created_at, userReturnPct: pnlPct }),
    formation,
    lineup: assignLineup(holdings, formation),
  };
}

type RankedTrader = {
  id: number;
  nickname: string;
  displayName: string;
  isBot: boolean;
  persona: string | null;
  avatarSeed: string | null;
  photoUpdatedAt: string | Date | null;
  createdAt: string;
  totalValue: number;
  pnl: number;
  pnlPct: number;
};

export async function refreshPortfolioValues(userId?: number): Promise<void> {
  if (userId != null) {
    await sql(
      `update users u
       set portfolio_value = round((
         u.cash + coalesce((
           select sum(h.shares * p.current_price)
           from holdings h
           join players p on p.id = h.player_id
           where h.user_id = u.id
         ), 0)
       )::numeric, 6)
       where u.id = $1`,
      [userId],
    );
  } else {
    await sql(
      `update users u
       set portfolio_value = round((
         u.cash + coalesce((
           select sum(h.shares * p.current_price)
           from holdings h
           join players p on p.id = h.player_id
           where h.user_id = u.id
         ), 0)
       )::numeric, 6)
       where u.deleted_at is null`,
    );
  }
  invalidateMarketCache();
}

async function loadRankedTraders(sort: LeaderboardSort): Promise<RankedTrader[]> {
  const cacheKey = `leaderboard-ranked:${sort}:${botsEnabled() ? "bots" : "nobots"}`;
  const cached = readMarketCache<RankedTrader[]>(cacheKey);
  if (cached) return cached;
  const includeBots = botsEnabled();
  const rows = await sql<{
    id: string | number;
    nickname: string;
    display_name: string | null;
    is_bot: boolean;
    bot_persona: string | null;
    avatar_seed: string | null;
    created_at: string | Date;
    photo_updated_at: string | Date | null;
    total_value: string | number;
  }>(
    `select
       u.id,
       u.nickname,
       u.display_name,
       u.is_bot,
       u.bot_persona,
       u.avatar_seed,
       u.created_at,
       p.updated_at as photo_updated_at,
       coalesce(
         u.portfolio_value,
         round((u.cash + coalesce(sum(h.shares * pl.current_price), 0))::numeric, 6)
       ) as total_value
     from users u
     left join holdings h on h.user_id = u.id and u.portfolio_value is null
     left join players pl on pl.id = h.player_id
     left join profile_photos p on p.user_id = u.id
     where (u.is_house = false or u.is_bot = true)
       and u.deleted_at is null
     group by u.id, u.nickname, u.display_name, u.is_bot, u.bot_persona, u.avatar_seed, u.cash, u.created_at, u.portfolio_value, p.updated_at`,
  );

  const traders = rows
    .filter((row) => includeBots || !row.is_bot)
    .map((row) => {
      const totalValue = round6(asNumber(row.total_value));
      const pnl = round6(totalValue - STARTING_CASH);
      return {
        id: asNumber(row.id),
        nickname: row.nickname,
        displayName: row.is_bot ? row.nickname : row.display_name || row.nickname,
        isBot: row.is_bot,
        persona: row.bot_persona,
        avatarSeed: row.avatar_seed,
        photoUpdatedAt: row.photo_updated_at,
        createdAt: iso(row.created_at),
        totalValue,
        pnl,
        pnlPct: round2((pnl / STARTING_CASH) * 100),
      };
    });

  traders.sort((a, b) => {
    const primary = sort === "return" ? b.pnlPct - a.pnlPct : b.totalValue - a.totalValue;
    if (primary !== 0) return primary;
    return a.createdAt.localeCompare(b.createdAt) || a.nickname.localeCompare(b.nickname);
  });
  return writeMarketCache(cacheKey, traders, 15_000);
}

export async function getLeaderboard(options?: {
  filter?: LeaderboardFilter;
  sort?: LeaderboardSort;
  page?: number;
  pageSize?: number;
  viewerNickname?: string | null;
}): Promise<LeaderboardView> {
  await seedLegacyPlayersIfNeeded();
  const filter = options?.filter ?? "all";
  const sort = options?.sort ?? "value";
  const pageSize = options?.pageSize ?? 50;
  const page = Math.max(1, options?.page ?? 1);
  const ranked = await loadRankedTraders(sort);

  const humans = ranked.filter((row) => !row.isBot);
  const humanRankByName = new Map(humans.map((row, index) => [row.nickname, index + 1]));

  const filtered =
    filter === "humans"
      ? ranked.filter((row) => !row.isBot)
      : filter === "bots"
        ? ranked.filter((row) => row.isBot)
        : ranked;

  const start = (page - 1) * pageSize;
  const slice = filtered.slice(start, start + pageSize);
  const rows: LeaderboardRow[] = slice.map((row, index) => ({
    rank: start + index + 1,
    humanRank: row.isBot ? null : (humanRankByName.get(row.nickname) ?? null),
    nickname: row.nickname,
    displayName: row.displayName,
    avatarUrl: row.isBot
      ? null
      : avatarUrlFor(row.id, row.photoUpdatedAt ?? row.displayName),
    totalValue: row.totalValue,
    pnl: row.pnl,
    pnlPct: row.pnlPct,
    isBot: row.isBot,
    persona: row.persona,
    personaLabel: row.isBot ? personaLabel(row.persona) : null,
    avatarSeed: row.avatarSeed,
  }));

  let viewer: LeaderboardView["viewer"] = null;
  if (options?.viewerNickname) {
    const overallIndex = ranked.findIndex((row) => row.nickname === options.viewerNickname);
    const humanIndex = humans.findIndex((row) => row.nickname === options.viewerNickname);
    if (overallIndex >= 0 && humanIndex >= 0) {
      const me = ranked[overallIndex]!;
      const next = overallIndex > 0 ? ranked[overallIndex - 1]! : null;
      viewer = {
        nickname: me.nickname,
        rank: overallIndex + 1,
        humanRank: humanIndex + 1,
        totalValue: me.totalValue,
        gapToNext: next ? round6(next.totalValue - me.totalValue) : null,
        nextNickname: next?.nickname ?? null,
        nextIsBot: next?.isBot ?? false,
      };
    }
  }

  return {
    rows,
    total: filtered.length,
    page,
    pageSize,
    filter,
    sort,
    index: await readIndexSnapshot(),
    viewer,
  };
}

export async function getPublicTrader(nickname: string): Promise<PublicTraderView | null> {
  await seedLegacyPlayersIfNeeded();
  const cacheKey = `trader:${nickname.trim().toLowerCase()}:${botsEnabled() ? "bots" : "nobots"}`;
  const cached = readMarketCache<PublicTraderView>(cacheKey);
  if (cached) return cached;
  const users = await sql<{
    id: string | number;
    nickname: string;
    display_name: string | null;
    cash: string | number;
    is_bot: boolean;
    bot_persona: string | null;
    avatar_seed: string | null;
    created_at: string | Date;
    photo_updated_at: string | Date | null;
    formation: string | null;
  }>(
    `select u.id, u.nickname, u.display_name, u.cash, u.is_bot, u.bot_persona, u.avatar_seed, u.created_at,
            p.updated_at as photo_updated_at, u.formation
     from users u
     left join profile_photos p on p.user_id = u.id
     where u.nickname_normalized = $1
       and (u.is_house = false or u.is_bot = true)
       and u.deleted_at is null
     limit 1`,
    [nickname.trim().toLowerCase()],
  );
  const user = users[0];
  if (!user) return null;
  if (user.is_bot && !botsEnabled()) return null;

  const userId = asNumber(user.id);
  const [holdings, trades, ranked] = await Promise.all([
    loadHoldings(userId),
    loadTrades(userId, 40),
    loadRankedTraders("value"),
  ]);
  const cash = asNumber(user.cash);
  const holdingsValue = round6(holdings.reduce((sum, row) => sum + row.value, 0));
  const totalValue = round6(cash + holdingsValue);
  const pnl = round6(totalValue - STARTING_CASH);
  const pnlPct = round2((pnl / STARTING_CASH) * 100);
  const rankIndex = ranked.findIndex((row) => row.nickname === user.nickname);
  const humans = ranked.filter((row) => !row.isBot);
  const humanIndex = humans.findIndex((row) => row.nickname === user.nickname);

  return writeMarketCache(cacheKey, {
    nickname: user.nickname,
    displayName: user.is_bot ? user.nickname : user.display_name || user.nickname,
    avatarUrl: user.is_bot
      ? null
      : avatarUrlFor(userId, user.photo_updated_at ?? user.display_name ?? user.nickname),
    isBot: user.is_bot,
    persona: user.bot_persona,
    personaLabel: user.is_bot ? personaLabel(user.bot_persona) : null,
    avatarSeed: user.avatar_seed,
    cash,
    holdingsValue,
    totalValue,
    pnl,
    pnlPct,
    startedAt: iso(user.created_at),
    holdings,
    trades,
    vsIndex: await userVsIndex({ startedAt: user.created_at, userReturnPct: pnlPct }),
    rank: rankIndex >= 0 ? rankIndex + 1 : null,
    humanRank: user.is_bot ? null : humanIndex >= 0 ? humanIndex + 1 : null,
    formation: parseFormation(user.formation),
    lineup: assignLineup(holdings, parseFormation(user.formation)),
  }, 15_000);
}

export async function getHolding(
  userId: number,
  playerId: string,
): Promise<{ shares: number; avgCost: number } | null> {
  const rows = await sql<{ shares: number | string; avg_cost: string | number }>(
    "select shares, avg_cost from holdings where user_id = $1 and player_id = $2 limit 1",
    [userId, playerId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    shares: asNumber(row.shares),
    avgCost: asNumber(row.avg_cost),
  };
}

export async function countHumanUsers(): Promise<number> {
  const rows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from users where is_bot = false and is_house = false",
  );
  return asNumber(rows[0]?.cnt ?? 0);
}
