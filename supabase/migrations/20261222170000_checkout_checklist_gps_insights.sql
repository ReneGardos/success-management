-- Check-out with checklist, better GPS data, late/missed start alerts. Additive only: safe while the old code is live.
alter table public.locations
  add column if not exists position_source text check (position_source in ('address', 'map', 'phone')),
  add column if not exists checkout_checklist boolean not null default true;
comment on column public.locations.checkout_checklist is 'Employees must go through the checklist before they can check out';

alter table public.location_tasks add column if not exists requires_photo boolean not null default false;

alter table public.cleaning_report_items
  add column if not exists requires_photo boolean not null default false,
  add column if not exists done_at timestamptz;

alter table public.time_entries
  add column if not exists check_in_reason text,
  add column if not exists check_out_accuracy_m double precision,
  add column if not exists checklist_skipped_reason text;

alter table public.jobs
  add column if not exists late_reminded_at timestamptz,
  add column if not exists missed_notified_at timestamptz;

-- The company's own ground (cadastral parcels) decides where check-in is allowed.
alter table public.locations
  add column if not exists boundary jsonb,
  add column if not exists boundary_source text check (boundary_source in ('matrikel', 'building', 'drawn')),
  add column if not exists boundary_label text;
comment on column public.locations.boundary is 'GeoJSON MultiPolygon coordinates (lng, lat). Check-in must happen inside it.';

-- Check-in away from the location is now refused by default. Can be switched off per location.
alter table public.locations alter column require_gps set default true;
update public.locations set require_gps = true where not require_gps;

alter table public.time_entries
  add column if not exists check_in_inside boolean,
  add column if not exists check_out_inside boolean;

-- The office can let one shift through when the phone or the boundary is wrong.
alter table public.jobs
  add column if not exists gps_waived_at timestamptz,
  add column if not exists gps_waived_by uuid;
