-- An unassigned roster position is stored as NULL.
-- Keep existing allowed-position validation for non-empty values.
begin;
alter table public.team_members alter column position drop not null;
commit;
