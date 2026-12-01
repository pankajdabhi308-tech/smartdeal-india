-- Keep SELECT policies non-overlapping by role while preserving admin access.
DROP POLICY IF EXISTS "Public can read active products" ON public.products;
DROP POLICY IF EXISTS "Admins can read all products" ON public.products;

CREATE POLICY "Anon can read active products"
ON public.products
FOR SELECT
TO anon
USING (is_active IS TRUE);

CREATE POLICY "Authenticated can read active products or admin all"
ON public.products
FOR SELECT
TO authenticated
USING (is_active IS TRUE OR (SELECT public.is_admin()));

