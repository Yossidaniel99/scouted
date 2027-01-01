import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";
delete process.env.API_FOOTBALL_KEY;

const { sql } = await import("../src/lib/db.ts");
const { publishDailyValuations } = await import("../src/lib/universe-sync.ts");
const { unusedSeasonFloor, substantialSeasonFloorApplied } = await import("../src/lib/unused-season-damping.ts");
const { latestResetNote } = await import("../src/lib/reset-note.ts");
const { runDampedTargetRealignmentOnce, runCorrectedDataRealignmentOnce } = await import("../src/lib/price-realignment.ts");
const { dayKeyInZone } = await import("../src/lib/day-key.ts");

test("substantial recent season keeps at least half of the pre-damping value", () => {
  const lowCareer = { modelValue: 40, careerEstimate: 3.71, leagueId: 39 };
  assert.equal(unusedSeasonFloor({ ...lowCareer, recentSeasonMinutes: 3129 }), 20);
  assert.equal(substantialSeasonFloorApplied({ ...lowCareer, recentSeasonMinutes: 3129 }), true);
  assert.equal(unusedSeasonFloor({ ...lowCareer, recentSeasonMinutes: 1499 }), 3.71);
  assert.equal(substantialSeasonFloorApplied({ ...lowCareer, recentSeasonMinutes: 1499 }), false);
  assert.equal(unusedSeasonFloor({ modelValue: 20, careerEstimate: 15, leagueId: 39, recentSeasonMinutes: 2000 }), 15);
  assert.equal(substantialSeasonFloorApplied({ modelValue: 20, careerEstimate: 15, leagueId: 39, recentSeasonMinutes: 2000 }), false);
});

test("player page shows only the latest reset or realignment note", () => {
  const note = latestResetNote([
    { date: "2026-12-30", factors: { reset: { previousPrice: 21.4, resetPrice: 47.1 } } },
    { date: "2026-12-31", factors: { realignment: { date: "2026-12-31", oldPrice: 30, newPrice: 20 }, realignmentDamped: { date: "2026-12-31", oldPrice: 30, newPrice: 20 } } },
    { date: "2027-01-01", factors: { realignment: { date: "2027-01-01", oldPrice: 25.5, newPrice: 11.72 }, realignmentDamped: { date: "2027-01-01", oldPrice: 25.5, newPrice: 11.72 } } },
  ]);
  assert.deepEqual(note, { date: "2027-01-01", kind: "realignment", previousPrice: 25.5, newPrice: 11.72 });
  const onlyReset = latestResetNote([{ date: "2026-12-30", factors: { reset: { previousPrice: 21.4, resetPrice: 47.1 } } }]);
  assert.equal(onlyReset?.kind, "reset");
  assert.equal(latestResetNote([{ date: "2027-01-01", factors: {} }]), null);
});

test("transfer list includes source transfers without a numeric fee", () => {
  const chart = readFileSync(new URL("../src/components/CareerValueChart.tsx", import.meta.url), "utf8");
  assert.equal(chart.includes("transfers.filter((marker) => marker.feeMillions != null)"), false);
  const page = readFileSync(new URL("../src/app/player/[id]/page.tsx", import.meta.url), "utf8");
  assert.equal(page.includes("No source entry"), false);
  assert.equal(page.includes("had no player entry"), true);
  assert.equal(page.includes("latestResetNote"), true);
});

test("fourth realignment runs once and skips human-held players", async () => {
  await publishDailyValuations("2026-12-31");
  const players = await sql(
    "select id, current_price, target_price from players where active = true and price_valued = true and current_price > 0 and target_price is not null order by id limit 4",
  );
  assert.ok(players.length >= 3);
  const far = players[0];
  const near = players[1];
  const held = players[2];
  async function setPrice(id, price, target) {
    await sql("update players set current_price = $2, target_price = $3, prev_price = $2 where id = $1", [id, price, target]);
  }
  await setPrice(far.id, 40, 10);
  await setPrice(near.id, 10, 11);
  await setPrice(held.id, 10, 50);
  await sql("insert into users (nickname, nickname_normalized, cash, is_house, is_bot) values ('humanholder4', 'humanholder4', 10, false, false)");
  const human = await sql("select id from users where nickname = 'humanholder4'");
  await sql("insert into holdings (user_id, player_id, shares, avg_cost) values ($1, $2, 1, 10)", [human[0].id, held.id]);
  const today = dayKeyInZone(new Date());
  for (const p of [far, near, held]) {
    await sql(
      "insert into price_history (player_id, price_date, price, change_pct, factors, origin) select id, $2::date, current_price, 0, $3::jsonb, 'daily' from players where id = $1 on conflict (player_id, price_date) do update set factors = excluded.factors",
      [p.id, today, JSON.stringify({ unusedSeason: { applied: true }, realignmentDamped: { key: "price_realign_damped_targets_v1" } })],
    );
  }
  const first = await runCorrectedDataRealignmentOnce(new Date());
  assert.equal(first.status, "done");
  const moved = await sql("select current_price from players where id = $1", [far.id]);
  assert.equal(Number(moved[0].current_price), 10);
  const heldAfter = await sql("select current_price from players where id = $1", [held.id]);
  assert.equal(Number(heldAfter[0].current_price), 10);
  assert.ok(first.skippedHumanHeld?.some((row) => row.id === held.id));
  const second = await runCorrectedDataRealignmentOnce(new Date());
  assert.equal(second.status, "already-done");
  const again = await sql("select current_price from players where id = $1", [far.id]);
  assert.equal(Number(again[0].current_price), 10);
  void runDampedTargetRealignmentOnce;
});
