import { asNumber, sql } from "./db";
import { dateOnly } from "./player-age";

export type InvalidAgeRow = {
  id: string;
  name: string;
  league: string;
  club: string;
  birth_date: string | null;
  age: number | null;
  current_price: number;
  target_price: number | null;
  reason: string;
};

const INVALID_BIRTH_SQL = `
  birth_date is not null
  and (
    birth_date > $1::date
    or extract(year from age($1::date, birth_date)) < 15
    or extract(year from age($1::date, birth_date)) > 45
  )
`;

/** Active players whose stored age or birth date cannot be used. */
export async function listInvalidActiveAges(
  asOf = new Date().toISOString().slice(0, 10),
): Promise<InvalidAgeRow[]> {
  const rows = await sql<{
    id: string;
    name: string;
    league: string;
    club: string;
    birth_date: string | Date | null;
    age: number | null;
    current_price: string | number;
    target_price: string | number | null;
    reason: string;
  }>(
    `select
       id, name, league, club, birth_date, age, current_price, target_price,
       case
         when ${INVALID_BIRTH_SQL} then 'invalid_birth_date'
         when age is null then 'missing_age'
         when age < 15 or age > 45 then 'age_out_of_range'
         when birth_date is not null
           and age is distinct from extract(year from age($1::date, birth_date))::int
           then 'age_mismatch'
         else 'unknown'
       end as reason
     from players
     where active = true
       and merged_into is null
       and (
         age is null
         or age < 15
         or age > 45
         or ${INVALID_BIRTH_SQL}
         or (
           birth_date is not null
           and age is distinct from extract(year from age($1::date, birth_date))::int
         )
       )
     order by league, name`,
    [asOf],
  );

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    league: row.league,
    club: row.club,
    birth_date: dateOnly(row.birth_date),
    age: row.age,
    current_price: asNumber(row.current_price),
    target_price: row.target_price == null ? null : asNumber(row.target_price),
    reason: row.reason,
  }));
}

/**
 * Persist only sourced, validated ages. Unknown ages stay null.
 * Affected valued players are marked rebase_pending so the next publish
 * uses the existing one-time reset instead of a displayed price cliff.
 */
export async function repairInvalidPlayerAges(
  asOf = new Date().toISOString().slice(0, 10),
): Promise<{ repaired: number; queuedResets: number }> {
  const clearedBirth = await sql<{ id: string }>(
    `update players
     set birth_date = null
     where merged_into is null
       and ${INVALID_BIRTH_SQL}
     returning id`,
    [asOf],
  );

  const recomputed = await sql<{ id: string; price_valued: boolean }>(
    `update players
     set age = extract(year from age($1::date, birth_date))::int,
         rebase_pending = case
           when price_valued and age is distinct from extract(year from age($1::date, birth_date))::int
             then true
           else rebase_pending
         end
     where merged_into is null
       and birth_date is not null
       and extract(year from age($1::date, birth_date)) between 15 and 45
       and age is distinct from extract(year from age($1::date, birth_date))::int
     returning id, price_valued`,
    [asOf],
  );

  const clearedAge = await sql<{ id: string; price_valued: boolean }>(
    `update players
     set age = null,
         rebase_pending = case when price_valued then true else rebase_pending end
     where merged_into is null
       and age is not null
       and (age < 15 or age > 45)
     returning id, price_valued`,
  );

  const marker = await sql<{ value: string }>(
    "select value from game_meta where key = 'age_repair_v1' limit 1",
  ).catch(() => []);
  let queuedUnknown = 0;
  if (marker[0]?.value !== "1") {
    const unknown = await sql<{ id: string }>(
      `update players
       set rebase_pending = true
       where merged_into is null
         and price_valued = true
         and age is null
       returning id`,
    );
    queuedUnknown = unknown.length;
    await sql(
      `insert into game_meta (key, value) values ('age_repair_v1', '1')
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
    ).catch(() => undefined);
  }

  const repaired = clearedBirth.length + recomputed.length + clearedAge.length;
  const queuedResets =
    recomputed.filter((row) => row.price_valued).length +
    clearedAge.filter((row) => row.price_valued).length +
    queuedUnknown;
  return { repaired, queuedResets };
}
