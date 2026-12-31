import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";

process.env.PGLITE_MEMORY = "1";

async function applyMigrations(db) {
  const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    await db.exec(await readFile(`migrations/${file}`, "utf8"));
  }
}

test("024 removes only qa_test_xi and VerifyBot652 and is safe to rerun", async () => {
  const db = new PGlite();
  try {
    const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files.filter((name) => name < "024_qa_user_leaderboard_perf.sql")) {
      await db.exec(await readFile(`migrations/${file}`, "utf8"));
    }
    await db.query(
      `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest)
       values
         ('qa_test_xi', 'qa_test_xi', 'qa_test_xi', 'qa_test_xi', 10, false, false, true),
         ('VerifyBot652', 'verifybot652', 'VerifyBot652', 'verifybot652', 10, false, false, true),
         ('keep_me_xi', 'keep_me_xi', 'keep_me_xi', 'keep_me_xi', 10, false, false, true),
         ('VerifyBot653', 'verifybot653', 'VerifyBot653', 'verifybot653', 10, false, false, true)`,
    );
    const qa = await db.query("select id from users where nickname_normalized = 'qa_test_xi'");
    const verify = await db.query("select id from users where nickname = 'VerifyBot652'");
    await db.query("insert into sessions (user_id, token_hash) values ($1, 'qa-session-token-hash')", [
      qa.rows[0].id,
    ]);
    await db.query("insert into sessions (user_id, token_hash) values ($1, 'verify-session-token-hash')", [
      verify.rows[0].id,
    ]);
    await db.exec(await readFile("migrations/024_qa_user_leaderboard_perf.sql", "utf8"));
    await db.exec(await readFile("migrations/024_qa_user_leaderboard_perf.sql", "utf8"));
    const remaining = await db.query(
      "select nickname from users where nickname in ('qa_test_xi', 'VerifyBot652', 'keep_me_xi', 'VerifyBot653') order by nickname",
    );
    assert.deepEqual(
      remaining.rows.map((row) => row.nickname),
      ["VerifyBot653", "keep_me_xi"],
    );
    const sessions = await db.query(
      "select count(*)::int as cnt from sessions where token_hash in ('qa-session-token-hash', 'verify-session-token-hash')",
    );
    assert.equal(sessions.rows[0].cnt, 0);
  } finally {
    await db.close();
  }
});

test("rebase-day index comparison uses the published 100 baseline", async () => {
  const { indexReturnPct, INDEX_REBASE_LEVEL } = await import("../src/lib/exchange-index.ts");
  assert.equal(indexReturnPct(INDEX_REBASE_LEVEL, 100.21), 0.21);
  assert.equal(indexReturnPct(100.21, 100.21), 0);
});

test("index rebuild insert is idempotent", async () => {
  const db = new PGlite();
  try {
    await applyMigrations(db);
    await db.query(
      `insert into index_history (index_date, level, daily_return_pct, constituent_count, method)
       values ('2026-12-31', 100, 0, 10, 'equal_weight_chain')
       on conflict (index_date) do update set level = excluded.level`,
    );
    await db.query(
      `insert into index_history (index_date, level, daily_return_pct, constituent_count, method)
       values ('2026-12-31', 100.21, 0.21, 10, 'equal_weight_chain')
       on conflict (index_date) do update set
         level = excluded.level,
         daily_return_pct = excluded.daily_return_pct,
         constituent_count = excluded.constituent_count,
         method = excluded.method,
         recorded_at = now()`,
    );
    const rows = await db.query("select level from index_history where index_date = '2026-12-31'");
    assert.equal(Number(rows.rows[0].level), 100.21);
  } finally {
    await db.close();
  }
});
