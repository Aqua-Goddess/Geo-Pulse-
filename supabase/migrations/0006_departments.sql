-- Departments without the "Demo:" prefix, plus fire and rescue and other road-relevant services.
-- They remain simulated: the app labels every department "Simulated" and nothing is sent to any authority.
-- The three earlier "Demo: …" names stay allowed because past events are append-only and keep their values.
alter table public.report_events drop constraint if exists report_events_department_check;
alter table public.report_events add constraint report_events_department_check check (department in (
  'Roads maintenance', 'Traffic signals and signs', 'Walking and cycling', 'Street lighting', 'Drainage and flooding',
  'Fire and rescue', 'Municipal inspection', 'Trees and public spaces',
  'Demo: Roads maintenance', 'Demo: Traffic signals', 'Demo: Walking and cycling'
));
