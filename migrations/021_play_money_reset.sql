-- One-time reset onto €10M starting cash (10 coins) after fractional shares.
-- Archives trades, clears holdings, and rebases the competition.
-- Does not touch player prices, price history, or valuations.
-- Guarded by game_meta.play_money_reset_v1 so redeploys cannot reset again.

create table if not exists game_meta (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

create table if not exists trades_archive (
  id bigint primary key,
  user_id bigint not null,
  player_id text not null,
  side text not null,
  shares numeric(18, 6) not null,
  price numeric(14, 4) not null,
  total numeric(18, 6) not null,
  created_at timestamptz not null,
  idempotency_key text,
  archived_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from game_meta where key = 'play_money_reset_v1') then
    insert into trades_archive (
      id, user_id, player_id, side, shares, price, total, created_at, idempotency_key
    )
    select id, user_id, player_id, side, shares, price, total, created_at, idempotency_key
    from trades
    on conflict (id) do nothing;

    delete from trades;
    delete from holdings;

    update users
    set
      cash = 10,
      bot_trades_today = 0,
      bot_trades_on = null
    where is_house = false or is_bot = true;

    update players
    set traded_volume_7d = 0;

    delete from index_history;

    insert into game_meta (key, value)
    values
      ('play_money_reset_v1', '1'),
      ('play_money_reset_at', to_char(timezone('utc', now()), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    on conflict (key) do nothing;
  end if;
end $$;
