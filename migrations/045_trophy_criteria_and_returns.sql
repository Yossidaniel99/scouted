-- Tighten trophy criteria and revoke rows awarded under the old rules.
-- Friend league requires joining someone else's league.
-- Duel accepted requires joining as the opponent.
-- Human top 10 requires at least 50 ranked humans.

update user_achievements ua
set
  unlocked_at = null,
  progress = 0,
  updated_at = now()
where ua.achievement_id = 'join_league'
  and ua.unlocked_at is not null
  and not exists (
    select 1
    from friend_league_members m
    join friend_leagues l on l.id = m.league_id
    where m.user_id = ua.user_id
      and l.owner_user_id <> ua.user_id
  );

update user_achievements ua
set
  unlocked_at = null,
  progress = 0,
  updated_at = now()
where ua.achievement_id = 'join_duel'
  and ua.unlocked_at is not null
  and not exists (
    select 1 from duels d
    where d.opponent_user_id = ua.user_id
  );

update user_achievements ua
set
  unlocked_at = null,
  progress = 0,
  updated_at = now()
where ua.achievement_id = 'human_top_10'
  and ua.unlocked_at is not null
  and (
    (select count(*) from trader_standings where is_bot = false) < 50
    or not exists (
      select 1 from trader_standings s
      where s.user_id = ua.user_id
        and s.is_bot = false
        and s.human_rank_value is not null
        and s.human_rank_value <= 10
    )
  );
