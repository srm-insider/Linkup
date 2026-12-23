// Pinned to an exact version so browsers can cache it for a year instead of re-checking it.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/+esm';

// Public Supabase project credentials (safe for browser use with RLS enabled).
// Never place the service_role / secret key in frontend code.
const SUPABASE_URL = 'https://pocioexxbcdiivcgzogr.supabase.co';
const SUPABASE_KEY = 'sb_publishable_TJ5OGCbdM1ApRo3Ftwmh1A_QvN-TCBY';

/**
 * Shared Supabase client for all Linkup pages.
 * Load page scripts with <script type="module"> and import { supabase } from './supabase.js'.
 */
export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
  },
});

export default supabase;
