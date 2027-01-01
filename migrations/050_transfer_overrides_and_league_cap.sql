-- Confirmed transfer-row corrections, plus a rebuild of reconstructed histories
-- after the league-change cap. Live prices are not rewritten.

create table if not exists transfer_row_overrides (
  api_player_id integer not null,
  stored_date date not null,
  from_team text,
  to_team text,
  action text not null check (action in ('suppress', 'redate')),
  corrected_date date,
  source_note text not null,
  primary key (api_player_id, stored_date, from_team, to_team)
);

-- John Stones: "Stones John" is the player's name, not a club.
-- BBC Sport and Inter announced the Inter move on 30 July 2026.
insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-06-29', 'Manchester City', 'Stones John', 'suppress', null,
       'Destination matches the player name, not a club. Inter announced the signing on 2026-07-30.'
from players where id = 'p-626' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-06-29', 'Manchester City', 'Inter', 'redate', date '2026-07-30',
       'BBC Sport and Inter Milan, 30 July 2026: Stones joined Inter on a free transfer.'
from players where id = 'p-626' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-07-29', 'Manchester City', 'Inter', 'redate', date '2026-07-30',
       'BBC Sport and Inter Milan, 30 July 2026: Stones joined Inter on a free transfer.'
from players where id = 'p-626' and api_player_id is not null
on conflict do nothing;

-- Ben Lhassine Kone: Frosinone promotion on 8 May 2026 triggered the obligation to buy.
-- A 29 June return to Como contradicts that reporting.
insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-06-29', 'Frosinone', 'Como', 'suppress', null,
       'Gianluca Di Marzio, 8 May 2026: Frosinone promotion triggered the obligation to buy Kone from Como.'
from players where id = 'p-30513' and api_player_id is not null
on conflict do nothing;

-- Confirmed public announcement dates that are later than the stored rows.
insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-08', 'Aston Villa', 'Paris Saint Germain', 'redate', date '2026-08-09',
       'Paris Saint-Germain and BBC Sport, 9 August 2026: Lucas Digne signed for PSG.'
from players where id = 'p-2724' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-13', 'Barcelona', 'Paris Saint Germain', 'redate', date '2026-08-15',
       'Paris Saint-Germain and FC Barcelona, 15 August 2026: Ferran Torres joined PSG.'
from players where id = 'p-931' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-14', 'Barcelona', 'Paris Saint Germain', 'redate', date '2026-08-15',
       'Paris Saint-Germain and FC Barcelona, 15 August 2026: Ferran Torres joined PSG.'
from players where id = 'p-931' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-03', 'Barcelona', 'Ajax', 'redate', date '2026-08-04',
       'FC Barcelona and Ajax, 4 August 2026: Marc-Andre ter Stegen loaned to Ajax.'
from players where id = 'p-127' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-06-29', 'Borussia Dortmund', 'Ajax', 'redate', date '2026-07-31',
       'Ajax, 31 July 2026: Julian Brandt signed from Borussia Dortmund.'
from players where id = 'p-984' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-07-30', 'Borussia Dortmund', 'Ajax', 'redate', date '2026-07-31',
       'Ajax, 31 July 2026: Julian Brandt signed from Borussia Dortmund.'
from players where id = 'p-984' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-06-29', 'Real Madrid', 'Real Betis', 'redate', date '2026-09-02',
       'Real Betis, 2 September 2026: Dani Ceballos joined Real Betis. Real Madrid announced his exit on 26 June 2026.'
from players where id = 'p-748' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-31', 'Real Madrid', 'Real Betis', 'redate', date '2026-09-02',
       'Real Betis, 2 September 2026: Dani Ceballos joined Real Betis.'
from players where id = 'p-748' and api_player_id is not null
on conflict do nothing;

alter table price_reconstruction_meta
  add column if not exists league_change_cap_version integer not null default 0;

update price_reconstruction_state
set status = 'pending', updated_at = now()
where status in ('complete', 'error', 'in_progress')
  and exists (
    select 1 from price_reconstruction_meta
    where singleton = true and league_change_cap_version < 1
  );

update price_reconstruction_meta
set league_change_cap_version = 1, updated_at = now()
where singleton = true and league_change_cap_version < 1;
