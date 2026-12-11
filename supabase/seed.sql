-- Local testing only. Not automatically included by db push.
-- Contains configurable categories, not customers, orders or payments.
insert into public.fc_categories(name,slug,sort_order) values
 ('Vegetables','vegetables',10),
 ('Fruits','fruits',20),
 ('Leafy greens','leafy-greens',30),
 ('Everyday essentials','everyday-essentials',40)
on conflict(slug) do nothing;
