-- Preserve blank phone fields as empty text: profiles.phone is NOT NULL.
begin;
create or replace function public.save_team_roster(p_team_id text, p_expected jsonb, p_rows jsonb) returns void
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
                email = nullif(btrim(entry->>'email'), ''), phone = coalesce(btrim(entry->>'phone'), '')
                where id = member.profile_id;
            update public.team_members set jersey_number = nullif(entry->>'jersey_number', '')::integer,
                position = nullif(entry->>'position', '') where id = member.id and team_id = target.id;
        end if;
    end loop;
end;
$$;
commit;
