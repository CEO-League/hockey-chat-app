begin;
-- Extend shared reports with optional attendance and player stats; preserve existing reports.
create or replace function public.save_game_report(p_game_id text, p_report jsonb, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    target_game public.games%rowtype;
    saved public.game_reports%rowtype;
    penalty jsonb;
    player jsonb;
    stat_key text;
    player_key text;
    seen_players text[] := '{}';
    score_key text;
    author_name text;
begin
    if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
    select * into target_game from public.games where id::text = p_game_id for share;
    if not found then raise exception 'Game not found'; end if;
    if not coalesce(public.is_league_admin(), false) then
        perform c.profile_id from public.team_captains c
            join public.profiles p on p.id = c.profile_id
            join public.team_members m on m.profile_id = c.profile_id and m.team_id = c.team_id
            where p.auth_user_id = auth.uid() and c.team_id in (target_game.home_team_id, target_game.away_team_id)
            for share of c, m;
        if not found then
            raise exception 'Only administrators or captains of participating teams can change this report' using errcode = '42501';
        end if;
    end if;
    if p_expected_version is null or p_expected_version < 0 then raise exception 'Invalid report version'; end if;
    if p_report is null or jsonb_typeof(p_report) <> 'object' or octet_length(p_report::text) > 65536 then
        raise exception 'Invalid report';
    end if;
    if not (p_report ?& array['home_score', 'away_score', 'finish', 'penalties', 'notes'])
        or exists (select 1 from jsonb_object_keys(p_report) as fields(key)
            where key not in ('home_score', 'away_score', 'finish', 'penalties', 'notes', 'players')) then raise exception 'Invalid report fields'; end if;
    foreach score_key in array array['home_score', 'away_score'] loop
        if jsonb_typeof(p_report -> score_key) <> 'number' then raise exception 'Invalid score'; end if;
        if (p_report ->> score_key)::numeric < 0 or (p_report ->> score_key)::numeric > 99
            or trunc((p_report ->> score_key)::numeric) <> (p_report ->> score_key)::numeric then
            raise exception 'Invalid score: enter a whole number from 0 to 99';
        end if;
    end loop;
    if jsonb_typeof(p_report -> 'finish') <> 'string'
        or p_report ->> 'finish' not in ('regulation', 'overtime', 'shootout') then raise exception 'Invalid finish'; end if;
    if p_report ->> 'finish' <> 'regulation' and (p_report ->> 'home_score')::numeric = (p_report ->> 'away_score')::numeric then
        raise exception 'An overtime or shootout result cannot be tied';
    end if;
    if jsonb_typeof(p_report -> 'notes') <> 'string' or length(p_report ->> 'notes') > 5000 then raise exception 'Invalid notes'; end if;
    if jsonb_typeof(p_report -> 'penalties') <> 'array' then raise exception 'Invalid penalties'; end if;
    if jsonb_array_length(p_report -> 'penalties') > 100 then raise exception 'Too many penalties'; end if;
    for penalty in select value from jsonb_array_elements(p_report -> 'penalties') loop
        if jsonb_typeof(penalty) <> 'object' then raise exception 'Invalid penalty'; end if;
        if not (penalty ?& array['team_id', 'player', 'infraction', 'minutes', 'period', 'time'])
            or (select count(*) from jsonb_object_keys(penalty)) <> 6 then raise exception 'Invalid penalty fields'; end if;
        if jsonb_typeof(penalty -> 'team_id') <> 'string' or not coalesce(
            penalty ->> 'team_id' in (target_game.home_team_id::text, target_game.away_team_id::text), false) then
            raise exception 'Penalty team must be participating in this game';
        end if;
        if jsonb_typeof(penalty -> 'player') <> 'string' or length(btrim(penalty ->> 'player')) = 0
            or length(penalty ->> 'player') > 120 then raise exception 'Invalid penalty player'; end if;
        if jsonb_typeof(penalty -> 'infraction') <> 'string' or length(btrim(penalty ->> 'infraction')) = 0
            or length(penalty ->> 'infraction') > 120 then raise exception 'Invalid penalty infraction'; end if;
        if jsonb_typeof(penalty -> 'minutes') <> 'number' then raise exception 'Invalid penalty minutes'; end if;
        if (penalty ->> 'minutes')::numeric < 1 or (penalty ->> 'minutes')::numeric > 60
            or trunc((penalty ->> 'minutes')::numeric) <> (penalty ->> 'minutes')::numeric then raise exception 'Invalid penalty minutes'; end if;
        if jsonb_typeof(penalty -> 'period') <> 'string' or penalty ->> 'period' not in ('1', '2', '3', 'OT') then raise exception 'Invalid penalty period'; end if;
        if jsonb_typeof(penalty -> 'time') <> 'string' or
            (penalty ->> 'time' <> '' and penalty ->> 'time' !~ '^[0-9]{1,2}:[0-5][0-9]$') then raise exception 'Invalid penalty clock time'; end if;
    end loop;
    if p_report ? 'players' then
        if jsonb_typeof(p_report -> 'players') <> 'array' then raise exception 'Invalid players'; end if;
        if jsonb_array_length(p_report -> 'players') > 100 then raise exception 'Too many players'; end if;
        for player in select value from jsonb_array_elements(p_report -> 'players') loop
            if jsonb_typeof(player) <> 'object' then raise exception 'Invalid player'; end if;
            if not (player ?& array['team_id', 'profile_id', 'name', 'attended', 'goals', 'assists', 'shots', 'saves'])
                or (select count(*) from jsonb_object_keys(player)) <> 8 then raise exception 'Invalid player fields'; end if;
            if jsonb_typeof(player -> 'team_id') <> 'string' or not coalesce(
                player ->> 'team_id' in (target_game.home_team_id::text, target_game.away_team_id::text), false) then
                raise exception 'Player team must be participating in this game';
            end if;
            if jsonb_typeof(player -> 'name') <> 'string' or length(btrim(player ->> 'name')) = 0
                or length(player ->> 'name') > 120 then raise exception 'Invalid player name'; end if;
            if jsonb_typeof(player -> 'profile_id') not in ('null', 'string') then raise exception 'Invalid player identifier'; end if;
            if jsonb_typeof(player -> 'profile_id') = 'string' then
                if length(btrim(player ->> 'profile_id')) = 0 or length(player ->> 'profile_id') > 128 then
                    raise exception 'Invalid player identifier';
                end if;
                -- Keep historical attendance valid when players later leave a roster.
                player_key := jsonb_build_array(player ->> 'team_id', player ->> 'profile_id')::text;
                if player_key = any(seen_players) then raise exception 'Duplicate roster player'; end if;
                seen_players := array_append(seen_players, player_key);
            end if;
            if jsonb_typeof(player -> 'attended') not in ('null', 'boolean') then raise exception 'Invalid attendance'; end if;
            foreach stat_key in array array['goals', 'assists', 'shots', 'saves'] loop
                if jsonb_typeof(player -> stat_key) = 'null' then continue; end if;
                if jsonb_typeof(player -> stat_key) <> 'number' then raise exception 'Invalid player stat'; end if;
                if (player ->> stat_key)::numeric < 0 or (player ->> stat_key)::numeric > 999
                    or trunc((player ->> stat_key)::numeric) <> (player ->> stat_key)::numeric then
                    raise exception 'Invalid player stat: enter a whole number from 0 to 999';
                end if;
            end loop;
        end loop;
    end if;
    -- Lock on the stored identifier, so alternate input spellings cannot bypass the lock.
    perform pg_advisory_xact_lock(hashtextextended('game_report:' || target_game.id::text, 0));
    select * into saved from public.game_reports where game_id = target_game.id for update;
    if coalesce(saved.version, 0) <> p_expected_version then
        raise exception 'Report changed since you opened it. Reload the saved report before editing again.' using errcode = '40001';
    end if;
    select coalesce(nullif(btrim(p.full_name), ''), 'League member') into author_name
        from public.profiles p where p.auth_user_id = auth.uid() limit 1;
    insert into public.game_reports(game_id, report, version, updated_at, updated_by, editor_name)
        values (target_game.id, p_report, 1, now(), auth.uid(), coalesce(author_name, 'League administrator'))
        on conflict (game_id) do update set report = excluded.report, version = public.game_reports.version + 1,
            updated_at = excluded.updated_at, updated_by = excluded.updated_by, editor_name = excluded.editor_name
        returning * into saved;
    insert into public.game_report_history select saved.*;
    return to_jsonb(saved);
end;
$$;
revoke all on function public.save_game_report(text, jsonb, integer) from public, anon;
grant execute on function public.save_game_report(text, jsonb, integer) to authenticated;
commit;
