// Linkup — message and friend-request alerts.
// - While Linkup is open in a background tab: a browser notification (after the user turns them on with the bell).
// - While Linkup is open on another page: a small pop-up at the bottom of the screen.
// - The tab title shows how many alerts arrived while the tab was hidden, e.g. "(2) Linkup".
// Alerts need Linkup open in at least one tab; closed-browser push would need a server (see README).
// iPhone/iPad Safari has no notifications in a normal tab (only for Home Screen web apps with push),
// so there the bell shows as unavailable and the in-page pop-ups still work.
import { supabase } from './supabase.js';

const PREF_KEY = 'linkup:notifications';
let watching = false;
let hiddenCount = 0;
const baseTitle = document.title;
const listeners = new Set();

// Android Chrome only allows notifications through a service worker, so register one.
// Desktop browsers can use either; the worker also lets a tapped notification open the right chat.
let workerReady = null;
if ('serviceWorker' in navigator && window.isSecureContext) {
  workerReady = navigator.serviceWorker
    .register(new URL('../sw.js', import.meta.url), { scope: new URL('../', import.meta.url).pathname })
    .then(() => navigator.serviceWorker.ready)
    .catch((error) => {
      console.warn('[notify] service worker not available:', error.message);
      return null;
    });
}

async function showSystemNotification(title, { body, tag, url }) {
  const registration = workerReady ? await workerReady : null;
  if (registration?.showNotification) {
    await registration.showNotification(title, {
      body,
      tag,
      data: { url },
      renotify: Boolean(tag),
      icon: new URL('../icons/icon-192.png', import.meta.url).href,
    });
    return;
  }
  // Older desktop browsers without service workers.
  const n = new Notification(title, { body, tag, icon: new URL('../icons/icon-192.png', import.meta.url).href });
  n.addEventListener('click', () => {
    window.focus();
    if (url && !location.href.endsWith(url)) location.href = url;
    n.close();
  });
}

export function notificationsSupported() {
  return 'Notification' in window;
}

/** 'on' | 'off' | 'blocked' | 'unsupported' */
export function notificationState() {
  if (!notificationsSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission === 'granted' && localStorage.getItem(PREF_KEY) !== 'off') return 'on';
  return 'off';
}

export function onNotificationStateChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emitState() {
  listeners.forEach((fn) => fn(notificationState()));
}

/** Turns browser notifications on or off. Must be called from a click. */
export async function toggleNotifications() {
  if (!notificationsSupported()) return 'unsupported';
  if (notificationState() === 'on') {
    localStorage.setItem(PREF_KEY, 'off');
  } else {
    if (Notification.permission === 'default') await Notification.requestPermission();
    if (Notification.permission === 'granted') localStorage.setItem(PREF_KEY, 'on');
  }
  emitState();
  return notificationState();
}

// ---------- showing an alert ----------
function toastRegion() {
  let region = document.getElementById('linkup-toasts');
  if (!region) {
    region = document.createElement('div');
    region.id = 'linkup-toasts';
    region.className = 'linkup-toasts';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    document.body.append(region);
  }
  return region;
}

function showToast({ title, body, url }) {
  const toast = document.createElement('a');
  toast.className = 'linkup-toast';
  toast.href = url;
  const icon = document.createElement('span');
  icon.className = 'material-symbols-outlined';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = 'notifications';
  const text = document.createElement('span');
  text.className = 'linkup-toast-text';
  const strong = document.createElement('strong');
  strong.textContent = title;
  const small = document.createElement('span');
  small.textContent = body;
  text.append(strong, small);
  toast.append(icon, text);
  toastRegion().append(toast);
  setTimeout(() => {
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 250);
  }, 5000);
}

/**
 * Shows one alert: a browser notification if the tab is hidden (and notifications are on),
 * otherwise an in-page pop-up.
 */
export function alertUser({ title, body, url, tag }) {
  const preview = body.length > 90 ? `${body.slice(0, 87)}…` : body;

  if (document.hidden) {
    hiddenCount += 1;
    document.title = `(${hiddenCount}) ${baseTitle}`;
    if (notificationState() === 'on') {
      showSystemNotification(title, { body: preview, tag, url: new URL(url, location.href).href })
        .catch((error) => {
          // Never lose the alert: fall back to the in-page pop-up.
          console.warn('[notify] could not show notification:', error.message);
          showToast({ title, body: preview, url });
        });
    }
    return;
  }
  showToast({ title, body: preview, url });
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    hiddenCount = 0;
    document.title = baseTitle;
  }
});

// ---------- watching for new messages and requests ----------
async function nameOf(userId) {
  const { data } = await supabase.from('profiles').select('full_name, username').eq('id', userId).maybeSingle();
  return data?.full_name || data?.username || 'Someone';
}

/**
 * Listens for new messages and friend requests sent to this user and alerts them.
 * The chat page handles its own message alerts (it knows which chat is open), so it passes messages: false.
 */
export function watchIncoming(userId, { messages = true, requests = true } = {}) {
  if (watching || !userId) return;
  watching = true;

  const pagesUrl = (page) => new URL(`../pages/${page}`, import.meta.url).href;
  const channel = supabase.channel(`alerts-${userId}`);

  if (messages) {
    channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `receiver_id=eq.${userId}` }, async ({ new: msg }) => {
      const name = await nameOf(msg.sender_id);
      alertUser({ title: `New message from ${name}`, body: msg.content, url: pagesUrl(`chat.html?id=${encodeURIComponent(msg.sender_id)}`), tag: `msg-${msg.sender_id}` });
    });
  }
  if (requests) {
    channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'friend_requests', filter: `receiver_id=eq.${userId}` }, async ({ new: req }) => {
      if (req.status !== 'pending') return;
      const name = await nameOf(req.sender_id);
      alertUser({ title: 'New friend request', body: `${name} wants to connect with you.`, url: pagesUrl('requests.html'), tag: `req-${req.id}` });
    });
  }
  channel.subscribe();

  // Group messages (only after database/group-chat.sql has been run). Separate channel so a
  // missing table can't stop the alerts above. The database rules only send your groups' messages.
  if (messages) {
    supabase
      .channel(`group-alerts-${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'group_messages' }, async ({ new: msg }) => {
        if (!msg || msg.sender_id === userId) return;
        const [name, group] = await Promise.all([
          nameOf(msg.sender_id),
          supabase.from('groups').select('name').eq('id', msg.group_id).maybeSingle(),
        ]);
        alertUser({
          title: `${name} in ${group.data?.name || 'your group'}`,
          body: msg.content,
          url: pagesUrl(`chat.html?group=${encodeURIComponent(msg.group_id)}`),
          tag: `group-${msg.group_id}`,
        });
      })
      .subscribe();
  }
}
