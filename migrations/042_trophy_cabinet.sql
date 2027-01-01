-- Trophy cabinet. Progress is computed from stored trades, holdings, calls,
-- leagues, and later duel results. No invented history is written here.

create table if not exists user_achievements (
  user_id bigint not null references users (id) on delete cascade,
  achievement_id text not null,
  progress integer not null default 0,
  target integer not null,
  unlocked_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint user_achievements_pk primary key (user_id, achievement_id),
  constraint user_achievements_progress_nonnegative check (progress >= 0),
  constraint user_achievements_target_positive check (target > 0)
);

create index if not exists user_achievements_unlocked_idx
  on user_achievements (user_id, unlocked_at desc)
  where unlocked_at is not null;

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications
  add constraint notifications_kind_check check (
    kind in (
      'price_move',
      'match_event',
      'season_result',
      'streak_reminder',
      'daily_call_result',
      'achievement_unlock'
    )
  );
