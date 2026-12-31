import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { rebuildRecommendations, readRecommendationBoard, readFitsXi } = await import(
  "../src/lib/recommendations.ts"
);
const { STARTING_CASH } = await import("../src/lib/format.ts");
const { executeTrade } = await import("../src/lib/trade.ts");
const { injuryAvailabilityLabel } = await import("../src/lib/injury-label.ts");
const { riserWindowFromHistory } = await import("../src/lib/recommendations.ts");

async function insertPlayer(input) {
  await sql(
    `insert into players (
      id, name, short_name, initials, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value,
      target_price, season_minutes, recent_avg_rating, recent_games_count, recent_minutes, form_rank_ok,
      week_change_pct, change_pct
    ) values (
      $1, $2, $2, 'RC', $3, 'Spain', '',
      $4, $4, 'Test FC', 'TST', '#333333', 39, 'Premier League',
      true, false, true, false, $5, $5, $2, $5,
      $6, $7, $8, $9, $10, $11,
      $12, 0
    )
    on conflict (id) do nothing`,
    [
      input.id,
      input.id,
      input.age,
      input.pos,
      input.price,
      input.target ?? input.price,
      input.minutes ?? 0,
      input.rating ?? null,
      input.games ?? 0,
      input.recentMinutes ?? 0,
      input.formOk ?? false,
      input.week ?? 0,
    ],
  );
}

async function insertHuman(nickname) {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, cash, is_house, is_bot, is_guest)
     values ($1, $2, $3, false, false, true)
     returning id`,
    [nickname, nickname.toLowerCase(), STARTING_CASH],
  );
  return Number(rows[0].id);
}

test("injury labels use fixture semantics and never call a future date reported", () => {
  assert.equal(
    injuryAvailabilityLabel("2027-01-02", "2026-12-31"),
    "expected to miss match on 2 Jan",
  );
  assert.doesNotMatch(injuryAvailabilityLabel("2027-01-02", "2026-12-31") ?? "", /reported/);
});

test("riser windows use the stored history span rather than a hardcoded 7 days", () => {
  const window = riserWindowFromHistory([
    { date: "2026-12-30", price: 1.09, origin: "reset" },
    { date: "2026-12-31", price: 1.15, origin: "daily" },
  ]);
  assert.ok(window);
  assert.equal(window.days, 2);
  assert.equal(window.fromDate, "2026-12-30");
  assert.equal(window.toDate, "2026-12-31");
});

test("recommendations use stored form, 7-day rises, and model targets only", async () => {
  await insertPlayer({
    id: "formstar",
    age: 24,
    pos: "MF",
    price: 20,
    rating: 7.8,
    games: 4,
    recentMinutes: 320,
    formOk: true,
    minutes: 800,
  });
  await insertPlayer({
    id: "thinForm",
    age: 24,
    pos: "MF",
    price: 18,
    rating: 8.9,
    games: 2,
    recentMinutes: 90,
    formOk: false,
    minutes: 90,
  });
  await insertPlayer({
    id: "riser",
    age: 27,
    pos: "FW",
    price: 15,
    week: 9.5,
    minutes: 400,
  });
  await insertPlayer({
    id: "faller",
    age: 27,
    pos: "FW",
    price: 15,
    week: -4,
    minutes: 400,
  });
  await insertPlayer({
    id: "younggap",
    age: 19,
    pos: "DF",
    price: 10,
    target: 13,
    minutes: 420,
  });
  await insertPlayer({
    id: "youngflat",
    age: 19,
    pos: "DF",
    price: 10,
    target: 9,
    minutes: 420,
  });
  await insertPlayer({
    id: "youngshort",
    age: 18,
    pos: "DF",
    price: 10,
    target: 14,
    minutes: 40,
  });

  await sql(
    `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
     values
       ('riser', '2026-12-30', 13.7, 0, '{}'::jsonb, 'daily'),
       ('riser', '2026-12-31', 15, 9.5, '{}'::jsonb, 'daily')
     on conflict do nothing`,
  );
  await insertPlayer({
    id: "hurtform",
    age: 24,
    pos: "MF",
    price: 20,
    rating: 8.1,
    games: 5,
    recentMinutes: 400,
    formOk: true,
    minutes: 900,
  });
  await sql("update players set injured = true, injury_reason = 'Hamstring', injury_date = '2027-01-02' where id = 'hurtform'");

  await sql("update players set price_updated_at = '2026-12-30T22:30:00Z' where id = 'younggap'");
  const written = await rebuildRecommendations();
  assert.ok(written >= 3);
  const board = await readRecommendationBoard();
  assert.equal(board.basedOnData, true);
  assert.ok(board.inForm.some((card) => card.playerId === "formstar"));
  assert.equal(board.inForm.some((card) => card.playerId === "thinForm"), false);
  assert.match(board.inForm.find((card) => card.playerId === "formstar")?.reason ?? "", /7\.80/);
  assert.match(board.inForm.find((card) => card.playerId === "formstar")?.reason ?? "", /4 of last 5/);
  assert.ok(board.risers.some((card) => card.playerId === "riser"));
  assert.equal(board.risers.some((card) => card.playerId === "faller"), false);
  assert.match(board.risers.find((card) => card.playerId === "riser")?.reason ?? "", /over 2 days, 30 Dec–31 Dec/);
  assert.doesNotMatch(board.risers.find((card) => card.playerId === "riser")?.reason ?? "", /7 days/);
  assert.equal(board.inForm.some((card) => card.playerId === "hurtform"), false);
  // A stored recommendation must also disappear if the player becomes injured before the next rebuild.
  await sql("update players set injured = true, injury_reason = 'Suspended' where id in ('formstar', 'younggap', 'riser')");
  const changedAvailability = await readRecommendationBoard();
  assert.equal(changedAvailability.inForm.some((card) => card.playerId === "formstar"), false);
  assert.equal(changedAvailability.youngModel.some((card) => card.playerId === "younggap"), false);
  assert.match(changedAvailability.risers.find((card) => card.playerId === "riser")?.availability ?? "", /Suspended/);
  await sql("update players set injured = false, injury_reason = null where id in ('formstar', 'younggap', 'riser')");
  assert.ok(board.youngModel.some((card) => card.playerId === "younggap"));
  assert.equal(board.youngModel.some((card) => card.playerId === "youngflat"), false);
  assert.equal(board.youngModel.some((card) => card.playerId === "youngshort"), false);
  assert.match(board.youngModel.find((card) => card.playerId === "younggap")?.reason ?? "", /model target/);
  assert.match(board.youngModel.find((card) => card.playerId === "younggap")?.reason ?? "", /as of 31 Dec/);
  assert.doesNotMatch(JSON.stringify(board), /guarantee|financial advice|sure thing/i);

  const started = Date.now();
  await readRecommendationBoard();
  assert.ok(Date.now() - started < 1000);
});

test("fits your XI respects open slots, cash, and the 20% cap", async () => {
  await insertPlayer({ id: "fitgk", age: 25, pos: "GK", price: 8, minutes: 500 });
  await insertPlayer({ id: "fitfw", age: 22, pos: "FW", price: 50, minutes: 500 });
  await rebuildRecommendations();
  const userId = await insertHuman("FitScout");
  const open = await readFitsXi(userId);
  assert.ok(open.some((card) => card.playerId === "fitgk"));
  assert.ok(open.every((card) => /Open /.test(card.reason) && /20% cap/.test(card.reason)));

  await executeTrade({ userId, playerId: "fitgk", side: "buy", shares: 0.2 });
  const after = await readFitsXi(userId);
  assert.equal(after.some((card) => card.playerId === "fitgk"), false);
});
