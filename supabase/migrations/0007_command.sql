-- GeoPulse Command: multi-level verification by distinct reviewers, review requests, a configurable
-- verification policy, role management with a governance log, and admin-only oversight views.
-- Non-destructive: adds tables, columns and functions; existing events are never changed.

-- ── Event kinds and assignee ─────────────────────────────────────────────────────────────
alter table public.report_events drop constraint if exists report_events_kind_check;
alter table public.report_events add constraint report_events_kind_check
  check (kind in ('verification', 'incident', 'redaction', 'resolution', 'feedback', 'review_request'));
alter table public.report_events add column if not exists assignee uuid;

-- ── Verification derived from each authorised reviewer's latest assessment ────────────────
-- verified by some and nullified by others = conflicting (no majority rule); system expiry never counts.
create or replace function public.verification_of(p_report uuid, p_expires timestamptz) returns text
language sql stable security definer set search_path = public as $$
  with d as (
    select distinct on (actor_id) actor_id, new_status from report_events
    where report_id = p_report and kind = 'verification' and actor_role in ('reviewer', 'admin') and actor_id is not null
    order by actor_id, id desc)
  select case
    when exists (select 1 from d where new_status = 'verified') and exists (select 1 from d where new_status = 'nullified') then 'conflicting'
    when exists (select 1 from d where new_status = 'verified') then 'verified'
    when exists (select 1 from d where new_status = 'nullified') then 'nullified'
    when exists (select 1 from report_events where report_id = p_report and kind = 'verification' and new_status = 'expired_unverified') or now() >= p_expires then 'expired_unverified'
    else 'plausible' end
$$;
create or replace function public.verification_level(p_report uuid) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::int from (
    select distinct on (actor_id) actor_id, new_status from report_events
    where report_id = p_report and kind = 'verification' and actor_role in ('reviewer', 'admin') and actor_id is not null
    order by actor_id, id desc) d where d.new_status = 'verified'
$$;
create or replace function public.reviewer_count(p_report uuid) returns integer
language sql stable security definer set search_path = public as $$
  select count(distinct actor_id)::int from report_events
  where report_id = p_report and kind = 'verification' and actor_role in ('reviewer', 'admin') and actor_id is not null
$$;

-- ── Configurable policy: how many independent verifications a category needs (default 1) ──
create table if not exists public.verification_policy (
  category text primary key check (category in ('collision', 'obstruction', 'signals', 'pothole', 'crossing', 'cycling', 'visibility', 'other')),
  required integer not null check (required between 1 and 3)
);
create or replace function public.required_reviews(p_category text) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select required from verification_policy where category = p_category), 1)
$$;

-- ── Governance log: role and policy changes (append-only) ──────────────────────────────────
create table if not exists public.governance_events (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('role', 'policy')),
  subject text not null,
  old_value text, new_value text,
  actor_id uuid not null,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  created_at timestamptz not null default now()
);
create or replace function public.governance_immutable() returns trigger language plpgsql as $$
begin raise exception 'Governance events cannot be changed' using errcode = '42501'; end $$;
drop trigger if exists governance_immutable on public.governance_events;
create trigger governance_immutable before update or delete on public.governance_events for each row execute function public.governance_immutable();

create or replace function public.require_admin() returns void language plpgsql stable security definer set search_path = public as $$
begin if public.app_role() is distinct from 'admin' then raise exception 'Only a super administrator can do this' using errcode = '42501'; end if; end $$;

-- ── Staff decisions (replaces 0004): a second reviewer may add an independent verification;
--    the same reviewer cannot repeat the same assessment; conflicting reports cannot progress. ──
create or replace function public.review_report(p_report uuid, p_kind text, p_new text, p_reason text, p_department text default null)
returns public.report_events
language plpgsql security definer set search_path = public as $$
declare r public.reports; role text := public.app_role(); prev text; ver text; mine text; ev public.report_events;
begin
  if role is null or role not in ('reviewer', 'admin') then raise exception 'Only authorised reviewers can change report status' using errcode = '42501'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'A reason is required' using errcode = '22023'; end if;
  select * into r from public.reports where id = p_report for update;
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;
  ver := public.verification_of(r.id, r.expires_at);
  if p_kind = 'verification' then
    if p_new not in ('verified', 'nullified') then raise exception 'Invalid verification status' using errcode = '22023'; end if;
    select new_status into mine from public.report_events where report_id = r.id and kind = 'verification' and actor_id = auth.uid() order by id desc limit 1;
    if mine = p_new then raise exception 'You have already recorded % for this report', p_new using errcode = '22023'; end if;
    prev := ver;
  elsif p_kind = 'incident' then
    if p_new not in ('active', 'cleared', 'unknown') then raise exception 'Invalid incident status' using errcode = '22023'; end if;
    if p_new = 'active' and ver <> 'verified' then raise exception 'Only verified reports can be marked active' using errcode = '22023'; end if;
    prev := public.incident_of(r.id);
    if prev = p_new then raise exception 'Status is already %', p_new using errcode = '22023'; end if;
  elsif p_kind = 'resolution' then
    if p_new not in ('acknowledged', 'assigned', 'in_progress', 'resolved') then raise exception 'Invalid resolution status' using errcode = '22023'; end if;
    if ver in ('nullified', 'conflicting') then raise exception 'A % report cannot move through resolution', ver using errcode = '22023'; end if;
    if p_new <> 'acknowledged' and ver <> 'verified' then raise exception 'Verify the report before assigning or resolving it' using errcode = '22023'; end if;
    if p_new = 'assigned' and p_department is null then raise exception 'Choose a department to assign' using errcode = '22023'; end if;
    prev := public.resolution_of(r.id);
    if prev = p_new then raise exception 'Status is already %', p_new using errcode = '22023'; end if;
  else raise exception 'Invalid event kind' using errcode = '22023';
  end if;
  insert into public.report_events (report_id, kind, prev_status, new_status, actor_id, actor_role, reason, department)
  values (r.id, p_kind, prev, p_new, auth.uid(), role, btrim(p_reason), case when p_kind = 'resolution' then p_department end)
  returning * into ev;
  return ev;
end $$;

-- ── Super admin actions ────────────────────────────────────────────────────────────────────
create or replace function public.request_review(p_report uuid, p_reviewer_email text, p_reason text) returns public.report_events
language plpgsql security definer set search_path = public as $$
declare who uuid; ev public.report_events;
begin
  perform public.require_admin();
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'A reason is required' using errcode = '22023'; end if;
  if not exists (select 1 from public.reports where id = p_report) then raise exception 'Report not found' using errcode = 'P0002'; end if;
  if p_reviewer_email is not null then
    select u.id into who from auth.users u join public.user_roles ur on ur.user_id = u.id where lower(u.email) = lower(p_reviewer_email) and ur.role in ('reviewer', 'admin');
    if who is null then raise exception 'No reviewer with that email' using errcode = '22023'; end if;
  end if;
  insert into public.report_events (report_id, kind, prev_status, new_status, actor_id, actor_role, reason, assignee)
  values (p_report, 'review_request', null, 'requested', auth.uid(), 'admin', btrim(p_reason), who) returning * into ev;
  return ev;
end $$;

create or replace function public.set_staff_role(p_email text, p_role text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare who uuid; old text;
begin
  perform public.require_admin();
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'A reason is required' using errcode = '22023'; end if;
  if p_role is not null and p_role not in ('officer', 'reviewer', 'admin') then raise exception 'Invalid role' using errcode = '22023'; end if;
  select id into who from auth.users where lower(email) = lower(p_email);
  if who is null then raise exception 'No account with that email. Create it in Supabase Authentication first.' using errcode = '22023'; end if;
  select role into old from public.user_roles where user_id = who;
  if old is not distinct from p_role then raise exception 'That account already has this role' using errcode = '22023'; end if;
  if old = 'admin' and p_role is distinct from 'admin' and (select count(*) from public.user_roles where role = 'admin') <= 1 then
    raise exception 'GeoPulse must keep at least one super administrator' using errcode = '22023';
  end if;
  if p_role is null then delete from public.user_roles where user_id = who;
  else insert into public.user_roles (user_id, role) values (who, p_role) on conflict (user_id) do update set role = excluded.role, granted_at = now(); end if;
  insert into public.governance_events (kind, subject, old_value, new_value, actor_id, reason) values ('role', lower(p_email), old, p_role, auth.uid(), btrim(p_reason));
end $$;

create or replace function public.set_verification_policy(p_category text, p_required integer, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare old integer;
begin
  perform public.require_admin();
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'A reason is required' using errcode = '22023'; end if;
  old := public.required_reviews(p_category);
  insert into public.verification_policy (category, required) values (p_category, p_required) on conflict (category) do update set required = excluded.required;
  insert into public.governance_events (kind, subject, old_value, new_value, actor_id, reason) values ('policy', p_category, old::text, p_required::text, auth.uid(), btrim(p_reason));
end $$;

-- ── Command views (admin only). No reporter identifiers, IP addresses or auth tokens are returned. ──
create or replace function public.command_reports(p_include_test boolean default true)
returns table (id uuid, category text, lat double precision, lon double precision, description text, submitted_at timestamptz, is_test boolean,
               reporter_type text, verification text, verification_level integer, required_reviews integer, reviewer_count integer,
               resolution text, department text, assignee_email text, open_request boolean, last_update timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query
  select r.id, r.category, r.lat, r.lon, r.description, r.submitted_at, r.is_test,
         case when exists (select 1 from user_roles ur where ur.user_id = r.reporter_id) then 'Staff' else 'Citizen (anonymous)' end,
         public.verification_of(r.id, r.expires_at), public.verification_level(r.id), public.required_reviews(r.category), public.reviewer_count(r.id),
         public.resolution_of(r.id), public.department_of(r.id),
         (select u.email::text from report_events e join auth.users u on u.id = e.assignee where e.report_id = r.id and e.kind = 'review_request' order by e.id desc limit 1),
         exists (select 1 from report_events q where q.report_id = r.id and q.kind = 'review_request'
                 and not exists (select 1 from report_events v where v.report_id = r.id and v.kind = 'verification' and v.id > q.id and (q.assignee is null or v.actor_id = q.assignee))),
         coalesce((select max(e.created_at) from report_events e where e.report_id = r.id), r.submitted_at)
  from reports r where p_include_test or not r.is_test
  order by r.submitted_at desc;
end $$;

create or replace function public.command_roster()
returns table (user_id uuid, email text, role text, granted_at timestamptz, last_sign_in_at timestamptz, last_activity timestamptz,
               completed_reviews integer, assigned integer, pending integer, recent jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query
  select ur.user_id, u.email::text, ur.role, ur.granted_at, u.last_sign_in_at,
         greatest((select max(created_at) from report_events e where e.actor_id = ur.user_id), (select max(created_at) from annotations a where a.author_id = ur.user_id)),
         (select count(distinct report_id)::int from report_events e where e.actor_id = ur.user_id and e.kind = 'verification'),
         (select count(*)::int from report_events q where q.kind = 'review_request' and q.assignee = ur.user_id),
         (select count(*)::int from report_events q where q.kind = 'review_request' and q.assignee = ur.user_id
            and not exists (select 1 from report_events v where v.report_id = q.report_id and v.kind = 'verification' and v.actor_id = ur.user_id and v.id > q.id)),
         coalesce((select jsonb_agg(x order by x->>'at' desc) from (
            select jsonb_build_object('at', e.created_at, 'report', left(e.report_id::text, 8), 'kind', e.kind, 'status', e.new_status, 'reason', e.reason) x
            from report_events e where e.actor_id = ur.user_id order by e.id desc limit 8) t), '[]'::jsonb)
  from user_roles ur join auth.users u on u.id = ur.user_id
  order by ur.role, u.email;
end $$;

-- Audit timeline: submissions, staff decisions, notes, governance changes, and staff sign-ins where Supabase records them.
-- Citizens appear only as "Citizen (anonymous)"; their identifiers are never returned.
create or replace function public.command_audit(p_limit integer default 500)
returns table (at timestamptz, kind text, actor text, report text, detail text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query
  select * from (
    select r.submitted_at, 'submission'::text, 'Citizen (anonymous)'::text, left(r.id::text, 8), r.category || case when r.is_test then ' · TEST' else '' end
      from reports r
    union all
    select e.created_at, e.kind, case when e.actor_role = 'citizen' then 'Citizen (anonymous)' when e.actor_role = 'system' then 'System' else coalesce(u.email::text, e.actor_role) end,
           left(e.report_id::text, 8),
           coalesce(e.prev_status || ' → ', '') || e.new_status || coalesce(' · ' || e.department, '') || coalesce(' · for ' || a.email::text, '') || ' · ' || e.reason
      from report_events e left join auth.users u on u.id = e.actor_id and e.actor_role in ('reviewer', 'admin') left join auth.users a on a.id = e.assignee
    union all
    select n.created_at, 'note', coalesce(u.email::text, 'staff'), left(n.report_id::text, 8), n.note
      from annotations n left join auth.users u on u.id = n.author_id
    union all
    select g.created_at, g.kind || '_change', coalesce(u.email::text, 'admin'), null::text, g.subject || ': ' || coalesce(g.old_value, 'none') || ' → ' || coalesce(g.new_value, 'none') || ' · ' || g.reason
      from governance_events g left join auth.users u on u.id = g.actor_id
  ) x order by 1 desc limit greatest(1, least(p_limit, 2000));
  if to_regclass('auth.audit_log_entries') is not null then
    return query execute
      'select l.created_at, ''sign_in''::text, u.email::text, null::text, ''Signed in''::text
       from auth.audit_log_entries l join public.user_roles ur on ur.user_id = (l.payload->>''actor_id'')::uuid join auth.users u on u.id = ur.user_id
       where l.payload->>''action'' = ''login'' order by l.created_at desc limit 200';
  end if;
end $$;

-- Review requests are internal: keep them out of the public Civic timeline.
create or replace function public.civic_timeline(p_report uuid)
returns table (at timestamptz, kind text, prev_status text, new_status text, actor_role text, department text, note text)
language sql stable security definer set search_path = public as $$
  select r.submitted_at, 'submitted', null, null, 'citizen', null, null
  from public.reports r where r.id = p_report and public.verification_of(r.id, r.expires_at) <> 'nullified'
  union all
  select e.created_at, e.kind, e.prev_status, e.new_status, e.actor_role, e.department,
         case when e.actor_role <> 'citizen' or r.reporter_id = auth.uid() or public.app_role() is not null then e.reason end
  from public.report_events e join public.reports r on r.id = e.report_id
  where e.report_id = p_report and e.kind not in ('redaction', 'review_request') and public.verification_of(r.id, r.expires_at) <> 'nullified'
  order by 1
$$;

-- report_state gains the verification level, so Intelligence can show it (columns appended).
create or replace view public.report_state with (security_invoker = true) as
select r.*, public.verification_of(r.id, r.expires_at) as verification, public.incident_of(r.id) as incident,
       (select max(created_at) from public.report_events e where e.report_id = r.id) as last_event_at,
       public.resolution_of(r.id) as resolution, public.department_of(r.id) as department,
       public.verification_level(r.id) as verification_level, public.required_reviews(r.category) as required_reviews
from public.reports r;

alter table public.verification_policy enable row level security;
alter table public.governance_events enable row level security;
drop policy if exists "staff read policy" on public.verification_policy;
create policy "staff read policy" on public.verification_policy for select to authenticated using (public.app_role() is not null);
revoke all on public.verification_policy, public.governance_events from anon, authenticated;
grant select on public.verification_policy to authenticated;
revoke all on function public.review_report, public.request_review, public.set_staff_role, public.set_verification_policy,
  public.command_reports, public.command_roster, public.command_audit, public.require_admin from public;
grant execute on function public.review_report, public.request_review, public.set_staff_role, public.set_verification_policy,
  public.command_reports, public.command_roster, public.command_audit, public.require_admin to authenticated;
grant select on public.report_state to authenticated;
