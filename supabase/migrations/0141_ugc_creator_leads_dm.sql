-- Creators tab, Messages view: a drafted first DM per creator, the video it
-- talks about, and why a creator was left out. Drafted by
-- DreamMe\Claude tools\glp1-ig-creators\messages.py; sent by hand.
alter table public.ugc_creator_leads
  add column if not exists dm_message text,
  add column if not exists dm_video_url text,
  add column if not exists dm_skip_reason text;
