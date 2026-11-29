begin;
alter table public.workouts add column if not exists duration_seconds integer
  check (duration_seconds >= 0);

create or replace function public.save_bowflex_timed_workout(
  p_date date, p_notes text, p_items jsonb, p_duration_seconds integer
) returns uuid language plpgsql security invoker set search_path = public as $$
declare v_id uuid;
begin
  if p_duration_seconds < 0 then raise exception 'Invalid exercise duration'; end if;
  v_id := public.save_bowflex_workout(p_date, p_notes, p_items);
  update public.workouts
    set duration_seconds = coalesce(p_duration_seconds, duration_seconds)
    where id = v_id and user_id = auth.uid();
  return v_id;
end;
$$;
revoke all on function public.save_bowflex_timed_workout(date,text,jsonb,integer) from public, anon;
grant execute on function public.save_bowflex_timed_workout(date,text,jsonb,integer) to authenticated;
commit;
