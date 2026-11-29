drop index if exists public.customers_broker_id_idx;
alter table public.customers drop column if exists broker_id;
alter table public.brokers drop column if exists purchasing_power, drop column if exists network_tier;
