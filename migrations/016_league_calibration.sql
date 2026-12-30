-- Production fee calibration for extra leagues. Additive and safe on existing data.

create table if not exists league_strength_fit (
  league_id integer primary key,
  fitted_strength numeric(6, 4) not null,
  shrunk_strength numeric(6, 4) not null,
  ci_low numeric(6, 4),
  ci_high numeric(6, 4),
  sample_n integer not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists league_calibration_report (
  id integer primary key default 1,
  status text not null,
  report jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint league_calibration_singleton check (id = 1)
);

create table if not exists league_transfer_sync (
  api_team_id integer primary key,
  league_id integer not null,
  fetched_at timestamptz not null default now()
);
