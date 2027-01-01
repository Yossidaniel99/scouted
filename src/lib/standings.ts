import { asNumber, sql, withTransaction } from "./db";
import { botsEnabled } from "./bots-enabled";
import { personaLabel } from "./bot-roster";
import { avatarUrlFor } from "./avatar-url";
import { round2, round6, STARTING_CASH } from "./format";
import type {
  LeaderboardFilter,
  LeaderboardRow,
  LeaderboardSort,
  LeaderboardView,
} from "./portfolio";
import { readIndexSnapshot } from "./exchange-index";

type StandingRow = {
  user_id: string | number;
  nickname: string;
  display_name: string;
  is_bot: boolean;
  bot_persona: string | null;
  avatar_seed: string | null;
  photo_updated_at: string | Date | null;
  created_at: string | Date;
  total_value: string | number;
  bonus_net: string | number;
  competition_value: string | number;
  pnl: string | number;
  pnl_pct: string | number;
  rank_value: number;
  rank_return: number;
  human_rank_value: number | null;
  human_rank_return: number | null;
};

export async function rebuildTraderStandings(): Promise<number> {
  const started = Date.now();
  const { refreshPortfolioValues } = await import("./portfolio");
  await refreshPortfolioValues();
  const rows = await sql<{
    id: string | number;
    nickname: string;
    display_name: string | null;
    is_bot: boolean;
    bot_persona: string | null;
    avatar_seed: string | null;
    photo_updated_at: string | Date | null;
    created_at: string | Date;
    cash: string | number;
    holdings_value: string | number;
    bonus_net: string | number;
  }>(
    `select
       u.id,
       u.nickname,
       u.display_name,
       u.is_bot,
       u.bot_persona,
       u.avatar_seed,
       p.updated_at as photo_updated_at,
       u.created_at,
       u.cash,
       coalesce(
         u.portfolio_value - u.cash,
         sum(h.shares * pl.current_price),
         0
       ) as holdings_value,
       coalesce((
         select sum(
           case
             when l.kind in ('bonus', 'deposit') then l.amount
             when l.kind = 'withdraw' then -l.amount
             else 0
           end
         )
         from cash_ledger l
         where l.user_id = u.id
       ), 0) as bonus_net
     from users u
     left join holdings h on h.user_id = u.id
     left join players pl on pl.id = h.player_id
     left join profile_photos p on p.user_id = u.id
     where (u.is_house = false or u.is_bot = true)
       and u.deleted_at is null
     group by u.id, u.nickname, u.display_name, u.is_bot, u.bot_persona, u.avatar_seed, u.cash, u.portfolio_value, u.created_at, p.updated_at`,
  );

  const traders = rows.map((row) => {
    const totalValue = round6(asNumber(row.cash) + asNumber(row.holdings_value));
    const bonusNet = round6(asNumber(row.bonus_net));
    const competitionValue = round6(totalValue - bonusNet);
    let pnl = round6(competitionValue - STARTING_CASH);
    let pnlPct = round2((pnl / STARTING_CASH) * 100);
    if (row.is_bot && Math.abs(pnlPct) > 25) {
      pnlPct = pnlPct > 0 ? 25 : -25;
      pnl = round6((pnlPct / 100) * STARTING_CASH);
    }
    return {
      userId: asNumber(row.id),
      nickname: row.nickname,
      displayName: row.is_bot ? row.nickname : row.display_name || row.nickname,
      isBot: row.is_bot,
      persona: row.bot_persona,
      avatarSeed: row.avatar_seed,
      photoUpdatedAt: row.photo_updated_at,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      totalValue,
      bonusNet,
      competitionValue,
      pnl,
      pnlPct,
    };
  });

  const byValue = [...traders].sort(
    (a, b) => b.totalValue - a.totalValue || a.createdAt.localeCompare(b.createdAt) || a.nickname.localeCompare(b.nickname),
  );
  const byReturn = [...traders].sort(
    (a, b) => b.pnlPct - a.pnlPct || a.createdAt.localeCompare(b.createdAt) || a.nickname.localeCompare(b.nickname),
  );
  const valueRank = new Map(byValue.map((row, index) => [row.userId, index + 1]));
  const returnRank = new Map(byReturn.map((row, index) => [row.userId, index + 1]));
  const humanValue = byValue.filter((row) => !row.isBot);
  const humanReturn = byReturn.filter((row) => !row.isBot);
  const humanValueRank = new Map(humanValue.map((row, index) => [row.userId, index + 1]));
  const humanReturnRank = new Map(humanReturn.map((row, index) => [row.userId, index + 1]));

  await withTransaction(async (tx) => {
    const keep = traders.map((row) => row.userId);
    if (keep.length === 0) {
      await tx.query("delete from trader_standings");
    } else {
      await tx.query("delete from trader_standings where not (user_id = any($1::bigint[]))", [keep]);
    }
    for (const row of traders) {
      await tx.query(
        `insert into trader_standings (
           user_id, nickname, display_name, is_bot, bot_persona, avatar_seed, photo_updated_at, created_at,
           total_value, bonus_net, competition_value, pnl, pnl_pct,
           rank_value, rank_return, human_rank_value, human_rank_return, updated_at
         ) values (
           $1,$2,$3,$4,$5,$6,$7,$8::timestamptz,
           $9,$10,$11,$12,$13,
           $14,$15,$16,$17, now()
         )
         on conflict (user_id) do update set
           nickname = excluded.nickname,
           display_name = excluded.display_name,
           is_bot = excluded.is_bot,
           bot_persona = excluded.bot_persona,
           avatar_seed = excluded.avatar_seed,
           photo_updated_at = excluded.photo_updated_at,
           total_value = excluded.total_value,
           bonus_net = excluded.bonus_net,
           competition_value = excluded.competition_value,
           pnl = excluded.pnl,
           pnl_pct = excluded.pnl_pct,
           rank_value = excluded.rank_value,
           rank_return = excluded.rank_return,
           human_rank_value = excluded.human_rank_value,
           human_rank_return = excluded.human_rank_return,
           updated_at = now()`,
        [
          row.userId,
          row.nickname,
          row.displayName,
          row.isBot,
          row.persona,
          row.avatarSeed,
          row.photoUpdatedAt,
          row.createdAt,
          row.totalValue,
          row.bonusNet,
          row.competitionValue,
          row.pnl,
          row.pnlPct,
          valueRank.get(row.userId),
          returnRank.get(row.userId),
          row.isBot ? null : humanValueRank.get(row.userId) ?? null,
          row.isBot ? null : humanReturnRank.get(row.userId) ?? null,
        ],
      );
    }
    await tx.query(
      `insert into competition_meta (key, value, updated_at)
       values ('standings_built_at', $1, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [new Date().toISOString()],
    );
  });
  console.log(`[standings] refreshed ${traders.length} traders in ${Date.now() - started}ms`);
  return traders.length;
}

export async function standingsAreReady(): Promise<boolean> {
  const rows = await sql<{ cnt: string | number }>("select count(*) as cnt from trader_standings");
  return asNumber(rows[0]?.cnt ?? 0) > 0;
}

export async function readLeaderboardFromStandings(options?: {
  filter?: LeaderboardFilter;
  sort?: LeaderboardSort;
  page?: number;
  pageSize?: number;
  viewerNickname?: string | null;
}): Promise<LeaderboardView> {
  const filter = options?.filter ?? "all";
  const sort = options?.sort ?? "value";
  const pageSize = options?.pageSize ?? 50;
  const page = Math.max(1, options?.page ?? 1);
  const includeBots = botsEnabled();
  const rankCol = sort === "return" ? "rank_return" : "rank_value";
  const humanRankCol = sort === "return" ? "human_rank_return" : "human_rank_value";

  const where = [
    includeBots ? "true" : "is_bot = false",
    filter === "humans" ? "is_bot = false" : filter === "bots" ? "is_bot = true" : "true",
  ].join(" and ");

  const countRows = await sql<{ cnt: string | number }>(
    `select count(*) as cnt from trader_standings where ${where}`,
  );
  const total = asNumber(countRows[0]?.cnt ?? 0);
  const offset = (page - 1) * pageSize;
  const rows = await sql<StandingRow>(
    `select * from trader_standings
     where ${where}
     order by ${rankCol} asc
     limit $1 offset $2`,
    [pageSize, offset],
  );

  const boardRows: LeaderboardRow[] = rows.map((row, index) => ({
    rank: offset + index + 1,
    humanRank: row.is_bot ? null : row[humanRankCol],
    nickname: row.nickname,
    displayName: row.display_name,
    avatarUrl: row.is_bot ? null : avatarUrlFor(asNumber(row.user_id), row.photo_updated_at ?? row.display_name),
    totalValue: asNumber(row.total_value),
    pnl: asNumber(row.pnl),
    pnlPct: asNumber(row.pnl_pct),
    isBot: row.is_bot,
    persona: row.bot_persona,
    personaLabel: row.is_bot ? personaLabel(row.bot_persona) : null,
    avatarSeed: row.avatar_seed,
  }));

  let viewer: LeaderboardView["viewer"] = null;
  if (options?.viewerNickname) {
    const mine = await sql<StandingRow>(
      "select * from trader_standings where lower(nickname) = $1 limit 1",
      [options.viewerNickname.trim().toLowerCase()],
    );
    const me = mine[0];
    if (me && !me.is_bot) {
      const rank = sort === "return" ? me.rank_return : me.rank_value;
      const next = await sql<StandingRow>(
        `select * from trader_standings
         where ${includeBots ? "true" : "is_bot = false"} and ${rankCol} = $1
         limit 1`,
        [rank - 1],
      );
      viewer = {
        nickname: me.nickname,
        rank,
        humanRank: (sort === "return" ? me.human_rank_return : me.human_rank_value) ?? rank,
        totalValue: asNumber(me.total_value),
        gapToNext: next[0] ? round6(asNumber(next[0].total_value) - asNumber(me.total_value)) : null,
        nextNickname: next[0]?.nickname ?? null,
        nextIsBot: next[0]?.is_bot ?? false,
      };
    }
  }

  return {
    rows: boardRows,
    total,
    page,
    pageSize,
    filter,
    sort,
    index: await readIndexSnapshot(),
    viewer,
  };
}

export async function readStandingRank(nickname: string): Promise<{
  rank: number | null;
  humanRank: number | null;
  bonusNet: number;
  competitionValue: number;
  pnlPct: number;
}> {
  const rows = await sql<StandingRow>(
    "select * from trader_standings where lower(nickname) = $1 limit 1",
    [nickname.trim().toLowerCase()],
  );
  const row = rows[0];
  if (!row) {
    return { rank: null, humanRank: null, bonusNet: 0, competitionValue: 0, pnlPct: 0 };
  }
  return {
    rank: row.rank_value,
    humanRank: row.is_bot ? null : row.human_rank_value,
    bonusNet: asNumber(row.bonus_net),
    competitionValue: asNumber(row.competition_value),
    pnlPct: asNumber(row.pnl_pct),
  };
}
