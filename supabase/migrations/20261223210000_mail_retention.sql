-- Optional deletion of old mail conversations. Additive only, and off until a company chooses a period.
alter table public.org_automation
  add column if not exists mail_keep_months smallint check (mail_keep_months between 6 and 60);
comment on column public.org_automation.mail_keep_months is 'Whole conversations without activity for this long are deleted. Null: never';

-- One rule for both the preview (p_dry) and the deletion, so the office is never shown another number than the one that is used.
-- A conversation goes as a whole, and only when: nothing has been written since p_before, the company has answered or closed it,
-- every reply has been read, and no open lead builds on it. Leads, customers and quotes keep their own details.
create or replace function public.clean_old_mail(p_org uuid, p_before timestamptz, p_dry boolean default true)
returns jsonb language plpgsql set search_path to '' as $$
declare
  ids uuid[];
  mails integer;
  loose integer;
begin
  if p_org is null or p_before is null or p_before > now() - interval '5 months' then
    raise exception 'Mails younger than five months are never deleted';
  end if;

  select coalesce(array_agg(r.id), '{}') into ids
  from public.contact_requests r
  where r.org_id = p_org
    and r.created_at < p_before
    and coalesce(r.status, 'new') not in ('new', 'customer_replied')
    and not exists (select 1 from public.email_messages m where m.contact_request_id = r.id
                    and (m.created_at >= p_before or (m.direction = 'inbound' and m.read_at is null)))
    and not exists (select 1 from public.leads l where l.contact_request_id = r.id and l.status::text not in ('won', 'lost'));

  if p_dry then
    select count(*) into mails from public.email_messages where org_id = p_org and contact_request_id = any (ids);
    select count(*) into loose from public.email_messages where org_id = p_org and contact_request_id is null and created_at < p_before;
  else
    delete from public.email_messages where org_id = p_org and contact_request_id is null and created_at < p_before;
    get diagnostics loose = row_count;
    delete from public.email_messages where org_id = p_org and contact_request_id = any (ids);
    get diagnostics mails = row_count;
    delete from public.contact_requests where org_id = p_org and id = any (ids);
  end if;
  return jsonb_build_object('threads', cardinality(ids), 'mails', mails, 'loose', loose);
end;
$$;
revoke execute on function public.clean_old_mail(uuid, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.clean_old_mail(uuid, timestamptz, boolean) to service_role;
