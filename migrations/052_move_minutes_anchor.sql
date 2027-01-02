-- Rebuild reconstructed histories after each club move is capped against the
-- club just left, and after pre-move minutes stop being divided by matches the
-- new club played before the player arrived. Live prices are not rewritten.

alter table price_reconstruction_meta
  add column if not exists move_minutes_anchor_version integer not null default 0;

update price_reconstruction_state
set status = 'pending', updated_at = now()
where status in ('complete', 'error', 'in_progress')
  and exists (
    select 1 from price_reconstruction_meta
    where singleton = true and move_minutes_anchor_version < 1
  );

update price_reconstruction_meta
set move_minutes_anchor_version = 1, updated_at = now()
where singleton = true and move_minutes_anchor_version < 1;
