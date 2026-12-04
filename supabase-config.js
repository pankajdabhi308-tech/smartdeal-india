/* SmartDeal India — Supabase browser client.
   Only the public publishable key belongs here. Never expose service_role/secret keys.
   Load @supabase/supabase-js before this file. */
(function () {
  "use strict";

  window.SMARTDEAL_SUPABASE_URL = "https://qqkhbhiacrieqzyhqwyc.supabase.co";
  window.SMARTDEAL_SUPABASE_KEY = "sb_publishable_l_eyFDL52Pc5HpJPaXXpQQ_H2d9aaDS";

  // Reuse an existing client if this config is included more than once.
  if (window.smartDealSupabase) {
    window.smartDealSupabaseReady = Promise.resolve(window.smartDealSupabase);
    return;
  }

  const sdk = window.supabase;
  if (!sdk || typeof sdk.createClient !== "function") {
    const error = new Error("Supabase JavaScript SDK did not load. Please refresh the page.");
    window.smartDealSupabaseReady = Promise.reject(error);
    console.error(error);
    return;
  }

  window.smartDealSupabase = sdk.createClient(
    window.SMARTDEAL_SUPABASE_URL,
    window.SMARTDEAL_SUPABASE_KEY,
    {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    }
  );
  window.smartDealSupabaseReady = Promise.resolve(window.smartDealSupabase);
})();
