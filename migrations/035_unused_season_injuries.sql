-- Injury history used by the unused-season damping rule.
-- player_injury_events already stores one row per player per listed fixture.
-- Leagues whose injury feed has no current-season rows fall back to sidelined periods.

create table if not exists player_sidelined_periods (
  api_player_id integer not null,
  start_date date not null,
  end_date date,
  sidelined_type text not null default '',
  fetched_at timestamptz not null default now(),
  constraint player_sidelined_periods_pk primary key (api_player_id, start_date, sidelined_type)
);

create table if not exists player_sidelined_fetches (
  api_player_id integer primary key,
  fetched_at timestamptz not null default now()
);
