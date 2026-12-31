import { isIsoDate, todayJerusalem } from "./dates";
import {
  loadCardSparkline,
  loadLeaderboardCard,
  loadMarketStatCard,
  loadMoversCard,
  loadPlayerCardRow,
  loadPostMatchCard,
  playerLiteToCardFields,
} from "./data";
import { isSocialTemplateId } from "./templates";
import type { SocialCardModel, SocialTemplateId } from "./types";

async function loadCardModel(
  template: string,
  entityId: string,
  dateInput: string | null,
  now = new Date(),
): Promise<SocialCardModel | null> {
  if (!isSocialTemplateId(template)) return null;
  const date = dateInput && isIsoDate(dateInput) ? dateInput : todayJerusalem(now);
  const isToday = date === todayJerusalem(now);
  const templateId = template as SocialTemplateId;

  if (templateId === "daily_movers") {
    const movers = await loadMoversCard(date, isToday);
    if (!movers) return null;
    return {
      kind: "movers",
      templateId: "daily_movers",
      date,
      risers: movers.risers.map((row) => ({ name: row.shortName || row.name, changePct: row.changePct })),
      fallers: movers.fallers.map((row) => ({ name: row.shortName || row.name, changePct: row.changePct })),
    };
  }

  if (templateId === "weekly_leaderboard") {
    const board = await loadLeaderboardCard(date);
    if (!board) return null;
    return {
      kind: "leaderboard",
      templateId: "weekly_leaderboard",
      date,
      periodKey: board.periodKey,
      rows: board.rows.map((row) => ({
        rank: row.rank,
        name: row.displayName || row.nickname,
        returnPct: row.returnPct,
        isBot: row.isBot,
      })),
    };
  }

  if (templateId === "market_stat") {
    const stat = await loadMarketStatCard(date);
    if (!stat) return null;
    return { kind: "market", templateId: "market_stat", date, tradesToday: stat.tradesToday, botTrades: stat.botTrades };
  }

  if (templateId === "post_match") {
    const rows = await loadPostMatchCard(date, isToday);
    const top = rows?.find((row) => row.playerId === entityId) ?? null;
    const player = await loadPlayerCardRow(entityId);
    if (!player) return null;
    const fields = playerLiteToCardFields(player);
    return {
      kind: "player",
      templateId,
      date,
      ...fields,
      ...(top ? { changePct: top.changePct, avgRating: top.rating, price: top.price } : {}),
    };
  }

  const player = await loadPlayerCardRow(entityId);
  if (!player) return null;
  return {
    kind: "player",
    templateId,
    date,
    ...playerLiteToCardFields(player),
  };
}

export async function loadSocialCardModel(
  template: string,
  entityId: string,
  dateInput: string | null,
  now = new Date(),
): Promise<SocialCardModel | null> {
  const model = await loadCardModel(template, entityId, dateInput, now);
  if (!model || model.kind !== "player") return model;
  try {
    const spark = await loadCardSparkline(model.playerId, model.date);
    return { ...model, spark, sparkLabel: "Last 30 days" };
  } catch (error) {
    console.error("[social] sparkline failed for " + model.playerId + ": " + (error instanceof Error ? error.message : String(error)));
    return { ...model, spark: [] };
  }
}
