-- Invoices from completed visits, and optional deletion of old positions and visit statistics. Additive only: safe while the old code is live.
alter table public.locations
  add column if not exists billing_unit text check (billing_unit in ('visit', 'hour')),
  add column if not exists billing_price numeric check (billing_price >= 0),
  add column if not exists billing_from date;
comment on column public.locations.billing_from is 'Visits before this date are never suggested for invoicing (they may have been invoiced by hand)';

-- A visit points to the invoice it is on, so it can never be invoiced twice. Deleting a draft releases its visits.
alter table public.jobs add column if not exists invoice_id uuid references public.invoices (id) on delete set null;
create index if not exists jobs_invoice_idx on public.jobs (invoice_id) where invoice_id is not null;
create index if not exists jobs_uninvoiced_idx on public.jobs (org_id, scheduled_start) where status = 'completed' and invoice_id is null;

create or replace function public.check_job_invoice()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.invoice_id is not null and not exists (select 1 from public.invoices where id = new.invoice_id and org_id = new.org_id) then
    raise exception 'Cross-organization invoice reference on jobs';
  end if;
  return new;
end;
$$;
revoke execute on function public.check_job_invoice() from public, anon, authenticated;
drop trigger if exists jobs_invoice_org on public.jobs;
create trigger jobs_invoice_org before insert or update of invoice_id, org_id on public.jobs for each row execute function public.check_job_invoice();

-- Off until a company chooses a period.
alter table public.org_automation
  add column if not exists gps_keep_months smallint check (gps_keep_months between 3 and 60),
  add column if not exists stats_keep_months smallint check (stats_keep_months between 3 and 60);
