-- Fail quickly rather than queue requests behind a blocked exclusive lock.
set local lock_timeout = '10s';

-- Downsampled chart series and a merged quote-history view so Node never loads
-- every player's full reconstructed history. Live prices, trades, holdings,
-- cash ledger and standings are untouched.

create or replace view merged_quote_history as
with live as (
  select
    player_id,
    price_date,
    price,
    origin,
    factors,
    (
      origin = 'reset'
      or (jsonb_typeof(factors) = 'object' and factors ? 'reset')
    ) as is_reset
  from price_history
),
last_reset as (
  select player_id, max(price_date) as reset_date
  from live
  where is_reset
  group by player_id
),
live_window as (
  select l.player_id, l.price_date, l.price, l.origin, l.factors, l.is_reset
  from live l
  left join last_reset r on r.player_id = l.player_id
  where r.reset_date is null or l.price_date >= r.reset_date
),
join_dates as (
  select player_id, min(price_date) as join_date
  from live_window
  group by player_id
),
recon as (
  select
    p.player_id,
    p.price_date,
    p.price,
    'model_reconstruction'::text as origin,
    p.factors,
    false as is_reset
  from price_reconstruction p
  left join join_dates j on j.player_id = p.player_id
  where j.join_date is null or p.price_date < j.join_date
)
select player_id, price_date, price, origin, factors, is_reset
from recon
union all
select player_id, price_date, price, origin, factors, is_reset
from live_window;

create table if not exists player_chart_points (
  player_id text not null,
  price_date date not null,
  price numeric(14, 4) not null,
  origin text not null,
  grain text not null,
  constraint player_chart_points_pk primary key (player_id, price_date),
  constraint player_chart_points_grain_check check (grain in ('daily', 'weekly'))
);

create index if not exists player_chart_points_player_date_idx
  on player_chart_points (player_id, price_date);
