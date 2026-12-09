-- Creator Pipeline tab, Inbox view: the newest message of each creator chat on
-- Sideshift, Trybe and Kora. Filled by DreamMe\Claude tools\creative-pipeline\
-- inbox_load.py, which never sends done_at, so a reload can't undo a "Done".
-- Private messages: service role only.
create table if not exists public.creator_inbox_threads (
  source     text not null check (source in ('sideshift', 'trybe', 'kora')),
  thread_id  text not null,
  name       text not null,
  last_at    timestamptz not null,
  last_from  text not null check (last_from in ('creator', 'us')),
  last_text  text,                 -- only kept while the creator spoke last
  url        text,
  done_at    timestamptz,          -- last_at of the message that was cleared; a newer message reopens the chat
  loaded_at  timestamptz not null default now(),
  primary key (source, thread_id)
);
create index if not exists creator_inbox_threads_last_idx on public.creator_inbox_threads (last_from, last_at desc);
alter table public.creator_inbox_threads enable row level security;
revoke all on public.creator_inbox_threads from anon, authenticated;

-- One row per platform, so "no new messages" and "nobody looked" never read the same.
create table if not exists public.creator_inbox_checks (
  source      text primary key check (source in ('sideshift', 'trybe', 'kora')),
  last_try_at timestamptz not null,
  last_ok_at  timestamptz,
  error       text                 -- null when the last try worked
);
alter table public.creator_inbox_checks enable row level security;
revoke all on public.creator_inbox_checks from anon, authenticated;
