import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { publishDailyValuations } = await import("../src/lib/universe-sync.ts");
const { runPriceRealignmentOnce, runCorrectedTargetRealignmentOnce, runDampedTargetRealignmentOnce, DAMPED_REALIGNMENT_KEY: REALIGNMENT_KEY } = await import("../src/lib/price-realignment.ts");
const { dayKeyInZone } = await import("../src/lib/day-key.ts");

test("third realignment moves previously realigned prices to damped targets and runs once", async () => {
  await publishDailyValuations("2026-12-31");
  const players = await sql(
    "select id, current_price, target_price from players where active = true and price_valued = true and current_price > 0 and target_price is not null order by id limit 6",
  );
  assert.ok(players.length >= 4);

  const farUp = players[0];
  const farDown = players[1];
  const near = players[2];
  const held = players[3];

  async function setPrice(id, price, target) {
    await sql("update players set current_price = $2, target_price = $3, prev_price = $2, change_pct = 6 where id = $1", [id, price, target]);
    await sql("update price_history set price = $2 where player_id = $1", [id, price]);
    await sql(
      `insert into price_reconstruction (player_id, price_date, price, change_pct, target_price, factors, method)
       values ($1, '2026-12-20', $2, 1.5, $3, '{}'::jsonb, 'model_reconstruction')
       on conflict (player_id, price_date) do update set price = excluded.price`,
      [id, price * 0.9, target],
    );
  }

  await setPrice(farUp.id, 10, 40);
  await setPrice(farDown.id, 40, 10);
  await setPrice(near.id, 10, 11);
  await setPrice(held.id, 10, 50);

  await sql(
    "insert into users (nickname, nickname_normalized, cash, is_house, is_bot) values ('humanholder', 'humanholder', 10, false, false)",
  );
  const human = await sql("select id from users where nickname = 'humanholder'");
  await sql(
    "insert into holdings (user_id, player_id, shares, avg_cost) values ($1, $2, 1, 10)",
    [human[0].id, held.id],
  );

  const beforeNear = await sql("select current_price from players where id = $1", [near.id]);
  const beforeHeld = await sql("select current_price from players where id = $1", [held.id]);
  const reconBefore = await sql(
    "select price from price_reconstruction where player_id = $1 and price_date = '2026-12-20'",
    [farUp.id],
  );
  const liveBefore = await sql(
    "select price_date::text as d, price from price_history where player_id = $1 order by price_date",
    [farUp.id],
  );

const today = dayKeyInZone(new Date());
  // Mark the previous passes complete and mark each player as previously realigned today.
  await sql("insert into game_meta (key, value) values ('price_realign_far_gap_v1', '{}'), ('price_realign_corrected_targets_v1', '{}')");
  for (const p of [farUp, farDown, near, held]) {
    await sql(
      "insert into price_history (player_id, price_date, price, change_pct, factors, origin) select id, $2::date, current_price, 0, $3::jsonb, 'daily' from players where id = $1 on conflict (player_id, price_date) do update set price = excluded.price, factors = excluded.factors",
      [p.id, today, JSON.stringify({ realignment: { key: "price_realign_corrected_targets_v1" }, realignmentCorrected: { key: "price_realign_corrected_targets_v1" }, unusedSeason: { applied: true } })],
    );
  }
  const first = await runDampedTargetRealignmentOnce(new Date());
  assert.equal(first.status, "done");
  assert.ok((first.realigned ?? 0) >= 2);
  assert.ok(first.skippedHumanHeld?.some((row) => row.id === held.id));

  const up = await sql("select current_price, change_pct from players where id = $1", [farUp.id]);
  assert.equal(Number(up[0].current_price), 40);
  assert.equal(Number(up[0].change_pct), 0);
  const down = await sql("select current_price, change_pct from players where id = $1", [farDown.id]);
  assert.equal(Number(down[0].current_price), 10);
  assert.equal(Number(down[0].change_pct), 0);

  const nearAfter = await sql("select current_price from players where id = $1", [near.id]);
  assert.equal(Number(nearAfter[0].current_price), Number(beforeNear[0].current_price));
  const heldAfter = await sql("select current_price from players where id = $1", [held.id]);
  assert.equal(Number(heldAfter[0].current_price), Number(beforeHeld[0].current_price));

  const reconAfter = await sql(
    "select price, method from price_reconstruction where player_id = $1 and price_date = '2026-12-20'",
    [farUp.id],
  );
  assert.equal(reconAfter[0].method, "model_reconstruction");
  assert.ok(Math.abs(Number(reconAfter[0].price) - Number(reconBefore[0].price) * 4) < 0.001);

  const liveAfter = await sql(
    "select price_date::text as d, price, change_pct, origin, factors from price_history where player_id = $1 order by price_date",
    [farUp.id],
  );
  const realignRow = liveAfter.find((row) => row.d.slice(0, 10) === today);
  assert.ok(realignRow, "realignment day row");
  assert.equal(Number(realignRow.price), 40);
  assert.equal(Number(realignRow.change_pct), 0);
  assert.equal(realignRow.origin, "daily");
  const factors = typeof realignRow.factors === "string" ? JSON.parse(realignRow.factors) : realignRow.factors;
  assert.ok(factors.realignment);

  for (const row of liveBefore) {
    const date = row.d.slice(0, 10);
    if (date >= today) continue;
    const scaled = liveAfter.find((item) => item.d.slice(0, 10) === date);
    assert.ok(scaled);
    assert.ok(Math.abs(Number(scaled.price) - Number(row.price) * 4) < 0.02, date);
  }

  if (today >= "2027-01-01") {
    await publishDailyValuations(today);
    const persisted = await sql("select factors from price_history where player_id = $1 and price_date = $2::date", [farUp.id, today]);
    const pf = typeof persisted[0].factors === "string" ? JSON.parse(persisted[0].factors) : persisted[0].factors;
    assert.equal(pf.realignmentDamped.key, REALIGNMENT_KEY);
    assert.equal(pf.realignmentCorrected.key, "price_realign_corrected_targets_v1");
  }

  const second = await runDampedTargetRealignmentOnce(new Date());
  assert.equal(second.status, "already-done");
  const upAgain = await sql("select current_price from players where id = $1", [farUp.id]);
  assert.equal(Number(upAgain[0].current_price), 40);
  const marker = await sql("select count(*)::int as n from game_meta where key = $1", [REALIGNMENT_KEY]);
  assert.equal(marker[0].n, 1);

  if (today >= "2027-01-01") {
    await publishDailyValuations(today);
    const kept = await sql(
      "select price, change_pct, factors from price_history where player_id = $1 and price_date = $2::date",
      [farUp.id, today],
    );
    assert.equal(Number(kept[0].price), 40);
    assert.equal(Number(kept[0].change_pct), 0);
  }

  // Even without the global marker, the per-player mark prevents a repeated rescale.
  await sql("delete from game_meta where key = $1", [REALIGNMENT_KEY]);
  await sql("update players set target_price = 10 where id = $1", [farUp.id]);
  await sql(
    "update price_history set factors = factors || '{\"unusedSeason\":{\"applied\":true}}'::jsonb where player_id = $1 and price_date = $2::date",
    [farUp.id, today],
  );
  const repeated = await runDampedTargetRealignmentOnce(new Date());
  assert.equal(repeated.status, "done");
  const unchanged = await sql("select current_price from players where id = $1", [farUp.id]);
  assert.equal(Number(unchanged[0].current_price), 40);
});
