begin;

create table public.weekly_game_reminder_settings (
  id integer primary key check (id = 1),
  enabled boolean not null default true,
  start_hour integer not null default 9 check (start_hour between 0 and 20),
  team_gap_minutes integer not null default 120 check (team_gap_minutes between 5 and 180),
  subject_template text not null default '{{team_name}}: Sunday hockey - please update your attendance'
    check (length(btrim(subject_template)) between 1 and 200 and subject_template !~ E'[\r\n]'),
  message_template text not null default E'Hey {{team_name}},\n\nYou are on the ice this Sunday!\n\n{{games}}\n\nPlease open https://www.ceoleague.co, go to Schedule, and update your attendance so your team can plan its lineup. Get your gear ready, bring your best game, and stick around for a beer or your favorite drink afterward.\n\nSee you at the rink!',
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  check (length(btrim(message_template)) between 1 and 8000)
);
insert into public.weekly_game_reminder_settings(id) values (1);
create table public.weekly_game_reminder_runs (
  sunday date primary key,
  status text not null check (status in ('queued','no_games','blocked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  details jsonb not null default '{}'::jsonb,
  error text
);
alter table public.admin_email_batches add column reminder_sunday date references public.weekly_game_reminder_runs(sunday);
alter table public.admin_email_batches add column reminder_team_id text;
alter table public.admin_email_batches alter column caller_id drop not null;
alter table public.admin_email_batches add constraint admin_email_batch_origin
  check (caller_id is not null or reminder_sunday is not null);
create index admin_email_batches_reminder on public.admin_email_batches(reminder_sunday) where reminder_sunday is not null;
create index if not exists games_reminder_date on public.games(game_date);

alter table public.weekly_game_reminder_settings enable row level security;
alter table public.weekly_game_reminder_runs enable row level security;
revoke all on public.weekly_game_reminder_settings, public.weekly_game_reminder_runs from public, anon, authenticated;
grant all on public.weekly_game_reminder_settings, public.weekly_game_reminder_runs to service_role;

-- Pure preview: no queue writes or emails. Use the same rendering for real sends.
create function public.preview_weekly_game_reminders(p_sunday date default null, p_now timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  cfg public.weekly_game_reminder_settings;
  local_day date := (p_now at time zone 'America/Denver')::date;
  sunday date; game_count integer; team_count integer := 0; recipient_count integer := 0;
  team record; addresses text[]; member_count integer; valid_members integer;
  game_text text; subject text; message text; teams jsonb := '[]'; warnings jsonb := '[]';
  team_at timestamptz;
begin
  select * into strict cfg from public.weekly_game_reminder_settings where id = 1;
  sunday := coalesce(p_sunday, local_day + ((5 - extract(isodow from local_day)::integer + 7) % 7) + 2);
  if extract(isodow from sunday) <> 7 then raise exception 'Reminder date must be a Sunday'; end if;
  select count(*) into game_count from public.games where game_date = sunday;
  team_at := greatest(p_now, ((sunday - 2) + make_time(cfg.start_hour,0,0)) at time zone 'America/Denver');
  for team in
    select t.id, t.name from public.teams t
    where t.id in (select home_team_id from public.games where game_date = sunday
                   union select away_team_id from public.games where game_date = sunday)
    order by t.name, t.id
  loop
    team_count := team_count + 1;
    select count(*), count(*) filter (where btrim(p.email) ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
      coalesce(array_agg(distinct lower(btrim(p.email)) order by lower(btrim(p.email)))
        filter (where btrim(p.email) ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'), '{}'::text[])
      into member_count, valid_members, addresses
      from public.team_members m join public.profiles p on p.id = m.profile_id
      where m.team_id = team.id and coalesce(p.is_system_account,false) = false;
    select string_agg(
      to_char(g.game_date, 'Dy, Mon FMDD, YYYY') || ' at ' || coalesce(to_char(g.start_time, 'FMHH12:MI AM'), 'time TBD') || ' Denver time'
      || E'\n' || coalesce(h.name,g.home_team_name,'TBD') || ' vs ' || coalesce(a.name,g.away_team_name,'TBD')
      || E'\n' || concat_ws(' - ', nullif(g.location_name,''), nullif(g.rink,'')), E'\n\n' order by g.start_time, g.id)
      into game_text from public.games g left join public.teams h on h.id = g.home_team_id
      left join public.teams a on a.id = g.away_team_id
      where g.game_date = sunday and (g.home_team_id = team.id or g.away_team_id = team.id);
    subject := replace(cfg.subject_template, '{{team_name}}', team.name);
    message := replace(replace(cfg.message_template, '{{games}}', game_text), '{{team_name}}', team.name);
    teams := teams || jsonb_build_array(jsonb_build_object('team_id',team.id::text,'team_name',team.name,
      'recipients',addresses,'recipient_count',cardinality(addresses),'member_count',member_count,
      'skipped_members',member_count-valid_members,'subject',subject,'message',message,'available_at',team_at));
    recipient_count := recipient_count + cardinality(addresses);
    if cardinality(addresses) = 0 then warnings := warnings || jsonb_build_array(team.name || ': no usable email addresses.'); end if;
    if member_count > valid_members then warnings := warnings || jsonb_build_array(team.name || ': ' || (member_count-valid_members) || ' members have missing or invalid email addresses.'); end if;
    team_at := team_at + make_interval(mins => cfg.team_gap_minutes, secs => cardinality(addresses)*2);
  end loop;
  if game_count > 0 and team_count <> 4 then warnings := warnings || jsonb_build_array('Expected four playing teams; found ' || team_count || '. All scheduled teams are included.'); end if;
  if exists(select 1 from public.games g left join public.teams h on h.id=g.home_team_id left join public.teams a on a.id=g.away_team_id
    where g.game_date=sunday and (h.id is null or a.id is null)) then
    warnings := warnings || jsonb_build_array('Some games have missing team assignments.');
  end if;
  return jsonb_build_object('sunday',sunday,'game_count',game_count,'team_count',team_count,
    'recipient_count',recipient_count,'teams',teams,'warnings',warnings);
end $$;

create function public.save_weekly_game_reminder_settings(p_settings jsonb, p_actor uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result public.weekly_game_reminder_settings;
begin
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' or p_actor is null then raise exception 'Invalid settings'; end if;
  if (p_settings->>'subject_template') ~ '\{\{' and replace(p_settings->>'subject_template','{{team_name}}','') ~ '\{\{' then
    raise exception 'Subject supports only {{team_name}}'; end if;
  if replace(replace(p_settings->>'message_template','{{team_name}}',''),'{{games}}','') ~ '\{\{' then
    raise exception 'Message supports only {{team_name}} and {{games}}'; end if;
  if position('{{games}}' in coalesce(p_settings->>'message_template','')) = 0 then raise exception 'Include {{games}} in the message'; end if;
  update public.weekly_game_reminder_settings set enabled=(p_settings->>'enabled')::boolean,
    start_hour=(p_settings->>'start_hour')::integer, team_gap_minutes=(p_settings->>'team_gap_minutes')::integer,
    subject_template=btrim(p_settings->>'subject_template'), message_template=btrim(p_settings->>'message_template'),
    updated_at=clock_timestamp(), updated_by=p_actor where id=1 returning * into result;
  return to_jsonb(result);
end $$;

create function public.weekly_game_reminder_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('settings',(select to_jsonb(s) from public.weekly_game_reminder_settings s where id=1),
    'preview',public.preview_weekly_game_reminders(),
    'runs',coalesce((select jsonb_agg(to_jsonb(r) || jsonb_build_object('delivery',
      (select jsonb_build_object('accepted',count(*) filter(where j.status='sent'),
        'pending',count(*) filter(where j.status in ('pending','processing')),
        'failed',count(*) filter(where j.status in ('failed','needs_review')))
       from public.admin_email_batches b join public.admin_email_jobs j on j.batch_id=b.id where b.reminder_sunday=r.sunday))
      order by r.sunday desc) from (select * from public.weekly_game_reminder_runs order by sunday desc limit 8) r),'[]'::jsonb));
$$;

create function public.enqueue_weekly_game_reminders(p_sender text, p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = '' as $$
<<reminder_run>>
declare
  cfg public.weekly_game_reminder_settings; local_now timestamp := p_now at time zone 'America/Denver';
  sunday date := local_now::date + 2; plan jsonb; team jsonb; addresses text[]; chunk text[];
  batch_id uuid; offset_index integer; queued integer := 0; waiting integer; last_send timestamptz;
begin
  -- Serializes cron retries and duplicate invocations before creating any jobs.
  select * into strict cfg from public.weekly_game_reminder_settings where id=1 for update;
  if not cfg.enabled or extract(isodow from local_now) <> 5 or extract(hour from local_now) < cfg.start_hour then
    return jsonb_build_object('status','not_due'); end if;
  if exists(select 1 from public.weekly_game_reminder_runs where weekly_game_reminder_runs.sunday=reminder_run.sunday
    and status in ('queued','no_games')) then return jsonb_build_object('status','already_processed'); end if;
  begin
    if nullif(btrim(p_sender),'') is null then raise exception 'Email sender is not configured'; end if;
    plan := public.preview_weekly_game_reminders(sunday,p_now);
    if (plan->>'game_count')::integer > 0 and (plan->>'recipient_count')::integer = 0 then raise exception 'No valid roster email addresses for Sunday games'; end if;
    perform 1 from public.admin_email_gate where id=1 for update;
    select count(*) into waiting from public.admin_email_jobs where status in ('pending','processing');
    if waiting + (plan->>'recipient_count')::integer > 1000 then raise exception 'Email queue is full; scheduler will retry this Friday'; end if;
    insert into public.weekly_game_reminder_runs(sunday,status,details)
      values(sunday,case when (plan->>'game_count')::integer=0 then 'no_games' else 'queued' end,plan)
      on conflict on constraint weekly_game_reminder_runs_pkey do update
        set status=excluded.status,details=excluded.details,error=null,updated_at=clock_timestamp();
    for team in select value from jsonb_array_elements(plan->'teams') loop
      select coalesce(array_agg(value order by ord),'{}'::text[]) into addresses
        from jsonb_array_elements_text(team->'recipients') with ordinality as a(value,ord);
      if cardinality(addresses)=0 then continue; end if;
      last_send := (team->>'available_at')::timestamptz + make_interval(secs => (cardinality(addresses)-1)*2);
      if (last_send at time zone 'America/Denver')::date <> local_now::date then
        raise exception 'Team spacing would extend beyond Friday; reduce the gap or start earlier'; end if;
      if length(team->>'subject') > 200 or length(team->>'message') > 10000 then raise exception 'Rendered reminder exceeds the email size limit'; end if;
      offset_index := 1;
      while offset_index <= cardinality(addresses) loop
        chunk := addresses[offset_index:offset_index+19];
        batch_id := gen_random_uuid();
        insert into public.admin_email_batches(id,caller_id,sender,recipients,subject,message,reminder_sunday,reminder_team_id)
          values(batch_id,null,p_sender,chunk,team->>'subject',team->>'message',sunday,team->>'team_id');
        insert into public.admin_email_jobs(batch_id,recipient,available_at)
          select batch_id,a.email,(team->>'available_at')::timestamptz + make_interval(secs => ((offset_index-1+a.ord-1)*2)::integer)
          from unnest(chunk) with ordinality a(email,ord);
        queued := queued + cardinality(chunk);
        offset_index := offset_index+20;
      end loop;
    end loop;
    return jsonb_build_object('status',case when queued=0 then 'no_games' else 'queued' end,'queued',queued,'sunday',sunday);
  exception when others then
    insert into public.weekly_game_reminder_runs(sunday,status,error,details)
      values(sunday,'blocked',sqlerrm,coalesce(plan,'{}'::jsonb))
      on conflict on constraint weekly_game_reminder_runs_pkey do update
        set status='blocked',error=excluded.error,details=excluded.details,updated_at=clock_timestamp();
    return jsonb_build_object('status','blocked','error',sqlerrm,'sunday',sunday);
  end;
end $$;

revoke all on function public.preview_weekly_game_reminders(date,timestamptz), public.save_weekly_game_reminder_settings(jsonb,uuid),
  public.weekly_game_reminder_status(), public.enqueue_weekly_game_reminders(text,timestamptz) from public,anon,authenticated;
grant execute on function public.preview_weekly_game_reminders(date,timestamptz), public.save_weekly_game_reminder_settings(jsonb,uuid),
  public.weekly_game_reminder_status(), public.enqueue_weekly_game_reminders(text,timestamptz) to service_role;

-- Shared pacing applies to manual emails and automated reminders alike.
create or replace function public.claim_admin_email()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare gate_time timestamptz; job public.admin_email_jobs; batch public.admin_email_batches; token uuid;
begin
  select available_at into gate_time from public.admin_email_gate where id = 1 for update;
  if gate_time > clock_timestamp() then return null; end if;
  -- Never overlap live leases, including across concurrent worker invocations.
  if exists(select 1 from public.admin_email_jobs where status = 'processing' and lease_until > clock_timestamp()) then return null; end if;
  -- Stop ambiguous retries before Resend's 24-hour idempotency window expires.
  update public.admin_email_jobs set status = 'needs_review', last_error = 'Retry window expired; check Resend before resending.', lease_token = null, lease_until = null
    where status in ('pending','processing') and first_attempt_at < clock_timestamp() - interval '23 hours';
  update public.admin_email_jobs set status = 'needs_review', last_error = 'Retry limit reached; check Resend before resending.', lease_token = null, lease_until = null
    where status in ('pending','processing') and attempts >= 8;
  select * into job from public.admin_email_jobs
    where (status = 'pending' and available_at <= clock_timestamp())
       or (status = 'processing' and lease_until <= clock_timestamp())
    order by available_at, id limit 1 for update;
  if not found then return null; end if;
  token := gen_random_uuid();
  update public.admin_email_jobs set status = 'processing', attempts = attempts + 1,
    first_attempt_at = coalesce(first_attempt_at, clock_timestamp()), lease_token = token,
    lease_until = clock_timestamp() + interval '60 seconds' where id = job.id;
  update public.admin_email_gate set available_at = clock_timestamp() + interval '2 seconds' where id = 1;
  select * into batch from public.admin_email_batches where id = job.batch_id;
  return jsonb_build_object('id', job.id, 'token', token, 'attempt', job.attempts + 1,
    'sender', batch.sender, 'recipient', job.recipient, 'subject', batch.subject, 'message', batch.message);
end $$;

create or replace function public.finish_admin_email(p_id uuid, p_token uuid, p_status text, p_delay integer, p_global_pause boolean, p_error text, p_provider_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.admin_email_gate where id = 1 for update;
  if p_status not in ('sent','pending','failed','needs_review') or p_delay < 0 then
    raise exception 'Invalid result';
  end if;
  update public.admin_email_jobs set status = p_status, available_at = clock_timestamp() + make_interval(secs => p_delay),
    lease_token = null, lease_until = null, last_error = p_error, provider_id = p_provider_id
    where id = p_id and lease_token = p_token and status = 'processing';
  if not found then return false; end if;
  update public.admin_email_gate set available_at = greatest(available_at,
    clock_timestamp() + make_interval(secs => case when p_global_pause then greatest(2,p_delay) else 2 end)) where id = 1;
  return true;
end $$;


commit;
