/*
  Linkup — Landing page interactions
  - Mobile navigation drawer
  - Smooth in-page navigation
*/

document.addEventListener("DOMContentLoaded", () => {
  const menuButton = document.getElementById("mobile-menu-btn");
  const drawer = document.getElementById("mobile-nav-drawer");

  if (menuButton && drawer) {
    menuButton.addEventListener("click", () => {
      const isOpen = menuButton.getAttribute("aria-expanded") === "true";
      drawer.hidden = isOpen;
      menuButton.setAttribute("aria-expanded", String(!isOpen));
      menuButton.setAttribute("aria-label", isOpen ? "Open menu" : "Close menu");
    });

    drawer.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", () => {
        drawer.hidden = true;
        menuButton.setAttribute("aria-expanded", "false");
        menuButton.setAttribute("aria-label", "Open menu");
      });
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !drawer.hidden) {
        drawer.hidden = true;
        menuButton.setAttribute("aria-expanded", "false");
        menuButton.setAttribute("aria-label", "Open menu");
        menuButton.focus();
      }
    });
  }

});
