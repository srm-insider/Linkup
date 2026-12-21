// Linkup — Discover page
(function () {
  "use strict";

  // ---------- Data ----------
  const COLORS = {
    coding: { name: "Coding", bg: "var(--linkup-mint)" },
    music: { name: "Music", bg: "var(--linkup-yellow)" },
    movies: { name: "Movies", bg: "var(--linkup-coral)" },
    gaming: { name: "Gaming", bg: "var(--linkup-blue)", light: true },
    sports: { name: "Sports", bg: "var(--linkup-lavender)" },
  };

  // status: 'add' | 'pending' | 'friends'
  const PEOPLE = [
    {
      name: "Arjun Mehta",
      handle: "arjunm",
      initials: "AM",
      banner: "yellow",
      avatar: "mint",
      common: 3,
      status: "add",
      bio: "Building side projects at 2am with lo-fi beats and Interstellar on repeat.",
      interests: ["coding", "music", "movies"],
    },
    {
      name: "Leo Chen",
      handle: "leochen",
      initials: "LC",
      banner: "blue",
      avatar: "yellow",
      common: 2,
      status: "pending",
      bio: "Game design junior. Always down for Valorant squads or ramen runs.",
      interests: ["coding", "music", "gaming"],
    },
    {
      name: "Chloe Kim",
      handle: "chloek",
      initials: "CK",
      banner: "lavender",
      avatar: "coral",
      common: 2,
      status: "friends",
      bio: "Film club regular and weekend tennis player looking for concert buddies.",
      interests: ["movies", "music", "sports"],
    },
    {
      name: "Samira Ali",
      handle: "samira_a",
      initials: "SA",
      banner: "mint",
      avatar: "lavender",
      common: 2,
      status: "add",
      bio: "Media studies major. Always swapping Spotify playlists and indie film recs.",
      interests: ["music", "movies", "gaming"],
    },
    {
      name: "Noah Brooks",
      handle: "noahb",
      initials: "NB",
      banner: "coral",
      avatar: "blue",
      common: 1,
      status: "add",
      bio: "Intramural soccer captain and hackathon regular. Let's team up!",
      interests: ["coding", "sports", "gaming"],
    },
    {
      name: "Elena Rossi",
      handle: "elenar",
      initials: "ER",
      banner: "yellow",
      avatar: "mint",
      common: 2,
      status: "add",
      bio: "Data science sophomore. Espresso, A24 movies, and morning runs.",
      interests: ["coding", "movies", "sports"],
    },
  ];

  const colorVar = (c) => `var(--linkup-${c})`;
  const esc = (s) =>
    String(s).replace(
      /[&<>"']/g,
      (m) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[m],
    );

  // ---------- Rendering ----------
  const grid = document.getElementById("grid");
  const empty = document.getElementById("empty");

  function buttonHTML(status) {
    if (status === "pending") {
      return '<div class="friend-btn friend-btn--pending"><span class="material-symbols-outlined">schedule</span>Pending</div>';
    }
    if (status === "friends") {
      return '<div class="friend-btn friend-btn--friends"><span class="material-symbols-outlined">check_circle</span>Friends</div>';
    }
    return '<button type="button" class="friend-btn friend-btn--add" data-action="add"><span class="material-symbols-outlined">person_add</span>Add friend</button>';
  }

  function cardHTML(p, i) {
    const tags = p.interests
      .map((k) => {
        const c = COLORS[k];
        return `<span class="tag${c.light ? " tag--blue" : ""}" style="background:${c.bg}">${c.name}</span>`;
      })
      .join("");

    return `
      <article class="user-card" data-index="${i}" data-interests="${p.interests.join(" ")}" data-search="${esc((p.name + " @" + p.handle).toLowerCase())}">
        <div class="user-card__banner" style="background:${colorVar(p.banner)}">
          <span class="common">${p.common} in common</span>
        </div>
        <div class="user-card__body">
          <span class="avatar avatar--lg" style="background:${colorVar(p.avatar)};${p.avatar === "blue" ? "color:#fff" : ""}">${p.initials}</span>
          <div>
            <h2 class="user-card__name">${esc(p.name)}</h2>
            <p class="user-card__handle">@${esc(p.handle)}</p>
          </div>
          <p class="user-card__bio">${esc(p.bio)}</p>
          <div class="tags">${tags}</div>
          <footer class="user-card__footer">${buttonHTML(p.status)}</footer>
        </div>
      </article>`;
  }

  grid.innerHTML = PEOPLE.map(cardHTML).join("");

  // ---------- Add friend -> Pending ----------
  grid.addEventListener("click", (e) => {
    const btn = e.target.closest('[data-action="add"]');
    if (!btn) return;
    const card = btn.closest(".user-card");
    PEOPLE[card.dataset.index].status = "pending";
    btn.outerHTML = buttonHTML("pending");
  });

  // ---------- Search + filter ----------
  const searchInput = document.getElementById("search");
  const chips = document.querySelectorAll(".filter");
  let activeFilter = "all";

  function applyFilters() {
    const q = searchInput.value.trim().toLowerCase();
    let visible = 0;
    grid.querySelectorAll(".user-card").forEach((card) => {
      const interests = card.dataset.interests;
      const matchesChip =
        activeFilter === "all" || interests.includes(activeFilter);
      const matchesSearch =
        !q || card.dataset.search.includes(q) || interests.includes(q);
      const show = matchesChip && matchesSearch;
      card.hidden = !show;
      if (show) visible++;
    });
    empty.hidden = visible > 0;
  }

  chips.forEach((chip) => {
    chip.addEventListener("click", () => {
      activeFilter = chip.dataset.filter;
      chips.forEach((c) => {
        const on = c === chip;
        c.classList.toggle("is-active", on);
        c.setAttribute("aria-pressed", String(on));
      });
      applyFilters();
    });
  });
  searchInput.addEventListener("input", applyFilters);

  // ---------- Profile dropdown ----------
  const menuBtn = document.getElementById("profile-btn");
  const menu = document.getElementById("profile-menu");
  // The page now uses the shared navbar, which has its own profile link.
  if (!menuBtn || !menu) return;

  function setMenu(open) {
    menu.hidden = !open;
    menuBtn.setAttribute("aria-expanded", String(open));
  }
  menuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    setMenu(menu.hidden);
  });
  document.addEventListener("click", (e) => {
    if (!menu.hidden && !menu.contains(e.target)) setMenu(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") setMenu(false);
  });
})();
