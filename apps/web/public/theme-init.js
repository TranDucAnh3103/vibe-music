/* global localStorage, document, navigator, performance */
if (navigator.standalone === true) {
  document.documentElement.setAttribute('data-ios-standalone', '');
}

const [navigation] = performance.getEntriesByType?.('navigation') ?? [];
if (navigation?.type === 'reload' || navigation?.type === 'back_forward') {
  document.documentElement.setAttribute('data-pwa-return', '');
}

try {
  var saved = localStorage.getItem('mypop-color-scheme');
  if (saved === 'light' || saved === 'dark') {
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', saved);
  }
} catch {
  // Storage blocked; keep system preference fallback.
}
