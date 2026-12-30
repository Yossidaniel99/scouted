import priorSeasonStats from "../../data/prior_season_stats.json" with { type: "json" };
import { sql } from "@/lib/db";

type PriorRow = [
  number,
  number,
  number | null,
  number | null,
  number,
  number,
  number | null,
  number,
  number,
  number | null,
];

let loadPromise: Promise<void> | null = null;

/**
 * Loads cached API-Football domestic stats for completed seasons 2023, 2024 and 2025.
 * Past seasons are final, so this runs once and never calls the provider.
 */
export function loadPriorSeasonStatsIfNeeded(): Promise<void> {
  if (!loadPromise) {
    loadPromise = loadPriorSeasonStats().catch((error) => {
      loadPromise = null;
      throw error;
    });
  }
  return loadPromise;
}

async function loadPriorSeasonStats(): Promise<void> {
  const existing = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from player_season_stats",
  );
  if (Number(existing[0]?.cnt ?? 0) > 0) return;

  const rows = priorSeasonStats as PriorRow[];
  const chunkSize = 400;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const values: unknown[] = [];
    const placeholders = chunk.map((row, idx) => {
      const base = idx * 10;
      values.push(...row);
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10})`;
    });
    await sql(
      `insert into player_season_stats
         (api_player_id, season, league_id, team_id, appearances, minutes, rating, goals, assists, team_played)
       values ${placeholders.join(",")}
       on conflict (api_player_id, season) do nothing`,
      values,
    );
  }
}
