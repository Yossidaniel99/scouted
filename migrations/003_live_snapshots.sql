create table if not exists live_snapshots (
  snapshot_key text primary key,
  payload jsonb not null,
  fetched_at timestamptz not null default now()
);

create table if not exists api_football_usage (
  usage_date date primary key,
  request_count integer not null default 0,
  updated_at timestamptz not null default now(),
  constraint api_football_usage_count_nonnegative check (request_count >= 0)
);
