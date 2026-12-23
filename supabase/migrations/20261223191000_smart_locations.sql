-- Smart locations: official address id and property facts on the existing table. Additive only: safe while the old code is live.
alter table public.locations
  add column if not exists address_id uuid,
  add column if not exists postal_code text,
  add column if not exists city text,
  add column if not exists municipality_code text,
  add column if not exists municipality_name text,
  add column if not exists cadastral_number text,
  add column if not exists cadastral_district text,
  add column if not exists land_area_m2 integer check (land_area_m2 >= 0),
  add column if not exists building_area_m2 integer check (building_area_m2 >= 0),
  add column if not exists building_type text,
  add column if not exists building_year integer,
  add column if not exists floors integer,
  add column if not exists property_data jsonb not null default '{}'::jsonb,
  add column if not exists property_data_updated_at timestamptz,
  add column if not exists geocoding_status text check (geocoding_status in ('official', 'openstreetmap', 'manual', 'missing')),
  add column if not exists verification_status text not null default 'unverified' check (verification_status in ('unverified', 'approved'));
comment on column public.locations.address_id is 'DAR husnummer id (Danmarks Adresseregister)';
comment on column public.locations.property_data is 'Per field: value, status (confirmed, found, estimated, missing, check), source, at';

create index if not exists locations_org_address_idx on public.locations (org_id, address_id) where address_id is not null;
create index if not exists locations_org_municipality_idx on public.locations (org_id, municipality_code) where municipality_code is not null;
create index if not exists locations_customer_idx on public.locations (customer_id) where customer_id is not null;
