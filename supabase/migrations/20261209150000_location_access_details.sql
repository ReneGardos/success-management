-- Structured access details per location, shown to the employees on the shift:
-- door code, alarm, key, parking and "how we do it here".
alter table public.locations add column if not exists door_code text;
alter table public.locations add column if not exists alarm_code text;
alter table public.locations add column if not exists key_info text;
alter table public.locations add column if not exists parking_info text;
alter table public.locations add column if not exists instructions text;
