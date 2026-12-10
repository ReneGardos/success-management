-- Paid time starts at most N minutes before the planned start; log of who opened door/alarm codes; "on my way" per visit.
alter table public.org_payroll_settings add column if not exists early_checkin_min integer not null default 15;
alter table public.jobs add column if not exists on_way_at timestamptz;
alter table public.jobs add column if not exists on_way_by uuid references auth.users (id) on delete set null;

create table if not exists public.code_views (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  location_id uuid not null references public.locations (id) on delete cascade,
  job_id uuid references public.jobs (id) on delete set null,
  user_id uuid references auth.users (id) on delete set null,
  viewed_at timestamptz not null default now()
);
create index if not exists code_views_loc_idx on public.code_views (location_id, viewed_at desc);
alter table public.code_views enable row level security;
drop policy if exists code_views_admin on public.code_views;
create policy code_views_admin on public.code_views for select using (public.is_org_admin(org_id));
