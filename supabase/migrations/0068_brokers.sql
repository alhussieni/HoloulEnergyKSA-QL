-- 0068 — قائمة الوسطاء والبروكرز (additive only; لا يمس أي جدول موجود).
-- RLS مفعّلة بدون policies: الوصول فقط عن طريق Edge Function (service_role) — نفس نموذج باقي الجداول.
create table if not exists public.brokers (
  id bigserial primary key,
  name text not null,
  phone text,
  company text,
  broker_type text not null default 'broker' check (broker_type in ('broker','intermediary')),
  city text,
  commission_pct numeric(5,2) check (commission_pct is null or (commission_pct >= 0 and commission_pct <= 100)),
  notes text,
  active boolean not null default true,
  last_contact_at timestamptz,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.brokers enable row level security;
create index if not exists brokers_name_idx on public.brokers (name);
create index if not exists brokers_phone_idx on public.brokers (phone);
