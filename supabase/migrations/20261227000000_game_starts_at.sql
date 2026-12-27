begin;

-- Game dates and start times are rink-local wall times in Denver.
create or replace function public.sync_game_starts_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if TG_OP = 'INSERT' then
        if NEW.starts_at is null then
            NEW.starts_at := (NEW.game_date::date + NEW.start_time::time)
                at time zone 'America/Denver';
        end if;
    elsif NEW.game_date is distinct from OLD.game_date
       or NEW.start_time is distinct from OLD.start_time
       or NEW.starts_at is null then
        NEW.starts_at := (NEW.game_date::date + NEW.start_time::time)
            at time zone 'America/Denver';
    end if;
    return NEW;
end;
$$;

create trigger games_sync_starts_at
before insert or update of game_date, start_time, starts_at on public.games
for each row execute function public.sync_game_starts_at();

-- Preserve populated import timestamps; incomplete dates/times remain NULL.
update public.games
set starts_at = (game_date::date + start_time::time) at time zone 'America/Denver'
where starts_at is null
  and game_date is not null
  and start_time is not null;

commit;
