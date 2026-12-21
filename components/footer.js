const ROOT = new URL('../', document.currentScript.src);

document.addEventListener("DOMContentLoaded", () => {
  const mount = document.getElementById("footer");
  if (!mount) return;

  mount.className = "site-footer";
  mount.innerHTML = `
    <div class="site-footer__inner">
      <div class="site-footer__brand">
        <a class="site-footer__logo" href="${ROOT}index.html" aria-label="Linkup home">
          <span class="site-footer__mark" aria-hidden="true">
            <span class="material-symbols-outlined">forum</span>
          </span>
          <span>Linkup</span>
        </a>
        <span class="site-footer__tagline">Built for campus connections.</span>
      </div>
      <nav class="site-footer__nav" aria-label="Footer navigation">
        <a href="${ROOT}pages/legal.html#about">About</a>
        <a href="${ROOT}pages/legal.html#privacy">Privacy</a>
        <a href="${ROOT}pages/legal.html#terms">Terms</a>
        <a href="https://github.com/srm-insider/Linkup" target="_blank" rel="noopener noreferrer">GitHub</a>
      </nav>
    </div>
  `;
});
