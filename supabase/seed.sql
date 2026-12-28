-- ============================================================================
-- Food X demo data. 100% fake: invented names, 900000xxxx phone numbers.
-- Run AFTER migrations/0001_schema.sql, on the NEW Food-X project only.
-- Refuses to run if the database already has customers.
-- ============================================================================
do $$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  r uuid[]; d uuid[]; c uuid[]; o_id uuid; m_lunch uuid; m_dinner uuid; m_fest uuid;
  dn text[] := array['Veg meals','Sambar rice','Curd rice','Poori masala','Idli (2)','Pongal','Chapati kurma','Veg biryani','Payasam','Mixture 250g','Mango pickle 250g','Idli podi 250g'];
  dp numeric[] := array[130,60,45,80,35,80,80,95,50,150,200,175];
  dc text[] := array['lunch','lunch','lunch','dinner','dinner','dinner','dinner','lunch','sweet_savory','sweet_savory','pickle_podi','pickle_podi'];
  cn text[] := array['Asha Menon','Ravi Kumar','Meera Iyer','Karthik S','Divya R','Suresh Babu','Lakshmi N','Arjun P','Nisha T','Vikram D','Priya M','Rahul G'];
  terms text[] := array['prepaid','cod','prepaid','weekly','cod','prepaid','monthly','prepaid','cod','prepaid','weekly','cod'];
  i int; a int; b int; qa int; sub numeric; fee numeric; stat text; pay text; rid uuid;
begin
  if exists (select 1 from customers limit 1) then
    raise exception 'Aborting: this database already has customers. Seed only an empty Food-X database.';
  end if;

  insert into riders (phone, name, can_pickup) values
    ('9000000101','Demo Rider One',false),('9000000102','Demo Rider Two',false),
    ('9000000103','Demo Rider Three',true),('9000000104','Demo Rider Four',false);
  select array_agg(id order by phone) into r from riders;

  insert into pincode_fees (pincode, fee, default_rider_id) values
    ('600001',0,r[1]),('600002',20,r[2]),('600003',30,r[3]),('600004',40,r[4]);

  for i in 1..array_length(dn,1) loop
    insert into dishes (name, description, default_price, icon, category)
    values (dn[i], 'Demo dish', dp[i], '🍽️', dc[i]);
  end loop;
  select array_agg(id order by name) into d from dishes;

  insert into upi_accounts (vpa, name, active, sort_order) values ('foodx.demo@upi','Food X Demo',true,0);

  for i in 1..12 loop
    insert into customers (phone, name, default_address, default_pincode, payment_term)
    values ('90000002'||lpad(i::text,2,'0'), cn[i], i||', Demo Street, Demo Nagar',
            '60000'||(1 + i % 4), terms[i]);
  end loop;
  select array_agg(id order by phone) into c from customers;
  insert into customer_addresses (customer_id, label, address, pincode, is_default)
  select id, 'Home', default_address, default_pincode, true from customers;

  insert into menus (meal_date, meal_type, title, cutoff_time, status, slug)
    values (today,'lunch','Demo Lunch','10:30','published','demo-lunch-'||to_char(today,'YYYYMMDD'))
    returning id into m_lunch;
  insert into menus (meal_date, meal_type, title, cutoff_time, status, slug)
    values (today,'dinner','Demo Dinner','17:00','published','demo-dinner-'||to_char(today,'YYYYMMDD'))
    returning id into m_dinner;
  insert into menus (meal_date, meal_type, title, cutoff_time, status, slug)
    values (today + 7,'festival','Demo Festival Specials','12:00','draft','demo-festival-'||to_char(today+7,'YYYYMMDD'))
    returning id into m_fest;
  insert into menu_items (menu_id, dish_id, sort_order)
    select m_lunch, d[k], k from generate_series(1,array_length(d,1)) k;
  insert into menu_items (menu_id, dish_id, sort_order)
    select m_dinner, d[k], k from generate_series(1,array_length(d,1)) k;
  insert into menu_items (menu_id, dish_id, sort_order)
    select m_fest, d[k], k from generate_series(9,12) k;

  -- 12 lunch orders for today: 4 delivered, 6 queued with a rider, 2 unassigned
  for i in 1..12 loop
    a := 1 + (i % 12); b := 1 + ((i + 3) % 12);
    sub := dp[a] + dp[b];
    fee := case when i % 4 = 1 then 0 when i % 4 = 2 then 20 when i % 4 = 3 then 30 else 40 end;
    stat := case when i <= 4 then 'delivered' else 'queued' end;
    pay := case when i <= 2 then 'paid' when i <= 4 then 'received'
                when terms[i] = 'weekly' then 'weekly' when terms[i] = 'monthly' then 'monthly'
                when terms[i] = 'cod' then 'cod' else 'pending' end;
    rid := case when i <= 10 then r[1 + (i % 4)] else null end;
    insert into orders (customer_id, menu_id, meal_date, meal_type, delivery_address, pincode,
                        subtotal, delivery_fee, total, payment_status, payment_term_snapshot,
                        rider_id, delivery_status)
    values (c[i], m_lunch, today, 'lunch', i||', Demo Street, Demo Nagar', '60000'||(1 + i % 4),
            sub, fee, sub + fee, pay, terms[i], rid, stat)
    returning id into o_id;
    insert into order_items (order_id, dish_id, label, quantity, unit_price)
      values (o_id, d[a], dn[a], 1, dp[a]), (o_id, d[b], dn[b], 1, dp[b]);
    if i <= 4 then
      insert into payments (customer_id, order_id, amount, method, recorded_by)
      values (c[i], o_id, sub + fee, case when i <= 2 then 'upi' else 'cash' end, 'demo');
    end if;
  end loop;
end $$;
