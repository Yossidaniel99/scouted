import { asNumber, sql } from "./db";
import { STARTING_CASH } from "./format";
import { botsEnabled } from "./bots-enabled";
import {
  TARGET_BOT_COUNT,
  buildBotHandles,
  buildBotParams,
  isBotPersona,
  personaForIndex,
  type BotParams,
} from "./bot-roster";
import { chooseBotTrade, type BotHolding, type MarketCandidate } from "./bot-strategy";
import { parseFormation } from "./lineup";
import { executeTrade, TradeError } from "./trade";
import { seedLegacyPlayersIfNeeded } from "./universe-sync";
import { visibleLeagues, type PositionGroup } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";

const LAUNCH_KEY = "bots_launched_at";

function jerusalemDate(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
}

let botsSeedDone = false;

export async function seedBotsIfNeeded(): Promise<{ created: number; total: number }> {
  if (botsSeedDone) {
    return { created: 0, total: await countBots() };
  }
  if (!botsEnabled()) {
    const total = await countBots();
    botsSeedDone = true;
    return { created: 0, total };
  }

  await sql(
    `update users
     set is_bot = true
     where is_house = true and is_bot = false`,
  );

  const handles = buildBotHandles(TARGET_BOT_COUNT);
  let created = 0;
  const existing = await sql<{ nickname_normalized: string }>(
    "select nickname_normalized from users",
  );
  const taken = new Set(existing.map((row) => row.nickname_normalized));

  const bots = await sql<{
    id: string | number;
    nickname: string;
    nickname_normalized: string;
    bot_persona: string | null;
    bot_params: unknown;
  }>("select id, nickname, nickname_normalized, bot_persona, bot_params from users where is_bot = true");

  for (const bot of bots) {
    if (bot.bot_params && isBotPersona(bot.bot_persona)) continue;
    const persona = isBotPersona(bot.bot_persona)
      ? bot.bot_persona
      : personaForIndex(Number(bot.id));
    const params = buildBotParams(bot.nickname, persona);
    await sql(
      `update users
       set bot_persona = $2, bot_params = $3::jsonb, avatar_seed = coalesce(avatar_seed, $4)
       where id = $1`,
      [bot.id, persona, JSON.stringify(params), bot.nickname_normalized],
    );
  }

  let index = bots.length;
  for (const handle of handles) {
    if ((await countBots()) >= TARGET_BOT_COUNT) break;
    const normalized = handle.toLowerCase();
    if (taken.has(normalized)) continue;
    const persona = personaForIndex(index);
    const params = buildBotParams(handle, persona);
    try {
      await sql(
        `insert into users (
           nickname, nickname_normalized, cash, is_house, is_bot,
           bot_persona, bot_params, avatar_seed, bot_trades_today
         ) values ($1, $2, $3, true, true, $4, $5::jsonb, $6, 0)`,
        [handle, normalized, STARTING_CASH, persona, JSON.stringify(params), normalized],
      );
      taken.add(normalized);
      created += 1;
      index += 1;
    } catch {
      taken.add(normalized);
    }
  }

  const launched = await sql<{ value: string }>(
    "select value from game_meta where key = $1",
    [LAUNCH_KEY],
  );
  if (!launched[0]) {
    await sql(
      `insert into game_meta (key, value) values ($1, $2)
       on conflict (key) do nothing`,
      [LAUNCH_KEY, new Date().toISOString()],
    );
    await sql(
      `update users
       set created_at = now()
       where is_bot = true
         and not exists (select 1 from trades t where t.user_id = users.id)`,
    );
  }

  botsSeedDone = true;
  return { created, total: await countBots() };
}

async function countBots(): Promise<number> {
  const rows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from users where is_bot = true",
  );
  return asNumber(rows[0]?.cnt ?? 0);
}

export async function botsLaunchedAt(): Promise<string | null> {
  const rows = await sql<{ value: string }>(
    "select value from game_meta where key = $1",
    [LAUNCH_KEY],
  ).catch(() => []);
  return rows[0]?.value ?? null;
}

function parseParams(raw: unknown, handle: string, persona: string | null): BotParams {
  if (raw && typeof raw === "object") return raw as BotParams;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as BotParams;
    } catch {
      // Fall through to rebuilt params.
    }
  }
  return buildBotParams(handle, isBotPersona(persona) ? persona : "value");
}

async function loadMarket(): Promise<MarketCandidate[]> {
  const rows = await sql<{
    id: string;
    current_price: string | number;
    age: number | null;
    league_id: number | null;
    change_pct: string | number;
    week_change_pct: string | number;
    recent_avg_rating: string | number | null;
    model_value: string | number | null;
    active: boolean;
    price_valued: boolean;
    position_group: PositionGroup;
  }>(
    `select id, current_price, age, league_id, change_pct, week_change_pct,
            recent_avg_rating, model_value, active, price_valued, position_group
     from players
     where merged_into is null and price_valued = true and current_price > 0
       and league_id = any($1::int[])`,
    [visibleLeagues(extraLeaguesEnabled()).map((league) => league.id)],
  );
  return rows.map((row) => ({
    id: row.id,
    price: asNumber(row.current_price),
    age: row.age,
    leagueId: row.league_id,
    changePct: asNumber(row.change_pct),
    weekChangePct: asNumber(row.week_change_pct),
    rating: row.recent_avg_rating == null ? null : asNumber(row.recent_avg_rating),
    modelValue: row.model_value == null ? null : asNumber(row.model_value),
    active: row.active,
    valued: row.price_valued,
    positionGroup: row.position_group,
  }));
}

export async function runBotTradingRound(reason: string): Promise<{
  attempted: number;
  filled: number;
  skipped: number;
}> {
  if (!botsEnabled()) {
    console.log(`[bots] skip (${reason}); BOTS_ENABLED is off`);
    return { attempted: 0, filled: 0, skipped: 0 };
  }

  await seedLegacyPlayersIfNeeded();
  await seedBotsIfNeeded();

  const today = jerusalemDate();
  await sql(
    `update users
     set bot_trades_today = 0, bot_trades_on = $1::date
     where is_bot = true and (bot_trades_on is distinct from $1::date)`,
    [today],
  );

  const market = await loadMarket();
  if (market.length === 0) {
    console.log(`[bots] skip (${reason}); no valued players`);
    return { attempted: 0, filled: 0, skipped: 0 };
  }

  const bots = await sql<{
    id: string | number;
    nickname: string;
    cash: string | number;
    bot_persona: string | null;
    bot_params: unknown;
    bot_trades_today: number | string;
    formation: string | null;
  }>(
    `select id, nickname, cash, bot_persona, bot_params, bot_trades_today, formation
     from users
     where is_bot = true
     order by id asc`,
  );

  const holdingRows = await sql<{
    user_id: string | number;
    player_id: string;
    shares: number | string;
    avg_cost: string | number;
    current_price: string | number;
    position_group: PositionGroup;
  }>(
    `select h.user_id, h.player_id, h.shares, h.avg_cost, p.current_price, p.position_group
     from holdings h
     join users u on u.id = h.user_id
     join players p on p.id = h.player_id
     where u.is_bot = true
       and p.league_id = any($1::int[])`,
    [visibleLeagues(extraLeaguesEnabled()).map((league) => league.id)],
  );
  const holdingsByUser = new Map<number, BotHolding[]>();
  for (const row of holdingRows) {
    const userId = asNumber(row.user_id);
    const list = holdingsByUser.get(userId) ?? [];
    list.push({
      playerId: row.player_id,
      shares: asNumber(row.shares),
      avgCost: asNumber(row.avg_cost),
      price: asNumber(row.current_price),
      positionGroup: row.position_group,
    });
    holdingsByUser.set(userId, list);
  }

  let attempted = 0;
  let filled = 0;
  let skipped = 0;
  let skippedQuota = 0;
  let skippedNoTrade = 0;
  let skippedError = 0;
  const priceBefore = new Map(market.map((row) => [row.id, row.price]));

  for (const bot of bots) {
    const params = parseParams(bot.bot_params, bot.nickname, bot.bot_persona);
    if (asNumber(bot.bot_trades_today) >= params.dailyTradeLimit) {
      skipped += 1;
      skippedQuota += 1;
      continue;
    }
    const decision = chooseBotTrade({
      cash: asNumber(bot.cash),
      params,
      holdings: holdingsByUser.get(asNumber(bot.id)) ?? [],
      market,
      salt: asNumber(bot.id) + today.length,
      formation: parseFormation(bot.formation),
    });
    if (!decision) {
      skipped += 1;
      skippedNoTrade += 1;
      continue;
    }
    attempted += 1;
    try {
      await executeTrade({
        userId: asNumber(bot.id),
        playerId: decision.playerId,
        side: decision.side,
        shares: decision.shares,
        idempotencyKey: `bot:${bot.id}:${today}:${asNumber(bot.bot_trades_today) + 1}`,
      });
      await sql(
        `update users
         set bot_trades_today = bot_trades_today + 1, bot_trades_on = $2::date
         where id = $1`,
        [bot.id, today],
      );
      filled += 1;
    } catch (error) {
      skipped += 1;
      skippedError += 1;
      if (!(error instanceof TradeError)) {
        console.warn(
          `[bots] trade failed for ${bot.nickname}: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        );
      }
    }
  }

  const priceAfter = await sql<{ id: string; current_price: string | number }>(
    "select id, current_price from players where merged_into is null and price_valued = true",
  );
  for (const row of priceAfter) {
    const before = priceBefore.get(row.id);
    if (before != null && Math.abs(asNumber(row.current_price) - before) > 0.0001) {
      console.error(`[bots] price moved during bot round for ${row.id}`);
    }
  }

  const quotaNote =
    skippedQuota === bots.length
      ? "; all bots already used their 1-2 trades for this Asia/Jerusalem day"
      : "";
  console.log(
    `[bots] round (${reason}): attempted=${attempted} filled=${filled} skipped=${skipped}` +
      ` (daily-quota=${skippedQuota}, no-trade=${skippedNoTrade}, errors=${skippedError}${quotaNote})`,
  );
  return { attempted, filled, skipped };
}

export async function runCompetitionMaintenance(reason: string): Promise<void> {
  const { withBackgroundJob } = await import("./job-lock");
  await withBackgroundJob(`competition:${reason}`, () => runCompetitionMaintenanceUnlocked(reason));
}

async function runCompetitionMaintenanceUnlocked(reason: string): Promise<void> {
  const { ensureIndexHistory } = await import("./exchange-index");
  try {
    await seedBotsIfNeeded();
  } catch (error) {
    console.warn(
      `[bots] seed failed (${reason}): ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  try {
    await ensureIndexHistory();
  } catch (error) {
    console.warn(
      `[index] update failed (${reason}): ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  try {
    await runBotTradingRound(reason);
  } catch (error) {
    console.warn(
      `[bots] round failed (${reason}): ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  try {
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow(reason);
  } catch (error) {
    console.warn(
      `[seasons] update failed (${reason}): ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  try {
    const { runEngagementMaintenance } = await import("./notifications");
    await runEngagementMaintenance();
  } catch (error) {
    console.warn(
      `[engage] update failed (${reason}): ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  try {
    const { runDailyCallsMaintenance } = await import("./daily-calls");
    await runDailyCallsMaintenance();
  } catch (error) {
    console.warn(
      `[calls] update failed (${reason}): ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  try {
    const { runDuelMaintenance } = await import("./duels");
    await runDuelMaintenance();
  } catch (error) {
    console.warn(
      `[duels] update failed (${reason}): ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn(
      `[recs] rebuild failed (${reason}): ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
}
