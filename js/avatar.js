// Linkup — initials avatar drawn in the browser (no request to an outside avatar service).
// Returns an SVG data URL with the person's initials on a colour from the design tokens.

const COLOR_TOKENS = ['--linkup-coral', '--linkup-blue', '--linkup-mint', '--linkup-lavender', '--linkup-yellow'];

function initialsOf(name) {
  const parts = String(name || 'User').trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || 'U').slice(0, 2);
  return letters.toUpperCase();
}

function tokenColor(name) {
  const text = String(name || '');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  const styles = getComputedStyle(document.documentElement);
  const background = styles.getPropertyValue(COLOR_TOKENS[hash % COLOR_TOKENS.length]).trim() || 'gray';
  const ink = styles.getPropertyValue('--linkup-ink').trim() || 'black';
  return { background, ink };
}

export function initialsAvatarUrl(name) {
  const { background, ink } = tokenColor(name);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">`
    + `<rect width="64" height="64" fill="${background}"/>`
    + `<text x="50%" y="50%" dy=".35em" text-anchor="middle" font-family="Inter, sans-serif" font-size="26" font-weight="700" fill="${ink}">${initialsOf(name)}</text>`
    + `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
