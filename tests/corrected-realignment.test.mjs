import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { publishDailyValuations } = await import("../src/lib/universe-sync.ts");
const {
  runPriceRealignmentOnce,
  runCorrectedTargetRealignmentOnce,
  CORRECTED_REALIGNMENT_KEY,
} = await import("../src/lib/price-realignment.ts");
const { dayKeyInZone } = await import("../src/lib/day-key.ts");

test("second realignment can move a player already realigned once, and runs once", async () => {
  await publishDailyValuations("2026-12-31");
  const players = await sql(
    "select id, current_price, target_price from players where active = true and price_valued = true and current_price > 0 and target_price is not null order by id limit 2",
  );
  const player = players[0];
  await sql("update players set current_price = 10, target_price = 40, prev_price = 10 where id = $1", [player.id]);
  await sql("update price_history set price = 10 where player_id = $1", [player.id]);
  await sql(
    "insert into price_reconstruction (player_id, price_date, price, change_pct, target_price, factors, method) values ($1, '2026-12-20', 9, 1.5, 40, '{}'::jsonb, 'model_reconstruction') on conflict (player_id, price_date) do update set price = excluded.price",
    [player.id],
  );

  const first = await runPriceRealignmentOnce(new Date());
  assert.equal(first.status, "done");
  const afterFirst = await sql("select current_price from players where id = $1", [player.id]);
  assert.equal(Number(afterFirst[0].current_price), 40);

  await sql("update players set target_price = 10 where id = $1", [player.id]);
  const beforeHistory = await sql(
    "select price_date::text as d, price from price_history where player_id = $1 and price_date < $2::date order by price_date",
    [player.id, dayKeyInZone(new Date())],
  );

  const second = await runCorrectedTargetRealignmentOnce(new Date());
  assert.equal(second.status, "done");
  const afterSecond = await sql("select current_price from players where id = $1", [player.id]);
  assert.equal(Number(afterSecond[0].current_price), 10);

  const today = dayKeyInZone(new Date());
  const row = await sql(
    "select factors, origin, price from price_history where player_id = $1 and price_date = $2::date",
    [player.id, today],
  );
  const factors = typeof row[0].factors === "string" ? JSON.parse(row[0].factors) : row[0].factors;
  assert.equal(factors.realignmentCorrected.key, CORRECTED_REALIGNMENT_KEY);
  assert.equal(row[0].origin, "daily");

  for (const prev of beforeHistory) {
    const scaled = await sql(
      "select price from price_history where player_id = $1 and price_date = $2::date",
      [player.id, prev.d.slice(0, 10)],
    );
    assert.ok(Math.abs(Number(scaled[0].price) - Number(prev.price) * 0.25) < 0.05);
  }

  const again = await runCorrectedTargetRealignmentOnce(new Date());
  assert.equal(again.status, "already-done");
  const marker = await sql("select count(*)::int as n from game_meta where key = $1", [CORRECTED_REALIGNMENT_KEY]);
  assert.equal(marker[0].n, 1);
});
