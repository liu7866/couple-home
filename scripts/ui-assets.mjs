// Explicit allowlist shared by the exporters and the bundled Node server.
// Files placed in public/ are never added to these builds automatically.
export const uiAssets = [
  'style.css', 'garden.css', 'pet-studio.css', 'seasons.css',
  'pet-view.js', 'room-helpers.js', 'app.js', 'album.js', 'features.js',
  'journal.js', 'pet-studio.js', 'dashboard.js', 'calendar-export.js', 'edit-review.js',
  'preferences.js', 'photo-tools.js', 'pet-play.js', 'seasons.js',
];
export const pwaAssets = ['manifest.webmanifest', 'sw.js', 'favicon.svg'];
export const standaloneAssets = [...uiAssets, 'entry.js', ...pwaAssets];

// Keep the template's load order and version strings. Fail the build if a
// changed tag would leave a missing asset or an external request in a preview.
export function mapUIAssets(html, transform) {
  const remaining = new Set(uiAssets);
  const tags = /<link rel="stylesheet" href="\/([^"?]+\.css)(?:\?[^"]*)?">|<script src="\/([^"?]+\.js)(?:\?[^"]*)?" defer><\/script>/g;
  const result = html.replace(tags, (tag, style, script) => {
    const name = style || script;
    if (!remaining.delete(name)) throw new Error('未知或重复的界面资源：' + name);
    return transform(tag, name);
  });
  if (remaining.size) throw new Error('模板缺少界面资源：' + [...remaining].join(', '));
  return result;
}
