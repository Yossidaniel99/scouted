-- Daily scout, login streaks, notifications, peaks, and optional web push.

create table if not exists daily_scout_reveals (
  user_id bigint not null references users (id) on delete cascade,
  day_key text not null,
  player_ids text[] not null,
  revealed_at timestamptz not null default now(),
  constraint daily_scout_reveals_pk primary key (user_id, day_key),
  constraint daily_scout_three check (cardinality(player_ids) = 3)
);

create table if not exists login_streaks (
  user_id bigint primary key references users (id) on delete cascade,
  streak_count integer not null default 0,
  last_claim_day text,
  time_zone text not null default 'Asia/Jerusalem',
  updated_at timestamptz not null default now(),
  constraint login_streaks_count_nonnegative check (streak_count >= 0)
);

create table if not exists notifications (
  id bigint generated always as identity primary key,
  user_id bigint not null references users (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  href text,
  dedupe_key text not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint notifications_kind_check check (
    kind in ('price_move', 'match_event', 'season_result', 'streak_reminder')
  ),
  constraint notifications_dedupe unique (user_id, dedupe_key)
);

create index if not exists notifications_user_created_idx
  on notifications (user_id, created_at desc);
create index if not exists notifications_user_unread_idx
  on notifications (user_id)
  where read_at is null;

create table if not exists user_peaks (
  user_id bigint primary key references users (id) on delete cascade,
  peak_value numeric(18, 6) not null,
  updated_at timestamptz not null default now()
);

create table if not exists push_subscriptions (
  id bigint generated always as identity primary key,
  user_id bigint not null references users (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  constraint push_subscriptions_endpoint_unique unique (endpoint)
);

create index if not exists push_subscriptions_user_idx on push_subscriptions (user_id);
