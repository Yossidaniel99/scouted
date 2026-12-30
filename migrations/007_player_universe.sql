-- Stage A: Top-5 European leagues player universe, per-match stats, injuries, media URLs, trade idempotency

create table if not exists teams (
  api_team_id integer primary key,
  name text not null,
  short_name text not null,
  color text not null,
  logo_url text,
  league_id integer not null,
  league_name text not null,
  standing_rank integer,
  points integer,
  played integer,
  goals_diff integer,
  form text,
  updated_at timestamptz not null default now()
);

create index if not exists teams_league_id_idx on teams (league_id);

create table if not exists players (
  id text primary key,
  api_player_id integer unique,
  name text not null,
  short_name text not null,
  initials text not null,
  birth_date date,
  age integer,
  nationality text,
  flag text not null default '',
  position text not null,
  position_group text not null,
  club text not null,
  club_short text not null,
  club_color text not null,
  club_logo_url text,
  photo_url text,
  api_team_id integer,
  league_id integer,
  league text not null,
  shirt_number integer,
  active boolean not null default true,
  is_legacy_48 boolean not null default false,
  season_appearances integer not null default 0,
  season_lineups integer not null default 0,
  season_minutes integer not null default 0,
  season_rating numeric(5, 2),
  season_goals integer not null default 0,
  season_assists integer not null default 0,
  season_yellow_cards integer not null default 0,
  season_red_cards integer not null default 0,
  current_price numeric(14, 4) not null default 10.0000,
  prev_price numeric(14, 4) not null default 10.0000,
  change_pct numeric(10, 4) not null default 0,
  week_change_pct numeric(10, 4) not null default 0,
  recent_avg_rating numeric(5, 2),
  recent_games_count integer not null default 0,
  traded_volume_7d numeric(14, 2) not null default 0,
  spark jsonb not null default '[]'::jsonb,
  injured boolean not null default false,
  injury_reason text,
  injury_date date,
  search_text text not null default '',
  squad_updated_at timestamptz,
  stats_updated_at timestamptz,
  constraint players_position_group_check check (position_group in ('GK', 'DF', 'MF', 'FW')),
  constraint players_current_price_positive check (current_price > 0)
);

create index if not exists players_active_price_idx on players (active, current_price desc);
create index if not exists players_active_league_price_idx on players (active, league_id, current_price desc);
create index if not exists players_active_team_idx on players (active, api_team_id);
create index if not exists players_active_pos_idx on players (active, position_group, current_price desc);
create index if not exists players_active_age_idx on players (active, age, current_price desc);
create index if not exists players_active_hot_idx on players (active, traded_volume_7d desc, current_price desc);
create index if not exists players_active_change_idx on players (active, change_pct desc);
create index if not exists players_active_rating_idx on players (active, recent_avg_rating desc nulls last);

create table if not exists fixtures (
  api_fixture_id integer primary key,
  league_id integer not null,
  league_name text not null,
  season integer not null default 2026,
  kickoff_at timestamptz,
  match_date date,
  status text not null,
  home_team_id integer not null,
  home_team_name text not null,
  away_team_id integer not null,
  away_team_name text not null,
  home_goals integer,
  away_goals integer,
  players_fetched boolean not null default false,
  players_fetched_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists fixtures_pending_fetch_idx
  on fixtures (match_date desc)
  where status in ('FT', 'AET', 'PEN') and players_fetched = false;

create index if not exists fixtures_league_date_idx
  on fixtures (league_id, match_date desc);

create table if not exists player_match_stats (
  api_fixture_id integer not null references fixtures (api_fixture_id) on delete cascade,
  api_player_id integer not null,
  player_id text,
  api_team_id integer not null,
  match_date date not null,
  league_id integer not null,
  opponent_name text not null,
  fixture_label text not null,
  minutes integer,
  rating numeric(4, 2),
  goals integer not null default 0,
  assists integer not null default 0,
  yellow_cards integer not null default 0,
  red_cards integer not null default 0,
  played boolean not null default false,
  source text not null default 'API-Football',
  constraint player_match_stats_pk primary key (api_fixture_id, api_player_id)
);

create index if not exists player_match_stats_api_player_date_idx
  on player_match_stats (api_player_id, match_date desc);

create index if not exists player_match_stats_pid_date_idx
  on player_match_stats (player_id, match_date desc)
  where player_id is not null;

create table if not exists player_injuries (
  api_player_id integer not null,
  player_id text,
  league_id integer not null,
  injury_type text not null,
  reason text not null,
  fixture_label text,
  injury_date date,
  source text not null default 'API-Football',
  updated_at timestamptz not null default now(),
  constraint player_injuries_pk primary key (api_player_id, league_id)
);

create index if not exists player_injuries_pid_idx
  on player_injuries (player_id)
  where player_id is not null;

create table if not exists universe_sync_state (
  singleton boolean primary key default true,
  last_squad_sync_at timestamptz,
  last_standings_sync_at timestamptz,
  last_fixtures_sync_at timestamptz,
  last_injuries_sync_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint universe_sync_state_singleton check (singleton)
);

insert into universe_sync_state (singleton)
values (true)
on conflict (singleton) do nothing;

alter table trades add column if not exists idempotency_key text;

create unique index if not exists trades_user_idempotency_idx
  on trades (user_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists trades_player_created_at_idx
  on trades (player_id, created_at desc);
