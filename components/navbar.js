
/**
 * Linkup Navbar Component
 * Task: T2
 * Developer: Kavya Verma
 */

import { logout } from '../js/auth.js';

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
}

export function renderNavbar({
  activePage = 'discover',
  pendingRequests = 0
} = {}) {
  const navItems = [
    { name: 'Discover', href: 'discover.html', page: 'discover' },
    { name: 'Requests', href: 'requests.html', page: 'requests' },
    { name: 'Chat', href: 'chat.html', page: 'chat' }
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
      >
        ${item.name}
        ${item.page === 'requests' ? requestBadge : ''}
      </a>
    `).join('');
  };

  return `
    <div class="navbar-container">

      <a href="../pages/discover.html" class="navbar-logo">
        Linkup<span>.</span>
      </a>

      <nav class="navbar-desktop">
        ${createNavLinks()}
      </nav>

      <div class="navbar-profile">

        <a href="../pages/profile.html" class="navbar-user">
          <img
            src=""
            alt=""
            class="navbar-avatar"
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

    <nav class="navbar-mobile">
      ${createNavLinks()}

      <a
        href="../pages/profile.html"
        class="navbar-link ${activePage === 'profile' ? 'active' : ''}"
      >
        Profile
      </a>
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

  // Insert database-provided profile information safely.
  const profile = options.profile || {};

  const avatar = navbar.querySelector('.navbar-avatar');
  const username = navbar.querySelector('.navbar-username');

  const fullName = String(profile.full_name || 'User');
  const profileUsername = String(profile.username || 'user');

  // No photo yet: show the user's own initials instead of a generic "US".
  const defaultAvatar =
    `https://ui-avatars.com/api/?name=${encodeURIComponent(fullName)}&background=random`;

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
    avatar.src = avatarUrl;
    avatar.alt = fullName;
  }

  if (username) {
    username.textContent = `@${profileUsername}`;
  }

  const logoutButton = navbar.querySelector('#navbarLogout');

  if (logoutButton) {
    logoutButton.addEventListener('click', logout);
  }
}
