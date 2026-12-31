-- Remove the verifier guest accounts qa_test_xi and VerifyBot652,
-- precompute leaderboard values, and keep the follow-up idempotent.
-- Numbered 024 so it runs after 023_lineup_formation.sql.

alter table users add column if not exists portfolio_value numeric(18, 6);

do $$
declare
  target record;
  uid bigint;
begin
  for target in
    select *
    from (values
      ('qa_test_xi', 'qa_test_xi'),
      ('VerifyBot652', 'verifybot652')
    ) as t(nickname, nickname_normalized)
  loop
    uid := null;
    select id into uid
    from users
    where nickname = target.nickname
      and nickname_normalized = target.nickname_normalized
      and is_bot = false
      and is_house = false
    limit 1;

    if uid is null then
      continue;
    end if;

    delete from profile_photos where user_id = uid;
    delete from name_change_log where user_id = uid;
    delete from oauth_accounts where user_id = uid;
    delete from sessions where user_id = uid;
    delete from holdings where user_id = uid;
    delete from trades where user_id = uid;
    delete from trades_archive where user_id = uid;
    update data_deletion_requests set user_id = null where user_id = uid;
    delete from users
    where id = uid
      and nickname = target.nickname
      and nickname_normalized = target.nickname_normalized;
  end loop;
end $$;

update users u
set portfolio_value = round((
  u.cash + coalesce((
    select sum(h.shares * p.current_price)
    from holdings h
    join players p on p.id = h.player_id
    where h.user_id = u.id
  ), 0)
)::numeric, 6)
where u.deleted_at is null;

create index if not exists users_leaderboard_value_idx
  on users (portfolio_value desc, created_at, nickname)
  where deleted_at is null;

create index if not exists holdings_user_id_idx
  on holdings (user_id);

create index if not exists trades_archive_user_id_idx
  on trades_archive (user_id);
