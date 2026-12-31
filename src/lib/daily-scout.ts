import { asNumber, sql } from "./db";
import { visibleLeagues } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { dayKeyInZone, DEFAULT_DAY_ZONE, isValidTimeZone } from "./day-key";
import { isValidPlayerAge } from "./player-age";

export type ScoutCard = {
  id: string;
  name: string;
  shortName: string;
  initials: string;
  age: number;
  club: string;
  position: string;
  price: number;
  changePct: number;
  weekChangePct: number;
  seasonGoals: number | null;
  seasonAssists: number | null;
  seasonMinutes: number | null;
  recentAvgRating: number | null;
};

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export async function revealDailyScout(
  userId: number,
  timeZone?: string | null,
): Promise<{ dayKey: string; cards: ScoutCard[]; alreadyRevealed: boolean }> {
  const zone = isValidTimeZone(timeZone) ? timeZone : DEFAULT_DAY_ZONE;
  const dayKey = dayKeyInZone(new Date(), zone);
  const existing = await sql<{ player_ids: string[] }>(
    "select player_ids from daily_scout_reveals where user_id = $1 and day_key = $2",
    [userId, dayKey],
  );
  let ids = existing[0]?.player_ids ?? [];
  let alreadyRevealed = ids.length === 3;
  if (!alreadyRevealed) {
    const pool = await sql<{
      id: string;
      season_minutes: number | null;
      season_appearances: number | null;
      recent_avg_rating: string | number | null;
    }>(
      `select id, season_minutes, season_appearances, recent_avg_rating
       from players
       where active = true
         and price_valued = true
         and rebase_pending = false
         and merged_into is null
         and age between 15 and 21
         and league_id = any($1::int[])
       order by id asc`,
      [visibleLeagues(extraLeaguesEnabled()).map((league) => league.id)],
    );
    const withStats = pool.filter(
      (row) =>
        (row.season_minutes ?? 0) > 0 ||
        (row.season_appearances ?? 0) > 0 ||
        row.recent_avg_rating != null,
    );
    const source = withStats.length >= 3 ? withStats : pool;
    if (source.length < 3) {
      throw new Error("Daily scout needs three priced football players aged 21 or under");
    }
    const ranked = [...source].sort((a, b) => {
      const left = hashSeed(`${userId}:${dayKey}:${a.id}`);
      const right = hashSeed(`${userId}:${dayKey}:${b.id}`);
      return left - right || a.id.localeCompare(b.id);
    });
    ids = ranked.slice(0, 3).map((row) => row.id);
    await sql(
      `insert into daily_scout_reveals (user_id, day_key, player_ids)
       values ($1, $2, $3::text[])
       on conflict (user_id, day_key) do nothing`,
      [userId, dayKey, ids],
    );
    const saved = await sql<{ player_ids: string[] }>(
      "select player_ids from daily_scout_reveals where user_id = $1 and day_key = $2",
      [userId, dayKey],
    );
    ids = saved[0]?.player_ids ?? ids;
    alreadyRevealed = Boolean(existing[0]);
  }

  const cards = await loadScoutCards(ids);
  return { dayKey, cards, alreadyRevealed };
}

export async function readDailyScout(
  userId: number,
  timeZone?: string | null,
): Promise<{ dayKey: string; cards: ScoutCard[] | null }> {
  const zone = isValidTimeZone(timeZone) ? timeZone : DEFAULT_DAY_ZONE;
  const dayKey = dayKeyInZone(new Date(), zone);
  const existing = await sql<{ player_ids: string[] }>(
    "select player_ids from daily_scout_reveals where user_id = $1 and day_key = $2",
    [userId, dayKey],
  );
  if (!existing[0]) return { dayKey, cards: null };
  return { dayKey, cards: await loadScoutCards(existing[0].player_ids) };
}

async function loadScoutCards(ids: string[]): Promise<ScoutCard[]> {
  if (ids.length === 0) return [];
  const rows = await sql<{
    id: string;
    name: string;
    short_name: string;
    initials: string;
    age: number | null;
    club: string;
    position: string;
    current_price: string | number;
    change_pct: string | number;
    week_change_pct: string | number;
    season_goals: number | null;
    season_assists: number | null;
    season_minutes: number | null;
    recent_avg_rating: string | number | null;
  }>(
    `select id, name, short_name, initials, age, club, position, current_price, change_pct, week_change_pct,
            season_goals, season_assists, season_minutes, recent_avg_rating
     from players
     where id = any($1::text[])`,
    [ids],
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    const age = row.age == null ? null : asNumber(row.age);
    if (!isValidPlayerAge(age) || age > 21) return [];
    return [
      {
        id: row.id,
        name: row.name,
        shortName: row.short_name,
        initials: row.initials,
        age,
        club: row.club,
        position: row.position,
        price: asNumber(row.current_price),
        changePct: asNumber(row.change_pct),
        weekChangePct: asNumber(row.week_change_pct),
        seasonGoals: row.season_goals,
        seasonAssists: row.season_assists,
        seasonMinutes: row.season_minutes,
        recentAvgRating: row.recent_avg_rating == null ? null : asNumber(row.recent_avg_rating),
      },
    ];
  });
}
