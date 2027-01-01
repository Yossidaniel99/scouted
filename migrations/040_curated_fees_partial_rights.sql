-- Share of economic rights acquired for the reported fee. 100 = full transfer.
-- fee_millions always stores the actual reported fee; the anchor scales it to 100%.
alter table curated_transfer_fees
  add column if not exists rights_pct numeric(6, 3) not null default 100
  check (rights_pct > 0 and rights_pct <= 100);

update curated_transfer_fees
   set rights_pct = 50
 where api_player_id = 404097 and transfer_date = '2026-08-18';

-- BBC published the Kostoulas article on 2025-06-12; the fee is unchanged.
update curated_transfer_fees
   set source_date = '2025-06-12'
 where api_player_id = 392482 and transfer_date = '2025-07-01'
   and source_url = 'https://www.bbc.co.uk/sport/football/articles/cpw7gn5kyreo';
