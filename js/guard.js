import { supabase } from './supabase.js';
import { clearAllCaches } from './cache.js';
import { startPresence } from './presence.js';

// Resolve redirect targets relative to this file so routes work on both root hosting (Vercel/Live Server)
// and subpath hosting (e.g. GitHub Pages /Linkup/).
const AUTH_URL = new URL('../pages/auth.html', import.meta.url).href;
const ONBOARDING_URL = new URL('../pages/onboarding.html', import.meta.url).href;
const DISCOVER_URL = new URL('../pages/discover.html', import.meta.url).href;

let guardPromise = null;

// The logged-in user's own profile (name, photo, onboarded) is cached for this browser tab,
// so moving between pages doesn't wait on the same Supabase lookup every time.
// The cache is refreshed in the background on each page and cleared on logout.
const PROFILE_FIELDS = 'id, onboarded, username, full_name, avatar_url';
const cacheKey = (userId) => `linkup:profile:${userId}`;

function readCachedProfile(userId) {
  try {
    return JSON.parse(sessionStorage.getItem(cacheKey(userId)) || 'null');
  } catch {
    return null;
  }
}

/** Saves the user's own profile so the next page can use it straight away. */
export function cacheOwnProfile(profile) {
  if (!profile?.id) return;
  try {
    sessionStorage.setItem(cacheKey(profile.id), JSON.stringify(profile));
  } catch {
    // Storage full or blocked (private mode): pages simply fetch every time.
  }
}

function clearProfileCache() {
  try {
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith('linkup:'))
      .forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // Nothing to clear.
  }
}

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') {
    clearProfileCache();
    clearAllCaches();
  }
});

async function fetchOwnProfile(userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select(PROFILE_FIELDS)
    .eq('id', userId)
    .maybeSingle();
  if (!error && data) cacheOwnProfile(data);
  return { data, error };
}

function getPageContext() {
  const pathname = window.location.pathname;
  const isPagesRoute = pathname.includes('/pages/');
  const slug = (pathname.split('/').filter(Boolean).pop() || 'index').replace(/\.html$/, '');

  return {
    isLanding: !isPagesRoute,
    isAuth: isPagesRoute && slug === 'auth',
    isOnboarding: isPagesRoute && slug === 'onboarding',
  };
}

async function checkAuth() {
  const { isLanding, isAuth, isOnboarding } = getPageContext();

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) {
    console.error('[guard] Failed to read session:', sessionError.message);
  }

  const session = sessionData?.session ?? null;

  // Logged-out users on protected pages are sent to auth; auth/landing stay accessible.
  if (!session) {
    if (!isAuth && !isLanding) {
      window.location.replace(AUTH_URL);
    }
    return null;
  }

  // Onboarding only ever goes from false to true, so a cached "onboarded" profile is safe to trust;
  // the database rules still protect every read and write.
  const cached = readCachedProfile(session.user.id);
  let profile;
  let profileError = null;

  if (cached?.onboarded) {
    profile = cached;
    fetchOwnProfile(session.user.id); // refresh quietly for the next page
  } else {
    ({ data: profile, error: profileError } = await fetchOwnProfile(session.user.id));
  }

  if (profileError) {
    console.error('[guard] Failed to fetch profile:', profileError.message);
    return { session, user: session.user, profile: null };
  }

  const isOnboarded = Boolean(profile?.onboarded);

  if (!isOnboarded) {
    if (!isOnboarding) {
      window.location.replace(ONBOARDING_URL);
    }
    return { session, user: session.user, profile: profile ?? null };
  }

  // Onboarded users visiting landing, auth, or onboarding skip straight to Discover.
  if (isLanding || isAuth || isOnboarding) {
    window.location.replace(DISCOVER_URL);
    return { session, user: session.user, profile };
  }

  // Announce presence on every authenticated, onboarded page so navigation keeps tracking active.
  startPresence(session.user.id);

  return { session, user: session.user, profile };
}

/**
 * Ensures the user is authenticated and onboarded before accessing protected pages.
 * Runs automatically when guard.js is imported and caches the check per page load.
 * @returns {Promise<{ session: object, user: object, profile: object | null } | null>}
 */
export function requireAuth() {
  if (!guardPromise) {
    guardPromise = checkAuth();
  }
  return guardPromise;
}

requireAuth();
