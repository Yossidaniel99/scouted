-- Prior completed seasons (2023, 2024, 2025) of domestic top-5 stats.
-- Past seasons are final; rows are loaded once from data/prior_season_stats.json.

create table if not exists player_season_stats (
  api_player_id integer not null,
  season integer not null,
  league_id integer,
  team_id integer,
  appearances integer not null default 0,
  minutes integer not null default 0,
  rating numeric(5, 2),
  goals integer not null default 0,
  assists integer not null default 0,
  team_played integer,
  source text not null default 'API-Football',
  constraint player_season_stats_pk primary key (api_player_id, season)
);

create index if not exists player_season_stats_season_idx
  on player_season_stats (season);
