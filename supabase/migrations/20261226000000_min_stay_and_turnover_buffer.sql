-- Applied via MCP 2026-12-26. Adds per-property stay rules + server-side enforcement.
-- bookings.end_date is the LAST NIGHT of a stay (check-out = end_date + 1).
-- Rollback: drop trigger enforce_stay_rules_trigger on public.bookings;
--           drop function public.enforce_stay_rules();
--           alter table public.properties drop column min_stay_nights, drop column turnover_buffer;
-- (See enforce_stay_rules() in the database for the current function body.)
alter table public.properties
  add column if not exists min_stay_nights integer not null default 1 check (min_stay_nights between 1 and 365),
  add column if not exists turnover_buffer boolean not null default false;
