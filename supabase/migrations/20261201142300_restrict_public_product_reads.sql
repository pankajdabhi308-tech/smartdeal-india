-- Restrict public product reads to active catalogue rows.
-- Admins retain access to all rows through the existing is_admin() helper.
-- Rollback: drop the two policies below and recreate the prior
-- "Enable read access for all users" policy with USING (true).

DROP POLICY IF EXISTS "Enable read access for all users" ON public.products;

CREATE POLICY "Public can read active products"
ON public.products
FOR SELECT
TO anon, authenticated
USING (is_active IS TRUE);

CREATE POLICY "Admins can read all products"
ON public.products
FOR SELECT
TO authenticated
USING ((SELECT public.is_admin()));
