import { sql, withTransaction } from "./db";

export type RefreshStateRow = {
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastReason: string | null;
  nextPostMatchAt: string | null;
};

export type TrackedFixtureRow = {
  fixtureKey: string;
  source: string;
  kickoffAt: string | null;
  estimatedEndAt: string;
  homeTeam: string | null;
  awayTeam: string | null;
  status: string | null;
};

function toIso(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

export async function readRefreshState(): Promise<RefreshStateRow> {
  try {
    const rows = await sql<{
      last_success_at: string | Date | null;
      last_attempt_at: string | Date | null;
      last_reason: string | null;
      next_post_match_at: string | Date | null;
    }>(
      `select last_success_at, last_attempt_at, last_reason, next_post_match_at
         from refresh_state where singleton = true limit 1`,
    );
    const row = rows[0];
    return {
      lastSuccessAt: toIso(row?.last_success_at),
      lastAttemptAt: toIso(row?.last_attempt_at),
      lastReason: row?.last_reason ?? null,
      nextPostMatchAt: toIso(row?.next_post_match_at),
    };
  } catch {
    return {
      lastSuccessAt: null,
      lastAttemptAt: null,
      lastReason: null,
      nextPostMatchAt: null,
    };
  }
}

export async function markRefreshAttempt(reason: string): Promise<void> {
  await sql(
    `insert into refresh_state (singleton, last_attempt_at, last_reason, updated_at)
       values (true, now(), $1, now())
       on conflict (singleton) do update
       set last_attempt_at = now(), last_reason = excluded.last_reason, updated_at = now()`,
    [reason],
  );
}

export async function markRefreshSuccess(
  reason: string,
  nextPostMatchAt: string | null,
): Promise<void> {
  await sql(
    `insert into refresh_state (
         singleton, last_success_at, last_attempt_at, last_reason, next_post_match_at, updated_at
       ) values (true, now(), now(), $1, $2::timestamptz, now())
       on conflict (singleton) do update
       set last_success_at = now(),
           last_attempt_at = now(),
           last_reason = excluded.last_reason,
           next_post_match_at = excluded.next_post_match_at,
           updated_at = now()`,
    [reason, nextPostMatchAt],
  );
}

export async function replaceTrackedFixtures(
  fixtures: TrackedFixtureRow[],
  preservePrevious = false,
): Promise<void> {
  await withTransaction(async (tx) => {
    if (preservePrevious) {
      await tx.query(
        "delete from tracked_fixtures where estimated_end_at + interval '20 minutes' <= now()",
      );
    } else {
      await tx.query("delete from tracked_fixtures");
    }
    for (const fixture of fixtures) {
      await tx.query(
        `insert into tracked_fixtures (
             fixture_key, source, kickoff_at, estimated_end_at, home_team, away_team, status, updated_at
           ) values ($1, $2::text, $3::timestamptz, $4::timestamptz, $5, $6, $7, now())
           on conflict (fixture_key) do update set
             source = excluded.source,
             kickoff_at = excluded.kickoff_at,
             estimated_end_at = excluded.estimated_end_at,
             home_team = excluded.home_team,
             away_team = excluded.away_team,
             status = excluded.status,
             updated_at = now()`,
        [
          fixture.fixtureKey,
          fixture.source,
          fixture.kickoffAt,
          fixture.estimatedEndAt,
          fixture.homeTeam,
          fixture.awayTeam,
          fixture.status,
        ],
      );
    }
  });
}

export async function nextTrackedPostMatchAt(
  now = new Date(),
): Promise<string | null> {
  try {
    const rows = await sql<{ refresh_at: string | Date }>(
      `select (estimated_end_at + interval '20 minutes') as refresh_at
         from tracked_fixtures
        where estimated_end_at + interval '20 minutes' > $1::timestamptz
        order by estimated_end_at asc
        limit 1`,
      [now.toISOString()],
    );
    return toIso(rows[0]?.refresh_at);
  } catch {
    return null;
  }
}
