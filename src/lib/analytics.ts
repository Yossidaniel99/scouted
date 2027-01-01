import { asNumber, sql } from "./db";

export type AnalyticsKind =
  | "landing"
  | "join"
  | "first_trade"
  | "daily_call_submit"
  | "share"
  | "duel_create"
  | "duel_join"
  | "return_visit";

export async function recordAnalyticsEvent(input: {
  kind: AnalyticsKind;
  userId?: number | null;
  path?: string | null;
}): Promise<void> {
  await sql(
    `insert into analytics_events (user_id, kind, path)
     values ($1, $2, $3)`,
    [input.userId ?? null, input.kind, input.path ?? null],
  );
}

export async function readRetentionCohorts(): Promise<
  Array<{ day: string; users: number; d1: number; d7: number; d30: number }>
> {
  const rows = await sql<{
    day: string;
    users: string | number;
    d1: string | number;
    d7: string | number;
    d30: string | number;
  }>(
    `with joins as (
       select user_id, min(created_at)::date as day
       from analytics_events
       where kind = 'join' and user_id is not null
       group by user_id
     )
     select
       j.day::text as day,
       count(*) as users,
       count(*) filter (
         where exists (
           select 1 from analytics_events e
           where e.user_id = j.user_id
             and e.created_at::date = j.day + 1
         )
       ) as d1,
       count(*) filter (
         where exists (
           select 1 from analytics_events e
           where e.user_id = j.user_id
             and e.created_at::date = j.day + 7
         )
       ) as d7,
       count(*) filter (
         where exists (
           select 1 from analytics_events e
           where e.user_id = j.user_id
             and e.created_at::date = j.day + 30
         )
       ) as d30
     from joins j
     group by j.day
     order by j.day desc
     limit 30`,
  );
  return rows.map((row) => ({
    day: row.day,
    users: asNumber(row.users),
    d1: asNumber(row.d1),
    d7: asNumber(row.d7),
    d30: asNumber(row.d30),
  }));
}

export async function readFunnel(): Promise<{
  landing: number;
  join: number;
  firstTrade: number;
  firstCall: number;
}> {
  const rows = await sql<{ kind: string; cnt: string | number }>(
    `select kind, count(distinct coalesce(user_id::text, id::text)) as cnt
     from analytics_events
     where kind in ('landing', 'join', 'first_trade', 'daily_call_submit')
     group by kind`,
  );
  const byKind = new Map(rows.map((row) => [row.kind, asNumber(row.cnt)]));
  return {
    landing: byKind.get("landing") ?? 0,
    join: byKind.get("join") ?? 0,
    firstTrade: byKind.get("first_trade") ?? 0,
    firstCall: byKind.get("daily_call_submit") ?? 0,
  };
}
