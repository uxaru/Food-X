-- ============================================================================
-- Food X schema (empty tables only). Safe-guard: refuses to run on a database
-- that already holds orders, so it cannot touch a live project by mistake.
-- ============================================================================
do $$
declare n bigint := 0;
begin
  if to_regclass('public.orders') is not null then
    execute 'select count(*) from public.orders' into n;
  end if;
  if n > 0 then
    raise exception 'Aborting: this database already has orders. Run this only on the NEW empty Food-X project.';
  end if;
end $$;

-- ===== 0001_init.sql =====
-- Food X schema — Phase 1 MVP
-- Paste into Supabase SQL editor, or run via `supabase db push`.

create extension if not exists "pgcrypto";

-- ── Core entities ────────────────────────────────────────────────────────────

create table if not exists riders (
  id uuid primary key default gen_random_uuid(),
  phone text unique not null,
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  phone text unique not null,
  name text,
  default_address text,
  default_pincode text,
  payment_term text not null default 'prepaid' check (payment_term in ('cod','weekly','prepaid')),
  delivery_fee_override numeric(6,2),
  preferred_rider_id uuid references riders(id) on delete set null,
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists customers_pincode_idx on customers(default_pincode);

create table if not exists rider_day (
  rider_id uuid not null references riders(id) on delete cascade,
  date date not null,
  primary key (rider_id, date)
);

create table if not exists dishes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  default_price numeric(6,2) not null,
  icon text,
  category text not null default 'other' check (category in ('sambar','rasam','curry','kootu','rice','bread','sweet','other')),
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists pincode_fees (
  pincode text primary key,
  fee numeric(6,2) not null,
  default_rider_id uuid references riders(id) on delete set null
);

-- ── Menus & items ────────────────────────────────────────────────────────────

create table if not exists menus (
  id uuid primary key default gen_random_uuid(),
  meal_date date not null,
  meal_type text not null check (meal_type in ('lunch','dinner','festival')),
  title text not null,
  cutoff_time time not null,
  status text not null default 'draft' check (status in ('draft','published')),
  slug text unique not null,
  created_at timestamptz not null default now(),
  unique (meal_date, meal_type)
);
create index if not exists menus_date_status_idx on menus(meal_date, status);

create table if not exists menu_items (
  id uuid primary key default gen_random_uuid(),
  menu_id uuid not null references menus(id) on delete cascade,
  dish_id uuid not null references dishes(id) on delete restrict,
  price_override numeric(6,2),
  sort_order int not null default 0,
  unique (menu_id, dish_id)
);

create table if not exists menu_combos (
  id uuid primary key default gen_random_uuid(),
  menu_id uuid not null references menus(id) on delete cascade,
  label text not null,
  price numeric(6,2) not null,
  includes jsonb not null default '[]'::jsonb,
  sort_order int not null default 0
);

-- ── Orders & payments ────────────────────────────────────────────────────────

create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete restrict,
  menu_id uuid not null references menus(id) on delete restrict,
  meal_date date not null,
  meal_type text not null,
  delivery_address text not null,
  pincode text,
  subtotal numeric(8,2) not null,
  delivery_fee numeric(6,2) not null default 0,
  total numeric(8,2) not null,
  payment_status text not null default 'pending' check (payment_status in ('pending','paid','cod','weekly')),
  payment_term_snapshot text not null check (payment_term_snapshot in ('cod','weekly','prepaid')),
  rider_id uuid references riders(id) on delete set null,
  rider_override boolean not null default false,
  delivery_status text not null default 'queued' check (delivery_status in ('queued','out','delivered','canceled')),
  upi_utr text,
  source text not null default 'customer' check (source in ('customer','admin')),
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists orders_meal_idx on orders(meal_date, meal_type);
create index if not exists orders_customer_idx on orders(customer_id, created_at desc);
create index if not exists orders_rider_idx on orders(rider_id, meal_date);

create table if not exists order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  dish_id uuid references dishes(id) on delete restrict,
  combo_id uuid references menu_combos(id) on delete restrict,
  label text not null,
  quantity int not null check (quantity > 0),
  unit_price numeric(6,2) not null,
  check ((dish_id is not null) or (combo_id is not null))
);
create index if not exists order_items_order_idx on order_items(order_id);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete restrict,
  order_id uuid references orders(id) on delete set null,
  amount numeric(8,2) not null,
  method text not null check (method in ('upi','cash')),
  upi_utr text,
  recorded_by text not null,
  recorded_at timestamptz not null default now(),
  reconciled boolean not null default false
);
create index if not exists payments_customer_idx on payments(customer_id, recorded_at desc);

create table if not exists unknown_pincode_attempts (
  id uuid primary key default gen_random_uuid(),
  pincode text not null,
  customer_id uuid references customers(id) on delete set null,
  attempted_at timestamptz not null default now()
);

-- ── Row-Level Security ───────────────────────────────────────────────────────
-- Server code uses the service-role key and bypasses RLS. RLS below exists as a
-- defense-in-depth layer if/when we expose the anon key via Supabase Realtime.

alter table customers enable row level security;
alter table orders enable row level security;
alter table order_items enable row level security;
alter table payments enable row level security;
alter table menus enable row level security;
alter table menu_items enable row level security;
alter table menu_combos enable row level security;
alter table dishes enable row level security;
alter table riders enable row level security;
alter table rider_day enable row level security;
alter table pincode_fees enable row level security;
alter table unknown_pincode_attempts enable row level security;

-- Public (anon) may read published menus + their items/combos + dishes for realtime UI.
drop policy if exists "public read published menus" on menus;
create policy "public read published menus" on menus for select using (status = 'published');

drop policy if exists "public read menu_items" on menu_items;
create policy "public read menu_items" on menu_items for select using (true);

drop policy if exists "public read menu_combos" on menu_combos;
create policy "public read menu_combos" on menu_combos for select using (true);

drop policy if exists "public read dishes" on dishes;
create policy "public read dishes" on dishes for select using (archived = false);

-- ===== 0002_seed.sql: skipped (data wipe/reseed/backfill, not schema) =====

-- ===== 0003_menu_fix.sql =====
-- 0003 · Food X
-- Allow multiple menus for the same (meal_date, meal_type).
-- Reason: campaigns (festival specials, custom lunches) may run in parallel, and
-- saving drafts should not conflict with a published menu for the same day.
-- Uniqueness is still enforced by menus.slug.

alter table menus drop constraint if exists menus_meal_date_meal_type_key;

-- ===== 0004_chef_special.sql =====
-- 0004 · Food X
-- Chef Special flag on menu_items so admin can highlight specific dishes per menu.
-- Per-menu-item (not per-dish) since the same dish may be specially prepared on
-- particular days only.

alter table menu_items add column if not exists is_chef_special boolean not null default false;

-- ===== 0005_customer_addresses.sql =====
-- 0005 · Food X
-- Multi-address book per customer (Home / Work / Other / custom labels).
-- Optional lat/lng captured when customer uses "Use current location".

create table if not exists customer_addresses (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete cascade,
  label text not null,
  address text not null,
  pincode text not null,
  landmark text,
  lat numeric(9,6),
  lng numeric(9,6),
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists customer_addresses_customer_idx on customer_addresses(customer_id);

-- Only one default per customer (partial unique index)
create unique index if not exists customer_addresses_one_default_idx
  on customer_addresses(customer_id) where is_default;

-- Backfill: each existing customer with a default_address gets a "Home" row.
insert into customer_addresses (customer_id, label, address, pincode, is_default)
select c.id, 'Home', c.default_address, c.default_pincode, true
from customers c
where c.default_address is not null
  and c.default_pincode is not null
  and not exists (
    select 1 from customer_addresses a where a.customer_id = c.id
  );

-- Defense-in-depth RLS (matches existing convention; service-role key bypasses)
alter table customer_addresses enable row level security;

-- ===== 0006_cancel_reason.sql =====
-- 0006 · Food X
-- Cancel reason + canceled timestamp on orders.
-- Cancellations from the admin panel now carry a reason (customer/stockout/
-- address/other) and are time-stamped so we can audit and reconcile later.

alter table orders add column if not exists cancel_reason text
  check (cancel_reason in ('customer','stockout','address','other'));
alter table orders add column if not exists canceled_at timestamptz;

-- ===== 0006_delivery_payment_mode.sql =====
-- 0006 · Food X
-- Delivery partners must record HOW a stop was settled at the doorstep before
-- marking it delivered. This captures that declared mode on the order.
--
--   cash        -> cash collected in hand (records a cash payment)
--   gpay_paid   -> paid now via GPay/UPI  (records a upi payment)
--   gpay_later  -> customer will GPay later (stays outstanding)
--   weekly      -> add to weekly billing   (stays outstanding)
--   monthly     -> add to monthly billing  (stays outstanding)

alter table orders
  add column if not exists delivery_payment_mode text
    check (delivery_payment_mode in ('cash','gpay_paid','gpay_later','weekly','monthly'));

-- ===== 0007_monthly_billing.sql =====
-- 0007 · Food X
-- Add a "monthly" payment tier alongside the existing prepaid / cod / weekly.
-- Trusted regulars can be marked as monthly billing (settle at month-end).
-- Weekly + monthly customers can also override the payment method per order
-- at checkout, so the orders.payment_status enum needs the same addition.

alter table customers drop constraint if exists customers_payment_term_check;
alter table customers add constraint customers_payment_term_check
  check (payment_term in ('cod','weekly','prepaid','monthly'));

alter table orders drop constraint if exists orders_payment_status_check;
alter table orders add constraint orders_payment_status_check
  check (payment_status in ('pending','paid','cod','weekly','monthly'));

alter table orders drop constraint if exists orders_payment_term_snapshot_check;
alter table orders add constraint orders_payment_term_snapshot_check
  check (payment_term_snapshot in ('cod','weekly','prepaid','monthly'));

-- ===== 0008_menu_cutoff_override.sql =====
-- 0008 · Food X
-- Manual close/reopen override on menus. Admin can stop accepting orders
-- early ("closed") or accept past the natural cutoff ("open"). Default
-- "auto" preserves existing time-based cutoff behavior.

alter table menus
  add column if not exists cutoff_override text
    not null default 'auto'
    check (cutoff_override in ('auto', 'closed', 'open'));

-- ===== 0009_delivery_method_and_rider_capture.sql =====
-- 0009 · Food X
-- Two-option delivery (Pickup / Home delivery), with home further split
-- internally into in-house rider vs. partner-passthrough (Porter etc.)
-- for far-zone orders. Plus richer rider mark-delivered capture so we
-- can distinguish "paid in full" from "collected partial" from
-- "promised — pay later".
--
-- Menus also get a pickup window (set by admin at compose time) so
-- customers know when to come collect.

alter table orders
  add column if not exists delivery_method text
    not null default 'home_inhouse'
    check (delivery_method in ('pickup', 'home_inhouse', 'home_partner')),
  add column if not exists collected_amount numeric(8,2),
  add column if not exists promised_amount numeric(8,2),
  add column if not exists promise_date date,
  add column if not exists delivery_note text;

alter table menus
  add column if not exists pickup_ready_at time,
  add column if not exists pickup_until time;

-- ===== 0010_upi_vpa_rotation.sql =====
-- 0010 · Food X
-- UPI VPA rotation. Each new UPI-bound order is assigned one of the
-- configured VPAs (UPI_VPA_1/2/3) at creation time so payments distribute
-- across IDs and never breach the per-VPA ₹50,000 daily receive cap.
--
-- The picker (lib/upiVpa.ts pickUpiVpa) reads today's billed total per VPA
-- and chooses the least-loaded one that fits. Storing the chosen VPA on the
-- order row also makes the customer's deep link stable across reopens.

alter table orders
  add column if not exists vpa text;

-- Speeds up the per-VPA today's-total query (lib/upiVpa.ts getTodayVpaTotals).
-- Partial index keeps it tiny: we only ever sum rows that consume quota.
create index if not exists idx_orders_vpa_today
  on orders (vpa, created_at)
  where payment_status in ('pending', 'paid');

-- ===== 0011_upi_account_settings.sql =====
-- 0011 · Food X
-- Move UPI VPA rotation config from env to DB so admin can edit at runtime
-- without redeploys.
--
-- upi_accounts  - one row per receiving VPA, plus an active toggle and a
--                 sort_order so admin can pick an explicit fallback order.
-- app_settings  - generic key-value store. First key is `upi_vpa_daily_limit`
--                 (rupees, single shared cap across VPAs).

create table if not exists upi_accounts (
  id uuid primary key default gen_random_uuid(),
  vpa text not null unique,
  name text,
  active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_upi_accounts_active_sort
  on upi_accounts (active, sort_order);

create table if not exists app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

-- Default daily cap. NPCI / receiving-bank cap on a single UPI VPA is
-- typically ₹50,000/day for personal IDs. Admin can raise / lower from the UI.
insert into app_settings (key, value)
values ('upi_vpa_daily_limit', '50000')
on conflict (key) do nothing;

-- ===== 0012_payment_status_workflow.sql =====
-- 0012 · Food X
-- Expand payment_status enum to track post-paid cash workflow:
--   "received" = rider has marked cash collected from the customer
--                (sitting with the rider, not yet handed to admin)
--   "handover" = admin has reconciled cash handover from the rider
-- These let admin pick the precise stage in the per-order Payment dropdown
-- on /admin/orders?menu=… Existing 'cod' / 'weekly' / 'monthly' values keep
-- their meaning (= still pending payment, with the customer's billing term
-- captured separately on payment_term_snapshot).

alter table orders drop constraint if exists orders_payment_status_check;
alter table orders add constraint orders_payment_status_check
  check (payment_status in (
    'pending', 'paid', 'cod', 'weekly', 'monthly', 'received', 'handover'
  ));

-- ===== 0013_dish_catalog_reseed.sql =====
-- Schema part only: the dishes.category check. The catalogue inserts are Food X data and are skipped.
alter table dishes drop constraint if exists dishes_category_check;
alter table dishes add constraint dishes_category_check
  check (category in ('dinner','lunch','pickle_podi','sweet_savory','other'));

-- ===== 0014_riders_reseed.sql: skipped (data wipe/reseed/backfill, not schema) =====

-- ===== 0015_dedupe_archived_dishes.sql: skipped (data wipe/reseed/backfill, not schema) =====

-- ===== 0016_reset_orders_and_customers.sql: skipped (data wipe/reseed/backfill, not schema) =====

-- ===== 0017_reset_menus.sql: skipped (data wipe/reseed/backfill, not schema) =====

-- ===== 0018_menu_item_stock.sql =====
-- Per-item stock cap for a campaign.
--
-- stock_quantity is the TOTAL number of units orderable for that dish across
-- the whole campaign (menu). NULL = unlimited (the default / current
-- behaviour). When set, createOrder enforces it and the menu UI shows
-- "N left" / "Sold out". Remaining = stock_quantity − sum of non-cancelled
-- order_items.quantity for that dish in that menu.
--
-- Additive + nullable, so existing rows default to NULL (unlimited) and
-- nothing breaks. Safe to run on a live DB.
alter table menu_items
  add column if not exists stock_quantity int
  check (stock_quantity is null or stock_quantity >= 0);

-- ===== 0019_clear_orders_and_campaigns.sql: skipped (data wipe/reseed/backfill, not schema) =====

-- ===== 0020_order_no.sql =====
-- 0020 · Food X
-- Human-readable order numbers: DL<YY><seq> e.g. FX26001
--   DL  = Food X
--   YY  = 2-digit year in Asia/Kolkata (26 = 2026)
--   seq = per-year running number, min 3 digits, zero-padded (001, 002, …)
--
-- The UUID `id` stays the primary key (links/routes/FKs). `order_no` is just
-- the human-facing label. A BEFORE INSERT trigger assigns it atomically via a
-- per-year counter table, so concurrent inserts never collide or skip.

alter table orders add column if not exists order_no text unique;

create table if not exists order_seq (
  year     int primary key,
  last_no  int not null default 0
);

create or replace function set_order_no() returns trigger
language plpgsql as $$
declare
  yy int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  n  int;
begin
  if new.order_no is null then
    insert into order_seq (year, last_no) values (yy, 1)
      on conflict (year) do update set last_no = order_seq.last_no + 1
      returning last_no into n;
    new.order_no := 'FX' || to_char(yy % 100, 'FM00') || to_char(n, 'FM000');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_set_order_no on orders;
create trigger trg_set_order_no
  before insert on orders
  for each row execute function set_order_no();

-- ===== 0021_add_rider_lakshmi.sql: skipped (data wipe/reseed/backfill, not schema) =====

-- ===== 0022_rider_day_per_menu.sql =====
-- Rider availability becomes per-menu, not per-day.
--
-- Bug: rider_day was keyed (rider_id, date), so a rider marked available for the
-- dinner menu shared the same row the lunch board read — availability and
-- auto-assign bled across every menu on the same date. Each campaign tab is one
-- menu_id, so availability must be scoped to the menu.

alter table rider_day add column if not exists menu_id uuid references menus(id) on delete cascade;

-- Drop the date-only primary key first so we can fan a single date row out into
-- one row per menu on that date without colliding on (rider_id, date).
alter table rider_day drop constraint if exists rider_day_pkey;

-- Backfill: prior date-based availability applied to every menu that day.
insert into rider_day (rider_id, date, menu_id)
select rd.rider_id, rd.date, m.id
from rider_day rd
join menus m on m.meal_date = rd.date
where rd.menu_id is null
on conflict do nothing;

-- Drop the original date-only rows (now superseded, or undeletable because no
-- menu existed for that date — nothing to be available for).
delete from rider_day where menu_id is null;

alter table rider_day alter column menu_id set not null;
alter table rider_day add primary key (rider_id, menu_id);

-- Date-scoped reads (roster / dashboard / rider self-page "available today")
-- still filter by date.
create index if not exists rider_day_date_idx on rider_day(date);

-- ===== 0023_order_no_selfheal.sql =====
-- 0023 · Food X
-- Fix: every order insert was failing with
--   23505 duplicate key value violates unique constraint "orders_order_no_key"
-- The 0020 trigger assigns order_no from the order_seq counter. When that
-- counter drifts BEHIND the numbers already present in orders (e.g. after an
-- import / restore / reseed that kept order_no but didn't bump order_seq), the
-- trigger regenerates a number that already exists and the insert is rejected.
--
-- Make the generator self-healing: seed the next value from the highest
-- order_no actually present for the year, so it can never hand out a number
-- that's already taken — even if the counter is stale. The order_seq upsert
-- still serializes concurrent inserts (row lock), so numbers stay unique and
-- gap-free under concurrency.

create or replace function set_order_no() returns trigger
language plpgsql as $$
declare
  yy     int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  prefix text := 'FX' || to_char(yy % 100, 'FM00');  -- e.g. DL26
  maxn   int;
  n      int;
begin
  if new.order_no is null then
    -- Highest sequence already used for this year. 'FX' + 2-digit year = 4
    -- chars, so the numeric tail starts at position 5. NULLs (pre-0020 rows)
    -- and other years are excluded by the prefix filter.
    select coalesce(max(substr(order_no, 5)::int), 0) into maxn
      from orders
      where order_no like prefix || '%';

    insert into order_seq (year, last_no) values (yy, maxn + 1)
      on conflict (year) do update
        set last_no = greatest(order_seq.last_no, maxn) + 1
      returning last_no into n;

    new.order_no := prefix || to_char(n, 'FM000');
  end if;
  return new;
end;
$$;

-- Trigger from 0020 already points at this function; nothing else to change.
-- Re-create defensively in case 0020 was never applied on this database.
drop trigger if exists trg_set_order_no on orders;
create trigger trg_set_order_no
  before insert on orders
  for each row execute function set_order_no();

-- ===== 0024_order_no_overflow.sql =====
-- 0024 · Food X — order_no generation fix
--
-- Symptom: every order past the 1000th failed with 23505 duplicate key on
-- orders_order_no_key, value FX26100 — every single time.
--
-- ROOT CAUSE (the bug behind the whole saga): the numeric suffix was formatted
-- with a FIXED 3-char width — first to_char(n,'FM000'), then lpad(n::text, 3).
-- PostgreSQL's lpad/to_char TRUNCATE (or '###'-overflow) when the value is
-- longer than the width. Once the yearly count reached 4 digits, every number
-- was chopped to its first 3 chars: 1001 -> '100', 1005 -> '100', ... -> always
-- FX26100 -> collision. The counting was always correct; the *formatting* cut
-- it to 3 digits, which is why changing the counting method never helped.
--
-- Fix: pad to a MINIMUM of 3 digits but NEVER truncate a longer number —
--   lpad(n::text, greatest(3, length(n::text)), '0')
--   1 -> FX26001 · 100 -> FX26100 · 999 -> FX26999 · 1000 -> FX261000 · 1001 -> FX261001
--
-- Design: derive the next number directly from the orders table as max(existing)+1.
--   - No counter to drift or reset — correctness comes from the live data, so it
--     auto-adapts (a new year with no rows naturally restarts at 1).
--   - regexp_replace strips any junk/hidden chars from the tail, so a malformed
--     row can never make the max read low.
--   - One aggregate over the year's rows: fast, no loop, no timeout.
--   - A txn-scoped advisory lock serializes concurrent inserts so two orders
--     can't read the same max and collide.

create or replace function set_order_no() returns trigger
language plpgsql as $fn$
declare
  yy     int  := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  prefix text := 'FX' || to_char(yy % 100, 'FM00');
  n      int;
begin
  if new.order_no is null then
    -- Serialize order_no assignment for this year (cheap, released at commit).
    perform pg_advisory_xact_lock(hashtext('order_no:' || yy));

    -- Next number = highest real number for the year + 1. regexp_replace makes
    -- the max robust to any non-digit junk in the tail.
    select coalesce(max(nullif(regexp_replace(substr(order_no, 5), '[^0-9]', '', 'g'), '')::int), 0) + 1
      into n
      from orders
      where order_no like prefix || '%';

    -- Min 3 digits, but NEVER truncate a longer number (the lpad-3 bug above).
    new.order_no := prefix || lpad(n::text, greatest(3, length(n::text)), '0');
  end if;
  return new;
end;
$fn$;

drop trigger if exists trg_set_order_no on orders;
create trigger trg_set_order_no
  before insert on orders
  for each row execute function set_order_no();

-- order_seq is no longer authoritative for order_no; left in place harmlessly.

-- ===== 0025_one_order_per_campaign.sql =====
-- 0025 · Food X
-- One order per customer per published campaign.
--
-- Without a payment gateway, customers re-tap "place order" when unsure it
-- registered and end up with 4–5 duplicate orders for the same menu. The app
-- now edits a customer's existing order instead of inserting a new one; this
-- index is the hard backstop so concurrent double-taps can't slip a duplicate
-- past the app check. Cancelled orders are excluded — a customer who cancels
-- can order again.

-- Resolve any pre-existing duplicates first, or the unique index can't build.
-- Keep the NEWEST live order per (customer, menu); cancel the older ones.
with ranked as (
  select id,
         row_number() over (
           partition by customer_id, menu_id
           order by created_at desc
         ) as rn
  from orders
  where delivery_status <> 'canceled'
)
update orders o
set delivery_status = 'canceled',
    cancel_reason   = 'other',
    canceled_at     = now()
from ranked
where o.id = ranked.id
  and ranked.rn > 1;

create unique index if not exists orders_one_per_customer_menu
  on orders (customer_id, menu_id)
  where delivery_status <> 'canceled';

-- ===== 0026_menu_item_sold_out.sql =====
-- 0026 · Food X
-- Manual per-item sold-out flag, toggled by admins during live service.
-- Independent of stock_quantity (a hard cap) and cutoff_override (campaign-wide):
--   true = customers can't order this one dish even though the campaign is open.
-- Additive + NOT NULL DEFAULT false, so existing rows stay orderable as before.
-- Safe to run on a live DB.

alter table menu_items
  add column if not exists sold_out boolean not null default false;

-- ===== 0027_cash_handovers.sql =====
-- Cash handovers: the admin receiving money from a rider.
--
-- Until now "handover" was only a boolean — payments.reconciled flipped true and
-- orders moved to payment_status='handover'. That records THAT money came back
-- but not how much, when, from which day's round, or why a rider handed over
-- less than they were holding. The delivery manager's Payment tab needs all of
-- that: a rider can settle in several instalments, and a short handover has to
-- carry a reason that stays readable afterwards.
--
-- One row per receipt. A rider may have many rows per day.
create table if not exists cash_handovers (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null references riders(id) on delete restrict,
  -- The round the cash belongs to, NOT the day it was handed over. Yesterday's
  -- shortfall received this morning still settles yesterday.
  meal_date date not null,
  amount numeric(8,2) not null check (amount > 0),
  -- Required by the API whenever the handover is short of what the rider holds;
  -- null means "full amount". Kept free-text so ops can change the chip list
  -- without a migration.
  reason text,
  note text,
  -- Who took the money (admin phone/identifier), for the audit trail.
  received_by text not null,
  received_at timestamptz not null default now()
);

create index if not exists cash_handovers_rider_date_idx
  on cash_handovers(rider_id, meal_date);
create index if not exists cash_handovers_date_idx
  on cash_handovers(meal_date, received_at desc);

-- Server code uses the service-role key and bypasses RLS; this matches the
-- defense-in-depth posture of every other table in 0001_init.
alter table cash_handovers enable row level security;

-- ===== 0028_order_printed_at.sql =====
-- When did this order's bill last come off the printer?
--
-- The kitchen prints on a thermal roll. When the roll runs out mid-run the
-- printer keeps acknowledging bytes, so the run "succeeds" while the last N
-- bills never physically printed. Without a per-order record there is no way to
-- tell which ones are missing, and staff re-print the whole batch (wasting a
-- roll) or miss bills entirely.
--
-- Null = never printed. Set as each bill is sent; cleared for the tail when
-- staff report where the paper ran out.
alter table orders add column if not exists printed_at timestamptz;

-- Partial index: the only query that matters is "what still needs printing for
-- this menu date", so index the unprinted rows rather than the whole table.
create index if not exists orders_unprinted_idx
  on orders(meal_date)
  where printed_at is null;

-- ===== 0029_menu_item_sold_out_at.sql =====
-- When was this dish stopped?
--
-- The Today dashboard shows "Stopped 06:40 AM · 22 orders already placed" against
-- each stopped dish. Without a timestamp the admin can't tell a dish pulled an
-- hour ago from one pulled a minute ago, which is the difference between "the
-- kitchen already knows" and "I need to tell them".
--
-- Null while available; stamped when sold_out flips true, cleared when it flips
-- back so a restored dish never carries a stale time.
alter table menu_items add column if not exists sold_out_at timestamptz;

-- ===== 0030_admin_query_indexes.sql =====
-- Indexes for the admin panel's hot read paths.
--
-- Measured against production (7,991 orders / 14,759 order_items / 3,831
-- payments): every admin screen that reconciles money joins or filters on
-- columns that had no index, so Postgres fell back to sequential scans.
--
-- `payments` is the worst offender. 0001_init indexes it only on
-- (customer_id, recorded_at), yet almost every read is BY ORDER — settlement,
-- the collections list, campaign roll-ups, the delivery handover card. Some of
-- those code paths were written to page the whole table and match in JS
-- precisely because the per-order lookup felt slow.
--
-- All are `if not exists`, so this is safe to re-run.

-- Order → its payments. The single most common join in the admin panel.
create index if not exists payments_order_idx on payments(order_id);

-- Campaign roll-ups and the orders drill-down filter by menu, usually together
-- with the service date. Composite so both the menu-only and menu+date shapes
-- can use it.
create index if not exists orders_menu_date_idx on orders(menu_id, meal_date);

-- Partial indexes: the money screens only ever ask for orders that are NOT yet
-- settled, and the dispatch board only for those not yet delivered. Indexing
-- just those rows keeps the index small and skips the bulk of the table, which
-- is historical and closed.
create index if not exists orders_payment_status_open_idx
  on orders(payment_status, meal_date)
  where payment_status <> 'paid';

create index if not exists orders_delivery_status_open_idx
  on orders(delivery_status, meal_date)
  where delivery_status <> 'delivered';

-- ===== 0031_campaign_summaries_rpc.sql =====
-- Campaign roll-ups computed in the database instead of in JavaScript.
--
-- WHY
-- The admin roster (/admin/orders) and dispatch board (/admin/delivery) called
-- listCampaigns({days:60}), which paged EVERY order of the last 60 days with
-- order_items and payments embedded, then summed them in Node. Measured in
-- production: 8,106 rows / 16.2s for the roster, 14,923 rows / 22.8s for
-- delivery.
--
-- Worse, the sweep was quadratic. Server time per 1,000-row page, same query,
-- deepening offset:  589 → 784 → 1057 → 1352 → 1664 → 1990 → 2315 → 2639 ms.
-- `OFFSET n` makes Postgres materialise and discard n rows first, so the cost
-- grows with depth. Running the pages concurrently would NOT have helped — the
-- total work is quadratic however it is issued. The only real fix is to stop
-- shipping the rows: this returns one row per campaign (~30) instead of 8,106.
--
-- FIDELITY
-- This is a literal translation of aggregateCampaigns() in lib/db/campaigns.ts.
-- Two details are easy to get wrong and are load-bearing for the money figures:
--
--   1. `gross` includes CANCELLED orders. The JS adds `total` before it checks
--      delivery_status, so excluding them here would silently drop revenue.
--   2. Outstanding is max(0, total - cash_paid) PER ORDER, then summed. Summing
--      totals and subtracting summed cash gives a different (wrong) number
--      whenever any single order is overpaid.
--
-- Verified against the JS implementation over a closed date window before this
-- shipped; see the parity check in lib/db/campaigns.parity.test.ts.

create or replace function campaign_summaries(
  from_date date,
  thru_date date default null
)
returns table (
  menu_id uuid,
  slug text,
  title text,
  meal_type text,
  meal_date date,
  cutoff_time time,
  cutoff_override text,
  status text,
  order_count bigint,
  delivered_count bigint,
  out_count bigint,
  queued_count bigint,
  canceled_count bigint,
  assigned_count bigint,
  gross numeric,
  paid_amount numeric,
  pending_upi_amount numeric,
  cod_amount numeric,
  weekly_amount numeric,
  monthly_amount numeric,
  cod_outstanding numeric,
  weekly_outstanding numeric,
  monthly_outstanding numeric,
  promised_amount numeric,
  cash_with_rider numeric,
  total_portions bigint,
  cash_collected numeric,
  cash_to_handover numeric,
  is_settled boolean
)
language sql
stable
as $$
  with scoped_menus as (
    select m.*
    from menus m
    where m.meal_date >= from_date
      and (thru_date is null or m.meal_date <= thru_date)
  ),
  -- Mirror the JS scope exactly: orders were fetched by meal_date window and
  -- then matched to the menu map, so BOTH conditions apply.
  scoped_orders as (
    select o.*
    from orders o
    join scoped_menus m on m.id = o.menu_id
    where o.meal_date >= from_date
      and (thru_date is null or o.meal_date <= thru_date)
  ),
  cash as (
    select p.order_id,
           coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash_paid,
           coalesce(sum(p.amount) filter (where p.method = 'cash' and not p.reconciled), 0) as cash_unreconciled
    from payments p
    join scoped_orders o on o.id = p.order_id
    group by p.order_id
  ),
  portions as (
    select oi.order_id, sum(oi.quantity) as qty
    from order_items oi
    join scoped_orders o on o.id = oi.order_id
    group by oi.order_id
  ),
  -- Per-order derived values, so the max(0, …) clamps happen row-by-row.
  per_order as (
    select
      o.menu_id,
      o.total,
      o.delivery_status,
      o.payment_status,
      o.payment_term_snapshot,
      o.rider_id,
      o.promised_amount,
      o.collected_amount,
      coalesce(c.cash_paid, 0) as cash_paid,
      coalesce(c.cash_unreconciled, 0) as cash_unreconciled,
      coalesce(p.qty, 0) as qty,
      case when o.delivery_status <> 'canceled'
           then greatest(0, o.total - coalesce(c.cash_paid, 0)) else 0 end as owed
    from scoped_orders o
    left join cash c on c.order_id = o.id
    left join portions p on p.order_id = o.id
  ),
  agg as (
    select
      po.menu_id,
      count(*)                                                            as order_count,
      count(*) filter (where po.delivery_status = 'delivered')            as delivered_count,
      count(*) filter (where po.delivery_status = 'out')                  as out_count,
      count(*) filter (where po.delivery_status = 'queued')               as queued_count,
      count(*) filter (where po.delivery_status = 'canceled')             as canceled_count,
      count(*) filter (where po.rider_id is not null)                     as assigned_count,
      -- Cancelled orders included, matching the JS. See FIDELITY note 1.
      sum(po.total)                                                       as gross,
      coalesce(sum(po.total) filter (
        where po.payment_status in ('paid', 'received', 'handover')), 0)  as paid_amount,
      coalesce(sum(po.total) filter (where po.payment_status = 'pending'), 0) as pending_upi_amount,
      coalesce(sum(po.total) filter (where po.payment_status = 'cod'), 0)     as cod_amount,
      coalesce(sum(po.total) filter (where po.payment_status = 'weekly'), 0)  as weekly_amount,
      coalesce(sum(po.total) filter (where po.payment_status = 'monthly'), 0) as monthly_amount,
      coalesce(sum(po.owed) filter (where po.payment_term_snapshot = 'cod'), 0)     as cod_outstanding,
      coalesce(sum(po.owed) filter (where po.payment_term_snapshot = 'weekly'), 0)  as weekly_outstanding,
      coalesce(sum(po.owed) filter (where po.payment_term_snapshot = 'monthly'), 0) as monthly_outstanding,
      coalesce(sum(po.promised_amount) filter (
        where po.delivery_status <> 'canceled'), 0)                       as promised_amount,
      coalesce(sum(po.collected_amount) filter (
        where po.payment_status <> 'paid' and po.delivery_status <> 'canceled'), 0) as cash_with_rider,
      coalesce(sum(po.qty), 0)                                            as total_portions,
      coalesce(sum(po.cash_paid), 0)                                      as cash_collected,
      coalesce(sum(po.cash_unreconciled), 0)                              as cash_to_handover,
      -- 'paid'/'handover' are settled; 'received' is cash still with the rider.
      count(*) filter (
        where po.delivery_status <> 'canceled'
          and po.payment_status not in ('paid', 'handover'))              as unsettled_count
    from per_order po
    group by po.menu_id
  )
  select
    m.id, m.slug, m.title, m.meal_type, m.meal_date, m.cutoff_time,
    m.cutoff_override, m.status,
    coalesce(a.order_count, 0),
    coalesce(a.delivered_count, 0),
    coalesce(a.out_count, 0),
    coalesce(a.queued_count, 0),
    coalesce(a.canceled_count, 0),
    coalesce(a.assigned_count, 0),
    coalesce(a.gross, 0),
    coalesce(a.paid_amount, 0),
    coalesce(a.pending_upi_amount, 0),
    coalesce(a.cod_amount, 0),
    coalesce(a.weekly_amount, 0),
    coalesce(a.monthly_amount, 0),
    coalesce(a.cod_outstanding, 0),
    coalesce(a.weekly_outstanding, 0),
    coalesce(a.monthly_outstanding, 0),
    coalesce(a.promised_amount, 0),
    coalesce(a.cash_with_rider, 0),
    coalesce(a.total_portions, 0),
    coalesce(a.cash_collected, 0),
    coalesce(a.cash_to_handover, 0),
    -- Menus with no orders are NOT settled, matching `order_count > 0` in the JS.
    coalesce(a.order_count, 0) > 0
      and coalesce(a.unsettled_count, 0) = 0
      and coalesce(a.cod_outstanding, 0) = 0
      and coalesce(a.weekly_outstanding, 0) = 0
      and coalesce(a.monthly_outstanding, 0) = 0
      and coalesce(a.promised_amount, 0) = 0
  from scoped_menus m
  left join agg a on a.menu_id = m.id
  order by m.meal_date desc, m.cutoff_time asc;
$$;

-- ===== 0032_settlement_overview_rpc.sql =====
-- Rider cash settlement, computed in the database.
--
-- REQUIRES 0027 (cash_handovers). Apply that first — see supabase/MIGRATIONS.md.
--
-- WHY
-- listSettlementOverview() paged EVERY delivered order ever, then paged the
-- ENTIRE payments table and matched the two in JavaScript, because
-- `.in(order_id, [...])` with thousands of UUIDs builds a URL PostgREST rejects.
-- On /admin/delivery that was 14,923 rows and ~22.8s, re-run every 30s by the
-- board's poller. An RPC takes its arguments in a POST body, so the URL limit
-- that forced the in-memory match simply does not apply.
--
-- FIDELITY — a literal translation of lib/db/handovers.ts. Four details are
-- load-bearing and easy to lose:
--
--   1. `pending` is summed PER (rider, day), never derived from grand totals.
--      Handovers settle one day's round: a rider who over-remitted on Monday
--      must not have that cancel what they still owe from Tuesday. Hence the
--      greatest(0, …) clamp inside the per-key aggregate, not outside it.
--   2. A key counts as owing only when the shortfall exceeds 0.01 — a strict
--      `> 0.01`, which absorbs float dust rather than reporting one-paisa debts.
--
--      This is the one place the SQL deliberately DIFFERS from the JS, and it is
--      a fix, not a regression. Amounts are numeric(8,2), so the smallest
--      possible non-zero shortfall is exactly 0.01 — which `> 0.01` is meant to
--      ignore. In float64 that comparison is not decidable: 100.01 - 100 yields
--      0.010000000000005 (counted as owing) while 200.01 - 200 yields
--      0.009999999999991 (not counted). Identical 1-paisa debts, opposite
--      verdicts, decided by the magnitude of the operands. Postgres numeric is
--      exact and answers "not owing" every time. Divergence is bounded at 0.01
--      per (rider, day) and only on exact-1-paisa shortfalls.
--      See lib/db/handovers.parity.test.ts, final describe block.
--   3. `handed_over` sums ALL handover rows, including any whose (rider, day)
--      has no recorded cash. `pending` considers only keys that DO have cash.
--      The two are deliberately not symmetric.
--   4. Only delivered orders with a rider count. Assigned-but-undelivered is
--      worth nothing here — the rider is not holding that money yet.
--
-- Returns one JSON object because the caller needs both the grand totals and
-- the per-date dues from the same scan; splitting them would walk the data twice.

create or replace function settlement_overview()
returns json
language sql
stable
as $$
  with stops as (
    select o.id, o.meal_date, o.rider_id
    from orders o
    where o.delivery_status = 'delivered'
      and o.rider_id is not null
  ),
  pay as (
    select s.rider_id, s.meal_date, p.method, p.amount
    from payments p
    join stops s on s.id = p.order_id
  ),
  cash_by_key as (
    select rider_id, meal_date, sum(amount) as cash
    from pay
    where method = 'cash'
    group by rider_id, meal_date
  ),
  handed_by_key as (
    select rider_id, meal_date, sum(amount) as handed
    from cash_handovers
    group by rider_id, meal_date
  ),
  -- Shortfall per (rider, day). See FIDELITY notes 1 and 2.
  shortfall as (
    select c.rider_id,
           c.meal_date,
           c.cash - coalesce(h.handed, 0) as short
    from cash_by_key c
    left join handed_by_key h
      on h.rider_id = c.rider_id and h.meal_date = c.meal_date
  ),
  owing as (
    select * from shortfall where short > 0.01
  ),
  totals as (
    select
      coalesce((select sum(amount) from pay where method = 'cash'), 0) as cash_collected,
      coalesce((select sum(amount) from pay where method = 'upi'), 0)  as upi_collected,
      -- Every handover row, not just those matching a cash key. FIDELITY note 3.
      coalesce((select sum(amount) from cash_handovers), 0)            as handed_over,
      coalesce((select sum(short) from owing), 0)                      as pending,
      (select count(distinct rider_id) from owing)                     as riders_owing,
      (select count(*) from stops)                                     as deliveries,
      (select count(distinct meal_date) from stops)                    as days
  )
  select json_build_object(
    'overall', json_build_object(
      'cash_collected', round(t.cash_collected, 2),
      'handed_over',    round(t.handed_over, 2),
      'upi_collected',  round(t.upi_collected, 2),
      'pending',        round(t.pending, 2),
      'riders_owing',   t.riders_owing,
      'deliveries',     t.deliveries,
      'days',           t.days
    ),
    'duesByDate', coalesce(
      (select json_object_agg(d.meal_date, d.due)
       from (
         select meal_date, round(sum(short), 2) as due
         from owing
         group by meal_date
       ) d),
      '{}'::json
    )
  )
  from totals t;
$$;

-- ===== 0033_payment_sums_rpc.sql =====
-- Per-order payment sums, without reading the whole payments table.
--
-- WHY
-- lib/db/paymentsView.ts paged the ENTIRE payments table on every Payments
-- render and matched rows to orders with a JS Set, because `.in(order_id, [...])`
-- with thousands of UUIDs exceeds PostgREST's URL length. An RPC posts its
-- arguments in the body, so a uuid[] of any size is fine.
--
-- FIDELITY — mirrors listPaymentSums() in lib/db/paymentsView.ts:
--
--   `last_method` is the method of the CHRONOLOGICALLY LAST payment, ordered by
--   recorded_at ascending — the JS loop overwrites `cur.method` on each row it
--   sees in that order, so the final write wins. It is not "the method with the
--   most money" and not "cash if any cash exists". A COD order later settled by
--   UPI must read UPI, which is what the receipt chip shows.
--
-- Orders with no payments are simply absent from the result, matching the JS
-- Map, whose callers use `?? 0` / `?? null` defaults.

create or replace function payment_sums_for_orders(order_ids uuid[])
returns table (
  order_id uuid,
  cash numeric,
  upi numeric,
  last_method text
)
language sql
stable
as $$
  select
    p.order_id,
    coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash,
    coalesce(sum(p.amount) filter (where p.method = 'upi'), 0)  as upi,
    -- Chronologically last wins. See FIDELITY note.
    (array_agg(p.method order by p.recorded_at asc, p.id asc))[count(*)] as last_method
  from payments p
  where p.order_id = any(order_ids)
  group by p.order_id;
$$;

-- Outstanding money per customer needs the same shape but is asked by DATE
-- RANGE rather than by id list, so the caller never has to enumerate orders
-- just to sum their payments.
create or replace function payment_sums_in_range(
  from_date date,
  thru_date date
)
returns table (
  order_id uuid,
  cash numeric,
  upi numeric,
  last_method text
)
language sql
stable
as $$
  select
    p.order_id,
    coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash,
    coalesce(sum(p.amount) filter (where p.method = 'upi'), 0)  as upi,
    (array_agg(p.method order by p.recorded_at asc, p.id asc))[count(*)] as last_method
  from payments p
  join orders o on o.id = p.order_id
  where o.meal_date >= from_date
    and o.meal_date <= thru_date
  group by p.order_id;
$$;

-- ===== 0034_backfill_cash_handovers.sql: skipped (data wipe/reseed/backfill, not schema) =====

-- ===== 0035_payments_page_rpc.sql =====
-- The whole Payments page in one query.
--
-- WHY
-- The page renders ~50 customer rows but fetched every order in the window to
-- get them — ~4,000 rows for a 30-day range, grouped and filtered in the
-- browser. Supabase answered in ~300ms; the other 3+ seconds was transfer.
-- It could not filter server-side because all five filters (search, mode,
-- campaign, customer type, paid/unpaid tab) ran on the already-downloaded list.
--
-- This moves the filters, the grouping, the counts and the roll-ups into SQL and
-- returns one page of customers. ~4,000 rows becomes ~50.
--
-- ONE FUNCTION, ONE ROUND TRIP
-- The page needs the KPI tiles, the tab counts, the customer-type counts, the
-- campaign list, the driver roll-up AND the current page of customers — all off
-- the same filtered scope. Returning them separately would mean six round trips
-- and, worse, six chances for the tiles to disagree with the rows beneath them.
--
-- SCOPES — these three are deliberately different, and mixing them up is how the
-- overview starts contradicting the list:
--   before_type : range + mode + campaign + search        -> the type counts
--   scoped      : before_type + customer type             -> tiles, tab counts, drivers
--   visible     : scoped + paid/unpaid tab                -> the customer list
-- Selecting "Weekly" must not make "Monthly" read zero, which is why the type
-- counts come off before_type rather than scoped.
--
-- DERIVATIONS mirror lib/db/paymentsView.ts exactly:
--   customer_type : weekly/monthly from payment_term_snapshot, else 'Per order'
--   mode          : cod/received/handover -> Cash; term 'cod' -> Cash; else UPI
--   paid_method   : 'paid' -> recorded method or UPI; received/handover ->
--                   recorded method or Cash; anything else -> null (still owed)
-- Cancelled orders are excluded, matching `live` in listPaymentsView.

create or replace function payments_page(
  from_date  date,
  thru_date  date,
  q          text default '',
  mode_f     text default 'All',   -- All | UPI | Cash
  campaign_f text default 'All',
  ctype_f    text default 'All',   -- All | Weekly | Monthly | Per order
  tab_f      text default 'all',   -- all | paid | unpaid
  page_limit int  default 50,
  page_offset int default 0
)
returns json
language sql
stable
as $$
  with sums as (
    -- Per-order money actually recorded, and the chronologically last method.
    select p.order_id,
           coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash_paid,
           coalesce(sum(p.amount) filter (where p.method = 'upi'), 0)  as upi_paid,
           (array_agg(p.method order by p.recorded_at asc, p.id asc))[count(*)] as last_method
    from payments p
    join orders o on o.id = p.order_id
    where o.meal_date between from_date and thru_date
    group by p.order_id
  ),
  base as (
    select
      o.id, o.customer_id, o.meal_date, o.total as amount, o.rider_id,
      c.name as customer_name, c.phone as customer_phone,
      coalesce(m.title, '—') as campaign,
      case o.payment_term_snapshot
        when 'weekly' then 'Weekly' when 'monthly' then 'Monthly' else 'Per order'
      end as customer_type,
      case
        when o.payment_status in ('cod','received','handover') then 'Cash'
        when o.payment_term_snapshot = 'cod' then 'Cash'
        else 'UPI'
      end as mode,
      case
        when o.payment_status = 'paid'
          then coalesce(initcap(s.last_method), 'UPI')
        when o.payment_status in ('received','handover')
          then coalesce(initcap(s.last_method), 'Cash')
        else null
      end as paid_method,
      coalesce(s.cash_paid, 0) as cash_paid,
      coalesce(s.upi_paid, 0)  as upi_paid
    from orders o
    join customers c on c.id = o.customer_id
    left join menus m on m.id = o.menu_id
    left join sums s on s.order_id = o.id
    where o.meal_date between from_date and thru_date
      and o.delivery_status <> 'canceled'
  ),
  before_type as (
    select * from base b
    where (mode_f = 'All' or b.mode = mode_f)
      and (campaign_f = 'All' or b.campaign = campaign_f)
      and (
        coalesce(q, '') = ''
        or b.customer_name ilike '%' || q || '%'
        or b.customer_phone like '%' || q || '%'
      )
  ),
  scoped as (
    select * from before_type bt
    where ctype_f = 'All' or bt.customer_type = ctype_f
  ),
  visible as (
    select * from scoped s
    where tab_f = 'all'
       or (tab_f = 'paid'   and s.paid_method is not null)
       or (tab_f = 'unpaid' and s.paid_method is null)
  ),
  -- One row per customer in `visible`, which is the unit the page renders.
  cust as (
    select
      v.customer_id as id,
      min(v.customer_name) as name,
      min(v.customer_phone) as phone,
      sum(v.amount) as total,
      coalesce(sum(v.amount) filter (where v.paid_method is null), 0) as unpaid,
      count(*) filter (where v.paid_method is null) as unpaid_count,
      count(*) as order_count,
      -- Subscribers sort to the end: they are chased on a billing cycle, not
      -- order by order, so they would otherwise clutter the top of the list.
      bool_or(v.customer_type in ('Weekly','Monthly')) as is_subscription,
      (array_agg(v.campaign order by v.meal_date desc))[1] as campaign
    from visible v
    group by v.customer_id
  ),
  cust_page as (
    select * from cust
    -- `id` makes the sort TOTAL. Without it, two customers with the same name and
    -- the same unpaid amount tie, and a tie under LIMIT/OFFSET lets the engine
    -- order them differently between page 1 and page 2 — silently skipping one
    -- and repeating the other. That is not theoretical: the customers table lost
    -- five real rows to exactly this before it was paginated in SQL.
    order by is_subscription asc, unpaid desc, name asc, id asc
    limit page_limit offset page_offset
  ),
  -- Per-(driver, day) cash, so a surplus on one day cannot cancel another day's
  -- shortfall. Same rule as settlement_overview().
  drv_day as (
    select s.rider_id, s.meal_date, sum(s.cash_paid) as cash
    from scoped s
    where s.rider_id is not null and s.cash_paid > 0
    group by s.rider_id, s.meal_date
  ),
  drv_day_settled as (
    select d.rider_id, d.meal_date, d.cash,
           least(coalesce(h.handed, 0), d.cash) as handed
    from drv_day d
    left join (
      select rider_id, meal_date, sum(amount) as handed
      from cash_handovers
      where meal_date between from_date and thru_date
      group by rider_id, meal_date
    ) h on h.rider_id = d.rider_id and h.meal_date = d.meal_date
  ),
  drv as (
    select
      s.rider_id as id,
      sum(s.cash_paid) as cash,
      sum(s.upi_paid)  as upi,
      coalesce((select sum(x.handed) from drv_day_settled x where x.rider_id = s.rider_id), 0) as handed,
      coalesce((select sum(x.cash - x.handed) from drv_day_settled x where x.rider_id = s.rider_id), 0) as pending
    from scoped s
    where s.rider_id is not null
    group by s.rider_id
    having sum(s.cash_paid) > 0 or count(*) filter (where s.cash_paid > 0) > 0
  ),
  -- The full order rows for ONLY the customers on this page. The view still
  -- groups and renders from real PaymentOrder objects — its customer sheet,
  -- invoice and optimistic "mark paid" all need them — but it now receives ~300
  -- instead of ~3,900. The tiles and counts above are computed over the WHOLE
  -- filtered scope, so they stay correct while the rows stay small.
  page_orders as (
    select
      v.id, o.order_no, v.meal_date, initcap(o.meal_type) as slot,
      v.customer_id, v.customer_name, v.customer_phone, v.customer_type,
      v.campaign,
      coalesce((select string_agg(oi.quantity || '× ' || oi.label, ', ')
                from order_items oi where oi.order_id = v.id), '') as items,
      v.amount, v.mode, v.paid_method,
      v.rider_id, r.name as rider_name,
      v.cash_paid, v.upi_paid
    from visible v
    join orders o on o.id = v.id
    left join riders r on r.id = v.rider_id
    where v.customer_id in (select id from cust_page)
  )
  select json_build_object(
    'summary', json_build_object(
      'revenue',       coalesce((select sum(amount) from scoped), 0),
      'collected',     coalesce((select sum(amount) from scoped where paid_method is not null), 0),
      'customerCount', (select count(distinct customer_id) from scoped),
      'driverCash',    coalesce((select sum(cash) from drv), 0),
      'driverUpi',     coalesce((select sum(upi) from drv), 0),
      'driverHanded',  coalesce((select sum(handed) from drv), 0),
      'driverDue',     coalesce((select sum(pending) from drv), 0)
    ),
    'counts', json_build_object(
      'all',    (select count(*) from scoped),
      'paid',   (select count(*) from scoped where paid_method is not null),
      'unpaid', (select count(*) from scoped where paid_method is null)
    ),
    'typeCounts', json_build_object(
      'All',     (select count(*) from before_type),
      'Weekly',  (select count(*) from before_type where customer_type = 'Weekly'),
      'Monthly', (select count(*) from before_type where customer_type = 'Monthly')
    ),
    'campaigns', coalesce((select json_agg(x.campaign order by x.campaign)
                           from (select distinct campaign from base) x), '[]'::json),
    'customerTotal', (select count(*) from cust),
    'customers', coalesce((select json_agg(row_to_json(cp)
                             order by cp.is_subscription asc, cp.unpaid desc, cp.name asc, cp.id asc)
                           from cust_page cp), '[]'::json),
    'drivers', coalesce((select json_agg(row_to_json(d)) from drv d), '[]'::json),
    'orders', coalesce((select json_agg(row_to_json(po) order by po.meal_date desc, po.id)
                        from page_orders po), '[]'::json)
  );
$$;

-- One customer's orders inside the current scope — fetched only when a row is
-- expanded, instead of shipping every customer's orders up front.
create or replace function payments_customer_orders(
  cust_id    uuid,
  from_date  date,
  thru_date  date,
  q          text default '',
  mode_f     text default 'All',
  campaign_f text default 'All',
  ctype_f    text default 'All',
  tab_f      text default 'all'
)
returns json
language sql
stable
as $$
  with sums as (
    select p.order_id,
           coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash_paid,
           coalesce(sum(p.amount) filter (where p.method = 'upi'), 0)  as upi_paid,
           (array_agg(p.method order by p.recorded_at asc, p.id asc))[count(*)] as last_method
    from payments p
    where p.order_id in (select id from orders where customer_id = cust_id)
    group by p.order_id
  ),
  rows_ as (
    select
      o.id, o.order_no, o.meal_date,
      initcap(o.meal_type) as slot,
      o.customer_id, c.name as customer_name, c.phone as customer_phone,
      case o.payment_term_snapshot
        when 'weekly' then 'Weekly' when 'monthly' then 'Monthly' else 'Per order'
      end as customer_type,
      coalesce(m.title, '—') as campaign,
      coalesce((select string_agg(oi.quantity || '× ' || oi.label, ', ')
                from order_items oi where oi.order_id = o.id), '') as items,
      o.total as amount,
      case
        when o.payment_status in ('cod','received','handover') then 'Cash'
        when o.payment_term_snapshot = 'cod' then 'Cash'
        else 'UPI'
      end as mode,
      case
        when o.payment_status = 'paid' then coalesce(initcap(s.last_method), 'UPI')
        when o.payment_status in ('received','handover') then coalesce(initcap(s.last_method), 'Cash')
        else null
      end as paid_method,
      o.rider_id, r.name as rider_name,
      coalesce(s.cash_paid, 0) as cash_paid,
      coalesce(s.upi_paid, 0)  as upi_paid
    from orders o
    join customers c on c.id = o.customer_id
    left join menus m on m.id = o.menu_id
    left join riders r on r.id = o.rider_id
    left join sums s on s.order_id = o.id
    where o.customer_id = cust_id
      and o.meal_date between from_date and thru_date
      and o.delivery_status <> 'canceled'
  )
  select coalesce(json_agg(row_to_json(x) order by x.meal_date desc), '[]'::json)
  from rows_ x
  where (mode_f = 'All' or x.mode = mode_f)
    and (campaign_f = 'All' or x.campaign = campaign_f)
    and (ctype_f = 'All' or x.customer_type = ctype_f)
    and (coalesce(q,'') = '' or x.customer_name ilike '%'||q||'%' or x.customer_phone like '%'||q||'%')
    and (tab_f = 'all'
      or (tab_f = 'paid'   and x.paid_method is not null)
      or (tab_f = 'unpaid' and x.paid_method is null));
$$;

-- ===== 0036_payments_lenses_rpc.sql =====
-- The two other lenses on the Payments page, aggregated server-side.
--
-- WHY THIS IS SEPARATE FROM 0035
-- payments_page() returns one page of CUSTOMERS plus the orders belonging to
-- just those customers. That is exactly right for the default view, and wrong
-- for the other two:
--
--   "By campaign" groups every order in scope by campaign. Fed page-scoped
--   orders it would silently show totals for only the 50 visible customers —
--   a wrong number that looks perfectly plausible.
--
--   The Drivers tab needs every cash order in scope per driver, for the same
--   reason.
--
-- Both are secondary views behind a toggle, so they get their own functions and
-- are fetched only when actually opened. Nobody pays for a lens they are not
-- looking at.
--
-- The filter arguments and the scope derivations are identical to
-- payments_page() — same mode/campaign/search/type/tab semantics, same
-- exclusion of cancelled orders — so all three lenses always describe the same
-- underlying set.

-- ── Shared scope ────────────────────────────────────────────────────────────
-- A view would be cleaner but cannot take the filter arguments, so the scope is
-- restated here. Any change to payments_page()'s derivations must be mirrored.

create or replace function payments_campaign_cards(
  from_date  date,
  thru_date  date,
  q          text default '',
  mode_f     text default 'All',
  campaign_f text default 'All',
  ctype_f    text default 'All',
  tab_f      text default 'all'
)
returns json
language sql
stable
as $$
  with sums as (
    select p.order_id,
           (array_agg(p.method order by p.recorded_at asc, p.id asc))[count(*)] as last_method
    from payments p
    join orders o on o.id = p.order_id
    where o.meal_date between from_date and thru_date
    group by p.order_id
  ),
  base as (
    select o.id, o.customer_id, o.total as amount,
      c.name as customer_name, c.phone as customer_phone,
      coalesce(m.title, '—') as campaign,
      case o.payment_term_snapshot
        when 'weekly' then 'Weekly' when 'monthly' then 'Monthly' else 'Per order' end as customer_type,
      case when o.payment_status in ('cod','received','handover') then 'Cash'
           when o.payment_term_snapshot = 'cod' then 'Cash' else 'UPI' end as mode,
      case when o.payment_status = 'paid' then coalesce(initcap(s.last_method), 'UPI')
           when o.payment_status in ('received','handover') then coalesce(initcap(s.last_method), 'Cash')
           else null end as paid_method
    from orders o
    join customers c on c.id = o.customer_id
    left join menus m on m.id = o.menu_id
    left join sums s on s.order_id = o.id
    where o.meal_date between from_date and thru_date
      and o.delivery_status <> 'canceled'
  ),
  visible as (
    select * from base b
    where (mode_f = 'All' or b.mode = mode_f)
      and (campaign_f = 'All' or b.campaign = campaign_f)
      and (coalesce(q,'') = '' or b.customer_name ilike '%'||q||'%' or b.customer_phone like '%'||q||'%')
      and (ctype_f = 'All' or b.customer_type = ctype_f)
      and (tab_f = 'all'
        or (tab_f = 'paid'   and b.paid_method is not null)
        or (tab_f = 'unpaid' and b.paid_method is null))
  ),
  per_cust as (
    select campaign, customer_id, min(customer_name) as name,
           count(*) as count,
           sum(amount) as total,
           coalesce(sum(amount) filter (where paid_method is null), 0) as due
    from visible group by campaign, customer_id
  ),
  cards as (
    select v.campaign as name,
           sum(v.amount) as total,
           coalesce(sum(v.amount) filter (where v.paid_method is null), 0) as due,
           count(*) as order_count,
           count(distinct v.customer_id) as customer_count
    from visible v group by v.campaign
  )
  select coalesce(json_agg(row_to_json(x) order by x.name), '[]'::json)
  from (
    select c.name, c.total, c.due, c.order_count, c.customer_count,
           coalesce((select json_agg(row_to_json(pc) order by pc.due desc, pc.name)
                     from (select customer_id as id, name, count, total, due
                           from per_cust p where p.campaign = c.name) pc), '[]'::json) as customers
    from cards c
  ) x;
$$;

create or replace function payments_driver_rows(
  from_date  date,
  thru_date  date,
  q          text default '',
  mode_f     text default 'All',
  campaign_f text default 'All',
  ctype_f    text default 'All'
)
returns json
language sql
stable
as $$
  with sums as (
    select p.order_id,
           coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash_paid,
           coalesce(sum(p.amount) filter (where p.method = 'upi'), 0)  as upi_paid,
           (array_agg(p.method order by p.recorded_at asc, p.id asc))[count(*)] as last_method
    from payments p
    join orders o on o.id = p.order_id
    where o.meal_date between from_date and thru_date
    group by p.order_id
  ),
  -- Drivers read `scoped`, NOT `visible`: the paid/unpaid tab narrows the
  -- customer list, it does not change what a rider is holding.
  scoped as (
    select o.id, o.order_no, o.meal_date, initcap(o.meal_type) as slot,
      o.customer_id, c.name as customer_name, c.phone as customer_phone,
      coalesce(m.title,'—') as campaign, o.total as amount, o.rider_id,
      case o.payment_term_snapshot
        when 'weekly' then 'Weekly' when 'monthly' then 'Monthly' else 'Per order' end as customer_type,
      case when o.payment_status in ('cod','received','handover') then 'Cash'
           when o.payment_term_snapshot = 'cod' then 'Cash' else 'UPI' end as mode,
      case when o.payment_status = 'paid' then coalesce(initcap(s.last_method),'UPI')
           when o.payment_status in ('received','handover') then coalesce(initcap(s.last_method),'Cash')
           else null end as paid_method,
      coalesce(s.cash_paid,0) as cash_paid, coalesce(s.upi_paid,0) as upi_paid,
      coalesce((select string_agg(oi.quantity || '× ' || oi.label, ', ')
                from order_items oi where oi.order_id = o.id), '') as items
    from orders o
    join customers c on c.id = o.customer_id
    left join menus m on m.id = o.menu_id
    left join sums s on s.order_id = o.id
    where o.meal_date between from_date and thru_date
      and o.delivery_status <> 'canceled'
      and o.rider_id is not null
  ),
  f as (
    select * from scoped s
    where (mode_f = 'All' or s.mode = mode_f)
      and (campaign_f = 'All' or s.campaign = campaign_f)
      and (coalesce(q,'') = '' or s.customer_name ilike '%'||q||'%' or s.customer_phone like '%'||q||'%')
      and (ctype_f = 'All' or s.customer_type = ctype_f)
  ),
  -- Per (driver, day), so a surplus on one day cannot cancel another day's
  -- shortfall — the same rule settlement_overview() enforces.
  day_cash as (
    select rider_id, meal_date, sum(cash_paid) as cash
    from f where cash_paid > 0 group by rider_id, meal_date
  ),
  day_settled as (
    select d.rider_id, d.meal_date, d.cash,
           least(coalesce(h.handed,0), d.cash) as handed
    from day_cash d
    left join (select rider_id, meal_date, sum(amount) as handed
               from cash_handovers where meal_date between from_date and thru_date
               group by rider_id, meal_date) h
      on h.rider_id = d.rider_id and h.meal_date = d.meal_date
  )
  select coalesce(json_agg(row_to_json(x) order by x.pending desc, x.name), '[]'::json)
  from (
    select r.id, r.name, r.phone,
      coalesce(sum(f.cash_paid), 0) as cash,
      coalesce(sum(f.upi_paid), 0)  as upi,
      coalesce((select sum(ds.handed) from day_settled ds where ds.rider_id = r.id), 0) as handed,
      coalesce((select sum(ds.cash - ds.handed) from day_settled ds where ds.rider_id = r.id), 0) as pending,
      -- Only cash orders are listed: the driver sheet is about money they hold.
      coalesce((select json_agg(row_to_json(o) order by o.meal_date desc)
                from (select * from f where f.rider_id = r.id and f.cash_paid > 0) o), '[]'::json) as orders
    from riders r
    join f on f.rider_id = r.id
    group by r.id, r.name, r.phone
    having sum(f.cash_paid) > 0
  ) x;
$$;

-- ===== 0037_settlement_cash_by_date.sql =====
-- Adds `cashByDate` to settlement_overview() — cash collected per day.
--
-- REQUIRES 0032 (settlement_overview). This REPLACES that function; everything
-- else about it is byte-identical, so applying 0032 afterwards would silently
-- revert this. Apply in order — see supabase/MIGRATIONS.md.
--
-- WHY
-- The day strip on /admin/delivery?tab=payment showed only `duesByDate`, so a
-- day whose cash was fully handed over rendered as a dash — indistinguishable
-- from a day with no deliveries at all. Aug 2-7 2026 each moved ₹785-₹1,665
-- through riders and every rupee came back, yet the whole week read as empty.
--
-- `cashByDate` answers "how much did riders collect that day", which is what
-- makes a settled day legible. It is deliberately NOT the same shape as
-- `duesByDate`:
--
--   * duesByDate keys only days with an OUTSTANDING shortfall (from `owing`).
--   * cashByDate keys every day that saw ANY rider cash (from `cash_by_key`),
--     settled or not. A day appears in cashByDate and not in duesByDate exactly
--     when it is fully reconciled — which is the case the strip needs to draw.
--
-- UPI is excluded on purpose. This strip sits under the "DUE FROM RIDERS" card,
-- whose headline figure is CASH COLLECTED; folding UPI in here would make the
-- strip disagree with the card it drills into.

create or replace function settlement_overview()
returns json
language sql
stable
as $$
  with stops as (
    select o.id, o.meal_date, o.rider_id
    from orders o
    where o.delivery_status = 'delivered'
      and o.rider_id is not null
  ),
  pay as (
    select s.rider_id, s.meal_date, p.method, p.amount
    from payments p
    join stops s on s.id = p.order_id
  ),
  cash_by_key as (
    select rider_id, meal_date, sum(amount) as cash
    from pay
    where method = 'cash'
    group by rider_id, meal_date
  ),
  handed_by_key as (
    select rider_id, meal_date, sum(amount) as handed
    from cash_handovers
    group by rider_id, meal_date
  ),
  -- Shortfall per (rider, day). See FIDELITY notes 1 and 2 in 0032.
  shortfall as (
    select c.rider_id,
           c.meal_date,
           c.cash - coalesce(h.handed, 0) as short
    from cash_by_key c
    left join handed_by_key h
      on h.rider_id = c.rider_id and h.meal_date = c.meal_date
  ),
  owing as (
    select * from shortfall where short > 0.01
  ),
  totals as (
    select
      coalesce((select sum(amount) from pay where method = 'cash'), 0) as cash_collected,
      coalesce((select sum(amount) from pay where method = 'upi'), 0)  as upi_collected,
      -- Every handover row, not just those matching a cash key. FIDELITY note 3.
      coalesce((select sum(amount) from cash_handovers), 0)            as handed_over,
      coalesce((select sum(short) from owing), 0)                      as pending,
      (select count(distinct rider_id) from owing)                     as riders_owing,
      (select count(*) from stops)                                     as deliveries,
      (select count(distinct meal_date) from stops)                    as days
  )
  select json_build_object(
    'overall', json_build_object(
      'cash_collected', round(t.cash_collected, 2),
      'handed_over',    round(t.handed_over, 2),
      'upi_collected',  round(t.upi_collected, 2),
      'pending',        round(t.pending, 2),
      'riders_owing',   t.riders_owing,
      'deliveries',     t.deliveries,
      'days',           t.days
    ),
    'duesByDate', coalesce(
      (select json_object_agg(d.meal_date, d.due)
       from (
         select meal_date, round(sum(short), 2) as due
         from owing
         group by meal_date
       ) d),
      '{}'::json
    ),
    'cashByDate', coalesce(
      (select json_object_agg(c.meal_date, c.cash)
       from (
         select meal_date, round(sum(cash), 2) as cash
         from cash_by_key
         group by meal_date
       ) c),
      '{}'::json
    )
  )
  from totals t;
$$;

-- ===== 0038_handover_confirmation.sql =====
-- 0038 · Food X
-- The third settlement stage: admin confirmation of a rider handover.
--
-- Cash now moves through three hands, and each screen shows where it has got to:
--
--   Collected   the rider recorded cash at the door        (payments.method='cash')
--   Handed      the delivery manager took it off them      (a cash_handovers row)
--   Confirmed   an admin checked it against the books      (this migration)
--
-- Until now the chain stopped at "Handed": once a receipt existed the money was
-- treated as home, with nothing recording that anyone had checked it. That is
-- the step where a shortfall gets noticed, so it needs its own mark and its own
-- audit trail rather than being folded into `received_by`.
--
-- Additive and nullable on purpose. Every existing receipt reads as
-- handed-but-not-yet-confirmed, which is exactly what it is — no backfill can
-- honestly claim otherwise. The app also tolerates these columns being absent
-- (see lib/db/handovers.ts), so a deploy landing before this migration keeps
-- working and simply shows nothing as confirmed.
alter table cash_handovers
  add column if not exists confirmed_at timestamptz,
  add column if not exists confirmed_by text;

-- The queue this feature exists to serve: receipts still waiting on an admin.
-- Partial, so it stays small as confirmations accumulate.
create index if not exists cash_handovers_unconfirmed_idx
  on cash_handovers(meal_date)
  where confirmed_at is null;

-- ===== 0039_handover_method.sql =====
-- 0039 · Food X
-- How the rider returned the money.
--
-- `cash_handovers` was named for the only case that existed when it was written:
-- the rider hands notes to the delivery manager. In practice a rider also just
-- transfers it — and the receipt could not say which, so a UPI transfer and a
-- bundle of notes were indistinguishable afterwards.
--
-- Nullable rather than defaulted to 'cash'. Every row written before this
-- migration predates the distinction, and stamping them 'cash' would invent a
-- fact nobody recorded — including the 90 rows migration 0034 backfilled from
-- `payments.reconciled`, which never knew the method either.
--
-- The app tolerates this column being absent (see lib/db/handovers.ts), so a
-- deploy landing first keeps recording handovers with the method omitted.
alter table cash_handovers
  add column if not exists method text
    check (method is null or method in ('cash', 'upi'));

-- ===== 0040_backfill_delivered_from_payment.sql: skipped (data wipe/reseed/backfill, not schema) =====

-- ===== 0041_backfill_delivered_from_paid_status.sql: skipped (data wipe/reseed/backfill, not schema) =====

-- ===== 0042_upi_mode_for_received.sql =====
-- 0042 · Food X
-- A door UPI collection is no longer reported as Cash.
--
-- WHY: riders used to mark a door UPI payment straight to 'paid'. They now mark
-- it 'received', the same as cash, because a rider reporting a payment is a
-- claim and not a verification — nobody has checked the VPA statement yet, and
-- there is no proof photo. A manager confirms it, and only then does it reach
-- 'paid' (see verifyRiderUpiPayments / Delivery -> Payment -> Verify).
--
-- The side effect this migration fixes: every `mode` expression below reads
-- 'received' as shorthand for "cash at the door", because until now it only ever
-- meant that. Money that went straight to a Food X VPA would be listed as
-- Cash on the Payments page and in both lenses.
--
-- THE CHANGE, in four functions: one extra branch ahead of the existing ones. A
-- 'received' order carrying UPI money and no cash reads UPI. Every other row
-- takes exactly the branch it took before — a cash-at-the-door stop has a cash
-- payment row, so it still falls through to 'Cash'.
--
-- payments_campaign_cards also gains cash_paid / upi_paid in its `sums` CTE; it
-- was the one function that only aggregated `last_method`, and the new branch
-- needs the split. The other three already had them.
--
-- `paid_method` is untouched: it already reads the real method off the payment
-- rows (`s.last_method`) rather than inferring it from the status.
--
-- The function bodies are otherwise byte-identical to 0035 and 0036. No table or
-- data change — `create or replace` only, so this is re-runnable, and reverting
-- is re-applying 0035 and 0036.

create or replace function payments_page(
  from_date  date,
  thru_date  date,
  q          text default '',
  mode_f     text default 'All',   -- All | UPI | Cash
  campaign_f text default 'All',
  ctype_f    text default 'All',   -- All | Weekly | Monthly | Per order
  tab_f      text default 'all',   -- all | paid | unpaid
  page_limit int  default 50,
  page_offset int default 0
)
returns json
language sql
stable
as $$
  with sums as (
    -- Per-order money actually recorded, and the chronologically last method.
    select p.order_id,
           coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash_paid,
           coalesce(sum(p.amount) filter (where p.method = 'upi'), 0)  as upi_paid,
           (array_agg(p.method order by p.recorded_at asc, p.id asc))[count(*)] as last_method
    from payments p
    join orders o on o.id = p.order_id
    where o.meal_date between from_date and thru_date
    group by p.order_id
  ),
  base as (
    select
      o.id, o.customer_id, o.meal_date, o.total as amount, o.rider_id,
      c.name as customer_name, c.phone as customer_phone,
      coalesce(m.title, '—') as campaign,
      case o.payment_term_snapshot
        when 'weekly' then 'Weekly' when 'monthly' then 'Monthly' else 'Per order'
      end as customer_type,
      case
        when o.payment_status = 'received'
          and coalesce(s.cash_paid, 0) = 0
          and coalesce(s.upi_paid, 0) > 0 then 'UPI'
        when o.payment_status in ('cod','received','handover') then 'Cash'
        when o.payment_term_snapshot = 'cod' then 'Cash'
        else 'UPI'
      end as mode,
      case
        when o.payment_status = 'paid'
          then coalesce(initcap(s.last_method), 'UPI')
        when o.payment_status in ('received','handover')
          then coalesce(initcap(s.last_method), 'Cash')
        else null
      end as paid_method,
      coalesce(s.cash_paid, 0) as cash_paid,
      coalesce(s.upi_paid, 0)  as upi_paid
    from orders o
    join customers c on c.id = o.customer_id
    left join menus m on m.id = o.menu_id
    left join sums s on s.order_id = o.id
    where o.meal_date between from_date and thru_date
      and o.delivery_status <> 'canceled'
  ),
  before_type as (
    select * from base b
    where (mode_f = 'All' or b.mode = mode_f)
      and (campaign_f = 'All' or b.campaign = campaign_f)
      and (
        coalesce(q, '') = ''
        or b.customer_name ilike '%' || q || '%'
        or b.customer_phone like '%' || q || '%'
      )
  ),
  scoped as (
    select * from before_type bt
    where ctype_f = 'All' or bt.customer_type = ctype_f
  ),
  visible as (
    select * from scoped s
    where tab_f = 'all'
       or (tab_f = 'paid'   and s.paid_method is not null)
       or (tab_f = 'unpaid' and s.paid_method is null)
  ),
  -- One row per customer in `visible`, which is the unit the page renders.
  cust as (
    select
      v.customer_id as id,
      min(v.customer_name) as name,
      min(v.customer_phone) as phone,
      sum(v.amount) as total,
      coalesce(sum(v.amount) filter (where v.paid_method is null), 0) as unpaid,
      count(*) filter (where v.paid_method is null) as unpaid_count,
      count(*) as order_count,
      -- Subscribers sort to the end: they are chased on a billing cycle, not
      -- order by order, so they would otherwise clutter the top of the list.
      bool_or(v.customer_type in ('Weekly','Monthly')) as is_subscription,
      (array_agg(v.campaign order by v.meal_date desc))[1] as campaign
    from visible v
    group by v.customer_id
  ),
  cust_page as (
    select * from cust
    -- `id` makes the sort TOTAL. Without it, two customers with the same name and
    -- the same unpaid amount tie, and a tie under LIMIT/OFFSET lets the engine
    -- order them differently between page 1 and page 2 — silently skipping one
    -- and repeating the other. That is not theoretical: the customers table lost
    -- five real rows to exactly this before it was paginated in SQL.
    order by is_subscription asc, unpaid desc, name asc, id asc
    limit page_limit offset page_offset
  ),
  -- Per-(driver, day) cash, so a surplus on one day cannot cancel another day's
  -- shortfall. Same rule as settlement_overview().
  drv_day as (
    select s.rider_id, s.meal_date, sum(s.cash_paid) as cash
    from scoped s
    where s.rider_id is not null and s.cash_paid > 0
    group by s.rider_id, s.meal_date
  ),
  drv_day_settled as (
    select d.rider_id, d.meal_date, d.cash,
           least(coalesce(h.handed, 0), d.cash) as handed
    from drv_day d
    left join (
      select rider_id, meal_date, sum(amount) as handed
      from cash_handovers
      where meal_date between from_date and thru_date
      group by rider_id, meal_date
    ) h on h.rider_id = d.rider_id and h.meal_date = d.meal_date
  ),
  drv as (
    select
      s.rider_id as id,
      sum(s.cash_paid) as cash,
      sum(s.upi_paid)  as upi,
      coalesce((select sum(x.handed) from drv_day_settled x where x.rider_id = s.rider_id), 0) as handed,
      coalesce((select sum(x.cash - x.handed) from drv_day_settled x where x.rider_id = s.rider_id), 0) as pending
    from scoped s
    where s.rider_id is not null
    group by s.rider_id
    having sum(s.cash_paid) > 0 or count(*) filter (where s.cash_paid > 0) > 0
  ),
  -- The full order rows for ONLY the customers on this page. The view still
  -- groups and renders from real PaymentOrder objects — its customer sheet,
  -- invoice and optimistic "mark paid" all need them — but it now receives ~300
  -- instead of ~3,900. The tiles and counts above are computed over the WHOLE
  -- filtered scope, so they stay correct while the rows stay small.
  page_orders as (
    select
      v.id, o.order_no, v.meal_date, initcap(o.meal_type) as slot,
      v.customer_id, v.customer_name, v.customer_phone, v.customer_type,
      v.campaign,
      coalesce((select string_agg(oi.quantity || '× ' || oi.label, ', ')
                from order_items oi where oi.order_id = v.id), '') as items,
      v.amount, v.mode, v.paid_method,
      v.rider_id, r.name as rider_name,
      v.cash_paid, v.upi_paid
    from visible v
    join orders o on o.id = v.id
    left join riders r on r.id = v.rider_id
    where v.customer_id in (select id from cust_page)
  )
  select json_build_object(
    'summary', json_build_object(
      'revenue',       coalesce((select sum(amount) from scoped), 0),
      'collected',     coalesce((select sum(amount) from scoped where paid_method is not null), 0),
      'customerCount', (select count(distinct customer_id) from scoped),
      'driverCash',    coalesce((select sum(cash) from drv), 0),
      'driverUpi',     coalesce((select sum(upi) from drv), 0),
      'driverHanded',  coalesce((select sum(handed) from drv), 0),
      'driverDue',     coalesce((select sum(pending) from drv), 0)
    ),
    'counts', json_build_object(
      'all',    (select count(*) from scoped),
      'paid',   (select count(*) from scoped where paid_method is not null),
      'unpaid', (select count(*) from scoped where paid_method is null)
    ),
    'typeCounts', json_build_object(
      'All',     (select count(*) from before_type),
      'Weekly',  (select count(*) from before_type where customer_type = 'Weekly'),
      'Monthly', (select count(*) from before_type where customer_type = 'Monthly')
    ),
    'campaigns', coalesce((select json_agg(x.campaign order by x.campaign)
                           from (select distinct campaign from base) x), '[]'::json),
    'customerTotal', (select count(*) from cust),
    'customers', coalesce((select json_agg(row_to_json(cp)
                             order by cp.is_subscription asc, cp.unpaid desc, cp.name asc, cp.id asc)
                           from cust_page cp), '[]'::json),
    'drivers', coalesce((select json_agg(row_to_json(d)) from drv d), '[]'::json),
    'orders', coalesce((select json_agg(row_to_json(po) order by po.meal_date desc, po.id)
                        from page_orders po), '[]'::json)
  );
$$;

create or replace function payments_customer_orders(
  cust_id    uuid,
  from_date  date,
  thru_date  date,
  q          text default '',
  mode_f     text default 'All',
  campaign_f text default 'All',
  ctype_f    text default 'All',
  tab_f      text default 'all'
)
returns json
language sql
stable
as $$
  with sums as (
    select p.order_id,
           coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash_paid,
           coalesce(sum(p.amount) filter (where p.method = 'upi'), 0)  as upi_paid,
           (array_agg(p.method order by p.recorded_at asc, p.id asc))[count(*)] as last_method
    from payments p
    where p.order_id in (select id from orders where customer_id = cust_id)
    group by p.order_id
  ),
  rows_ as (
    select
      o.id, o.order_no, o.meal_date,
      initcap(o.meal_type) as slot,
      o.customer_id, c.name as customer_name, c.phone as customer_phone,
      case o.payment_term_snapshot
        when 'weekly' then 'Weekly' when 'monthly' then 'Monthly' else 'Per order'
      end as customer_type,
      coalesce(m.title, '—') as campaign,
      coalesce((select string_agg(oi.quantity || '× ' || oi.label, ', ')
                from order_items oi where oi.order_id = o.id), '') as items,
      o.total as amount,
      case
        when o.payment_status = 'received'
          and coalesce(s.cash_paid, 0) = 0
          and coalesce(s.upi_paid, 0) > 0 then 'UPI'
        when o.payment_status in ('cod','received','handover') then 'Cash'
        when o.payment_term_snapshot = 'cod' then 'Cash'
        else 'UPI'
      end as mode,
      case
        when o.payment_status = 'paid' then coalesce(initcap(s.last_method), 'UPI')
        when o.payment_status in ('received','handover') then coalesce(initcap(s.last_method), 'Cash')
        else null
      end as paid_method,
      o.rider_id, r.name as rider_name,
      coalesce(s.cash_paid, 0) as cash_paid,
      coalesce(s.upi_paid, 0)  as upi_paid
    from orders o
    join customers c on c.id = o.customer_id
    left join menus m on m.id = o.menu_id
    left join riders r on r.id = o.rider_id
    left join sums s on s.order_id = o.id
    where o.customer_id = cust_id
      and o.meal_date between from_date and thru_date
      and o.delivery_status <> 'canceled'
  )
  select coalesce(json_agg(row_to_json(x) order by x.meal_date desc), '[]'::json)
  from rows_ x
  where (mode_f = 'All' or x.mode = mode_f)
    and (campaign_f = 'All' or x.campaign = campaign_f)
    and (ctype_f = 'All' or x.customer_type = ctype_f)
    and (coalesce(q,'') = '' or x.customer_name ilike '%'||q||'%' or x.customer_phone like '%'||q||'%')
    and (tab_f = 'all'
      or (tab_f = 'paid'   and x.paid_method is not null)
      or (tab_f = 'unpaid' and x.paid_method is null));
$$;

create or replace function payments_campaign_cards(
  from_date  date,
  thru_date  date,
  q          text default '',
  mode_f     text default 'All',
  campaign_f text default 'All',
  ctype_f    text default 'All',
  tab_f      text default 'all'
)
returns json
language sql
stable
as $$
  with sums as (
    -- cash_paid / upi_paid added by 0042: the mode branch below needs to tell a
    -- door UPI collection from a cash one, and both sit at 'received'.
    select p.order_id,
           coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash_paid,
           coalesce(sum(p.amount) filter (where p.method = 'upi'), 0)  as upi_paid,
           (array_agg(p.method order by p.recorded_at asc, p.id asc))[count(*)] as last_method
    from payments p
    join orders o on o.id = p.order_id
    where o.meal_date between from_date and thru_date
    group by p.order_id
  ),
  base as (
    select o.id, o.customer_id, o.total as amount,
      c.name as customer_name, c.phone as customer_phone,
      coalesce(m.title, '—') as campaign,
      case o.payment_term_snapshot
        when 'weekly' then 'Weekly' when 'monthly' then 'Monthly' else 'Per order' end as customer_type,
      case when o.payment_status = 'received'
             and coalesce(s.cash_paid, 0) = 0
             and coalesce(s.upi_paid, 0) > 0 then 'UPI'
           when o.payment_status in ('cod','received','handover') then 'Cash'
           when o.payment_term_snapshot = 'cod' then 'Cash' else 'UPI' end as mode,
      case when o.payment_status = 'paid' then coalesce(initcap(s.last_method), 'UPI')
           when o.payment_status in ('received','handover') then coalesce(initcap(s.last_method), 'Cash')
           else null end as paid_method
    from orders o
    join customers c on c.id = o.customer_id
    left join menus m on m.id = o.menu_id
    left join sums s on s.order_id = o.id
    where o.meal_date between from_date and thru_date
      and o.delivery_status <> 'canceled'
  ),
  visible as (
    select * from base b
    where (mode_f = 'All' or b.mode = mode_f)
      and (campaign_f = 'All' or b.campaign = campaign_f)
      and (coalesce(q,'') = '' or b.customer_name ilike '%'||q||'%' or b.customer_phone like '%'||q||'%')
      and (ctype_f = 'All' or b.customer_type = ctype_f)
      and (tab_f = 'all'
        or (tab_f = 'paid'   and b.paid_method is not null)
        or (tab_f = 'unpaid' and b.paid_method is null))
  ),
  per_cust as (
    select campaign, customer_id, min(customer_name) as name,
           count(*) as count,
           sum(amount) as total,
           coalesce(sum(amount) filter (where paid_method is null), 0) as due
    from visible group by campaign, customer_id
  ),
  cards as (
    select v.campaign as name,
           sum(v.amount) as total,
           coalesce(sum(v.amount) filter (where v.paid_method is null), 0) as due,
           count(*) as order_count,
           count(distinct v.customer_id) as customer_count
    from visible v group by v.campaign
  )
  select coalesce(json_agg(row_to_json(x) order by x.name), '[]'::json)
  from (
    select c.name, c.total, c.due, c.order_count, c.customer_count,
           coalesce((select json_agg(row_to_json(pc) order by pc.due desc, pc.name)
                     from (select customer_id as id, name, count, total, due
                           from per_cust p where p.campaign = c.name) pc), '[]'::json) as customers
    from cards c
  ) x;
$$;

create or replace function payments_driver_rows(
  from_date  date,
  thru_date  date,
  q          text default '',
  mode_f     text default 'All',
  campaign_f text default 'All',
  ctype_f    text default 'All'
)
returns json
language sql
stable
as $$
  with sums as (
    select p.order_id,
           coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash_paid,
           coalesce(sum(p.amount) filter (where p.method = 'upi'), 0)  as upi_paid,
           (array_agg(p.method order by p.recorded_at asc, p.id asc))[count(*)] as last_method
    from payments p
    join orders o on o.id = p.order_id
    where o.meal_date between from_date and thru_date
    group by p.order_id
  ),
  -- Drivers read `scoped`, NOT `visible`: the paid/unpaid tab narrows the
  -- customer list, it does not change what a rider is holding.
  scoped as (
    select o.id, o.order_no, o.meal_date, initcap(o.meal_type) as slot,
      o.customer_id, c.name as customer_name, c.phone as customer_phone,
      coalesce(m.title,'—') as campaign, o.total as amount, o.rider_id,
      case o.payment_term_snapshot
        when 'weekly' then 'Weekly' when 'monthly' then 'Monthly' else 'Per order' end as customer_type,
      case when o.payment_status = 'received'
             and coalesce(s.cash_paid, 0) = 0
             and coalesce(s.upi_paid, 0) > 0 then 'UPI'
           when o.payment_status in ('cod','received','handover') then 'Cash'
           when o.payment_term_snapshot = 'cod' then 'Cash' else 'UPI' end as mode,
      case when o.payment_status = 'paid' then coalesce(initcap(s.last_method),'UPI')
           when o.payment_status in ('received','handover') then coalesce(initcap(s.last_method),'Cash')
           else null end as paid_method,
      coalesce(s.cash_paid,0) as cash_paid, coalesce(s.upi_paid,0) as upi_paid,
      coalesce((select string_agg(oi.quantity || '× ' || oi.label, ', ')
                from order_items oi where oi.order_id = o.id), '') as items
    from orders o
    join customers c on c.id = o.customer_id
    left join menus m on m.id = o.menu_id
    left join sums s on s.order_id = o.id
    where o.meal_date between from_date and thru_date
      and o.delivery_status <> 'canceled'
      and o.rider_id is not null
  ),
  f as (
    select * from scoped s
    where (mode_f = 'All' or s.mode = mode_f)
      and (campaign_f = 'All' or s.campaign = campaign_f)
      and (coalesce(q,'') = '' or s.customer_name ilike '%'||q||'%' or s.customer_phone like '%'||q||'%')
      and (ctype_f = 'All' or s.customer_type = ctype_f)
  ),
  -- Per (driver, day), so a surplus on one day cannot cancel another day's
  -- shortfall — the same rule settlement_overview() enforces.
  day_cash as (
    select rider_id, meal_date, sum(cash_paid) as cash
    from f where cash_paid > 0 group by rider_id, meal_date
  ),
  day_settled as (
    select d.rider_id, d.meal_date, d.cash,
           least(coalesce(h.handed,0), d.cash) as handed
    from day_cash d
    left join (select rider_id, meal_date, sum(amount) as handed
               from cash_handovers where meal_date between from_date and thru_date
               group by rider_id, meal_date) h
      on h.rider_id = d.rider_id and h.meal_date = d.meal_date
  )
  select coalesce(json_agg(row_to_json(x) order by x.pending desc, x.name), '[]'::json)
  from (
    select r.id, r.name, r.phone,
      coalesce(sum(f.cash_paid), 0) as cash,
      coalesce(sum(f.upi_paid), 0)  as upi,
      coalesce((select sum(ds.handed) from day_settled ds where ds.rider_id = r.id), 0) as handed,
      coalesce((select sum(ds.cash - ds.handed) from day_settled ds where ds.rider_id = r.id), 0) as pending,
      -- Only cash orders are listed: the driver sheet is about money they hold.
      coalesce((select json_agg(row_to_json(o) order by o.meal_date desc)
                from (select * from f where f.rider_id = r.id and f.cash_paid > 0) o), '[]'::json) as orders
    from riders r
    join f on f.rider_id = r.id
    group by r.id, r.name, r.phone
    having sum(f.cash_paid) > 0
  ) x;
$$;

-- ===== 0044_rider_pickup_partner_access.sql =====
-- 0044 · Food X
-- Let chosen riders handle pickup and partner orders from the rider app.
--
-- Pickup orders (the customer collects) and partner orders (Porter etc.) are
-- created with no rider, so until now no rider ever saw them: they were handed
-- over from the admin screens only. A rider with these flags also sees the
-- day's unassigned orders of that kind, and the first action they take on one
-- (deliver, or record money) stamps their rider_id on it. delivery_method is
-- left alone, so the order stays in the Pickup/Partner column of the board,
-- while settlement — which attributes cash by orders.rider_id — counts the
-- money against the rider who actually took it.
--
-- The app tolerates these columns being absent (lib/db/riders.ts), so a deploy
-- landing first simply shows no extra orders.
alter table riders
  add column if not exists can_pickup boolean not null default false,
  add column if not exists can_partner boolean not null default false;

