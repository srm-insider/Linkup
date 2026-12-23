// Linkup — Chat page (T14 layout by Anish; T15 real-time messages wired up).
// Lists your accepted friends, loads the conversation with the one you pick,
// sends messages to Supabase and shows new ones live through Realtime.
// Open a chat directly with chat.html?id=<friend's user id>.
import { supabase } from './supabase.js';
import { mountAppShell } from './app-shell.js';
import { alertUser } from './notify.js';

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

const MAX_LENGTH = 2000;

let me = null;
let friends = [];            // [{ id, full_name, username, avatar_url }]
let selected = null;         // friend object
const conversations = new Map(); // friendId → [message] (only loaded ones)
const lastMessage = new Map();   // friendId → newest message
const unread = new Set();        // friendIds with new messages you haven't opened
const seenIds = new Set();       // message ids already shown (dedupe realtime vs. insert)
let loadingConversation = null;

// Typing dots: each user listens on their own "typing-<id>" broadcast channel;
// while you type, the app broadcasts on your friend's channel. Nothing is stored in the database.
const typingFrom = new Map();    // friendId → timer that hides their dots
let outbox = null;               // broadcast channel of the friend whose chat is open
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

function displayName(p) {
  return p?.full_name || p?.username || 'Linkup user';
}

function safeImageUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function fillAvatar(node, person) {
  node.replaceChildren();
  const photo = safeImageUrl(person?.avatar_url);
  if (photo) {
    const img = el('img');
    img.src = photo;
    img.alt = '';
    img.addEventListener('error', () => { img.remove(); node.textContent = displayName(person).charAt(0).toUpperCase(); });
    node.append(img);
  } else {
    node.textContent = person ? displayName(person).charAt(0).toUpperCase() : '?';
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

// ---------- friends list ----------
function renderFriendsLoading() {
  friendList.replaceChildren(...[1, 2, 3].map(() => el('div', 'chat-friend chat-skeleton')));
  friendList.setAttribute('aria-busy', 'true');
}

function renderFriends() {
  friendList.removeAttribute('aria-busy');
  const query = search.value.trim().toLowerCase();

  if (!friends.length) {
    friendList.replaceChildren(emptyState('No friends yet.', 'Find people on Discover', 'discover.html'));
    return;
  }

  const sorted = [...friends].sort((a, b) => {
    const ta = lastMessage.get(a.id)?.created_at || '';
    const tb = lastMessage.get(b.id)?.created_at || '';
    return tb.localeCompare(ta) || displayName(a).localeCompare(displayName(b));
  });
  const filtered = sorted.filter((f) => `${displayName(f)} ${f.username || ''}`.toLowerCase().includes(query));

  if (!filtered.length) {
    friendList.replaceChildren(emptyState('No matching friends.'));
    return;
  }

  friendList.replaceChildren(...filtered.map((friend) => {
    const button = el('button', 'chat-friend');
    button.type = 'button';
    button.dataset.id = friend.id;
    button.setAttribute('aria-pressed', String(selected?.id === friend.id));

    const avatar = el('span', 'chat-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    fillAvatar(avatar, friend);

    const info = el('span', 'chat-person');
    const name = el('strong', null, displayName(friend));
    const last = lastMessage.get(friend.id);
    const preview = typingFrom.has(friend.id)
      ? el('p', 'chat-preview-typing', 'typing…')
      : el('p', null, last ? `${last.sender_id === me.id ? 'You: ' : ''}${last.content}` : 'Start a conversation');
    info.append(name, preview);
    button.append(avatar, info);

    if (unread.has(friend.id)) {
      const dot = el('span', 'chat-unread');
      dot.setAttribute('aria-label', 'New messages');
      button.append(dot);
      button.classList.add('has-unread');
    }

    button.addEventListener('click', () => openChat(friend));
    return button;
  }));
}

// ---------- messages ----------
function bubbleFor(msg) {
  const own = msg.sender_id === me.id;
  const bubble = el('div', `chat-bubble${own ? ' sent' : ''}${msg.pending ? ' is-pending' : ''}`);
  bubble.dataset.id = msg.id;
  bubble.append(el('p', null, msg.content));
  const time = el('time', null, msg.pending ? 'Sending…' : formatTime(msg.created_at));
  if (!msg.pending) time.dateTime = msg.created_at;
  bubble.append(time);
  return bubble;
}

function renderMessages() {
  if (!selected) {
    messagesEl.replaceChildren(emptyState(friends.length ? 'Choose a friend to start chatting.' : 'Add friends on Discover to start chatting.'));
    return;
  }
  const chat = conversations.get(selected.id);
  if (!chat) {
    messagesEl.replaceChildren(emptyState('Loading messages…'));
    return;
  }
  if (!chat.length) {
    messagesEl.replaceChildren(emptyState(`No messages yet. Say hello to ${displayName(selected)}!`));
    return;
  }
  messagesEl.replaceChildren(...chat.map(bubbleFor));
  showTypingBubble();
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

// ---------- typing dots ----------
function showTypingBubble() {
  const existing = messagesEl.querySelector('.chat-typing');
  const isTyping = selected && typingFrom.has(selected.id);
  if (!isTyping) {
    existing?.remove();
    return;
  }
  if (existing) {
    messagesEl.append(existing); // keep it last
    return;
  }
  const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 120;
  const bubble = el('div', 'chat-bubble chat-typing');
  bubble.setAttribute('aria-label', `${displayName(selected)} is typing`);
  bubble.append(el('span', 'chat-typing-dot'), el('span', 'chat-typing-dot'), el('span', 'chat-typing-dot'));
  if (messagesEl.querySelector('.chat-empty')) messagesEl.replaceChildren();
  messagesEl.append(bubble);
  if (nearBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
}

function setFriendTyping(friendId, isTyping) {
  clearTimeout(typingFrom.get(friendId));
  if (isTyping) {
    typingFrom.set(friendId, setTimeout(() => setFriendTyping(friendId, false), TYPING_SHOW_FOR));
  } else {
    typingFrom.delete(friendId);
  }
  if (selected?.id === friendId) {
    showTypingBubble();
    const chat = conversations.get(friendId);
    if (!isTyping && chat && !chat.length) renderMessages();
  }
  renderFriends();
}

function onTypingSignal({ payload }) {
  const from = payload?.from;
  if (!from || !friends.some((f) => f.id === from)) return; // only friends
  setFriendTyping(from, Boolean(payload.typing));
}

function openOutbox(friendId) {
  closeOutbox();
  outbox = supabase.channel(`typing-${friendId}`, { config: { broadcast: { self: false } } });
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

function appendMessage(msg) {
  const friendId = otherId(msg);
  if (msg.sender_id !== me.id && typingFrom.has(friendId)) {
    clearTimeout(typingFrom.get(friendId));
    typingFrom.delete(friendId);
  }
  const chat = conversations.get(friendId);
  if (chat) chat.push(msg);
  const prev = lastMessage.get(friendId);
  if (!prev || prev.created_at <= msg.created_at) lastMessage.set(friendId, msg);

  if (selected?.id === friendId && chat) {
    const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 120;
    if (chat.length === 1) messagesEl.replaceChildren();
    messagesEl.append(bubbleFor(msg));
    showTypingBubble();
    if (nearBottom || msg.sender_id === me.id) messagesEl.scrollTop = messagesEl.scrollHeight;
  } else if (msg.sender_id !== me.id) {
    unread.add(friendId);
  }
  renderFriends();
}

async function loadConversation(friendId) {
  const { data, error } = await supabase
    .from('messages')
    .select('id, sender_id, receiver_id, content, created_at')
    .or(`and(sender_id.eq.${me.id},receiver_id.eq.${friendId}),and(sender_id.eq.${friendId},receiver_id.eq.${me.id})`)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  const chat = (data || []).reverse();
  chat.forEach((m) => seenIds.add(m.id));
  // Keep anything that arrived live while we were loading.
  const live = (conversations.get(friendId) || []).filter((m) => !chat.some((c) => c.id === m.id));
  conversations.set(friendId, [...chat, ...live]);
}

function updateControls() {
  const disabled = !selected;
  input.disabled = disabled;
  send.disabled = disabled;
  emojiButton.disabled = disabled;
}

async function openChat(friend, { focus = true } = {}) {
  selected = friend;
  unread.delete(friend.id);
  sendError.hidden = true;
  toggleEmoji(false);

  nameEl.textContent = displayName(friend);
  usernameEl.textContent = friend.username ? `@${friend.username}` : '';
  fillAvatar(headerAvatar, friend);
  layout.classList.add('conversation-open');
  history.replaceState(null, '', `?id=${encodeURIComponent(friend.id)}`);
  openOutbox(friend.id);

  updateControls();
  renderFriends();
  renderMessages();

  if (!conversations.has(friend.id) || loadingConversation === friend.id) {
    loadingConversation = friend.id;
    try {
      await loadConversation(friend.id);
    } catch (err) {
      console.error('[chat] load messages failed:', err.message || err);
      if (selected?.id === friend.id) {
        const p = emptyState("Couldn't load messages. ");
        const retry = el('button', 'btn btn-outline chat-small-button', 'Try again');
        retry.type = 'button';
        retry.addEventListener('click', () => { conversations.delete(friend.id); openChat(friend); });
        p.append(retry);
        messagesEl.replaceChildren(p);
      }
      return;
    } finally {
      if (loadingConversation === friend.id) loadingConversation = null;
    }
    if (selected?.id === friend.id) renderMessages();
  }
  if (focus && window.matchMedia('(min-width: 601px)').matches) input.focus();
  else if (focus) input.focus({ preventScroll: true });
}

function closeChat() {
  closeOutbox();
  selected = null;
  layout.classList.remove('conversation-open');
  nameEl.textContent = 'Select a friend';
  usernameEl.textContent = 'Start a conversation';
  fillAvatar(headerAvatar, null);
  history.replaceState(null, '', location.pathname);
  input.value = '';
  toggleEmoji(false);
  updateControls();
  renderFriends();
  renderMessages();
  search.focus();
}

// ---------- sending ----------
messageForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const content = input.value.trim();
  if (!selected || !content) return;

  const friend = selected;
  const temp = { id: `temp-${Date.now()}`, sender_id: me.id, receiver_id: friend.id, content, created_at: new Date().toISOString(), pending: true };
  input.value = '';
  sendTyping(false);
  sendError.hidden = true;
  toggleEmoji(false);
  appendMessage(temp);

  const { data, error } = await supabase
    .from('messages')
    .insert({ sender_id: me.id, receiver_id: friend.id, content })
    .select('id, sender_id, receiver_id, content, created_at')
    .single();

  const chat = conversations.get(friend.id) || [];
  const index = chat.findIndex((m) => m.id === temp.id);
  const bubble = messagesEl.querySelector(`[data-id="${temp.id}"]`);

  if (error) {
    console.error('[chat] send failed:', error.message);
    if (index >= 0) chat.splice(index, 1);
    bubble?.remove();
    if (!chat.length && selected?.id === friend.id) renderMessages();
    lastMessage.set(friend.id, chat.at(-1));
    if (!chat.length) lastMessage.delete(friend.id);
    renderFriends();
    if (selected?.id === friend.id && !input.value) input.value = content;
    sendError.textContent = error.code === '42501'
      ? "Message not sent: you can only message accepted friends."
      : 'Message not sent. Check your connection and try again.';
    sendError.hidden = false;
    return;
  }

  // Realtime may already have delivered this message; keep one copy.
  if (seenIds.has(data.id)) {
    if (index >= 0) chat.splice(index, 1);
    bubble?.remove();
  } else {
    seenIds.add(data.id);
    if (index >= 0) chat[index] = data;
    bubble?.replaceWith(bubbleFor(data));
  }
  if (!lastMessage.get(friend.id) || lastMessage.get(friend.id).id === temp.id) lastMessage.set(friend.id, data);
  renderFriends();
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    messageForm.requestSubmit();
  }
});

// ---------- loading friends ----------
async function loadFriends() {
  // Friends (with their names and photos) and recent messages load together in one round trip.
  const [friendRows, recent] = await Promise.all([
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
  ]);
  if (friendRows.error) throw friendRows.error;
  if (recent.error) throw recent.error;

  const byId = new Map();
  (friendRows.data || []).forEach((r) => {
    const friend = r.sender_id === me.id ? r.receiver : r.sender;
    if (friend?.id) byId.set(friend.id, friend);
  });
  friends = [...byId.values()];

  (recent.data || []).forEach((m) => {
    const id = otherId(m);
    if (!lastMessage.has(id)) lastMessage.set(id, m);
  });
}

async function refreshFriends() {
  try {
    await loadFriends();
    if (selected && !friends.some((f) => f.id === selected.id)) closeChat();
    renderFriends();
    if (!selected) renderMessages();
  } catch (err) {
    console.error('[chat] refresh friends failed:', err.message || err);
  }
}

async function start() {
  renderFriendsLoading();
  try {
    await loadFriends();
  } catch (err) {
    console.error('[chat] load friends failed:', err.message || err);
    const p = emptyState("Couldn't load your friends. ");
    const retry = el('button', 'btn btn-outline chat-small-button', 'Try again');
    retry.type = 'button';
    retry.addEventListener('click', start);
    p.append(retry);
    friendList.removeAttribute('aria-busy');
    friendList.replaceChildren(p);
    return false;
  }

  renderFriends();
  const wanted = new URLSearchParams(location.search).get('id');
  const friend = friends.find((f) => f.id === wanted);
  if (friend) {
    openChat(friend, { focus: false });
  } else if (!window.matchMedia('(max-width: 600px)').matches && friends.length) {
    const first = [...friendList.querySelectorAll('.chat-friend')][0];
    openChat(friends.find((f) => f.id === first?.dataset.id) || friends[0], { focus: false });
  } else {
    renderMessages();
  }
  return true;
}

// ---------- realtime ----------
function onNewMessage(payload) {
  const msg = payload.new;
  if (!msg || seenIds.has(msg.id)) return;
  const friendId = otherId(msg);
  // Our own message from this tab is shown already (pending bubble); the insert reply swaps it.
  if (msg.sender_id === me.id) {
    const chat = conversations.get(friendId) || [];
    if (chat.some((m) => m.pending && m.content === msg.content)) return;
  }
  seenIds.add(msg.id);
  if (!friends.some((f) => f.id === friendId)) {
    refreshFriends();
    return;
  }
  appendMessage(msg);

  // Alert when the message isn't in front of you: tab hidden, or a different chat is open.
  if (msg.sender_id !== me.id && (document.hidden || selected?.id !== friendId)) {
    const friend = friends.find((f) => f.id === friendId);
    alertUser({
      title: `New message from ${displayName(friend)}`,
      body: msg.content,
      url: `chat.html?id=${encodeURIComponent(friendId)}`,
      tag: `msg-${friendId}`,
    });
  }
}

function listen() {
  supabase
    .channel(`typing-${me.id}`, { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'typing' }, onTypingSignal)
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

// ---------- events ----------
search.addEventListener('input', renderFriends);
document.getElementById('chat-back').addEventListener('click', closeChat);

// ---------- init ----------
(async function init() {
  updateControls();
  renderFriendsLoading();
  const auth = await mountAppShell('chat');
  if (!auth) return; // guard.js is redirecting
  me = auth.user;
  listen();
  await start();
})();
