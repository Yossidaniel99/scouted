#!/usr/bin/env node
/**
 * List active players whose stored age or birth date is missing or invalid.
 * Usage: DATABASE_URL=postgres://... node scripts/list-invalid-ages.mjs
 */
import pg from "pg";

const url = process.env.DATABASE_URL?.trim() ?? "";
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const client = new pg.Client({
  connectionString: url,
  ssl: url.includes("render.com") ? { rejectUnauthorized: false } : undefined,
});
await client.connect();

const asOf = new Date().toISOString().slice(0, 10);
const { rows } = await client.query(
  `select
     id,
     name,
     league,
     club,
     birth_date,
     age,
     current_price,
     target_price,
     case
       when birth_date is not null and (
         birth_date > $1::date
         or extract(year from age($1::date, birth_date)) < 15
         or extract(year from age($1::date, birth_date)) > 45
       ) then 'invalid_birth_date'
       when age is null then 'missing_age'
       when age < 15 or age > 45 then 'age_out_of_range'
       when birth_date is not null
         and age is distinct from extract(year from age($1::date, birth_date))::int
         then 'age_mismatch'
       else null
     end as reason
   from players
   where active = true
     and merged_into is null
     and (
       age is null
       or age < 15
       or age > 45
       or (
         birth_date is not null and (
           birth_date > $1::date
           or extract(year from age($1::date, birth_date)) < 15
           or extract(year from age($1::date, birth_date)) > 45
           or age is distinct from extract(year from age($1::date, birth_date))::int
         )
       )
     )
   order by league, name`,
  [asOf],
);

console.log(`invalid_active_players\t${rows.length}`);
console.log("id\tname\tleague\tclub\tbirth_date\tage\tcurrent_price\ttarget_price\treason");
for (const row of rows) {
  const birth =
    row.birth_date instanceof Date
      ? row.birth_date.toISOString().slice(0, 10)
      : row.birth_date ?? "";
  console.log(
    [
      row.id,
      row.name,
      row.league,
      row.club,
      birth,
      row.age ?? "",
      row.current_price,
      row.target_price ?? "",
      row.reason,
    ].join("\t"),
  );
}

await client.end();
