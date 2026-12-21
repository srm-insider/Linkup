// Shared page setup for logged-in pages that don't load their own data yet
// (Discover, Chat): runs the login check, then mounts the shared navbar with
// the user's name, photo and live pending-request count.
import { supabase } from './supabase.js';
import { requireAuth } from './guard.js';
import { initNavbar } from '../components/navbar.js';

export async function mountAppShell(activePage) {
  const auth = await requireAuth();
  // guard.js has already redirected logged-out or not-onboarded users.
  if (!auth?.profile?.onboarded) return null;

  const [profileResult, pendingResult] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, username, full_name, avatar_url')
      .eq('id', auth.user.id)
      .maybeSingle(),
    supabase
      .from('friend_requests')
      .select('id', { count: 'exact', head: true })
      .eq('receiver_id', auth.user.id)
      .eq('status', 'pending'),
  ]);

  if (profileResult.error) console.error('[app-shell] profile:', profileResult.error.message);
  if (pendingResult.error) console.error('[app-shell] requests:', pendingResult.error.message);

  initNavbar({
    activePage,
    profile: profileResult.data || {},
    pendingRequests: pendingResult.count || 0,
  });

  return { ...auth, profile: profileResult.data || auth.profile };
}
