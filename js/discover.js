// Linkup — Discover page (T11 design by Rakesh; T12 data wired up).
// Shows every onboarded user except you, sorted by how many hobbies you share,
// and lets you send a friend request. Card buttons follow the request state:
// Add friend → Pending (you sent) / Respond (they sent) / Message (friends).
import { supabase } from './supabase.js';
import { mountAppShell } from './app-shell.js';
import { readCache, writeCache } from './cache.js';
import { getFriendStatus, applyPresenceDot, onPresenceChange } from './presence.js';

const COLORS = ['yellow', 'blue', 'mint', 'coral', 'lavender'];

const els = {
  grid: document.getElementById('grid'),
  loading: document.getElementById('loading'),
  empty: document.getElementById('empty'),
  noPeople: document.getElementById('no-people'),
  error: document.getElementById('error'),
  retry: document.getElementById('retry'),
  search: document.getElementById('search'),
  filters: document.getElementById('filters'),
  status: document.getElementById('discover-status'),
};

let me = null;
let myHobbies = new Set();
let people = [];
// otherUserId → { id, sender_id, receiver_id, status }
const requests = new Map();
let activeFilter = 'all';

// ---------- helpers ----------
function colorFor(id, offset = 0) {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[(h + offset) % COLORS.length];
}

function initials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('') || '?';
}

function safeImageUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function icon(name) {
  const span = el('span', 'material-symbols-outlined', name);
  span.setAttribute('aria-hidden', 'true');
  return span;
}

function announce(message) {
  els.status.textContent = '';
  requestAnimationFrame(() => { els.status.textContent = message; });
}

function acceptedFriendIds() {
  const ids = new Set();
  requests.forEach((r, personId) => {
    if (r.status === 'accepted') ids.add(personId);
  });
  return ids;
}

function updatePresenceIndicators() {
  const accepted = acceptedFriendIds();
  els.grid.querySelectorAll('[data-presence-id]').forEach((dot) => {
    applyPresenceDot(dot, getFriendStatus(dot.dataset.presenceId, accepted));
  });
}

function relationFor(personId) {
  const r = requests.get(personId);
  if (!r) return 'add';
  if (r.status === 'accepted') return 'friends';
  if (r.status === 'pending') return r.sender_id === me.id ? 'sent' : 'received';
  return 'add'; // declined: you can try again
}

// ---------- states ----------
function showState(state) {
  els.loading.hidden = state !== 'loading';
  els.error.hidden = state !== 'error';
  els.grid.hidden = state !== 'ready';
  els.grid.setAttribute('aria-busy', String(state === 'loading'));
  if (state !== 'ready') {
    els.empty.hidden = true;
    els.noPeople.hidden = true;
  }
}

// ---------- rendering ----------
function actionFor(person) {
  const relation = relationFor(person.id);
  const name = person.full_name || person.username || 'this person';

  if (relation === 'friends') {
    const link = el('a', 'friend-btn friend-btn--friends');
    link.href = `chat.html?id=${encodeURIComponent(person.id)}`;
    link.append(icon('chat_bubble'), 'Message');
    link.setAttribute('aria-label', `Message ${name}`);
    return link;
  }
  if (relation === 'sent') {
    const pending = el('div', 'friend-btn friend-btn--pending');
    pending.append(icon('schedule'), 'Pending');
    return pending;
  }
  if (relation === 'received') {
    const link = el('a', 'friend-btn friend-btn--respond');
    link.href = 'requests.html';
    link.append(icon('mark_email_unread'), 'Respond to request');
    link.setAttribute('aria-label', `Respond to ${name}'s friend request`);
    return link;
  }
  const button = el('button', 'friend-btn friend-btn--add');
  button.type = 'button';
  button.dataset.action = 'add';
  button.dataset.id = person.id;
  button.append(icon('person_add'), 'Add friend');
  button.setAttribute('aria-label', `Add ${name} as a friend`);
  return button;
}

function cardFor(person) {
  const shared = person.hobbies.filter((h) => myHobbies.has(h));
  const others = person.hobbies.filter((h) => !myHobbies.has(h));
  const name = person.full_name || person.username || 'Linkup user';

  const card = el('article', 'user-card');
  card.dataset.id = person.id;
  card.dataset.interests = person.hobbies.map((h) => h.toLowerCase()).join('|');
  card.dataset.search = `${name} @${person.username || ''} ${person.hobbies.join(' ')}`.toLowerCase();

  const banner = el('div', 'user-card__banner');
  banner.style.background = `var(--linkup-${colorFor(person.id)})`;
  if (shared.length) banner.append(el('span', 'common', `${shared.length} in common`));

  const body = el('div', 'user-card__body');

  const avatarColor = colorFor(person.id, 2);
  const avatar = el('span', `avatar avatar--lg${avatarColor === 'blue' ? ' avatar--on-blue' : ''}`);
  avatar.style.background = `var(--linkup-${avatarColor})`;
  const photo = safeImageUrl(person.avatar_url);
  if (photo) {
    const img = el('img');
    img.referrerPolicy = 'no-referrer'; // Google photos refuse many hotlinked requests otherwise
    img.decoding = 'async';
    img.src = photo;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => { img.remove(); avatar.textContent = initials(name); });
    avatar.append(img);
  } else {
    avatar.textContent = initials(name);
  }
  avatar.setAttribute('aria-hidden', 'true');

  const avatarWrap = el('div', 'user-card__avatar-wrap');
  const presenceDot = el('span', 'presence-dot presence-dot--lg');
  presenceDot.dataset.presenceId = person.id;
  presenceDot.setAttribute('role', 'img');
  applyPresenceDot(presenceDot, getFriendStatus(person.id, acceptedFriendIds()));
  avatarWrap.append(avatar, presenceDot);

  const who = el('div');
  const nameLink = el('a', 'user-card__name-link');
  nameLink.href = `profile.html?id=${encodeURIComponent(person.id)}`;
  nameLink.append(el('h2', 'user-card__name', name));
  who.append(nameLink);
  if (person.username) who.append(el('p', 'user-card__handle', `@${person.username}`));

  body.append(avatarWrap, who);
  if (person.bio) body.append(el('p', 'user-card__bio', person.bio));

  const tags = el('div', 'tags');
  [...shared, ...others].slice(0, 6).forEach((hobby) => {
    const tag = el('span', shared.includes(hobby) ? 'tag tag--shared' : 'tag', hobby);
    if (shared.includes(hobby)) tag.title = 'You both like this';
    tags.append(tag);
  });
  if (tags.childElementCount) body.append(tags);

  const favs = [person.fav_movie && `Movie: ${person.fav_movie}`, person.fav_song && `Song: ${person.fav_song}`]
    .filter(Boolean)
    .join(' · ');
  if (favs) body.append(el('p', 'user-card__favs', favs));

  const footer = el('footer', 'user-card__footer');
  footer.append(actionFor(person));
  body.append(footer);

  card.append(banner, body);
  return card;
}

function renderFilters() {
  const counts = new Map();
  people.forEach((p) => p.hobbies.forEach((h) => counts.set(h, (counts.get(h) || 0) + 1)));
  // Your own hobbies first, then the most common ones.
  const hobbies = [...counts.keys()].sort((a, b) =>
    (myHobbies.has(b) - myHobbies.has(a)) || (counts.get(b) - counts.get(a)) || a.localeCompare(b));
  if (activeFilter !== 'all' && !counts.has(activeFilter)) activeFilter = 'all';

  const make = (value, label, color) => {
    const chip = el('button', `filter${value === activeFilter ? ' is-active' : ''}`, label);
    chip.type = 'button';
    chip.dataset.filter = value;
    if (color) chip.dataset.color = color;
    chip.setAttribute('aria-pressed', String(value === activeFilter));
    return chip;
  };
  els.filters.replaceChildren(
    make('all', 'All'),
    ...hobbies.slice(0, 10).map((h, i) => make(h, h, COLORS[i % COLORS.length])),
  );
}

function render() {
  els.grid.replaceChildren(...people.map(cardFor));
  els.noPeople.hidden = people.length > 0;
  renderFilters();
  applyFilters();
}

function applyFilters() {
  const q = els.search.value.trim().toLowerCase();
  let visible = 0;
  els.grid.querySelectorAll('.user-card').forEach((card) => {
    const matchesChip = activeFilter === 'all' || card.dataset.interests.split('|').includes(activeFilter.toLowerCase());
    const matchesSearch = !q || card.dataset.search.includes(q);
    card.hidden = !(matchesChip && matchesSearch);
    if (!card.hidden) visible++;
  });
  els.empty.hidden = visible > 0 || people.length === 0;
}

function updateCard(personId) {
  const card = els.grid.querySelector(`.user-card[data-id="${CSS.escape(personId)}"]`);
  const person = people.find((p) => p.id === personId);
  if (!card || !person) return;
  card.querySelector('.user-card__footer').replaceChildren(actionFor(person));
  const dot = card.querySelector('[data-presence-id]');
  applyPresenceDot(dot, getFriendStatus(personId, acceptedFriendIds()));
}

// ---------- data ----------
async function loadRequests() {
  const { data, error } = await supabase
    .from('friend_requests')
    .select('id, sender_id, receiver_id, status')
    .or(`sender_id.eq.${me.id},receiver_id.eq.${me.id}`);
  if (error) throw error;
  requests.clear();
  data.forEach((r) => requests.set(r.sender_id === me.id ? r.receiver_id : r.sender_id, r));
}

// quiet: the page is already showing saved data, so refresh without the skeleton or error screen.
async function load({ quiet = false } = {}) {
  if (!quiet) showState('loading');
  try {
    const [mine, others] = await Promise.all([
      supabase.from('profiles').select('hobbies').eq('id', me.id).maybeSingle(),
      supabase
        .from('profiles')
        .select('id, username, full_name, avatar_url, bio, hobbies, fav_movie, fav_song')
        .eq('onboarded', true)
        .neq('id', me.id)
        .order('created_at', { ascending: false })
        .limit(200),
      loadRequests(),
    ]);
    if (mine.error) throw mine.error;
    if (others.error) throw others.error;

    myHobbies = new Set(mine.data?.hobbies || []);
    people = (others.data || []).map((p) => ({ ...p, hobbies: Array.isArray(p.hobbies) ? p.hobbies : [] }));
    const sharedCount = (p) => p.hobbies.filter((h) => myHobbies.has(h)).length;
    people.sort((a, b) => sharedCount(b) - sharedCount(a));

    showState('ready');
    render();
    writeCache(me.id, 'discover', { myHobbies: [...myHobbies], people, requests: [...requests.entries()] });
  } catch (err) {
    console.error('[discover] load failed:', err.message || err);
    if (!quiet) showState('error');
  }
}

// Show what this page showed last time, straight away. Returns true if there was anything.
function showSaved() {
  const saved = readCache(me.id, 'discover');
  if (!saved?.people) return false;
  myHobbies = new Set(saved.myHobbies || []);
  people = saved.people;
  requests.clear();
  (saved.requests || []).forEach(([id, r]) => requests.set(id, r));
  showState('ready');
  render();
  return true;
}

async function addFriend(button) {
  const personId = button.dataset.id;
  const person = people.find((p) => p.id === personId);
  const name = person?.full_name || person?.username || 'them';

  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.replaceChildren(icon('hourglass_top'), 'Sending…');

  try {
    // A declined request blocks a new one for the same pair; clear it first.
    const old = requests.get(personId);
    if (old && old.status === 'declined') {
      const { error } = await supabase.from('friend_requests').delete().eq('id', old.id);
      if (error) throw error;
      requests.delete(personId);
    }

    const { data, error } = await supabase
      .from('friend_requests')
      .insert({ sender_id: me.id, receiver_id: personId })
      .select('id, sender_id, receiver_id, status')
      .single();

    if (error) {
      // 23505 = a request between you two already exists (maybe they just sent one).
      if (error.code === '23505') {
        await loadRequests();
        updateCard(personId);
        announce(`You and ${name} already have a request. Check your Requests page.`);
        return;
      }
      throw error;
    }

    requests.set(personId, data);
    updateCard(personId);
    announce(`Friend request sent to ${name}.`);
  } catch (err) {
    console.error('[discover] add friend failed:', err.message || err);
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.replaceChildren(icon('person_add'), 'Try again');
    announce(`Couldn't send the request to ${name}. Please try again.`);
  }
}

// Keep card buttons in step when someone accepts, declines or sends you a request.
let refreshTimer = null;
function refreshRequestsSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    try {
      await loadRequests();
      people.forEach((p) => updateCard(p.id));
    } catch (err) {
      console.error('[discover] refresh failed:', err.message || err);
    }
  }, 300);
}

function listenForChanges() {
  const table = { schema: 'public', table: 'friend_requests' };
  supabase
    .channel(`discover-${me.id}`)
    .on('postgres_changes', { event: '*', ...table, filter: `receiver_id=eq.${me.id}` }, refreshRequestsSoon)
    .on('postgres_changes', { event: '*', ...table, filter: `sender_id=eq.${me.id}` }, refreshRequestsSoon)
    .on('postgres_changes', { event: 'DELETE', ...table }, (payload) => {
      if ([...requests.values()].some((r) => r.id === payload.old?.id)) refreshRequestsSoon();
    })
    .subscribe();
}

// ---------- events ----------
els.grid.addEventListener('click', (e) => {
  const button = e.target.closest('[data-action="add"]');
  if (button && !button.disabled) addFriend(button);
});

els.filters.addEventListener('click', (e) => {
  const chip = e.target.closest('.filter');
  if (!chip) return;
  activeFilter = chip.dataset.filter;
  els.filters.querySelectorAll('.filter').forEach((c) => {
    const on = c === chip;
    c.classList.toggle('is-active', on);
    c.setAttribute('aria-pressed', String(on));
  });
  applyFilters();
});

els.search.addEventListener('input', applyFilters);
els.retry.addEventListener('click', load);

// ---------- start ----------
(async function init() {
  showState('loading');
  const auth = await mountAppShell('discover');
  if (!auth) return; // guard.js is redirecting
  me = auth.user;
  onPresenceChange(updatePresenceIndicators);
  const hadSaved = showSaved();
  await load({ quiet: hadSaved });
  listenForChanges();
})();
