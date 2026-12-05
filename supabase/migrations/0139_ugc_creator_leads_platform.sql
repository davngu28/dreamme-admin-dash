-- Creators tab now holds TikTok as well as Instagram. Same handle can exist on
-- both, so the key becomes (platform, handle).
alter table public.ugc_creator_leads add column if not exists platform text not null default 'instagram';
alter table public.ugc_creator_leads drop constraint if exists ugc_creator_leads_pkey;
alter table public.ugc_creator_leads add primary key (platform, handle);
