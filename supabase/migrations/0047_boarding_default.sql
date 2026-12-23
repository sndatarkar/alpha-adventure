-- The boarding point checkout selects first. The trek cost covers it, so the admin
-- action saves it at price 0 and allows at most one per trek (src/app/admin/treks/boarding.ts).
-- Additive and idempotent. Existing points stay unmarked and keep their prices.
-- Apply BEFORE deploying the code that reads is_default.
alter table public.trek_boarding_locations add column if not exists is_default boolean not null default false;
