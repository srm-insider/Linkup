// T13: Friend requests page.
// Received tab: pending requests sent to me, with Accept / Decline.
// Sent tab: my pending requests, with Cancel.
// Accepting sets status to 'accepted', which makes us friends and unlocks chat.
// The list refreshes live (Supabase Realtime) when a request changes.

import { supabase } from './supabase.js';
import { requireAuth } from './guard.js';
import { initNavbar } from '../components/navbar.js';
import { watchIncoming } from './notify.js';
import { readCache, writeCache } from './cache.js';

const els = {
  tabs: [...document.querySelectorAll('.requests-tab')],
  countReceived: document.getElementById('count-received'),
  countSent: document.getElementById('count-sent'),
  status: document.getElementById('requests-status'),
  loading: document.getElementById('loading-list'),
  panels: {
    received: document.getElementById('panel-received'),
    sent: document.getElementById('panel-sent'),
  },
  lists: {
    received: document.getElementById('list-received'),
    sent: document.getElementById('list-sent'),
  },
  empties: {
    received: document.getElementById('empty-received'),
    sent: document.getElementById('empty-sent'),
  },
  error: document.getElementById('error-state'),
  retry: document.getElementById('retry-btn'),
};

let me = null;                 // my profile row (for the navbar)
let received = [];             // pending requests sent to me
let sent = [];                 // pending requests I sent
const profilesById = new Map();
let activeTab = window.location.hash === '#sent' ? 'sent' : 'received';

init();

async function init() {
  // Tabs work straight away, even while data is still loading.
  setupTabs();
  showTab(activeTab, false);

  const auth = await requireAuth();
  // guard.js has already redirected logged-out or not-onboarded users.
  if (!auth?.user) return;

  // guard.js already loaded the user's own profile, so the navbar can show immediately.
  me = auth.profile || { id: auth.user.id };
  initNavbar({ activePage: 'requests', profile: me, pendingRequests: Number(sessionStorage.getItem(`linkup:pending:${me.id}`)) || 0 });

  // Show last time's requests instantly, then refresh.
  const saved = readCache(me.id, 'requests');
  if (saved?.rows) applyRows(saved.rows);

  await load();
  listenForChanges();
  watchIncoming(me.id, { requests: false }); // this page already shows new requests live
}

// ---------- Loading ----------

async function load() {
  try {
    const { data: rows, error } = await supabase
      .from('friend_requests')
      // Names and photos come back in the same request instead of a second round trip.
      .select(`id, sender_id, receiver_id, status, created_at,
        sender:sender_id (id, username, full_name, avatar_url),
        receiver:receiver_id (id, username, full_name, avatar_url)`)
      .eq('status', 'pending')
      .or(`sender_id.eq.${me.id},receiver_id.eq.${me.id}`)
      .order('created_at', { ascending: false });

    if (error) throw error;

    applyRows(rows);
    writeCache(me.id, 'requests', { rows });
    await loadProfiles(rows.map((r) => (r.sender_id === me.id ? r.receiver_id : r.sender_id)));
  } catch (error) {
    console.error('[requests] Failed to load:', error);
    els.loading.hidden = true;
    Object.values(els.panels).forEach((p) => { p.hidden = true; });
    els.error.hidden = false;
    renderNavbar();
  }
}

function applyRows(rows) {
  rows.forEach((r) => {
    [r.sender, r.receiver].forEach((p) => { if (p?.id) profilesById.set(p.id, p); });
  });
  received = rows.filter((r) => r.receiver_id === me.id);
  sent = rows.filter((r) => r.sender_id === me.id);
  els.error.hidden = true;
  render();
}

// Fetch names and photos for anyone we have not loaded yet.
async function loadProfiles(ids) {
  const missing = [...new Set(ids)].filter((id) => !profilesById.has(id));
  if (missing.length === 0) return;

  const { data, error } = await supabase
    .from('profiles')
    .select('id, username, full_name, avatar_url')
    .in('id', missing);

  if (error) throw error;
  (data || []).forEach((p) => profilesById.set(p.id, p));
}

// ---------- Rendering ----------

function render() {
  els.loading.hidden = true;

  els.countReceived.textContent = received.length;
  els.countSent.textContent = sent.length;

  renderList('received', received);
  renderList('sent', sent);
  showTab(activeTab, false);
  renderNavbar();
}

function renderList(kind, rows) {
  const list = els.lists[kind];
  // Keep cards that are showing an "accepted" message until the user leaves.
  const keep = [...list.querySelectorAll('[data-keep="true"]')];
  const keepIds = new Set(keep.map((li) => li.dataset.id));

  const cards = rows
    .filter((r) => !keepIds.has(String(r.id)))
    .map((r) => (kind === 'received' ? receivedCard(r) : sentCard(r)));

  list.replaceChildren(...keep, ...cards);
  els.empties[kind].hidden = list.children.length > 0;
}

function renderNavbar() {
  try { sessionStorage.setItem(`linkup:pending:${me.id}`, String(received.length)); } catch { /* ignore */ }
  initNavbar({ activePage: 'requests', profile: me, pendingRequests: received.length });
}

function receivedCard(request) {
  const person = profilesById.get(request.sender_id) || { id: request.sender_id };
  const li = cardShell(request, person, `Sent you a request · ${timeAgo(request.created_at)}`);

  const actions = document.createElement('div');
  actions.className = 'request-actions';

  const accept = actionButton('Accept', 'check', 'btn btn-accept');
  accept.setAttribute('aria-label', `Accept friend request from ${displayName(person)}`);
  const decline = actionButton('Decline', 'close', 'btn btn-outline');
  decline.setAttribute('aria-label', `Decline friend request from ${displayName(person)}`);

  accept.addEventListener('click', () => respond(request, person, 'accepted', li, [accept, decline]));
  decline.addEventListener('click', () => respond(request, person, 'declined', li, [accept, decline]));

  actions.append(accept, decline);
  li.append(actions);
  return li;
}

function sentCard(request) {
  const person = profilesById.get(request.receiver_id) || { id: request.receiver_id };
  const li = cardShell(request, person, `Sent ${timeAgo(request.created_at)}`);

  const pending = document.createElement('span');
  pending.className = 'request-pending';
  pending.append(icon('schedule'), document.createTextNode('Pending'));
  li.querySelector('.request-info').append(pending);

  const actions = document.createElement('div');
  actions.className = 'request-actions';
  const cancel = actionButton('Cancel', 'undo', 'btn btn-outline');
  cancel.setAttribute('aria-label', `Cancel friend request to ${displayName(person)}`);
  cancel.addEventListener('click', () => cancelRequest(request, person, li, cancel));
  actions.append(cancel);
  li.append(actions);
  return li;
}

// Shared layout: photo, name (links to their profile), @username, one line of detail.
function cardShell(request, person, detail) {
  const li = document.createElement('li');
  li.className = 'card request-card';
  li.dataset.id = String(request.id);

  const personEl = document.createElement('div');
  personEl.className = 'request-person';
  personEl.append(avatar(person));

  const info = document.createElement('div');
  info.className = 'request-info';

  const name = document.createElement('a');
  name.className = 'request-name';
  name.href = `profile.html?id=${encodeURIComponent(person.id)}`;
  name.textContent = displayName(person);

  const meta = document.createElement('span');
  meta.className = 'request-meta';
  meta.textContent = person.username ? `@${person.username} · ${detail}` : detail;

  info.append(name, meta);
  personEl.append(info);
  li.append(personEl);
  return li;
}

function avatar(person) {
  const url = safeImageUrl(person.avatar_url);
  if (url) {
    const img = document.createElement('img');
    img.className = 'request-avatar';
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.src = url;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => img.replaceWith(initialsAvatar(person)), { once: true });
    return img;
  }
  return initialsAvatar(person);
}

function initialsAvatar(person) {
  const div = document.createElement('div');
  div.className = 'request-avatar';
  div.setAttribute('aria-hidden', 'true');
  div.textContent = initials(displayName(person));
  return div;
}

function actionButton(label, iconName, className) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.append(icon(iconName), document.createTextNode(label));
  return button;
}

function icon(name) {
  const span = document.createElement('span');
  span.className = 'material-symbols-outlined';
  span.setAttribute('aria-hidden', 'true');
  span.textContent = name;
  return span;
}

// ---------- Actions ----------

// While an Accept / Decline / Cancel is in flight, realtime reloads wait,
// so the card the user is working with is not rebuilt underneath them.
let actionsInFlight = 0;
let reloadWanted = false;

function startAction() {
  actionsInFlight += 1;
}

function endAction() {
  actionsInFlight -= 1;
  if (actionsInFlight === 0 && reloadWanted) {
    reloadWanted = false;
    load();
  }
}

// Accept or decline. Only the receiver may do this (enforced by the database).
async function respond(request, person, status, li, buttons) {
  startAction();
  setBusy(buttons, true, status === 'accepted' ? 'Accepting…' : 'Declining…');
  clearCardError(li);

  try {
    const { data, error } = await supabase
      .from('friend_requests')
      .update({ status })
      .eq('id', request.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (error || !data) {
      // No row back means it was cancelled or already answered.
      console.error('[requests] Could not update request:', error);
      setBusy(buttons, false);
      showCardError(li, error ? 'Something went wrong. Please try again.' : 'This request is no longer available.');
      if (!error) reloadWanted = true;
      return;
    }

    received = received.filter((r) => r.id !== request.id);

    if (status === 'accepted') {
      // Keep the card with a "now friends" message, and move focus to its Message link.
      li.dataset.keep = 'true';
      const message = acceptedMessage(person);
      li.querySelector('.request-actions').replaceWith(message);
      message.querySelector('a').focus();
      announce(`You and ${displayName(person)} are now friends.`);
    } else {
      removeCard(li, 'received');
      announce(`Declined the request from ${displayName(person)}.`);
    }

    els.countReceived.textContent = received.length;
    els.empties.received.hidden = els.lists.received.children.length > 0;
    renderNavbar();
  } finally {
    endAction();
  }
}

async function cancelRequest(request, person, li, button) {
  startAction();
  setBusy([button], true, 'Cancelling…');
  clearCardError(li);

  try {
    const { error } = await supabase
      .from('friend_requests')
      .delete()
      .eq('id', request.id)
      .eq('status', 'pending');

    if (error) {
      console.error('[requests] Could not cancel request:', error);
      setBusy([button], false);
      showCardError(li, 'Could not cancel. Please try again.');
      return;
    }

    sent = sent.filter((r) => r.id !== request.id);
    removeCard(li, 'sent');
    els.countSent.textContent = sent.length;
    els.empties.sent.hidden = els.lists.sent.children.length > 0;
    announce(`Cancelled your request to ${displayName(person)}.`);
  } finally {
    endAction();
  }
}

// Remove a card without losing keyboard focus: move it to the next card's
// first button, else the previous card's, else the active tab.
function removeCard(li, kind) {
  const neighbour = li.nextElementSibling || li.previousElementSibling;
  li.remove();
  const target = neighbour?.querySelector('button, a') ||
    els.tabs.find((tab) => tab.dataset.tab === kind);
  target?.focus();
}

function acceptedMessage(person) {
  const p = document.createElement('p');
  p.className = 'request-done';
  const text = document.createElement('span');
  text.className = 'request-done-text';
  text.append(icon('celebration'), document.createTextNode('You are now friends'));
  p.append(text);

  const chat = document.createElement('a');
  chat.className = 'btn btn-primary';
  chat.href = `chat.html?id=${encodeURIComponent(person.id)}`;
  chat.append(icon('chat'), document.createTextNode('Message'));
  p.append(chat);
  return p;
}

function setBusy(buttons, busy, label) {
  // Screen readers hear the button's aria-label, so announce the loading text too.
  if (busy && label) announce(label);
  buttons.forEach((b) => {
    b.disabled = busy;
    b.setAttribute('aria-busy', String(busy));
    if (busy) {
      b.dataset.label = b.lastChild.textContent;
      if (label && b === buttons[0]) b.lastChild.textContent = label;
    } else if (b.dataset.label) {
      b.lastChild.textContent = b.dataset.label;
    }
  });
}

function showCardError(li, message) {
  const p = document.createElement('p');
  p.className = 'request-error';
  p.setAttribute('role', 'alert');
  p.textContent = message;
  li.append(p);
}

function clearCardError(li) {
  li.querySelector('.request-error')?.remove();
}

function announce(message) {
  els.status.classList.remove('is-error');
  els.status.textContent = message;
}

// ---------- Tabs ----------

function setupTabs() {
  els.tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => showTab(tab.dataset.tab, true));
    // Arrow keys move between tabs; Home / End jump to the first / last tab.
    tab.addEventListener('keydown', (event) => {
      const last = els.tabs.length - 1;
      const targets = {
        ArrowRight: index === last ? 0 : index + 1,
        ArrowLeft: index === 0 ? last : index - 1,
        Home: 0,
        End: last,
      };
      if (!(event.key in targets)) return;
      event.preventDefault();
      const next = els.tabs[targets[event.key]];
      showTab(next.dataset.tab, true);
      next.focus();
    });
  });
}

function showTab(name, updateHash) {
  activeTab = name;
  els.tabs.forEach((tab) => {
    const selected = tab.dataset.tab === name;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  Object.entries(els.panels).forEach(([key, panel]) => {
    panel.hidden = key !== name || !els.error.hidden;
  });
  if (updateHash) history.replaceState(null, '', name === 'sent' ? '#sent' : '#received');
}

// ---------- Realtime ----------

// Reload when a request to or from me is created, answered or cancelled.
function listenForChanges() {
  let timer = null;
  const reload = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // Wait until the user's own action has finished (see startAction / endAction).
      if (actionsInFlight > 0) {
        reloadWanted = true;
      } else {
        load();
      }
    }, 300);
  };

  // Supabase cannot filter DELETE events (they only carry the row id), so listen to
  // all deletes and reload only when the deleted request is one shown on this page.
  const onDelete = (payload) => {
    const id = payload.old?.id;
    if ([...received, ...sent].some((r) => r.id === id)) reload();
  };

  supabase
    .channel(`requests-${me.id}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'friend_requests', filter: `receiver_id=eq.${me.id}` }, reload)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'friend_requests', filter: `receiver_id=eq.${me.id}` }, reload)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'friend_requests', filter: `sender_id=eq.${me.id}` }, reload)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'friend_requests', filter: `sender_id=eq.${me.id}` }, reload)
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'friend_requests' }, onDelete)
    .subscribe();
}

els.retry.addEventListener('click', () => {
  els.error.hidden = true;
  els.loading.hidden = false;
  load();
});

// ---------- Helpers ----------

function displayName(person) {
  return person.full_name || person.username || 'Linkup user';
}

function initials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || '?';
}

function timeAgo(iso) {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

// Only allow normal web links for photos.
function safeImageUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}
