-- Cap the combined club-and-league change on a move, apply curated fees in
-- reconstruction, and correct confirmed announcement dates. Live prices are
-- not rewritten.

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-29', 'Fulham', 'Estoril', 'redate', date '2026-08-30',
       'Fulham and Estoril, 30 August 2026: Samuel Amissah loaned to Estoril.'
from players where id = 'p-384981' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-31', 'Brighton', 'Derby', 'redate', date '2026-09-01',
       'Derby County and BBC Sport, 1 September 2026: Eiran Cashin loaned to Derby.'
from players where id = 'p-161663' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-13', 'Manchester City', 'Burnley', 'redate', date '2026-08-14',
       'Burnley and BBC Sport, 14 August 2026: Max Alleyne loaned to Burnley.'
from players where id = 'p-293168' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-07-31', 'Ipswich', 'Derby', 'redate', date '2026-08-01',
       'Derby County, 1 August 2026: Sammie Szmodics loaned from Ipswich.'
from players where id = 'p-17579' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-20', 'Manchester City', 'West Ham', 'redate', date '2026-08-21',
       'West Ham and BBC Sport, 21 August 2026: Divine Mukasa loaned to West Ham.'
from players where id = 'p-380681' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-25', 'Bayern München', 'Benfica', 'redate', date '2026-08-26',
       'Benfica and Bayern Munich, 26 August 2026: Joao Palhinha transferred to Benfica.'
from players where id = 'p-41104' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-20', 'RB Leipzig', 'PSV Eindhoven', 'redate', date '2026-08-21',
       'PSV and RB Leipzig, 21 August 2026: Lutsharel Geertruida loaned to PSV.'
from players where id = 'p-37143' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-05', 'Brighton', 'West Ham', 'redate', date '2026-08-06',
       'West Ham and BBC Sport, 6 August 2026: Joel Veltman signed from Brighton.'
from players where id = 'p-537' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-06-29', 'Celta Vigo', 'Wolves', 'redate', date '2026-06-30',
       'Celta Vigo season record: Fer Lopez loan return to Wolves on 30 June 2026.'
from players where id = 'p-391822' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, stored_date, 'Ipswich', 'Preston', 'redate', date '2026-08-14',
       'Ipswich Town and BBC Sport, 14 August 2026: Harry Clarke joined Preston.'
from players
cross join (values (date '2026-08-12'), (date '2026-08-13')) as dates(stored_date)
where id = 'p-138836' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, stored_date, 'Ipswich', 'Stoke City', 'redate', date '2026-08-20',
       'Stoke City, Ipswich Town and BBC Sport, 20 August 2026: George Hirst joined Stoke.'
from players
cross join (values (date '2026-08-18'), (date '2026-08-19')) as dates(stored_date)
where id = 'p-8794' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-08-31', 'Leeds', 'Burnley', 'redate', date '2026-09-01',
       'Burnley and Leeds United, 1 September 2026: Largie Ramazani loaned to Burnley.'
from players where id = 'p-138776' and api_player_id is not null
on conflict do nothing;

insert into transfer_row_overrides (api_player_id, stored_date, from_team, to_team, action, corrected_date, source_note)
select api_player_id, date '2026-07-10', 'Manchester City', 'Lommel United', 'redate', date '2026-07-11',
       'Manchester City, 11 July 2026: Sverre Nypan loaned to Lommel.'
from players where id = 'p-323591' and api_player_id is not null
on conflict do nothing;

insert into curated_transfer_fees
  (api_player_id, transfer_date, fee_millions, fee_currency_note, source_name, source_url, source_date, rights_pct)
select api_player_id, date '2026-08-26', 14, 'EUR 14m plus up to EUR 5m in objectives',
       'SL Benfica',
       'https://www.slbenfica.pt/en-us/agora/noticias/2026/08/26/futebol-benfica-joao-palhinha-reforco-contratacao',
       date '2026-08-26',
       100
from players where id = 'p-41104' and api_player_id is not null
on conflict (api_player_id, transfer_date) do nothing;

alter table price_reconstruction_meta
  add column if not exists club_move_cap_version integer not null default 0;

update price_reconstruction_state
set status = 'pending', updated_at = now()
where status in ('complete', 'error', 'in_progress')
  and exists (
    select 1 from price_reconstruction_meta
    where singleton = true and club_move_cap_version < 1
  );

update price_reconstruction_meta
set club_move_cap_version = 1, updated_at = now()
where singleton = true and club_move_cap_version < 1;
