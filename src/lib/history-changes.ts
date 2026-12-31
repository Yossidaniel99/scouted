import { asNumber, sql } from "./db";
import {
  mergeQuoteHistory,
  RECONSTRUCTION_ORIGIN,
  type QuoteHistoryPoint,
} from "./quote-change";
import { riserWindowFromHistory } from "./recommendations";

function pctChange(from: number, to: number): number {
  if (!(from > 0)) return 0;
  return Math.round(((to - from) / from) * 10000) / 100;
}

function shiftDate(iso: string, days: number): string {
  const cursor = new Date(`${iso}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

export type HistoryChangeFields = {
  change7dPct: number | null;
  change7dFrom: string | null;
  change7dTo: string | null;
  change7dDays: number | null;
  change30dPct: number | null;
};

export function historyChangeFields(points: readonly QuoteHistoryPoint[]): HistoryChangeFields {
  const window = riserWindowFromHistory([...points]);
  const chart = mergeQuoteHistory(
    points.filter((point) => point.origin !== RECONSTRUCTION_ORIGIN),
    points.filter((point) => point.origin === RECONSTRUCTION_ORIGIN),
  );
  const last = chart[chart.length - 1];
  let change30dPct: number | null = null;
  if (last && chart.length >= 2) {
    const cutoff = shiftDate(last.date, -30);
    const anchor = [...chart].reverse().find((point) => point.date <= cutoff) ?? chart[0]!;
    change30dPct = pctChange(anchor.price, last.price);
  }
  return {
    change7dPct: window?.changePct ?? null,
    change7dFrom: window?.fromDate ?? null,
    change7dTo: window?.toDate ?? null,
    change7dDays: window?.days ?? null,
    change30dPct,
  };
}

const CHANGE_SQL = `
with targets as materialized (
  select pl.id as player_id,
         coalesce(
           (select h.price_date
            from price_history h
            where h.player_id = pl.id
              and (h.origin = 'reset'
                   or (jsonb_typeof(h.factors) = 'object' and h.factors ? 'reset'))
            order by h.price_date desc
            limit 1),
           (select h.price_date
            from price_history h
            where h.player_id = pl.id
            order by h.price_date asc
            limit 1)
         ) as join_date
  from players pl
  where pl.id = any($1::text[])
),
bounds as materialized (
  select t.player_id, t.join_date,
         exists (
           select 1 from price_reconstruction r
           where r.player_id = t.player_id
             and (t.join_date is null or r.price_date < t.join_date)
             and r.price > 0
         ) as has_recon,
         greatest(
           (select h.price_date from price_history h
            where h.player_id = t.player_id and h.price_date >= t.join_date and h.price > 0
            order by h.price_date desc limit 1),
           (select r.price_date from price_reconstruction r
            where r.player_id = t.player_id
              and (t.join_date is null or r.price_date < t.join_date)
              and r.price > 0
            order by r.price_date desc limit 1)
         ) as last_date
  from targets t
),
selected as materialized (
  select distinct on (b.player_id, s.price_date)
         b.player_id, s.price_date, s.price::float8 as price, s.origin, s.is_reset,
         b.has_recon, b.last_date
  from bounds b
  cross join lateral (
    (select h.price_date, h.price, h.origin,
            (h.origin = 'reset' or (jsonb_typeof(h.factors) = 'object' and h.factors ? 'reset')) as is_reset
     from price_history h
     where h.player_id = b.player_id and h.price_date >= b.join_date and h.price > 0
     order by h.price_date desc limit 14)
    union all
    (select r.price_date, r.price, 'model_reconstruction'::text, false
     from price_reconstruction r
     where r.player_id = b.player_id
       and (b.join_date is null or r.price_date < b.join_date) and r.price > 0
     order by r.price_date desc limit 14)
    union all
    (select h.price_date, h.price, h.origin,
            (h.origin = 'reset' or (jsonb_typeof(h.factors) = 'object' and h.factors ? 'reset'))
     from price_history h
     where h.player_id = b.player_id and h.price_date >= b.join_date and h.price > 0
       and not (h.origin = 'reset' or (jsonb_typeof(h.factors) = 'object' and h.factors ? 'reset'))
     order by h.price_date desc limit 8)
    union all
    (select h.price_date, h.price, h.origin,
            (h.origin = 'reset' or (jsonb_typeof(h.factors) = 'object' and h.factors ? 'reset'))
     from price_history h
     where h.player_id = b.player_id and h.price_date >= b.join_date and h.price > 0
     order by h.price_date asc limit 1)
    union all
    (select r.price_date, r.price, 'model_reconstruction'::text, false
     from price_reconstruction r
     where r.player_id = b.player_id
       and (b.join_date is null or r.price_date < b.join_date) and r.price > 0
     order by r.price_date asc limit 1)
    union all
    (select h.price_date, h.price, h.origin,
            (h.origin = 'reset' or (jsonb_typeof(h.factors) = 'object' and h.factors ? 'reset'))
     from price_history h
     where h.player_id = b.player_id and h.price_date >= b.join_date and h.price > 0
       and h.price_date <= b.last_date - 30
     order by h.price_date desc limit 1)
    union all
    (select r.price_date, r.price, 'model_reconstruction'::text, false
     from price_reconstruction r
     where r.player_id = b.player_id
       and (b.join_date is null or r.price_date < b.join_date) and r.price > 0
       and r.price_date <= b.last_date - 30
     order by r.price_date desc limit 1)
  ) s (price_date, price, origin, is_reset)
  order by b.player_id, s.price_date
),
chart as materialized (
  select selected.*,
         min(price_date) over (partition by player_id) as first_date,
         count(*) over (partition by player_id) as n
  from selected
),
last_pts as (
  select distinct on (player_id)
    player_id, price_date as last_date, price as last_price, n, is_reset as last_reset
  from chart
  order by player_id, price_date desc
),
first_pts as (
  select distinct on (player_id)
    player_id, price as first_price
  from chart
  order by player_id, price_date asc
),
anchor_30 as (
  select distinct on (c.player_id)
    c.player_id, c.price as anchor_price
  from chart c
  join last_pts l on l.player_id = c.player_id
  where c.price_date <= (l.last_date - 30)
  order by c.player_id, c.price_date desc
),
reset_cut as (
  select player_id, max(price_date) as reset_date
  from chart
  where is_reset and not has_recon
  group by player_id
),
riser_src as (
  select c.*
  from chart c
  left join reset_cut r on r.player_id = c.player_id
  where case
    when c.has_recon then (not c.is_reset or c.price_date = c.last_date)
    else c.price_date >= coalesce(r.reset_date, c.first_date)
  end
),
riser_ranked as (
  select
    player_id,
    price_date,
    price,
    row_number() over (partition by player_id order by price_date desc) as rn_desc
  from riser_src
),
riser_window as (
  select * from riser_ranked where rn_desc <= 8
),
riser_bounds as (
  select
    player_id,
    min(price_date) as from_date,
    max(price_date) as to_date,
    (array_agg(price order by price_date asc))[1] as first_price,
    (array_agg(price order by price_date desc))[1] as last_price,
    count(*) as pts
  from riser_window
  group by player_id
),
spark_ranked as (
  select
    player_id,
    price,
    price_date,
    row_number() over (partition by player_id order by price_date desc) as rn,
    count(*) over (partition by player_id) as n
  from chart
),
spark as (
  select
    player_id,
    case
      when max(n) = 1 then jsonb_agg(price order by price_date asc) || jsonb_agg(price order by price_date asc)
      else jsonb_agg(price order by price_date asc)
    end as spark
  from spark_ranked
  where rn <= 14
  group by player_id
),
week_anchor as (
  select distinct on (s.player_id)
    s.player_id, s.price as week_price
  from spark_ranked s
  where s.rn = least(8, s.n)
  order by s.player_id
),
live as (
  select
    player_id,
    price_date,
    price,
    is_reset,
    row_number() over (partition by player_id order by price_date desc) as rn
  from chart
  where origin <> 'model_reconstruction'
),
live_last as (
  select player_id, price as last_price, is_reset as last_reset
  from live
  where rn = 1
),
live_prev as (
  select player_id, price as prev_price
  from live
  where rn = 2
),
computed as (
  select p.id,
    case
      when rb.pts >= 2
       and rb.last_price > rb.first_price
       and (rb.to_date - rb.from_date + 1) >= 2
      then round(((rb.last_price - rb.first_price) / rb.first_price * 100)::numeric, 2)
      else null
    end as change_7d_pct,
    case
      when rb.pts >= 2
       and rb.last_price > rb.first_price
       and (rb.to_date - rb.from_date + 1) >= 2
      then rb.from_date
      else null
    end as change_7d_from,
    case
      when rb.pts >= 2
       and rb.last_price > rb.first_price
       and (rb.to_date - rb.from_date + 1) >= 2
      then rb.to_date
      else null
    end as change_7d_to,
    case
      when rb.pts >= 2
       and rb.last_price > rb.first_price
       and (rb.to_date - rb.from_date + 1) >= 2
      then (rb.to_date - rb.from_date + 1)
      else null
    end as change_7d_days,
    case
      when lp.n >= 2 and coalesce(a.anchor_price, fp.first_price) > 0
      then round(((lp.last_price - coalesce(a.anchor_price, fp.first_price))
                  / coalesce(a.anchor_price, fp.first_price) * 100)::numeric, 2)
      else null
    end as change_30d_pct,
    case
      when lp.n <= 1 or lp.last_reset then 0
      when wa.week_price > 0
      then round(((lp.last_price - wa.week_price) / wa.week_price * 100)::numeric, 2)
      else 0
    end as week_change_pct,
    coalesce(sp.spark, p.spark) as spark,
    case
      when ll.last_reset then ll.last_price
      else coalesce(lv.prev_price, ll.last_price, p.prev_price)
    end as prev_price,
    case
      when ll.last_reset then 0
      when lv.prev_price > 0
      then round(((ll.last_price - lv.prev_price) / lv.prev_price * 100)::numeric, 2)
      else p.change_pct
    end as change_pct
  from last_pts lp
  left join first_pts fp on fp.player_id = lp.player_id
  left join anchor_30 a on a.player_id = lp.player_id
  left join riser_bounds rb on rb.player_id = lp.player_id
  left join spark sp on sp.player_id = lp.player_id
  left join week_anchor wa on wa.player_id = lp.player_id
  left join live_last ll on ll.player_id = lp.player_id
  left join live_prev lv on lv.player_id = lp.player_id
  join players p on p.id = lp.player_id
)
update players p
set change_7d_pct = c.change_7d_pct,
    change_7d_from = c.change_7d_from,
    change_7d_to = c.change_7d_to,
    change_7d_days = c.change_7d_days,
    change_30d_pct = c.change_30d_pct,
    week_change_pct = c.week_change_pct,
    spark = c.spark,
    prev_price = c.prev_price,
    change_pct = c.change_pct
from computed c
where p.id = c.id
  and (p.change_7d_pct, p.change_7d_from, p.change_7d_to, p.change_7d_days, p.change_30d_pct, p.week_change_pct, p.spark, p.prev_price, p.change_pct)
      is distinct from
      (c.change_7d_pct::numeric(10,4), c.change_7d_from, c.change_7d_to, c.change_7d_days, c.change_30d_pct::numeric(10,4), c.week_change_pct::numeric(10,4), c.spark::jsonb, c.prev_price::numeric(14,4), c.change_pct::numeric(10,4))
`;

/** Recompute stored 7d/30d fields, weekly %, daily % and spark in Postgres. */
export async function refreshHistoryChangeFields(playerId?: string | null): Promise<number> {
  if (playerId != null) {
    await sql(CHANGE_SQL, [[playerId]]);
  } else {
    let cursor: string | null = null;
    for (;;) {
      const batch: { id: string }[] = await sql<{ id: string }>(
        "select id from players where ($1::text is null or id > $1) order by id limit 500",
        [cursor],
      );
      if (batch.length === 0) break;
      cursor = batch[batch.length - 1]!.id;
      await sql(CHANGE_SQL, [batch.map((player) => player.id)]);
    }
  }
  const rows = await sql<{ cnt: string | number }>(
    `select count(*) as cnt from players
     where ($1::text is null or id = $1)`,
    [playerId ?? null],
  );
  return asNumber(rows[0]?.cnt ?? 0);
}

export async function refreshDisplayedQuoteFields(playerId?: string | null): Promise<number> {
  return refreshHistoryChangeFields(playerId);
}
