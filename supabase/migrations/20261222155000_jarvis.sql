-- Jarvis (AI assistant): settings and budget per organization, usage log, and actions waiting for a person's approval.
create table if not exists public.ai_settings (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  admin_on boolean not null default true,
  employee_on boolean not null default true,
  customer_on boolean not null default false,
  monthly_usd_limit numeric not null default 10 check (monthly_usd_limit >= 0 and monthly_usd_limit <= 1000),
  house_rules text,
  updated_at timestamptz not null default now()
);
create table if not exists public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  area text not null check (area in ('admin', 'employee', 'customer')),
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_org_idx on public.ai_usage (org_id, created_at desc);
create table if not exists public.ai_actions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  actor_id uuid not null,
  customer_id uuid references public.customers (id) on delete cascade,
  area text not null check (area in ('admin', 'employee', 'customer')),
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  summary text not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'cancelled', 'failed')),
  result text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists ai_actions_org_idx on public.ai_actions (org_id, created_at desc);
alter table public.ai_settings enable row level security;
alter table public.ai_usage enable row level security;
alter table public.ai_actions enable row level security;
create policy ai_settings_admin on public.ai_settings for select using (public.is_org_admin(org_id));
create policy ai_usage_admin on public.ai_usage for select using (public.is_org_admin(org_id));
create policy ai_actions_admin on public.ai_actions for select using (public.is_org_admin(org_id));
