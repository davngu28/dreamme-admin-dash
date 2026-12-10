-- Creator Pipeline tab, Applicants view: graded people from Sideshift and Trybe.
-- Grades live on the same creative_creators row as call prep, in their own
-- columns, so the 12-hour job (DreamMe\Claude tools\creative-pipeline\queue)
-- never sends stage, notes, rating or any call field.
alter table public.creative_creators
  add column if not exists grade        text,        -- 'A+' .. 'C-'
  add column if not exists queue_status text,        -- open | gone (no longer pending on the platform)
  add column if not exists review       jsonb,       -- CreatorReview in src/lib/creator-queue.ts
  add column if not exists graded_at    timestamptz;

create index if not exists creative_creators_queue_idx on public.creative_creators (queue_status);

-- One row per refresh, so a stale or half-failed list is visible on the tab.
create table if not exists public.creative_queue_runs (
  id          bigint generated always as identity primary key,
  finished_at timestamptz not null default now(),
  sources     jsonb not null default '{}'::jsonb, -- { sideshift: { ok, read, total, last_ok_at, error }, trybe: {...} }
  backlog     integer not null default 0          -- worth a look, not graded yet
);
alter table public.creative_queue_runs enable row level security;
revoke all on public.creative_queue_runs from anon, authenticated;
