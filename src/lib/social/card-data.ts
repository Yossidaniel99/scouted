import { isIsoDate, todayJerusalem } from "./dates";
import {
  loadLeaderboardCard,
  loadMarketStatCard,
  loadMoversCard,
  loadPlayerCardRow,
  loadPostMatchCard,
  playerLiteToCardFields,
} from "./data";
import { isSocialTemplateId } from "./templates";
import type { SocialCardModel, SocialTemplateId } from "./types";

export async function loadSocialCardModel(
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
    return { kind: "market", templateId: "market_stat", date, tradesToday: stat.tradesToday };
  }

  if (templateId === "post_match") {
    const rows = await loadPostMatchCard(date, isToday);
    const top = rows?.[0];
    const playerId = top?.playerId ?? entityId;
    const player = await loadPlayerCardRow(playerId);
    if (!player) return null;
    const fields = playerLiteToCardFields(player);
    return {
      kind: "player",
      templateId,
      date,
      ...fields,
      changePct: top?.changePct ?? fields.changePct,
      avgRating: top?.rating ?? fields.avgRating,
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
