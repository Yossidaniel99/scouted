import { asNumber, sql } from "./db";
import { visibleLeagues } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";

export type StarterPick = {
  id: string;
  shortName: string;
  club: string;
  position: string;
  price: number;
  changePct: number;
};

export async function readStarterPicks(limit = 6): Promise<StarterPick[]> {
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const rows = await sql<{
    id: string;
    short_name: string;
    club: string;
    position: string;
    current_price: string | number;
    change_pct: string | number;
  }>(
    `select id, short_name, club, position, current_price, change_pct
     from players
     where active = true
       and injured = false
       and price_valued = true
       and rebase_pending = false
       and merged_into is null
       and league_id = any($1::int[])
       and coalesce(season_minutes, 0) >= 180
     order by
       case when current_price <= 40 then 0 else 1 end,
       recent_avg_rating desc nulls last,
       season_minutes desc,
       current_price asc
     limit $2`,
    [leagues, limit],
  );
  return rows.map((row) => ({
    id: row.id,
    shortName: row.short_name,
    club: row.club,
    position: row.position,
    price: asNumber(row.current_price),
    changePct: asNumber(row.change_pct),
  }));
}

export async function userTradeCount(userId: number): Promise<number> {
  const rows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from trades where user_id = $1",
    [userId],
  );
  return asNumber(rows[0]?.cnt ?? 0);
}
