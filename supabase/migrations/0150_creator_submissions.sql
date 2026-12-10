-- Sidebar Creators tab, "To review" view: every video a creator sent us on Sideshift, Trybe or Kora, with a
-- re-hosted copy to watch and Dan's decision. Filled by DreamMe\Claude tools\creative-pipeline\team_load.py
-- (the same read as creator_team). The loader never sends the decision columns. The page only stores a
-- decision; a Claude session sends it to the platform after Dan says yes in chat, then stamps sent_at
-- (review_send.py). Service role only.
create table if not exists public.creator_submissions (
  source        text not null check (source in ('sideshift', 'trybe', 'kora')),
  submission_id text not null,                  -- the platform's own id, as its review tool takes it
  member_id     text not null,                  -- the platform's creator id, = creator_team.member_id
  team          text check (team in ('paid', 'ugc')),
  creator_name  text not null,
  campaign      text,
  title         text,
  creator_note  text,                           -- what the creator wrote with the upload
  status        text not null check (status in ('pending', 'approved', 'revisions', 'rejected')),
  version       integer,
  revises_id    text,                           -- the upload this one replaces
  submitted_at  timestamptz,
  video_url     text,                           -- re-hosted copy: platform links expire within an hour
  poster_url    text,
  trimmed       boolean not null default false, -- the copy was cut short to fit storage
  transcript    text,
  review_url    text,
  -- Dan's decision. Set by the page, cleared only while unsent.
  decision      text check (decision in ('approve', 'revise', 'reject')),
  decision_note text,                           -- the creator sees this, word for word
  decided_at    timestamptz,
  sent_at       timestamptz,                    -- set by review_send.py once the platform took it
  send_error    text,
  loaded_at     timestamptz not null default now(),
  primary key (source, submission_id),
  -- Kora has no reject.
  constraint creator_submissions_kora_no_reject check (not (source = 'kora' and decision = 'reject')),
  constraint creator_submissions_revise_note check (decision is distinct from 'revise' or coalesce(btrim(decision_note), '') <> '')
);
create index if not exists creator_submissions_open on public.creator_submissions (status) where status = 'pending';
alter table public.creator_submissions enable row level security;
revoke all on public.creator_submissions from anon, authenticated;
