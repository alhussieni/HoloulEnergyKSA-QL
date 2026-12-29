-- «مصدر العميل = شريك/وسيط» والاسم «غير معروف»: بنحفظ الاختيار عشان ما يتسألش تاني.
alter table public.customers add column if not exists broker_unknown boolean not null default false;
