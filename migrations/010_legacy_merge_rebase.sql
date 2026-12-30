-- Link legacy players to verified API-Football identities and merge duplicate rows.
alter table players add column if not exists merged_into text references players(id);
alter table players add column if not exists rebase_pending boolean not null default true;

create table if not exists legacy_player_links (
  legacy_id text primary key,
  api_player_id integer not null unique,
  birth_date date not null
);
insert into legacy_player_links (legacy_id, api_player_id, birth_date) values
  ('haaland', 1100, '2000-07-21'::date),
  ('mbappe', 278, '1998-12-20'::date),
  ('yamal', 386828, '2007-07-13'::date),
  ('bellingham', 129718, '2003-06-29'::date),
  ('vinicius', 762, '2000-07-12'::date),
  ('saka', 1460, '2001-09-05'::date),
  ('musiala', 181812, '2003-02-26'::date),
  ('wirtz', 203224, '2003-05-03'::date),
  ('pedri', 133609, '2002-11-25'::date),
  ('palmer', 152982, '2002-05-06'::date),
  ('foden', 631, '2000-05-28'::date),
  ('rodri', 44, '1996-06-22'::date),
  ('kane', 184, '1993-07-28'::date),
  ('kvara', 483, '2001-02-12'::date),
  ('saliba', 22090, '2001-03-24'::date),
  ('hakimi', 9, '1998-11-04'::date),
  ('donnarumma', 1622, '1999-02-25'::date),
  ('endrick', 377122, '2006-07-21'::date),
  ('estevao', 425733, '2007-04-24'::date),
  ('cubarsi', 396623, '2007-01-22'::date),
  ('zaireemery', 336657, '2006-03-08'::date),
  ('nwaneri', 313236, '2007-03-21'::date),
  ('lewisskelly', 313245, '2006-09-26'::date),
  ('mastantuono', 449249, '2007-08-14'::date),
  ('quenda', 419582, '2007-04-30'::date),
  ('mora', 404097, '2007-05-05'::date),
  ('ngumoha', 452685, '2008-08-29'::date),
  ('dowman', 442044, '2009-12-31'::date),
  ('lennartkarl', 494131, '2008-02-22'::date),
  ('dro', 491087, '2008-01-12'::date),
  ('mbaye', 446249, '2008-01-24'::date),
  ('hato', 341642, '2006-03-07'::date),
  ('vitorreis', 414359, '2006-01-12'::date),
  ('ouedraogo', 380978, '2006-05-09'::date),
  ('diomande', 513776, '2006-11-14'::date),
  ('elmala', 432310, '2006-08-26'::date),
  ('karetsas', 404891, '2007-11-19'::date),
  ('bernal', 433396, '2007-05-26'::date),
  ('gray', 328089, '2006-03-12'::date),
  ('yildiz', 339883, '2005-05-04'::date),
  ('guler', 291964, '2005-02-25'::date),
  ('restes', 325346, '2005-03-11'::date),
  ('nico', 183799, '2002-07-12'::date),
  ('lautaro', 217, '1997-08-22'::date),
  ('vitinha', 128384, '2000-02-13'::date),
  ('salah', 306, '1992-06-15'::date),
  ('gilbertomora', 482605, '2008-10-14'::date),
  ('chidoobi', 389309, '2007-11-29'::date);

create table if not exists player_merge_archive (
  id bigint generated always as identity primary key,
  kind text not null,
  canonical_id text not null,
  source_id text not null,
  payload jsonb not null,
  archived_at timestamptz not null default now()
);

alter table price_history drop constraint if exists price_history_origin;
alter table price_history add constraint price_history_origin check (origin in ('backfill','daily','reset'));

create or replace function merge_player_into(canonical text, duplicate text, prefer_duplicate_history boolean default false)
returns void language plpgsql as $$
declare
  cols text;
  dup players%rowtype;
begin
  if canonical = duplicate then return; end if;
  select * into dup from players where id = duplicate for update;
  if not found or dup.merged_into is not null then return; end if;

  insert into player_merge_archive(kind, canonical_id, source_id, payload)
  select 'player', canonical, id, to_jsonb(p) from players p where id in (canonical, duplicate);
  insert into player_merge_archive(kind, canonical_id, source_id, payload)
  select 'price_history', canonical, h.player_id, to_jsonb(h)
  from price_history h where h.player_id in (canonical, duplicate);
  insert into player_merge_archive(kind, canonical_id, source_id, payload)
  select 'holding', canonical, h.player_id, to_jsonb(h)
  from holdings h where h.player_id in (canonical, duplicate);

  -- Detach the duplicate first because api_player_id is unique.
  update players set api_player_id = null, active = false, merged_into = canonical,
         traded_volume_7d = 0, rebase_pending = false
   where id = duplicate;
  update players set api_player_id = dup.api_player_id where id = canonical;

  select string_agg(format('%I = d.%I', column_name, column_name), ', ' order by ordinal_position)
    into cols
    from information_schema.columns
   where table_schema = current_schema() and table_name = 'players'
     and column_name not in ('id','api_player_id','name','short_name','initials','is_legacy_48',
                             'merged_into','traded_volume_7d','rebase_pending','search_text');
  execute 'update players p set ' || cols || ' from jsonb_populate_record(null::players, $1) d where p.id = $2'
    using to_jsonb(dup), canonical;

  update players p set
    search_text = trim(coalesce(p.search_text,'') || ' ' || coalesce(dup.search_text,'')),
    traded_volume_7d = p.traded_volume_7d + dup.traded_volume_7d,
    rebase_pending = true
  where p.id = canonical;

  insert into holdings(user_id, player_id, shares, avg_cost)
  select user_id, canonical, shares, avg_cost from holdings where player_id = duplicate
  on conflict (user_id, player_id) do update set
    avg_cost = (holdings.shares * holdings.avg_cost + excluded.shares * excluded.avg_cost)
               / (holdings.shares + excluded.shares),
    shares = holdings.shares + excluded.shares;
  delete from holdings where player_id = duplicate;

  update trades set player_id = canonical where player_id = duplicate;

  insert into price_history(player_id, price_date, price, change_pct, factors, origin, recorded_at)
  select canonical, price_date, price, change_pct, factors, origin, recorded_at
    from price_history where player_id = duplicate
  on conflict (player_id, price_date) do update set
    price = case when prefer_duplicate_history then excluded.price else price_history.price end,
    change_pct = case when prefer_duplicate_history then excluded.change_pct else price_history.change_pct end,
    factors = case when prefer_duplicate_history then excluded.factors else price_history.factors end,
    origin = case when prefer_duplicate_history then excluded.origin else price_history.origin end,
    recorded_at = case when prefer_duplicate_history then excluded.recorded_at else price_history.recorded_at end;
  delete from price_history where player_id = duplicate;

  update player_match_stats set player_id = canonical where player_id = duplicate;
  update player_injuries set player_id = canonical where player_id = duplicate;
end;
$$;

create or replace function reconcile_legacy_players()
returns void language plpgsql as $$
declare
  m record;
  l players%rowtype;
  twin text;
  restored text;
begin
  for m in select * from legacy_player_links order by legacy_id loop
    select * into l from players where id = m.legacy_id for update;
    if not found then continue; end if;

    if l.api_player_id is not null and l.api_player_id <> m.api_player_id then
      -- The legacy row was linked to a different person. Restore that person
      -- under his own identifier; legacy holdings stay with the legacy player.
      restored := 'p-' || l.api_player_id::text;
      if exists(select 1 from players where id = restored) then
        raise exception 'Cannot restore API player %: % already exists', l.api_player_id, restored;
      end if;
      update players set api_player_id = null where id = l.id;
      insert into players
      select j.*
        from jsonb_populate_record(
          null::players,
          to_jsonb(l) || jsonb_build_object(
            'id', restored,
            'name', case when l.api_player_id = 281408 then 'Vítinha (Genoa)' else l.name end,
            'short_name', case when l.api_player_id = 281408 then 'Vítinha' else l.short_name end,
            'is_legacy_48', false,
            'traded_volume_7d', 0,
            'rebase_pending', true,
            'search_text', ''
          )
        ) j;
      update players p set search_text = lower(p.name || ' ' || p.club || ' ' || coalesce(p.nationality,''))
       where p.id = restored;
      insert into player_merge_archive(kind, canonical_id, source_id, payload)
        values ('corrected_identity', l.id, restored, to_jsonb(l));

      -- Preserve the recorded history on the legacy URL, and give the restored
      -- distinct player a copy of the history recorded while he was linked there.
      insert into price_history(player_id, price_date, price, change_pct, factors, origin, recorded_at)
      select restored, h.price_date, h.price, h.change_pct, h.factors, h.origin, h.recorded_at
        from price_history h
       where h.player_id = l.id
         and h.origin = 'daily'
         and jsonb_typeof(h.factors) = 'object'
         and h.factors ? 'modelVersion';

      update player_match_stats set player_id = restored where api_player_id = l.api_player_id;
      update player_injuries set player_id = restored where api_player_id = l.api_player_id;

      update players set
        recent_avg_rating = null, recent_games_count = 0,
        injured = false, injury_reason = null, injury_date = null
       where id = l.id;
    end if;

    select id into twin from players
     where api_player_id = m.api_player_id and id <> m.legacy_id;
    if found then
      perform merge_player_into(m.legacy_id, twin,
        l.api_player_id is distinct from m.api_player_id);
    else
      update players set api_player_id = m.api_player_id
       where id = m.legacy_id and api_player_id is distinct from m.api_player_id;
    end if;
  end loop;

  update player_match_stats s set player_id = p.id
    from players p
   where p.api_player_id = s.api_player_id and s.player_id is distinct from p.id;
  update player_injuries i set player_id = p.id
    from players p
   where p.api_player_id = i.api_player_id and i.player_id is distinct from p.id;
end;
$$;

lock table players, holdings, trades, price_history, player_match_stats, player_injuries in share row exclusive mode;
select reconcile_legacy_players();

-- Wrongly linked Vitinha without a twin: clear the other player's statistics.
update players p set
  birth_date = m.birth_date,
  age = extract(year from age(current_date, m.birth_date))::int,
  club = 'Paris Saint Germain', club_short = 'PSG', club_color = '#004170',
  club_logo_url = null, photo_url = null, api_team_id = 85,
  league_id = 61, league = 'Ligue 1', active = true,
  season_appearances = 0, season_lineups = 0, season_minutes = 0,
  season_rating = null, season_goals = 0, season_assists = 0,
  season_yellow_cards = 0, season_red_cards = 0
from legacy_player_links m
where p.id = 'vitinha' and m.legacy_id = p.id
  and p.birth_date is distinct from m.birth_date
  and p.api_team_id = 495;

alter table players add constraint players_merged_inactive_check
  check (merged_into is null or (active = false and api_player_id is null));
