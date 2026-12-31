-- Pre-launch daily share-price reconstruction.
-- Live price_history rows stay untouched. Reconstructed points live in their
-- own table so charts can mark them and so index / valuation queries keep
-- reading only published live prices.

create table if not exists price_reconstruction (
  player_id text not null,
  price_date date not null,
  price numeric(14, 4) not null,
  change_pct numeric(10, 4) not null,
  target_price numeric(14, 4),
  factors jsonb not null default '{}'::jsonb,
  method text not null default 'model_reconstruction',
  recorded_at timestamptz not null default now(),
  constraint price_reconstruction_pk primary key (player_id, price_date),
  constraint price_reconstruction_method_check
    check (method in ('model_reconstruction'))
);

create index if not exists price_reconstruction_player_date_idx
  on price_reconstruction (player_id, price_date);

create index if not exists price_reconstruction_date_idx
  on price_reconstruction (price_date);

create table if not exists price_reconstruction_state (
  player_id text primary key,
  status text not null default 'pending',
  join_date date,
  join_price numeric(14, 4),
  anchored boolean not null default false,
  point_count integer not null default 0,
  input_fingerprint text,
  last_error text,
  updated_at timestamptz not null default now(),
  constraint price_reconstruction_status_check
    check (status in ('pending', 'in_progress', 'complete', 'error', 'skipped'))
);

create index if not exists price_reconstruction_state_status_idx
  on price_reconstruction_state (status, updated_at);

create table if not exists fixture_history_backfill (
  league_id integer not null,
  season integer not null,
  fixtures_listed boolean not null default false,
  injuries_fetched boolean not null default false,
  standings_fetched boolean not null default false,
  last_error text,
  updated_at timestamptz not null default now(),
  constraint fixture_history_backfill_pk primary key (league_id, season)
);

create table if not exists player_injury_events (
  api_player_id integer not null,
  league_id integer not null,
  injury_date date not null,
  fixture_id integer not null default 0,
  reason text,
  injury_type text,
  source text not null default 'licensed-feed',
  fetched_at timestamptz not null default now(),
  constraint player_injury_events_pk
    primary key (api_player_id, league_id, injury_date, fixture_id)
);

create index if not exists player_injury_events_player_date_idx
  on player_injury_events (api_player_id, injury_date);

create table if not exists price_reconstruction_meta (
  singleton boolean primary key default true,
  window_start date,
  window_end date,
  last_drain_at timestamptz,
  last_reason text,
  fixtures_pending integer not null default 0,
  players_pending integer not null default 0,
  rebuilt_after_fixtures boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint price_reconstruction_meta_singleton check (singleton)
);

insert into price_reconstruction_meta (singleton)
values (true)
on conflict (singleton) do nothing;
