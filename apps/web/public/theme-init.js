/* global localStorage, document */
try {
  var saved = localStorage.getItem('mypop-color-scheme');
  if (saved === 'light' || saved === 'dark') {
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', saved);
  }
} catch {
  // Storage blocked; keep system preference fallback.
}
