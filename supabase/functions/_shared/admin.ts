import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requiredEnv } from "./http.ts";

export function createAdminClient() {
  return createClient(
    requiredEnv("SUPABASE_URL"),
    requiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}
