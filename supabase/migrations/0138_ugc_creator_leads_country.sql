-- Creators tab: model-read country guess, one-line summary, and whether the
-- person says they are on a GLP-1 themselves (yes / no / blank = unknown).
alter table public.ugc_creator_leads
  add column if not exists country text,
  add column if not exists summary text,
  add column if not exists on_glp1_themselves text;
