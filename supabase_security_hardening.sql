-- ====================================================================
-- URBAN TROUT - HARDENED PRODUCTION SECURITY RLS (2026-12-08)
-- Fixes app_settings public leak, is_admin_user() LIKE bug, and locks
-- vending_sales_log, vending_expenses, aquarium_stock_log, leads,
-- invoices, customer_balances, live_chat_threads, and farm_visits.
-- Run this entire script in Supabase Dashboard -> SQL Editor!
-- ====================================================================

CREATE OR REPLACE FUNCTION public.is_super_admin_user()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  user_email text;
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN true;
  END IF;

  IF auth.role() = 'authenticated' THEN
    user_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
    IF user_email IN (
      'sofisuhail007@gmail.com',
      'info.urbantrout@gmail.com',
      'founder@urbantrout.in',
      'admin@urbantrout.in'
    ) THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  user_email text;
BEGIN
  IF public.is_super_admin_user() THEN
    RETURN true;
  END IF;

  IF auth.role() = 'authenticated' THEN
    user_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
    IF user_email = '' THEN
      RETURN false;
    END IF;

    IF user_email IN (
      'work.suhail007@gmail.com',
      'worksuhail007@gmail.com'
    ) THEN
      RETURN true;
    END IF;

    -- Exact comma-separated email match (fixes substring LIKE bypass)
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'app_settings') THEN
      IF EXISTS (
        SELECT 1
        FROM public.app_settings
        WHERE key = 'admin_whitelist'
          AND user_email = ANY(
            string_to_array(lower(regexp_replace(coalesce(value, ''), '\s+', '', 'g')), ',')
          )
      ) THEN
        RETURN true;
      END IF;
    END IF;
  END IF;

  RETURN false;
END;
$$;

DO $$
DECLARE
  tbl text;
BEGIN
  -- 1. ORDERS (Admin only; server API routes use service_role)
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'orders') THEN
    ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Public access for orders" ON public.orders;
    DROP POLICY IF EXISTS "Allow select orders" ON public.orders;
    DROP POLICY IF EXISTS "Allow insert orders" ON public.orders;
    DROP POLICY IF EXISTS "Allow update orders" ON public.orders;
    DROP POLICY IF EXISTS "Allow delete orders" ON public.orders;
    DROP POLICY IF EXISTS "Admins and service_role can select orders" ON public.orders;
    DROP POLICY IF EXISTS "Admins and service_role can insert orders" ON public.orders;
    DROP POLICY IF EXISTS "Admins and service_role can update orders" ON public.orders;
    DROP POLICY IF EXISTS "Admins and service_role can delete orders" ON public.orders;

    CREATE POLICY "Admins and service_role can select orders" ON public.orders FOR SELECT USING (public.is_admin_user());
    CREATE POLICY "Admins and service_role can insert orders" ON public.orders FOR INSERT WITH CHECK (public.is_admin_user());
    CREATE POLICY "Admins and service_role can update orders" ON public.orders FOR UPDATE USING (public.is_admin_user()) WITH CHECK (public.is_admin_user());
    CREATE POLICY "Admins and service_role can delete orders" ON public.orders FOR DELETE USING (public.is_admin_user());
  END IF;

  -- 2. CUSTOMERS (Admin read/write; delete super-admin only)
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'customers') THEN
    ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Public access for customers" ON public.customers;
    DROP POLICY IF EXISTS "Allow select customers" ON public.customers;
    DROP POLICY IF EXISTS "Allow insert customers" ON public.customers;
    DROP POLICY IF EXISTS "Allow update customers" ON public.customers;
    DROP POLICY IF EXISTS "Allow delete customers" ON public.customers;
    DROP POLICY IF EXISTS "Admins and service_role can select customers" ON public.customers;
    DROP POLICY IF EXISTS "Admins and service_role can insert customers" ON public.customers;
    DROP POLICY IF EXISTS "Admins and service_role can update customers" ON public.customers;
    DROP POLICY IF EXISTS "Admins and service_role can delete customers" ON public.customers;

    CREATE POLICY "Admins and service_role can select customers" ON public.customers FOR SELECT USING (public.is_admin_user());
    CREATE POLICY "Admins and service_role can insert customers" ON public.customers FOR INSERT WITH CHECK (public.is_admin_user());
    CREATE POLICY "Admins and service_role can update customers" ON public.customers FOR UPDATE USING (public.is_admin_user()) WITH CHECK (public.is_admin_user());
    CREATE POLICY "Admins and service_role can delete customers" ON public.customers FOR DELETE USING (public.is_super_admin_user());
  END IF;

  -- 3. INVENTORY (Public read, Super Admin update/delete)
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'inventory') THEN
    ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Public read inventory" ON public.inventory;
    DROP POLICY IF EXISTS "Admins and service_role can insert inventory" ON public.inventory;
    DROP POLICY IF EXISTS "Admins and service_role can update inventory" ON public.inventory;
    DROP POLICY IF EXISTS "Admins and service_role can delete inventory" ON public.inventory;

    CREATE POLICY "Public read inventory" ON public.inventory FOR SELECT USING (true);
    CREATE POLICY "Admins and service_role can insert inventory" ON public.inventory FOR INSERT WITH CHECK (public.is_super_admin_user());
    CREATE POLICY "Admins and service_role can update inventory" ON public.inventory FOR UPDATE USING (public.is_super_admin_user()) WITH CHECK (public.is_super_admin_user());
    CREATE POLICY "Admins and service_role can delete inventory" ON public.inventory FOR DELETE USING (public.is_super_admin_user());
  END IF;

  -- 4. APP SETTINGS (CRITICAL: Strictly allowlist public keys; NO SELECT USING (true)!)
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'app_settings') THEN
    ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Allow select app_settings" ON public.app_settings;
    DROP POLICY IF EXISTS "Allow insert app_settings" ON public.app_settings;
    DROP POLICY IF EXISTS "Allow update app_settings" ON public.app_settings;
    DROP POLICY IF EXISTS "Public read app_settings" ON public.app_settings;
    DROP POLICY IF EXISTS "Public read non-sensitive app_settings" ON public.app_settings;
    DROP POLICY IF EXISTS "Admins and service_role can manage app_settings" ON public.app_settings;
    DROP POLICY IF EXISTS "Super admins can manage all app_settings" ON public.app_settings;
    DROP POLICY IF EXISTS "Admins can read operational app_settings" ON public.app_settings;

    CREATE POLICY "Public read non-sensitive app_settings"
      ON public.app_settings
      FOR SELECT
      USING (
        key LIKE 'product_meta_%'
        OR key IN (
          'delivery_radius_km',
          'farm_latitude',
          'farm_longitude',
          'farm_address_label',
          'delivery_fee_outside_5km',
          'allow_outside_radius_delivery',
          'max_dispatch_mins',
          'upi_id',
          'primary_phone',
          'alternate_phone',
          'email',
          'google_review_url',
          'google_maps_url',
          'google_reviews_count',
          'google_rating',
          'google_place_id',
          'store_manually_closed',
          'farm_maintenance_active',
          'allow_friday_orders',
          'force_store_open',
          'out_of_stock_manual'
        )
      );

    CREATE POLICY "Admins can read operational app_settings"
      ON public.app_settings
      FOR SELECT
      USING (public.is_admin_user() AND key <> 'google_places_api_key');

    CREATE POLICY "Super admins can manage all app_settings"
      ON public.app_settings
      FOR ALL
      USING (public.is_super_admin_user())
      WITH CHECK (public.is_super_admin_user());
  END IF;

  -- 5. ALL SENSITIVE TABLES: Strict Admin/Service-Role Only
  FOREACH tbl IN ARRAY ARRAY[
    'leads',
    'invoices',
    'customer_balances',
    'vending_sales_log',
    'vending_expenses',
    'aquarium_stock_log',
    'aquarium_mortality_log',
    'live_chat_threads',
    'live_chat_messages',
    'farm_visits',
    'water_parameters',
    'feed_log',
    'tank_stocking',
    'energy_log',
    'vending_sales_entries'
  ] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = tbl) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Public access for %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Allow select %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Allow insert %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Allow update %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Allow delete %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Allow all %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Enable all for %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Public read %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Public insert %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Admins and service_role can select %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Admins and service_role can insert %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Admins and service_role can update %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Admins and service_role can delete %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Admins and service_role can manage %s" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Admins and service_role can manage invoices" ON public.%I', tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Admins and service_role can manage customer_balances" ON public.%I', tbl);

      EXECUTE format(
        'CREATE POLICY "Admins and service_role can manage %s" ON public.%I FOR ALL USING (public.is_admin_user()) WITH CHECK (public.is_admin_user())',
        tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;
