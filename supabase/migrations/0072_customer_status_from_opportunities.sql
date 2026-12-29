-- حالة العميل اللي عنده صفقات بتتحدد تلقائي من مراحلها (الملف مفيهوش خانة حالة للعميل ده):
--   أي صفقة منفذة = won · عرض مرسل/تفاوض/موافقة نهائية = negotiating · مراحل ما قبل العرض = contacted (أو new)
--   متابعة لاحقًا = on_hold · كلها مفقودة = lost · من غير صفقات = الحالة المسجلة زي ما هي.
create or replace function public.customer_status_from_opps(p_customer bigint, p_current text)
returns text language sql stable security definer set search_path to 'public' as $$
  select case
    when count(*) = 0 then p_current
    when bool_or(stage = 'won') then 'won'
    when bool_or(stage in ('quotation_sent', 'negotiation', 'final_approval')) then 'negotiating'
    when bool_or(stage is distinct from 'lost' and stage is distinct from 'follow_up_later') then
      case when p_current in ('new', 'contacted') then p_current else 'contacted' end
    when bool_or(stage = 'follow_up_later') then 'on_hold'
    else 'lost'
  end
  from public.opportunities where customer_id = p_customer
$$;
revoke all on function public.customer_status_from_opps(bigint, text) from public, anon, authenticated;

-- أي تعديل على الصفقات (إضافة/مرحلة/نقل/حذف) يحدّث حالة العميل
create or replace function public.trg_opportunities_sync_customer_status()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_ids bigint[];
begin
  if tg_op = 'INSERT' then v_ids := array[new.customer_id];
  elsif tg_op = 'DELETE' then v_ids := array[old.customer_id];
  else v_ids := array[old.customer_id, new.customer_id];
  end if;
  update public.customers c
     set status = public.customer_status_from_opps(c.id, c.status), updated_at = now()
   where c.id = any(v_ids) and c.status is distinct from public.customer_status_from_opps(c.id, c.status);
  return null;
end $$;
drop trigger if exists trg_sync_customer_status on public.opportunities;
create trigger trg_sync_customer_status
  after insert or delete or update of stage, customer_id on public.opportunities
  for each row execute function public.trg_opportunities_sync_customer_status();

-- ومفيش كتابة مباشرة (زي دمج العملاء) ترجّع حالة مخالفة للصفقات
create or replace function public.trg_customers_enforce_status()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  new.status := public.customer_status_from_opps(new.id, new.status);
  return new;
end $$;
drop trigger if exists trg_enforce_status on public.customers;
create trigger trg_enforce_status
  before update of status on public.customers
  for each row execute function public.trg_customers_enforce_status();

-- تظبيط الحالات الحالية (القيم القديمة محفوظة في change_journal)
update public.customers c
   set status = public.customer_status_from_opps(c.id, c.status), updated_at = now()
 where c.status is distinct from public.customer_status_from_opps(c.id, c.status);
