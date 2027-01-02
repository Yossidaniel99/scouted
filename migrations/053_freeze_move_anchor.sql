-- Rebuild reconstructed histories after a club move is capped against the
-- model value from the day before the move. Live prices are not rewritten.

alter table price_reconstruction_meta
  add column if not exists freeze_move_anchor_version integer not null default 0;

update price_reconstruction_state
set status = 'pending', updated_at = now()
where status in ('complete', 'error', 'in_progress')
  and exists (
    select 1 from price_reconstruction_meta
    where singleton = true and freeze_move_anchor_version < 1
  );

update price_reconstruction_meta
set freeze_move_anchor_version = 1, updated_at = now()
where singleton = true and freeze_move_anchor_version < 1;
