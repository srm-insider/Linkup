// Linkup — remembers what each page showed last time (in this browser only),
// so a reload can show it instantly while fresh data loads in the background.
// Stored per user and removed on logout. Entries older than 7 days are ignored.
const PREFIX = 'linkup:data:';
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;

export function readCache(userId, name) {
  if (!userId) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(`${PREFIX}${userId}:${name}`) || 'null');
    if (!saved || Date.now() - saved.at > MAX_AGE) return null;
    return saved.value;
  } catch {
    return null;
  }
}

export function writeCache(userId, name, value) {
  if (!userId) return;
  try {
    localStorage.setItem(`${PREFIX}${userId}:${name}`, JSON.stringify({ at: Date.now(), value }));
  } catch {
    // Storage full or blocked: pages just load from the network as before.
  }
}

export function clearAllCaches() {
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith(PREFIX))
      .forEach((key) => localStorage.removeItem(key));
  } catch {
    // Nothing to clear.
  }
}
