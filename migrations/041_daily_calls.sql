-- Daily Calls: three football-player rise picks per human per Jerusalem call day.
-- Play-money only. Bots are excluded in application queries.

create table if not exists daily_call_rounds (
  day_key text primary key,
  resolve_day text not null,
  locked_at timestamptz,
  resolved_at timestamptz,
  human_callers integer not null default 0,
  constraint daily_call_rounds_callers_nonnegative check (human_callers >= 0)
);

create table if not exists daily_calls (
  user_id bigint not null references users (id) on delete cascade,
  day_key text not null references daily_call_rounds (day_key) on delete cascade,
  player_ids text[] not null,
  submitted_at timestamptz not null default now(),
  score integer,
  constraint daily_calls_pk primary key (user_id, day_key),
  constraint daily_calls_three check (cardinality(player_ids) = 3),
  constraint daily_calls_score_nonnegative check (score is null or score >= 0)
);

create index if not exists daily_calls_day_idx on daily_calls (day_key);

create table if not exists daily_call_picks (
  day_key text not null,
  user_id bigint not null,
  player_id text not null,
  change_pct numeric(12, 4),
  correct boolean,
  caller_count integer,
  rarity_mult numeric(8, 4),
  points integer,
  constraint daily_call_picks_pk primary key (day_key, user_id, player_id),
  constraint daily_call_picks_call_fk
    foreign key (user_id, day_key) references daily_calls (user_id, day_key) on delete cascade
);

create index if not exists daily_call_picks_day_player_idx
  on daily_call_picks (day_key, player_id);

create table if not exists daily_call_totals (
  user_id bigint primary key references users (id) on delete cascade,
  total_score integer not null default 0,
  days_played integer not null default 0,
  current_streak integer not null default 0,
  best_streak integer not null default 0,
  last_call_day text,
  updated_at timestamptz not null default now(),
  constraint daily_call_totals_score_nonnegative check (total_score >= 0),
  constraint daily_call_totals_days_nonnegative check (days_played >= 0),
  constraint daily_call_totals_streak_nonnegative check (current_streak >= 0),
  constraint daily_call_totals_best_nonnegative check (best_streak >= 0)
);

create index if not exists daily_call_totals_score_idx
  on daily_call_totals (total_score desc, days_played desc);

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications
  add constraint notifications_kind_check check (
    kind in (
      'price_move',
      'match_event',
      'season_result',
      'streak_reminder',
      'daily_call_result'
    )
  );
