alter table players alter column season_lineups drop not null;
alter table player_match_stats add column if not exists started boolean;

create table if not exists player_club_lineups (
  api_player_id integer not null,
  season integer not null,
  league_id integer not null,
  team_id integer not null,
  lineups integer,
  fetched_at timestamptz not null default now(),
  primary key (api_player_id, season, league_id, team_id)
);

create table if not exists player_lineup_checks (
  player_id text primary key,
  season integer not null,
  team_id integer not null,
  league_id integer not null,
  checked_at timestamptz not null default now()
);
