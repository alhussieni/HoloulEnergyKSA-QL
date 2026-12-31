-- عداد المشاريع العام في البورتفوليو (رقم فقط، بدون أي بيانات عملاء)
create or replace function public.public_portfolio_stats() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('projects', count(*)) from public.projects
  where status::text <> 'cancelled'
    and (status::text in ('supplied','installed','commissioned','handed_over','completed')
         or actual_supply_date is not null or actual_install_date is not null)
$$;
revoke all on function public.public_portfolio_stats() from public;
grant execute on function public.public_portfolio_stats() to anon, authenticated;
