-- GeoPulse connected reporting: append-only citizen reports, event-sourced review, sanitised public projection.
-- Run once in Supabase › SQL Editor (or `supabase db push`). Requires the auth schema that Supabase provides.
-- Community reports are kept apart from the CBS historical records and never enter CBS totals.

create extension if not exists postgis with schema extensions;

-- ── Roles ────────────────────────────────────────────────────────────────────────────────
-- Staff roles are granted by a technical administrator in the SQL editor; there is no in-app role switcher.
create table public.user_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('officer', 'reviewer', 'admin')),
  granted_at timestamptz not null default now()
);

create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.user_roles where user_id = auth.uid() $$;

-- ── 1. Original submissions (never updated through the application) ──────────────────────
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('collision', 'obstruction', 'signals', 'pothole', 'crossing', 'cycling', 'visibility', 'other')),
  lat double precision not null check (lat between 32.00 and 32.18),
  lon double precision not null check (lon between 34.70 and 34.90),
  location_source text not null check (location_source in ('map_pin', 'gps')),
  location_accuracy_m integer check (location_accuracy_m between 0 and 5000),
  description text check (char_length(description) <= 280),
  is_test boolean not null default false,
  reporter_id uuid not null default auth.uid(),
  submitted_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  geom extensions.geography(Point, 4326) generated always as (extensions.st_setsrid(extensions.st_makepoint(lon, lat), 4326)::extensions.geography) stored
);
create index reports_geom_idx on public.reports using gist (geom);
create index reports_reporter_idx on public.reports (reporter_id, submitted_at desc);

-- Server-side validation: server timestamps and identity, rate limits, no identifying numbers in free text.
create or replace function public.reports_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'sign-in required' using errcode = '42501'; end if;
  new.reporter_id := uid;
  new.submitted_at := now();
  new.expires_at := now() + interval '24 hours';
  new.description := nullif(btrim(new.description), '');
  if new.description ~ '\d[\d\s-]{5,}\d' then
    raise exception 'Please do not include phone, ID or vehicle registration numbers' using errcode = '22023';
  end if;
  if exists (select 1 from reports where reporter_id = uid and submitted_at > now() - interval '60 seconds') then
    raise exception 'Please wait a minute before sending another report' using errcode = 'P0001', hint = 'rate_limit';
  end if;
  if (select count(*) from reports where reporter_id = uid and submitted_at > now() - interval '1 hour') >= 5 then
    raise exception 'Report limit reached (5 per hour)' using errcode = 'P0001', hint = 'rate_limit';
  end if;
  return new;
end $$;
create trigger reports_before_insert before insert on public.reports for each row execute function public.reports_before_insert();

-- Append-only: updates and deletes are refused for every role, except the logged privacy redaction below.
create or replace function public.reports_immutable() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_setting('geopulse.redaction', true) = 'on'
     and (to_jsonb(new) - 'description' - 'geom') = (to_jsonb(old) - 'description' - 'geom') then -- geom is not yet computed in BEFORE triggers
    return new;
  end if;
  raise exception 'Original reports cannot be changed or deleted' using errcode = '42501';
end $$;
create trigger reports_immutable before update or delete on public.reports for each row execute function public.reports_immutable();

-- ── 2–4. Verification, incident-status and redaction events ───────────────────────────────
create table public.report_events (
  id bigint generated always as identity primary key,
  report_id uuid not null references public.reports (id),
  kind text not null check (kind in ('verification', 'incident', 'redaction')),
  prev_status text,
  new_status text not null,
  actor_id uuid,                      -- null for the scheduled system job
  actor_role text not null check (actor_role in ('reviewer', 'admin', 'system')),
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  created_at timestamptz not null default now()
);
create index report_events_report_idx on public.report_events (report_id, id);
create trigger report_events_immutable before update or delete on public.report_events for each row execute function public.reports_immutable();

-- 3. Investigator annotations (separate from the submission)
create table public.annotations (
  id bigint generated always as identity primary key,
  report_id uuid not null references public.reports (id),
  author_id uuid not null default auth.uid(),
  note text not null check (char_length(btrim(note)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create trigger annotations_immutable before update or delete on public.annotations for each row execute function public.reports_immutable();

create or replace function public.annotations_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin new.author_id := auth.uid(); new.created_at := now(); return new; end $$;
create trigger annotations_before_insert before insert on public.annotations for each row execute function public.annotations_before_insert();

-- ── Current status: derived from the event history ────────────────────────────────────────
create or replace function public.verification_of(p_report uuid, p_expires timestamptz) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select new_status from report_events where report_id = p_report and kind = 'verification' order by id desc limit 1),
    case when now() >= p_expires then 'expired_unverified' else 'plausible' end)
$$;
create or replace function public.incident_of(p_report uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select new_status from report_events where report_id = p_report and kind = 'incident' order by id desc limit 1), 'unknown')
$$;

create view public.report_state with (security_invoker = true) as
select r.*, public.verification_of(r.id, r.expires_at) as verification, public.incident_of(r.id) as incident,
       (select max(created_at) from public.report_events e where e.report_id = r.id) as last_event_at
from public.reports r;

-- Review action: the only way to change status. Reviewer/admin only, reason required, previous status recorded server-side.
create or replace function public.review_report(p_report uuid, p_kind text, p_new text, p_reason text) returns public.report_events
language plpgsql security definer set search_path = public as $$
declare r public.reports; role text := public.app_role(); prev text; ev public.report_events;
begin
  if role is null or role not in ('reviewer', 'admin') then raise exception 'Only authorised reviewers can change report status' using errcode = '42501'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'A reason is required' using errcode = '22023'; end if;
  select * into r from public.reports where id = p_report for update; -- serialises concurrent reviews
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;
  if p_kind = 'verification' then
    if p_new not in ('verified', 'nullified') then raise exception 'Invalid verification status' using errcode = '22023'; end if;
    prev := public.verification_of(r.id, r.expires_at);
  elsif p_kind = 'incident' then
    if p_new not in ('active', 'cleared', 'unknown') then raise exception 'Invalid incident status' using errcode = '22023'; end if;
    if p_new = 'active' and public.verification_of(r.id, r.expires_at) <> 'verified' then
      raise exception 'Only verified reports can be marked active' using errcode = '22023';
    end if;
    prev := public.incident_of(r.id);
  else raise exception 'Invalid event kind' using errcode = '22023';
  end if;
  if prev = p_new then raise exception 'Status is already %', p_new using errcode = '22023'; end if;
  insert into public.report_events (report_id, kind, prev_status, new_status, actor_id, actor_role, reason)
  values (r.id, p_kind, prev, p_new, auth.uid(), role, btrim(p_reason)) returning * into ev;
  return ev;
end $$;

-- Privacy redaction: admin only, clears the free-text description and logs who and why. Location and category stay.
create or replace function public.redact_report(p_report uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() is distinct from 'admin' then raise exception 'Only administrators can redact' using errcode = '42501'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'A reason is required' using errcode = '22023'; end if;
  perform set_config('geopulse.redaction', 'on', true);
  update public.reports set description = null where id = p_report;
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;
  perform set_config('geopulse.redaction', 'off', true);
  insert into public.report_events (report_id, kind, prev_status, new_status, actor_id, actor_role, reason)
  values (p_report, 'redaction', null, 'description_redacted', auth.uid(), 'admin', btrim(p_reason));
end $$;

-- ── Scheduled lifecycle (called by pg_cron, see 0002_cron.sql) ────────────────────────────
-- Unreviewed after 24 h → expired_unverified (not disproved). Verified-active without review for 6 h → unknown.
create or replace function public.expire_reports(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer; m integer;
begin
  insert into public.report_events (report_id, kind, prev_status, new_status, actor_role, reason)
  select r.id, 'verification', 'plausible', 'expired_unverified', 'system', 'Not reviewed within 24 hours (automatic). This does not mean the report was false.'
  from public.reports r
  where r.expires_at <= p_now and not exists (select 1 from public.report_events e where e.report_id = r.id and e.kind = 'verification');
  get diagnostics n = row_count;
  insert into public.report_events (report_id, kind, prev_status, new_status, actor_role, reason)
  select x.report_id, 'incident', 'active', 'unknown', 'system', 'No review of the active incident for 6 hours (automatic).'
  from (select distinct on (report_id) report_id, new_status, created_at from public.report_events where kind = 'incident' order by report_id, id desc) x
  where x.new_status = 'active' and x.created_at <= p_now - interval '6 hours';
  get diagnostics m = row_count;
  return n + m;
end $$;

-- ── 5. Sanitised public incidents ─────────────────────────────────────────────────────────
-- No description, no reporter, coordinates rounded to ~10 m, last 48 hours only. Test reports only when asked for.
create or replace function public.public_incidents(p_include_test boolean default false)
returns table (id uuid, category text, lat double precision, lon double precision, verification text, incident text,
               submitted_at timestamptz, expires_at timestamptz, updated_at timestamptz, is_test boolean)
language sql stable security definer set search_path = public as $$
  select r.id, r.category, round(r.lat::numeric, 4)::float8, round(r.lon::numeric, 4)::float8,
         public.verification_of(r.id, r.expires_at), public.incident_of(r.id), r.submitted_at, r.expires_at,
         coalesce((select max(created_at) from public.report_events e where e.report_id = r.id and e.kind <> 'redaction'), r.submitted_at),
         r.is_test
  from public.reports r
  where r.submitted_at > now() - interval '48 hours' and (p_include_test or not r.is_test)
  order by r.submitted_at desc
  limit 500
$$;

-- Incidents near a route: PostGIS distance to the route line (metres). Returns the sanitised public fields.
create or replace function public.incidents_near_route(p_line jsonb, p_metres integer default 50, p_include_test boolean default false)
returns table (id uuid, category text, lat double precision, lon double precision, verification text, incident text, distance_m double precision, along_m double precision)
language sql stable security definer set search_path = public, extensions as $$
  with line as (select st_setsrid(st_geomfromgeojson(p_line::text), 4326) g)
  select p.id, p.category, p.lat, p.lon, p.verification, p.incident,
         st_distance(st_makepoint(p.lon, p.lat)::geography, line.g::geography),
         st_linelocatepoint(line.g, st_setsrid(st_makepoint(p.lon, p.lat), 4326)) * st_length(line.g::geography)
  from public.public_incidents(p_include_test) p, line
  where least(greatest(p_metres, 10), 200) >= st_distance(st_makepoint(p.lon, p.lat)::geography, line.g::geography)
    and st_geometrytype(line.g) = 'ST_LineString' and st_npoints(line.g) <= 5000
$$;

-- ── Row Level Security ────────────────────────────────────────────────────────────────────
alter table public.user_roles enable row level security;
alter table public.reports enable row level security;
alter table public.report_events enable row level security;
alter table public.annotations enable row level security;

create policy "own role" on public.user_roles for select to authenticated using (user_id = auth.uid());
create policy "submit own report" on public.reports for insert to authenticated with check (reporter_id = auth.uid());
create policy "read own or staff" on public.reports for select to authenticated using (reporter_id = auth.uid() or public.app_role() is not null);
create policy "events of own or staff" on public.report_events for select to authenticated
  using (public.app_role() is not null or exists (select 1 from public.reports r where r.id = report_id and r.reporter_id = auth.uid()));
create policy "staff read notes" on public.annotations for select to authenticated using (public.app_role() is not null);
create policy "staff add notes" on public.annotations for insert to authenticated with check (public.app_role() is not null and author_id = auth.uid());

-- Least privilege: no updates/deletes for client roles; status only through review_report().
revoke all on public.user_roles, public.reports, public.report_events, public.annotations from anon, authenticated;
grant select on public.user_roles to authenticated;
grant select, insert on public.reports to authenticated;
grant select on public.report_events, public.report_state to authenticated;
grant select, insert on public.annotations to authenticated;
revoke all on function public.review_report, public.redact_report, public.expire_reports from public, anon;
grant execute on function public.review_report, public.redact_report to authenticated;
grant execute on function public.public_incidents, public.incidents_near_route to anon, authenticated;

-- Realtime (Supabase only): row changes are delivered subject to the policies above.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.reports, public.report_events, public.annotations;
  end if;
end $$;
