-- Unified play streak, freeze, and first-party analytics events.

create table if not exists play_streaks (
  user_id bigint primary key references users (id) on delete cascade,
  streak_count integer not null default 0,
  last_play_day text,
  freeze_available integer not null default 0,
  days_since_freeze integer not null default 0,
  updated_at timestamptz not null default now(),
  constraint play_streaks_count_nonnegative check (streak_count >= 0),
  constraint play_streaks_freeze_nonnegative check (freeze_available >= 0)
);

create table if not exists play_days (
  user_id bigint not null references users (id) on delete cascade,
  day_key text not null,
  source text not null,
  created_at timestamptz not null default now(),
  constraint play_days_pk primary key (user_id, day_key)
);

create table if not exists analytics_events (
  id bigint generated always as identity primary key,
  user_id bigint references users (id) on delete set null,
  kind text not null,
  path text,
  created_at timestamptz not null default now(),
  constraint analytics_events_kind_check check (
    kind in (
      'landing',
      'join',
      'first_trade',
      'daily_call_submit',
      'share',
      'duel_create',
      'duel_join',
      'return_visit'
    )
  )
);

create index if not exists analytics_events_kind_created_idx
  on analytics_events (kind, created_at desc);
create index if not exists analytics_events_user_created_idx
  on analytics_events (user_id, created_at desc);
