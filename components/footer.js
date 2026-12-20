/*
  Linkup — Reusable footer component
  Injects the shared footer markup into <footer id="site-footer"></footer>.
*/

document.addEventListener("DOMContentLoaded", () => {
  const mount = document.getElementById("site-footer");
  if (!mount) return;

  mount.className = "border-t-2 border-light-outline bg-light-surface";
  mount.innerHTML = `
    <div class="max-w-6xl mx-auto px-page-margin py-gutter-lg flex flex-col sm:flex-row items-center justify-between gap-gutter-md">
      <div class="flex flex-col sm:flex-row items-center gap-gutter-sm sm:gap-gutter-md text-center sm:text-left">
        <a href="#top" class="inline-flex items-center gap-gutter-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-secondary rounded-md">
          <span class="w-7 h-7 rounded-md bg-light-primary text-light-on-primary border-2 border-light-outline flex items-center justify-center">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">forum</span>
          </span>
          <span class="font-headline text-label-lg text-light-on-surface" data-design-text-token="label-lg">Linkup</span>
        </a>
        <span class="font-body text-body-sm text-light-on-surface-variant" data-design-text-token="body-sm">
          Built for campus connections.
        </span>
      </div>
      <nav aria-label="Footer navigation" class="flex flex-wrap items-center justify-center gap-gutter-lg">
        <a href="#about" class="font-label text-label-md text-light-on-surface-variant hover:text-light-on-surface transition-colors duration-state-change" data-design-text-token="label-md">About</a>
        <a href="#privacy" class="font-label text-label-md text-light-on-surface-variant hover:text-light-on-surface transition-colors duration-state-change" data-design-text-token="label-md">Privacy</a>
        <a href="#terms" class="font-label text-label-md text-light-on-surface-variant hover:text-light-on-surface transition-colors duration-state-change" data-design-text-token="label-md">Terms</a>
        <a href="https://github.com/srm-insider/Linkup" target="_blank" rel="noopener noreferrer" class="font-label text-label-md text-light-on-surface-variant hover:text-light-on-surface transition-colors duration-state-change" data-design-text-token="label-md">GitHub</a>
      </nav>
    </div>
  `;
});
