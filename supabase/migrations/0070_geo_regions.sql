-- المناطق الإدارية الرسمية الـ13 + تقسيم أصغر اختياري، وتحويل قطاعات البيع القديمة.
alter table public.customers add column if not exists district text;
alter table public.sites add column if not exists district text;

-- نسخة احتياطية للقيم القديمة (للرجوع)
create table if not exists public.geo_backup_0070 as
  select 'customers'::text as tbl, id, region, city from public.customers
  union all select 'sites', id, region, city from public.sites
  union all select 'crm_settings', id::bigint, (data->'regions')::text, null from public.crm_settings;
alter table public.geo_backup_0070 enable row level security;
revoke all on public.geo_backup_0070 from anon, authenticated;

update public.customers set city = 'وادي الدواسر'
 where lower(btrim(city)) = 'wae'
    or (coalesce(btrim(city), '') = '' and region = 'الوسطي_-_وادي_الدواسر');
update public.customers set city = 'طبرجل' where coalesce(btrim(city), '') = '' and region = 'الشمال_-_طبرجل';
update public.customers set city = 'نجران' where coalesce(btrim(city), '') = '' and region = 'الجنوب_-_نجران';
update public.customers set region = case
    when city in ('وادي الدواسر', 'السليل') then 'منطقة الرياض'
    when city = 'طبرجل' then 'منطقة الجوف'
    when city = 'نجران' then 'منطقة نجران'
    when region = 'الوسطي_-_القصيم' then 'منطقة القصيم'
    when region like 'منطقة %' or region = 'المنطقة الشرقية' then region
  end
 where region is not null or city in ('وادي الدواسر', 'السليل', 'طبرجل', 'نجران');

update public.sites set city = 'وادي الدواسر' where coalesce(btrim(city), '') = '' and region = 'الوسطي_-_وادي_الدواسر';
update public.sites set region = 'منطقة الرياض' where region = 'الوسطي_-_وادي_الدواسر';

update public.crm_settings set data = jsonb_set(data, '{regions}', (
  select jsonb_agg(jsonb_build_object('value', n, 'label', n) order by o)
  from unnest(array['منطقة الرياض','منطقة مكة المكرمة','منطقة المدينة المنورة','منطقة القصيم','المنطقة الشرقية','منطقة عسير','منطقة تبوك','منطقة حائل','منطقة الحدود الشمالية','منطقة جازان','منطقة نجران','منطقة الباحة','منطقة الجوف']) with ordinality as t(n, o)
)) where id = 1;
