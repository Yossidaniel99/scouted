-- Per-league API-Football season currently used for squads, standings, fixtures and injuries.
-- Safe on production: additive table only.

create table if not exists league_season_state (
  league_id integer primary key,
  season integer not null,
  season_start date,
  season_end date,
  verified_at timestamptz not null default now()
);
