begin;
-- All roster mutations must be admin writes or go through the checked bulk RPC.
create policy roster_insert_guard on public.team_members as restrictive for insert to authenticated
    with check (coalesce(public.is_league_admin(), false));
create policy roster_update_guard on public.team_members as restrictive for update to authenticated
    using (coalesce(public.is_league_admin(), false)) with check (coalesce(public.is_league_admin(), false));
create policy roster_delete_guard on public.team_members as restrictive for delete to authenticated
    using (coalesce(public.is_league_admin(), false));
alter table public.team_members enable row level security;

create function public.check_roster_access(p_team_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
    if not coalesce(public.is_league_admin(), false) and not exists (
        select 1 from public.team_captains c
        join public.profiles p on p.id = c.profile_id
        join public.team_members m on m.team_id = c.team_id and m.profile_id = c.profile_id
        where c.team_id::text = p_team_id and p.auth_user_id = auth.uid()
    ) then
        raise exception 'Only administrators or this team captain can manage this roster' using errcode = '42501';
    end if;
end;
$$;

create function public.get_team_roster(p_team_id text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
    perform public.check_roster_access(p_team_id);
    return coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', m.id::text, 'full_name', p.full_name, 'email', p.email, 'phone', p.phone,
            'jersey_number', m.jersey_number, 'position', m.position
        ) order by m.id)
        from public.team_members m join public.profiles p on p.id = m.profile_id
        where m.team_id::text = p_team_id
    ), '[]'::jsonb);
end;
$$;

create function public.save_team_roster(p_team_id text, p_expected jsonb, p_rows jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
    target public.teams%rowtype;
    member public.team_members%rowtype;
    player public.profiles%rowtype;
    entry jsonb;
    seen text[] := '{}';
begin
    perform public.check_roster_access(p_team_id);
    select * into target from public.teams where id::text = p_team_id for update;
    if not found then raise exception 'Team not found'; end if;
    -- Lock memberships and profiles before comparing the editor's snapshot.
    perform m.id from public.team_members m where m.team_id = target.id order by m.id for update;
    perform p.id from public.profiles p join public.team_members m on m.profile_id = p.id
        where m.team_id = target.id order by p.id for update of p;
    perform public.check_roster_access(p_team_id);
    if p_expected is distinct from public.get_team_roster(p_team_id) then
        raise exception 'Roster changed. Close and reopen the editor before saving.';
    end if;
    if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 200 then
        raise exception 'Provide up to 200 roster rows';
    end if;
    for entry in select value from jsonb_array_elements(p_rows) loop
        if nullif(entry->>'id', '') is not null then
            if entry->>'id' = any(seen) then raise exception 'Duplicate roster row'; end if;
            seen := array_append(seen, entry->>'id');
            select * into member from public.team_members
                where id::text = entry->>'id' and team_id = target.id;
            if not found then raise exception 'Player does not belong to this team'; end if;
        end if;
        if coalesce(entry->>'removed', 'false') = 'true' then
            if nullif(entry->>'id', '') is null then raise exception 'Cannot remove an unsaved player'; end if;
            delete from public.team_members where id = member.id and team_id = target.id;
            continue;
        end if;
        if nullif(btrim(entry->>'full_name'), '') is null or length(entry->>'full_name') > 200 then
            raise exception 'Every player needs a name (up to 200 characters)';
        end if;
        if coalesce(entry->>'position', '') not in ('', 'forward', 'defense', 'goalie') then
            raise exception 'Choose forward, defense, or goalie';
        end if;
        if coalesce(entry->>'jersey_number', '') <> '' and
            (entry->>'jersey_number') !~ '^[0-9]{1,2}$' then
            raise exception 'Jersey numbers must be between 0 and 99';
        end if;
        if length(coalesce(entry->>'email', '')) > 254 or
           (coalesce(entry->>'email', '') <> '' and entry->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') then
            raise exception 'Enter a valid email address';
        end if;
        if length(coalesce(entry->>'phone', '')) > 50 then raise exception 'Phone is too long'; end if;
        if nullif(entry->>'id', '') is null then
            if nullif(btrim(entry->>'email'), '') is null or nullif(btrim(entry->>'phone'), '') is null then
                raise exception 'New players require email and phone';
            end if;
            if exists (select 1 from public.profiles where lower(btrim(email)) = lower(btrim(entry->>'email'))) then
                raise exception 'A profile with this email already exists. Ask an admin to assign the existing player.';
            end if;
            insert into public.profiles(full_name, email, phone)
                values (btrim(entry->>'full_name'), btrim(entry->>'email'), btrim(entry->>'phone'))
                returning * into player;
            member.profile_id := player.id;
            insert into public.team_members(team_id, profile_id, jersey_number, position)
                values (target.id, player.id, nullif(entry->>'jersey_number', '')::integer, nullif(entry->>'position', ''));
        else
            -- Shared profiles cannot be edited through another team's roster.
            if exists (select 1 from public.team_members where profile_id = member.profile_id and team_id <> target.id)
                and not coalesce(public.is_league_admin(), false) then
                raise exception 'An administrator must edit players assigned to multiple teams';
            end if;
            update public.profiles set full_name = btrim(entry->>'full_name'),
                email = nullif(btrim(entry->>'email'), ''), phone = nullif(btrim(entry->>'phone'), '')
                where id = member.profile_id;
            update public.team_members set jersey_number = nullif(entry->>'jersey_number', '')::integer,
                position = nullif(entry->>'position', '') where id = member.id and team_id = target.id;
        end if;
    end loop;
end;
$$;
revoke all on function public.check_roster_access(text) from public, anon, authenticated;
revoke all on function public.get_team_roster(text) from public, anon;
revoke all on function public.save_team_roster(text, jsonb, jsonb) from public, anon;
grant execute on function public.get_team_roster(text) to authenticated;
grant execute on function public.save_team_roster(text, jsonb, jsonb) to authenticated;
commit;
