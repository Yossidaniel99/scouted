-- Remove MLS (API-Football league 253) from the live universe.
-- Idempotent: refunds any remaining MLS holdings at avg_cost, then marks
-- MLS players and teams inactive. Extra-league rows stay in place.

alter table teams add column if not exists active boolean not null default true;

insert into game_meta (key, value)
select
  'mls_holdings_refund',
  json_build_object(
    'holdings', refund.holdings,
    'users', refund.users,
    'coins', refund.coins,
    'note', 'MLS holdings refunded at avg_cost because league 253 was removed from Exchange XI.'
  )::text
from (
  select
    count(*)::int as holdings,
    count(distinct h.user_id)::int as users,
    coalesce(sum(h.shares * h.avg_cost), 0) as coins
  from holdings h
  join players p on p.id = h.player_id
  where p.league_id = 253
) refund
on conflict (key) do nothing;

insert into trades (user_id, player_id, side, shares, price, total)
select
  h.user_id,
  h.player_id,
  'sell',
  h.shares,
  h.avg_cost,
  round((h.shares * h.avg_cost)::numeric, 2)
from holdings h
join players p on p.id = h.player_id
where p.league_id = 253
  and h.shares > 0
  and h.avg_cost > 0
  and round((h.shares * h.avg_cost)::numeric, 2) > 0;

update users u
set cash = u.cash + refund.amount
from (
  select h.user_id, sum(h.shares * h.avg_cost) as amount
  from holdings h
  join players p on p.id = h.player_id
  where p.league_id = 253
  group by h.user_id
) refund
where u.id = refund.user_id;

delete from holdings h
using players p
where h.player_id = p.id
  and p.league_id = 253;

update players
set active = false
where league_id = 253
  and active = true;

update teams
set active = false
where league_id = 253
  and active = true;

delete from league_strength_fit
where league_id = 253;

delete from league_season_state
where league_id = 253;
