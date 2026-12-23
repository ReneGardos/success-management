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
