-- 0069 — ربط العميل بالوسيط + تصنيف الوسيط (فئة المعارف / القدرة الشرائية).
-- متطبّقة بالفعل على Supabase باسم broker_links (20261129183648) — للتوثيق فقط، لا تشغّلها تاني.
alter table public.brokers
  add column if not exists network_tier text check (network_tier is null or network_tier in ('large','medium','small')),
  add column if not exists purchasing_power text check (purchasing_power is null or purchasing_power in ('high','medium','low'));

alter table public.customers
  add column if not exists broker_id bigint references public.brokers(id) on delete set null;
create index if not exists customers_broker_id_idx on public.customers (broker_id) where broker_id is not null;
