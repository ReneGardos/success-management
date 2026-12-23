-- Close direct database access that went around the app's own checks. The app itself uses the service role and is not affected:
-- the browser only talks to Supabase for sign-in and signed file uploads.

-- 1) Employees could read every location in the organization directly, including door and alarm codes, without it being logged.
drop policy if exists locations_employee on public.locations;

-- 2) An admin could make themselves (or anyone) owner directly. Roles are changed in the app, which protects owners.
drop policy if exists memberships_admin on public.memberships;

-- 3) An admin could set plan, subscription and a "verified" mail domain (and so send as another company). Only the server writes here.
drop policy if exists org_update on public.organizations;
drop policy if exists org_insert on public.organizations;
drop policy if exists org_delete on public.organizations;

-- 4) A location can only point to a customer in the same organization.
create or replace function public.check_location_customer()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.customer_id is not null and not exists (select 1 from public.customers where id = new.customer_id and org_id = new.org_id) then
    raise exception 'Cross-organization reference on locations';
  end if;
  return new;
end;
$$;
revoke execute on function public.check_location_customer() from public, anon, authenticated;
drop trigger if exists locations_same_org on public.locations;
create trigger locations_same_org before insert or update of customer_id, org_id on public.locations
  for each row execute function public.check_location_customer();
