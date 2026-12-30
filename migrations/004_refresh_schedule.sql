create table if not exists refresh_state (
  singleton boolean primary key default true,
  last_success_at timestamptz,
  last_attempt_at timestamptz,
  last_reason text,
  next_post_match_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint refresh_state_singleton check (singleton)
);

insert into refresh_state (singleton)
values (true)
on conflict (singleton) do nothing;

create table if not exists tracked_fixtures (
  fixture_key text primary key,
  source text not null,
  kickoff_at timestamptz,
  estimated_end_at timestamptz not null,
  home_team text,
  away_team text,
  status text,
  updated_at timestamptz not null default now()
);

create index if not exists tracked_fixtures_estimated_end_at_idx
  on tracked_fixtures (estimated_end_at);
