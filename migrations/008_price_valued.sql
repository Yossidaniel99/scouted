-- Hotfix: mark which players have a real/model price vs opening placeholder
alter table players add column if not exists price_valued boolean not null default false;

update players set price_valued = true where is_legacy_48 = true;

update players p
set price_valued = true
where exists (select 1 from price_history ph where ph.player_id = p.id);
