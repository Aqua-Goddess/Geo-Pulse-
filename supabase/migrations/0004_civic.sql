-- GeoPulse Civic: resolution workflow, corroboration and a public accountability view.
-- Builds on 0001: originals stay append-only; every action is a new timestamped event.
-- Verification (plausible, verified, nullified, expired_unverified) and resolution
-- (open, acknowledged, assigned, in_progress, resolved, disputed) are tracked separately.
-- Departments are demonstration labels only: nothing is sent to any real authority.

alter table public.report_events drop constraint if exists report_events_kind_check;
alter table public.report_events add constraint report_events_kind_check
  check (kind in ('verification', 'incident', 'redaction', 'resolution', 'feedback'));
alter table public.report_events drop constraint if exists report_events_actor_role_check;
alter table public.report_events add constraint report_events_actor_role_check
  check (actor_role in ('reviewer', 'admin', 'system', 'citizen'));
alter table public.report_events add column if not exists department text
  check (department in ('Demo: Roads maintenance', 'Demo: Traffic signals', 'Demo: Walking and cycling'));

create or replace function public.resolution_of(p_report uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select new_status from report_events where report_id = p_report and kind = 'resolution' order by id desc limit 1), 'open')
$$;
create or replace function public.department_of(p_report uuid) returns text
language sql stable security definer set search_path = public as $$
  select department from report_events where report_id = p_report and department is not null order by id desc limit 1
$$;

create or replace view public.report_state with (security_invoker = true) as
select r.*, public.verification_of(r.id, r.expires_at) as verification, public.incident_of(r.id) as incident,
       (select max(created_at) from public.report_events e where e.report_id = r.id) as last_event_at,
       public.resolution_of(r.id) as resolution, public.department_of(r.id) as department
from public.reports r;

-- Staff decisions. Same rules as before, plus resolution steps; assigning needs a department,
-- and only verified reports move past "acknowledged". A nullified report cannot progress.
drop function if exists public.review_report(uuid, text, text, text);
create or replace function public.review_report(p_report uuid, p_kind text, p_new text, p_reason text, p_department text default null)
returns public.report_events
language plpgsql security definer set search_path = public as $$
declare r public.reports; role text := public.app_role(); prev text; ver text; ev public.report_events;
begin
  if role is null or role not in ('reviewer', 'admin') then raise exception 'Only authorised reviewers can change report status' using errcode = '42501'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'A reason is required' using errcode = '22023'; end if;
  select * into r from public.reports where id = p_report for update; -- serialises concurrent reviews
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;
  ver := public.verification_of(r.id, r.expires_at);
  if p_kind = 'verification' then
    if p_new not in ('verified', 'nullified') then raise exception 'Invalid verification status' using errcode = '22023'; end if;
    prev := ver;
  elsif p_kind = 'incident' then
    if p_new not in ('active', 'cleared', 'unknown') then raise exception 'Invalid incident status' using errcode = '22023'; end if;
    if p_new = 'active' and ver <> 'verified' then raise exception 'Only verified reports can be marked active' using errcode = '22023'; end if;
    prev := public.incident_of(r.id);
  elsif p_kind = 'resolution' then
    if p_new not in ('acknowledged', 'assigned', 'in_progress', 'resolved') then raise exception 'Invalid resolution status' using errcode = '22023'; end if;
    if ver = 'nullified' then raise exception 'A nullified report cannot move through resolution' using errcode = '22023'; end if;
    if p_new <> 'acknowledged' and ver <> 'verified' then raise exception 'Verify the report before assigning or resolving it' using errcode = '22023'; end if;
    if p_new = 'assigned' and p_department is null then raise exception 'Choose a department to assign' using errcode = '22023'; end if;
    prev := public.resolution_of(r.id);
  else raise exception 'Invalid event kind' using errcode = '22023';
  end if;
  if prev = p_new then raise exception 'Status is already %', p_new using errcode = '22023'; end if;
  insert into public.report_events (report_id, kind, prev_status, new_status, actor_id, actor_role, reason, department)
  values (r.id, p_kind, prev, p_new, auth.uid(), role, btrim(p_reason), case when p_kind = 'resolution' then p_department end)
  returning * into ev;
  return ev;
end $$;

-- The reporter confirms or disputes a resolution. Only their own report, only once it is resolved.
create or replace function public.citizen_respond(p_report uuid, p_confirm boolean, p_reason text) returns public.report_events
language plpgsql security definer set search_path = public as $$
declare r public.reports; ev public.report_events; note text := btrim(coalesce(p_reason, ''));
begin
  select * into r from public.reports where id = p_report for update;
  if not found or r.reporter_id is distinct from auth.uid() then raise exception 'Only the person who reported this can confirm or dispute it' using errcode = '42501'; end if;
  if public.resolution_of(r.id) <> 'resolved' then raise exception 'Only a resolved issue can be confirmed or disputed' using errcode = '22023'; end if;
  if p_confirm and note = '' then note := 'Reporter confirmed the fix'; end if;
  if char_length(note) < 3 or char_length(note) > 280 then raise exception 'Say briefly why (3 to 280 characters)' using errcode = '22023'; end if;
  if note ~ '\d[\d\s-]{5,}\d' then raise exception 'Please do not include phone, ID or vehicle registration numbers' using errcode = '22023'; end if;
  insert into public.report_events (report_id, kind, prev_status, new_status, actor_id, actor_role, reason)
  values (r.id, case when p_confirm then 'feedback' else 'resolution' end, 'resolved', case when p_confirm then 'confirmed' else 'disputed' end, auth.uid(), 'citizen', note)
  returning * into ev;
  return ev;
end $$;

-- Community corroboration: "I see this too". One per person per report, never on your own report.
create table if not exists public.corroborations (
  report_id uuid not null references public.reports (id),
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (report_id, user_id)
);
create or replace function public.corroborations_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.user_id := auth.uid(); new.created_at := now();
  if new.user_id is null then raise exception 'Sign-in required' using errcode = '42501'; end if;
  if exists (select 1 from public.reports where id = new.report_id and reporter_id = new.user_id) then
    raise exception 'You cannot corroborate your own report' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists corroborations_before_insert on public.corroborations;
create trigger corroborations_before_insert before insert on public.corroborations for each row execute function public.corroborations_before_insert();
alter table public.corroborations enable row level security;
drop policy if exists "own corroboration" on public.corroborations;
create policy "own corroboration" on public.corroborations for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.corroborations from anon, authenticated;
grant select, insert on public.corroborations to authenticated;

-- Public accountability view: open issues stay listed while awaiting review (expiry does not hide them);
-- resolved ones stay 14 days so the reporter can confirm or dispute; nullified ones are not listed.
create or replace function public.civic_issues(p_include_test boolean default false)
returns table (id uuid, category text, lat double precision, lon double precision, verification text, resolution text,
               department text, corroborations integer, confirmed boolean, submitted_at timestamptz, last_update timestamptz,
               is_test boolean, mine boolean, corroborated_by_me boolean)
language sql stable security definer set search_path = public as $$
  select * from (
    select r.id, r.category, round(r.lat::numeric, 4)::float8, round(r.lon::numeric, 4)::float8,
           public.verification_of(r.id, r.expires_at) as v, public.resolution_of(r.id) as res, public.department_of(r.id),
           (select count(*)::int from public.corroborations c where c.report_id = r.id),
           exists (select 1 from public.report_events e where e.report_id = r.id and e.kind = 'feedback'),
           r.submitted_at,
           coalesce((select max(created_at) from public.report_events e where e.report_id = r.id and e.kind <> 'redaction'), r.submitted_at) as lu,
           r.is_test, r.reporter_id = auth.uid(),
           exists (select 1 from public.corroborations c where c.report_id = r.id and c.user_id = auth.uid())
    from public.reports r
    where (p_include_test or not r.is_test)
  ) x
  where x.v <> 'nullified' and (x.res <> 'resolved' or x.lu > now() - interval '14 days')
  order by x.lu desc limit 500
$$;

-- Public timeline of one issue: staff decisions with role, time and note; a citizen's own words
-- are shown only to that citizen and to staff. Redactions and private notes are never listed.
create or replace function public.civic_timeline(p_report uuid)
returns table (at timestamptz, kind text, prev_status text, new_status text, actor_role text, department text, note text)
language sql stable security definer set search_path = public as $$
  select r.submitted_at, 'submitted', null, null, 'citizen', null, null
  from public.reports r where r.id = p_report and public.verification_of(r.id, r.expires_at) <> 'nullified'
  union all
  select e.created_at, e.kind, e.prev_status, e.new_status, e.actor_role, e.department,
         case when e.actor_role <> 'citizen' or r.reporter_id = auth.uid() or public.app_role() is not null then e.reason end
  from public.report_events e join public.reports r on r.id = e.report_id
  where e.report_id = p_report and e.kind <> 'redaction' and public.verification_of(r.id, r.expires_at) <> 'nullified'
  order by 1
$$;

revoke all on function public.review_report, public.citizen_respond, public.civic_issues, public.civic_timeline from public;
grant execute on function public.review_report, public.citizen_respond to authenticated;
grant execute on function public.civic_issues, public.civic_timeline to anon, authenticated;
grant select on public.report_state to authenticated;
