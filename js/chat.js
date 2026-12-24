// Linkup — Chat page (T14 layout by Anish; T15 real-time messages; group chats).
// Lists your accepted friends and your groups, loads the conversation you pick,
// sends messages to Supabase and shows new ones live through Realtime.
// Open a chat directly with chat.html?id=<friend's user id> or chat.html?group=<group id>.
// Group chat needs database/group-chat.sql; until it has been run, groups stay hidden.
import { supabase } from './supabase.js';
import { mountAppShell } from './app-shell.js';
import { alertUser } from './notify.js';
import { readCache, writeCache } from './cache.js';
import { getFriendStatus, applyPresenceDot, onPresenceChange } from './presence.js';

const friendList = document.getElementById('friend-list');
const search = document.getElementById('friend-search');
const messagesEl = document.getElementById('messages');
const input = document.getElementById('message-input');
const send = document.getElementById('send-button');
const layout = document.getElementById('chat-layout');
const messageForm = document.getElementById('message-form');
const statusChip = document.getElementById('chat-status');
const nameEl = document.getElementById('friend-name');
const usernameEl = document.getElementById('friend-username');
const headerAvatar = document.getElementById('header-avatar');
const headerPresence = document.getElementById('header-presence');
const conversationHeader = document.querySelector('.chat-conversation-header');
const sidebarHeading = document.querySelector('.chat-sidebar-heading');

const MAX_LENGTH = 2000;
const MIN_GROUP_FRIENDS = 2;

let me = null;
let friends = [];             // [{ kind: 'friend', id, full_name, username, avatar_url }]
let groups = [];              // [{ kind: 'group', id, name, created_by, members: [profile] }]
let groupsAvailable = false;  // false until database/group-chat.sql has been run
let selected = null;          // the open friend or group
const conversations = new Map(); // chat key → [message] (fresh from the server)
const savedConversations = new Map(); // chat key → [message] from last visit (shown while loading)
const lastMessage = new Map();   // chat key → newest message
const unread = new Set();        // chat keys with new messages you haven't opened
const seenIds = new Set();       // "d:<id>" / "g:<id>" already shown (dedupe realtime vs. insert)
let loadingConversation = null;

// A chat key is the friend's id for direct chats and "g:<group id>" for groups.
const keyOf = (item) => (item.kind === 'group' ? `g:${item.id}` : item.id);
const keyOfMessage = (msg) => (msg.group_id ? `g:${msg.group_id}` : otherId(msg));
const seenKey = (msg) => `${msg.group_id ? 'g' : 'd'}:${msg.id}`;

// Typing dots: direct chats use your own "typing-<id>" inbox channel; groups share "typing-g-<id>".
// Broadcast only, nothing is stored.
const typing = new Map();        // chat key → Map(personId → hide timer)
let outbox = null;               // broadcast channel for the open chat
let lastTypingSent = 0;
const TYPING_SEND_EVERY = 2000;
const TYPING_SHOW_FOR = 5000;

// ---------- emoji picker (kept from the T14 layout) ----------
const toolbar = document.createElement('div');
toolbar.className = 'chat-tools';
toolbar.innerHTML = `
  <div id="emoji-picker" class="emoji-picker" hidden></div>
  <div class="chat-tool-buttons">
    <button type="button" class="chat-tool" id="emoji-button" aria-label="Choose emoji" aria-expanded="false" aria-controls="emoji-picker">
      <span class="material-symbols-outlined" aria-hidden="true">mood</span>
    </button>
  </div>
  <p id="send-error" class="chat-send-error" role="alert" hidden></p>`;
messageForm.before(toolbar);

const emojiButton = document.getElementById('emoji-button');
const emojiPicker = document.getElementById('emoji-picker');
const sendError = document.getElementById('send-error');

['😀', '😁', '😂', '🤣', '😊', '😍', '😎', '😭', '😅', '🤔', '😴', '❤️', '🔥', '👀',
  '👍', '🙌', '👋', '🙏', '🎉', '💯', '✨', '🤝', '💪', '🥹'].forEach((emoji) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'emoji-option';
  b.textContent = emoji;
  b.setAttribute('aria-label', `Insert ${emoji}`);
  b.addEventListener('click', () => {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    if (input.value.length - (end - start) + emoji.length > MAX_LENGTH) return;
    input.setRangeText(emoji, start, end, 'end');
    toggleEmoji(false);
    input.focus();
  });
  emojiPicker.append(b);
});

function toggleEmoji(open = emojiPicker.hidden) {
  emojiPicker.hidden = !open;
  emojiButton.setAttribute('aria-expanded', String(open));
}
emojiButton.addEventListener('click', () => toggleEmoji());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !emojiPicker.hidden) toggleEmoji(false); });

// ---------- helpers ----------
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

function displayName(p) {
  if (p?.kind === 'group') return p.name;
  return p?.full_name || p?.username || 'Linkup user';
}

function firstName(p) {
  return displayName(p).split(/\s+/)[0];
}

function safeImageUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function fillAvatar(node, item) {
  node.replaceChildren();
  node.classList.toggle('chat-avatar--group', item?.kind === 'group');
  if (item?.kind === 'group') {
    node.append(icon('groups'));
    return;
  }
  const photo = safeImageUrl(item?.avatar_url);
  if (photo) {
    const img = el('img');
    img.referrerPolicy = 'no-referrer';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = photo;
    img.alt = '';
    img.addEventListener('error', () => { img.remove(); node.textContent = displayName(item).charAt(0).toUpperCase(); });
    node.append(img);
  } else {
    node.textContent = item ? displayName(item).charAt(0).toUpperCase() : '?';
  }
}

function formatTime(iso) {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  return `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`;
}

function otherId(msg) {
  return msg.sender_id === me.id ? msg.receiver_id : msg.sender_id;
}

function personById(id) {
  if (id === me.id) return me.profile;
  return friends.find((f) => f.id === id)
    || groups.flatMap((g) => g.members).find((m) => m.id === id)
    || null;
}

function setStatus(text, live = false) {
  statusChip.textContent = text;
  statusChip.classList.toggle('chat-status-live', live);
}

function emptyState(text, linkText, href) {
  const p = el('p', 'chat-empty', text);
  if (linkText) {
    p.append(' ');
    const a = el('a', null, linkText);
    a.href = href;
    p.append(a);
  }
  return p;
}

function memberSummary(group) {
  const others = group.members.filter((m) => m.id !== me.id).map(firstName);
  if (!others.length) return 'Only you are in this group';
  const shown = others.slice(0, 3).join(', ');
  const more = others.length > 3 ? ` +${others.length - 3}` : '';
  return `You, ${shown}${more} · ${group.members.length} members`;
}

// ---------- chat list (friends + groups) ----------
function renderFriendsLoading() {
  friendList.replaceChildren(...[1, 2, 3].map(() => el('div', 'chat-friend chat-skeleton')));
  friendList.setAttribute('aria-busy', 'true');
}

function typingText(key) {
  const people = typing.get(key);
  if (!people?.size) return null;
  if (!key.startsWith('g:')) return 'typing…';
  const names = [...people.keys()].map((id) => firstName(personById(id) || {}));
  return names.length === 1 ? `${names[0]} is typing…` : `${names.length} people are typing…`;
}

function previewText(item) {
  const last = lastMessage.get(keyOf(item));
  if (!last) return item.kind === 'group' ? memberSummary(item) : 'Start a conversation';
  if (last.sender_id === me.id) return `You: ${last.content}`;
  if (item.kind === 'group') return `${firstName(personById(last.sender_id) || {})}: ${last.content}`;
  return last.content;
}

function acceptedFriendIds() {
  return new Set(friends.map((f) => f.id));
}

function updatePresenceIndicators() {
  const accepted = acceptedFriendIds();
  friendList.querySelectorAll('[data-presence-id]').forEach((dot) => {
    applyPresenceDot(dot, getFriendStatus(dot.dataset.presenceId, accepted));
  });
  if (selected?.kind === 'friend') {
    applyPresenceDot(headerPresence, getFriendStatus(selected.id, accepted));
  } else {
    applyPresenceDot(headerPresence, null);
  }
}

function renderFriends() {
  friendList.removeAttribute('aria-busy');
  const query = search.value.trim().toLowerCase();
  const items = [...friends, ...groups];

  if (!items.length) {
    friendList.replaceChildren(emptyState('No friends yet.', 'Find people on Discover', 'discover.html'));
    return;
  }

  const sorted = items.sort((a, b) => {
    const ta = lastMessage.get(keyOf(a))?.created_at || a.created_at || '';
    const tb = lastMessage.get(keyOf(b))?.created_at || b.created_at || '';
    return tb.localeCompare(ta) || displayName(a).localeCompare(displayName(b));
  });
  const filtered = sorted.filter((item) => {
    const text = item.kind === 'group'
      ? `${item.name} ${item.members.map(displayName).join(' ')}`
      : `${displayName(item)} ${item.username || ''}`;
    return text.toLowerCase().includes(query);
  });

  if (!filtered.length) {
    friendList.replaceChildren(emptyState('No matching chats.'));
    return;
  }

  const accepted = acceptedFriendIds();
  friendList.replaceChildren(...filtered.map((item) => {
    const key = keyOf(item);
    const button = el('button', `chat-friend${item.kind === 'group' ? ' chat-friend--group' : ''}`);
    button.type = 'button';
    button.dataset.id = item.id;
    button.dataset.kind = item.kind;
    button.setAttribute('aria-pressed', String(selected ? keyOf(selected) === key : false));

    const avatar = el('span', 'chat-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    fillAvatar(avatar, item);

    let avatarNode = avatar;
    if (item.kind === 'friend') {
      const wrap = el('span', 'chat-avatar-wrap');
      const dot = el('span', 'presence-dot');
      dot.dataset.presenceId = item.id;
      dot.setAttribute('role', 'img');
      applyPresenceDot(dot, getFriendStatus(item.id, accepted));
      wrap.append(avatar, dot);
      avatarNode = wrap;
    }

    const info = el('span', 'chat-person');
    const name = el('strong', null, displayName(item));
    const typingNow = typingText(key);
    const preview = typingNow ? el('p', 'chat-preview-typing', typingNow) : el('p', null, previewText(item));
    info.append(name, preview);
    button.append(avatarNode, info);

    if (unread.has(key)) {
      const dot = el('span', 'chat-unread');
      dot.setAttribute('aria-label', 'New messages');
      button.append(dot);
      button.classList.add('has-unread');
    }

    button.addEventListener('click', () => openChat(item));
    return button;
  }));
}

// ---------- messages ----------
function bubbleFor(msg) {
  const own = msg.sender_id === me.id;
  const bubble = el('div', `chat-bubble${own ? ' sent' : ''}${msg.pending ? ' is-pending' : ''}`);
  bubble.dataset.id = msg.id;
  if (msg.group_id && !own) {
    bubble.append(el('span', 'chat-sender', displayName(personById(msg.sender_id) || {})));
  }
  bubble.append(el('p', null, msg.content));
  const time = el('time', null, msg.pending ? 'Sending…' : formatTime(msg.created_at));
  if (!msg.pending) time.dateTime = msg.created_at;
  bubble.append(time);
  return bubble;
}

// ---------- icebreakers (local candidate-based engine) ----------
const HOBBY_PROMPTS = {
  coding: {
    shared: [
      { text: "What's a bug that stumped you for way too long and turned out to be ridiculously simple?", angle: 'story' },
      { text: 'Tabs or spaces aside — what language or tool do you genuinely love working in?', angle: 'opinion' },
      { text: "If you had a whole weekend with zero deadlines, what would you build just for fun?", angle: 'hypothetical' },
    ],
    friend: [
      { text: "Working on any fun side projects lately, or mostly trying to survive coursework?", angle: 'story' },
      { text: "What's one app or tool you'd wish someone already built for you?", angle: 'hypothetical' },
    ],
  },
  gaming: {
    shared: [
      { text: "What's a game you've spent an unreasonable amount of time playing?", angle: 'story' },
      { text: 'Which game do you think deserves way more recognition than it gets?', angle: 'opinion' },
      { text: "If you could erase your memory and replay one game for the first time, which one?", angle: 'hypothetical' },
    ],
    friend: [
      { text: "What game are you currently locked into — or still looking for your next obsession?", angle: 'recommendation' },
      { text: 'Are you more of a story-mode marathon person or competitive late-night matches?', angle: 'playful' },
    ],
  },
  music: {
    shared: [
      { text: "What's an artist you could listen to on repeat without getting tired of them?", angle: 'opinion' },
      { text: 'If you had to make a 3-song soundtrack for campus life, what makes the cut?', angle: 'playful' },
      { text: "What's the best song discovery you've stumbled across recently?", angle: 'recommendation' },
    ],
    friend: [
      { text: "Are you a full-album listener or strictly a chaotic playlists person?", angle: 'playful' },
      { text: "Any underrated artist you think more people should have on their radar?", angle: 'recommendation' },
    ],
  },
  movies: {
    shared: [
      { text: "What's a movie ending that still lives rent-free in your head?", angle: 'story' },
      { text: 'Hot take time: what popular movie did you just not get the hype for?', angle: 'opinion' },
      { text: "If we picked a movie night theme right now, what genre are you voting for?", angle: 'playful' },
    ],
    friend: [
      { text: "What's the last movie you watched that you immediately wanted to tell someone about?", angle: 'recommendation' },
      { text: 'Comfort rewatch or something brand new every time?', angle: 'playful' },
    ],
  },
  anime: {
    shared: [
      { text: "Which anime would you hand someone to convince them to watch anime?", angle: 'recommendation' },
      { text: "What's an opening theme you literally refuse to skip?", angle: 'playful' },
      { text: 'Which fictional anime world would you actually survive in?', angle: 'hypothetical' },
    ],
    friend: [
      { text: "Are you watching anything good this season, or working through a backlog?", angle: 'story' },
      { text: "One anime you'd recommend to someone who only watches casually?", angle: 'recommendation' },
    ],
  },
  photography: {
    shared: [
      { text: "What's one photo you've taken that you're still secretly proud of?", angle: 'story' },
      { text: 'Golden hour portraits, street shots, or candid chaos — what do you gravitate toward?', angle: 'opinion' },
      { text: "If you could shoot anywhere in the world for one day, where are you heading?", angle: 'hypothetical' },
    ],
    friend: [
      { text: 'Phone camera magic or do you carry a proper setup around?', angle: 'playful' },
      { text: "What's a spot around town that always photographs well?", angle: 'recommendation' },
    ],
  },
  reading: {
    shared: [
      { text: "What's a book you wish you could read again for the very first time?", angle: 'hypothetical' },
      { text: 'Do you finish every book you start, or shamelessly drop the boring ones?', angle: 'playful' },
      { text: "What's the last book that kept you up way past when you meant to sleep?", angle: 'story' },
    ],
    friend: [
      { text: 'Anything on your nightstand right now that you’d vouch for?', angle: 'recommendation' },
      { text: 'Fiction escape or rabbit-hole non-fiction?', angle: 'opinion' },
    ],
  },
  travel: {
    shared: [
      { text: "What's one trip or place that completely exceeded your expectations?", angle: 'story' },
      { text: 'Planned-to-the-minute itinerary or just land and figure it out?', angle: 'playful' },
      { text: "If you got a surprise 3-day weekend and a free ticket, where are you flying?", angle: 'hypothetical' },
    ],
    friend: [
      { text: "What's at the very top of your travel bucket list right now?", angle: 'opinion' },
      { text: 'Mountains, beach, or chaotic big city energy?', angle: 'playful' },
    ],
  },
  cooking: {
    shared: [
      { text: "What's your signature dish when you actually feel like flexing in the kitchen?", angle: 'story' },
      { text: 'Follow the recipe closely or measure garlic with your heart?', angle: 'playful' },
      { text: "What's a quick comfort meal you'd trust yourself to make at midnight?", angle: 'opinion' },
    ],
    friend: [
      { text: "What's a dish you've nailed recently that surprised even you?", angle: 'story' },
      { text: 'Sweet baking or savoury experiments — which side are you on?', angle: 'playful' },
    ],
  },
  fitness: {
    shared: [
      { text: 'Morning workout crew or late-evening gym sessions?', angle: 'playful' },
      { text: "What's one track that instantly adds 10% energy to a tough workout?", angle: 'recommendation' },
      { text: "What's a fitness goal or PR you've been quietly chasing lately?", angle: 'story' },
    ],
    friend: [
      { text: 'Cardio, lifting, or sports that disguise the cardio?', angle: 'playful' },
      { text: 'Any favourite routine or warm-up you swear by?', angle: 'recommendation' },
    ],
  },
  art: {
    shared: [
      { text: "What kind of art or medium do you lose track of time doing?", angle: 'story' },
      { text: "Who's an artist or illustrator whose style you really admire?", angle: 'recommendation' },
      { text: 'If you could steal any painting or piece for your room, what are you picking?', angle: 'hypothetical' },
    ],
    friend: [
      { text: 'Sketchbook doodles, digital work, or something totally different?', angle: 'opinion' },
      { text: "Do you create best when you have a plan or when you just start messing around?", angle: 'playful' },
    ],
  },
  sports: {
    shared: [
      { text: "What's a match or game moment you still remember watching live?", angle: 'story' },
      { text: 'Do you prefer playing whenever you can or dissecting the matches as a fan?', angle: 'opinion' },
      { text: 'Which sport has the best atmosphere when the crowd is locked in?', angle: 'playful' },
    ],
    friend: [
      { text: 'Which team or sport are you following most closely right now?', angle: 'opinion' },
      { text: 'Pickup game for fun or full competitive mode?', angle: 'playful' },
    ],
  },
  dance: {
    shared: [
      { text: "What's one song that makes it impossible to sit still?", angle: 'playful' },
      { text: 'Choreographed routines or freestyling when the vibe hits?', angle: 'opinion' },
      { text: 'Any performance or rehearsal memory that still makes you smile?', angle: 'story' },
    ],
    friend: [
      { text: 'What dance style do you gravitate toward most right now?', angle: 'opinion' },
      { text: "What's a track you think would be super fun to choreograph?", angle: 'recommendation' },
    ],
  },
  writing: {
    shared: [
      { text: "What's a topic you could accidentally write 2,000 words about?", angle: 'playful' },
      { text: 'Do you write better with total silence or a specific background playlist?', angle: 'opinion' },
      { text: 'If you had to start a blog or newsletter tomorrow, what would it be about?', angle: 'hypothetical' },
    ],
    friend: [
      { text: 'Stories, essays, journals, or chaotic late-night notes app drafts?', angle: 'playful' },
      { text: "Who's a writer whose voice you really like?", angle: 'recommendation' },
    ],
  },
  fashion: {
    shared: [
      { text: "What's the one outfit piece in your closet that always saves the day?", angle: 'story' },
      { text: 'Thrift-store hunting or curating a tight minimal wardrobe?', angle: 'opinion' },
      { text: "What's a trend you secretly hope makes a comeback (or disappears forever)?", angle: 'playful' },
    ],
    friend: [
      { text: "Where do you usually pull style inspiration from?", angle: 'recommendation' },
      { text: 'Comfort-first fits or dressed-up even for a coffee run?', angle: 'playful' },
    ],
  },
};

const GENERAL_ICEBREAKERS = [
  { text: "What's a small thing that unexpectedly made your week better?", angle: 'story' },
  { text: "What's a harmless opinion you'll defend way too seriously?", angle: 'opinion' },
  { text: 'If you could instantly master one random skill overnight, what would it be?', angle: 'hypothetical' },
  { text: "What's the best food spot around campus that more people should know about?", angle: 'recommendation' },
  { text: 'Early bird pretending to be functional, or strictly a night-owl person?', angle: 'playful' },
  { text: "What's a rabbit hole you accidentally fell down recently?", angle: 'story' },
  { text: 'If you had a free afternoon with zero obligations, how would you actually spend it?', angle: 'hypothetical' },
  { text: "What's a show, podcast, or video you've been recommending to everyone lately?", angle: 'recommendation' },
  { text: 'Coffee, chai, or running on pure stubbornness?', angle: 'playful' },
];

// Per-conversation selection memory (in-memory only; no persistence or DB changes).
// Keeps suggestions stable during re-renders, while allowing fresh sets on reopen/refresh.
const icebreakerMemory = new Map(); // friendId → { signature, round, suggestions }

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function cleanHobbies(list) {
  if (!Array.isArray(list)) return [];
  return list.map(cleanText).filter(Boolean);
}

function hashSeed(text) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWith(list, rng) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function tokenSet(text) {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
}

function tooSimilar(a, b) {
  const sa = tokenSet(a);
  const sb = tokenSet(b);
  if (!sa.size || !sb.size) return a.toLowerCase() === b.toLowerCase();
  let overlap = 0;
  sa.forEach((word) => { if (sb.has(word)) overlap += 1; });
  const union = sa.size + sb.size - overlap;
  return overlap / union >= 0.6;
}

function profileSignature(myProfile, friendProfile) {
  return JSON.stringify({
    mh: cleanHobbies(myProfile?.hobbies).map((h) => h.toLowerCase()).sort(),
    fh: cleanHobbies(friendProfile?.hobbies).map((h) => h.toLowerCase()).sort(),
    fm: cleanText(friendProfile?.fav_movie).toLowerCase(),
    fs: cleanText(friendProfile?.fav_song).toLowerCase(),
  });
}

function buildIcebreakerPool(myProfile, friendProfile) {
  const pool = [];
  const seenText = new Set();
  const add = (text, topic, angle, priority, direction = 'any') => {
    const cleaned = cleanText(text);
    const key = cleaned.toLowerCase();
    if (!cleaned || seenText.has(key)) return;
    seenText.add(key);
    pool.push({ text: cleaned, topic, angle, priority, direction });
  };

  const myHobbies = new Set(cleanHobbies(myProfile?.hobbies).map((h) => h.toLowerCase()));
  const friendHobbies = cleanHobbies(friendProfile?.hobbies);
  const sharedHobbies = friendHobbies.filter((h) => myHobbies.has(h.toLowerCase()));
  const uniqueFriendHobbies = friendHobbies.filter((h) => !myHobbies.has(h.toLowerCase()));

  // 1. Shared hobbies (canonical topic; tagged as 'shared' so sides can be partitioned)
  sharedHobbies.forEach((hobby) => {
    const key = hobby.toLowerCase();
    const topic = `hobby:${key}`;
    const specific = HOBBY_PROMPTS[key]?.shared || [];
    specific.forEach((c) => add(c.text, topic, c.angle, 3, 'shared'));
    add(`What's a hot take you have about ${key} that most people disagree with?`, topic, 'opinion', 3, 'shared');
    add(`Any underrated ${key} recommendation I should check out next?`, topic, 'recommendation', 3, 'shared');
    add(`What's a memorable moment you've had with ${key} lately?`, topic, 'story', 3, 'shared');
  });

  // 2. Cross-interest pairings (canonical sorted topic so A+B and B+A match)
  const pairSource = sharedHobbies.length >= 2 ? sharedHobbies : friendHobbies;
  if (pairSource.length >= 2) {
    for (let i = 0; i < Math.min(pairSource.length, 4); i += 1) {
      for (let j = i + 1; j < Math.min(pairSource.length, 4); j += 1) {
        const pair = [pairSource[i].toLowerCase(), pairSource[j].toLowerCase()].sort();
        const [a, b] = pair;
        const topic = `combo:${a}+${b}`;
        const priority = sharedHobbies.length >= 2 ? 3 : 2;
        const direction = sharedHobbies.length >= 2 ? 'shared' : 'friend';
        add(`If you had a whole free day for either ${a} or ${b}, which one wins?`, topic, 'hypothetical', priority, direction);
        add(`Between ${a} and ${b}, which one helps you unwind faster after a long week?`, topic, 'playful', priority, direction);
        add(`If you had to give up ${a} or ${b} for a month, which would be harder to drop?`, topic, 'opinion', priority, direction);
        add(`What's one time ${a} and ${b} somehow overlapped in your week?`, topic, 'story', priority, direction);
      }
    }
  }

  // 3. Friend's unique hobbies (inherently directional — never falsely claim shared)
  uniqueFriendHobbies.forEach((hobby) => {
    const key = hobby.toLowerCase();
    const topic = `hobby:${key}`;
    const specific = HOBBY_PROMPTS[key]?.friend || [];
    specific.forEach((c) => add(c.text, topic, c.angle, 2, 'friend'));
    add(`I've been curious about ${key} — what's a good starting point for someone new?`, topic, 'recommendation', 2, 'friend');
    add(`Is ${key} more of a weekend obsession or an everyday reset for you?`, topic, 'playful', 2, 'friend');
    add(`What's one thing about ${key} people usually underestimate?`, topic, 'opinion', 2, 'friend');
  });

  // 4. Friend's favourite movie (inherently directional)
  const favMovie = cleanText(friendProfile?.fav_movie);
  if (favMovie) {
    add(`If you had to pitch ${favMovie} to someone in one chaotic sentence, how would you do it?`, 'movie', 'playful', 2, 'friend');
    add(`For someone who loved ${favMovie}, what's another movie you'd pair with it for a double feature?`, 'movie', 'recommendation', 2, 'friend');
    add(`Does ${favMovie} still hit just as hard on a rewatch, or do you notice new things every time?`, 'movie', 'opinion', 2, 'friend');
    add(`Which scene from ${favMovie} never gets old no matter how many times you see it?`, 'movie', 'story', 2, 'friend');
  }

  // 5. Friend's favourite song (inherently directional)
  const favSong = cleanText(friendProfile?.fav_song);
  if (favSong) {
    add(`Is ${favSong} a late-night headphones track or full-volume hype music?`, 'song', 'playful', 2, 'friend');
    add(`If I queued up ${favSong} right now, what song should play right after it?`, 'song', 'recommendation', 2, 'friend');
    add(`Where were you the first time ${favSong} really clicked for you?`, 'song', 'story', 2, 'friend');
    add(`Bold claim: does ${favSong} deserve to be on everyone's playlist, or is it an acquired taste?`, 'song', 'opinion', 2, 'friend');
  }

  // 6. Movie + song pairing when the friend listed both
  if (favMovie && favSong) {
    add(`Between ${favMovie} and ${favSong}, which one fits your current mood better?`, 'combo:movie+song', 'playful', 2, 'friend');
  }

  // 7. Broad general starters (fallback only — not default when personalised candidates exist)
  GENERAL_ICEBREAKERS.forEach((c) => add(c.text, 'general', c.angle, 1, 'shared'));

  return pool;
}

/**
 * Selects exactly 3 varied, non-repetitive icebreakers using directional partitioning:
 *   - For any pair (A, B), viewer side = (myId < friendId ? 0 : 1).
 *   - Shared-interest candidates (and general fallbacks) are partitioned deterministically
 *     between side 0 and side 1 so A and B naturally receive different prompts and combos
 *     without needing cross-device coordination or a database table.
 *   - When friend-specific candidates exist (fav_movie, fav_song, unique hobbies), at least
 *     one slot explores the friend's own profile so both directions feel genuinely distinct.
 */
function selectIcebreakers(myProfile, friendProfile, { myId = '', friendId = '', round = 0, previous = [] } = {}) {
  const pool = buildIcebreakerPool(myProfile, friendProfile);
  const side = myId && friendId && myId > friendId ? 1 : 0;
  const seed = `${myId}:${friendId}:${round}`;
  const rng = seededRng(hashSeed(seed));
  const previousSet = new Set(previous.map((s) => s.toLowerCase()));

  // Deterministic canonical lane (0 or 1) independent of viewer order so sides stay disjoint.
  const laneOf = (c) => (hashSeed(`${c.topic}|${c.angle}|${c.text}`) & 1);
  // Canonical ordering so combo/topic splitting also differentiates sides on round 0.
  const preferredLane = (side + round) & 1;

  // Partition into preferred lane vs other lane within each priority tier.
  const sharedPreferred = shuffleWith(pool.filter((c) => c.priority === 3 && laneOf(c) === preferredLane), rng);
  const sharedOther = shuffleWith(pool.filter((c) => c.priority === 3 && laneOf(c) !== preferredLane), rng);
  const friendOnly = shuffleWith(pool.filter((c) => c.priority === 2), rng);
  const generalPreferred = shuffleWith(pool.filter((c) => c.priority === 1 && laneOf(c) === preferredLane), rng);
  const generalOther = shuffleWith(pool.filter((c) => c.priority === 1 && laneOf(c) !== preferredLane), rng);

  const chosen = [];
  const usedTopics = new Set();
  const usedAngles = new Set();

  const tryPickFrom = (list, { requireFresh = true, requireNewTopic = true, requireNewAngle = true, max = 3 } = {}) => {
    for (const candidate of list) {
      if (chosen.length >= max || chosen.length >= 3) break;
      if (chosen.some((c) => c.text === candidate.text || tooSimilar(c.text, candidate.text))) continue;
      if (requireFresh && previousSet.has(candidate.text.toLowerCase())) continue;
      if (requireNewTopic && candidate.topic !== 'general' && usedTopics.has(candidate.topic)) continue;
      if (requireNewAngle && usedAngles.has(candidate.angle)) continue;
      chosen.push(candidate);
      usedTopics.add(candidate.topic);
      usedAngles.add(candidate.angle);
    }
  };

  // Goal: balanced, directional mix of personalised prompts (never monopolised by 1 tier):
  //   - Up to 1–2 from the viewer's lane of shared interests (preferring distinct topics & angles)
  //   - At least 1 from the friend's own profile (movie/song/unique hobbies) when available
  //   - General prompts only as a fallback when personalised candidates run short
  const hasShared = sharedPreferred.length + sharedOther.length > 0;
  const hasFriend = friendOnly.length > 0;

  if (hasShared && hasFriend) {
    // Slot 1: Shared interest (viewer's lane)
    tryPickFrom(sharedPreferred, { max: 1 });
    // Slot 2: Friend-specific detail (inherently different for A vs B!)
    tryPickFrom(friendOnly, { max: 2 });
    // Slot 3: Another distinct shared interest or friend-specific detail
    tryPickFrom(sharedPreferred, { max: 3 });
    tryPickFrom(friendOnly, { max: 3 });
  } else if (hasShared) {
    tryPickFrom(sharedPreferred, { max: 3 });
    tryPickFrom(sharedOther, { max: 3 });
  } else if (hasFriend) {
    tryPickFrom(friendOnly, { max: 3 });
  }

  // Fill remaining slots with fresh personalised candidates (relaxed angle/lane constraints)
  const personalisedPreferred = [...sharedPreferred, ...friendOnly];
  const personalisedAll = [...personalisedPreferred, ...sharedOther];
  tryPickFrom(personalisedPreferred, { requireFresh: true, requireNewTopic: true, requireNewAngle: false });
  tryPickFrom(personalisedAll, { requireFresh: true, requireNewTopic: true, requireNewAngle: true });
  tryPickFrom(personalisedAll, { requireFresh: true, requireNewTopic: true, requireNewAngle: false });
  // Allow another varied angle on the same topic when profile has few fields (before falling back to generic).
  tryPickFrom(personalisedPreferred, { requireFresh: true, requireNewTopic: false, requireNewAngle: true });
  tryPickFrom(personalisedAll, { requireFresh: true, requireNewTopic: false, requireNewAngle: true });

  // General starters only if personalised candidates are genuinely insufficient.
  tryPickFrom(generalPreferred, { requireFresh: true, requireNewTopic: false, requireNewAngle: true });
  tryPickFrom(generalOther, { requireFresh: true, requireNewTopic: false, requireNewAngle: true });
  tryPickFrom(generalPreferred, { requireFresh: true, requireNewTopic: false, requireNewAngle: false });
  tryPickFrom(generalOther, { requireFresh: true, requireNewTopic: false, requireNewAngle: false });

  // Last resort if pool is tiny: allow previously seen items.
  tryPickFrom([...personalisedAll, ...generalPreferred, ...generalOther], { requireFresh: false, requireNewTopic: true, requireNewAngle: false });
  tryPickFrom([...personalisedAll, ...generalPreferred, ...generalOther], { requireFresh: false, requireNewTopic: false, requireNewAngle: false });

  return chosen.slice(0, 3).map((c) => c.text);
}

function getIcebreakersFor(friend, { advance = false } = {}) {
  const friendId = friend.id;
  const signature = profileSignature(me?.profile, friend);
  const entry = icebreakerMemory.get(friendId);

  if (entry && entry.signature === signature && !advance) {
    return entry.suggestions;
  }

  const round = entry && entry.signature === signature ? entry.round + 1 : 0;
  const previous = entry?.suggestions || [];
  const suggestions = selectIcebreakers(me?.profile, friend, {
    myId: me?.id || 'me',
    friendId,
    round,
    previous,
  });

  icebreakerMemory.set(friendId, { signature, round, suggestions });
  return suggestions;
}

function renderIcebreakerButtons(box, friend, options = {}) {
  const header = el('div', 'chat-icebreakers-header');
  const label = el('p', 'chat-icebreakers-label', 'Break the ice');
  const refresh = el('button', 'chat-icebreakers-refresh', '↻ New ideas');
  refresh.type = 'button';
  refresh.setAttribute('aria-label', 'Show different conversation starters');
  refresh.addEventListener('click', () => {
    renderIcebreakerButtons(box, friend, { advance: true });
  });
  header.append(label, refresh);

  const buttons = getIcebreakersFor(friend, options).map((suggestion) => {
    const button = el('button', 'chat-icebreaker', suggestion);
    button.type = 'button';
    button.addEventListener('click', () => {
      input.value = suggestion;
      input.focus();
    });
    return button;
  });

  box.replaceChildren(header, ...buttons);
}

function icebreakersEl(friend) {
  const box = el('div', 'chat-icebreakers');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Conversation starters');
  renderIcebreakerButtons(box, friend);
  return box;
}

function renderMessages() {
  if (!selected) {
    const any = friends.length || groups.length;
    messagesEl.replaceChildren(emptyState(any ? 'Choose a chat to start messaging.' : 'Add friends on Discover to start chatting.'));
    return;
  }
  const key = keyOf(selected);
  const chat = conversations.get(key) || savedConversations.get(key);
  if (!chat) {
    messagesEl.replaceChildren(emptyState('Loading messages…'));
    return;
  }
  if (!chat.length) {
    const hello = selected.kind === 'group' ? `No messages yet. Say hello to ${selected.name}!` : `No messages yet. Say hello to ${displayName(selected)}!`;
    const nodes = [emptyState(hello)];
    // Only show icebreakers in finished-loading empty direct conversations.
    if (selected.kind === 'friend' && conversations.has(key)) {
      nodes.push(icebreakersEl(selected));
    }
    messagesEl.replaceChildren(...nodes);
    showTypingBubble();
    return;
  }
  messagesEl.replaceChildren(...chat.map(bubbleFor));
  showTypingBubble();
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function appendMessage(msg) {
  const key = keyOfMessage(msg);
  const people = typing.get(key);
  if (msg.sender_id !== me.id && people?.has(msg.sender_id)) {
    clearTimeout(people.get(msg.sender_id));
    people.delete(msg.sender_id);
  }

  const chat = conversations.get(key);
  if (chat) chat.push(msg);
  const prev = lastMessage.get(key);
  if (!prev || prev.created_at <= msg.created_at) lastMessage.set(key, msg);

  if (selected && keyOf(selected) === key && chat) {
    const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 120;
    if (chat.length === 1) messagesEl.replaceChildren();
    messagesEl.append(bubbleFor(msg));
    showTypingBubble();
    if (nearBottom || msg.sender_id === me.id) messagesEl.scrollTop = messagesEl.scrollHeight;
  } else if (msg.sender_id !== me.id) {
    unread.add(key);
  }
  renderFriends();
  saveSoon();
}

async function loadConversation(item) {
  const query = item.kind === 'group'
    ? supabase
      .from('group_messages')
      .select('id, group_id, sender_id, content, created_at')
      .eq('group_id', item.id)
    : supabase
      .from('messages')
      .select('id, sender_id, receiver_id, content, created_at')
      .or(`and(sender_id.eq.${me.id},receiver_id.eq.${item.id}),and(sender_id.eq.${item.id},receiver_id.eq.${me.id})`);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(200);
  if (error) throw error;

  const key = keyOf(item);
  const chat = (data || []).reverse();
  chat.forEach((m) => seenIds.add(seenKey(m)));
  // Keep anything that arrived live while we were loading.
  const live = (conversations.get(key) || []).filter((m) => !chat.some((c) => c.id === m.id));
  conversations.set(key, [...chat, ...live]);
  savedConversations.delete(key);
  saveSoon();
}

function updateControls() {
  const disabled = !selected;
  input.disabled = disabled;
  send.disabled = disabled;
  emojiButton.disabled = disabled;
}

async function openChat(item, { focus = true } = {}) {
  const switching = !selected || keyOf(selected) !== keyOf(item);
  selected = item;
  if (switching && item.kind === 'friend' && icebreakerMemory.has(item.id)) {
    // Rotate to a fresh selection when reopening a conversation.
    getIcebreakersFor(item, { advance: true });
  }
  const key = keyOf(item);
  unread.delete(key);
  sendError.hidden = true;
  toggleEmoji(false);

  nameEl.textContent = displayName(item);
  usernameEl.textContent = item.kind === 'group' ? memberSummary(item) : (item.username ? `@${item.username}` : '');
  fillAvatar(headerAvatar, item);
  applyPresenceDot(
    headerPresence,
    item.kind === 'friend' ? getFriendStatus(item.id, acceptedFriendIds()) : null,
  );
  renderGroupActions();
  layout.classList.add('conversation-open');
  const param = item.kind === 'group' ? 'group' : 'id';
  history.replaceState(null, '', `?${param}=${encodeURIComponent(item.id)}`);
  openOutbox(item);

  updateControls();
  renderFriends();
  renderMessages();

  if (!conversations.has(key) || loadingConversation === key) {
    loadingConversation = key;
    try {
      await loadConversation(item);
    } catch (err) {
      console.error('[chat] load messages failed:', err.message || err);
      if (selected && keyOf(selected) === key && !savedConversations.has(key)) {
        const p = emptyState("Couldn't load messages. ");
        const retry = el('button', 'btn btn-outline chat-small-button', 'Try again');
        retry.type = 'button';
        retry.addEventListener('click', () => { conversations.delete(key); openChat(item); });
        p.append(retry);
        messagesEl.replaceChildren(p);
      }
      return;
    } finally {
      if (loadingConversation === key) loadingConversation = null;
    }
    if (selected && keyOf(selected) === key) renderMessages();
  }
  if (focus && window.matchMedia('(min-width: 601px)').matches) input.focus();
  else if (focus) input.focus({ preventScroll: true });
}

function closeChat() {
  closeOutbox();
  selected = null;
  layout.classList.remove('conversation-open');
  nameEl.textContent = 'Select a chat';
  usernameEl.textContent = 'Start a conversation';
  fillAvatar(headerAvatar, null);
  applyPresenceDot(headerPresence, null);
  renderGroupActions();
  history.replaceState(null, '', location.pathname);
  input.value = '';
  toggleEmoji(false);
  updateControls();
  renderFriends();
  renderMessages();
  search.focus();
}

// ---------- typing dots ----------
function showTypingBubble() {
  const existing = messagesEl.querySelector('.chat-typing');
  const text = selected ? typingText(keyOf(selected)) : null;
  if (!text) {
    existing?.remove();
    return;
  }
  const label = selected.kind === 'group' ? text.replace('…', '') : `${displayName(selected)} is typing`;
  if (existing) {
    existing.setAttribute('aria-label', label);
    messagesEl.append(existing); // keep it last
    return;
  }
  const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 120;
  const bubble = el('div', 'chat-bubble chat-typing');
  bubble.setAttribute('aria-label', label);
  bubble.append(el('span', 'chat-typing-dot'), el('span', 'chat-typing-dot'), el('span', 'chat-typing-dot'));
  if (messagesEl.querySelector('.chat-empty')) messagesEl.replaceChildren();
  messagesEl.append(bubble);
  if (nearBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
}

function setTyping(key, personId, isTyping) {
  const people = typing.get(key) || new Map();
  clearTimeout(people.get(personId));
  if (isTyping) {
    people.set(personId, setTimeout(() => setTyping(key, personId, false), TYPING_SHOW_FOR));
    typing.set(key, people);
  } else {
    people.delete(personId);
    if (!people.size) typing.delete(key);
  }
  if (selected && keyOf(selected) === key) {
    const chat = conversations.get(key) || savedConversations.get(key);
    if (!isTyping && chat && !chat.length) renderMessages();
    else showTypingBubble();
  }
  renderFriends();
}

function onDirectTyping({ payload }) {
  const from = payload?.from;
  if (!from || !friends.some((f) => f.id === from)) return; // only friends
  setTyping(from, from, Boolean(payload.typing));
}

function onGroupTyping(group, { payload }) {
  const from = payload?.from;
  if (!from || from === me.id || !group.members.some((m) => m.id === from)) return; // only members
  setTyping(`g:${group.id}`, from, Boolean(payload.typing));
}

function openOutbox(item) {
  closeOutbox();
  if (item.kind === 'group') {
    outbox = supabase
      .channel(`typing-g-${item.id}`, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'typing' }, (msg) => onGroupTyping(item, msg));
  } else {
    outbox = supabase.channel(`typing-${item.id}`, { config: { broadcast: { self: false } } });
  }
  outbox.subscribe();
}

function closeOutbox() {
  if (!outbox) return;
  sendTyping(false);
  supabase.removeChannel(outbox);
  outbox = null;
}

function sendTyping(isTyping) {
  if (!outbox || !me) return;
  if (isTyping) {
    const now = Date.now();
    if (now - lastTypingSent < TYPING_SEND_EVERY) return;
    lastTypingSent = now;
  } else {
    if (!lastTypingSent) return;
    lastTypingSent = 0;
  }
  outbox.send({ type: 'broadcast', event: 'typing', payload: { from: me.id, typing: isTyping } });
}

input.addEventListener('input', () => sendTyping(input.value.trim().length > 0));
input.addEventListener('blur', () => sendTyping(false));
window.addEventListener('pagehide', () => sendTyping(false));

// ---------- sending ----------
messageForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const content = input.value.trim();
  if (!selected || !content) return;

  const item = selected;
  const key = keyOf(item);
  const isGroup = item.kind === 'group';
  const temp = {
    id: `temp-${Date.now()}`,
    sender_id: me.id,
    ...(isGroup ? { group_id: item.id } : { receiver_id: item.id }),
    content,
    created_at: new Date().toISOString(),
    pending: true,
  };
  input.value = '';
  sendTyping(false);
  sendError.hidden = true;
  toggleEmoji(false);
  if (!conversations.has(key)) conversations.set(key, [...(savedConversations.get(key) || [])]);
  appendMessage(temp);

  const { data, error } = isGroup
    ? await supabase
      .from('group_messages')
      .insert({ group_id: item.id, sender_id: me.id, content })
      .select('id, group_id, sender_id, content, created_at')
      .single()
    : await supabase
      .from('messages')
      .insert({ sender_id: me.id, receiver_id: item.id, content })
      .select('id, sender_id, receiver_id, content, created_at')
      .single();

  const chat = conversations.get(key) || [];
  const index = chat.findIndex((m) => m.id === temp.id);
  const bubble = messagesEl.querySelector(`[data-id="${temp.id}"]`);

  if (error) {
    console.error('[chat] send failed:', error.message);
    if (index >= 0) chat.splice(index, 1);
    bubble?.remove();
    if (!chat.length && selected && keyOf(selected) === key) renderMessages();
    if (chat.length) lastMessage.set(key, chat.at(-1));
    else lastMessage.delete(key);
    renderFriends();
    if (selected && keyOf(selected) === key && !input.value) input.value = content;
    let reason = 'Message not sent. Check your connection and try again.';
    if (error.code === '42501') {
      reason = isGroup
        ? "Message not sent: you're no longer in this group."
        : 'Message not sent: you can only message accepted friends.';
    }
    sendError.textContent = reason;
    sendError.hidden = false;
    return;
  }

  // Realtime may already have delivered this message; keep one copy.
  if (seenIds.has(seenKey(data))) {
    if (index >= 0) chat.splice(index, 1);
    bubble?.remove();
  } else {
    seenIds.add(seenKey(data));
    if (index >= 0) chat[index] = data;
    bubble?.replaceWith(bubbleFor(data));
  }
  if (!lastMessage.get(key) || lastMessage.get(key).id === temp.id) lastMessage.set(key, data);
  renderFriends();
  saveSoon();
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    messageForm.requestSubmit();
  }
});

// ---------- loading friends and groups ----------
function isMissingTable(error) {
  // PostgREST answers PGRST205 / 42P01 when group-chat.sql hasn't been run yet.
  return error && (error.code === 'PGRST205' || error.code === '42P01' || /does not exist|schema cache/i.test(error.message || ''));
}

async function loadFriends() {
  // Friends (with names, photos and icebreaker fields), groups, recent messages and own interests load together.
  const [friendRows, recent, groupRows, groupRecent, ownProfile] = await Promise.all([
    supabase
      .from('friend_requests')
      .select(`sender_id, receiver_id,
        sender:sender_id (id, username, full_name, avatar_url, hobbies, fav_movie, fav_song),
        receiver:receiver_id (id, username, full_name, avatar_url, hobbies, fav_movie, fav_song)`)
      .eq('status', 'accepted')
      .or(`sender_id.eq.${me.id},receiver_id.eq.${me.id}`),
    supabase
      .from('messages')
      .select('id, sender_id, receiver_id, content, created_at')
      .or(`sender_id.eq.${me.id},receiver_id.eq.${me.id}`)
      .order('created_at', { ascending: false })
      .limit(500),
    supabase
      .from('groups')
      .select('id, name, created_by, created_at, group_members (user_id, profile:user_id (id, username, full_name, avatar_url))'),
    supabase
      .from('group_messages')
      .select('id, group_id, sender_id, content, created_at')
      .order('created_at', { ascending: false })
      .limit(500),
    supabase
      .from('profiles')
      .select('hobbies, fav_movie, fav_song')
      .eq('id', me.id)
      .maybeSingle(),
  ]);
  if (friendRows.error) throw friendRows.error;
  if (recent.error) throw recent.error;

  if (!ownProfile.error && ownProfile.data && me?.profile) {
    me.profile.hobbies = cleanHobbies(ownProfile.data.hobbies);
    me.profile.fav_movie = cleanText(ownProfile.data.fav_movie);
    me.profile.fav_song = cleanText(ownProfile.data.fav_song);
  }

  const byId = new Map();
  (friendRows.data || []).forEach((r) => {
    const friend = r.sender_id === me.id ? r.receiver : r.sender;
    if (friend?.id) {
      byId.set(friend.id, {
        kind: 'friend',
        ...friend,
        hobbies: cleanHobbies(friend.hobbies),
        fav_movie: cleanText(friend.fav_movie),
        fav_song: cleanText(friend.fav_song),
      });
    }
  });
  friends = [...byId.values()];

  (recent.data || []).forEach((m) => {
    const key = otherId(m);
    if (!lastMessage.has(key)) lastMessage.set(key, m);
  });

  if (groupRows.error || groupRecent.error) {
    const err = groupRows.error || groupRecent.error;
    if (!isMissingTable(err)) throw err;
    groupsAvailable = false;
    groups = [];
  } else {
    groupsAvailable = true;
    groups = (groupRows.data || []).map((g) => ({
      kind: 'group',
      id: g.id,
      name: g.name,
      created_by: g.created_by,
      created_at: g.created_at,
      members: (g.group_members || []).map((m) => m.profile).filter(Boolean),
    }));
    (groupRecent.data || []).forEach((m) => {
      const key = `g:${m.group_id}`;
      if (!lastMessage.has(key)) lastMessage.set(key, m);
    });
  }
  renderNewGroupButton();

  // Keep the open chat's details (names, members) current.
  if (selected) {
    const fresh = [...friends, ...groups].find((x) => keyOf(x) === keyOf(selected));
    if (fresh) {
      selected = fresh;
      usernameEl.textContent = fresh.kind === 'group' ? memberSummary(fresh) : usernameEl.textContent;
    }
  }
  saveSoon();
}

async function refreshFriends() {
  try {
    await loadFriends();
    if (selected && ![...friends, ...groups].some((x) => keyOf(x) === keyOf(selected))) closeChat();
    renderFriends();
    if (!selected) renderMessages();
  } catch (err) {
    console.error('[chat] refresh failed:', err.message || err);
  }
}

// ---------- saved copy for instant reloads ----------
let saveTimer = null;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const recentChats = [...conversations.entries()]
      .map(([key, chat]) => [key, chat.filter((m) => !m.pending).slice(-50)])
      .slice(-15);
    writeCache(me.id, 'chat', {
      friends,
      groups,
      groupsAvailable,
      myInterests: {
        hobbies: cleanHobbies(me?.profile?.hobbies),
        fav_movie: cleanText(me?.profile?.fav_movie),
        fav_song: cleanText(me?.profile?.fav_song),
      },
      lastMessage: [...lastMessage.entries()].filter(([, m]) => !m.pending),
      conversations: recentChats,
    });
  }, 400);
}

function showSaved() {
  const saved = readCache(me.id, 'chat');
  if (!saved?.friends) return false;
  friends = saved.friends.map((f) => ({
    ...f,
    hobbies: cleanHobbies(f?.hobbies),
    fav_movie: cleanText(f?.fav_movie),
    fav_song: cleanText(f?.fav_song),
  }));
  if (saved.myInterests && me?.profile) {
    me.profile.hobbies = cleanHobbies(saved.myInterests.hobbies);
    me.profile.fav_movie = cleanText(saved.myInterests.fav_movie);
    me.profile.fav_song = cleanText(saved.myInterests.fav_song);
  }
  groups = saved.groups || [];
  groupsAvailable = Boolean(saved.groupsAvailable);
  (saved.lastMessage || []).forEach(([key, m]) => lastMessage.set(key, m));
  (saved.conversations || []).forEach(([key, chat]) => savedConversations.set(key, chat));
  renderNewGroupButton();
  renderFriends();
  return true;
}

function openFromUrl() {
  const params = new URLSearchParams(location.search);
  const wantedFriend = friends.find((f) => f.id === params.get('id'));
  const wantedGroup = groups.find((g) => g.id === params.get('group'));
  const wanted = wantedGroup || wantedFriend;
  if (wanted) {
    openChat(wanted, { focus: false });
  } else if (!window.matchMedia('(max-width: 600px)').matches && (friends.length || groups.length)) {
    const first = friendList.querySelector('.chat-friend');
    const item = [...friends, ...groups].find((x) => x.id === first?.dataset.id) || friends[0] || groups[0];
    openChat(item, { focus: false });
  } else {
    renderMessages();
  }
}

async function start() {
  const hadSaved = showSaved();
  if (hadSaved) openFromUrl();
  else renderFriendsLoading();

  try {
    await loadFriends();
  } catch (err) {
    console.error('[chat] load chats failed:', err.message || err);
    if (hadSaved) return true; // keep showing the saved list
    const p = emptyState("Couldn't load your chats. ");
    const retry = el('button', 'btn btn-outline chat-small-button', 'Try again');
    retry.type = 'button';
    retry.addEventListener('click', start);
    p.append(retry);
    friendList.removeAttribute('aria-busy');
    friendList.replaceChildren(p);
    return false;
  }

  renderFriends();
  if (hadSaved && selected) {
    // The saved copy opened a chat already; make sure it's the fresh one.
    const fresh = [...friends, ...groups].find((x) => keyOf(x) === keyOf(selected));
    if (fresh) {
      selected = fresh;
      const openChatData = conversations.get(keyOf(fresh));
      if (openChatData && !openChatData.length) renderMessages();
    } else {
      closeChat();
    }
  } else {
    openFromUrl();
  }
  return true;
}

// ---------- group actions: new group, add people, leave ----------
let newGroupButton = null;

function renderNewGroupButton() {
  if (!groupsAvailable || newGroupButton) return;
  newGroupButton = el('button', 'btn btn-outline chat-small-button chat-new-group');
  newGroupButton.type = 'button';
  newGroupButton.append(icon('group_add'), 'New group');
  newGroupButton.addEventListener('click', () => openGroupDialog('create'));
  sidebarHeading.append(newGroupButton);
}

const groupActions = el('div', 'chat-header-actions');
conversationHeader.append(groupActions);
let leaveArmed = null;

function renderGroupActions() {
  groupActions.replaceChildren();
  clearTimeout(leaveArmed);
  leaveArmed = null;
  if (selected?.kind !== 'group') return;

  const add = el('button', 'btn btn-outline chat-small-button');
  add.type = 'button';
  add.append(icon('person_add'));
  add.setAttribute('aria-label', 'Add people to this group');
  add.title = 'Add people';
  add.addEventListener('click', () => openGroupDialog('add'));

  const leave = el('button', 'btn btn-outline chat-small-button chat-leave', 'Leave');
  leave.type = 'button';
  leave.addEventListener('click', () => leaveGroup(leave));
  groupActions.append(add, leave);
}

async function leaveGroup(button) {
  const group = selected;
  if (!group || group.kind !== 'group') return;
  // First tap asks, second tap (within 4 s) leaves.
  if (!leaveArmed) {
    button.textContent = 'Tap again to leave';
    button.classList.add('is-armed');
    leaveArmed = setTimeout(() => {
      leaveArmed = null;
      button.textContent = 'Leave';
      button.classList.remove('is-armed');
    }, 4000);
    return;
  }
  clearTimeout(leaveArmed);
  leaveArmed = null;
  button.disabled = true;
  button.textContent = 'Leaving…';
  const { error } = await supabase.from('group_members').delete().eq('group_id', group.id).eq('user_id', me.id);
  if (error) {
    console.error('[chat] leave group failed:', error.message);
    button.disabled = false;
    button.textContent = 'Leave';
    sendError.textContent = "Couldn't leave the group. Try again.";
    sendError.hidden = false;
    return;
  }
  groups = groups.filter((g) => g.id !== group.id);
  conversations.delete(keyOf(group));
  lastMessage.delete(keyOf(group));
  closeChat();
  saveSoon();
}

// Dialog used both to create a group and to add people to the open one.
const dialog = document.createElement('dialog');
dialog.className = 'group-dialog';
dialog.setAttribute('aria-labelledby', 'group-dialog-title');
dialog.innerHTML = `
  <form class="group-dialog-form" novalidate>
    <h2 id="group-dialog-title">New group</h2>
    <div class="group-dialog-name">
      <label for="group-name">Group name</label>
      <input class="input" id="group-name" type="text" maxlength="60" autocomplete="off" placeholder="e.g. Weekend football">
    </div>
    <fieldset class="group-dialog-people">
      <legend id="group-people-legend">Add friends</legend>
      <div class="group-pick-list" id="group-pick-list"></div>
    </fieldset>
    <p class="group-dialog-error" id="group-dialog-error" role="alert" hidden></p>
    <div class="group-dialog-actions">
      <button type="button" class="btn btn-outline" id="group-cancel">Cancel</button>
      <button type="submit" class="btn btn-primary" id="group-submit">Create group</button>
    </div>
  </form>`;
document.body.append(dialog);

const dialogForm = dialog.querySelector('form');
const dialogTitle = dialog.querySelector('#group-dialog-title');
const dialogNameRow = dialog.querySelector('.group-dialog-name');
const dialogName = dialog.querySelector('#group-name');
const dialogLegend = dialog.querySelector('#group-people-legend');
const dialogList = dialog.querySelector('#group-pick-list');
const dialogError = dialog.querySelector('#group-dialog-error');
const dialogSubmit = dialog.querySelector('#group-submit');
let dialogMode = 'create';

dialog.querySelector('#group-cancel').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); }); // click outside closes

function openGroupDialog(mode) {
  dialogMode = mode;
  const group = mode === 'add' ? selected : null;
  const existing = new Set(group ? group.members.map((m) => m.id) : []);
  const choices = friends.filter((f) => !existing.has(f.id));

  dialogTitle.textContent = mode === 'add' ? `Add people to ${group.name}` : 'New group';
  dialogNameRow.hidden = mode === 'add';
  dialogName.value = '';
  dialogLegend.textContent = mode === 'add' ? 'Pick friends to add' : `Add friends (pick at least ${MIN_GROUP_FRIENDS})`;
  dialogSubmit.textContent = mode === 'add' ? 'Add to group' : 'Create group';
  dialogError.hidden = true;

  if (!choices.length) {
    dialogList.replaceChildren(emptyState(mode === 'add' ? 'All your friends are already in this group.' : 'You need friends to make a group.', 'Find people on Discover', 'discover.html'));
  } else {
    dialogList.replaceChildren(...choices.map((f) => {
      const label = el('label', 'group-pick');
      const box = el('input');
      box.type = 'checkbox';
      box.value = f.id;
      const avatar = el('span', 'chat-avatar');
      avatar.setAttribute('aria-hidden', 'true');
      fillAvatar(avatar, f);
      const text = el('span', 'group-pick-name', displayName(f));
      label.append(box, avatar, text);
      return label;
    }));
  }
  updateDialogSubmit();
  dialog.showModal();
  (mode === 'add' ? dialogList.querySelector('input') : dialogName)?.focus();
}

function pickedIds() {
  return [...dialogList.querySelectorAll('input:checked')].map((b) => b.value);
}

function updateDialogSubmit() {
  const count = pickedIds().length;
  const nameOk = dialogMode === 'add' || dialogName.value.trim().length > 0;
  const enough = dialogMode === 'add' ? count >= 1 : count >= MIN_GROUP_FRIENDS;
  dialogSubmit.disabled = !(nameOk && enough);
}
dialogList.addEventListener('change', updateDialogSubmit);
dialogName.addEventListener('input', updateDialogSubmit);

dialogForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (dialogSubmit.disabled) return;
  const ids = pickedIds();
  dialogSubmit.disabled = true;
  dialogSubmit.setAttribute('aria-busy', 'true');
  const label = dialogSubmit.textContent;
  dialogSubmit.textContent = dialogMode === 'add' ? 'Adding…' : 'Creating…';
  dialogError.hidden = true;

  const result = dialogMode === 'add'
    ? await supabase.rpc('add_group_members', { gid: selected.id, member_ids: ids })
    : await supabase.rpc('create_group', { group_name: dialogName.value.trim(), member_ids: ids });

  dialogSubmit.removeAttribute('aria-busy');
  dialogSubmit.textContent = label;

  if (result.error) {
    console.error('[chat] group action failed:', result.error.message);
    const known = ['42501', '22023'].includes(result.error.code);
    dialogError.textContent = known ? result.error.message : "Couldn't save the group. Check your connection and try again.";
    dialogError.hidden = false;
    updateDialogSubmit();
    return;
  }

  dialog.close();
  const openId = dialogMode === 'add' ? selected.id : result.data;
  await refreshFriends();
  const group = groups.find((g) => g.id === openId);
  if (group) openChat(group);
});

// ---------- realtime ----------
function onNewMessage(payload) {
  const msg = payload.new;
  if (!msg || seenIds.has(seenKey(msg))) return;
  const key = keyOfMessage(msg);
  // Our own message from this tab is shown already (pending bubble); the insert reply swaps it.
  if (msg.sender_id === me.id) {
    const chat = conversations.get(key) || [];
    if (chat.some((m) => m.pending && m.content === msg.content)) return;
  }
  seenIds.add(seenKey(msg));

  const known = msg.group_id ? groups.some((g) => g.id === msg.group_id) : friends.some((f) => f.id === key);
  if (!known) {
    refreshFriends();
    return;
  }
  appendMessage(msg);

  // Alert when the message isn't in front of you: tab hidden, or a different chat is open.
  if (msg.sender_id !== me.id && (document.hidden || !selected || keyOf(selected) !== key)) {
    const sender = displayName(personById(msg.sender_id) || {});
    const group = msg.group_id ? groups.find((g) => g.id === msg.group_id) : null;
    alertUser({
      title: group ? `${sender} in ${group.name}` : `New message from ${sender}`,
      body: msg.content,
      url: group ? `chat.html?group=${encodeURIComponent(group.id)}` : `chat.html?id=${encodeURIComponent(key)}`,
      tag: `msg-${key}`,
    });
  }
}

function listen() {
  supabase
    .channel(`typing-${me.id}`, { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'typing' }, onDirectTyping)
    .subscribe();

  const messages = { event: 'INSERT', schema: 'public', table: 'messages' };
  const requests = { event: '*', schema: 'public', table: 'friend_requests' };
  supabase
    .channel(`chat-${me.id}`)
    .on('postgres_changes', { ...messages, filter: `receiver_id=eq.${me.id}` }, onNewMessage)
    .on('postgres_changes', { ...messages, filter: `sender_id=eq.${me.id}` }, onNewMessage)
    .on('postgres_changes', { ...requests, filter: `receiver_id=eq.${me.id}` }, refreshFriends)
    .on('postgres_changes', { ...requests, filter: `sender_id=eq.${me.id}` }, refreshFriends)
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') setStatus('Live', true);
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setStatus('Reconnecting…');
      else if (status === 'CLOSED') setStatus('Offline');
    });
}

// Group events use their own channel so a missing table (SQL not run yet) can't break direct chats.
let groupChannel = null;
function listenToGroups() {
  if (!groupsAvailable || groupChannel) return;
  groupChannel = supabase
    .channel(`groups-${me.id}`)
    // Only messages from your groups arrive: the database rules filter them per member.
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'group_messages' }, onNewMessage)
    // Someone added you (or someone else) to one of your groups.
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'group_members' }, refreshFriends)
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'group_members' }, (payload) => {
      if (groups.some((g) => g.id === payload.old?.group_id)) refreshFriends();
    })
    .subscribe();
}

// ---------- events ----------
search.addEventListener('input', renderFriends);
document.getElementById('chat-back').addEventListener('click', closeChat);

// ---------- init ----------
(async function init() {
  updateControls();
  const auth = await mountAppShell('chat');
  if (!auth) return; // guard.js is redirecting
  me = { id: auth.user.id, profile: { kind: 'friend', ...auth.profile } };
  onPresenceChange(updatePresenceIndicators);
  listen();
  await start();
  listenToGroups();
})();
