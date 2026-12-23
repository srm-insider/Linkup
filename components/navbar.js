
/**
 * Linkup Navbar Component
 * Task: T2
 * Developer: Kavya Verma
 */

import { logout } from '../js/auth.js';
import { initialsAvatarUrl } from '../js/avatar.js';
import { notificationState, toggleNotifications, onNotificationStateChange } from '../js/notify.js';

// Load navbar CSS automatically
function loadNavbarCSS() {
  if (document.querySelector('[data-linkup-navbar-css]')) {
    return;
  }

  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('./navbar.css', import.meta.url).href;
  stylesheet.setAttribute('data-linkup-navbar-css', '');

  document.head.appendChild(stylesheet);

  // The tab bar icons use Material Symbols; load the font on pages that don't already.
  if (!document.querySelector('link[href*="Material+Symbols"]')) {
    const icons = document.createElement('link');
    icons.rel = 'stylesheet';
    icons.href = 'https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&icon_names=add,arrow_back,auto_awesome,celebration,chat,chat_bubble,check,close,code,explore,flight_takeoff,forum,group,group_add,groups,hourglass_top,interests,mark_email_unread,menu,mood,movie,music_note,notifications,notifications_active,notifications_off,person,person_add,person_edit,photo_camera,schedule,search,send,sports_esports,sports_soccer,undo&display=block';
    document.head.appendChild(icons);
  }
}

export function renderNavbar({
  activePage = 'discover',
  pendingRequests = 0
} = {}) {
  const navItems = [
    { name: 'Discover', href: 'discover.html', page: 'discover', icon: 'explore' },
    { name: 'Requests', href: 'requests.html', page: 'requests', icon: 'person_add' },
    { name: 'Chat', href: 'chat.html', page: 'chat', icon: 'forum' }
  ];

  const tabItems = [
    ...navItems,
    { name: 'Profile', href: 'profile.html', page: 'profile', icon: 'person' }
  ];

  // TODO(T13): Connect Kalp's shared pending-request count function here.

  const safePendingRequests = Number.isFinite(Number(pendingRequests))
    ? Math.max(0, Number(pendingRequests))
    : 0;

  const requestBadge = safePendingRequests > 0
    ? `<span class="navbar-badge">${safePendingRequests}</span>`
    : '';

  const createNavLinks = () => {
    return navItems.map(item => `
      <a
        href="${item.href}"
        class="navbar-link ${activePage === item.page ? 'active' : ''}"
        ${activePage === item.page ? 'aria-current="page"' : ''}
      >
        ${item.name}
        ${item.page === 'requests' ? requestBadge : ''}
      </a>
    `).join('');
  };

  // Mobile tab bar: icon + label, badge sits on the Requests icon.
  const createTabs = () => {
    return tabItems.map(item => {
      const isActive = activePage === item.page;
      const badgeLabel = item.page === 'requests' && safePendingRequests > 0
        ? `, ${safePendingRequests} pending`
        : '';

      return `
        <a
          href="${item.href}"
          class="navbar-tab ${isActive ? 'active' : ''}"
          ${isActive ? 'aria-current="page"' : ''}
          aria-label="${item.name}${badgeLabel}"
        >
          <span class="navbar-tab-icon" aria-hidden="true">
            <span class="material-symbols-outlined">${item.icon}</span>
            ${item.page === 'requests' ? requestBadge : ''}
          </span>
          <span class="navbar-tab-label" aria-hidden="true">${item.name}</span>
        </a>
      `;
    }).join('');
  };

  return `
    <div class="navbar-container">

      <a href="../pages/discover.html" class="navbar-logo">
        Linkup<span>.</span>
      </a>

      <nav class="navbar-desktop" aria-label="Main">
        ${createNavLinks()}
      </nav>

      <div class="navbar-profile">

        <button
          type="button"
          class="navbar-bell"
          id="navbarNotify"
          aria-pressed="false"
        >
          <span class="material-symbols-outlined" aria-hidden="true">notifications_off</span>
        </button>

        <a href="../pages/profile.html" class="navbar-user">
          <img
            alt=""
            class="navbar-avatar"
            referrerpolicy="no-referrer"
            decoding="async"
          >

          <span class="navbar-username"></span>
        </a>

        <button
          type="button"
          class="navbar-logout"
          id="navbarLogout"
        >
          Log out
        </button>

      </div>

    </div>

    <nav class="navbar-mobile" aria-label="Main">
      ${createTabs()}
    </nav>
  `;
}

export function initNavbar(options = {}) {
  loadNavbarCSS();

  const navbar = document.querySelector('#navbar');

  if (!navbar) {
    console.error('Navbar container #navbar was not found.');
    return;
  }

  navbar.innerHTML = renderNavbar(options);

  // Leaves room at the bottom of the page for the mobile tab bar.
  document.body.classList.add('has-tabbar');

  // Insert database-provided profile information safely.
  const profile = options.profile || {};

  const avatar = navbar.querySelector('.navbar-avatar');
  const username = navbar.querySelector('.navbar-username');

  const fullName = String(profile.full_name || 'User');
  const profileUsername = String(profile.username || 'user');

  // No photo yet: show the user's own initials instead of a generic "US".
  const defaultAvatar = initialsAvatarUrl(fullName);

  let avatarUrl = defaultAvatar;

  if (profile.avatar_url) {
    try {
      const parsedUrl = new URL(profile.avatar_url);

      if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') {
        avatarUrl = parsedUrl.href;
      }
    } catch {
      console.warn('Invalid profile avatar URL. Using default avatar.');
    }
  }

  if (avatar) {
    // Google photos can refuse to load (rate limits); fall back to initials.
    avatar.addEventListener('error', () => { avatar.src = defaultAvatar; }, { once: true });
    avatar.src = avatarUrl;
    avatar.alt = fullName;
  }

  if (username) {
    username.textContent = `@${profileUsername}`;
  }

  setupBell(navbar.querySelector('#navbarNotify'));

  const logoutButton = navbar.querySelector('#navbarLogout');

  if (logoutButton) {
    logoutButton.addEventListener('click', logout);
  }
}

// Bell: turns message and friend-request notifications on or off.
const BELL_TEXT = {
  on: { icon: 'notifications_active', label: 'Notifications on. Click to turn off.' },
  off: { icon: 'notifications_off', label: 'Turn on notifications' },
  blocked: { icon: 'notifications_off', label: 'Notifications are blocked. Allow them for this site in your browser settings.' },
  unsupported: { icon: 'notifications_off', label: 'This browser can\'t show notifications. You\'ll still see pop-ups while Linkup is open.' }
};

let stopBellUpdates = null;

function setupBell(bell) {
  if (!bell) return;

  const paint = (state) => {
    const text = BELL_TEXT[state];
    bell.querySelector('.material-symbols-outlined').textContent = text.icon;
    bell.setAttribute('aria-label', text.label);
    bell.title = text.label;
    bell.setAttribute('aria-pressed', String(state === 'on'));
    bell.classList.toggle('is-on', state === 'on');
    bell.disabled = state === 'unsupported';
    bell.setAttribute('aria-disabled', String(state === 'blocked'));
  };

  paint(notificationState());
  if (stopBellUpdates) stopBellUpdates();
  stopBellUpdates = onNotificationStateChange(paint);

  bell.addEventListener('click', async () => {
    if (notificationState() === 'blocked') return;
    bell.classList.add('is-busy');
    await toggleNotifications();
    bell.classList.remove('is-busy');
  });
}
