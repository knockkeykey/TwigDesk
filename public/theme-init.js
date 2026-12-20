try {
  var mode = localStorage.getItem('twigdesk_theme_cache');
  if (mode === 'light' || mode === 'dark') {
    document.documentElement.setAttribute('data-theme', mode);
  }
} catch {}
