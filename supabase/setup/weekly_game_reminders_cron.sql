-- Requires the weekly reminder migration and deployed process-admin-email.
-- Reuses existing Vault secrets. No credentials are stored in the cron command.
begin;
create or replace function public.dispatch_weekly_game_reminders()
returns bigint language plpgsql security definer set search_path = '' as $$
declare cfg public.weekly_game_reminder_settings; local_now timestamp := now() at time zone 'America/Denver';
  project_url text; worker_secret text;
begin
  select * into strict cfg from public.weekly_game_reminder_settings where id=1;
  if not cfg.enabled or extract(isodow from local_now) <> 5 or extract(hour from local_now) < cfg.start_hour then return null; end if;
  if exists(select 1 from public.weekly_game_reminder_runs where sunday=local_now::date+2 and status in ('queued','no_games')) then return null; end if;
  select decrypted_secret into project_url from vault.decrypted_secrets where name='admin_email_project_url';
  select decrypted_secret into worker_secret from vault.decrypted_secrets where name='admin_email_worker_secret';
  if project_url is null or worker_secret is null then raise exception 'Admin email Vault secrets are missing'; end if;
  return net.http_post(url := project_url || '/functions/v1/process-admin-email',
    headers := jsonb_build_object('Content-Type','application/json','x-email-worker-secret',worker_secret),
    body := jsonb_build_object('action','weekly-reminders'),timeout_milliseconds := 20000);
end $$;
revoke all on function public.dispatch_weekly_game_reminders() from public,anon,authenticated;
grant execute on function public.dispatch_weekly_game_reminders() to service_role;
-- Include UTC Saturday to cover Denver Friday evening; local-time guard handles DST.
-- After one successful run, later ticks perform only a tiny indexed check.
select cron.schedule('weekly-game-reminders','*/15 * * * 5,6','select public.dispatch_weekly_game_reminders();');
commit;
