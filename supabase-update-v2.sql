-- Run once in your existing project's Supabase SQL Editor.
-- Additive update: existing workouts, items and policies are retained.
begin;
alter table public.workout_items add column if not exists reps integer;

create table if not exists public.exercise_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  custom_exercises jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.exercise_preferences enable row level security;
drop policy if exists "Users manage own exercise preferences" on public.exercise_preferences;
create policy "Users manage own exercise preferences" on public.exercise_preferences
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.exercise_preferences to authenticated;

-- One transaction prevents an interrupted save from deleting an existing session.
create or replace function public.save_bowflex_workout(p_date date, p_notes text, p_items jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_id uuid; v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Sign in to save a workout'; end if;
  if p_date is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'A date and exercise items are required';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_items) as x(exercise_name text, weight numeric, completed boolean, reps integer)
    where coalesce(length(trim(exercise_name)),0) = 0 or length(exercise_name)>200
      or weight is null or weight < 0 or weight > 999999
      or reps < 0 or reps > 1000000
  ) then raise exception 'Invalid exercise values'; end if;
  insert into public.workouts (user_id, workout_date, notes)
  values (v_user, p_date, coalesce(p_notes,''))
  on conflict (user_id, workout_date) do update set notes = excluded.notes, updated_at = now()
  returning id into v_id;
  delete from public.workout_items where workout_id = v_id;
  insert into public.workout_items (workout_id, exercise_name, weight, completed, reps)
    select v_id, exercise_name, weight, coalesce(completed,false), reps
    from jsonb_to_recordset(p_items) as x(exercise_name text, weight numeric, completed boolean, reps integer);
  return v_id;
end;
$$;
revoke all on function public.save_bowflex_workout(date,text,jsonb) from public, anon;
grant execute on function public.save_bowflex_workout(date,text,jsonb) to authenticated;
commit;
