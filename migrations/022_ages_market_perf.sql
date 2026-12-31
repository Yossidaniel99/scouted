-- Repair invalid player ages/birth dates, precompute market ranking fields,
-- and add indexes used by filtered /market listings.
-- Numbered 022 so it can land after the in-flight fractional-share migrations 020/021.

alter table players add column if not exists recent_minutes integer not null default 0;
alter table players add column if not exists form_rank_ok boolean not null default false;

-- Drop garbage birth dates. Do not invent replacements.
update players
set birth_date = null
where birth_date is not null
  and (
    birth_date > current_date
    or extract(year from age(current_date, birth_date)) < 15
    or extract(year from age(current_date, birth_date)) > 45
  );

-- Recompute age from a remaining valid birth date.
update players
set age = extract(year from age(current_date, birth_date))::int
where birth_date is not null
  and extract(year from age(current_date, birth_date)) between 15 and 45
  and age is distinct from extract(year from age(current_date, birth_date))::int;

-- Ages outside the squad range, including values such as 2025, are unknown.
update players
set age = null
where age is not null
  and (age < 15 or age > 45);

-- Queue a one-time reset so the next valuation publish reprices repaired rows
-- through the existing reset path instead of printing a one-day market crash.
update players
set rebase_pending = true
where price_valued = true
  and merged_into is null
  and age is null;

insert into game_meta (key, value)
values ('age_repair_v1', '1')
on conflict (key) do nothing;

with recent as (
  select
    api_player_id,
    minutes,
    row_number() over (
      partition by api_player_id
      order by match_date desc, api_fixture_id desc
    ) as rn
  from player_match_stats
  where played = true
),
agg as (
  select
    api_player_id,
    coalesce(sum(minutes), 0)::int as recent_minutes,
    (count(*) >= 3 and coalesce(sum(minutes), 0) >= 180) as form_rank_ok
  from recent
  where rn <= 5
  group by api_player_id
)
update players p
set recent_minutes = coalesce(agg.recent_minutes, 0),
    form_rank_ok = coalesce(agg.form_rank_ok, false)
from agg
where p.api_player_id = agg.api_player_id;

create index if not exists players_market_league_price_idx
  on players (league_id, current_price desc)
  where active = true;

create index if not exists players_market_league_pos_price_idx
  on players (league_id, position_group, current_price desc)
  where active = true;

create index if not exists players_market_league_team_price_idx
  on players (league_id, api_team_id, current_price desc)
  where active = true;

create index if not exists players_market_hot_idx
  on players (traded_volume_7d desc, current_price desc)
  where active = true;

create index if not exists players_market_change_idx
  on players (change_pct desc, current_price desc)
  where active = true;

create index if not exists players_market_age_price_idx
  on players (age, current_price desc)
  where active = true and age is not null;

create index if not exists players_market_rating_idx
  on players (recent_avg_rating desc nulls last, season_minutes desc)
  where active = true and form_rank_ok = true;

create index if not exists players_price_valued_league_idx
  on players (league_id, current_price desc)
  where active = true and price_valued = true;

create index if not exists price_history_price_date_idx
  on price_history (price_date);

create index if not exists player_match_stats_played_player_date_idx
  on player_match_stats (api_player_id, match_date desc, api_fixture_id desc)
  where played = true;

create index if not exists teams_league_name_idx
  on teams (league_id, name);
