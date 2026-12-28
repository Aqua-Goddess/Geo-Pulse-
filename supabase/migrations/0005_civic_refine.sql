-- Civic refinement: community members who confirmed a hazard may also confirm or dispute its resolution,
-- and the public list shows when it was last confirmed. Corroboration never changes verification.

create or replace function public.citizen_respond(p_report uuid, p_confirm boolean, p_reason text) returns public.report_events
language plpgsql security definer set search_path = public as $$
declare r public.reports; ev public.report_events; note text := btrim(coalesce(p_reason, ''));
begin
  select * into r from public.reports where id = p_report for update;
  if not found or auth.uid() is null or not (r.reporter_id = auth.uid()
     or exists (select 1 from public.corroborations c where c.report_id = r.id and c.user_id = auth.uid())) then
    raise exception 'Only the reporter or people who confirmed this hazard can confirm or dispute it' using errcode = '42501';
  end if;
  if public.resolution_of(r.id) <> 'resolved' then raise exception 'Only a resolved issue can be confirmed or disputed' using errcode = '22023'; end if;
  if p_confirm and note = '' then note := 'Fix confirmed by a community member'; end if;
  if char_length(note) < 3 or char_length(note) > 280 then raise exception 'Say briefly why (3 to 280 characters)' using errcode = '22023'; end if;
  if note ~ '\d[\d\s-]{5,}\d' then raise exception 'Please do not include phone, ID or vehicle registration numbers' using errcode = '22023'; end if;
  if p_confirm and exists (select 1 from public.report_events e where e.report_id = r.id and e.kind = 'feedback' and e.actor_id = auth.uid()
       and e.id > coalesce((select max(id) from public.report_events x where x.report_id = r.id and x.kind = 'resolution' and x.new_status = 'resolved'), 0)) then
    raise exception 'You have already confirmed this fix' using errcode = '22023';
  end if;
  insert into public.report_events (report_id, kind, prev_status, new_status, actor_id, actor_role, reason)
  values (r.id, case when p_confirm then 'feedback' else 'resolution' end, 'resolved', case when p_confirm then 'confirmed' else 'disputed' end, auth.uid(), 'citizen', note)
  returning * into ev;
  return ev;
end $$;

drop function if exists public.civic_issues(boolean);
create function public.civic_issues(p_include_test boolean default false)
returns table (id uuid, category text, lat double precision, lon double precision, verification text, resolution text,
               department text, corroborations integer, last_corroborated timestamptz, confirmed boolean, submitted_at timestamptz,
               last_update timestamptz, is_test boolean, mine boolean, corroborated_by_me boolean, can_respond boolean)
language sql stable security definer set search_path = public as $$
  select * from (
    select r.id, r.category, round(r.lat::numeric, 4)::float8, round(r.lon::numeric, 4)::float8,
           public.verification_of(r.id, r.expires_at) as v, public.resolution_of(r.id) as res, public.department_of(r.id),
           (select count(*)::int from public.corroborations c where c.report_id = r.id),
           (select max(created_at) from public.corroborations c where c.report_id = r.id),
           exists (select 1 from public.report_events e where e.report_id = r.id and e.kind = 'feedback'
                   and e.id > coalesce((select max(id) from public.report_events x where x.report_id = r.id and x.kind = 'resolution' and x.new_status = 'resolved'), 0)),
           r.submitted_at,
           coalesce((select max(created_at) from public.report_events e where e.report_id = r.id and e.kind <> 'redaction'), r.submitted_at) as lu,
           r.is_test, coalesce(r.reporter_id = auth.uid(), false),
           exists (select 1 from public.corroborations c where c.report_id = r.id and c.user_id = auth.uid()),
           coalesce(r.reporter_id = auth.uid(), false) or exists (select 1 from public.corroborations c where c.report_id = r.id and c.user_id = auth.uid())
    from public.reports r
    where (p_include_test or not r.is_test)
  ) x
  where x.v <> 'nullified' and (x.res <> 'resolved' or x.lu > now() - interval '14 days')
  order by x.lu desc limit 500
$$;
revoke all on function public.civic_issues, public.citizen_respond from public;
grant execute on function public.civic_issues to anon, authenticated;
grant execute on function public.citizen_respond to authenticated;
