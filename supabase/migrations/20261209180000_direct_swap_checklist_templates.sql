-- A shift can be offered to one specific colleague, and checklists can be saved as templates and reused across locations.
alter table public.shift_handovers add column if not exists target_employee_id uuid references auth.users (id) on delete set null;

create table if not exists public.checklist_templates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  name text not null,
  items jsonb not null default '[]'::jsonb, -- [{ "label": "...", "area": "..." }]
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists checklist_templates_org_idx on public.checklist_templates (org_id, name);
alter table public.checklist_templates enable row level security;
drop policy if exists checklist_templates_admin on public.checklist_templates;
create policy checklist_templates_admin on public.checklist_templates for all using (public.is_org_admin(org_id)) with check (public.is_org_admin(org_id));
