-- Automatic 24-hour expiry and active-incident lapse, every 5 minutes (Supabase Cron = pg_cron, free).
-- Status is also derived on read, so a report past 24 h shows as expired even between runs.
create extension if not exists pg_cron;
select cron.schedule('geopulse-expire-reports', '*/5 * * * *', $$select public.expire_reports()$$);
