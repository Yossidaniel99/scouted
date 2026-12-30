-- Career season stats, transfer markers, stored back-calculated values,
-- and a resumable API-Football backfill queue.

create table if not exists player_career_season_stats (
  api_player_id integer not null,
  season integer not null,
  league_id integer not null default 0,
  team_id integer not null default 0,
  league_name text,
  team_name text,
  appearances integer not null default 0,
  minutes integer not null default 0,
  rating numeric(5, 2),
  goals integer not null default 0,
  assists integer not null default 0,
  team_played integer,
  source text not null default 'API-Football',
  fetched_at timestamptz not null default now(),
  constraint player_career_season_stats_pk
    primary key (api_player_id, season, league_id, team_id)
);

create index if not exists player_career_season_stats_player_idx
  on player_career_season_stats (api_player_id, season);

create table if not exists player_transfers (
  api_player_id integer not null,
  transfer_date date not null,
  from_team_id integer not null default 0,
  from_team text,
  to_team_id integer not null default 0,
  to_team text,
  fee_text text,
  fee_millions numeric(12, 3),
  source text not null default 'API-Football',
  fetched_at timestamptz not null default now(),
  constraint player_transfers_pk
    primary key (api_player_id, transfer_date, from_team_id, to_team_id)
);

create index if not exists player_transfers_player_idx
  on player_transfers (api_player_id, transfer_date);

create table if not exists historical_standings (
  league_id integer not null,
  season integer not null,
  team_id integer not null,
  standing_rank integer,
  points integer,
  played integer,
  team_count integer,
  fetched_at timestamptz not null default now(),
  constraint historical_standings_pk primary key (league_id, season, team_id)
);

create table if not exists player_career_values (
  player_id text not null,
  as_of date not null,
  season integer not null,
  model_value numeric(14, 4) not null,
  method text not null,
  inputs jsonb not null default '{}'::jsonb,
  computed_at timestamptz not null default now(),
  constraint player_career_values_pk primary key (player_id, as_of)
);

create index if not exists player_career_values_player_idx
  on player_career_values (player_id, as_of);

create table if not exists career_backfill_state (
  player_id text primary key,
  api_player_id integer not null,
  status text not null default 'pending',
  seasons integer[] not null default '{}',
  seasons_fetched integer[] not null default '{}',
  transfers_fetched boolean not null default false,
  last_error text,
  updated_at timestamptz not null default now(),
  constraint career_backfill_status_check
    check (status in ('pending', 'in_progress', 'complete', 'error', 'skipped'))
);

create index if not exists career_backfill_status_idx
  on career_backfill_state (status, updated_at);

-- Seed career rows from already-stored domestic prior seasons (no API calls).
insert into player_career_season_stats (
  api_player_id, season, league_id, team_id, appearances, minutes, rating, goals, assists, team_played, source
)
select
  api_player_id,
  season,
  coalesce(league_id, 0),
  coalesce(team_id, 0),
  appearances,
  minutes,
  rating,
  goals,
  assists,
  team_played,
  source
from player_season_stats
on conflict (api_player_id, season, league_id, team_id) do nothing;
