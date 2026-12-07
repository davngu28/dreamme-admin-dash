-- Creator Pipeline tab: Dan's score out of 10 for a creator, set before the call.
-- Edited on the tab like stage and notes; the loader never sends it.
alter table public.creative_creators
  add column if not exists rating smallint check (rating between 1 and 10);
