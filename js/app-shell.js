// Shared page setup for logged-in pages that don't load their own data yet
// (Discover, Chat): runs the login check, then mounts the shared navbar with
// the user's name, photo and live pending-request count.
import { supabase } from './supabase.js';
import { requireAuth } from './guard.js';
import { initNavbar } from '../components/navbar.js';
import { watchIncoming } from './notify.js';

const pendingKey = (userId) => `linkup:pending:${userId}`;

export async function mountAppShell(activePage) {
  const auth = await requireAuth();
  // guard.js has already redirected logged-out or not-onboarded users.
  if (!auth?.profile?.onboarded) return null;

  const profile = auth.profile;
  const cachedPending = Number(sessionStorage.getItem(pendingKey(auth.user.id))) || 0;

  // Show the navbar straight away with the profile guard.js already has,
  // then update the request badge when the live count arrives.
  initNavbar({ activePage, profile, pendingRequests: cachedPending });

  supabase
    .from('friend_requests')
    .select('id', { count: 'exact', head: true })
    .eq('receiver_id', auth.user.id)
    .eq('status', 'pending')
    .then(({ count, error }) => {
      if (error) {
        console.error('[app-shell] requests:', error.message);
        return;
      }
      const pending = count || 0;
      try { sessionStorage.setItem(pendingKey(auth.user.id), String(pending)); } catch { /* ignore */ }
      if (pending !== cachedPending) initNavbar({ activePage, profile, pendingRequests: pending });
    });

  // Alerts for new messages and requests (the chat page alerts for messages itself).
  watchIncoming(auth.user.id, { messages: activePage !== 'chat' });

  return auth;
}
