-- Bowflex Progress v3: named per-user exercise routines.
-- Additive only: no workout or workout-item rows are changed.
begin;

alter table public.exercise_preferences
  add column if not exists routines jsonb not null default '[]'::jsonb;

alter table public.exercise_preferences enable row level security;
grant select, insert, update, delete on public.exercise_preferences to authenticated;

drop policy if exists "Users manage own exercise preferences" on public.exercise_preferences;
create policy "Users manage own exercise preferences"
  on public.exercise_preferences
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;
