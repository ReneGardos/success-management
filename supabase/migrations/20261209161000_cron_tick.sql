-- Every 15 minutes the database calls /api/cron/tick (forgotten check-outs).
-- The token is generated here, kept in Vault, and only its SHA-256 is readable by the app (service role).
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists public.cron_tokens (
  token_hash text primary key,
  created_at timestamptz not null default now()
);
alter table public.cron_tokens enable row level security; -- no policies: service role only

do $$
declare t text;
begin
  if not exists (select 1 from vault.secrets where name = 'cron_tick_token') then
    t := encode(extensions.gen_random_bytes(32), 'hex');
    perform vault.create_secret(t, 'cron_tick_token', 'Bearer token for /api/cron/tick');
    insert into public.cron_tokens (token_hash) values (encode(extensions.digest(t, 'sha256'), 'hex'));
  end if;
end $$;

select cron.unschedule(jobid) from cron.job where jobname = 'sm-tick';
select cron.schedule('sm-tick', '*/15 * * * *', $job$
  select net.http_get(
    url := 'https://success-management-ruddy.vercel.app/api/cron/tick',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_tick_token')),
    timeout_milliseconds := 20000
  );
$job$);
