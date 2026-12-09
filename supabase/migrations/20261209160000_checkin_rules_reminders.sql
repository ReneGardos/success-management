-- Stricter check-in per location, offline-queued registrations and "forgot to check out" handling.
alter table public.locations add column if not exists require_gps boolean not null default false;
alter table public.time_entries add column if not exists synced_late boolean not null default false;
alter table public.time_entries add column if not exists checkout_reminded_at timestamptz;
alter table public.time_entries add column if not exists checkout_escalated_at timestamptz;
alter table public.time_entries add column if not exists auto_closed_at timestamptz;
create index if not exists time_entries_open_idx on public.time_entries (org_id) where check_out_at is null;
-- One row per organization: when the open-entry sweep last ran (throttle for opportunistic runs).
alter table public.organizations add column if not exists swept_at timestamptz;
