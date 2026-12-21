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
  profile = {},
  pendingRequests = 0
} = {}) {
  const navItems = [
    { name: 'Discover', href: 'discover.html', page: 'discover' },
    { name: 'Requests', href: 'requests.html', page: 'requests' },
    { name: 'Chat', href: 'chat.html', page: 'chat' }
  ];

  const avatar = profile.avatar_url ||
    'https://ui-avatars.com/api/?name=User&background=random';

  const fullName = profile.full_name || 'User';
  const username = profile.username || 'user';

  const requestBadge = pendingRequests > 0
    ? `<span class="navbar-badge">${pendingRequests}</span>`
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
            src="${avatar}"
            alt="${fullName}"
            class="navbar-avatar"
          >

          <span class="navbar-username">@${username}</span>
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

  const logoutButton = navbar.querySelector('#navbarLogout');

  if (logoutButton) {
    logoutButton.addEventListener('click', logout);
  }
}
