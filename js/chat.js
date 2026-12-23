// Linkup — Chat page (T14 layout by Anish; T15 real-time messages; group chats).
// Lists your accepted friends and your groups, loads the conversation you pick,
// sends messages to Supabase and shows new ones live through Realtime.
// Open a chat directly with chat.html?id=<friend's user id> or chat.html?group=<group id>.
// Group chat needs database/group-chat.sql; until it has been run, groups stay hidden.
import { supabase } from './supabase.js';
import { mountAppShell } from './app-shell.js';
import { alertUser } from './notify.js';
import { readCache, writeCache } from './cache.js';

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

    const info = el('span', 'chat-person');
    const name = el('strong', null, displayName(item));
    const typingNow = typingText(key);
    const preview = typingNow ? el('p', 'chat-preview-typing', typingNow) : el('p', null, previewText(item));
    info.append(name, preview);
    button.append(avatar, info);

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
    messagesEl.replaceChildren(emptyState(hello));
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
  selected = item;
  const key = keyOf(item);
  unread.delete(key);
  sendError.hidden = true;
  toggleEmoji(false);

  nameEl.textContent = displayName(item);
  usernameEl.textContent = item.kind === 'group' ? memberSummary(item) : (item.username ? `@${item.username}` : '');
  fillAvatar(headerAvatar, item);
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
  // Friends (with names and photos), groups (with members) and recent messages load together.
  const [friendRows, recent, groupRows, groupRecent] = await Promise.all([
    supabase
      .from('friend_requests')
      .select(`sender_id, receiver_id,
        sender:sender_id (id, username, full_name, avatar_url),
        receiver:receiver_id (id, username, full_name, avatar_url)`)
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
  ]);
  if (friendRows.error) throw friendRows.error;
  if (recent.error) throw recent.error;

  const byId = new Map();
  (friendRows.data || []).forEach((r) => {
    const friend = r.sender_id === me.id ? r.receiver : r.sender;
    if (friend?.id) byId.set(friend.id, { kind: 'friend', ...friend });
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
      lastMessage: [...lastMessage.entries()].filter(([, m]) => !m.pending),
      conversations: recentChats,
    });
  }, 400);
}

function showSaved() {
  const saved = readCache(me.id, 'chat');
  if (!saved?.friends) return false;
  friends = saved.friends;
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
    if (fresh) selected = fresh;
    else closeChat();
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
  listen();
  await start();
  listenToGroups();
})();
