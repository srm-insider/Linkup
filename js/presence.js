// Linkup — Shared real-time Online Status via Supabase Realtime Presence.
//
// Uses one global Presence channel ('online-users') per browser tab, keyed by user UUID.
// Multiple tabs/devices for the same user are grouped under the same key by Supabase,
// so a user stays online as long as at least one tab remains connected.
//
// Security note: Global Presence broadcasts online user IDs to every subscriber on the
// channel. Filtering indicators to accepted friends in the UI is a display restriction,
// not a security boundary. True friend-only privacy would require Supabase Private
// Channels with Realtime Authorization (RLS on realtime.messages).
import { supabase } from './supabase.js';

const CHANNEL_NAME = 'online-users';

let channel = null;
let currentUserId = null;
let synced = false;
const onlineUsers = new Set();
const listeners = new Set();

function notifyListeners() {
  const snapshot = { onlineUsers, synced };
  listeners.forEach((fn) => fn(snapshot));
}

function syncFromChannel(target) {
  if (!channel || channel !== target) return;
  const state = channel.presenceState();
  onlineUsers.clear();
  Object.entries(state).forEach(([userId, metas]) => {
    if (Array.isArray(metas) && metas.length > 0) {
      onlineUsers.add(userId);
    }
  });
  synced = true;
  notifyListeners();
}

/**
 * Starts announcing the authenticated user's presence and listening for online users.
 * Safe to call repeatedly — avoids duplicate subscriptions for the same user.
 */
export function startPresence(userId) {
  if (!userId) return;
  if (channel && currentUserId === userId) return;
  if (channel) stopPresence();

  currentUserId = userId;
  synced = false;
  onlineUsers.clear();

  const activeChannel = supabase.channel(CHANNEL_NAME, {
    config: {
      presence: {
        key: userId,
      },
    },
  });
  channel = activeChannel;

  activeChannel
    .on('presence', { event: 'sync' }, () => syncFromChannel(activeChannel))
    .subscribe((status) => {
      if (channel !== activeChannel) return;
      if (status === 'SUBSCRIBED') {
        // Re-runs after automatic reconnects, keeping presence tracked.
        activeChannel.track({ online_at: new Date().toISOString() }).catch((err) => {
          console.warn('[presence] track failed:', err?.message || err);
        });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        synced = false;
        onlineUsers.clear();
        notifyListeners();
      }
    });
}

/**
 * Stops announcing presence and removes the Realtime channel cleanly.
 */
export function stopPresence() {
  const old = channel;
  channel = null;
  currentUserId = null;
  synced = false;
  onlineUsers.clear();

  if (old) {
    old.untrack().catch(() => {});
    supabase.removeChannel(old).catch(() => {});
  }
  notifyListeners();
}

/**
 * Returns whether Presence has completed at least one sync on an active subscription.
 */
export function isPresenceSynced() {
  return synced;
}

/**
 * Returns 'online' | 'offline' | null for a given userId.
 * Always returns null when:
 *   - Presence has not synchronized yet (unknown status must not appear offline).
 *   - The user is not in acceptedFriends (strangers and pending requests show nothing).
 */
export function getFriendStatus(userId, acceptedFriends) {
  if (!synced || !userId || !acceptedFriends?.has(userId)) return null;
  return onlineUsers.has(userId) ? 'online' : 'offline';
}

/**
 * Updates a presence indicator element in place without re-rendering parent lists.
 */
export function applyPresenceDot(dot, status) {
  if (!dot) return;
  if (!status) {
    dot.hidden = true;
    dot.classList.remove('is-online', 'is-offline');
    dot.removeAttribute('aria-label');
    dot.removeAttribute('title');
    return;
  }
  const isOnline = status === 'online';
  const label = isOnline ? 'Friend online' : 'Friend offline';
  dot.hidden = false;
  dot.classList.toggle('is-online', isOnline);
  dot.classList.toggle('is-offline', !isOnline);
  dot.setAttribute('aria-label', label);
  dot.title = label;
}

/**
 * Subscribes to presence state changes. Immediately invokes the callback with the
 * current snapshot so late-mounting UI stays in sync.
 * Returns an unsubscribe function.
 */
export function onPresenceChange(fn) {
  listeners.add(fn);
  fn({ onlineUsers, synced });
  return () => listeners.delete(fn);
}

// Sign-out cleanup across every page that loads this module.
supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') {
    stopPresence();
  }
});

// Best-effort untrack when the tab closes or navigates away.
window.addEventListener('pagehide', () => {
  if (channel) {
    channel.untrack().catch(() => {});
  }
});

// Handle browser back-forward cache (bfcache) restoration on mobile/Safari.
window.addEventListener('pageshow', (event) => {
  if (!event.persisted || !currentUserId) return;
  const userId = currentUserId;
  if (channel && channel.state === 'joined') {
    channel.track({ online_at: new Date().toISOString() }).catch(() => {});
  } else {
    stopPresence();
    startPresence(userId);
  }
});
