-- Rebuild reconstructed histories so a summer move onto a club with no stored
-- table carries the previous value. Live prices are not rewritten.

alter table price_reconstruction_meta
  add column if not exists missing_table_carry_version integer not null default 0;

update price_reconstruction_state
set status = 'pending', updated_at = now()
where status in ('complete', 'error', 'in_progress')
  and exists (
    select 1 from price_reconstruction_meta
    where singleton = true and missing_table_carry_version < 1
  );

update price_reconstruction_meta
set missing_table_carry_version = 1, updated_at = now()
where singleton = true and missing_table_carry_version < 1;
