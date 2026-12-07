-- One row per day of the competitor notice on the Overview, written by
-- /api/cron/competitor-digest after the day's scrape and format tagging. The
-- newest row is what the Overview card reads; older rows let the DAD MCP
-- answer "what changed this week".
create table if not exists public.competitor_digests (
  day date primary key,
  generated_at timestamptz not null default now(),
  -- { headline, brands: BrandResults[] } (src/lib/competitor-ads-tab/format-results.ts)
  summary jsonb not null
);

comment on table public.competitor_digests is
  'Daily competitor ad notice (new formats, how each format does, ads that reached the top 20). Service-role only.';

alter table public.competitor_digests enable row level security;
revoke all on public.competitor_digests from anon, authenticated;
