-- عرض السعر المعتمد للمشروع: حدود كميات التوريد بتتحسب منه
alter table public.projects add column if not exists supply_quote_id bigint references public.quotes(id) on delete set null;
